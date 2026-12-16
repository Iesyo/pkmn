"""Independent, seat-balanced validation of a matrix recommendation.

Both arms use the same native fixed battle runner, policy, rival preview
draws and battle seeds. The free arm also draws our selection from the
simulator's actual preview picker. No discovery-matrix outcomes enter
these statistics.
"""
import math

VALIDATION_SEED = 48132
VALIDATION_BATCH = 128


def matrix_sample_budget(matrix):
    """Count usable completed discovery samples, including cached and refined cells."""
    values, counts = matrix["matrix"], matrix["counts"]
    if len(values) != len(counts) or any(len(row) != len(ns) for row, ns in zip(values, counts)):
        raise ValueError("Dimensiones de muestras de matriz inválidas.")
    games = 0
    for row, ns in zip(values, counts):
        for score, n in zip(row, ns):
            if isinstance(n, bool) or not isinstance(n, int) or n < 0:
                raise ValueError("Conteo de muestras inválido.")
            if score is not None and math.isfinite(score) and 0 <= score <= 1:
                if n <= 0:
                    raise ValueError("Cruce sin muestras válidas.")
                games += n
    if games < 8 or games % 2:
        raise ValueError("La matriz no contiene un presupuesto par de muestras válido.")
    return games


def pick_key(bring):
    seq = tuple(int(x) for x in bring)
    if len(seq) != 4 or len(set(seq)) != 4 or any(x < 0 or x >= 6 for x in seq):
        raise ValueError("Selección de cuatro inválida.")
    return tuple(sorted(seq[:2])) + tuple(sorted(seq[2:]))


def recommended_plan(matrix):
    rows, cols = matrix["rows"], matrix["columns"]
    weights = [float(c["probability"]) for c in cols]
    total = sum(weights)
    if not math.isfinite(total) or total <= 0 or any(w < 0 for w in weights):
        raise ValueError("Distribución rival inválida.")
    candidates = []
    for i, row in enumerate(matrix["matrix"]):
        if len(row) != len(cols) or any(v is None or not math.isfinite(v) or not 0 <= v <= 1 for v in row):
            continue
        score = sum(v*w for v,w in zip(row,weights))/total
        candidates.append((score,-i))
    if not candidates:
        raise ValueError("No hay una fila completa para validar.")
    score, neg = max(candidates)
    i = -neg
    pick_key(rows[i]["bring"])
    return i, score


def observed_matrix(records, mine, rival, limit=10):
    """Observed joint lead/backline picks; never fill unobserved cells."""
    from collections import Counter, defaultdict
    own_counts, foe_counts = Counter(), Counter()
    cells = defaultdict(lambda: [0.0,0])
    for a,b,points in records:
        a,b = pick_key(a),pick_key(b)
        own_counts[a]+=1
        foe_counts[b]+=1
        cells[a,b][0]+=points
        cells[a,b][1]+=1
    n=len(records)
    rows=own_counts.most_common(limit)
    cols=foe_counts.most_common(limit)
    def describe(seq,count,team):
        names=[team[i]["species"] for i in seq]
        return {"lead":names[:2],"back":names[2:],"games":count,"share":count/n}
    return {"games":n,"rows":[describe(a,c,mine) for a,c in rows],
            "columns":[describe(b,c,rival) for b,c in cols],
            "matrix":[[cells[a,b][0]/cells[a,b][1] if cells[a,b][1] else None for b,_ in cols] for a,_ in rows],
            "counts":[[cells[a,b][1] for b,_ in cols] for a,_ in rows]}


