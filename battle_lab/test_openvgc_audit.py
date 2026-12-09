import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from battle_lab import openvgc_audit as audit


def paste(spread=True):
    return '\n\n'.join(f'Mon{i}\nAbility: Test\n' + ('EVs: 0 HP\nHardy Nature\n' if spread else '') + '- A\n- B\n- C\n- D' for i in range(6))


class AuditTests(unittest.TestCase):
    def test_json_and_paste(self):
        self.assertEqual(len(audit.six_blocks(paste())), 6)
        self.assertRaises(ValueError, audit.six_blocks, 'bad')
        self.assertEqual(audit.json_safe({'x': float('nan')}), {'x': None})

    def test_default_installation_and_override(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            default, custom = base / "default", base / "custom"
            for root in (default, custom):
                for name in ("suite/vgc_suite/core/validator.py", "trainer/vgc_trainer/formats.py",
                             "suite/pins.json", "models/" + audit.CHECKPOINT, ".venv/Scripts/python.exe"):
                    path = root / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.touch()
            with patch.object(audit, "DEFAULT_WINDOWS_ROOT", default), patch.dict(os.environ, {
                "OPENVGCENGINE_ROOT": "", "OPENVGCENGINE_PYTHON": "",
            }):
                self.assertEqual(audit.installation(), (default.resolve(), default / ".venv/Scripts/python.exe"))
                os.environ["OPENVGCENGINE_ROOT"] = str(custom)
                self.assertEqual(audit.installation(), (custom.resolve(), custom / ".venv/Scripts/python.exe"))
                os.environ["OPENVGCENGINE_ROOT"] = str(base / "missing")
                with self.assertRaisesRegex(ValueError, "No se encontró"):
                    audit.installation()

    def test_job_flow(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = {
                'suite/vgc_suite/__init__.py': '__version__ = "0.3.0"',
                'suite/vgc_suite/core/models.py': 'from pathlib import Path\ndef newest_checkpoint(): return Path.cwd()/"models/ckpt_61000.pt"',
                'suite/vgc_suite/core/teams.py': '''import json

def validated_sets(paste, fmt, parse_only=False):
    assert fmt == "gen9championsvgc2026regmd"
    if not parse_only: return json.loads(paste)
    if "BAD" in paste: raise ValueError("Unsupported set")
    return [{"ability":"Test", "moves":["A","B","C","D"], "evs":{"hp":0}, "nature":"Hardy"} for _ in paste.split("\\n\\n")]
''',
                'suite/vgc_suite/core/validator.py': '''def run_validation(team, field, checkpoint, **kw):
    assert team[0]["evs"] == {"hp":0}
    assert field[0][1][0]["evs"]["hp"] == 32
    assert kw["weights"] == [1.0]*6
    assert kw["fmt"] is None
    assert kw["search_games"] == 8
    kw["progress"]("test", 48, 48)
    return {"games":48,"opponents":[{"id":r[0]} for r in field],"overall":{"score":0.5}}
''',
                'trainer/vgc_trainer/formats.py': 'CURRENT="gen9championsvgc2026regmd"',
                'trainer/vgc_trainer/amp.py': 'def pick_device(): return "cpu"',
                'trainer/vgc_trainer/search.py': 'def guessed_spreads(teams, corpus): return [[("Adamant",[32,32,0,0,0,2]) for _ in teams[0]]]',
                'trainer/vgc_trainer/showdown/live_search.py': 'def spread_source(fmt): return []',
                'trainer/vgc_engine.py': 'class BattlePool:\n def __init__(self, n): pass\n def register_team(self, team): assert len(team)==6',
                'suite/pins.json': '{}', 'models/ckpt_61000.pt': '',
            }
            for name, content in files.items():
                path = root/name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding='utf-8')
            app = FastAPI()
            service = SimpleNamespace(active_session=None, active_auto_lab=None)
            audit.install_routes(app, service)
            data = {'teamPaste':paste(), 'opponents':[{'id':'bad','label':'Bad','teamPaste':paste()+'BAD'}]+[{'id':str(i),'label':str(i),'teamPaste':paste(False)} for i in range(6)], 'opponentLimit':6,'gamesPerOpponent':8,'mode':'search','teamKey':'test'}
            with patch.dict(os.environ, {'OPENVGCENGINE_ROOT':tmp,'OPENVGCENGINE_PYTHON':sys.executable}), TestClient(app) as client:
                self.assertTrue(client.get('/openvgc-audit/health').json()['ready'])
                self.assertEqual(client.post('/openvgc-audit',json={**data,'gamesPerOpponent':9}).status_code,422)
                service.active_session = object()
                self.assertEqual(client.post('/openvgc-audit',json=data).status_code,409)
                service.active_session = None
                r=client.post('/openvgc-audit',json=data)
                self.assertEqual(r.status_code,200,r.text)
                job=r.json()['id']
                for _ in range(200):
                    state=client.get('/openvgc-audit/'+job).json()
                    if state['phase'] not in audit.ACTIVE: break
                    time.sleep(.025)
                self.assertEqual(state['phase'],'completed',state)
                result=state['result']
                self.assertEqual(result['requestedGames'],48)
                self.assertEqual(len(result['accepted']),6)
                self.assertEqual(result['accepted'][0]['inferredSets'],6)
                self.assertEqual(result['rejected'][0]['id'],'bad')

if __name__=='__main__': unittest.main()
