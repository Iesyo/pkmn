import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");

test("matchup validates both sides and uses the same replay-independent preview engine and cache",()=>{
  const worker=read("battle_lab/openvgc_audit.py"),matrix=read("battle_lab/openvgc_preview_matrix.py"),adaptive=read("battle_lab/openvgc_preview_adaptive.py");
  assert.ok(worker.includes('team, _ = validated(request["teamPaste"], exact=True)'));
  assert.ok(worker.includes('rival, inferred = validated(request["rivalPaste"])'));
  assert.ok(worker.includes('matrix = evaluate_preview_matrix([team, rival],'));
  assert.ok(worker.includes('"p2": "inferred_spreads" if inferred else "paste"'));
  assert.ok(matrix.includes("if public_log is not None else None"));
  assert.ok(matrix.includes("run_adaptive(CACHE_PATH,cache_key")&&matrix.includes("file_digest(checkpoint)"));
  assert.ok(adaptive.includes("BASE_GAMES = 16")&&adaptive.includes("if refine and selected:"));
});
test("matchup has its own job routes and current-format loopback guard",()=>{
  const worker=read("battle_lab/openvgc_audit.py"),proxy=read("app/api/battle-lab/[...path]/route.ts");
  assert.ok(worker.includes('@app.post("/openvgc-matchup")')&&worker.includes('@app.get("/openvgc-matchup/{job_id}")')&&worker.includes('@app.post("/openvgc-matchup/{job_id}/cancel")'));
  assert.ok(worker.includes('previous.get("request") != request.model_dump()'));
  assert.ok(worker.includes('spawn(root, python, data, "", "matchup", job_id=request.jobId)'));
  assert.ok(proxy.includes('["openvgc-audit", "openvgc-sparring", "openvgc-matchup", "openvgc-matchup-replays"]')&&proxy.includes("status.format !== season?.battleFormat"));
});
test("matchup keeps simulations scoped to both pastes and preserves completed base after failed refinement",()=>{
  const view=read("components/vgc/openvgc-matchup.tsx"),war=read("components/vgc/war-room.tsx"),panel=read("components/vgc/replay-analyzer-dialog.tsx"),spar=read("components/vgc/openvgc-sparring.tsx");
  assert.ok(view.includes("a.teamPaste === b.teamPaste && a.rivalPaste === b.rivalPaste && a.format === b.format"));
  assert.ok(view.includes('run.baseline && (next.phase === "cancelled" || next.phase === "error"'));
  assert.ok(view.includes("e.status===404")&&view.includes('phase:"queued",message:"Comprobando'));
  assert.ok(view.includes("onRefine={()=>void start(true)}")&&view.includes('side="p1" planning'));
  assert.ok(panel.includes("sorted.filter(i=>scores[i]!=null).slice(0,3)"));
  assert.ok(war.includes('status: "exact", sets, paste, error: ""')&&war.includes('hidden={mode !== "matchup"}'));
  assert.ok(war.includes('Análisis estructural complementario (heurístico, no win rate)'));
  assert.ok(war.includes("preparedRival={preparedRival}")&&spar.includes("launch(true,preparedRival)")&&spar.includes("if(!manual&&!prepared)"));
});


test("matchup has a unified dark report without reusing the audit matchup wrapper",()=>{
  const view=read("components/vgc/openvgc-matchup.tsx"),panel=read("components/vgc/replay-analyzer-dialog.tsx"),audit=read("components/vgc/openvgc-audit-report.tsx");
  const report=audit.slice(audit.indexOf("export function OpenVgcSingleMatchupReport("),audit.indexOf("export function OpenVgcAuditReport("));
  assert.ok(view.includes("<RosterHeader roster={own}/>")&&view.includes("<RosterHeader roster={rival} rival/>"));
  assert.ok(view.includes("<OpenVgcMatchupSummary detail={detail}/>")&&view.includes("<OpenVgcSingleMatchupReport detail={detail}/>"));
  assert.ok(panel.includes('const surface=planning?"rounded-2xl border border-white/10 bg-slate-950/40')&&panel.includes('bg-[#e2e8e4]'));
  assert.ok(report.includes('id:"mine",label:"Tu equipo"')&&report.includes('id:"theirs",label:"Equipo rival"')&&report.includes('id:"crosses",label:"Cruces frecuentes"'));
  assert.ok(report.includes('mon={selected.mon}')&&!report.includes("<MatchupCard"));
  assert.ok(audit.includes("planning && rival && mon.score_when_brought!=null ? 1-mon.score_when_brought"));
  assert.ok(audit.includes("muestra independiente de la matriz"));
});


