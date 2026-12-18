"""Player-visible projection from OpenVGC observation v6.

Only public active identities and shown HP are exposed. Never export all
opponent observation tokens, inspect(), raw history or hidden bench indices.
The engine observation applies the player's perspective and Illusion masking.
"""
from __future__ import annotations

import numpy as np
import re

OBS_VERSION = 6
ROSTER_SIZE = 6
# engine-obs/src/lib.rs, v0.3.0: mon_id / mon_feature constants.
SPECIES, ITEM, ABILITY = 0, 1, 2
ACTIVE = (2, 3)
FAINTED, HP, STATUS, BOOSTS, MEGA = 4, 5, 6, 14, 21
STATUSES = ("none", "burn", "freeze", "paralysis", "poison", "toxic", "sleep")

# Public active-only features in pinned engine-obs v6. No raw mon, hidden bench,
# selected moves, Choice lock, exact sleep duration or protect counter.
PUBLIC_VOLATILES = (
    (24, "Confusion"), (25, "Taunt"), (26, "Encore"), (27, "Disable"),
    (28, "Substitute"), (31, "Yawn"), (32, "Partially Trapped"),
    (33, "Charging"), (34, "Recharge"), (36, "Throat Chop"), (37, "Heal Block"),
)

def public_effects(feat):
    result = [{"id": name.lower().replace(" ", ""), "name": name}
              for index, name in PUBLIC_VOLATILES if feat[index] > .5]
    for index, name, scale, maximum in ((30, "Perish Song", 4, 3), (49, "Stockpile", 3, 3)):
        value = float(feat[index]) * scale
        if np.isfinite(value) and 0 < value <= maximum + 1e-6 and abs(value-round(value)) < 1e-5:
            result.append({"id": name.lower().replace(" ", ""), "name": name, "count": int(round(value))})
    return result



def public_active(ids, features, names, offset=ROSTER_SIZE, *, items=None, abilities=None):
    """Read only two visible active slots; unobserved/ambiguous slots fail closed.

    names is a species-ID dictionary, never a positional lookup into the foe
    party. It may include base and transformed species names, but only a
    species ID actually observed by the human can select a name.
    """
    out = []
    foe_ids = ids[offset:offset + ROSTER_SIZE]
    foe_features = features[offset:offset + ROSTER_SIZE]
    for slot, flag in enumerate(ACTIVE):
        visible = np.flatnonzero(foe_features[:, flag] > 0.5)
        if len(visible) != 1:
            out.append(None)
            continue
        i = int(visible[0])
        token, feat = foe_ids[i], foe_features[i]
        species = int(token[SPECIES])
        if species <= 0:
            out.append(None)
            continue
        hp = float(feat[HP])
        if not np.isfinite(hp) or not 0 <= hp <= 1:
            raise RuntimeError("Invalid public HP in OpenVGC observation")
        statuses = feat[STATUS:STATUS + len(STATUSES)]
        status = STATUSES[int(np.argmax(statuses))] if np.max(statuses) > 0.5 else None
        entry = {
            "slot": slot,
            "species_id": species,
            "species": names.get(species),
            "hp_fraction": round(hp, 6),
            "fainted": bool(feat[FAINTED] > 0.5),
            "status": status,
            "boosts": [int(round(float(v) * 6)) for v in feat[BOOSTS:BOOSTS + 7]],
            "mega": bool(feat[MEGA] > 0.5),
            "effects": [] if feat[FAINTED] > .5 else public_effects(feat),
        }
        # Only explicitly open-sheet observations may certify an empty item.
        # IDs from the observation select names; inspect never selects them.
        if items is not None:
            item_id = int(token[ITEM])
            if item_id == 0:
                entry["item"] = ""
            elif item_id in items:
                entry["item"] = items[item_id]
        if abilities is not None and int(token[ABILITY]) in abilities:
            entry["ability"] = abilities[int(token[ABILITY])]
        out.append(entry)
    return out


