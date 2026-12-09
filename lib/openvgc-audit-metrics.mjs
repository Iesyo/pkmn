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
