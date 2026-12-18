const slotOf = ident => /^p[12][ab](?=:|$)/.exec(ident ?? '')?.[0];
const bare = ident => (ident ?? '').replace(/^p[12][ab]:\s*/, '');
const species = details => (details ?? '').split(',')[0].trim();
const snapshot = active => Object.fromEntries(Object.entries(active).map(([k,v])=>[k,{...v,boosts:{...v.boosts},...(v.volatiles?{volatiles:v.volatiles.map(e=>({...e}))}:{})}]));
const boostStats=['atk','def','spa','spd','spe','accuracy','evasion'];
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
const effectName = value => (value??'').replace(/^(?:move|ability|item):\s*/i,'');
// One protocol identity for duration tracking, labels and visual layers.
export function replayEffectId(value) {
  const id=effectName(value).toLowerCase().replace(/[^a-z0-9]/g,'');
  return ({snowscape:'snow',snowfall:'snow',sun:'sunnyday',rain:'raindance',sand:'sandstorm',perish:'perishsong',gmaxsteelsurge:'steelsurge'})[id]??id;
}
// Translate only the observable native battle state to the same effect model
// used by the replay renderer. Native timers are supplied by the engine;
// unknown durations and starts must not be reconstructed.
export function projectLiveBattleEffects(field, ownConditions, rivalConditions) {
  const effects=[];
  const add=(scope,name,turns,layers)=>{
    const remaining=Number.isInteger(turns)&&turns>0?turns:null;
    effects.push({scope,name:replayEffectId(name),start:0,elapsed:0,remainingMin:remaining,remainingMax:remaining,...(layers?{layers}:{})});
  };
  const weather=replayEffectId(field.weather);
  if(weather&&!['none','clear'].includes(weather))add('weather',weather,field.weather_turns);
  const terrain=replayEffectId(field.terrain);
  if(terrain&&!['none','clear'].includes(terrain))add('field',terrain.endsWith('terrain')?terrain:terrain+'terrain',field.terrain_turns);
  for(const key of fieldTimers)if(Number.isInteger(field[key])&&field[key]>0)add('field',key,field[key]);
  for(const [scope,conditions] of [['p1',ownConditions],['p2',rivalConditions]]) {
    for(const [key,value] of Object.entries(conditions??{})) {
      const id=replayEffectId(key), count=value===true?1:value;
      if(!Number.isInteger(count)||count<=0)continue;
      if(hazardLayers[id])add(scope,id,null,Math.min(hazardLayers[id],count));
      else if(positionTimers.has(id))add(scope,id,id.startsWith('healingwish')?null:count);
      else if(turnTimers.has(id)||turnSideEffects.has(id))add(scope,id,count);
    }
  }
  return effects;
}
const effectId=replayEffectId;
const hazardLayers={spikes:3,toxicspikes:2,stealthrock:1,stickyweb:1,steelsurge:1};
const protectionIds=new Set(['protect','detect','kingsshield','spikyshield','banefulbunker','obstruct','silktrap','burningbulwark','maxguard']);
const swappableSides=new Set(['mist','lightscreen','reflect','spikes','safeguard','tailwind','toxicspikes','stealthrock','waterpledge','firepledge','grasspledge','stickyweb','auroraveil','steelsurge','gmaxcannonade','gmaxvinelash','gmaxwildfire','seaoffire','swamp','rainbow']);
const turnSideEffects=new Set(['wideguard','quickguard','craftyshield','matblock']);
const positionTimers=new Set(['wisha','wishb','healingwisha','healingwishb','futuresighta','futuresightb','doomdesirea','doomdesireb']);
const positionLabels=Object.fromEntries(['a','b'].flatMap(slot=>[
  ['wish'+slot,'Wish'],['healingwish'+slot,'Healing Wish'],['futuresight'+slot,'Future Sight'],['doomdesire'+slot,'Doom Desire']
].map(([id,label])=>[id,label+' · posición '+slot.toUpperCase()])));
const turnTimers=new Set(['tailwind','reflect','lightscreen','auroraveil','safeguard','mist','luckychant','seaoffire','swamp','rainbow','wish','futuresight','doomdesire']);
const fieldTimers=['trick_room','gravity','magic_room','wonder_room','fairy_lock','mud_sport','water_sport'];
export function battleEffectLabel(value) {
  const id=effectId(value);
  if(positionLabels[id])return positionLabels[id];
  return ({gastroacid:'Gastro Acid',neutralizinggas:'Neutralizing Gas',abilitysuppressed:'Habilidad suprimida',flashfire:'Flash Fire',substitute:'Substitute',confusion:'Confusión',taunt:'Taunt',encore:'Encore',disable:'Disable',perishsong:'Perish Song',yawn:'Yawn',partiallytrapped:'Atrapado',charge:'Charge',charging:'Cargando',recharge:'Recarga',throatchop:'Throat Chop',healblock:'Heal Block',stockpile:'Stockpile',leechseed:'Leech Seed',wideguard:'Wide Guard',quickguard:'Quick Guard',craftyshield:'Crafty Shield',matblock:'Mat Block',stealthrock:'Stealth Rock',toxicspikes:'Toxic Spikes',stickyweb:'Sticky Web',spikes:'Spikes',magicroom:'Magic Room',wonderroom:'Wonder Room',fairylock:'Fairy Lock',luckychant:'Lucky Chant',seaoffire:'Sea of Fire',swamp:'Swamp',rainbow:'Rainbow',mudsport:'Mud Sport',watersport:'Water Sport',mist:'Mist',safeguard:'Safeguard',desolateland:'Desolate Land',primordialsea:'Primordial Sea',deltastream:'Delta Stream'})[id]??effectName(value);
}
const durations = {
  sunnyday:[5,8],raindance:[5,8],sandstorm:[5,8],hail:[5,8],snow:[5,8],
  electricterrain:[5,8],grassyterrain:[5,8],mistyterrain:[5,8],psychicterrain:[5,8],
  trickroom:[5,5],wonderroom:[5,5],magicroom:[5,5],gravity:[5,5],tailwind:[4,4],
  reflect:[5,8],lightscreen:[5,8],auroraveil:[5,8],safeguard:[5,5],mist:[5,5],luckychant:[5,5],fairylock:[2,2],waterpledge:[4,4],firepledge:[4,4],grasspledge:[4,4],seaoffire:[4,4],swamp:[4,4],rainbow:[4,4]
};
const statusNames={brn:'Quemadura',par:'Parálisis',slp:'Dormido',frz:'Congelado',psn:'Envenenado',tox:'Veneno grave',fnt:'KO'};
export function buildReplayPlayback(log) {
  const active={}, turns={}; let turn=0, weather=""; const fields=new Set(), protectedSlots=new Set();
  const protection=effect=>protectionIds.has(effectId(effect));
  function setVolatile(slot,name,lifetime='switch',count=null) {
    const id=effectId(name);
    if(!id)return;
    const old=active[slot], current=(old.volatiles??[]).filter(e=>e.id!==id);
    active[slot]={...old,volatiles:[...current,{id,name:effectName(name),lifetime,...(count!==null?{count}:{})}]};
  }
  function removeVolatile(slot,name) {
    const old=active[slot],id=effectId(name);
    if(old?.volatiles)active[slot]={...old,volatiles:old.volatiles.filter(e=>e.id!==id)};
  }
  function expireVolatiles(lifetime,slot) {
    for(const [key,mon] of Object.entries(active))if((!slot||key===slot)&&mon.volatiles?.some(e=>e.lifetime===lifetime))active[key]={...mon,volatiles:mon.volatiles.filter(e=>e.lifetime!==lifetime)};
  }
  const conditions=()=>[weather,...fields].filter(Boolean);
  const effects=new Map(), critical=new Set();
  function setEffect(scope,name){
    const id=effectId(name); if(!id)return;
    if(scope==='weather')for(const [k,v] of effects)if(v.scope==='weather')effects.delete(k);
    if(scope==='field'&&id.endsWith('terrain'))for(const [k,v] of effects)if(v.scope==='field'&&effectId(v.name).endsWith('terrain')){effects.delete(k);fields.delete(v.name);}
    const previous=effects.get(scope+':'+id);
    const cap=hazardLayers[id];
    const layers=cap?Math.min(cap,(previous?.layers??0)+1):undefined;
    effects.set(scope+':'+id,{scope,name:effectName(name),start:Math.max(1,turn),...(layers?{layers}:{}),...(turnSideEffects.has(id)?{singleTurn:true}:{})});
  }
  const effectSnapshot=()=>[...effects.values()].map(e=>{
    const elapsed=e.start===null?0:Math.max(0,turn-e.start),range=e.start===null?null:e.singleTurn?[1,1]:durations[effectId(e.name)];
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
      expireVolatiles('turn');expireVolatiles('move');
      for(const [k,e] of effects)if(e.singleTurn&&e.start<turn)effects.delete(k);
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
      active[s]={name:bare(a),species:species(b),...condition(c),boosts:{},...(roster[key]?.item!==undefined?{item:roster[key].item}:{}),...(cmd==='replace'&&mon?.volatiles?{volatiles:mon.volatiles.map(e=>({...e}))}:{}),...(cmd==='replace'&&mon?{boosts:{...mon.boosts}}:{})};
      emit('switch',s,active[s].species+' entra al campo',undefined,{label:"Switch → "+active[s].species});
    } else if(cmd==='move'&&s&&mon&&mon.name===bare(a)) {
      critical.clear();expireVolatiles('move',s);
      const spread=parts.slice(4).find(x=>x.startsWith('[spread]'));
      const target=slotOf(c);
      const targets=[...new Set((parts.includes('[notarget]')?[]:spread?spread.slice(8).trim().split(',').map(x=>slotOf(x.trim())):[target])
        .filter(x=>x&&x!==s&&active[x]&&active[x].hp!==0))];
      const missed=parts.includes('[miss]');
      const missTarget=target&&target!==s&&active[target]?.name===bare(c)&&active[target].hp!==0?target:undefined;
      emit('move',s,mon.species+' · '+b+(missed?' · MISS':''),target,{label:b,targets:missed?[]:targets,...(missed?{outcomes:[{text:'MISS',tone:'neutral'}],...(missTarget?{slotOutcomes:{[missTarget]:[{text:'MISS',tone:'neutral'}]}}:{})}:{})});
    } else if(['-singleturn','-activate','-end'].includes(cmd)&&s&&mon?.name===bare(a)&&protection(b)) {
      if(cmd==='-end'){protectedSlots.delete(s);removeVolatile(s,b);}else protectedSlots.add(s);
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
        if(cmd==='-damage'||cmd==='-heal'){
          const from=parts.find(x=>x.startsWith('[from] move: '));
          if(from){
            const id=effectId(from.slice(7))+changed[2];
            if(positionTimers.has(id))effects.delete(changed.slice(0,2)+':'+id);
          }
        }
        const after=active[changed].hp,delta=before!=null&&after!=null?after-before:null;
        const tone=cmd==='-damage'?'damage':cmd==='-heal'?'heal':delta!=null&&delta<0?'damage':delta!=null&&delta>0?'heal':'neutral';
        const label=delta===null?(tone==='damage'?'Daño · PS ?':tone==='heal'?'Curación · PS ?':'PS desconocidos'):(tone==='damage'?'Daño · ':tone==='heal'?'Curación · ':'')+(delta>0?'+':'')+delta+'% PS';
        const crit=cmd==='-damage'&&!parts.some(x=>x.startsWith('[from]'))&&critical.delete(changed);
        results[changed]={label,outcomes:[...(crit?[{text:'CRIT',tone:'critical'}]:[]),{text:label,tone}]};
      }
      const changed=Object.keys(results)[0];
      if(changed)emit(cmd==='-damage'?'damage':cmd==='-heal'?'heal':'status',changed,active[changed].species+' · '+results[changed].label,undefined,{label:results[changed].label,slotOutcomes:Object.fromEntries(Object.entries(results).map(([slot,v])=>[slot,v.outcomes]))});
    } else if(cmd==='faint'&&s&&mon?.name===bare(a)) {
      protectedSlots.delete(s);active[s]={...mon,hp:0,status:'fnt',...(mon.volatiles?{volatiles:[]}:{})};emit('faint',s,mon.species+' · KO');
    } else if(['detailschange','-formechange'].includes(cmd)&&s&&mon?.name===bare(a)&&species(b)) {
      active[s]={...mon,species:species(b)};emit('switch',s,active[s].species+' · Cambio de forma');
    } else if(['-status','-curestatus'].includes(cmd)&&s&&mon?.name===bare(a)) {
      const label=cmd==='-status'?(statusNames[b]??b):'Curado · '+(statusNames[b]??b??'Estado');
      active[s]={...mon,status:cmd==='-status'?b:''};emit('status',s,mon.species+' · '+label,undefined,{label});
    } else if(['-start','-end'].includes(cmd)&&s&&mon?.name===bare(a)&&b&&positionTimers.has(effectId(b)+s[2])){
      // An explicitly recorded delayed effect belongs to the position, not the
      // current occupant. A switch is not evidence that it expired.
      const id=effectId(b)+s[2],scope=s.slice(0,2);
      if(cmd==='-end')effects.delete(scope+':'+id);
      else setEffect(scope,id);
      const label=(cmd==='-end'?'Termina · ':'')+battleEffectLabel(id);
      emit('status',s,mon.species+' · '+label,undefined,{label});
    } else if(['-start','-end','-singleturn','-singlemove'].includes(cmd)&&s&&mon?.name===bare(a)&&b){
      const id=effectId(b);
      // Perish and Stockpile use numbered state messages, not independent statuses.
      const numbered=/^(perish|stockpile)([0-3])$/.exec(id);
      const name=numbered?(numbered[1]==='perish'?'Perish Song':'Stockpile'):b;
      const count=numbered?Number(numbered[2]):null;
      if(cmd==='-end')removeVolatile(s,name);
      else if(count===0)removeVolatile(s,name);
      else if(turnSideEffects.has(id)){
        setEffect(s.slice(0,2),b);
      }else setVolatile(s,name,cmd==='-singleturn'?'turn':cmd==='-singlemove'?'move':'switch',count);
      const label=(cmd==='-end'?'Termina · ':'')+effectName(b);
      emit('status',s,mon.species+' · '+label,undefined,{label});
    } else if(cmd==='-cureteam'&&s&&mon?.name===bare(a)){
      for(const [key,value] of Object.entries(active))if(key.startsWith(s.slice(0,2))&&value.hp!==0)active[key]={...value,status:''};
      for(const [key,value] of Object.entries(roster))if(value.side===s.slice(0,2)&&value.hp!==0)roster[key]={...value,status:''};
      emit('status',s,mon.species+' · Estados del equipo curados');
    } else if(['-swapboost','-copyboost','-invertboost'].includes(cmd)&&s&&mon?.name===bare(a)){
      const target=slotOf(b), other=active[target];
      if(cmd==='-invertboost')active[s]={...mon,boosts:Object.fromEntries(Object.entries(mon.boosts??{}).map(([k,v])=>[k,-v]))};
      else if(!other||other.name!==bare(b)||target===s)continue;
      else {
        const stats=c&&!c.startsWith('[')?c.split(',').map(x=>x.trim()).filter(x=>boostStats.includes(x)):boostStats;
        const source={...mon.boosts},dest={...other.boosts};
        for(const k of stats){const v=source[k]??0; if(dest[k])source[k]=dest[k];else delete source[k];if(cmd==='-swapboost'){if(v)dest[k]=v;else delete dest[k];}}
        active[s]={...mon,boosts:source};if(cmd==='-swapboost')active[target]={...other,boosts:dest};
        if(cmd==='-copyboost'){
          for(const id of ['focusenergy','laserfocus','gmaxchistrike']){
            const e=other.volatiles?.find(v=>v.id===id);
            removeVolatile(s,id);if(e)setVolatile(s,e.name,e.lifetime,e.count??null);
          }
        }
      }
      emit('status',s,mon.species+' · Cambios de estadísticas');
    } else if(cmd==='-swapsideconditions'){
      const old=[...effects.entries()].filter(([,e])=>(e.scope==='p1'||e.scope==='p2')&&swappableSides.has(effectId(e.name)));
      for(const [k] of old)effects.delete(k);
      for(const [,e] of old){const scope=e.scope==='p1'?'p2':'p1';effects.set(scope+':'+effectId(e.name),{...e,scope});}
      emit('status',undefined,'Condiciones de bando intercambiadas');
    } else if(['-item','-enditem','-ability','-endability','-activate','-block','-prepare','-mustrecharge','-hitcount','-notarget'].includes(cmd)&&s&&mon?.name===bare(a)){
      if(cmd==='-item'&&b)active[s]={...mon,item:effectName(b)};
      if(cmd==='-enditem')active[s]={...mon,item:''};
      if(cmd==='-ability'&&b)active[s]={...mon,ability:effectName(b),abilitySuppressed:false};
      if(cmd==='-endability')active[s]={...mon,abilitySuppressed:true};
      const label=cmd==='-enditem'?(parts.includes('[eat]')?'Consumió · ':'Objeto perdido · ')+effectName(b):cmd==='-item'?'Objeto · '+effectName(b):cmd==='-ability'?'Habilidad · '+effectName(b):cmd==='-endability'?'Habilidad anulada':cmd==='-block'?'Bloqueado · '+effectName(b):cmd==='-prepare'?'Preparando · '+effectName(b):cmd==='-mustrecharge'?'Debe recargar':cmd==='-hitcount'?'Golpes · '+b:cmd==='-notarget'?'Sin objetivo':effectName(b);
      // Only log explicitly observed activations. Do not infer abilities/items/counters.
      if(label)emit('status',s,mon.species+' · '+label,undefined,{label});
    } else if(cmd==='-fieldactivate'&&a){
      emit('status',undefined,effectName(a),undefined,{label:effectName(a)});
    } else if(cmd==='swap'&&s&&mon?.name===bare(a)&&/^[01]$/.test(b)) {
      const dest=s.slice(0,2)+(b==='0'?'a':'b');if(dest!==s){const prev=active[dest];const fromProtected=protectedSlots.delete(s),toProtected=protectedSlots.delete(dest);if(fromProtected)protectedSlots.add(dest);if(toProtected)protectedSlots.add(s);[slotKeys[s],slotKeys[dest]]=[slotKeys[dest],slotKeys[s]];[entryPrior[s],entryPrior[dest]]=[entryPrior[dest],entryPrior[s]];active[dest]=mon;if(prev)active[s]=prev;else delete active[s];emit('switch',dest,mon.species+' · Cambio de posición');}
    } else if(cmd==='-mega'&&s&&mon?.name===bare(a)) {
      emit('status',s,mon.species+' · Mega Evolución');
    } else if(['-boost','-unboost','-setboost','-clearboost','-clearnegativeboost','-clearpositiveboost'].includes(cmd)&&s&&mon?.name===bare(a)) {
      const boosts={...mon.boosts};
      if(cmd==='-clearboost')for(const stat of Object.keys(boosts))delete boosts[stat];
      else if(cmd==='-clearnegativeboost'||cmd==='-clearpositiveboost')for(const stat of Object.keys(boosts)){if(cmd==='-clearnegativeboost'?boosts[stat]<0:boosts[stat]>0)delete boosts[stat];}
      else if(boostStats.includes(b)&&(cmd==='-setboost'?/^-?\d+$/:/^\d+$/).test(c??'')) boosts[b]=Math.max(-6,Math.min(6,cmd==='-setboost'?Number(c):(boosts[b]??0)+(cmd==='-boost'?1:-1)*Number(c)));
      active[s]={...mon,boosts};emit('status',s,mon.species+' · '+Object.entries(boosts).filter(([,v])=>v).map(([k,v])=>(v>0?'+':'')+v+' '+k).join(' '));
    } else if(cmd==='-clearallboost') {
      for(const k of Object.keys(active))active[k]={...active[k],boosts:{}};
      emit('status',undefined,'Cambios de estadísticas eliminados');
    } else if(['-weather','-fieldstart','-fieldend','-sidestart','-sideend'].includes(cmd)) {
      const effect=(a??'').replace(/^move: /,'');
      if(cmd==='-weather'){
        if(effect==='none'){weather='';for(const [k,v] of effects)if(v.scope==='weather')effects.delete(k);}
        else if(!parts.includes('[upkeep]')){weather=effect;setEffect('weather',effect);}
        else if(!weather){weather=effect;effects.set('weather:'+effectId(effect),{scope:'weather',name:effect,start:null});}
      }
      if(cmd==='-fieldstart'){setEffect('field',effect);fields.add(effect);}
      if(cmd==='-fieldend'){for(const name of fields)if(effectId(name)===effectId(effect))fields.delete(name);effects.delete('field:'+effectId(effect));}
      if(cmd==='-sidestart'||cmd==='-sideend'){
        const scope=/^p[12](?=:|$)/.exec(a??'')?.[0];
        if(scope&&b){if(cmd==='-sidestart')setEffect(scope,b);else effects.delete(scope+':'+effectId(b));}
      }
      emit('status',undefined,([a,b].filter(Boolean).join(' · ')).replace(/^move: /,''));
    } else if(cmd==='-transform'&&s&&mon?.name===bare(a)){
      const target=slotOf(b),other=active[target];
      // Transform changes appearance and boosts. Retain preview identity in the roster.
      if(other&&other.name===bare(b)){
        active[s]={...mon,boosts:{...other.boosts},transformedSpecies:other.species};
        emit('status',s,mon.species+' · Transform → '+other.species,undefined,{label:'Transform'});
      }else if(b)emit('status',s,mon.species+' · Transform',undefined,{label:'Transform'});
    } else if(cmd?.startsWith('-')&&s&&mon?.name===bare(a)){
      // New observed public effects remain visible as an event, without
      // guessing a mechanical state or treating private arguments as HP.
      const label=effectName(b)||cmd.slice(1);
      emit('status',s,mon.species+' · '+label,undefined,{label});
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
