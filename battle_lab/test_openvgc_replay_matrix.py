import sys
import unittest
from types import SimpleNamespace, ModuleType
from unittest.mock import patch
from battle_lab.openvgc_replay_matrix import distinct_candidates, response_matrix


class MatrixTests(unittest.TestCase):
    def test_candidates_keep_actual_and_filter_duplicates(self):
        actual = [(1, False), (2, False)]
        a = [(3, False), (4, False)]
        b = [(5, False), (6, False)]
        c = [(7, False), (8, False)]
        self.assertEqual(distinct_candidates(actual, [actual, a, b, a, c], [0.1, 0.4, 0.8, 0.3, float('-inf')]),
                         [tuple(actual), tuple(b), tuple(a)])

    def test_matrix_cells_use_engine_and_preserve_missing_values(self):
        def dec(side, played):
            return SimpleNamespace(side=side, tracker=SimpleNamespace(open_sheets=True), played=played,
                                   shown=4, sheets={'p1': [], 'p2': []}, bring=[0,1,2,3], masks=None,
                                   ctx={}, names=[side], moves=[['move'], []])
        mine, foe = dec('p1', [(1, False),(2,False)]), dec('p2', [(3,False),(4,False)])
        mods = {n: ModuleType(n) for n in ('vgc_suite.core.review', 'vgc_suite.core.positions', 'vgc_suite.core.bundle')}
        mods['vgc_suite.core.review']._played_joint = lambda d: (d.played, [])
        mods['vgc_suite.core.review']._line_label = lambda d, a: str(a)
        mods['vgc_suite.core.review']._seed = lambda *args: 123
        mods['vgc_suite.core.positions'].tracked_request = lambda *args: {}
        mods['vgc_suite.core.positions'].closed_world = lambda *args: {}
        mods['vgc_suite.core.bundle'].live_arm = lambda *args: {}
        class Engine:
            def __init__(self): self.draws = []
            def choose(self, *args, score_also, **kwargs):
                self.last = {'cands':[score_also,[(9,False),(10,False)]], 'q':[0.1,0.5]}
            def turn_rolls(self, *args, **kwargs):
                self.draws.append(self.rng.random())
                self.names = kwargs['foe_names']
                if args[7][0][0] == 9: raise ValueError('illegal')
                return {'value':0.2 if args[6][0][0] == 1 else -0.4}
        with patch.dict(sys.modules, mods):
            engine = Engine()
            matrix = response_matrix(mine, foe, engine, 'test')
            self.assertEqual(matrix['values'], [[0.6,None],[0.3,None]])
            self.assertEqual(matrix['unavailable'], 2)
            self.assertEqual(matrix['actual_row'], 0)
            self.assertEqual(matrix['actual_column'], 0)
            self.assertEqual(engine.names, ['p2'])
            self.assertEqual(len(set(engine.draws)), 1)
            mine.played = None
            self.assertIn('skipped', response_matrix(mine,foe,engine,'test'))
            mine.tracker.open_sheets = False
            self.assertIn('skipped', response_matrix(mine,foe,engine,'test'))


if __name__ == '__main__':
    unittest.main()