def validate_plan(mine, rival, matrix, checkpoint, device, fmt, progress,
                  games=None, seed=VALIDATION_SEED):
    import numpy as np
    import torch
    from vgc_suite.core.bring import pilot_agent, draw, picker_of
    from vgc_suite.core.selfplay import play_fixed
    from vgc_suite.core.matchup_stats import MatchupStats
    from vgc_suite.core.validator import _ci
    from vgc_trainer.batch import preview_inputs
    from vgc_trainer.env import VecEnv, SHEETS_OPEN

    if games is None:
        games = matrix_sample_budget(matrix)
    if games < 8 or games % 2:
        raise ValueError("La validación requiere un número par de partidas.")
    row_index, predicted = recommended_plan(matrix)
    # Matrix indices refer to canonical sorted rosters, not original paste
    # order. Resolve its species back into the original telemetry roster.
    chosen=matrix["rows"][row_index]
    names=chosen["lead"]+chosen["back"]
    plan=[]
    for name in names:
        matches=[i for i,mon in enumerate(mine) if mon["species"]==name]
        if len(matches)!=1:
            raise ValueError("No se pudo identificar inequívocamente el plan recomendado.")
        plan.append(matches[0])
    pick_key(plan)
    agent = pilot_agent(checkpoint, device)
    if picker_of(agent) == "random":
        raise ValueError("El modelo no dispone de selector de equipo.")
    half = games//2

    class Watch(MatchupStats):
        def __init__(self):
            super().__init__(1,[mine,rival])
            self.mine_side=0
        def start(self,n,cell_of):
            self._slots(n)
        def _who(self,env,i):
            return self.mine_side,1

    # Draw preview choices exactly once per seat with the sim-family picker.
    # Both arms consume the same rival picks, including options outside the matrix.
    token=SHEETS_OPEN.set(True)
    try:
        schedules=[]
        for side in (0,1):
            teams=[mine,rival] if side==0 else [rival,mine]
            battle_seed=seed+10000+side*100000
            env=VecEnv(1,teams,seed=battle_seed,formats=[fmt,fmt])
            pairs=np.tile(np.array([0,1],dtype=np.int64),(half,1))
            x=torch.from_numpy(preview_inputs(env,pairs).reshape(2*half,12,-1)).to(device)
            gen=torch.Generator(device=device)
            gen.manual_seed(seed+side*1000)
            choices,_,_=draw(agent,x,gen)
            if choices is None:
                raise ValueError("No se pudo muestrear la selección libre.")
            choices=np.asarray(choices).reshape(half,2,4)
            for pair in choices:
                pick_key(pair[0]);pick_key(pair[1])
            schedules.append((teams,battle_seed,choices))

        def arm(forced):
            watch=Watch()
            records=[]
            finished=0
            pts=0.0
            offset=games if forced else 0
            for side,(teams,battle_seed,choices) in enumerate(schedules):
                cells=[]
                for index,pair in enumerate(choices):
                    a,b=pair[side].tolist(),pair[1-side].tolist()
                    if forced:
                        a=plan[:]
                        # Counterbalance left/right leads without changing the plan.
                        if index%2:
                            a[0],a[1]=a[1],a[0]
                    cells.append((a,b) if side==0 else (b,a))
                watch.mine_side=side
                def update(done,total):
                    progress("Plan recomendado" if forced else "Selección libre",
                             offset+side*half+int(done),2*games)
                points,played=play_fixed(agent.policy,teams,cells,1,device,
                                         seed=battle_seed,batch=VALIDATION_BATCH,fmt=fmt,watch=watch,progress=update)
                for (a,b),w,n in zip(cells,points,played):
                    if int(n)!=1:
                        continue
                    if side:
                        a,b,w=b,a,1-float(w)
                    records.append((a,b,float(w)))
                    finished+=1
                    pts+=float(w)
            detail=watch.report(1)
            if not detail or detail["games"]!=finished or finished==0 or abs(float(detail["score"])-pts/finished)>0.001:
                raise ValueError("La telemetría no coincide con las partidas terminadas.")
            observed=observed_matrix(records,mine,rival)
            def bring(row):
                return {"lead":row["lead"],"back":row["back"]}
            return {"id":"rival","species":[s["species"] for s in rival],
                    "games":finished,"score":pts/finished,"ci":_ci(pts/finished,finished),
                    "detail":detail,"unfinished":games-finished,
                    "my_bring":bring(observed["rows"][0]),"their_bring":bring(observed["columns"][0])},records

        baseline,records=arm(False)
        optimized,_=arm(True)
        # Scores are separate holdout arms, never pooled with discovery data.
        return {"requested_games":games,"seed":seed,"picker":picker_of(agent),
                "predicted_score":predicted,"plan":matrix["rows"][row_index],
                "baseline":baseline,"optimized":optimized,
                "delta":optimized["score"]-baseline["score"] if baseline["games"]==optimized["games"]==games else None,
                "observed_matrix":observed_matrix(records,mine,rival)}
    finally:
        SHEETS_OPEN.reset(token)