EXTRA_PUBLIC_VOLATILES = (
    "Leech Seed", "Curse", "Aqua Ring", "Ingrain", "Torment", "Magnet Rise", "Attract", "Flash Fire", "Gastro Acid", "Neutralizing Gas",
)


def add_native_volatiles(active, state, side, *, known_abilities=False):
    """Use only the visible active SLOT, not species/bench or Illusion identity."""
    native = state["sides"][side]
    for slot, mon in enumerate(active):
        if mon is None or mon["fainted"] or slot >= len(native["active"]):
            continue
        index = native["active"][slot]
        if not 0 <= index < len(native["mons"]):
            continue
        flags = native["mons"][index].get("public_volatiles", ())
        # Strict allowlist: discard unknown metadata and never copy raw records.
        names = EXTRA_PUBLIC_VOLATILES + (("Ability suppressed",) if known_abilities else ())
        mon["effects"].extend({"id": name.lower().replace(" ", ""), "name": name}
                              for name in names if name in flags)
    return active


def observe_view(pool, human_side, sheets, state, *, bring=None, actor_map=None, open_sheets=False):
    import vgc_engine as ve
    if ve.OBS_VERSION != OBS_VERSION:
        raise RuntimeError("Unsupported OpenVGC observation schema")
    field = np.zeros((1, ve.FIELD_FEATURES), np.float32)
    ids = np.zeros((1, ve.MON_TOKENS, ve.MON_IDS), np.int32)
    feats = np.zeros((1, ve.MON_TOKENS, ve.MON_FEATURES), np.float32)
    history = np.zeros((1, ve.HISTORY_LEN, ve.EVENT_FIELDS), np.int32)
    pool.observe(human_side, field, ids, feats, history)
    # Build a pure ID-to-name dictionary. No association to a private slot is
    # exported. In particular, names for an Illusion holder never override
    # the ID in the player's observation.
    candidates = [m["species"] for team in sheets for m in team]
    candidates += [m["species"] for side in state["sides"] for m in side["mons"]]
    names = {}
    for name in candidates:
        ident = int(ve.lookup("species", name))
        if ident:
            names[ident] = name
    if actor_map is not None and bring is not None:
        # Map packed_seen event identities to visible positions only, never export indices.
        for offset, side in enumerate((human_side, 1-human_side)):
            for slot, flag in enumerate(ACTIVE):
                rows = np.flatnonzero(feats[0, offset*6:(offset+1)*6, flag] > .5)
                if len(rows) == 1 and int(rows[0]) in bring[side]:
                    actor_map[side*4 + bring[side].index(int(rows[0]))] = ("p1" if offset == 0 else "p2") + "ab"[slot]
    item_names, ability_names = None, None
    if open_sheets:
        # Decode only observed IDs, using both sheet and current names as a
        # vocabulary. Neither hidden reserve names nor item/ability IDs leak.
        candidates = [m for team in sheets for m in team]
        candidates += [m for side in state["sides"] for m in side["mons"]]
        def vocabulary(kind):
            return {ident: value for m in candidates
                    if (value := m.get(kind)) and (ident := int(ve.lookup(kind, value))) > 0}
        item_names, ability_names = vocabulary("item"), vocabulary("ability")
    foe = add_native_volatiles(public_active(ids[0], feats[0], names, items=item_names,
                                            abilities=ability_names), state, 1-human_side, known_abilities=open_sheets)
    own = add_native_volatiles(public_active(ids[0], feats[0], names, offset=0), state, human_side, known_abilities=True)
    return {"active": foe, "own_effects": [m["effects"] if m else [] for m in own],
            "preview": [m["species"] for m in sheets[1-human_side]]}


