import unittest
from openvgc_matchup_validation import observed_matrix, pick_key, recommended_plan

class MatchupValidationTests(unittest.TestCase):
    def test_matrix_ranking_uses_normalized_rival_weights_and_excludes_partial(self):
        rows=[{"bring":[0,1,2,3]},{"bring":[2,3,0,1]},{"bring":[1,2,3,4]}]
        matrix={"rows":rows,"columns":[{"probability":.6},{"probability":.2}],
                "matrix":[[.75,.25],[.5,1.0],[1.0,None]]}
        i,score=recommended_plan(matrix)
        self.assertEqual(i,0)
        self.assertAlmostEqual(score,.625)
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

if __name__ == "__main__":
    unittest.main()
