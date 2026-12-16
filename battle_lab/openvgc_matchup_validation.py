"""Independent, seat-balanced validation of a matrix recommendation.

All candidate arms use the same native fixed battle runner, policy, rival preview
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


def ranked_matrix_plans(matrix):
    rows, cols = matrix["rows"], matrix["columns"]
    weights = [float(c["probability"]) for c in cols]
    total = sum(weights)
    if not math.isfinite(total) or total <= 0 or any(w < 0 for w in weights):
        raise ValueError("Distribución rival inválida.")
    candidates = []
    for i, row in enumerate(matrix["matrix"]):
        if len(row) != len(cols) or any(v is None or not math.isfinite(v) or not 0 <= v <= 1 for v in row):
            continue
        pick_key(rows[i]["bring"])
        candidates.append((i,sum(v*w for v,w in zip(row,weights))/total))
    return sorted(candidates,key=lambda x:(-x[1],x[0]))


def recommended_plan(matrix):
    ranked=ranked_matrix_plans(matrix)
    if not ranked:
        raise ValueError("No hay una fila completa para validar.")
    return ranked[0]


def candidate_plans(matrix, records, mine):
    """Three forced candidates, plus most frequent and strongest supported free pick."""
    from collections import defaultdict
    stats=defaultdict(lambda:[0.,0])
    for a,_,points in records:
        k=pick_key(a)
        stats[k][0]+=points
        stats[k][1]+=1
    candidates={}
    def add(key,source,prediction=None):
        key=pick_key(key)
        names=[mine[i]["species"] for i in key]
        c=candidates.setdefault(key,{"bring":list(key),"lead":names[:2],"back":names[2:],
                                     "sources":[],"matrix_score":None,
                                     "observed_games":stats.get(key,[0,0])[1]})
        if source not in c["sources"]:
            c["sources"].append(source)
        if prediction is not None:
            c["matrix_score"]=prediction
    for i,score in ranked_matrix_plans(matrix)[:3]:
        row=matrix["rows"][i]
        slots=[]
        for name in row["lead"]+row["back"]:
            matches=[j for j,mon in enumerate(mine) if mon["species"]==name]
            if len(matches)!=1:
                raise ValueError("No se pudo identificar inequívocamente el candidato.")
            slots.append(matches[0])
        add(slots,"matrix",score)
    if stats:
        frequent=min(stats,key=lambda k:(-stats[k][1],k))
        add(frequent,"free_frequency")
        minimum=max(16,math.ceil(.01*len(records)))
        eligible=[k for k,(_,n) in stats.items() if n>=minimum]
        if eligible:
            # Wilson-style lower bound is a ranking heuristic, not a causal estimate.
            def lower(k):
                w,n=stats[k]; p=w/n; z=1.96
                return (p+z*z/(2*n)-z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n)
            best=min(eligible,key=lambda k:(-lower(k),-stats[k][1],k))
            add(best,"free_score")
    if not candidates:
        raise ValueError("No hay candidatos para validar.")
    for k,c in candidates.items():
        w,n=stats.get(k,(0,0))
        c["observed_score"]=w/n if n else None
    return list(candidates.values())


def paired_confirmation(free, forced, games):
    """Conservative two-sided 95% Hoeffding interval on paired differences [-1,1]."""
    if len(free)!=games or len(forced)!=games or set(free)!=set(forced):
        return {"delta":None,"delta_ci":None,"accepted":False,"reason":"incomplete"}
    delta=sum(forced[k]-free[k] for k in free)/games
    radius=math.sqrt(2*math.log(40)/games)
    ci=[max(-1.,delta-radius),min(1.,delta+radius)]
    return {"delta":delta,"delta_ci":ci,"accepted":ci[0]>0,
            "reason":"supported" if ci[0]>0 else "not_supported"}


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
    agent = pilot_agent(checkpoint, device)
    if picker_of(agent) == "random":
        raise ValueError("El modelo no dispone de selector de equipo.")
    class Watch(MatchupStats):
        def __init__(self):
            super().__init__(1,[mine,rival])
            self.mine_side=0
        def start(self,n,cell_of):
            self._slots(n)
        def _who(self,env,i):
            return self.mine_side,1

    # Discovery, screening, and confirmation use disjoint seed ranges.
    # Within each comparison the rival picks and seed schedule are shared.
    screening_games=min(games,512)
    total=3*games+5*screening_games
    done=0
    token=SHEETS_OPEN.set(True)
    try:
        def schedule(n,phase_seed):
            schedules=[]
            half=n//2
            for side in (0,1):
                teams=[mine,rival] if side==0 else [rival,mine]
                battle_seed=phase_seed+10000+side*100000
                env=VecEnv(1,teams,seed=battle_seed,formats=[fmt,fmt])
                pairs=np.tile(np.array([0,1],dtype=np.int64),(half,1))
                x=torch.from_numpy(preview_inputs(env,pairs).reshape(2*half,12,-1)).to(device)
                gen=torch.Generator(device=device)
                gen.manual_seed(phase_seed+side*1000)
                choices,_,_=draw(agent,x,gen)
                if choices is None:
                    raise ValueError("No se pudo muestrear la selección libre.")
                choices=np.asarray(choices).reshape(half,2,4)
                for pair in choices:
                    pick_key(pair[0]);pick_key(pair[1])
                schedules.append((teams,battle_seed,choices))
            return schedules

        def arm(schedules,n,label,plan=None,telemetry=True):
            nonlocal done
            watch=Watch() if telemetry else None
            records=[]
            outcomes={}
            half=n//2
            progress(label,done,total)
            for side,(teams,battle_seed,choices) in enumerate(schedules):
                cells=[]
                for index,pair in enumerate(choices):
                    a,b=pair[side].tolist(),pair[1-side].tolist()
                    if plan is not None:
                        a=list(plan)
                        if index%2:
                            a[0],a[1]=a[1],a[0]
                    cells.append((a,b) if side==0 else (b,a))
                if watch is not None:
                    watch.mine_side=side
                def update(completed,_):
                    progress(label,done+int(completed),total)
                points,played=play_fixed(agent.policy,teams,cells,1,device,
                                         seed=battle_seed,batch=VALIDATION_BATCH,fmt=fmt,watch=watch,progress=update)
                for index,((a,b),w,num) in enumerate(zip(cells,points,played)):
                    if int(num)!=1:
                        continue
                    if side:
                        a,b,w=b,a,1-float(w)
                    records.append((a,b,float(w)))
                    outcomes[side*half+index]=float(w)
                done+=half
                progress(label,done,total)
            finished=len(outcomes)
            if not finished:
                raise ValueError("No terminaron partidas en "+label)
            score=sum(outcomes.values())/finished
            result={"games":finished,"score":score,"unfinished":n-finished}
            if watch is not None:
                detail=watch.report(1)
                if not detail or detail["games"]!=finished or abs(float(detail["score"])-score)>0.001:
                    raise ValueError("La telemetría no coincide con las partidas terminadas.")
                observed=observed_matrix(records,mine,rival)
                def bring(row):
                    return {"lead":row["lead"],"back":row["back"]}
                result.update({"id":"rival","species":[s["species"] for s in rival],
                    "ci":_ci(score,finished),"detail":detail,
                    "my_bring":bring(observed["rows"][0]),"their_bring":bring(observed["columns"][0])})
            return result,records,outcomes

        discovery,records,_=arm(schedule(games,seed),games,"Descubrimiento libre",telemetry=False)
        candidates=candidate_plans(matrix,records,mine)
        total=3*games+len(candidates)*screening_games
        screening=schedule(screening_games,seed+1000000)
        for i,c in enumerate(candidates):
            result,_,_=arm(screening,screening_games,
                f"Evaluando candidato {i+1}/{len(candidates)}",c["bring"],telemetry=False)
            c.update({"screen_score":result["score"],"screen_games":result["games"]})
        candidates.sort(key=lambda c:(c["screen_games"]!=screening_games,-c["screen_score"],tuple(c["bring"])))
        winner=candidates[0]
        final=schedule(games,seed+2000000)
        baseline,_,free_outcomes=arm(final,games,"Confirmación · selección libre")
        optimized,_,plan_outcomes=arm(final,games,"Confirmación · candidato ganador",winner["bring"])
        confirmation=paired_confirmation(free_outcomes,plan_outcomes,games)
        if winner["screen_games"]!=screening_games:
            confirmation.update({"accepted":False,"reason":"incomplete_screening"})
        return {"requested_games":games,"seed":seed,"picker":picker_of(agent),
                "predicted_score":winner["matrix_score"],"plan":winner,
                "baseline":baseline,"optimized":optimized,**confirmation,
                "candidates":candidates,"screening_games":screening_games,
                "discovery_games":discovery["games"],"discovery_score":discovery["score"],
                "observed_matrix":observed_matrix(records,mine,rival),
                "recommended_method":"plan" if confirmation["accepted"] else "free"}
    finally:
        SHEETS_OPEN.reset(token)
