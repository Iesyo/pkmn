// Report adapters only: do not change upstream battle execution or invent
// individual outcomes from rounded aggregate fractions.
export function scoreInterval(score, games) {
  if (games <= 0) return [0, 1];
  const p = Math.max(0, Math.min(1, score)), z = 1.95996398454;
  const d = 1 + z * z / games;
  const center = (p + z * z / (2 * games)) / d;
  const margin = z * Math.sqrt(p * (1-p) / games + z*z / (4*games*games)) / d;
  return [Math.max(0, center-margin), Math.min(1, center+margin)];
}

export function pickComparison(mon, games, pooledPoints) {
  const n = Math.round(mon.brought * games), other = games - n;
  if (n < 8 || other < 8 || mon.score_when_brought == null) return undefined;
  const without = (pooledPoints - mon.score_when_brought * n) / other;
  if (without < -.01 || without > 1.01) return undefined;
  return {withScore:mon.score_when_brought, withoutScore:Math.max(0,Math.min(1,without)), withGames:n, withoutGames:other};
}

// Attendance is preview presence weighted by actual games; pick score is
 // conditional on actual opposing selections, never on the six-slot preview.
export function auditAttendance(opponents) {
  const preview = new Map(), picks = new Map();
  let totalGames = 0, gamesWithPicks = 0;
  const key = name => name.trim().toLowerCase();
  for (const r of opponents) {
    if (!Number.isFinite(r.games) || r.games <= 0) continue;
    totalGames += r.games;
    for (const name of new Set(r.species.map(s => s.trim()).filter(Boolean))) {
      const id = key(name), row = preview.get(id) ?? {species:name,games:0,points:0};
      row.games += r.games;
      preview.set(id,row);
    }
    const d = r.detail;
    if (!d || !Number.isFinite(d.games) || d.games <= 0 || !d.theirs?.length) continue;
    const n = Math.min(d.games,r.games);
    const seen = new Set();
    let hasPicks = false;
    for (const [i,m] of d.theirs.entries()) {
      const name = r.species[i] ?? m.mon;
      if (!name || !Number.isFinite(m.brought) || m.brought <= 0 || m.brought > 1 ||
        m.score_when_brought == null || !Number.isFinite(m.score_when_brought) ||
        m.score_when_brought < 0 || m.score_when_brought > 1) continue;
      const id = key(name), games = Math.round(m.brought*n);
      if (seen.has(id) || games <= 0) continue;
      seen.add(id);
      hasPicks = true;
      const row = picks.get(id) ?? {species:name,games:0,points:0};
      row.games += games; row.points += games*m.score_when_brought;
      picks.set(id,row);
    }
    if (hasPicks) gamesWithPicks += n;
  }
  const rate = (a,b) => b ? Math.round(a/b*1000)/10 : 0;
  const rows = map => [...map.values()].map(r=>({...r,winRate:rate(r.points,r.games),attendanceRate:rate(r.games,totalGames)}));
  const byPick = rows(picks), byPreview = rows(preview);
  const tie = (a,b) => b.games-a.games || a.species.localeCompare(b.species);
  return {
    totalGames, gamesWithPicks,
    best:byPick.filter(r=>r.winRate>50).sort((a,b)=>b.points-a.points || tie(a,b)),
    worst:byPick.filter(r=>r.winRate<50).sort((a,b)=>(b.games-b.points)-(a.games-a.points) || tie(a,b)),
    highest:[...byPreview].sort((a,b)=>b.games-a.games || a.species.localeCompare(b.species)),
    lowest:[...byPreview].sort((a,b)=>a.games-b.games || a.species.localeCompare(b.species)),
  };
}