test("matchup summary ranks evaluated full plans and renders only one matrix at a time",()=>{
  const view=read("components/vgc/openvgc-matchup.tsx"),audit=read("components/vgc/openvgc-audit-report.tsx"),panel=read("components/vgc/replay-analyzer-dialog.tsx");
  const summary=audit.slice(audit.indexOf("export function OpenVgcMatchupSummary"),audit.indexOf("export function OpenVgcObservedMatchupMatrix"));
  const report=audit.slice(audit.indexOf("export function OpenVgcSingleMatchupReport"),audit.indexOf("export function OpenVgcAuditReport"));
  assert.ok(summary.includes("c.screen_games===v?.screening_games")&&summary.includes("Number.isFinite(c.screen_score)).slice(0,3)"));
  assert.ok(summary.includes('v?.recommended_method==="plan"')&&summary.includes("Conservar selección libre"));
  assert.ok(summary.includes("pct(c.screen_score)")&&summary.includes("pct(v.optimized.score)"));
  assert.ok(view.includes('const showObserved=canSwitchMatrix&&matrixMode==="free"'));
  assert.ok(view.includes("{showObserved&&detail?")&&view.includes("<OpenVgcObservedMatchupMatrix detail={detail}/></div>:<PreviewMatrixPanel"));
  assert.ok(view.includes("showCandidates={!detail?.plan_validation?.candidates}")&&panel.includes("planning&&showCandidates"));
  assert.ok(view.includes("Rendimiento en combate · movimientos, objetivos y KOs</summary><OpenVgcSingleMatchupReport"));
  assert.ok(view.includes("{rival&&<RivalPastePanel key={rivalPaste} paste={rivalPaste}/>}"));
  assert.ok(!view.includes("PokéPaste del rival</summary>")&&view.includes("<DeclaredRivalSetsGrid sets={sets} threeColumns/>"));
  assert.ok(!report.includes("PlanValidationPanel")&&!report.includes("OpenVgcObservedMatchupMatrix"));
});

test("matchup replay demos start automatically, stay visible and share the native viewer",()=>{
  const worker=read("battle_lab/openvgc_audit.py"),demo=read("battle_lab/openvgc_matchup_demo.py"),view=read("components/vgc/openvgc-matchup.tsx"),spar=read("components/vgc/openvgc-sparring.tsx");
  assert.ok(worker.includes('@app.post("/openvgc-matchup-replays")')&&worker.includes('"kind": "matchup_replays"'));
  assert.ok(worker.includes('from openvgc_matchup_demo import generate_demos')&&worker.includes('trace_dir = root / "sparring-trace"'));
  assert.ok(demo.includes('session.advance_selfplay(policy')&&demo.includes('session.export_public_replay({})'));
  assert.ok(!demo.includes("HistoryStore")&&demo.includes('"source": "matchup_demo"'));
  assert.ok(view.includes('autoStarted.current.has(sourceId)')&&view.includes('void generateReplays();'));
  assert.ok(view.includes('autoStarted.current.add(sourceId)')&&view.includes('phase:"error",message'));
  assert.ok(view.includes('demostraciones independientes')&&!view.includes('Generar ejemplos'));
  const replaySection=view.indexOf('aria-label="Repeticiones del bot"');
  assert.ok(replaySection>view.indexOf('<RivalPastePanel key={rivalPaste}'));
  assert.ok(replaySection>view.indexOf('aria-label="Matriz del matchup"'));
  assert.ok(replaySection>view.indexOf('<OpenVgcSingleMatchupReport detail={detail}/>'));
  assert.ok(replaySection>view.indexOf('Cancelar cálculo</Button>'));
  assert.ok(view.includes('record.selection.own.map')&&view.includes('setDemoSelected(record.id);setDemoOpen(true)'));
  assert.ok(demo.includes('GAMES_PER_METHOD = 5')&&demo.includes('records.append(record)')&&!demo.includes('found.setdefault'));
  assert.ok(worker.includes('count = len(report["records"])')&&worker.includes('target = report["target"]'));
  assert.ok(worker.includes('code is None and job.get("kind") in ("matchup", "matchup_replays")'));
  assert.ok(view.includes('<NativeSparringAnalyzer key={selectedReplay.id} record={selectedReplay}/>')&&spar.includes('const demo=record.source==="matchup_demo"'));
  assert.ok(view.includes("demo?.sourceId===display?.id")&&view.includes("demoRunning||lock.current"));
});


test("saved matchups and separate manual batches use the exact matchup and do not trigger full analysis",()=>{
  const view=read("components/vgc/openvgc-matchup.tsx"),worker=read("battle_lab/openvgc_audit.py");
  assert.ok(worker.includes('@app.post("/openvgc-matchup/saved")')&&worker.includes('MatchupStore().save_analysis')&&worker.includes('MatchupStore().save_replays'));
  assert.ok(view.includes('requestSaved({teamPaste,rivalPaste,format})')&&view.includes('autoStarted.current.add(analysis.id)'));
  assert.ok(view.includes('record.selection.rival.map')&&view.includes('Regenerar 10 batallas')&&view.includes('Elegir lead y back'));
  assert.ok(view.includes('generateReplays(demoMode,manualPlan)')&&view.includes('mode,sourceId,jobId:id'));
  assert.ok(view.includes('withDemoBaseline')&&view.includes('current?.job.savedAt'));
});
