"""Fast OpenVGC policy for the isolated Sparring session (private worker only).

No Showdown battle server, adaptive Nana memory, or Search rollouts here.
Checkpoint is loaded once; legal choices use upstream observation and masks.
Run: <OpenVGC python> battle_lab/openvgc_sparring_policy.py --smoke
"""
from __future__ import annotations

import argparse
from copy import deepcopy
import os
from pathlib import Path
import runpy
import sys
from time import perf_counter

import numpy as np

from openvgc_audit import installation, CHECKPOINT, VERSION, FORMAT
from openvgc_sparring_session import Session, _greedy


def public_sheet(team):
    # M-D open sheet: never supply actual hidden stat-point allocations
    # or IVs to an opponent's spread estimator.
    allowed = ("species", "ability", "item", "moves", "nature", "gender")
    return [{k: deepcopy(s[k]) for k in allowed if k in s} for s in team]


class FastPolicy:
    """Trusted worker adapter; all inputs and outputs stay server-side."""
    def __init__(self, *, device=None, seed=4300, bring_mode="head"):
        root, _ = installation()
        sys.path[:0] = [str(root / "trainer"), str(root / "suite")]
        os.environ.pop("OPENVGC_STANDIN_REGULATION", None)
        # The bundled data loaders resolve paths relative to the release root.
        # This class is intended for a dedicated process, not the web server.
        os.chdir(root)
        import torch
        import vgc_engine as ve
        from vgc_suite import __version__
        from vgc_suite.core.models import newest_checkpoint
        from vgc_trainer.formats import CURRENT
        from vgc_trainer.amp import pick_device
        from vgc_trainer.model import load_policy, obs_compatible
        from vgc_trainer.env import Observation, Masks, read_masks, SHEETS_OPEN
        from vgc_trainer.preview import PreviewNet, sample_bring
        from vgc_trainer.model import load_weights
        from vgc_trainer.showdown.agent import sheet_tokens

        if __version__ != VERSION or CURRENT != FORMAT:
            raise RuntimeError(f"Sparring requires OpenVGC v{VERSION} native M-D")
        checkpoint = newest_checkpoint().resolve()
        if checkpoint != (root / "models" / CHECKPOINT).resolve():
            raise RuntimeError("Unexpected OpenVGC checkpoint")
        self.dev = pick_device(device)
        ck = torch.load(checkpoint, map_location=self.dev)
        if not obs_compatible(ck.get("meta", {}).get("obs_version"), ve.OBS_VERSION):
            raise RuntimeError("Incompatible observation version")
        self.net = load_policy(ck, self.dev)
        self.needs_calc = bool(ck.get("meta", {}).get("calc"))
        if not ck.get("preview"):
            raise RuntimeError("Checkpoint has no team-preview head")
        self.preview = PreviewNet().to(self.dev).eval()
        load_weights(self.preview, ck["preview"])
        # Native release pins define the practice value-picker temperature.
        # Never pretend the checkpoint contains a value head if it does not.
        from vgc_trainer.bring_value import load_bring_value
        from vgc_suite.core.bring import setting
        self.value_bring = None
        self.bring_mode = bring_mode
        if bring_mode == "value":
            value_net = load_bring_value(ck, self.dev)
            if value_net is not None:
                self.value_bring = (value_net, setting("practice")["temp"])
        self.torch, self.ve = torch, ve
        self.Observation, self.Masks, self.read_masks = Observation, Masks, read_masks
        self.sheet_tokens, self.sample_bring, self.SHEETS_OPEN = sheet_tokens, sample_bring, SHEETS_OPEN
        self.gen = torch.Generator(device=self.dev).manual_seed(seed)
        self.series_rng = np.random.default_rng(seed)
        self.calls = 0
        self.checkpoint = checkpoint.name

    def choose_bring(self, own, foe, *, series_history=None):
        """Select before seeing the human's actual bring-four.

        BO3 uses upstream lead_rule_v3 and series_pick when the checkpoint
        contains bring values, or the upstream conditioned head picker.
        The rival receives only the opponent's declared open sheet.
        """
        torch = self.torch
        token = self.SHEETS_OPEN.set(True)
        try:
            x = np.concatenate([self.sheet_tokens(own, FORMAT),
                                self.sheet_tokens(public_sheet(foe), FORMAT, as_opponent=True)])[None]
            with torch.inference_mode():
                xt = torch.from_numpy(x).to(self.dev)
                rule = {}
                if series_history:
                    from vgc_trainer.showdown.sheets import lead_rule_v3
                    rule = lead_rule_v3(series_history, self.series_rng.random())
                four = None
                if self.value_bring is not None:
                    from vgc_suite.core.bring import series_pick
                    from vgc_trainer.bring_value import value_draw
                    four = series_pick(self, xt[0], rule, self.gen)
                    if four is None and not rule:
                        net, temp = self.value_bring
                        four = value_draw(net, xt, temp, self.gen)[0][0].tolist()
                lead, back, _ = self.preview(xt)
                if four is None and rule:
                    from vgc_suite.core.h2h import _backs, _bring_outside
                    lead_scores = lead[0].float().cpu().numpy()
                    back_scores = back[0].float().cpu().numpy()
                    if "force_lead" in rule:
                        pair = tuple(int(i) for i in rule["force_lead"])
                        four = [*pair, *_backs(back_scores, pair, self.series_rng)]
                    elif "avoid_leads" in rule:
                        four = _bring_outside(lead_scores, back_scores,
                                              [set(p) for p in rule["avoid_leads"]], self.series_rng)
                if four is None:
                    four = self.sample_bring(lead, back, self.gen)[0][0].tolist()
        finally:
            self.SHEETS_OPEN.reset(token)
        result = [int(i) for i in four]
        if len(result) != 4 or len(set(result)) != 4 or any(not 0 <= i < 6 for i in result):
            raise RuntimeError("Model returned invalid bring-four")
        return result

    def preview_hint(self, own, foe):
        """Top three preview-head outcomes; only the opponent's open sheet.

        No true rival selection, private spreads, rollout or rival RNG use.
        Probabilities are model selection preferences, not win rates.
        """
        from vgc_suite.core.preview_advisor import head_view, head_orders
        from openvgc_preview_matrix import candidate_options
        token = self.SHEETS_OPEN.set(True)
        try:
            visible = public_sheet(foe)
            probs = head_view(self, own, visible, FORMAT)
            orders = head_orders(self, own, visible, FORMAT)
            options = candidate_options(own, orders, probs, None, limit=3)
        finally:
            self.SHEETS_OPEN.reset(token)
        if not options or any(not 0 <= o["probability"] <= 1 for o in options):
            raise RuntimeError("Invalid preview hint")
        return {"source": "Value" if self.value_bring is not None else "Fast", "options": [
            {"bring": o["bring"], "probability": o["probability"]} for o in options
        ]}

    def position_value(self, pool, side, bring):
        """Value head alone; human observation, no search or rival RNG."""
        import math
        if self.needs_calc:
            raise RuntimeError("Evaluation requires the verified no-calc checkpoint")
        torch = self.torch
        obs = self.Observation.empty(1)
        pool.observe(side, obs.field, obs.mon_ids, obs.mon_features, obs.history)
        inputs = tuple(torch.from_numpy(a).to(self.dev) for a in
                       (obs.field, obs.mon_ids, obs.mon_features, obs.history))
        inputs += (torch.tensor([bring], device=self.dev),)
        with torch.inference_mode():
            value = float(self.net.values(*inputs)[0].item())
        if not math.isfinite(value):
            raise RuntimeError("Non-finite position value")
        return {"value": value, "score": min(1.0, max(0.0, (value + 1) / 2)),
                "source": "Fast"}

    def coach(self, pool, side, bring):
        """Deterministic Fast suggestion from the human observation only.

        No search on the true opponent state, no actual hidden spreads or
        opponent bring indices, and no consumption of the rival generator.
        """
        import math
        if self.needs_calc:
            raise RuntimeError("Coach requires the verified no-calc checkpoint")
        torch = self.torch
        obs = self.Observation.empty(1)
        mask = self.Masks.empty(1)
        self.read_masks(pool, mask)
        if not mask.to_move[0, side]:
            raise ValueError("Coach requires a human decision")
        pool.observe(side, obs.field, obs.mon_ids, obs.mon_features, obs.history)
        inputs = tuple(torch.from_numpy(a).to(self.dev) for a in
                       (obs.field, obs.mon_ids, obs.mon_features, obs.history))
        inputs += (torch.tensor([bring], device=self.dev),)
        rows = np.array([0], dtype=np.int64)
        generator = torch.Generator(device=self.dev).manual_seed(0)
        with torch.inference_mode():
            out = self.net.act(inputs,
                torch.from_numpy(mask.bits_at(rows, side)).to(self.dev),
                torch.from_numpy(mask.gimmick_codes_at(rows, side)).to(self.dev),
                torch.from_numpy(mask.min_switches[rows, side]).to(self.dev),
                generator, temperature=0.0)
        value = float(out["value"][0].item())
        if not math.isfinite(value):
            raise RuntimeError("Non-finite coach value")
        # Upstream agent.py maps value with (v+1)/2, clipped to [0,1].
        # This is a position score, NOT a calibrated win probability.
        return {"value": value, "score": min(1.0, max(0.0, (value + 1) / 2)),
                "actions": out["actions"][0].cpu().tolist(), "source": "Fast"}

    def bind(self, teams, bring):
        """Bind to a fixed game; own roster indices match engine action frame."""
        own_bring = deepcopy(bring)
        guesses = None
        if self.needs_calc:
            from vgc_trainer.search import guessed_spreads
            from vgc_trainer.showdown.live_search import spread_source
            sheets = [public_sheet(t) for t in teams]
            estimated = guessed_spreads(sheets, spread_source(None))
            guesses = [[(nature, points, "") for nature, points in row] for row in estimated]

        def policy(pool, side):
            torch = self.torch
            obs = self.Observation.empty(1)
            mask = self.Masks.empty(1)
            self.read_masks(pool, mask)
            if not mask.to_move[0, side]:
                raise RuntimeError("Policy called when side cannot move")
            pool.observe(side, obs.field, obs.mon_ids, obs.mon_features, obs.history)
            inputs = tuple(torch.from_numpy(a).to(self.dev) for a in
                           (obs.field, obs.mon_ids, obs.mon_features, obs.history))
            inputs += (torch.tensor([own_bring[side]], device=self.dev),)
            if guesses is not None:
                foe = 1 - side
                # Routing guessed public spreads into engine slots is internal;
                # neither the true spreads nor the foe's bring indices enter the net.
                pool.set_guesses([0], side, [[guesses[foe][i] for i in own_bring[foe]]])
                calc = np.zeros((1, self.ve.CALC_FEATURES), dtype=np.float32)
                pool.calc(side, calc)
                inputs += (torch.from_numpy(calc).to(self.dev),)
            rows = np.array([0], dtype=np.int64)
            with torch.inference_mode():
                out = self.net.act(inputs,
                    torch.from_numpy(mask.bits_at(rows, side)).to(self.dev),
                    torch.from_numpy(mask.gimmick_codes_at(rows, side)).to(self.dev),
                    torch.from_numpy(mask.min_switches[rows, side]).to(self.dev),
                    self.gen, temperature=1.0)
            self.calls += 1
            return out["actions"][0].cpu().tolist()

        return policy


