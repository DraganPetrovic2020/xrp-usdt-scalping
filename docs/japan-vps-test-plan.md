# Test plan: the MEXC XRP bot on a Japan (Tokyo) VPS

**Goal.** Find out whether running close to the exchanges turns the strategy's main loss into a manageable one. The loss: fills that come right before XRP moves, which cost ~5 bps on the hedge in v3.2. Every step below either measures something for free or tests one change at a time, with its pass/fail rule written down before it runs.

**Why Tokyo.** From your PC, Binance moves ~40–50 ms before MEXC spot, but a cancel takes ~100 ms+ to reach MEXC. Binance's servers are in Tokyo. If MEXC's are near too, a Tokyo VPS sees Binance sooner and cancels faster. That could turn the early warning from "too late" into "in time". Phase 1 checks whether that is actually true before any money is used.

---

## Phase 0: Before renting anything (you)

| # | Check | Why |
|---|---|---|
| 0.1 | **MEXC's terms of service: restricted jurisdictions.** Is use from Japan, or from a Japanese IP, allowed? | Japan's financial regulator has warned about MEXC operating unregistered. Don't run live if MEXC's terms exclude it. |
| 0.2 | **Binance public market data from Japan.** The bot only *reads* Binance prices; it never trades there. Phase 1 confirms the feed connects. | The v3.3 early warning depends on it. |
| 0.3 | **Budget:** a small VPS is ~$10–40/month. Trading funds stay at ~$20. | — |

## Phase 1: Set up the VPS and measure, with no money at risk (about 1 day)

**1.1 VPS**
- Tokyo region.
- **Ubuntu 24.04 LTS** recommended: lighter than Windows and easy to keep running. Windows Server also works.
- 2 vCPU, 2–4 GB RAM, a static public IP.
- If the provider offers several Tokyo zones or networks, measure each (1.4) and keep the fastest.

**1.2 Software**
- Node.js 24 LTS, and time synchronisation switched on (chrony or systemd-timesyncd on Linux; Windows Time on Windows).
- Copy the project **without** `node_modules`, `.next`, `bot/data` and `bot/.env`. Then:
  ```
  corepack enable
  corepack pnpm install
  corepack pnpm --filter @xrp/bot test      # must report all tests passed
  ```

**1.3 Security**
- No inbound ports except SSH (or RDP), with keys or a strong password.
- The bot and dashboard listen on `127.0.0.1` only. You reach the dashboard through an SSH tunnel (see Phase 4), never via a public port.

**1.4 Measurements (all public, no keys)**

| Command (in `bot/`) | Duration | What it tells us |
|---|---|---|
| `node --import tsx src/tools/time-sync.ts` | 1 min | Round trip to MEXC's API from Tokyo (your PC: ~80 ms) |
| `node --import tsx tools/lead-lag.ts --minutes 120` | 2 h, during **13:00–17:00 UTC** | Does Binance lead MEXC spot from Tokyo, by how much, and how reliably |
| `node --import tsx tools/lead-lag.ts --minutes 120` | 2 h, during quiet hours | The same at night: is the lead stable? |

**1.5 Cancel speed (needs the API key, but no fill risk)**
- `node --import tsx tools/cancel-speed.ts` (in `bot/`) places a ~$2 **post-only** buy 5 % below the market, where it can't fill, cancels it at once, and repeats 50 times, one per second. It prints how long a cancel takes from Tokyo and a GO/NO-GO against the 60 ms rule. It needs ~$2.2 of USD1 free.
- This is the number that decides whether a 50 ms warning is enough.
- For this you need a **new API key just for the VPS**: trade-only, no withdrawals, IP-whitelisted to the VPS IP only. Copy `bot/.env` to the VPS over a secure channel (e.g. `scp`) and restrict its permissions (`chmod 600 bot/.env`). Never paste it anywhere.

**Go / no-go after Phase 1 (fixed now):**

| Measure | Go if |
|---|---|
| MEXC API round trip (median) | ≤ 30 ms |
| Cancel time (median) | ≤ 60 ms |
| Binance perpetual lead over MEXC spot, from Tokyo | follow rate ≥ 60 %, median head start ≥ **cancel time + 10 ms**, ≥ 20 usable jumps/h |

- If all pass, continue to Phase 2.
- **If not, stop here.** Being in Tokyo then doesn't give us the speed the strategy needs, and the honest conclusion is that this strategy can't be fixed by location.

### Phase 1 result (2026-10-15, Windows Server 2016 VPS, Tokyo): **GO, by a thin margin**

**Rule change, made before the decisive measurements:** the "MEXC API round trip ≤ 30 ms" line was only a stand-in for cancel speed. It measured **33.9 ms** (median of 60), so it failed. It was dropped, with the owner's agreement, **before** cancel speed and lead-lag were measured; the two real rules stayed unchanged.

