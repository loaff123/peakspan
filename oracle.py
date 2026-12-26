"""Independent continuous LP reference for a cyclic, quarter-hour battery.

Both optimizations use a variable grid peak P and capacity K. Fix K and
minimize P, then fix P and minimize K. SOC at the seam is free but shared.

Why the simultaneous charge/discharge relaxation is exact here:
Cancel the smaller of charge and discharge in each interval. Net grid power
is unchanged and each DC energy increment weakly increases. Starting with
the old SOC, clip overflow at K by curtailing positive charge only. That
never causes export and the new trajectory stays above the old one. Its
final SOC is at least its initial SOC. Repeating the construction from any
higher initial SOC gives a continuous nondecreasing end-state map bounded
by K. It has a fixed point between the old initial SOC and K. This yields
a cyclic, non-simultaneous solution with no higher peak or capacity. The
argument depends on nonnegative loads, efficiencies <= 1, optional charging,
and an upper grid cap with no requirement to consume a minimum power.

Run from the project directory with Python 3.12 and SciPy. --self-test
exercises synthetic cases and the checker without Node or the CSV.
"""
import csv
from datetime import datetime, timedelta
import json
from math import ceil, isfinite
from pathlib import Path
from random import Random
import subprocess
import sys

import numpy as np
import scipy
from scipy.optimize import linprog
from scipy.sparse import coo_matrix

ROOT = Path(__file__).resolve().parent
SEED = 913827
EPS = 1e-6


def case(load, power, energy, cap, charge=100, discharge=100):
    return dict(load=load, powerW=power, capacityWh=energy, capW=cap,
                chargePct=charge, dischargePct=discharge)


