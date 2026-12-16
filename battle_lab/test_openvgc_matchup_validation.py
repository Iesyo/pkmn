import unittest
from openvgc_matchup_validation import matrix_sample_budget, observed_matrix, pick_key, recommended_plan

class MatchupValidationTests(unittest.TestCase):
    def test_budget_counts_actual_matrix_samples_even_if_cached_or_refined(self):
        matrix={"matrix":[[.5]*10 for _ in range(10)],"counts":[[16]*10 for _ in range(10)],
                "cached_samples":1600,"simulated_samples":0}
        self.assertEqual(matrix_sample_budget(matrix),1600)
        for i in range(35):
            row,col=divmod(i,10)
            matrix["counts"][row][col]=64
        self.assertEqual(matrix_sample_budget(matrix),3280)
        matrix["matrix"][0][0]=None
        self.assertEqual(matrix_sample_budget(matrix),3216)
        matrix["counts"].pop()
        with self.assertRaises(ValueError):
            matrix_sample_budget(matrix)

    def test_matrix_ranking_uses_normalized_rival_weights_and_excludes_partial(self):
        rows=[{"bring":[0,1,2,3]},{"bring":[2,3,0,1]},{"bring":[1,2,3,4]}]
        matrix={"rows":rows,"columns":[{"probability":.6},{"probability":.2}],
                "matrix":[[.8,.25],[.5,1.0],[1.0,None]]}
        i,score=recommended_plan(matrix)
        self.assertEqual(i,0)
        self.assertAlmostEqual(score,.6625)
        matrix["matrix"]=[[None,.25],[.5,None],[1.0,None]]
        with self.assertRaises(ValueError):
            recommended_plan(matrix)

    def test_empirical_matrix_preserves_lead_backline_and_missing_cells(self):
        own=[{"species":"A"+str(i)} for i in range(6)]
        foe=[{"species":"B"+str(i)} for i in range(6)]
        records=[([0,1,2,3],[0,1,2,3],1.0),([1,0,3,2],[1,0,3,2],.5),
                 ([2,3,0,1],[0,2,1,3],0.0)]
        result=observed_matrix(records,own,foe)
        self.assertEqual(result["games"],3)
        self.assertEqual(result["counts"],[[2,0],[0,1]])
        self.assertEqual(result["matrix"],[[.75,None],[None,0.0]])
        self.assertEqual(result["rows"][0]["lead"],["A0","A1"])
        self.assertEqual(result["rows"][1]["lead"],["A2","A3"])
        self.assertEqual(result["rows"][1]["back"],["A0","A1"])

    def test_pick_key_rejects_invalid_slots(self):
        for bad in ([0,0,1,2],[0,1,2,6],[0,1,2],[-1,1,2,3]):
            with self.assertRaises(ValueError):
                pick_key(bad)

    def test_matched_schedule_resolves_canonical_species_and_flips_score(self):
        import contextvars
        import sys
        from types import SimpleNamespace
        from unittest.mock import patch
        import numpy as np
        from openvgc_matchup_validation import validate_plan

        mine=[{"species":x} for x in ["F","E","D","C","B","A"]]
        foe=[{"species":"R"+str(i)} for i in range(6)]
        matrix={"rows":[{"bring":[0,1,2,3],"lead":["A","B"],"back":["C","D"]}],
                "columns":[{"probability":1.0}],"matrix":[[.7]],"counts":[[1600]]}
        calls=[]
        sheets=contextvars.ContextVar("test_sheets",default=False)
        class Stats:
            def __init__(self,n,teams):
                self.games=0;self.points=0.0
            def _slots(self,n): pass
            def report(self,opp):
                return {"games":self.games,"score":round(self.points/self.games,3)}
        class Gen:
            def __init__(self,device): assert device=="cpu"
            def manual_seed(self,seed): pass
        def draw(agent,x,gen):
            # Distinct side-zero and side-one selections.
            return np.tile([[0,1,2,3],[1,2,3,4]],(len(x)//2,1)),None,None
        def play(policy,teams,cells,n,dev,seed,fmt,watch,progress,batch):
            assert dev=="cpu" and batch==128
            side=watch.mine_side
            assert sheets.get()
            calls.append((side,seed,cells))
            # Side-relative points: free loses, forced wins.
            forced=len(calls)>2
            own_points=float(forced)
            points=np.full(len(cells),own_points if side==0 else 1-own_points)
            watch.games+=len(cells)
            watch.points+=len(cells)*own_points
            progress(len(cells),len(cells))
            return points,np.ones(len(cells),dtype=int)
        def to_device(a,dev):
            assert dev=="cpu"
            return a
        mods={
            "torch":SimpleNamespace(Generator=Gen,from_numpy=lambda a:SimpleNamespace(to=lambda dev:to_device(a,dev))),
            "vgc_suite.core.bring":SimpleNamespace(pilot_agent=lambda *a:SimpleNamespace(policy="fake"),draw=draw,picker_of=lambda a:"value"),
            "vgc_suite.core.selfplay":SimpleNamespace(play_fixed=play),
            "vgc_suite.core.matchup_stats":SimpleNamespace(MatchupStats=Stats),
            "vgc_suite.core.validator":SimpleNamespace(_ci=lambda p,n:[p,p]),
            "vgc_trainer.batch":SimpleNamespace(preview_inputs=lambda e,p:np.zeros((len(p),2,12,1))),
            "vgc_trainer.env":SimpleNamespace(VecEnv=lambda *a,**kw:object(),SHEETS_OPEN=sheets),
        }
        ticks=[]
        with patch.dict(sys.modules,mods):
            result=validate_plan(mine,foe,matrix,"fake","cpu","fmt",lambda *a:ticks.append(a))
        self.assertEqual(result["requested_games"],1600)
        self.assertEqual(result["baseline"]["games"],1600)
        self.assertEqual(result["optimized"]["games"],1600)
        self.assertEqual(ticks[-1][1:],(3200,3200))
        self.assertEqual(result["baseline"]["score"],0.0)
        self.assertEqual(result["optimized"]["score"],1.0)
        self.assertEqual(result["delta"],1.0)
        self.assertEqual(result["optimized"]["my_bring"],{"lead":["B","A"],"back":["D","C"]})
        self.assertEqual(result["observed_matrix"]["games"],1600)
        for free,forced in zip(calls[:2],calls[2:]):
            side,seed,cells=free
            self.assertEqual((side,seed),forced[:2])
            self.assertEqual([c[1-side] for c in cells],[c[1-side] for c in forced[2]])
            self.assertTrue(all(pick_key(c[side])==(4,5,2,3) for c in forced[2]))
        self.assertFalse(sheets.get())

if __name__ == "__main__":
    unittest.main()