def assert_public_active_contract(active, *, open_sheets=False):
    """Regression contract shared by synthetic projection and real smoke.

    Keep an independent, closed allowlist. Item and ability are optional
    *only* when sheets are open; unknown names are not fabricated.
    """
    required = {"slot", "species_id", "species", "hp_fraction", "fainted",
                "status", "boosts", "mega", "effects"}
    optional = {"item", "ability"} if open_sheets else set()
    assert len(active) == 2, "expected exactly two public active slots"
    for slot, mon in enumerate(active):
        if mon is None:
            continue
        keys = set(mon)
        assert required <= keys <= required | optional, (
            f"public active schema mismatch: missing={required-keys}, private/unknown={keys-required-optional}"
        )
        assert mon["slot"] == slot, "public slot mismatch"
        assert 0 <= mon["hp_fraction"] <= 1, "invalid public HP"
        assert all(isinstance(mon[key], str) for key in optional & keys), "item/ability must be observed strings"
        for effect in mon["effects"]:
            assert {"id", "name"} <= set(effect) <= {"id", "name", "count"}, "invalid public effect schema"
            if "count" in effect:
                assert effect["id"] in {"perishsong", "stockpile"} and 1 <= effect["count"] <= 3, "private/invalid effect count"


def check_projection():
    ids = np.zeros((12, 10), np.int32)
    feats = np.zeros((12, 56), np.float32)
    names = {101: "Visible A", 102: "Visible B", 103: "Hidden"}
    ids[6:9, 0] = [101, 102, 103]
    feats[6, ACTIVE[0]] = 1
    feats[7, ACTIVE[1]] = 1
    feats[6, HP] = .73
    feats[7, HP] = .25
    feats[6, STATUS + 1] = 1
    feats[6, BOOSTS] = -2/6
    feats[7, MEGA] = 1
    feats[6, 28] = 1
    feats[6, 30] = .5
    feats[6, 35] = 1  # Choice lock must not be exported
    feats[8, 25] = 1  # hidden bench must not be exported
    before = public_active(ids, feats, names)
    assert_public_active_contract(before)
    assert before[0]["effects"] == [{"id":"substitute","name":"Substitute"}, {"id":"perishsong","name":"Perish Song","count":2}]
    assert before[1]["effects"] == []
    assert before[0]["species"] == "Visible A" and before[0]["hp_fraction"] == .73
    assert before[0]["status"] == "burn" and before[0]["boosts"][0] == -2
    assert before[1]["mega"] and before[1]["hp_fraction"] == .25
    # A change in a hidden token, exact stats, PP or item cannot change output.
    ids[8] = 103
    ids[6, 1:7] = 999
    feats[8, HP] = .01
    feats[6, 39:49] = .33
    assert public_active(ids, feats, names) == before
    # Explicitly open sheets: only visible token IDs select names. Empty is
    # distinct from unknown; closed-sheet projection still exports no item.
    ids[6, ITEM], ids[6, ABILITY], ids[7, ITEM] = 12, 34, 0
    public = public_active(ids, feats, names, items={12:"Sitrus Berry"}, abilities={34:"Intimidate"})
    assert public[0]["item"] == "Sitrus Berry" and public[0]["ability"] == "Intimidate"
    assert public[1]["item"] == "" and "ability" not in public[1]
    assert_public_active_contract(public, open_sheets=True)
    # Open sheets authorize exactly those two fields, not arbitrary raw state.
    for leaked, opened in ((public, False),
                           ([dict(public[0], max_hp=999), public[1]], True),
                           ([dict(public[0], choice_lock="Hidden"), public[1]], True)):
        try:
            assert_public_active_contract(leaked, open_sheets=opened)
        except AssertionError:
            pass
        else:
            raise AssertionError("public contract accepted a private field")
    assert "item" not in public_active(ids, feats, names)[0]
    state = {"sides":[{}, {"active":[1,0], "mons":[
        {"public_volatiles":["Aqua Ring"]}, {"public_volatiles":["Leech Seed", "Ability suppressed", "hidden"]},
        {"public_volatiles":["Curse"]}]}]}
    add_native_volatiles(public, state, 1)
    assert "leechseed" in {e["id"] for e in public[0]["effects"]}
    assert "aquaring" in {e["id"] for e in public[1]["effects"]}
    assert "Curse" not in str(public) and "hidden" not in str(public)
    assert "abilitysuppressed" not in {e["id"] for e in public[0]["effects"]}
    open_projection=public_active(ids, feats, names)
    add_native_volatiles(open_projection, state, 1, known_abilities=True)
    assert "abilitysuppressed" in {e["id"] for e in open_projection[0]["effects"]}
    empty = [None, None]
    assert add_native_volatiles(empty, state, 1) == [None, None]
    assert_public_active_contract(public, open_sheets=True)
    assert_public_active_contract(empty, open_sheets=True)
    # Illusion: the observed ID wins, not the hidden holder's row.
    ids[6, 0] = 102
    assert public_active(ids, feats, names)[0]["species"] == "Visible B"
    # Two tokens claim a slot: do not expose either as definitely visible.
    feats[8, ACTIVE[0]] = 1
    assert public_active(ids, feats, names)[0] is None
    feats[6, ACTIVE[0]] = feats[8, ACTIVE[0]] = 0
    assert public_active(ids, feats, names)[0] is None
    print("PASS: public active projection, private fields ignored, ambiguous slots fail closed", flush=True)


