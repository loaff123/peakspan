# PeakSpan

[Open the interactive steel example](https://loaff123.github.io/peakspan/) · [在线体验](https://loaff123.github.io/peakspan/)

The highest 15-minute reading at a steel mill occurred in November. The battery size needed to hold grid demand to 400 kW was set by a January shift. PeakSpan finds that interval, shows how much energy could be recovered between peaks, and exports a replayable schedule.

[简体中文](#简体中文) · [Method and results](REPORT.md) · [Verification plan](ACCEPTANCE.md)

## Run the steel example

With Node.js 24, run `node cli.mjs demo` from this folder. No installation or network is needed. The 35,040 readings are an adaptation of measured consumption. Battery operation is simulated with perfect hindsight.

| Question | Example result |
|---|---|
| Highest 15-minute average | 628.720 kW |
| Usable DC energy for a 400 kW grid cap | 465.791 kWh rounded up to Wh |
| Lowest whole-watt cap with 500 kWh usable | 396.567 kW |
| Why stop there? | 396.566 kW would need 500.002424 kWh |
| Limiting span for both feasible caps | 18 January 2018, 10:00–20:45 |

The model assumes a 250 kW bidirectional AC limit, 95% charge and 95% discharge efficiency. A single-reading rule would size just 60.190 kWh. Even the largest uninterrupted excess gives 384.779 kWh and leaves a 408.227 kW peak under optimal dispatch.

### Try another meter

```sh
node cli.mjs demo --out steel-run
node cli.mjs check steel.csv steel-run
node cli.mjs plan examples/seam.csv --settings examples/seam.json --out short-run
node cli.mjs check examples/seam.csv short-run
```

Supply a **new directory** for each output. The four-interval example needs 500 Wh because the cycle ends and starts with high demand. Change the last line of dispatch.csv and run the check again to see it fail.

* Meter CSV uses UTF-8, exact header `end,wh`, then rows like `2026-01-01T00:15,500`. Use 1–35,136 consecutive 15-minute ends on a fixed clock, up to 1.5 MB. Whole Wh per interval from 0 to 1,250,000 only. Convert units and resolve clock changes first. A falsely labelled column cannot be detected reliably.
* JSON settings use whole units. `powerW` and `capW` range from 0 to 5,000,000 W, `capacityWh` from 0 to 1,000,000,000 Wh, `chargePct` and `dischargePct` from 50 to 100. Omitted fields use the demo defaults.
* `dispatch.csv` and the energy totals refer to the lowest feasible cap for the configured battery. `target.csv` covers the requested limit whenever some finite size works. Check `targetFits` before using it. If false, that schedule assumes additional usable storage or is absent when power or cycle energy blocks the cap. CSV values are rounded to six decimals where needed. Integer ticks in `plan.json` and the CSV preserve exact state.
* `check` verifies the combined plan and CSV outputs against the input and **settings recorded in the plan**. It does not authenticate the files or establish what settings you originally intended.

### Browser and tests

Stage a static folder with `python3 release.py --site public/peakspan`, then run `python3 -m http.server 8000 --bind 127.0.0.1 --directory public` and open `http://127.0.0.1:8000/peakspan/`. Compare **Critical span** with **Peak reading**. Move the slider with arrow keys. Choose **Use this cap** and lower the target by 0.001 kW. The fit changes. Imported meter files stay in the browser. Export follows the chart title, including the fallback when a target is blocked.

```sh
node --test verify.mjs
node exhaustive.mjs
node benchmark.mjs
node benchmark.mjs --stress
python3 release.py PeakSpan.zip
```

See the [report](REPORT.md) for independent linear programs, browser tests, data preparation and resource limits. The cyclic, fixed-efficiency screen excludes tariffs, export, degradation, forecast errors, equipment protections and subinterval spikes. Never send the result to a controller or assume billed savings.

### Data and rights

[Steel Industry Energy Consumption](https://doi.org/10.24432/C52G8C), Sathishkumar V E, Changsun Shin and Yongyun Cho, UCI Machine Learning Repository, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This adaptation retains time and energy only, treats Usage_kWh as energy for each quarter hour, converts it to Wh and moves end-of-day midnight labels to the next date. The data licence applies to the example data. No separate software licence is granted here. No third-party runtime code or fonts are bundled.

## 简体中文

钢厂的最高读数出现在 11 月，但把取电上限压到 400 kW 所需的电池容量，由 1 月 18 日 10:00 至 20:45 这段负荷决定。中间虽有十个低于上限的时段，回充仍然有限。只按最大一段连续超额估算，配 384.779 kWh 后，最优调度仍会达到 408.227 kW。

在项目目录用 Node.js 24 执行 `node cli.mjs demo`，即可离线复算 35,040 条用电记录。默认双向交流功率 250 kW，充放电效率各 95%。达到 400 kW 目标需约 465.791 kWh 可用直流容量。给定 500 kWh 时最低整瓦上限是 396.567 kW，再降 1 W 就会差约 2.424 Wh。

* 浏览器右上角切换简中。比较「关键时段」与「最高读数」，用方向键查看每个时段。导入文件仅在浏览器处理。图表和导出会标明是否假设扩容或改用最低可行上限。
* 输入示例见 [seam.csv](examples/seam.csv) 和 [seam.json](examples/seam.json)。表头必须是 `end,wh`，按无跳时的时钟连续记录每 15 分钟结束时刻和整数瓦时。最多 35,136 行、1.5 MB，每行最多 1,250,000 Wh。配置文件使用整数 W、Wh 和百分比。
* 按上方命令导出到新目录，再执行 `check`。默认调度和能量统计对应现有电池的最低上限。目标调度另存为 `target.csv`，需同时检查 `targetFits`。复核以计划内参数为准，不能证明文件来源。
* `node --test verify.mjs` 运行回归测试，`node benchmark.mjs` 复算 52 组对照。独立线性规划与数据处理方法见[技术报告](REPORT.md)。

钢厂用电来自上方署名的 UCI 数据集，按 CC BY 4.0 改编。假设每条 Usage_kWh 是 15 分钟电量，将日末的 00:00 解释为次日零点。电池调度是历史回算，假设已知全部负荷且周期首尾储能相同。未计费率、设备寿命、预测误差或瞬时尖峰，不能直接用于设备控制或承诺节费。数据许可仅适用于示例数据，软件未另行授予许可。
