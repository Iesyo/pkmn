const slotOf = ident => /^p[12][ab](?=:|$)/.exec(ident ?? '')?.[0];
const bare = ident => (ident ?? '').replace(/^p[12][ab]:\s*/, '');
const species = details => (details ?? '').split(',')[0].trim();
const snapshot = active => Object.fromEntries(Object.entries(active).map(([k,v])=>[k,{...v,boosts:{...v.boosts}}]));
function condition(value) {
  const [raw,status] = (value ?? '').trim().split(/\s+/);
  const match = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)[gyr]?$/.exec(raw);
  const fraction=match&&Number(match[2])>0?Number(match[1])/Number(match[2]):null;
  const hp=raw==='0'?0:fraction===null||fraction<0||fraction>1?null:fraction===0?0:fraction===1?100:Math.max(1,Math.min(99,Math.round(100*fraction)));
  return {hp:hp !== null && hp>=0 && hp<=100 ? hp:null,status:status??''};
}
const rosterSpeciesKey = value => (value??'').toLowerCase().replace(/-mega(?:-[xyz])?$/i,'').replace(/[^a-z0-9]/g,'');
// Match preview cards only to unambiguous observed identities, never guessed HP.
export function projectReplayRoster(names, side, roster, active) {
  const entries=Object.values(roster??{}).filter(m=>m.side===side);
  return names.map(name=>{
    const key=rosterSpeciesKey(name);
    const matches=entries.filter(m=>rosterSpeciesKey(m.previewSpecies)===key||rosterSpeciesKey(m.species)===key);
    const unique=names.filter(n=>rosterSpeciesKey(n)===key).length===1;
    const mon=unique&&matches.length===1?matches[0]:undefined;
    return {species:mon?.species??name,hp:mon?.hp??null, status:mon?.status??'',active:!!mon&&mon.hp!==0&&Object.entries(active).some(([slot,m])=>slot.startsWith(side)&&m.name===mon.name&&m.species===mon.species)};
  });
}
const effectName = value => (value??'').replace(/^(?:move|ability): /i,'');
// One protocol identity for duration tracking, labels and visual layers.
export function replayEffectId(value) {
  const id=effectName(value).toLowerCase().replace(/[^a-z0-9]/g,'');
  return ({snowscape:'snow',snowfall:'snow',sun:'sunnyday',rain:'raindance'})[id]??id;
}
// Translate only the observable native battle state to the same effect model
// used by the replay renderer. Native timers are supplied by the engine;
// unknown durations and starts must not be reconstructed.
export function projectLiveBattleEffects(field, ownConditions, rivalConditions) {
  const effects=[];
  const add=(scope,name,turns)=>{
    const remaining=Number.isInteger(turns)&&turns>0?turns:null;
    effects.push({scope,name:replayEffectId(name),start:0,elapsed:0,remainingMin:remaining,remainingMax:remaining});
  };
  const weather=replayEffectId(field.weather);
  if(weather&&!['none','clear'].includes(weather))add('weather',weather==='sand'?'sandstorm':weather,field.weather_turns);
  const terrain=replayEffectId(field.terrain);
  if(terrain&&!['none','clear'].includes(terrain))add('field',terrain.endsWith('terrain')?terrain:terrain+'terrain',field.terrain_turns);
  if(field.trick_room>0)add('field','trickroom',field.trick_room);
  if(field.gravity>0)add('field','gravity',field.gravity);
  for(const [scope,conditions] of [['p1',ownConditions],['p2',rivalConditions]]) {
    for(const [key,turns] of Object.entries(conditions??{})) {
      const id=replayEffectId(key);
      if(Number.isInteger(turns)&&turns>0&&['tailwind','reflect','lightscreen','auroraveil','safeguard','mist'].includes(id))add(scope,id,turns);
    }
  }
  return effects;
}
const effectId=replayEffectId;
const durations = {
  sunnyday:[5,8],raindance:[5,8],sandstorm:[5,8],hail:[5,8],snow:[5,8],
  electricterrain:[5,8],grassyterrain:[5,8],mistyterrain:[5,8],psychicterrain:[5,8],
  trickroom:[5,5],wonderroom:[5,5],magicroom:[5,5],gravity:[5,5],tailwind:[4,4],
  reflect:[5,8],lightscreen:[5,8],auroraveil:[5,8],safeguard:[5,5],mist:[5,5],luckychant:[5,5]
};
const statusNames={brn:'Quemadura',par:'Parálisis',slp:'Dormido',frz:'Congelado',psn:'Envenenado',tox:'Veneno grave',fnt:'KO'};
export function buildReplayPlayback(log) {
  const active={}, turns={}; let turn=0, weather=""; const fields=new Set(), protectedSlots=new Set();
  const protection=effect=>/^(?:move: )?(protect|detect)$/i.test(effect??"");
  const conditions=()=>[weather,...fields].filter(Boolean);
  const effects=new Map(), critical=new Set();
  function setEffect(scope,name){
    const id=effectId(name); if(!id)return;
    if(scope==='weather')for(const [k,v] of effects)if(v.scope==='weather')effects.delete(k);
    if(scope==='field'&&id.endsWith('terrain'))for(const [k,v] of effects)if(v.scope==='field'&&effectId(v.name).endsWith('terrain')){effects.delete(k);fields.delete(v.name);}
    effects.set(scope+':'+id,{scope,name:effectName(name),start:Math.max(1,turn)});
  }
  const effectSnapshot=()=>[...effects.values()].map(e=>{
    const elapsed=Math.max(0,turn-e.start),range=durations[effectId(e.name)];
    const max=range?range[1]-elapsed:null;
    return {...e,elapsed,remainingMin:max!==null&&max>0?(range[0]-elapsed>0?range[0]-elapsed:max):null,remainingMax:max!==null&&max>0?max:null};
  });
  const lines=log.split(/\r?\n/);
  const roster={}, slotKeys={}, entryPrior={};
  const rosterSnapshot=()=>Object.fromEntries(Object.entries(roster).map(([key,mon])=>[key,{...mon}]));
  function recordActive() {
    for(const [slot,mon] of Object.entries(active)){
      const key=slotKeys[slot]; if(!key)continue;
      roster[key]={...mon,boosts:{...mon.boosts},side:slot.slice(0,2),previewSpecies:roster[key]?.previewSpecies??mon.species};
    }
  }
  function emit(kind,actor,text,target,extra={}) {
    recordActive();
    if(turn>0&&turns[turn]) turns[turn].frames.push({effects:effectSnapshot(),roster:rosterSnapshot(),active:snapshot(active),conditions:conditions(),protectedSlots:[...protectedSlots],kind,actor,target,text,...extra});
  }
  function update(ident,value) {
    const s=slotOf(ident), old=active[s];
    if(!old||old.name!==bare(ident))return undefined;
    const c=condition(value); active[s]={...old,hp:c.hp,status:c.status||old.status}; return s;
  }
  for(let i=0;i<lines.length;i++) {
    let line=lines[i];
    // A split command carries private then public forms of one event. Use public only.
    if(line.startsWith('|split|')) {if(i+2>=lines.length)break; line=lines[i+2];i+=2;}
    const parts=line.split('|');
    const [,cmd,a,b,c,d]=parts;
    const s=slotOf(a), mon=active[s];
    if(cmd==='turn'&&/^\d+$/.test(a)) {
      turn=Number(a);if(turn<1||turns[turn])continue;
      protectedSlots.clear();critical.clear();
      recordActive();
      turns[turn]={effects:effectSnapshot(),roster:rosterSnapshot(),start:snapshot(active),conditions:conditions(),frames:[]};
    } else if(['switch','drag','replace'].includes(cmd)&&s&&species(b)) {
      protectedSlots.delete(s);
      // A public Illusion reveal replaces the apparent occupant; restore any earlier confirmed observation.
      if(cmd==='replace'&&slotKeys[s]){
        const oldKey=slotKeys[s];
        if(entryPrior[s])roster[oldKey]=entryPrior[s];else delete roster[oldKey];
      }
      const key=JSON.stringify([s.slice(0,2),bare(a),rosterSpeciesKey(species(b))]);
      slotKeys[s]=key;entryPrior[s]=roster[key];
      active[s]={name:bare(a),species:species(b),...condition(c),boosts:{}};
      emit('switch',s,active[s].species+' entra al campo',undefined,{label:"Switch → "+active[s].species});
    } else if(cmd==='move'&&s&&mon&&mon.name===bare(a)) {
      critical.clear();
      const spread=parts.slice(4).find(x=>x.startsWith('[spread]'));
      const target=slotOf(c);
      const targets=[...new Set((parts.includes('[notarget]')?[]:spread?spread.slice(8).trim().split(',').map(x=>slotOf(x.trim())):[target])
        .filter(x=>x&&x!==s&&active[x]&&active[x].hp!==0))];
      const missed=parts.includes('[miss]');
      const missTarget=target&&target!==s&&active[target]?.name===bare(c)&&active[target].hp!==0?target:undefined;
      emit('move',s,mon.species+' · '+b+(missed?' · MISS':''),target,{label:b,targets:missed?[]:targets,...(missed?{outcomes:[{text:'MISS',tone:'neutral'}],...(missTarget?{slotOutcomes:{[missTarget]:[{text:'MISS',tone:'neutral'}]}}:{})}:{})});
    } else if(['-singleturn','-activate','-end'].includes(cmd)&&s&&mon?.name===bare(a)&&protection(b)) {
      if(cmd==='-end')protectedSlots.delete(s);else protectedSlots.add(s);
      emit('status',s,mon.species+' · '+(cmd==='-activate'?'Bloqueado':cmd==='-end'?'Protección terminada':'Protección activa'),undefined,
        {label:cmd==='-activate'?'Bloqueado':cmd==='-end'?'Protección terminada':'Protect'});
    } else if(cmd==='-activate'&&s&&mon?.name===bare(a)&&protectedSlots.has(s)&&(b==='move: Feint'||parts.includes('[broken]'))) {
      protectedSlots.delete(s);emit('status',s,mon.species+' · Protección rota',undefined,{label:'Protección rota'});
    } else if(cmd==='-crit'&&s&&mon?.name===bare(a)) {
      critical.add(s);emit('status',s,mon.species+' · ¡Crítico!',undefined,{label:'¡Crítico!',outcomes:[{text:'CRIT',tone:'critical'}]});
    } else if(cmd==='-miss'&&s&&mon?.name===bare(a)) {
      const target=slotOf(b), validTarget=target&&target!==s&&active[target]?.name===bare(b)&&active[target].hp!==0;
      emit('status',s,mon.species+' · Falló el ataque'+(validTarget?' → '+active[target].species:''),validTarget?target:undefined,{label:'MISS',outcomes:[{text:'Falló el ataque',tone:'neutral'}],...(validTarget?{slotOutcomes:{[target]:[{text:'MISS',tone:'neutral'}]}}:{})});
    } else if(['-immune','-supereffective','-resisted'].includes(cmd)&&s&&mon?.name===bare(a)){
      const label=cmd==='-immune'?'Inmune':cmd==='-supereffective'?'Muy eficaz':'Poco eficaz';
      emit('status',s,mon.species+' · '+label,undefined,{label});
    } else if(cmd==='cant'&&s&&mon?.name===bare(a)){
      if(effectName(b).toLowerCase()==='flinch'){
        emit('status',s,mon.species+' · Retrocedió (FLINCH) y no pudo actuar',undefined,{label:'No puede actuar',slotOutcomes:{[s]:[{text:'FLINCH',tone:'neutral'}]}});
      }else{
        const label=statusNames[b]??effectName(b);emit('status',s,mon.species+' · No puede actuar: '+label,undefined,{label:'No actúa · '+label});
      }
    } else if(cmd==='-fail'&&s&&mon?.name===bare(a)) {
      emit('status',s,mon.species+' · Falló',undefined,{label:'Falló'});
    } else if(['-damage','-heal','-sethp'].includes(cmd)) {
      const changes=[{ident:a,value:b},...(cmd==='-sethp'&&c&&d?[{ident:c,value:d}]:[])];
      const results={};
      for(const {ident,value} of changes){
        const before=active[slotOf(ident)]?.hp, changed=update(ident,value);if(!changed)continue;
        const after=active[changed].hp,delta=before!=null&&after!=null?after-before:null;
        const tone=cmd==='-damage'?'damage':cmd==='-heal'?'heal':delta!=null&&delta<0?'damage':delta!=null&&delta>0?'heal':'neutral';
        const label=delta===null?(tone==='damage'?'Daño · PS ?':tone==='heal'?'Curación · PS ?':'PS desconocidos'):(tone==='damage'?'Daño · ':tone==='heal'?'Curación · ':'')+(delta>0?'+':'')+delta+'% PS';
        const crit=cmd==='-damage'&&!parts.some(x=>x.startsWith('[from]'))&&critical.delete(changed);
        results[changed]={label,outcomes:[...(crit?[{text:'CRIT',tone:'critical'}]:[]),{text:label,tone}]};
      }
      const changed=Object.keys(results)[0];
      if(changed)emit(cmd==='-damage'?'damage':cmd==='-heal'?'heal':'status',changed,active[changed].species+' · '+results[changed].label,undefined,{label:results[changed].label,slotOutcomes:Object.fromEntries(Object.entries(results).map(([slot,v])=>[slot,v.outcomes]))});
    } else if(cmd==='faint'&&s&&mon?.name===bare(a)) {
      protectedSlots.delete(s);active[s]={...mon,hp:0,status:'fnt'};emit('faint',s,mon.species+' · KO');
    } else if(['detailschange','-formechange'].includes(cmd)&&s&&mon?.name===bare(a)&&species(b)) {
      active[s]={...mon,species:species(b)};emit('switch',s,active[s].species+' · Cambio de forma');
    } else if(['-status','-curestatus'].includes(cmd)&&s&&mon?.name===bare(a)) {
      const label=cmd==='-status'?(statusNames[b]??b):'Curado · '+(statusNames[b]??b??'Estado');
      active[s]={...mon,status:cmd==='-status'?b:''};emit('status',s,mon.species+' · '+label,undefined,{label});
    } else if(['-start','-end'].includes(cmd)&&s&&mon?.name===bare(a)&&b){
      const label=(cmd==='-end'?'Termina · ':'')+effectName(b);
      emit('status',s,mon.species+' · '+label,undefined,{label});
    } else if(cmd==='swap'&&s&&mon?.name===bare(a)&&/^[01]$/.test(b)) {
      const dest=s.slice(0,2)+(b==='0'?'a':'b');if(dest!==s){const prev=active[dest];const fromProtected=protectedSlots.delete(s),toProtected=protectedSlots.delete(dest);if(fromProtected)protectedSlots.add(dest);if(toProtected)protectedSlots.add(s);[slotKeys[s],slotKeys[dest]]=[slotKeys[dest],slotKeys[s]];[entryPrior[s],entryPrior[dest]]=[entryPrior[dest],entryPrior[s]];active[dest]=mon;if(prev)active[s]=prev;else delete active[s];emit('switch',dest,mon.species+' · Cambio de posición');}
    } else if(cmd==='-mega'&&s&&mon?.name===bare(a)) {
      emit('status',s,mon.species+' · Mega Evolución');
    } else if(['-boost','-unboost','-setboost','-clearboost','-clearnegativeboost','-clearpositiveboost'].includes(cmd)&&s&&mon?.name===bare(a)) {
      const boosts={...mon.boosts};
      if(cmd==='-clearboost')for(const stat of Object.keys(boosts))delete boosts[stat];
      else if(cmd==='-clearnegativeboost'||cmd==='-clearpositiveboost')for(const stat of Object.keys(boosts)){if(cmd==='-clearnegativeboost'?boosts[stat]<0:boosts[stat]>0)delete boosts[stat];}
      else if(['atk','def','spa','spd','spe','accuracy','evasion'].includes(b)&&/^\d+$/.test(c??'')) boosts[b]=Math.max(-6,Math.min(6,cmd==='-setboost'?Number(c):(boosts[b]??0)+(cmd==='-boost'?1:-1)*Number(c)));
      active[s]={...mon,boosts};emit('status',s,mon.species+' · '+Object.entries(boosts).filter(([,v])=>v).map(([k,v])=>(v>0?'+':'')+v+' '+k).join(' '));
    } else if(cmd==='-clearallboost') {
      for(const k of Object.keys(active))active[k]={...active[k],boosts:{}};
      emit('status',undefined,'Cambios de estadísticas eliminados');
    } else if(['-weather','-fieldstart','-fieldend','-sidestart','-sideend'].includes(cmd)) {
      const effect=(a??'').replace(/^move: /,'');
      if(cmd==='-weather'){
        if(effect==='none'){weather='';for(const [k,v] of effects)if(v.scope==='weather')effects.delete(k);}
        else if(!parts.includes('[upkeep]')){weather=effect;setEffect('weather',effect);}
        else if(!weather){weather=effect;/* unknown start: no invented countdown */}
      }
      if(cmd==='-fieldstart'){setEffect('field',effect);fields.add(effect);}
      if(cmd==='-fieldend'){for(const name of fields)if(effectId(name)===effectId(effect))fields.delete(name);effects.delete('field:'+effectId(effect));}
      if(cmd==='-sidestart'||cmd==='-sideend'){
        const scope=/^p[12](?=:|$)/.exec(a??'')?.[0];
        if(scope&&b){if(cmd==='-sidestart')setEffect(scope,b);else effects.delete(scope+':'+effectId(b));}
      }
      emit('status',undefined,([a,b].filter(Boolean).join(' · ')).replace(/^move: /,''));
    } else if(cmd==='win'||cmd==='tie') {
      emit('end',undefined,cmd==='win'?'Victoria: '+a:'Empate');
    }
  }
  return turns;
}