if __name__ == "__main__":
    check_projection()

def public_actions(before, after, visible_before, human_side):
    """Public executed moves and confirmed KOs, in native ring order.
    The 24-event native ring can truncate a resolution. Never claim completeness.
    Suppress positional animation when a switch makes actor identity ambiguous.
    """
    old, new = before["events"], after["events"]
    count = (after["cursor"] - before["cursor"]) % 24
    if count == 0 or count > len(new):
        return []
    events = new[-count:]
    # Verify overlap when the previous events have not all been overwritten.
    overlap = min(len(old), len(new)-count)
    if overlap and old[-overlap:] != new[:overlap]:
        return []
    slots = dict(visible_before)
    result = []
    for kind, actor, target, subject, outcome, name in events:
        if kind == 2:
            # A visible switch event invalidates the previous slot assignment.
            side = actor // 4
            if side in (0, 1) and subject in (0, 1):
                slot = ("p1" if side == human_side else "p2") + "ab"[subject]
                slots = {k:v for k,v in slots.items() if v != slot}
                # Do not animate a later move on the previous occupant.
            continue
        slot = slots.get(actor)
        if not slot:
            continue
        if kind == 3:
            result.append({"kind":"faint","slot":slot,"move":"KO","target":None})
            slots.pop(actor, None)
        elif kind == 1 and name and outcome >= 0:
            dst = slots.get(target)
            result.append({"kind":"move","slot":slot,"move":name,"target":dst if dst != slot else None})
    return result

def check_public_actions():
    move = (1, 0, 4, 99, 1, "Rock Slide")
    foe = (1, 4, 0, 13, 1, "Protect")
    hidden = (1, 6, 0, 7, 1, "Hidden")
    switch = (2, 7, 4, 0, 0, "")
    before = {"events": [], "cursor": 0}
    visible = {0: "p1a", 4: "p2a"}
    def project(events, previous=before, cursor=None):
        return public_actions(previous, {"events": events, "cursor": len(events) if cursor is None else cursor}, visible, 0)
    assert project([move, foe]) == [{"kind":"move","slot":"p1a","move":"Rock Slide","target":"p2a"},{"kind":"move","slot":"p2a","move":"Protect","target":"p1a"}]
    assert project([hidden, move]) == project([move])
    assert project([switch, foe]) == []
    assert project([move, foe], {"events":[move],"cursor":1}) == project([foe])
    assert project([move, foe], {"events":[hidden],"cursor":1}) == []
    assert project([move], cursor=0) == []
    assert project([move], cursor=2) == []
    faint = (3, 4, 255, 0, 0, "")
    assert project([move, faint, foe]) == project([move]) + [{"kind":"faint","slot":"p2a","move":"KO","target":None}]
    assert project([switch, faint]) == []
    print("PASS: executed public move and KO timeline (9/9)", flush=True)


