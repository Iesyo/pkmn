export function scoreInterval(score: number, games: number): [number, number];
export function pickComparison(mon: {brought:number;score_when_brought:number|null}, games:number, pooledPoints:number): {withScore:number;withoutScore:number;withGames:number;withoutGames:number}|undefined;
