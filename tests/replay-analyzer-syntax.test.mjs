import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { projectReplayPreview } from "../lib/replay-playback.mjs";

for (const name of ["components/vgc/replay-analyzer-dialog.tsx", "components/vgc/replay-turn-scene.tsx", "components/vgc/openvgc-sparring.tsx"]) {
 test(name + " parses without syntax errors", () => {
  const code = readFileSync(new URL("../" + name, import.meta.url), "utf8");
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const errors = source.parseDiagnostics.map(d => {
    const pos = source.getLineAndCharacterOfPosition(d.start ?? 0);
    return `${pos.line + 1}:${pos.character + 1} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
  });
  assert.deepEqual(errors, []);
});
}

test("replay field effects never participate in battlefield sizing",()=>{
  const code=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
  assert.ok(code.includes("h-[clamp(460px,60vh,650px)] w-full min-w-0"));
  assert.ok(code.includes('absolute inset-x-2 top-2 z-10'));
  assert.ok(code.includes('overflow-x-auto overflow-y-hidden whitespace-nowrap'));
  assert.ok(code.includes('pointer-events-none absolute inset-0 z-0 overflow-hidden'));
  assert.ok(code.includes('relative flex h-full min-h-0 flex-col'));
  assert.ok(code.includes('<ReplayFieldEffects effects={replayEffects}')&&!code.includes('!live&&<><ReplayFieldEffects'));
  assert.ok(code.includes('prefers-reduced-motion: reduce'));
  assert.ok(code.includes('eventIndex>0&&!prior.has(e.id)'));
});

test("Mega sprite URLs use verified Showdown names and preserve alternate catalogs",()=>{
 const source=readFileSync(new URL("../lib/pokemon-data.ts",import.meta.url),"utf8");
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 // The sprite resolver does not need the species or move catalog.
 const exports={};
 new Function("exports","require",js)(exports,()=>({default:{species:{},moves:{}}}));
 const root="https://play.pokemonshowdown.com/sprites/";
 for(const [name,slug] of [["Tatsugiri-Curly-Mega","tatsugiri-curlymega"],["Tatsugiri-Droopy-Mega","tatsugiri-droopymega"],["Tatsugiri-Stretchy-Mega","tatsugiri-stretchymega"],["Absol-Mega-Z","absol-megaz"],["Garchomp-Mega-Z","garchomp-megaz"],["Lucario-MegaZ","lucario-megaz"],["Charizard-Mega-Y","charizard-megay"],["Meowstic-M-Mega","meowstic-mmega"]]){
   assert.equal(exports.getSpriteUrl(name),root+"gen5/"+slug+".png");
   const candidates=exports.getSpriteCandidates(name);
   assert.ok(candidates.some(c=>c.url===root+"gen5ani/"+slug+".gif"));
   assert.ok(candidates.some(c=>c.url===root+"home/"+slug+".png"));
   assert.equal(candidates.at(-1).fallback,true);
   assert.equal(new Set(candidates.map(c=>c.url)).size,candidates.length);
 }
 assert.equal(exports.getSpriteCandidates("Tatsugiri-Curly-Mega").at(-1).url,root+"gen5/tatsugiri.png");
 assert.equal(exports.getSpriteUrl("Raichu-Mega-X"),root+"ani/raichu-megax.gif");
});

test("rival paste uses only declared sets and follows selected perspective",()=>{
 const code=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const start=code.indexOf("export function formatVisibleTeamPaste(");
 const end=code.indexOf("function RivalPaste(",start);
 assert.ok(start>=0&&end>start);
 const js=ts.transpileModule(code.slice(start,end),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const exports={};
 new Function("exports",js)(exports);
 const sets=[{species:"Gardevoir",item:"Gardevoirite",ability:"Trace",moves:["Hyper Voice","Protect"],source:"sheet",nature:"Modest",evs:{hp:32}},{species:"Regieleki",item:"",ability:"",moves:["Electroweb"],source:"paste"},{species:"Incineroar",source:"inferred",moves:["Fake Out"]}];
 assert.equal(exports.formatVisibleTeamPaste(sets),"Gardevoir @ Gardevoirite\nAbility: Trace\nModest Nature\n- Hyper Voice\n- Protect\n\nRegieleki\n- Electroweb");
 assert.equal(exports.formatVisibleTeamPaste([]),"");
 assert.ok(code.indexOf("<Curve r={r} selected={turn}")<code.indexOf("<RivalPaste key={other} r={r} side={other}/>"));
 assert.ok(code.indexOf("<RivalPaste key={other} r={r} side={other}/>")<code.indexOf(">Log del turno</summary>"));
 assert.ok(code.includes("navigator.clipboard.writeText(paste)"));
 assert.ok(code.includes('aria-label="Sets declarados del rival"'));
 assert.ok(code.includes('grid-cols-[repeat(auto-fit,minmax(min(100%,100px),1fr))]'));
 const cards=code.slice(end,code.indexOf("function SpriteStrip(",end));
 assert.ok(!cards.includes('projectReplayRoster')&&!cards.includes('buildReplayPlayback')&&!cards.includes('turn:number'));
 assert.ok(!cards.includes('PS observados')&&!cards.includes('hp===')&&!cards.includes('isActive'));
 assert.ok(code.includes('rosterSpecies={r.species}')&&code.includes('function observedHp('));
 assert.ok(code.includes('copyState==="manual"&&<>'));
 assert.ok(code.includes('title="Objeto"')&&code.includes('title="Habilidad"'));
 assert.ok(code.includes('set.nature||"Naturaleza —"')&&code.includes('set.moves??[]'));

});

test("rival sheet remains visible and detailed review is below the battlefield",()=>{
 const code=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const cards=code.slice(code.indexOf("function RivalPaste("),code.indexOf("function SpriteStrip("));
 assert.ok(cards.includes('aria-label="Paste del equipo rival"')&&!cards.includes("<details"));
 assert.ok(!cards.includes("<h3")&&!cards.includes("{sets.length}/6"));
 assert.ok(cards.includes("{source} · {r.replay.players[side]}")&&cards.includes("Copiar paste")&&cards.includes("<DeclaredRivalSetsGrid sets={sets}/>"));
 assert.ok(code.includes('<HeldItemLabel item={set.item} />'));
 assert.ok(cards.includes('navigator.clipboard.writeText(paste)'));
 const sidebar=code.slice(code.indexOf("<aside"),code.indexOf("</aside>"));
 const review=code.slice(code.indexOf(">Datos del análisis</summary>"));
 for(const label of ["Otras opciones","Respuestas del rival","RNG y matriz completa","Alternativa"]){
   assert.ok(!sidebar.includes(label)&&review.includes(label));
 }
 assert.ok(sidebar.includes("Log del turno")&&sidebar.includes("<RivalPaste"));
 assert.ok(review.includes('!hidden&&<div')&&review.includes('<JointReview'));
 const index=JSON.parse(readFileSync(new URL("../lib/pokemon-item-icon-index.json",import.meta.url),"utf8")).items;
 for(const id of ["froslassite","choicespecs","assaultvest","charizarditey","lifeorb","focussash"]){
   assert.ok(Number.isInteger(index[id])&&index[id]>0);
 }
 assert.equal(index.choicespecs,70);
 const itemLabel=readFileSync(new URL("../components/vgc/held-item-label.tsx",import.meta.url),"utf8");
 assert.ok(itemLabel.includes("itemicons-sheet.png?v1")&&itemLabel.includes("Math.floor(index / 16) * size"));
});

test("analyzer preflight fills only the identified player's paste and defaults viewer safely",()=>{
 const code=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 assert.ok(code.includes('fetch("/api/replays/analyzer-preview"'));
 assert.ok(code.includes('if(next.rosterMatches&&completePaste)'));
 assert.ok(code.includes('if(next.ownSide==="p1")setPaste1(savedPaste);else setPaste2(savedPaste);'));
 assert.ok(code.includes('setSide(next.ownSide)'));
 assert.ok(code.includes('ownSide&&r.turns.some(t=>t.side===ownSide)?ownSide:r.turns[0]?.side'));
 assert.ok(code.includes('loaded&&job?.result&&<ReplayReport'));
 assert.ok(code.includes('if(!open||!pendingPreview)return;'));
 assert.ok(code.includes('Selección manual disponible.'));
 assert.ok(code.includes('(["both","p1","p2"] as const)'));
 const api=readFileSync(new URL("../app/api/replays/analyzer-preview/route.ts",import.meta.url),"utf8");
 assert.ok(api.includes('getShowdownNames()')&&api.includes('fetchShowdownReplay(payload.replayUrl)'));
});

test("event playback floats inside the field and turn navigation stays below it",()=>{
 const dialog=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 const nav=scene.slice(scene.indexOf("export function buildReplayTurnControls("),scene.indexOf("type NativeReplayControls="));
 assert.ok(dialog.includes("buildReplayTurnControls(available,turn,chooseTurn)"));
 for(const [label,icon] of [["Primer turno","ChevronsLeft"],["Turno anterior","ChevronLeft"],["Turno siguiente","ChevronRight"],["Último turno","ChevronsRight"]]){
   const previewAware=label==="Primer turno"||label==="Turno anterior";
   assert.ok((previewAware?nav.includes('"Vista previa":"'+label+'"'):nav.includes('title="'+label+'" aria-label="'+label+'"'))&&nav.includes("<"+icon+" "));
 }
 assert.ok(nav.includes("Turno {turn}")&&nav.includes("de {available[available.length-1]??turn}"));
 assert.ok(nav.includes("disabled={i<=0}")&&nav.includes("disabled={i<0||i>=available.length-1}"));
 const field=scene.slice(scene.indexOf("<div ref={fieldRef}"),scene.indexOf("{replayTeams&&!inlineRoster"));
 const below=scene.slice(scene.indexOf("{replayTeams&&!inlineRoster"));
 assert.ok(field.includes('aria-label="Reproducción del turno"')&&field.includes("absolute bottom-2 left-1/2")&&field.includes("bg-white/45"));
 assert.ok(!field.includes("turnControls?.previous")&&!scene.includes("inlineTurnNavigation"));
 assert.ok(below.includes('aria-label="Controles de turno"')&&below.includes("{turnControls.previous}{turnControls.indicator}{turnControls.next}"));
 assert.ok(!below.includes('aria-label="Reproducción del turno"'));
 assert.ok(!scene.includes('type="range"')&&!scene.includes("Progreso de eventos del turno"));
 assert.ok(field.includes('title="Inicio del turno"')&&field.includes('title="Fin del turno"'));
 assert.ok(field.includes("controls.count===0")&&field.includes("controls.index>=controls.count"));
 assert.ok(field.includes('showPlayback&&<div className="absolute bottom-2 left-1/2'));
 assert.ok(field.includes('!live&&geometry.width<680?"bottom-14":"bottom-2"'));
 assert.ok(scene.includes("function jump(n:number){setPlaying(false);setStep(n);}"));
});


test("changing turns starts playback only for normal replay navigation",()=>{
 const dialog=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 assert.ok(dialog.includes("useState<number|null>(null)"));
 assert.ok(dialog.includes("if(n===turn||!available.includes(n))return;setAutoPlayTurn(practice||n===0?null:n);"));
 assert.ok(dialog.includes("selected={turn} onSelect={chooseTurn}"));
 assert.ok(dialog.includes("autoPlay={!practice&&autoPlayTurn===turn}"));
 assert.ok(dialog.includes("if(s===side)return;setAutoPlayTurn(null);setSide(s)"));
 assert.ok(dialog.includes("setAutoPlayTurn(null);setPractice(v=>!v)"));
 assert.ok(scene.includes("autoPlay=false"));
 assert.ok(scene.includes("const shouldAutoPlay=autoPlay&&!live&&allowPlayback&&count>0;"));
 assert.ok(scene.includes("setStep(0);setPlaying(shouldAutoPlay);},[turn,side,allowPlayback,shouldAutoPlay]"));
 assert.ok(scene.includes("if(step>=count){setPlaying(false);return;}"));
 assert.ok(scene.includes("function jump(n:number){setPlaying(false);setStep(n);}"));
});

test("new replay analyses always request Search and matrices without mode controls",()=>{
 const code=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const setup=code.slice(code.indexOf("export function ReplayAnalyzerDialog("));
 assert.ok(setup.includes('JSON.stringify({side,ownSide:preview?.ownSide??savedOwnSide,paste_p1:paste1,paste_p2:paste2})'));
 const db=readFileSync(new URL("../db/replay-analyses.ts",import.meta.url),"utf8");
 assert.ok(db.includes('mode: "search", matrix: true'));
 assert.ok(!setup.includes("setMode")&&!setup.includes("setMatrix"));
 assert.ok(!setup.includes('type="checkbox"')&&!setup.includes("Calcular matriz"));
 assert.ok(!setup.includes('(["fast","search"] as const)'));
 assert.ok(setup.includes('(["both","p1","p2"] as const)'));
 assert.ok(setup.includes("Analizar partida")&&setup.includes("Cancelar"));
 assert.ok(setup.includes("job.result.mode.toUpperCase()"));
});

test("weather, terrain and screens use shared identities and independent visual layers",()=>{
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 assert.ok(scene.includes("const replayEffectKey=replayEffectId"));
 assert.ok(scene.includes('priority:e.scope==="weather"?3'));
 assert.ok(scene.includes(".sort((a,b)=>a.priority-b.priority)"));
 assert.ok(scene.includes("!screenColors[e.name]"));
 assert.ok(scene.includes("ground={e.name===\"grassyterrain\"}"));
 assert.ok(scene.includes("e.scope===side&&replayEffectKey(e.name)===id"));
 assert.ok(scene.includes("<ReplaySideScreens effects={replayEffects} side={s}/>"));
 assert.ok(!scene.includes('!live&&<ReplaySideScreens'));
});

test("native sparring and replay render the same geometry, effects, sprites and team rails",()=>{
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 const sparring=readFileSync(new URL("../components/vgc/openvgc-sparring.tsx",import.meta.url),"utf8");
 assert.ok(!scene.includes("const showdown=")&&!scene.includes("gen5-back/"));
 assert.ok(scene.includes("const replayEffects=liveEffects??frame?.effects"));
 assert.ok(scene.includes("const replayTeams=liveTeams??("));
 assert.ok(scene.includes('eventIndex={live?.revision??index}'));
 assert.ok(scene.includes('<ReplayEffectBar effects={replayEffects}')&&scene.includes('<ReplaySideScreens effects={replayEffects}'));
 assert.ok(sparring.includes("projectLiveBattleEffects(b.field,b.own.conds,b.opponent_conds)"));
 assert.ok(sparring.includes("<ReplayTeamRail label={label} cards={cards}"));
 assert.ok(sparring.includes("selectableSlots:blocked?[]:fieldTargets,onSelectSlot:pickFieldTarget"));
 assert.ok(sparring.includes('live={{...view,animationMs:')&&sparring.includes('allowPlayback={false}'));
});

test("saved sparring reuses both replay controls and navigates actual turns",()=>{
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 const spar=readFileSync(new URL("../components/vgc/openvgc-sparring.tsx",import.meta.url),"utf8");
 const native=spar.slice(spar.indexOf("function NativeSparringAnalyzer("),spar.indexOf("function SparringHistory("));
 assert.ok(native.includes("groupNativeReplayTurns(positions)")&&native.includes("buildReplayTurnControls(turns.map(g=>g.turn),turn,select)"));
 assert.ok(native.includes("nativePlayback={nativePlayback} turnControls={turnControls}"));
 assert.ok(native.includes("setSelectedTurn(n);setFrame(0);setPlaying(true);"));
 assert.ok(native.includes("if(frame>=last){setPlaying(false);return;}")&&native.includes("1200/speed"));
 assert.ok(native.includes("resolutionFrames(positions[n],board(positions[n-1]))"));
 assert.ok(native.includes("through={current.through}")&&native.includes("node={positions[current.position].node}"));
 assert.ok(!native.includes('type="range"')&&!native.includes('aria-label="Posición del replay"'));
 assert.ok(scene.includes("const showPlayback=!live||!!nativePlayback;")&&scene.includes("const controls=nativePlayback??"));
 assert.ok(scene.includes("showPlayback&&turnControls")&&scene.includes("onClick={controls.toggle}"));
 assert.ok(!spar.slice(spar.indexOf("export function OpenVgcSparring(")).includes("nativePlayback="));
});


test("joint decision comparison lives inside the replay field and never reveals practice answers",()=>{
 const dialog=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 assert.ok(dialog.includes("const decisionOverlay=!hidden&&search&&!search.skipped?"));
 assert.equal((dialog.match(/label:"Tu jugada"/g)??[]).length,1);
 assert.equal((dialog.match(/label:"Mejor alternativa"/g)??[]).length,1);
 assert.ok(dialog.includes("decisionOverlay={decisionOverlay}")&&!dialog.includes("focus&&!decisionOverlay?"));
 assert.ok(dialog.includes("<ActionLine action={item.action} compact/>")&&dialog.includes("{pct(item.value)}"));
 const field=scene.slice(scene.indexOf("<div ref={fieldRef}"),scene.indexOf("{replayTeams&&!inlineRoster"));
 assert.ok(field.indexOf("{decisionOverlay}")<field.indexOf("<ReplayEffectBar"));
 assert.ok(field.includes('aria-label="Cabecera del análisis"')&&field.includes('live={!!live} inHeader'));
 assert.ok(field.includes("relative flex min-h-0 flex-1 flex-col")&&field.includes("narrowDecisionHeader?"));
 assert.ok(field.includes("bg-[#a9bb97]/85")&&!field.includes("bg-cyan-300/70"));
 assert.ok(field.includes('onClick={controls.toggle}')&&field.includes('controls.playing?<Pause'));
});


test("replay decision overlay uses a compact translucent palette without changing detailed action chips",()=>{
 const dialog=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 assert.ok(dialog.includes("bg-white/45")&&dialog.includes("bg-[#c8d9ba]/55"));
 assert.ok(dialog.includes("grid grid-cols-2 gap-1 text-slate-800")&&dialog.includes("px-1.5 py-0.5 text-[11px] leading-[14px]"));
 assert.ok(dialog.includes("compact=false")&&dialog.includes("<ActionLine action={item.action} compact/>")&&dialog.includes("<ActionLine action={action}/>"));
 assert.ok(dialog.includes("flex min-w-0 flex-wrap items-baseline")&&dialog.includes("flex-1 basis-[160px] break-words"));
 assert.ok(dialog.includes("ml-auto shrink-0 whitespace-nowrap font-mono tabular-nums"));
 assert.ok(scene.includes('inHeader?"relative flex-1":"absolute inset-x-2 top-2 z-10"'));
 assert.ok(scene.includes("!decisionOverlay&&frame&&!frame.actor"));
 assert.ok(!scene.includes("max-w-[270px]")&&!scene.includes("pt-[172px]"));
});


test("individual policy recommendations share the field header without inventing joint Search values",()=>{
 const dialog=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 assert.ok(dialog.includes("const individualSlots=focus?.slots.filter((s):s is Slot=>!!s)??[]"));
 assert.ok(dialog.includes("</section>:!hidden&&individualSlots.length>0?"));
 assert.ok(dialog.includes('aria-label="Recomendaciones individuales de la IA" className="grid grid-cols-2 gap-1 text-slate-800"'));
 assert.ok(dialog.includes('individualSlots.length===1?"col-span-2"'));
 assert.ok(dialog.includes('{slot.played??"No observado"}')&&dialog.includes('IA: {slot.top[0]?.[0]??"—"}')&&dialog.includes('{pct(slot.top[0]?.[1])}'));
 assert.ok(dialog.includes("Preferencia de la política de la IA, no probabilidad de victoria"));
 assert.ok(dialog.includes("decisionOverlay={decisionOverlay}")&&!dialog.includes("focus&&!decisionOverlay?"));
 assert.ok(dialog.includes('{decisionOverlay&&<div className="mt-2">{decisionOverlay}</div>}'));
 assert.ok(scene.includes('aria-label="Cabecera del análisis"')&&scene.includes('{decisionOverlay}'));
});


test("Replay Analyzer opens at preview and retains turn navigation",()=>{
 const dialog=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 assert.ok(dialog.includes("const available=[0,...replayTurns(r)]")&&dialog.includes("useState(0)"));
 assert.ok(dialog.includes("opening?<ReplayFieldRow evaluation={fieldEvaluation}><ReplayOpeningPreview")&&dialog.includes("onStart={()=>chooseTurn(available[1])}"));
 assert.ok(dialog.includes("practice||n===0?null:n")&&dialog.includes("!opening&&hidden"));
 assert.ok(dialog.includes("projectReplayPreview(r.playback_log")&&dialog.includes("No traídos")&&dialog.includes("No vistos"));
 assert.ok(scene.includes('turn===0?<strong className="text-lg">Vista previa')&&scene.includes('available[0]===0?"Vista previa":"Primer turno"'));
});


test("opening selection uses observed leads and back, not guesses",()=>{
 const names=["Gardevoir","Regieleki","Indeedee-F","Garchomp","Heatran","Basculegion"];
 const lines=["|switch|p1a: G|Gardevoir, L50|100/100","|switch|p1b: R|Regieleki, L50|100/100","|turn|1","|switch|p1a: I|Indeedee-F, L50|100/100","|turn|2","|switch|p1b: C|Garchomp, L50|100/100","|win|Player"];
 const full=projectReplayPreview(lines.join("\n"),names,"p1");
 assert.deepEqual(full.leads,["Gardevoir","Regieleki"]);
 assert.deepEqual(full.back,["Indeedee-F","Garchomp"]);
 assert.deepEqual(full.unseen,["Heatran","Basculegion"]);
 assert.equal(full.leftOut,true);
 const partial=projectReplayPreview([...lines.slice(0,4),"|win|Player"].join("\n"),names,"p1");
 assert.equal(partial.leftOut,false);
 assert.deepEqual(partial.back,["Indeedee-F"]);
 assert.equal(projectReplayPreview(undefined,names,"p1").hasEvidence,false);
 assert.equal(projectReplayPreview(lines.join("\n"),names,"p2").hasEvidence,false);
 assert.equal(projectReplayPreview(lines.slice(0,-1).join("\n"),names,"p1").leftOut,false);
 const illusion=projectReplayPreview(lines.join("\n").replace("Gardevoir, L50","Heatran, L50").replace("|turn|1","|turn|1\n|replace|p1a: Z|Zoroark, L50|100/100"),["Heatran","Regieleki","Indeedee-F","Garchomp","Zoroark","Basculegion"],"p1");
 assert.deepEqual(illusion.leads,["Zoroark","Regieleki"]);
 assert.equal(illusion.leftOut,false);
 assert.ok(illusion.unseen.includes("Heatran"));
});


test("evaluation bar stretches with only the battlefield row, independently of footer content",()=>{
 const scene=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
 const dialog=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const sparring=readFileSync(new URL("../components/vgc/openvgc-sparring.tsx",import.meta.url),"utf8");
 const fieldRow=scene.slice(scene.indexOf("export function ReplayFieldRow"),scene.indexOf("export function replayFieldFooterInset"));
 assert.ok(fieldRow.includes('className="flex min-w-0 items-stretch gap-2"')&&fieldRow.includes("<PositionEvaluationBar")&&fieldRow.includes('<div className="min-w-0 flex-1">{children}</div>'));
 const field=scene.slice(scene.indexOf('<ReplayFieldRow evaluation={evaluation}>\n    <div ref={fieldRef}'),scene.lastIndexOf("</ReplayFieldRow>"));
 assert.ok(field.includes("ref={fieldRef}")&&field.includes("height:narrowDecisionHeader?"));
 assert.ok(!field.includes('aria-label="Controles de turno"')&&!field.includes("{replayTeams&&!inlineRoster"));
 const footer=scene.slice(scene.lastIndexOf("</ReplayFieldRow>"));
 assert.ok(footer.includes("{replayTeams&&!inlineRoster")&&footer.includes('aria-label="Controles de turno"')&&footer.includes("replayFieldFooterInset(evaluation)"));
 assert.ok(!dialog.includes("mb-12 hidden sm:block")&&!dialog.includes("<PositionEvaluationBar"));
 assert.ok(dialog.includes("decisionOverlay={decisionOverlay} evaluation={fieldEvaluation}")&&dialog.includes("<ReplayFieldRow evaluation={fieldEvaluation}><Battlefield"));
 assert.ok(sparring.includes("evaluation={demo?undefined:{score:shown")&&sparring.includes("evaluation={{score:evaluation?.score")&&!sparring.includes("<PositionEvaluationBar"));
});
