"""Separate large LP replay for the full meter and adjacent integer limits."""
import csv
import json
import resource
import time
from oracle import reference, case, check, ROOT

with (ROOT/'steel.csv').open() as f:
    load=[4*int(row['wh']) for row in csv.DictReader(f)]
demo=json.loads((ROOT/'evidence/demo.json').read_text())
cases=[(400000,demo['target']['needWh']),(396567,demo['needWh']),(396566,demo['oneWattLower']['needWh'])]
for cap,need in cases:
    start=time.perf_counter()
    ref=reference(case(load,250000,500000,cap,95,95))
    error=check(ref,dict(bestW=demo['bestW'],needWh=need))
    print(json.dumps(dict(capW=cap,**ref,absoluteWh=error,seconds=time.perf_counter()-start,
                          peakKiB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)),flush=True)
