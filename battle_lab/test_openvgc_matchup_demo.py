import unittest
from unittest.mock import Mock
from openvgc_matchup_demo import checked_plan, generate_demos, play_demo, MAX_ATTEMPTS_PER_METHOD

class MatchupDemoTests(unittest.TestCase):
    def setUp(self):
        self.teams=[[{"species":f"{side}{i}"} for i in range(6)] for side in ("A","B")]
        self.bot=Mock(checkpoint="test")
        self.bot.choose_bring.return_value=[0,1,2,3]
        self.plan=[4,5,1,2]

    def test_demos_are_bounded_independent_and_forced_plan_is_preserved(self):
        seen=[]
        seeds=set()
        def play(teams,bring,bot,method,seed):
            seen.append((method,bring))
            seeds.add(seed)
            return {"result":"win" if len(seen)%2 else "loss","method":method}
        report=generate_demos(self.teams,self.plan,self.bot,lambda *a:None,play=play)
        self.assertEqual(report["attempts"],{"free":2,"plan":2})
        self.assertEqual(len(report["records"]),4)
        self.assertTrue(report["independent"])
        self.assertEqual(len(seeds),4)
        self.assertEqual(seen[0][1][0],[0,1,2,3])
        self.assertEqual(seen[2][1][0],[4,5,1,2])
        self.assertEqual(seen[3][1][0],[5,4,1,2])

    def test_missing_outcome_is_not_fabricated(self):
        report=generate_demos(self.teams,self.plan,self.bot,lambda *a:None,
                              play=lambda *a:{"result":"win"})
        self.assertEqual(report["attempts"],dict.fromkeys(("free","plan"),MAX_ATTEMPTS_PER_METHOD))
        self.assertEqual(len(report["records"]),2)
        self.assertTrue(all(r["result"]=="win" for r in report["records"]))
        report=generate_demos(self.teams,self.plan,self.bot,lambda *a:None,play=lambda *a:None)
        self.assertEqual(report["records"],[])
        self.assertEqual(report["unfinished"],report["attempts"])

    def test_native_archive_uses_actual_terminal_status_and_public_trace(self):
        session=Mock()
        session.player_request.return_value={"status":-1,"revision":0,"trace_available":True}
        session.advance_selfplay.return_value={"status":1,"revision":1}
        bring=[self.plan,[0,1,2,3]]
        session.export_public_replay.return_value={"trace_available":True,"own_bring":self.plan,
            "positions":[{"resolved_turn":1,"status":1}]}
        factory=Mock(return_value=session)
        record=play_demo(self.teams,bring,self.bot,"plan",4,session_factory=factory)
        self.assertEqual(record["result"],"loss")
        self.assertEqual(record["source"],"matchup_demo")
        self.assertEqual(record["selection"]["own"],["A4","A5","A1","A2"])
        self.assertEqual(record["turns"],1)
        session.advance_selfplay.assert_called_once_with(self.bot.bind.return_value,revision=0)
        session.export_public_replay.return_value["positions"][0]["status"]=0
        with self.assertRaises(RuntimeError):
            play_demo(self.teams,bring,self.bot,"plan",4,session_factory=factory)

    def test_invalid_plan_and_absent_trace_fail_explicitly(self):
        for bad in ([0,0,1,2],[0,1,2,6],[False,1,2,3]):
            with self.assertRaises(ValueError): checked_plan(bad)
        session=Mock()
        session.player_request.return_value={"status":-1,"trace_available":False}
        with self.assertRaises(RuntimeError):
            play_demo(self.teams,[self.plan,[0,1,2,3]],self.bot,"free",2,session_factory=Mock(return_value=session))
        session.advance_selfplay.assert_not_called()

if __name__=="__main__":
    unittest.main()