| Measure | Result | Rule | |
|---|---|---|---|
| MEXC API round trip (median) | 33.9 ms (PC: ~87 ms) | (stand-in, dropped) | — |
| Cancel time (median of 50; p10) | **40 ms** (29 ms) | ≤ 60 ms | ✅ |
| Binance **spot** lead (60 min): follow rate, jumps/h | 81 %, 125/h | ≥ 60 %, ≥ 20/h | ✅ |
| Binance spot lead (median) vs cancel + 10 ms | **55 ms** vs 50 ms | ≥ | ✅ by 5 ms |
| Binance **perpetual** lead (median) | 48 ms, follow 78 % | ≥ 50 ms | ✗ (narrowly) |

**Consequence:** v3.3's early warning listens to **Binance spot** (`leaderFeed: 'binance-spot'`) instead of the perpetual, which Tokyo showed to be slightly slower; v3.3 had not run live yet. With a 55 ms median lead and a 40 ms median cancel, roughly half the warnings should land in time. Expect fewer informed fills, not none.

## Phase 2: The bot on the VPS in paper mode (2–3 hours)

- Start the bot service (Phase 4) and run a **paper** run of v3.3 for ~1 hour.
- Check the mechanics only, not profit (paper fills are optimistic):
  - both streams stay connected, with no `iteration error` storms;
  - placements and cancels per minute are sane;
  - the guard and early-warning trigger counts are plausible;
  - CPU and memory are steady.

## Phase 3: Live verdict runs (one change at a time)

Funding as before: ~4.5 XRP plus ~$14.5 in USDT/USD1/USDC (the bot checks at startup). Same safety limits: loss limit −$1, exposure cap, stop on 3 hedge failures in a row, fee guard.

| Run | What it tests | Settings |
|---|---|---|
| **3** | **v3.3 from Tokyo**: the faster location plus the Binance early warning | Dashboard: LIVE, Round trips 30, Max h 24 |

