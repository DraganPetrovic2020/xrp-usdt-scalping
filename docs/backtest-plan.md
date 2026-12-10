# Backtest plan: maker-probe-v3 on recorded market data

**Goal.** Test the v3 bot's settings on far more hours than live runs can cover, without risking money. Use it to answer two questions: is the live result (+7.96 and +4.19 bps per round trip, both runs INCOMPLETE) more than luck, and which settings do best (early warning, guard, hourly quiet window, pairs, margin)?

**Why recording comes first.** There is no history to test on:

- MEXC's public API serves trades for only the last ~30 hours. Their timestamps are rounded to whole seconds, and no past order book is available at all (checked 2026-12-09).
- The bot's run folders hold only its own orders and fills, not the market.
- This strategy wins or loses in races of about 50 ms between our cancel and a faster trader, so second-level data can't test it.

So the market is recorded first, at the bot's own 10 ms resolution, on the VPS. Then the real bot code is replayed against it.

---

## The two tools

| Tool | What it does |
|---|---|
| `bot/tools/record-market.ts` | Records, stamped on arrival at the VPS, everything v3 reacts to:<br>• MEXC best bid/ask of XRPUSDT, USD1USDT, USDCUSDT, XRPUSD1 and XRPUSDC;<br>• public trades on XRPUSD1, XRPUSDC and XRPUSDT;<br>• Binance spot and perpetual XRPUSDT best bid/ask;<br>• connection ups and downs;<br>• the MEXC clock offset.<br>It uses public data only: no keys, no orders. |
| `bot/tools/backtest-v3.ts` | Runs the **unchanged** v3 engine, on its live code path, against a simulated MEXC on a virtual clock. It can run many settings side by side in one pass over the data. |

**How the simulated MEXC fills our quotes** (each kind is counted separately in the results):

- **Flow.** A recorded trade at or through our price fills our quote first, because ours would have been the better price. At exactly our price, the quantity others already had there trades before us.
- **Cross.** A recorded best ask at or below our bid, or a best bid at or above our ask, counts as an order that would have traded with ours.
- **Sniper (a model).** A fast trader takes a quote that has become mispriced against fair by ≥ 1 bps, 5 ms after it happens, unless our cancel takes effect first. The recording can't show these trades, because without our quote there was nothing to take. They were most of v3's losses, so the model is **on** by default. With it off, the result is an optimistic upper bound.

**Latency.** Every request takes effect 40 ms after the bot sends it, measured in the recording's clock, and is answered after 40 ms. These are the Tokyo measurements (cancel median 40 ms). Hedges fill at the recorded best bid/ask at the moment they take effect.

**Not modelled:**

- network errors and outages (they appear only as gaps in the recording);
- price impact beyond the best level;
- our quotes changing what others do;
- takers who would have traded at our price but not at the recorded one. This makes fill counts on clean data lower than live; the validation below measures by how much.

**One behaviour of the live bot the replay reproduces.** A quote that fills completely frees its side only at the next open-orders check (every 15 s). In the 26 Oct live run, 24 of 50 filled quotes were closed that way, and the median wait before re-quoting that side was 13 s.

## Step 1: Record on the VPS, alongside the live bot

The recorder runs on the **same machine** as the bot, so its arrival times are the bot's. Ideally it runs while the bot is live, which is what makes Step 2 possible. It never touches the bot's `data\STOP`.

1. Update the code on the VPS (runbook, "Updating the code later").
   - Unzipping over the running copy is fine: a running run keeps the code it loaded.
   - The only change to the bot's own code is one word (`export`). The bot service doesn't need a restart.
2. Start it in its own window, with its console output discarded so a click in the window can't freeze it. Its full log goes to `session.log` either way.
   ```
   cd C:\xrp-usdt-scalping\bot
   cmd /c "node --import tsx tools/record-market.ts 2>nul"
   ```
   - For a run that survives a reboot, create a Task Scheduler task "At startup" with the same command.
   - **Stop it** by creating the file `bot\data\market\STOP`, or press Ctrl+C.
3. **Check after 10 minutes.**
   - `bot\data\market\<session>\session.log` shows `mexc ws live`, `binance-spot live` and `binance-perp live`.
   - A `<date-hour>.ndjson.gz` file is growing.
