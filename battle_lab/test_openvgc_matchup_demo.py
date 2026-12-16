import unittest
from unittest.mock import Mock
from openvgc_matchup_demo import checked_plan, generate_demos, play_demo, GAMES_PER_METHOD, MAX_ATTEMPTS_PER_METHOD

class MatchupDemoTests(unittest.TestCase):
    def setUp(self):
        self.teams=[[{"species":f"{side}{i}"} for i in range(6)] for side in ("A","B")]
        self.bot=Mock(checkpoint="test")
        self.bot.choose_bring.return_value=[0,1,2,3]
        self.plan=[4,5,1,2]

    def test_demos_keep_five_complete_games_per_method_and_preserve_plan(self):
        seen=[]
        seeds=set()
        ticks=[]
        def play(teams,bring,bot,method,seed):
            seen.append((method,bring))
            seeds.add(seed)
            return {"result":"win" if len(seen)%2 else "loss","method":method}
        report=generate_demos(self.teams,self.plan,self.bot,lambda *a:ticks.append(a),play=play)
        self.assertEqual(report["attempts"],{"free":5,"plan":5})
        self.assertEqual(len(report["records"]),10)
        self.assertEqual(report["target"],10)
        self.assertTrue(report["complete"])
        self.assertTrue(report["independent"])
        self.assertEqual(len(seeds),10)
        self.assertEqual(seen[0][1][0],[0,1,2,3])
        self.assertEqual(seen[5][1][0],[4,5,1,2])
        self.assertEqual(seen[6][1][0],[5,4,1,2])
        self.assertEqual(ticks[-1][1:],(10,10))
        self.assertEqual([r["method"] for r in report["records"]],["free"]*5+["plan"]*5)

    def test_manual_plan_fixes_all_four_slots_and_retains_ten_games(self):
        seen=[]
        def play(teams,bring,bot,method,seed):
            seen.append((method,bring))
            return {"result":"loss","method":method}
        result=generate_demos(self.teams,self.plan,self.bot,lambda *a:None,play=play,mode="manual")
        self.assertEqual(len(result["records"]),10)
        self.assertTrue(result["complete"])
        self.assertEqual(result["plan"],self.plan)
        self.assertTrue(all(method=="manual" and bring==[self.plan,[0,1,2,3]] for method,bring in seen))
        self.assertEqual(self.bot.choose_bring.call_count,10)

    def test_repeated_outcomes_are_never_discarded(self):
        for outcome in ("win","loss","tie"):
            report=generate_demos(self.teams,self.plan,self.bot,lambda *a:None,
                                  play=lambda *a:{"result":outcome})
            self.assertEqual(report["attempts"],dict.fromkeys(("free","plan"),GAMES_PER_METHOD))
            self.assertEqual(len(report["records"]),10)
            self.assertTrue(all(r["result"]==outcome for r in report["records"]))

    def test_incomplete_games_are_replaced_within_the_attempt_budget(self):
        seen={"free":0,"plan":0}
        def play(teams,bring,bot,method,seed):
            seen[method]+=1
            if seen[method]<=2:
                return None
            return {"result":"loss","method":method}
        report=generate_demos(self.teams,self.plan,self.bot,lambda *a:None,play=play)
        self.assertEqual(report["attempts"],dict.fromkeys(("free","plan"),7))
        self.assertEqual(report["unfinished"],dict.fromkeys(("free","plan"),2))
        self.assertTrue(report["complete"])
        self.assertEqual(len(report["records"]),10)

    def test_attempt_limit_does_not_fabricate_completed_games(self):
        report=generate_demos(self.teams,self.plan,self.bot,lambda *a:None,play=lambda *a:None)
        self.assertEqual(report["records"],[])
        self.assertEqual(report["unfinished"],dict.fromkeys(("free","plan"),MAX_ATTEMPTS_PER_METHOD))
        self.assertEqual(report["attempts"],report["unfinished"])
        self.assertFalse(report["complete"])
        self.assertEqual(report["target"],10)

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

