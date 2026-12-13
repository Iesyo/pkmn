"""Observable opening review using upstream OneStepSearch v0.3.0.

The only live inputs are the player's own paste/bring and player_request().
Never copy the live pool, opponent's actual spread/bring, joint or RNG.
Later turns require a fuller public history reconstruction and fail closed.
"""
from collections import Counter
from copy import deepcopy
from itertools import combinations
from time import perf_counter

FORMAT = "gen9championsvgc2026regmd"
FIELDS = ("weather", "weather_turns", "terrain", "terrain_turns", "trick_room", "gravity")
K, M, SEEDS, SAMPLES = 6, 4, 3, 24


def action_key(actions):
    return tuple((int(a), int(m)) for a, m in actions)


def legal(req, actions):
    if len(actions) != 2:
        return False
    switches = [a for a, _ in actions if 16 <= a < 20]
    return (len(switches) == len(set(switches))
            and len(switches) >= req["min_switches"]
            and sum(m for _, m in actions) <= 1
            and all(0 <= a <= 20 and m in (0, 1)
                    and (req["gimmick" if m else "actions"][i] & (1 << a))
                    for i, (a, m) in enumerate(actions)))


def opening_worlds(req):
    """All unordered pairs of unseen reserves, given the public lead slots."""
    if req["node"] != 0 or req["turn"] != 0 or req["pending"] != "turn" or not req["human_to_move"]:
        return []
    sheets = req["visible_sheets"]
    if any("illusion" == str(m.get("ability", "")).lower()
           or str(m.get("species", "")).lower().startswith(("zoroark", "zorua"))
           for sheet in sheets.values() for m in sheet):
        return []
    names = [m["species"] for m in sheets["p2"]]
    active = req["opponent"]["active"]
    if len(active) != 2 or any(not m or m["fainted"] or names.count(m["species"]) != 1 for m in active):
        return []
    leads = [names.index(m["species"]) for m in active]
    if len(set(leads)) != 2:
        return []
    return [leads + list(rest) for rest in combinations([i for i in range(6) if i not in leads], 2)]