4. **Disk:** about 1 MB an hour compressed. That was measured over 4 minutes in a quiet evening hour (2026-12-09); busy hours will be a few times more. A week stays well under 1 GB.
5. **Copy back** the whole `bot\data\market` folder, plus the folder of every live run that overlapped the recording, to the same places on the PC.

## Step 2: Validate against a live run (rules fixed now, before any data)

The backtest is trusted only if it reproduces a live run that was recorded at the same time:

```
cd D:\11.trading\xrp-usdt-scalping\bot
node --import tsx tools/backtest-v3.ts --live-run data/probes-v3/<run folder>
```

This replays exactly that run's hours with that run's settings:

- it removes the live bot's own quotes from the queue ahead, so the trades that filled the live bot fill the simulated quote instead;
- it switches the sniper model off, because the real snipes are in the data.

| Check (variant 1 vs the live run) | Pass if |
|---|---|
| Round trips | within ±2·√(live round trips), roughly the 95 % range of a count. For 50 live round trips: 36–64 |
| Mean P&L per round trip | the difference is within 1.96 × the combined standard error of the two means |
| Size of the test | the live run has ≥ 20 round trips inside the recorded hours, and the recording has no gap over 30 min |

- **PASS:** the backtest may be used to compare settings (Step 3).
- **FAIL:** don't use it for decisions. Find where the two differ: race-lost share, edge at fill, hedge slippage, or fills by minute of the hour. Fix the model, then validate again **on a different live run**. A model tuned to pass on one run has to pass on another.

## Step 3: Compare settings

Run it on all recorded days, with the size and pairs you trade live (example: $5, XRPUSD1 only):

```
node --import tsx tools/backtest-v3.ts --order-usd 5 --pairs XRPUSD1 --sweep "earlyWarning=off,on;quietHourly=off,on"
node --import tsx tools/backtest-v3.ts --order-usd 5 --pairs XRPUSD1 --sweep "earlyWarning=off,on;quietHourly=off,on" --sniper off
```

- **Sweep keys:** any v3 setting (`marginBps`, `cancelEdgeBps`, `minMarketSpreadBps`, …), plus:
  - the switches `guard`, `earlyWarning` and `quietHourly`;
  - `pairs` (`XRPUSD1` or `XRPUSD1+XRPUSDC`) and `orderUsd`;
  - simulator settings such as `sim.orderLatencyMs=40,90` (90 ≈ running from the PC).
- **Time window:** `--from` / `--to` restrict it to part of the data.
- **Output:** a table, with per-variant details in `bot/data/backtests/<stamp>/results.json`.
- **Speed:** one pass over a week of data takes a few minutes, for all variants together (a synthetic test ran 2 h with 4 variants in under 2 s).

| Column | Meaning |
|---|---|
| rts, mean bps, 95% range, total | round trips, mean P&L per round trip with its 95 % range, total P&L |
| race | fills that came while our cancel was on its way |
| flow/cross/snipe | where the fills came from (see above) |
| edge@fill, slip | margin left when filled; hedge slippage |
| min 0-9 | mean P&L of round trips filled in minutes :00–:09 (the VPS's bad minutes) |
| rule | the live rule (≥ 30 round trips, mean > 0, total > 0) applied to the backtest; a check, not a verdict |

**Rule for changing a live setting (proposed; agree on it before reading any results):**

- Change a setting only if, on **≥ 7 days** of recording, its total P&L beats the current setting's:
  1. with the sniper model both **on and off**, and
  2. in **each half** of the period (first half and second half separately).
- Then confirm it with a live run. The live verdict rule stays the authority; a backtest never replaces it.

## What a result can and cannot show

- **Settings compared on the same data are more reliable than absolute levels.** The fill model's biases (missed takers; the sniper model's guesses) mostly apply to every variant equally.
- **Absolute P&L is only as trustworthy as the Step 2 validation.** Until a validation passes, the backtest's absolute numbers mean little.
- **A recorded period is one market regime.** XRP fell from ~$1.30 (October) to ~$0.81 (December); XRPUSD1's spread was ~105 bps on 2026-12-09. Results from one regime may not carry over to another.
