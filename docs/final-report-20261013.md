# MEXC spot scalping bot: final report (2026-10-13)

**Conclusion.** Every short-term strategy tested on MEXC spot from this setup lost money. Each one was tested against kill rules written down before it ran:

- scalping XRP/USDT on order-book imbalance;
- quoting thin pairs without a hedge (v1, v2);
- quoting thin XRP pairs and hedging each fill on XRPUSDT (v3).

They all failed for the same reason: **adverse selection**. Our resting orders were filled mostly by traders who knew where the price was about to go. Whatever we gained by being filled was smaller than the move that followed.

The final v3 run met its pre-registered sample size (30 hedged round trips) and lost **−2.45 bps per round trip**. Its 95 % range is about −4.1 to −0.8 bps, so the loss is statistically clear and not bad luck. The software worked correctly throughout, so the result reflects the strategy, not bugs.

Total live trading result across all probes: **about −$0.08**, measured against fair value; inventory price changes are not included. The real cost was time.

Units: 1 bps (basis point) = 0.01 %. On a $2 order, 1 bps = $0.0002.

---

## 1. What was tested, in order

| # | Date | Strategy | How tested | Result | Verdict |
|---|---|---|---|---|---|
| 1 | 10-08 | XRP/USDT scalping on order-book imbalance (OBI), taker and maker | 30-min recording plus simulation (`docs/analysis-20261008.md`) | Signal +0.25 bps, but maker fills −0.59 bps at 1 s; best variant −1.4 bps per round trip | KILL |
| 2 | 10-08 | Triangle screen: are thin cross-pairs mispriced? | Public data screen (`docs/screen-triangles-20261008.json`) | Thin-pair volume is mostly bots, trading within about ±10 bps of fair value | No free arbitrage |
| 3 | 10-09 | **Probe v1**: post-only quotes on thin pairs (SOLUSD1, BNBUSD1, LITUSDC), no hedge | Live, $1–3 orders | 29 fills in 3.2 h, mean net **−8.6 bps**; most fills came from stale quotes | KILL |
| 4 | 10-11/12 | **Probe v2**: same, plus fast cancels and balance reservation, 8 pairs | Live, 4 h | Only **2 fills**: SOL +19.8 bps, LIT −35.3 bps (price jump, cancel lost the race) | KILL |
| 5 | 10-12 | Fee check: which hedge legs are free for this account | Signed `tradeFee` on 25 symbols (`docs/fee-check-result.json`) | 0 % taker on XRPUSDT, USD1USDT and USDCUSDT, so a hedge costs about 0.78 bps | Made v3 possible |
| 6 | 10-12 | **Probe v3**: two-sided quotes on XRPUSD1 and XRPUSDC, every fill hedged with a market order on XRPUSDT | Live, four runs, 43 round trips in total | See section 2 | **KILL** |

## 2. Probe v3 in detail

**Design.**
- Fair value = mid(XRPUSDT) / mid(USD1USDT or USDCUSDT).
- Post-only quotes at fair value ± 5 bps.
- A quote is cancelled when its edge falls below 2.5 bps.
- Fills arrive on the private WebSocket stream, with polling as a backup.
- Each fill is hedged with a market order on XRPUSDT within about 0.2 s.
- Stablecoins are rebalanced automatically.

**Pre-registered rule:** at least 30 round trips, with mean > 0 and total > 0.

| Run (UTC) | Round trips | Mean (bps) | Race lost | Notes |
|---|---|---|---|---|
| 10-12 17:57, 30 min | 5 | +1.06 | 2 | First live hedges |
| 10-12 18:33, stopped | 2 | −2.53 | 2 | USD1 ran out (led to the auto-rebalancer) |
| 10-12 19:04, stopped | 6 | −1.52 | 5 | Not enough XRP, network trouble |
| **10-12 20:57, complete** | **30** | **−2.45** | **22** | **Official verdict run** |
| All runs together | 43 | about −1.9 | 31 | |

**The official run (30 round trips, 1 h 48 min):**

| Measure | Value |
|---|---|
| Mean / median per round trip | −2.45 / −1.62 bps; 10 of 30 profitable |
| Total | −$0.0147 |
| Average edge at fill (margin left when filled) | +3.01 bps |
| Average hedge slippage (price moved before the hedge filled) | **−3.20 bps** |
| Race-lost fills (quote filled while its cancel was on the way) | 22 of 30, mean **−3.46 bps** |
| Clean fills | 8 of 30, mean **+0.31 bps** |
| During the 21:41–21:47 XRP sell-off (−1.3 % in 9 min) | 15 trips, −2.10 bps |
| Outside the sell-off | 15 trips, −2.81 bps |

**Why it lost.**

1. **Most fills came from faster traders.** When XRP moved on XRPUSDT, faster bots took our thin-pair quotes before our cancel arrived. That was 73 % of fills. Our round trip to MEXC is about 80 ms, plus about 100–250 ms per cancel.
2. **Even clean fills predicted the next move.** After a fill, XRP kept moving the same way during the ~190 ms hedge delay. Average hedge slippage (3.2 bps) was larger than the average edge at fill (3.0 bps), so clean fills only broke even (+0.31 bps).
3. **It doesn't depend on time of day.** Losses were the same inside and outside the sell-off. Faster cancels would at best turn race-lost fills into missed fills, and what remains averages about zero.

**What worked (the software, not the strategy):**
- **Hedging:** 30 of 30 hedges filled; median delay 188 ms, slowest 711 ms.
- **Fills:** 0 missed by the stream, 0 duplicates.
- **Exposure:** peaked at $3.98, flat again within a second; no breach.
- **Rebalancing:** 9 conversions, $27 moved, cost $0.0001, 0 failures.
- **Shutdown:** stopped at the target, every quote cancelled, exposure 0.

