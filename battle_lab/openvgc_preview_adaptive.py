"""Two-stage opening matrix sampling with independently seeded, durable batches."""
import math
import time
from contextlib import closing
import sqlite3
from pathlib import Path

try:
    from .openvgc_preview_cache import stable, simulate_cached
except ImportError:
    from openvgc_preview_cache import stable, simulate_cached

BASE_GAMES = 16
MAX_GAMES = 64
REFINE_LIMIT = 35
REFINE_SEED_OFFSET = 50000


def cached_batch(path, key, cells, games):
    """Read complete cached batches without simulating a miss."""
    if not Path(path).is_file():
        return {}
    with closing(sqlite3.connect(path, timeout=30)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cells'").fetchone():
            return {}
        result = {}
        for i, (a,b) in enumerate(cells):
            row = db.execute("SELECT points,games FROM cells WHERE fingerprint=? AND cell=?",
                             (key,stable([list(a),list(b)]))).fetchone()
            if row and row[1] == games and 0 <= row[0] <= games:
                result[i] = (float(row[0]),games)
        return result


def refine_indices(points, counts, rows, cols, limit=REFINE_LIMIT):
    """Prioritize observed picks, plausible best rows/columns and close cells.
    This is a budgeted heuristic, not a statistical elimination guarantee.
    """
    nr,nc=len(rows),len(cols)
    if not nr or not nc:
        return []
    value=lambda i,j: points[i*nc+j]/counts[i*nc+j] if counts[i*nc+j] else .5
    rw=[max(0.,r["probability"]) for r in rows]
    cw=[max(0.,c["probability"]) for c in cols]
    rw=[w/(sum(rw) or 1.) for w in rw] if sum(rw) else [1/nr]*nr
    cw=[w/(sum(cw) or 1.) for w in cw] if sum(cw) else [1/nc]*nc
    row_scores=[sum(cw[j]*value(i,j) for j in range(nc)) for i in range(nr)]
    col_scores=[sum(rw[i]*(1-value(i,j)) for i in range(nr)) for j in range(nc)]
    candidates=[k for k,n in enumerate(counts) if n==BASE_GAMES]
    mandatory=[k for k in candidates if rows[k//nc].get("actual") or cols[k%nc].get("actual")]
    def priority(k):
        i,j=divmod(k,nc)
        uncertainty=1-2*abs(value(i,j)-.5)
        closeness=max(0.,1-4*(max(row_scores)-row_scores[i]))+max(0.,1-4*(max(col_scores)-col_scores[j]))
        return (closeness*(rw[i]+cw[j]+.1)+.12*uncertainty,-k)
    other=sorted((k for k in candidates if k not in mandatory),key=priority,reverse=True)
    return mandatory+other[:max(0,limit-len(mandatory))]


def run_adaptive(path, key, cells, rows, cols, seed, simulate, report, publish, refine=True):
    """simulate(cells, n, seed, callback) returns points and finished counts."""
    legacy=cached_batch(path,key,cells,MAX_GAMES)
    points=[0.]*len(cells)
    counts=[0]*len(cells)
    cached_samples=0
    simulated_samples=0
    for i,(w,n) in legacy.items():
        points[i],counts[i]=w,n
        cached_samples+=n

    def batch(indices, n, batch_seed, label, cache_suffix):
        nonlocal cached_samples,simulated_samples
        if not indices:
            report(label,0,0,None)
            return
        started=time.monotonic()
        baseline=[None]
        def tick(done,total):
            if baseline[0] is None:
                baseline[0]=done
            fresh=done-baseline[0]
            eta=(time.monotonic()-started)*(total-done)/fresh if fresh>0 else None
            report(label,done,total,eta)
        def fresh(missing, cb):
            # Each phase uses a separate cache key and a nonoverlapping RNG seed.
            return simulate(missing,n,batch_seed,cb)
        w,finished,reused_count=simulate_cached(path,key+cache_suffix,[cells[i] for i in indices],n,fresh,tick)
        cached_samples+=reused_count*n
        simulated_samples+=len(indices)*n-reused_count*n
        # Only complete batches enter the displayed estimate.
        for i,win,num in zip(indices,w,finished):
            if num==n and math.isfinite(win) and 0<=win<=n:
                points[i]+=win
                counts[i]+=num

    base=[i for i,n in enumerate(counts) if n==0]
    batch(base,BASE_GAMES,seed,"Evaluación general · 16 muestras/cruce",":adaptive-v1-base16")
    # Preserve already refined cells even when the next BO3 game changes its real pick.
    extra = cached_batch(path,key+":adaptive-v1-extra48",cells,MAX_GAMES-BASE_GAMES)
    for i,(w,n) in extra.items():
        if counts[i]==BASE_GAMES:
            points[i]+=w
            counts[i]+=n
            cached_samples+=n
    remaining_budget=max(0,REFINE_LIMIT-sum(n==MAX_GAMES for n in counts))
    selected=refine_indices(points,counts,rows,cols,remaining_budget)
    if refine and selected:
        publish(points,counts,len(selected),cached_samples,simulated_samples)
        batch(selected,MAX_GAMES-BASE_GAMES,seed+REFINE_SEED_OFFSET,
              "Refinamiento · 48 muestras adicionales",":adaptive-v1-extra48")
    remaining_budget=max(0,REFINE_LIMIT-sum(n==MAX_GAMES for n in counts))
    available=bool(refine_indices(points,counts,rows,cols,remaining_budget)) or any(n==0 for n in counts)
    return points,counts,{"cached_samples":cached_samples,"simulated_samples":simulated_samples,
                          "refinement_cells":len(selected) if refine else 0,
                          "refinement_available":available}
