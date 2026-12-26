# PeakSpan technical report

## Decision and scope

An energy manager with interval data can test a proposed maximum import, find the smallest usable battery energy under a stated power limit, and inspect a witness for a failed proposal. The [SAM behind-the-meter dispatch guide](https://samrepo.nlr.gov/help/battery_dispatch_btm.html) describes peak shaving, grid targets and tariff-based dispatch. PeakSpan isolates a narrower question for a repeating historical trace. It returns both a lower bound and an attainable dispatch without an external optimizer at runtime. No commercial tool was timed. Demand for this particular workflow remains a hypothesis.

A 15-minute average is a poor proxy for a short electrical transient. The result is an optimistic planning bound under perfect foresight and a specified seam condition. It excludes asymmetric power, standby losses, forecast uncertainty, site generation, ramp limits, reserve requirements, tariffs, ageing and thermal protection. A different initial charge, billing window, or non-repeating series changes the problem. There was no physical battery test, cost study or user trial.

## Data and time

[UCI 851](https://archive.ics.uci.edu/dataset/851/steel+industry+energy+consumption) describes electricity consumption at a South Korean steel facility. See [README](README.md#data-and-rights) for attribution and permissions. The source provides kWh and a 15-minute sequence. I interpret each value as interval energy and its timestamp as the **end** of that interval. Each labelled day runs from 00:15 through 23:45 followed by 00:00 on the same date. The extractor preserves order, advances this final label to the next day and checks seconds since midnight, all timestamps, exact Wh and the original SHA-256.

The 35,040 records total 959,636.710 kWh. Under the stated interpretation, 157.180 kWh ending on November 22 at 09:45 gives 628.720 kW. Moving each midnight reading to the beginning of its labelled day instead leaves both principal sizing results unchanged, while the critical start moves by one index. This sensitivity check cannot establish the source convention. The adapted series is bundled for offline use. To regenerate it from the [original CSV](https://archive.ics.uci.edu/static/public/851/data.csv), save the unmodified download as original.csv and run the following.

```sh
python3 prepare.py original.csv converted.csv
cmp steel.csv converted.csv
```

## Bound and construction

The input to engine.mjs is nonnegative whole watts for consecutive quarter hours. Charging and discharging are continuous within an AC limit P, with no simultaneous operation or export. For grid cap G and load L, an excess above P is immediately infeasible. Let c and d be integer efficiencies in percent. One DC Wh is 400d ticks. Define the minimum draw from storage in each interval in ticks.

```text
cost = (L - G) × 10000             when L > G
cost = -min(G - L, P) × c × d      otherwise
```

A positive total means a deficit even with every available charging opportunity. A cyclic schedule is impossible. Otherwise, every contiguous span, including one across the seam, must begin with at least its cumulative cost or zero if larger. Any additional complete turn has nonpositive cost. The maximum cost of a prefix starting at i, including the empty prefix, is therefore attained within one turn.

Compute these reserves in reverse from zero over two copies of the trace. Keep the first copy. The recurrence is `s[i] = max(0, cost[i] + s[i+1])` with a shared seam state. During an excess it discharges exactly what is required. During slack the difference to the next reserve is nonnegative and no greater than the available charge. This gives a feasible trajectory at the lower bound. The largest reserve is the exact minimum usable energy. There may be multiple limiting spans and multiple valid schedules. Greater caps relax all constraints, enabling binary search from zero to the raw peak for the first feasible integer watt. Fixed-cap work is O(n), full planning O(n log(1 + peakW)), storage O(n). The maximum two-turn absolute cost is bounded by 2 × 35,136 × 5,000,000 × 10,000, below the safe integer limit.

audit.mjs independently computes the maximum of the largest internal segment and the complement of the smallest internal segment, including the empty segment. It checks the claimed interval, both forward dispatches and the one-watt-lower obstruction. CSV ticks preserve the seam. The audit accepts any valid witness for the declared constraints. The browser and CLI share the core, with separate display and file handling.

## Measured results

For a 400 kW target the binding 43 intervals on 18 January include ten below-target quarters. Supplying 794.350 kWh AC consumes 836.157895 kWh DC. Up to 389.860 kWh AC can be drawn to replace 370.367 kWh DC. That leaves 465.790895 kWh. Removing conversion losses gives 404.490 kWh and changes the best peak at 500 kWh from 396.567 to 390.150 kW.

Each control sees the same full trace and uses the same discharge efficiency. The duration rule chooses the longest uninterrupted excess, breaking ties by energy. The stronger episode rule chooses the most energy regardless of duration. Both join runs across the seam. All three omit recharge constraints between separate peaks. Each estimate is rounded up to whole Wh and given the exact optimizer with the same AC limit and efficiencies. The missed targets persist even with optimal dispatch. The controls are simple screening rules. They cannot establish commercial superiority.

| Annual cap, kW | Single reading, achieved kW | Largest episode, achieved kW | Exact usable kWh, rounded up |
|---:|---:|---:|---:|
| 380 | 517.160 | 398.593 | 667.591 |
| 400 | 520.017 | 408.227 | 465.791 |
| 420 | 522.874 | 427.718 | 300.612 |
| 460 | 528.652 | 460.000 | 184.106 |

Across a year and twelve distinct month cycles at four targets, all 52 fixed targets have finite solutions. Single readings missed 49 targets. The longest run missed 39. The two episode estimates differed in 13 cases. At 420 kW for the year, the longest run suggests 215.906 kWh, leaving 444.895 kW. Largest episodes missed 32 and met 20. These overlapping scenarios describe one facility. They are not independent statistical samples. See [all cases](evidence/compare.json) and [annual plan](evidence/demo.json).

| Verification | Observed outcome |
|---|---|
| [Enumerated watts and circular intervals](evidence/exhaustive.json), seed 918211 | 26,010 short cases across 2,601 efficiency pairs, including 325 wrapping witnesses. Four maximum-length boundary cases also passed. |
| [SciPy HiGHS](evidence/linear.json), seed 913827 | 331 distinct loads, two LPs per case. Eight edge cases, 320 seeded and three measured weeks. All agreed, including 104 infeasible fixed caps. Five intentionally wrong answers rejected. |
| [Full year](evidence/annual.jsonl), separate LP check | Three pairs of solves at 400,000, 396,567 and 396,566 W. All return 396,567 W for the 500 kWh battery. Maximum capacity discrepancy below 0.000001 Wh. |
| [Runtime](evidence/time.json) | Node 24.22.3, Linux x64, AMD EPYC 9V74, one logical CPU. Five trials including cold start. Median 0.1921 ms for all three simple estimates, 1.0302 ms fixed cap, 13.1918 ms complete solve. Peak process RSS 69,876 KiB. |
| Replay and UI | Seven Node tests. Chromium on 1366×900, 768×1024, 390×844 and 320×720. Subpath, reload, English and Chinese, control names, keyboard, meter rejection, power and energy failure, 120-quarter span, two CSV byte comparisons and resource checks. |

Runtime excludes input parsing, CSV serialization and audit. Trial order rotates. Baselines are faster and produce less information. The 2 s and 256 MiB gates cover the planner. Separate annual LP validation used up to 392,336 KiB RSS, exceeding the planner budget. This offline check is optional. LP timing includes matrix construction and two solves, so direct speed ratios would be misleading.

The reference has AC charge and discharge variables, state at every interval, a grid peak and a capacity variable. It solves both continuous minimizations and rounds the peak up after a 1e-6 W numerical tolerance. The checker tests residuals and capacity agreement within 1e-6 Wh. The relaxation permits simultaneous flows. Cancelling matched flows preserves import and weakly increases stored energy. Curtailing charge on overflow preserves feasibility and gives a continuous end-state map with a fixed point between the original initial state and full capacity. See oracle.py for the argument. Week checks start January 1, April 2 and October 1, with 200 kW, 300 kWh, 95% in, 92% out and 80% of each raw peak rounded up to watts.

## Reproduction and review

Use the versions in runtime.lock. Python needs no packages for staging or archive generation. For the optional reference and browser checks, install the pinned requirements in a project virtual environment. The browser script looks for Chromium on PATH. The following commands assume Linux with CPU 0 available.

```sh
node --test verify.mjs
node cli.mjs demo | cmp - evidence/demo.json
node benchmark.mjs | cmp - evidence/compare.json
node exhaustive.mjs | cmp - evidence/exhaustive.json
taskset -c 0 node benchmark.mjs --stress
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -B -I oracle.py
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 taskset -c 0 .venv/bin/python -B annual.py
.venv/bin/python -B browser.py new-shots
```

Browser checks use viewport emulation, with no physical phone or screen reader certification. Local imports triggered no requests in the test. The separate product review found ambiguous target expansion labels, insufficient rejection of contradictory result fields, coarse fractional chart labels and truncated long spans. These now have regression checks. The damaged meter skips an interval. Additional negatives mutate the cycle seam, lower bound, witness, settings and individual output files. A fabricated unit label, coherent replacement of an entire result set or incorrect business assumptions remain outside these checks.

The source archive includes its own SHA-256 manifest. After extraction enter PeakSpan and run `sha256sum -c MANIFEST.sha256`. The static deployment contains only the nine paths in the WEB list in release.py. No build tools, remote libraries or service credentials are required for the example.
