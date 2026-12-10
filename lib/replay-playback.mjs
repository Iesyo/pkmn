const slotOf = ident => /^p[12][ab](?=:|$)/.exec(ident ?? '')?.[0];
const bare = ident => (ident ?? '').replace(/^p[12][ab]:\s*/, '');
const species = details => (details ?? '').split(',')[0].trim();
const snapshot = active => Object.fromEntries(Object.entries(active).map(([k,v])=>[k,{...v,boosts:{...v.boosts}}]));
function condition(value) {
  const [raw,status] = (value ?? '').trim().split(/\s+/);
  const match = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)[gyr]?$/.exec(raw);
  const hp = raw === '0' ? 0 : match && Number(match[2]) > 0 ? Math.round(100*Number(match[1])/Number(match[2])) : null;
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
export function buildReplayPlayback(log) {
  const active={}, turns={}; let turn=0, weather=""; const fields=new Set(), protectedSlots=new Set();
  const protection=effect=>/^(?:move: )?(protect|detect)$/i.test(effect??"");
  const conditions=()=>[weather,...fields].filter(Boolean);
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
    if(turn>0&&turns[turn]) turns[turn].frames.push({roster:rosterSnapshot(),active:snapshot(active),conditions:conditions(),protectedSlots:[...protectedSlots],kind,actor,target,text,...extra});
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
      protectedSlots.clear();
      recordActive();
      turns[turn]={roster:rosterSnapshot(),start:snapshot(active),conditions:conditions(),frames:[]};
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
      const spread=parts.slice(4).find(x=>x.startsWith('[spread]'));
      const target=slotOf(c);
      const targets=[...new Set((parts.includes('[notarget]')?[]:spread?spread.slice(8).trim().split(',').map(x=>slotOf(x.trim())):[target])
        .filter(x=>x&&x!==s&&active[x]&&active[x].hp!==0))];
      emit('move',s,mon.species+' · '+b,target,{label:b,targets});
    } else if(['-singleturn','-activate','-end'].includes(cmd)&&s&&mon?.name===bare(a)&&protection(b)) {
      if(cmd==='-end')protectedSlots.delete(s);else protectedSlots.add(s);
      emit('status',s,mon.species+' · '+(cmd==='-activate'?'Bloqueado':cmd==='-end'?'Protección terminada':'Protección activa'),undefined,
        {label:cmd==='-activate'?'Bloqueado':cmd==='-end'?'Protección terminada':'Protect'});
    } else if(cmd==='-activate'&&s&&mon?.name===bare(a)&&protectedSlots.has(s)&&(b==='move: Feint'||parts.includes('[broken]'))) {
      protectedSlots.delete(s);emit('status',s,mon.species+' · Protección rota',undefined,{label:'Protección rota'});
    } else if(cmd==='-fail'&&s&&mon?.name===bare(a)) {
      emit('status',s,mon.species+' · Falló',undefined,{label:'Falló'});
    } else if(['-damage','-heal','-sethp'].includes(cmd)) {
      const changed=update(a,b); if(cmd==='-sethp'&&c&&d)update(c,d);
      if(changed)emit(cmd==='-damage'?'damage':cmd==='-heal'?'heal':'status',changed,active[changed].species+' · '+(active[changed].hp===null?'PS desconocidos':active[changed].hp+'% PS'));
    } else if(cmd==='faint'&&s&&mon?.name===bare(a)) {
      protectedSlots.delete(s);active[s]={...mon,hp:0,status:'fnt'};emit('faint',s,mon.species+' · KO');
    } else if(['detailschange','-formechange'].includes(cmd)&&s&&mon?.name===bare(a)&&species(b)) {
      active[s]={...mon,species:species(b)};emit('switch',s,active[s].species+' · Cambio de forma');
    } else if(['-status','-curestatus'].includes(cmd)&&s&&mon?.name===bare(a)) {
      active[s]={...mon,status:cmd==='-status'?b:''};emit('status',s,mon.species+' · '+(cmd==='-status'?b:'Estado curado'));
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
      if(cmd==='-weather')weather=effect==='none'?'':effect;
      if(cmd==='-fieldstart')fields.add(effect);
      if(cmd==='-fieldend')fields.delete(effect);
      emit('status',undefined,([a,b].filter(Boolean).join(' · ')).replace(/^move: /,''));
    } else if(cmd==='win'||cmd==='tie') {
      emit('end',undefined,cmd==='win'?'Victoria: '+a:'Empate');
    }
  }
  return turns;
}