def synthetic():
    yield "seam", case([2000, 0, 0, 2000], 1000, 500, 1000)
    yield "loss", case([0, 2500], 2200, 125, 1800, 80, 90)
    yield "loss-blocked", case([2500, 0], 2200, 500, 1250, 80, 90)
    yield "zero-power", case([0, 700], 0, 500, 699)
    yield "zero-energy", case([0, 800], 600, 0, 400)
    yield "one", case([275], 400, 100, 275, 50, 60)
    yield "empty-load", case([0], 0, 0, 0)
    yield "fractional", case([0, 1], 1, 1, 1)
    rng = Random(SEED)
    for i in range(320):
        n = rng.randint(1, 40)
        load = [rng.randint(0, 12000) for _ in range(n)]
        if n >= 4 and i % 4 == 0:
            load[0] = load[-1] = 15000
        power = 0 if i % 23 == 0 else rng.randint(1000, 15000)
        energy = 0 if i % 19 == 0 else rng.randint(1, 7500)
        peak = max(load)
        avg = ceil(sum(load) / n)
        cap = [peak, rng.randint(0, peak), max(avg, peak - power),
               (avg + peak + 1) // 2, max(0, peak - min(300, power))][i % 5]
        yield f"seed-{i}", case(load, power, energy, cap,
                                rng.randint(50, 100), rng.randint(50, 100))


def weeks():
    step = timedelta(minutes=15)
    origin = datetime(2018, 1, 1)
    with (ROOT / "steel.csv").open(encoding="utf-8", newline="") as stream:
        rows = csv.DictReader(stream)
        if rows.fieldnames != ["end", "wh"]:
            raise ValueError("expected end,wh")
        data = []
        for i, row in enumerate(rows, 1):
            if (row["end"] != (origin + i * step).isoformat(timespec="minutes")
                    or not row["wh"].isascii() or not row["wh"].isdigit() or None in row):
                raise ValueError(f"invalid quarter-hour record {i}")
            data.append(4 * int(row["wh"]))
        if len(data) != 35040:
            raise ValueError("expected 35,040 intervals")
    for date in ("2018-01-01", "2018-04-02", "2018-10-01"):
        first = (datetime.fromisoformat(date) - origin) // step
        load = data[first:first + 7*96]
        yield date, case(load, 200000, 300000, (4*max(load)+4)//5, 95, 92)


def reference(job):
    # Variables are AC charge, AC discharge, beginning DC SOC per interval,
    # followed by P (W) and K (Wh). No solver-specific assumptions on SOC.
    load = job["load"]
    n = len(load)
    peak, size = 3*n, 3*n+1
    eta_in = job["chargePct"] / 100
    eta_out = job["dischargePct"] / 100
    equal, upper, rhs = [], [], []
    for i, demand in enumerate(load):
        c, d, s = i, n+i, 2*n+i
        nxt = 2*n + (i+1) % n
        # COO sums coincident entries for a one-interval cycle.
        equal.extend([(i, nxt, 1), (i, s, -1), (i, c, -eta_in/4),
                      (i, d, 1/(4*eta_out))])
        upper.extend([(3*i, c, 1), (3*i, d, -1), (3*i, peak, -1),
                      (3*i+1, c, -1), (3*i+1, d, 1),
                      (3*i+2, s, 1), (3*i+2, size, -1)])
        rhs.extend([-demand, demand, 0])

    def matrix(entries, height):
        rows, columns, values = zip(*entries)
        return coo_matrix((values, (rows, columns)), shape=(height, size+1)).tocsc()

    eq, ub = matrix(equal, n), matrix(upper, 3*n)
    common = [(0, job["powerW"])]*(2*n) + [(0, None)]*n

    def minimize(target, fixed):
        obj = np.zeros(size+1)
        obj[target] = 1
        bounds = common + ([(0, None), (fixed, fixed)] if target == peak else
                           [(fixed, fixed), (0, None)])
        ans = linprog(obj, ub, rhs, eq, np.zeros(n), bounds=bounds, method="highs",
                      options={"primal_feasibility_tolerance": 1e-8,
                               "dual_feasibility_tolerance": 1e-8})
        if ans.status == 2 and target == size:
            return None
        if not ans.success:
            raise ArithmeticError(ans.message)
        x = ans.x
        if (not np.isfinite(x).all() or np.max(abs(eq @ x)) > EPS
                or np.max(ub @ x - rhs) > EPS or min(x) < -EPS
                or max(x[:2*n]) > job["powerW"] + EPS
                or abs(x[size if target == peak else peak] - fixed) > EPS):
            raise ArithmeticError("LP residual exceeds tolerance")
        return max(0.0, float(ans.fun))

    p = minimize(peak, job["capacityWh"])
    k = minimize(size, job["capW"])
    return {"bestW": ceil(p - EPS), "needWh": k}


def check(expected, actual):
    if type(actual) is not dict or type(actual.get("bestW")) is not int or "needWh" not in actual:
        raise ValueError("malformed answer")
    if expected["bestW"] != actual["bestW"]:
        raise ValueError("wrong integer peak")
    a, b = expected["needWh"], actual["needWh"]
    if a is None and b is None:
        return 0.0
    if a is None or b is None:
        raise ValueError("wrong fixed-cap feasibility")
    if type(b) not in (int, float) or not isfinite(b) or b < 0 or abs(a-b) > EPS:
        raise ValueError("wrong minimum capacity")
    return abs(a-b)


def controls(ref):
    check(dict(bestW=1000, needWh=500), ref["seam"])
    check(dict(bestW=2050, needWh=700/3.6), ref["loss"])
    check(dict(bestW=1, needWh=0), ref["fractional"])
    bad = [("seam", dict(bestW=999, needWh=500)),
           ("seam", dict(bestW=1000, needWh=250)),
           ("seam", dict(bestW=1000, needWh=None)),
           ("loss-blocked", dict(bestW=ref["loss-blocked"]["bestW"], needWh=0)),
           ("one", dict(bestW=275, needWh=float("nan")))]
    for key, answer in bad:
        try:
            check(ref[key], answer)
        except ValueError:
            continue
        raise AssertionError(f"negative control survived: {key} {answer}")
    return len(bad)


def main():
    if sys.argv[1:] not in ([], ["--self-test"]):
        raise SystemExit("usage: python -B -I oracle.py [--self-test]")
    jobs = dict(synthetic())
    real = {} if sys.argv[1:] else dict(weeks())
    jobs.update(real)
    ref = {}
    for key, job in jobs.items():
        try:
            ref[key] = reference(job)
        except Exception as error:
            raise RuntimeError(json.dumps(dict(key=key, job=job))) from error
    report = dict(seed=SEED, scipy=scipy.__version__, numpy=np.__version__,
                  tolerance=EPS, cases=len(jobs), matched=0, lp_runs=2*len(jobs),
                  distinct_loads=len({tuple(j["load"]) for j in jobs.values()}),
                  fixed_cap_infeasible=sum(r["needWh"] is None for r in ref.values()),
                  negative_controls_rejected=controls(ref), weeks={})
    if report["distinct_loads"] < 250:
        raise AssertionError("too few distinct loads")
    if real:
        proc = subprocess.run(["node", "bridge.mjs"], cwd=ROOT, text=True,
                              input=json.dumps(list(jobs.values())), stdout=subprocess.PIPE,
                              check=True, timeout=90)
        actual = json.loads(proc.stdout)
        if type(actual) is not list or len(actual) != len(jobs):
            raise ValueError("bad bridge response size")
        worst = 0.0
        for key, result in zip(jobs, actual):
            try:
                worst = max(worst, check(ref[key], result))
            except ValueError as error:
                print(json.dumps(dict(error=str(error), seed=SEED, key=key, job=jobs[key],
                                      reference=ref[key], actual=result)))
                raise SystemExit(1) from error
            report["matched"] += 1
            if key in real:
                report["weeks"][key] = dict(capW=jobs[key]["capW"], **ref[key])
        report["worst_abs_capacity_error_Wh"] = worst
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
