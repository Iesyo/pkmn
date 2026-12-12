import tempfile
import unittest
from pathlib import Path
from battle_lab.openvgc_preview_cache import canonical_teams, fingerprint, simulate_cached

class PreviewCacheTests(unittest.TestCase):
    def test_reuse_partial_and_full_and_isolation(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"cells.db"
            a=([0,1,2,3],[0,1,2,3]); b=([0,1,2,3],[0,2,3,4]); c=([0,1,2,3],[1,2,3,4])
            calls=[]
            def run(cells,progress):
                calls.append(cells); progress(len(cells)*64,len(cells)*64)
                return [40.]*len(cells),[64]*len(cells)
            progress=lambda *_: None
            self.assertEqual(simulate_cached(path,"same",[a,b],64,run,progress)[2],0)
            self.assertEqual(simulate_cached(path,"same",[a,b],64,run,progress)[2],2)
            self.assertEqual(simulate_cached(path,"same",[a,c],64,run,progress)[2],1)
            self.assertEqual(calls,[[a,b],[c]])
            self.assertEqual(simulate_cached(path,"different",[a],64,run,progress)[2],0)
            self.assertEqual(simulate_cached(path,"short",[a],64,lambda *_:([30],[63]),progress)[2],0)
            self.assertEqual(simulate_cached(path,"short",[a],64,run,progress)[2],0)
    def test_identity(self):
        a=[{"species":"A","moves":["x","y"]},{"species":"B"}]; b=[{"species":"C"}]
        first,swap=canonical_teams([a,b])
        second,other=canonical_teams([b,a[::-1]])
        self.assertEqual(first,second);self.assertNotEqual(swap,other)
        f=lambda teams,seed=1:fingerprint(teams,"fmt","checkpoint",64,seed,{"engine":"1"})
        self.assertEqual(f(first),f(second))
        self.assertNotEqual(f(first),f(first,2))
        changed,_=canonical_teams([[{"species":"A","moves":["z","y"]},{"species":"B"}],b])
        self.assertNotEqual(f(first),f(changed))

if __name__=="__main__":
    unittest.main()