def roster_key(species):
    """Match an apparent Mega forme to its declared base species."""
    return re.sub(r"[^a-z0-9]", "", re.sub(r"-mega(?:-[xyz])?$", "", species.lower()))


def observed_roster(previous, before, after, events=()):
    """Last publicly observed HP, not private bench HP or bring-four.

    Keep entries keyed by apparent species from the open sheet. In particular,
    never read hidden opponent tokens (including an unrevealed Illusion holder).
    The caller supplies the immutable parent/previous-frame memory.
    """
    roster = {k: dict(v) for k, v in previous.items()}
    declared = [roster_key(s) for s in after["preview"]]
    def record(mon, faint=False):
        if not mon or not mon.get("species"):
            return
        key = roster_key(mon["species"])
        if declared.count(key) != 1:
            return
        hp = mon["hp_fraction"]
        ko = faint or bool(mon["fainted"]) or hp == 0
        roster[key] = {"hp_fraction": 0.0 if ko else hp, "fainted": ko,
                       **{k: mon[k] for k in ("item", "ability") if k in mon}}
    for event in events:
        if event["kind"] == "faint" and event["slot"] in ("p2a", "p2b"):
            record(before["active"]["ab".index(event["slot"][-1])], True)
    apparent = [roster_key(m["species"]) for m in after["active"] if m and m.get("species")]
    for mon in after["active"]:
        if mon and mon.get("species") and apparent.count(roster_key(mon["species"])) == 1:
            record(mon)
    return roster


def check_observed_roster():
    def mon(species, hp):
        return {"species":species, "hp_fraction":hp, "fainted":hp == 0}
    def view(a,b):
        return {"preview":["Gardevoir","Heatran","Raichu","Other","Unknown A","Unknown B"], "active":[a,b]}
    initial = view(mon("Gardevoir",1),mon("Heatran",1))
    seen = observed_roster({}, initial, initial)
    assert set(seen) == {"gardevoir","heatran"}
    hit = view(mon("Gardevoir-Mega",.31),mon("Heatran",1))
    damaged = observed_roster(seen, initial, hit)
    assert damaged["gardevoir"]["hp_fraction"] == .31
    switched = view(mon("Raichu",1),mon("Heatran",1))
    bench = observed_roster(damaged, hit, switched)
    assert bench["gardevoir"]["hp_fraction"] == .31
    replaced = view(mon("Other",1),mon("Heatran",1))
    ko = observed_roster(bench, switched, replaced, [{"kind":"faint","slot":"p2a"}])
    assert ko["raichu"] == {"hp_fraction":0.0,"fainted":True}
    assert "unknowna" not in ko and "unknownb" not in ko
    assert seen["gardevoir"]["hp_fraction"] == 1 and "raichu" not in seen
    ambiguous = view(mon("Heatran",.1),mon("Heatran",.7))
    assert observed_roster(ko, replaced, ambiguous) == ko
    first = view(dict(mon("Gardevoir",1),item="Sitrus Berry",ability="Trace"),mon("Heatran",1))
    a = observed_roster({}, first, first)
    second = view(dict(mon("Gardevoir",.75),item="",ability="Intimidate"),mon("Heatran",1))
    b = observed_roster(a,first,second)
    c = observed_roster(b,second,switched)
    assert c["gardevoir"]["item"] == "" and c["gardevoir"]["ability"] == "Intimidate"
    assert a["gardevoir"]["item"] == "Sitrus Berry" and "item" not in c["raichu"]
    print("PASS: public roster HP, Mega, bench persistence, KO, ambiguity and rewind memory", flush=True)
