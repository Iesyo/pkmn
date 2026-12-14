import tempfile
import unittest
from pathlib import Path
from battle_lab.openvgc_preview_adaptive import run_adaptive, refine_indices
from battle_lab.openvgc_preview_cache import simulate_cached

class AdaptiveTests(unittest.TestCase):
    def test_budget_cache_and_real(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"cells.db"
            rows=[{"probability":.1,"actual":i==0} for i in range(10)]
            cols=[{"probability":.1,"actual":j==1} for j in range(10)]
            cells=[([i],[j]) for i in range(10) for j in range(10)]
            calls=[]; snapshots=[]
            def sim(c,n,seed,cb):
                calls.append((len(c),n,seed))
                cb(len(c)*n,len(c)*n)
                return [n/2]*len(c),[n]*len(c)
            def run():
                return run_adaptive(path,"test",cells,rows,cols,10,sim,lambda *_:None,
                                    lambda p,n,k,c,s:snapshots.append((list(n),k)))
            p,n,stats=run()
            self.assertEqual(calls,[(100,16,10),(35,48,50010)])
            self.assertEqual(sum(n),3280)
            self.assertEqual(snapshots[0],([16]*100,35))
            self.assertTrue(all(n[i*10+1]==64 and n[i]==64 for i in range(10)))
            self.assertEqual(stats["simulated_samples"],3280)
            calls.clear()
            p2,n2,stats2=run()
            self.assertEqual(calls,[])
            self.assertEqual((p2,n2),(p,n))
            self.assertEqual(stats2["cached_samples"],3280)
            # A different real pick retains previous refinements and adds only missing mandatory cells.
            rows[0]["actual"]=False; rows[9]["actual"]=True
            _,n3,s3=run()
            self.assertTrue(all(new>=old for old,new in zip(n,n3)))
            self.assertTrue(all(n3[90+j]==64 for j in range(10)))
            self.assertLessEqual(s3["simulated_samples"],480)
    def test_fast_then_optional_refinement(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"cells.db"
            rows=[{"probability":.1,"actual":i==0} for i in range(10)]
            cols=[{"probability":.1,"actual":i==1} for i in range(10)]
            cells=[([i],[j]) for i in range(10) for j in range(10)]
            calls=[]
            def sim(c,n,seed,cb):
                calls.append((len(c),n,seed))
                cb(len(c)*n,len(c)*n)
                return [n/2]*len(c),[n]*len(c)
            def run(refine):
                return run_adaptive(path,"test",cells,rows,cols,10,sim,lambda *_:None,
                                    lambda *_:None,refine=refine)
            _,counts,stats=run(False)
            self.assertEqual(calls,[(100,16,10)])
            self.assertEqual(counts,[16]*100)
            self.assertTrue(stats["refinement_available"])
            calls.clear()
            _,counts,stats=run(True)
            self.assertEqual(calls,[(35,48,50010)])
            self.assertEqual(sum(counts),3280)
            self.assertFalse(stats["refinement_available"])
            calls.clear()
            _,again,stats=run(False)
            self.assertEqual(calls,[])
            self.assertEqual(again,counts)
            self.assertFalse(stats["refinement_available"])

    def test_legacy_and_truncated(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"cells.db"
            cells=[([0],[0]),([1],[0])]
            rows=[{"probability":.5,"actual":False}]*2
            cols=[{"probability":1,"actual":True}]
            simulate_cached(path,"test",cells[:1],64,lambda *_:([32],[64]),lambda *_:None)
            def sim(c,n,seed,cb):
                return [n/2]*len(c),[n if n==16 else n-1]*len(c)
            p,n,s=run_adaptive(path,"test",cells,rows,cols,10,sim,lambda *_:None,lambda *_:None)
            self.assertEqual(n,[64,16])
            self.assertEqual(p,[32,8])
            self.assertEqual(s["cached_samples"],64)
    def test_budget_and_both_actual(self):
        rows=[{"probability":.1,"actual":i==0} for i in range(10)]
        cols=[{"probability":.1,"actual":j==1} for j in range(10)]
        chosen=refine_indices([8]*100,[16]*100,rows,cols)
        self.assertEqual(len(chosen),35)
        self.assertTrue(set(range(10)).issubset(chosen))
        self.assertTrue(set(range(1,100,10)).issubset(chosen))

if __name__=="__main__":
    unittest.main()