*Change (2026-10-15): the former run 3A ("v3.2 unchanged", to measure the location's effect alone) and the option to run v3.2 were removed at the owner's request. The live test is now v3.3 only, so a positive result can't be split into "location" and "early warning".*

**v3.3, with these settings fixed in advance:**
- **Binance early warning:** when **Binance spot** XRPUSDT's mid moves ≥ 2 bps within 200 ms, pull our quotes on the side about to be hit for 5 s (Phase 1 result: from Tokyo, Binance spot leads by 55 ms, the perpetual by 48).
- Quotes 10 bps from fair value, cancelled below 5 (calm quoting has been removed from the code).
- Unchanged: 10 ms prices, the 8 bps spread rule.
- *Change (2026-10-23, decided before the live run):* the **MEXC momentum guard is off by default**. It is a switch (dashboard "Guard", or `--guard`); when on it is 2 bps in 1 s → pull that side for **2 s** (was 5 s). Reason: a 3-hour paper A/B on one live feed found that a 2 bps move did not predict the next 5 s (30 % continued, 35 % reversed, median 0 bps). The 5 s pause cost fills: guard off earned +12 %, a 2 s pause +6 % vs the old setting. Paper cancels instantly, so the cancel's value in a live race is untested; that's why it is kept as a switch. Record the switch position with each run's result.
- *First live result from Tokyo (2026-10-26, $5, XRPUSD1 only, guard off, early warning ON):* 49.2 h, 50 round trips, **+7.96 bps mean, +$0.1045 total**: every threshold met, but **INCOMPLETE**: a 3-minute MEXC timeout hit the 180 s error stop. Race-lost fills 5/50, hedge slippage 0.18 bps, cancel p50 53 ms, ~1 fill per hour.
- *Changes (2026-10-28), from that run:* (1) **network outages pause instead of stopping**: no open position + network errors for 30 s → quoting paused, quotes cancelled; on recovery open orders are reconciled and missed fills hedged before quoting resumes; stop after 30 min. With an open position, or non-network errors, the 180 s stop stands. (2) Leftovers below the $1.05 minimum hedge are reported as `smallLeftovers`, not in hedge delay. (3) The **Binance early warning is off by default** (dashboard "Early warn" switch / `--early-warning`). Note: the positive run had it ON; a run with it OFF tests a different setup. Record the switch with each result.
- *Live runs 2026-10-28 to 10-30 (all $5, guard off):* a 33.2 h run with **both pairs and the early warning OFF**: 43 round trips, +4.19 bps mean, +$0.047, INCOMPLETE (412 s timeout stop). Race-lost 13/47 and 8 fills after a jump, against 5/50 and 1 in the first run. XRPUSDC: 9 round trips at −0.21 bps (its spread fell below 8 bps 1929 times). Two short runs were stopped by hand (1 and 2 round trips).
- *Finding (2026-10-30): the VPS network fails at the top of every hour.* Most network errors and almost all "outside the recvWindow" rejections fall in minutes :00–:09 (49 h run: 57 of 74 errors; 33 h run: 72 of 95), and so do all outages and both timeout stops. Round trips there lost money (49 h run: −12.7 bps in minutes 0–9 against +10.3 bps the rest of the hour). Timeouts and delayed requests at the same moment point to the VM being paused each hour (a provider backup or snapshot, or a scheduled task on the server). **Owner to check:** Task Scheduler, Event Viewer (System) around HH:00, and the provider.
- *Changes (2026-10-30), from those runs:* (1) after a timed-out hedge, "unknown to the exchange" counts as failed only after **10 s**: MEXC had answered "unknown" for hedges it filled 0.3 s later. A late fill of a failed hedge is booked without releasing its size twice. (2) Buy and sell quote fills that offset each other while no hedge is in flight are closed against each other ("netted") so later hedges are not paired with old fills; the 33 h run's per-trip numbers (hedge delays up to 65 min, trips of +190/−148 bps) were distorted by this, its total was not. (3) **Network outages pause even with an open position** (the 33 h run stopped because an unconfirmed hedge counted as one); "recvWindow" rejections count as network errors. (4) An **hourly quiet window**, off by default (dashboard "Quiet :00" / `--quiet-hourly`): no quotes from HH:59:30 to HH:09:00. Record the switch with each result.
- *Change (2026-10-26):* the quoted pairs are a choice (dashboard "Pairs": USD1 = XRPUSD1 only, or BOTH; `--pairs`). With XRPUSD1 only, no USDC is needed or bought. Record the choice with each run's result.
- If the Binance feed drops, quoting pauses until it's back (no warning means no quoting).
- *Changes before the live run (2026-10-22), from the Tokyo paper runs:*
  - Binance counts as stale only after **10 s** without data, or at once when its connection drops. It was 2 s, but Binance only sends a price when it changes, so at quiet hours the 2 s limit cancelled quotes 40 times an hour by false alarm.
  - Connections to MEXC are **kept open** (60 s instead of Node's 4 s, plus a tiny request every 10 s). Measured from the PC, a request after a few idle seconds took 210–580 ms on a new connection against 81–96 ms on an open one, so many orders and hedges had been paying the reconnect time.

**Verdict rule (unchanged):** ≥ 30 round trips, mean result > 0 and total > 0, otherwise KILL.

**Also recorded, to understand the result:**
- share of race-lost fills;
- hedge slippage;
- mean result of clean fills;
- number of early-warning pulls;
- fills that came within 1 s after an early warning.

Run them on weekdays and start around 13:00 UTC, so most of each run falls in busy hours.

## Phase 4: Running it day to day

- **Bot service:** `node --import tsx tools/bot-service.ts`, kept running with a process manager:
  - Linux: a `systemd` unit;
  - Windows: Task Scheduler "at startup" or NSSM.
  
  It never starts a run by itself. Runs are started from the dashboard.
- **Dashboard,** either way:
  - run it on the VPS (`corepack pnpm build && corepack pnpm start`, listening on localhost) and open it from your PC through an SSH tunnel: `ssh -L 3000:localhost:3000 user@vps`, then http://localhost:3000; or
  - run the dashboard on your PC and tunnel only the service: `ssh -L 8787:localhost:8787 user@vps`.
- **Control token:** the same `BOT_CONTROL_TOKEN` in the VPS `bot/.env` and in `.env.local` wherever the dashboard runs.
- **Emergency stop:** the dashboard's STOP, or `touch bot/data/STOP` on the VPS. Both run the full cleanup.
- **Results:** `bot/data/probes-v3/<run>/summary.json`, copied back with `scp` for analysis.

## Phase 5: Decisions

| Outcome | Next step |
|---|---|
| Run 3 positive | Run it again to confirm (one positive run can be luck); if that holds, consider XRPEUR (screen: wide spread 100 % of the time) and gradually larger size. |
| Run 3 negative | The informed flow is faster than a retail setup, even in Tokyo with the early warning. Stop this strategy for good; the final report gets the result. |

## Timeline

| Day | Work |
|---|---|
| 1 | Phase 0, VPS set-up, measurements 1.4 (busy + quiet), cancel-speed test 1.5 |
| 2 | Go/no-go; I build v3.3 and the cancel-speed tool; Phase 2 paper runs |
| 3–4 | Run 3 (up to 24 h), decision |

## What I build and what you do

| I build | You do |
|---|---|
| ✅ Cancel-speed tool (1.5) | Phase 0 checks (MEXC terms for Japan) |
| ✅ v3.3 with the Binance early warning (and its tests) | Rent and set up the VPS, a VPS-only API key with IP whitelist |
| Analysis of every output you send back | Run the commands, paste or copy back the results |
| Setup notes for systemd/Task Scheduler on request | Start and stop runs from the dashboard |