// Native positions are chronological nodes, not turns. Retain forced switches
// as playback events of the preceding real turn.
export function groupNativeReplayTurns(positions) {
  if(!positions.length)return [];
  const groups=[];
  for(let i=1;i<positions.length;i++){
    const turn=positions[i].resolved_turn;
    if(Number.isInteger(turn)&&turn>0){
      const previous=groups.at(-1);
      if(previous?.turn===turn)continue;
      if(previous)previous.end=i-1;
      groups.push({turn,start:previous?i-1:0,end:positions.length-1});
    }
  }
  return groups.length?groups:[{turn:0,start:0,end:positions.length-1}];
}

// Team preview evidence comes from public switch episodes, not the simulated sets.
// Illusion reveals correct the current episode retroactively (including a lead).
export function projectReplayPreview(log, names, side) {
  const roster=names.filter(n=>typeof n==='string'&&n.trim());
  const match=name=>{
    const key=rosterSpeciesKey(name);
    const candidates=roster.filter(n=>rosterSpeciesKey(n)===key);
    return candidates.length===1?candidates[0]:null;
  };
  const episodes=[], active={};
  let beforeFirst=true, hasFirst=false, complete=false, ambiguous=false;
  const lines=(log??'').split(/\r?\n/);
  for(let i=0;i<lines.length;i++){
    let line=lines[i];
    if(line.startsWith('|split|')){if(i+2>=lines.length)break;line=lines[i+2];i+=2;}
    const [,cmd,a,b]=line.split('|');
    if(cmd==='turn'){if(Number(a)===1)hasFirst=true;beforeFirst=false;}
    if(cmd==='win'||cmd==='tie')complete=true;
    const slot=slotOf(a);
    if(!slot||!slot.startsWith(side))continue;
    if((cmd==='switch'||cmd==='drag')&&species(b)){
      const episode={name:match(species(b)),lead:beforeFirst,slot};
      episodes.push(episode);active[slot]=episode;
    }else if(cmd==='replace'&&species(b)){
      if(active[slot])active[slot].name=match(species(b));
      else ambiguous=true;
    }else if(cmd==='swap'&&(b==='0'||b==='1')){
      const dest=side+(b==='0'?'a':'b');
      if(dest!==slot)[active[slot],active[dest]]=[active[dest],active[slot]];
    }
  }
  const initial=episodes.filter(e=>e.lead);
  const leadSlots=new Set(initial.map(e=>e.slot));
  const leads=hasFirst&&initial.length===2&&leadSlots.size===2&&initial.every(e=>e.name)&&initial[0].name!==initial[1].name?initial.map(e=>e.name):[];
  const observed=[...new Set(episodes.map(e=>e.name).filter(Boolean))];
  // An incomplete or ambiguous lead cannot justify assigning other appearances to back.
  const back=leads.length===2?observed.filter(n=>!leads.includes(n)):[];
  const unassigned=leads.length===2?[]:observed;
  const unseen=roster.filter(n=>!observed.includes(n));
  const illusion=roster.some(n=>/^(zorua|zoroark)/.test(rosterSpeciesKey(n)));
  const certain=complete&&hasFirst&&leads.length===2&&observed.length===4&&roster.length===6&&new Set(roster.map(rosterSpeciesKey)).size===6&&!illusion&&!ambiguous&&episodes.every(e=>e.name);
  return {leads,back,unassigned,unseen,leftOut:certain,hasEvidence:episodes.length>0};
}