def describe(req, actions):
    out = []
    for i, (a, mega) in enumerate(actions):
        if a == 20:
            continue
        own = req["own"]
        actor = own["mons"][own["active"][i]]
        target = None
        if a >= 16:
            move = "Cambiar a " + own["mons"][a-16]["species"]
        else:
            move = actor["moves"][a // 4]
            code = a % 4
            if code < 2:
                mon = req["opponent"]["active"][code]
                target = mon["species"] if mon else None
            elif code == 2:
                target = own["mons"][own["active"][1-i]]["species"]
        out.append({"actor":actor["species"], "move":move, "target":target, "mega":bool(mega)})
    return out


def summarize(req, candidates, values, played, *, elapsed_ms):
    """Mean of equally weighted compatible worlds; conservative grade.

    World variation is not a confidence interval. Thresholds are provisional
    score-point bands, not measured win-rate loss or exhaustive optimality.
    """
    import numpy as np
    keys = [action_key(a) for a in candidates]
    vals = np.asarray(values, dtype=float)
    if vals.ndim != 2 or vals.shape[1] != len(keys) or not np.isfinite(vals).all():
        raise ValueError("Invalid search scores")
    vals = np.clip((vals + 1) / 2, 0, 1)
    means = vals.mean(axis=0)
    i = keys.index(action_key(played))
    j = int(np.argmax(means))
    gap = float(means[j] - means[i])
    differences = vals[:,j] - vals[:,i]
    stable = bool(j == i or np.all(differences >= -.02))
    if gap <= .02:
        grade = "Buena"
    elif not stable:
        grade = "Incierta"
    elif gap < .06:
        grade = "Imprecisión"
    elif gap < .12:
        grade = "Error"
    else:
        grade = "Error importante"
    return {"method":"opening_search", "grade":grade,
            "played":describe(req, keys[i]), "best":describe(req, keys[j]),
            "played_score":round(float(means[i]), 4), "best_score":round(float(means[j]), 4),
            "gap":round(gap, 4), "stable":stable,
            "worlds":len(vals), "candidates":len(keys), "replies":M, "seeds":SEEDS,
            "elapsed_ms":round(elapsed_ms, 1)}


def reset_opening_world(env, own_bring, foe_bring, seed=48131):
    """RootEnv exposes a list; PyO3 reset requires a tuple per team pair."""
    pair = tuple(env.team_ids)
    if len(pair) != 2:
        raise ValueError("Opening Search requires exactly two registered teams")
    env.pool.reset([0], [pair], [[list(own_bring), list(foe_bring)]], [seed])


class OpeningSearch:
    def __init__(self, bot):
        self.bot = bot
        self._spread_cache = {}
        self._reply_policy = None

    def compare(self, req, own_team, own_bring, played, *, rival_choice=False):
        import numpy as np
        from vgc_trainer.search import OneStepSearch, guessed_spreads, STATS
        from vgc_trainer.showdown.live_search import RootEnv, spread_source
        from openvgc_sparring_view import observe_view
        from openvgc_sparring_session import masks, own_view

        started = perf_counter()
        worlds = opening_worlds(req)
        played = action_key(played)
        if not worlds:
            print("Sparring Search: opening not supported (visible leads, Illusion or request)", flush=True)
            return None
        if self.bot.needs_calc or not legal(req, played):
            print("Sparring Search: checkpoint or joint action incompatible", flush=True)
            return None
        allowed = ("species", "item", "ability", "moves", "nature")
        sheet = [{k: deepcopy(m[k]) for k in allowed if k in m}
                 for m in req["visible_sheets"]["p2"]]
        key = repr(sheet)
        if key not in self._spread_cache:
            # Use only declared sets and upstream public spread prior.
            guesses = guessed_spreads([sheet], spread_source(FORMAT))[0]
            guessed = []
            for mon, (nature, points) in zip(sheet, guesses):
                guessed.append({**mon, "level":50, "nature":mon.get("nature") or nature,
                                "evs":dict(zip(STATS, points))})
            self._spread_cache[key] = guessed
        rival = deepcopy(self._spread_cache[key])
        root_side = req.get("side", 0) if rival_choice else 0
        candidates = None
        values = []
        if rival_choice:
            from vgc_suite.core.bundle import live_arm, live_searcher, path
            from vgc_trainer.model import load_policy
            arm = live_arm("validate")
            if self._reply_policy is None:
                weights = self.bot.torch.load(path("reply_policy"), map_location=self.bot.dev, weights_only=True)
                self._reply_policy = load_policy(weights, self.bot.dev).eval()
        rejected = Counter()
        for n, foe_bring in enumerate(worlds):
            teams = [deepcopy(own_team), deepcopy(rival)]
            brings = [own_bring, foe_bring]
            if root_side == 1:
                teams.reverse()
                brings.reverse()
            env = RootEnv(teams, FORMAT)
            reset_opening_world(env, *brings)
            env.pool.set_open_sheets([0], True)
            env.bring[0] = np.array(brings)
            for side in (0,1):
                o = env.obs[side]
                env.pool.observe(side, o.field, o.mon_ids, o.mon_features, o.history)
            self.bot.read_masks(env.pool, env.masks)
            env.pool.status(env.status)
            state = env.pool.inspect(0)
            # Reject hypotheses that do not reproduce the known opening:
            # e.g. a guessed spread changes entry order, terrain or boosts.
            if env.status[0] != -1 or state["pending"] != "turn":
                rejected["phase"] += 1
                continue
            own = own_view(state, root_side)
            if own != req["own"]:
                differences = [k for k in own if own[k] != req["own"].get(k)]
                rejected["own:" + ",".join(differences)] += 1
                continue
            differences = [f for f in FIELDS if state["field"].get(f) != req["field"].get(f)]
            if differences:
                rejected["field:" + ",".join(differences)] += 1
                continue
            public = observe_view(env.pool, root_side, env.teams, state)
            if public != req["opponent"]:
                rejected["public opponent projection"] += 1
                continue
            ms = masks(env.pool)
            if ms[0][root_side] != req["actions"] or ms[4][root_side] != req["gimmick"] or ms[3][root_side] != req["min_switches"]:
                rejected["human legal masks"] += 1
                continue
            search = (live_searcher(self.bot.net, env, self.bot.dev, 98113+n,
                                    self._reply_policy, arm=arm)
                      if rival_choice else
                      OneStepSearch(self.bot.net, env, self.bot.dev, k=K, m=M,
                                    samples=SAMPLES, seeds=SEEDS, seed=98113+n,
                                    replies="self", score="value", crn=True, finish_switch=False,
                                    greedy_column=False, cand_temp=1.5))
            width = search.k
            with self.bot.torch.inference_mode():
                if candidates is None:
                    c, prior = search._candidates(root_side, np.array([0]))
                    keys = [played]
                    for row in c[0]:
                        k = action_key(row)
                        if k not in keys and legal(req, k):
                            keys.append(k)
                        if len(keys) == width:
                            break
                    if len(keys) < 2:
                        print("Sparring Search: fewer than two legal candidates", flush=True)
                        return None
                    candidates = keys
                # Identical candidate set in each compatible world, padding is
                # discarded from the report. Search uses common random seeds.
                padded = candidates + [candidates[0]] * (width-len(candidates))
                search.forced = (np.array([padded], np.int32), np.zeros((1,width),np.float32))
                _, q, _ = search.evaluate(root_side, np.array([0]))
                errors = search.scratch.errors()
                if errors:
                    print("Sparring Search: native branch errors", errors, flush=True)
                    return None
                values.append(q[0,:len(candidates)].tolist())
        # Don't grade from a single compatible guess or a biased subset.
        if len(values) != len(worlds) or candidates is None:
            print(f"Sparring Search: compatible worlds {len(values)}/{len(worlds)}; rejected={dict(rejected)}", flush=True)
            return None
        if rival_choice:
            vals = np.asarray(values, dtype=float)
            if not np.isfinite(vals).all():
                return None
            index = int(np.argmax(vals.mean(axis=0)))
            return {"actions": [list(a) for a in candidates[index]], "worlds": len(worlds),
                    "arm": arm["name"], "elapsedMs": round((perf_counter()-started)*1000, 1)}
        return summarize(req, candidates, values, played, elapsed_ms=(perf_counter()-started)*1000)


def rival_opening_request(pool, side, own_sheet, foe_sheet):
    """Rival perspective allowlist; never pass actual opponent bring or SP."""
    from openvgc_sparring_session import masks, own_view
    from openvgc_sparring_view import public_active
    import numpy as np
    import vgc_engine as ve
    state = pool.inspect(0)
    if state["turn"] != 0 or state["pending"] != "turn":
        return None
    ms = masks(pool)
    if not ms[2][side] or ms[3][side] != 0:
        return None
    obs = np.zeros((1, ve.FIELD_FEATURES), np.float32)
    ids = np.zeros((1, ve.MON_TOKENS, ve.MON_IDS), np.int32)
    features = np.zeros((1, ve.MON_TOKENS, ve.MON_FEATURES), np.float32)
    history = np.zeros((1, ve.HISTORY_LEN, ve.EVENT_FIELDS), np.int32)
    pool.observe(side, obs, ids, features, history)
    names = {int(ve.lookup("species", m["species"])): m["species"] for m in foe_sheet}
    return {"side":side, "node":0, "turn":0, "pending":"turn", "human_to_move":True,
            "own":own_view(state, side), "field":{f:state["field"].get(f) for f in FIELDS},
            "opponent":{"active":public_active(ids[0], features[0], names),
                        "preview":[m["species"] for m in foe_sheet]},
            "visible_sheets":{"p1":deepcopy(own_sheet), "p2":deepcopy(foe_sheet)},
            "actions":ms[0][side], "gimmick":ms[4][side], "min_switches":ms[3][side]}


def bind_rival_opening(reviewer, fast, own_team, own_bring, foe_sheet, on_decision):
    """Search independent guessed worlds, fall back outside supported opening."""
    from openvgc_sparring_policy import public_sheet
    import traceback
    own_team, own_bring = deepcopy(own_team), list(own_bring)
    own_sheet, foe_sheet = public_sheet(own_team), public_sheet(foe_sheet)

    def policy(pool, side):
        played = fast(pool, side)
        req = None
        try:
            req = rival_opening_request(pool, side, own_sheet, foe_sheet)
            if req is not None:
                result = reviewer.compare(req, own_team, own_bring, played, rival_choice=True)
                if result is not None and legal(req, result["actions"]):
                    on_decision({"source":"Search", "worlds":result["worlds"],
                                 "arm":result["arm"], "elapsedMs":result["elapsedMs"]})
                    return result["actions"]
        except Exception:
            traceback.print_exc()
        on_decision({"source":"Fast", "reason":"opening_unavailable" if req is not None else "outside_opening"})
        return played

    return policy
