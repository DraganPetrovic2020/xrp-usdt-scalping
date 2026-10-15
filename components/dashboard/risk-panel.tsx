'use client'

import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { COLORS, fmt, num, Panel, Row, signed } from './ui'

export function RiskPanel({ className }: { className?: string }) {
  const probe = useBot((s) => s.probe)
  if (!probe) {
    return (
      <Panel title="Exposure & hedge" className={className}>
        <p className="py-6 text-center text-xs text-[#7d8590]">Waiting for the bot…</p>
      </Panel>
    )
  }
  const t = probe.totals
  const expUsd = num(probe.exposure.usd) ?? 0
  const balances = Object.entries(probe.balances).sort(([a], [b]) => a.localeCompare(b))
  return (
    <Panel title="Exposure & hedge" className={cn('overflow-auto', className)}>
      <dl className="flex flex-col">
        <Row label="Exposure">
          <span style={{ color: expUsd >= 1.05 ? COLORS.yellow : COLORS.text }}>
            {signed(probe.exposure.xrp, 4)} XRP <span className="text-[#7d8590]">(${fmt(probe.exposure.usd, 2)})</span>
          </span>
        </Row>
        <Row label="Max exposure">${fmt(probe.exposure.maxUsd, 2)}</Row>
        {probe.exposure.blocked && (
          <Row label="Quoting">
            <span className="font-bold text-[#ef5350]">PAUSED (exposure)</span>
          </Row>
        )}
        {probe.regime && (
          <Row label="Quoting mode">
            <span
              style={{ color: probe.regime === 'calm' ? COLORS.green : COLORS.text }}
              title={probe.regime === 'calm' ? 'XRP is still: quotes sit close to fair value to win more fills' : 'XRP is moving (or not calm long enough): quotes keep the wide cushion'}
            >
              {probe.regime === 'calm' ? 'CALM · tight quotes' : 'NORMAL · wide quotes'}
            </span>
          </Row>
        )}
        {probe.guard && (
          <Row label="Momentum guard">
            <span style={{ color: probe.guard.bidsOffMs || probe.guard.asksOffMs ? COLORS.yellow : COLORS.text }} title="Pulls our quotes on the side about to be run over when XRPUSDT moves fast">
              {probe.guard.bidsOffMs > 0
                ? `bids off ${Math.ceil(probe.guard.bidsOffMs / 1000)} s`
                : probe.guard.asksOffMs > 0
                  ? `asks off ${Math.ceil(probe.guard.asksOffMs / 1000)} s`
                  : 'ready'}
              <span className="text-[#7d8590]">
                {' '}
                · {probe.guard.triggers}×{probe.guard.leaderTriggers !== undefined ? ` · early ${probe.guard.leaderTriggers}×` : ''}
              </span>
            </span>
          </Row>
        )}
        <Row label="Hedge delay p50">{t.hedgeDelayP50Ms === null ? '—' : `${t.hedgeDelayP50Ms} ms`}</Row>
        <Row label="Hedge slippage">{t.meanHedgeSlippageBps === null ? '—' : `${fmt(t.meanHedgeSlippageBps, 2)} bps`}</Row>
        <Row label="Hedge failures">
          <span style={{ color: t.hedgeFailures ? COLORS.red : COLORS.text }}>{t.hedgeFailures}</span>
        </Row>
        <Row label="Rebalances">{t.rebalances}</Row>
        <Row label="Quotes placed / cancelled">
          {t.placements} / {t.cancels ?? '—'}
        </Row>
      </dl>
      <h3 className="mb-1 mt-3 text-[10px] uppercase tracking-wide text-[#7d8590]">Free balances</h3>
      {balances.length === 0 ? (
        <p className="text-xs text-[#7d8590]">{probe.mode === 'paper' ? 'Paper run: no account balances.' : 'Not read yet.'}</p>
      ) : (
        <dl className="grid grid-cols-2 gap-x-4 font-mono text-xs">
          {balances.map(([asset, v]) => (
            <div key={asset} className="flex justify-between border-b border-[#21262d] py-1">
              <dt className="text-[#7d8590]">{asset}</dt>
              <dd className="tabular-nums text-[#e6edf3]">{fmt(v, asset === 'XRP' ? 2 : 2)}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  )
}
