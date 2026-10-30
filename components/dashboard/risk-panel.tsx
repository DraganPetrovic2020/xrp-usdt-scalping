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
        {probe.outage && (
          <Row label="Network">
            <span style={{ color: probe.outage.paused ? COLORS.red : COLORS.text }} title="MEXC unreachable: quoting pauses and resumes by itself, open positions are settled first (stop after 30 min)">
              {probe.outage.paused ? `OUTAGE — paused ${Math.round(probe.outage.forMs / 1000)} s` : 'ok'}
              <span className="text-[#7d8590]"> · outages {probe.outage.count}</span>
            </span>
          </Row>
        )}
        {probe.quiet?.on && (
          <Row label="Quiet window">
            <span style={{ color: probe.quiet.active ? COLORS.yellow : COLORS.text }} title="No quotes from HH:59:30 to HH:09:00 every hour; hedging continues">
              {probe.quiet.active ? 'QUIET — no quotes until :09' : 'quoting'}
              <span className="text-[#7d8590]"> · windows {probe.quiet.count}</span>
            </span>
          </Row>
        )}
        {probe.guard && probe.guard.momentumOn === false && probe.guard.leaderOn === false ? (
          <Row label="Guards">
            <span className="text-[#7d8590]">momentum off · early warning off</span>
          </Row>
        ) : probe.guard && (
          <Row label={probe.guard.momentumOn === false ? 'Early warning' : 'Momentum guard'}>
            <span style={{ color: probe.guard.bidsOffMs || probe.guard.asksOffMs ? COLORS.yellow : COLORS.text }} title="Pulls our quotes on the side about to be run over when XRPUSDT moves fast">
              {probe.guard.bidsOffMs > 0
                ? `bids off ${Math.ceil(probe.guard.bidsOffMs / 1000)} s`
                : probe.guard.asksOffMs > 0
                  ? `asks off ${Math.ceil(probe.guard.asksOffMs / 1000)} s`
                  : 'ready'}
              <span className="text-[#7d8590]">
                {' '}
                · {probe.guard.momentumOn === false ? 'guard off' : `${probe.guard.triggers}×`}
                {probe.guard.leaderOn === false ? ' · early warning off' : probe.guard.leaderTriggers !== undefined ? ` · early ${probe.guard.leaderTriggers}×` : ''}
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
    </Panel>
  )
}
