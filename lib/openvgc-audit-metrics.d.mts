export function scoreInterval(score: number, games: number): [number, number];
export function pickComparison(mon: {brought:number;score_when_brought:number|null}, games:number, pooledPoints:number): {withScore:number;withoutScore:number;withGames:number;withoutGames:number}|undefined;

type AuditAttendanceRow = {species:string;games:number;points:number;winRate:number;attendanceRate:number};
export function auditAttendance(opponents: {games:number;species:string[];detail?:{games:number;theirs:{mon:string;brought:number;score_when_brought:number|null}[]}|null}[]): {totalGames:number;gamesWithPicks:number;best:AuditAttendanceRow[];worst:AuditAttendanceRow[];highest:AuditAttendanceRow[];lowest:AuditAttendanceRow[]};