## 3. Problems found and fixed during the work

| Problem | Effect | Fix |
|---|---|---|
| Clock offset could be fractional (e.g. `…837.5`) | MEXC rejected `myTrades`; a run stopped after 180 s of errors | Offset rounded to whole ms; `startTime` floored |
| Stream and REST reported the same fill in different formats | Duplicates caught only by an order-size check, which can't catch repeated partial fills | Duplicates detected by exchange trade id; event logged if the backup check fires |
| Each hedge moves value between stablecoins | USD1 ran out and its bid stopped | Automatic stablecoin rebalancer (USD1USDT / USDCUSDT only, capped, with a peg check) |
| Ctrl+C under `corepack pnpm` on Windows killed the bot before cleanup | Quotes stayed open and two filled with no hedge (no loss, but unhedged) | `bot/data/STOP` file; SIGHUP handler; plain-node run command |
| Hedge-failure limit counted per run | One recovered "Oversold" used up a third of the limit | Counts only failures in a row |
| Not enough XRP for two sell quotes | One quote silently off for most of a run | Startup funding check names how much XRP to buy |
| Clock re-sync during network spikes (704 ms round trip) | Offset shifted by 339 ms | Best of 3 samples; slow samples rejected |

## 4. What is ruled out, and what isn't

**Ruled out, for this account, latency (about 80 ms) and capital:**
- **OBI scalping** (taker or maker) on XRP/USDT.
- **Unhedged maker quoting** on thin pairs: too few fills, large jump losses.
- **Hedged cross-pair quoting** on XRPUSD1 and XRPUSDC: a statistically clear loss.
- **Other coins for the same idea.** XRP is the only non-stablecoin with a zero-fee USDT pair on MEXC, and its hedge leg is far deeper than the alternatives (BTCUSDC about 0.85 bps hedge cost, ETHUSDC about 1.8 bps). The loss mechanism is speed and informed flow, which other coins don't change.
- **Funding-rate carry on the major coins.** Over the last 11 months on MEXC: BTC +3.1 %/yr, ETH +2.2 %, DOGE +2.9 %, XRP −0.3 %, SOL −0.5 %. Funding was negative 24–47 % of the time.

**Not ruled out (not tested):**
- Strategies that don't depend on speed and hold for days or longer, such as trend following. The owner considered and declined this because of its uneven returns.
- Funding carry chosen opportunistically (only when funding stays high), on coins with both spot and perpetual markets. See section 6.

## 5. What remains useful

The repository contains a tested MEXC toolkit, independent of any strategy:
- **Market data:** WebSocket client (reconnects, 24 h rotation), protobuf decoding, local order book checked against exchange snapshots.
- **Account access:** signed REST client with clock sync, and private fill stream via listenKey.
- **Probe engine** (`bot/tools/maker-probe-v3.ts`):
  - hedged quoting, with a duplicate-safe fill ledger;
  - exposure and loss kill switches, and a fee-regime guard;
  - stablecoin rebalancer, funding check and stop file.
- **Analysis tools:** passive-fill simulation, triangle screen, fee check.

## 6. Recommended next step

The owner's goal is **steady, low-percentage profit**. No trading strategy offers that without risk, and strategies that look steady (grid bots, martingale) hide rare large losses. Within a MEXC bot, the only candidate that is market-neutral, doesn't depend on speed and pays in small regular amounts is **opportunistic funding-rate carry**:
- hold a coin on spot;
- short the same amount on the perpetual;
- collect funding payments, but only while funding has stayed high, and exit when it fades.

It should be checked on historical funding data first, at no cost, against kill rules set in advance. If it doesn't clearly beat a regulated savings rate after costs, the honest conclusion is that a MEXC trading bot isn't the right tool for steady income.

## 7. Funding-carry backtest result and forward test (added 2026-10-13)

**Backtest** (`bot/tools/funding-carry-backtest.ts`, rules committed before the data was downloaded):
- Setup: 95 coins, 2025-04-24 → 2026-10-13 (536 days).
- Pre-registered verdict: **CONTINUE, but only just.**

| Rule | Needed | Result |
|---|---|---|
| Yearly return on all capital | ≥ 8 % | 8.1 % |
| Last 90 days | ≥ 8 % | 13.2 % |
| Worst month | ≥ −2 % | −0.33 % (max drawdown −1.43 %) |
| Without the best coin | ≥ 5 % | 6.2 % |

**Why it isn't treated as proven:**
- **Fragile.** Of 24 neighbouring parameter sets, used only to check robustness, only 5 pass. Their yearly return ranges from −3.3 % to +12.2 %.
- **Most of the gross income goes on costs** (per unit of position size, summed over trades):
  - funding collected: +157.7 %
  - fees and spreads: −48.2 %
  - spot–perpetual price gap: −20.0 %
- **Profit is concentrated in meme coins** (USELESS, FARTCOIN, XMR, US, RED), with 26 liquidations in 97 trades.
- **The data is biased:** the coin list contains only coins that survive today, and spot prices come from the futures index.
- **The cost input moves with the run date.** The cost assumption uses the spreads at run time; a rerun the next day gave 8.3 %.

**Forward test** (`bot/tools/funding-carry-forward.ts`):
- The same rules replayed on data that did not exist when they were fixed.
- The universe (94 coins) and costs are frozen at the start: **2026-10-13 00:00 UTC**.
- **Verdict on 2027-01-11 (90 days), rules fixed in advance:**
  - yearly return ≥ 8 %;
  - worst month ≥ −2 %;
  - worst single trade ≥ −1 % of total capital;
  - logged live spreads no wider than assumed.

  Anything else is KILL. Earlier reports are interim and decide nothing.