def smoke(device):
    fixture_path = Path(__file__).resolve().parents[1] / "scripts/openvgc-rewind-smoke.py"
    team = runpy.run_path(str(fixture_path))["TEAM"]
    start = perf_counter()
    bot = FastPolicy(device=device)
    print(f"Loaded {bot.checkpoint} on {bot.dev}; calc={bot.needs_calc}", flush=True)
    rival_bring = bot.choose_bring(team, team)
    # Test the real pinned upstream rule and native conditioned head picker.
    from vgc_trainer.showdown.sheets import lead_rule_v3
    from vgc_trainer.showdown.chaos import HIGH_CHAOS
    loss = {"lead": rival_bring[:2], "won": False, "chaos": 0.0}
    avoided = bot.choose_bring(team, team, series_history=[loss])
    assert set(avoided[:2]) != set(rival_bring[:2])
    win = dict(loss, won=True)
    assert lead_rule_v3([win], 0.0) == {"force_lead": rival_bring[:2]}
    assert lead_rule_v3([dict(loss, chaos=HIGH_CHAOS)], 0.0) == {}
    # Seed the separate rule RNG to guarantee the native keep-winning branch.
    bot.series_rng = np.random.default_rng(0)
    kept = bot.choose_bring(team, team, series_history=[win])
    assert kept[:2] == rival_bring[:2]
    # A prior loss excludes that unordered lead even after a later win.
    assert lead_rule_v3([loss, win], 0.0) == {"avoid_leads": [rival_bring[:2]]}
    assert len(set(avoided)) == len(set(kept)) == 4
    print("PASS: upstream BO3 lead adaptation, legal reserves, high-chaos native rule", flush=True)
    # Exercise the actual optional bring-value head on the installed checkpoint.
    from vgc_trainer.bring_value import load_bring_value
    from vgc_suite.core.bring import setting
    ck = bot.torch.load(str(Path(installation()[0]) / "models" / CHECKPOINT), map_location=bot.dev)
    value_net = load_bring_value(ck, bot.dev)
    del ck
    if value_net is not None:
        bot.value_bring = (value_net, setting("practice")["temp"])
        value_pick = bot.choose_bring(team, team)
        assert len(set(value_pick)) == 4
        avoided_value = bot.choose_bring(team, team, series_history=[loss])
        assert set(avoided_value[:2]) != set(loss["lead"])
        bot.series_rng = np.random.default_rng(0)
        kept_value = bot.choose_bring(team, team, series_history=[win])
        assert kept_value[:2] == win["lead"]
        rng = bot.gen.get_state().clone()
        value_hint = bot.preview_hint(team, team)
        assert value_hint["source"] == "Value" and len(value_hint["options"]) == 3
        assert bot.torch.equal(rng, bot.gen.get_state())
        print("PASS: native value bring, BO3 restrictions, value preview hint", flush=True)
        bot.value_bring = None
        del value_net
    else:
        print("SKIP: installed checkpoint has no bring_value weights; head fallback", flush=True)
    preview_rng = bot.gen.get_state().clone()
    preview_calls = bot.calls
    preview_hint = bot.preview_hint(team, team)
    assert preview_hint == bot.preview_hint(team, public_sheet(team))
    assert preview_hint["source"] == "Fast" and len(preview_hint["options"]) == 3
    assert set(preview_hint) == {"source", "options"}
    assert all(set(o) == {"bring", "probability"} and len(set(o["bring"])) == 4
               and all(0 <= i < 6 for i in o["bring"]) for o in preview_hint["options"])
    assert all(a["probability"] >= b["probability"]
               for a, b in zip(preview_hint["options"], preview_hint["options"][1:]))
    assert bot.calls == preview_calls and bot.torch.equal(preview_rng, bot.gen.get_state())
    print("PASS: preview suggestions use public sheet, preserve rival RNG and return valid ranked picks", flush=True)
    teams = [team, team]
    bring = [[0, 1, 2, 3], rival_bring]
    session = Session(teams, bring, 4242, bot.bind(teams, bring))
    first = session.player_request()
    rng = bot.gen.get_state().clone()
    calls = bot.calls
    evaluation = session.evaluate(bot.position_value, revision=first["revision"])
    assert evaluation == session.evaluate(bot.position_value, revision=first["revision"])
    assert 0 <= evaluation["score"] <= 1
    hint = session.coach(bot.coach, revision=first["revision"])
    assert abs(hint["value"] - evaluation["value"]) < 1e-4
    assert hint == session.coach(bot.coach, revision=first["revision"])
    assert hint["revision"] == first["revision"] and 0 <= hint["score"] <= 1
    assert bot.calls == calls and bot.torch.equal(rng, bot.gen.get_state())
    expected = dict(first, assisted=True)
    assert session.player_request() == expected
    print(f"PASS: deterministic coach, legal recommendation, no rival RNG/state mutation; score={hint['score']:.3f}", flush=True)
    for i in range(12):
        req = session.player_request()
        if req["status"] != -1:
            break
        human = _greedy(session._restore(req["node"]), 0, 4342 + 2*i) if req["human_to_move"] else None
        t = perf_counter()
        result = session.advance(human, revision=req["revision"])
        print(f"Decision {i+1}: turn={result['turn']} pending={result['pending']} elapsed={(perf_counter()-t)*1000:.1f} ms", flush=True)
    end = session.player_request()
    assert bot.calls >= 2 and len(end["history"]) >= 3
    calls = bot.calls
    saved = session._nodes[end["node"]].state
    session._restore(end["node"])
    rewound = session.rewind(0, revision=end["revision"])
    assert rewound["assisted"] and rewound["node"] == 0 and bot.calls == calls
    assert session._nodes[end["node"]].state == saved
    first = _greedy(session._restore(0), 0, 4342)
    branch = session.advance(first, revision=rewound["revision"])
    assert branch["node"] != end["node"] and bot.calls == calls + 1
    session._restore(end["node"])
    session._restore(branch["node"])
    assert bot.calls == calls + 1
    print(f"PASS: checkpoint, preview, legal Fast inference, rewind without inference, new branch ({(perf_counter()-start):.2f} s)", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument("--device", default=None)
    args = parser.parse_args()
    if not args.smoke:
        parser.error("use --smoke")
    smoke(args.device)
