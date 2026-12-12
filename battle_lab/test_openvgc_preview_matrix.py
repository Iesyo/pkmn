import unittest
from battle_lab.openvgc_preview_matrix import actual_pick, candidate_options, summarize_cells

class PreviewMatrixTests(unittest.TestCase):
    def test_real_pick_is_preserved_and_incomplete_not_guessed(self):
        sheet=[{"species":n} for n in ["A","B","C","D","E","F"]]
        log="|switch|p1a: A|A, L50|100/100\n|switch|p1b: B|B, L50|100/100\n|turn|1\n|switch|p1a: C|C, L50|100/100\n|switch|p1b: D|D, L50|100/100\n|win|P"
        real=actual_pick(log,"p1",sheet)
        self.assertEqual(real,[0,1,2,3])
        self.assertIsNone(actual_pick(log.replace("|switch|p1b: D|D, L50|100/100\n",""),"p1",sheet))
        self.assertIsNone(actual_pick(log.replace("|win|P",""),"p1",sheet))
        picks=candidate_options(sheet,[[0,1,4,5],[0,2,4,5],[0,1,2,3]],[.6,.3,.1],real,2)
        self.assertEqual(len(picks),2)
        self.assertTrue(picks[1]["actual"])
        self.assertEqual(picks[1]["back"],["C","D"])
    def test_missing_cells_stay_unknown(self):
        matrix,counts=summarize_cells([32,20,64,0],[64,63,64,0],[1,2],[1,2])
        self.assertEqual(matrix,[[.5,None],[1,None]])
        self.assertEqual(counts,[[64,63],[64,0]])

if __name__=="__main__":
    unittest.main()
