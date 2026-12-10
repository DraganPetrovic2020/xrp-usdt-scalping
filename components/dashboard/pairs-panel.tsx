'use client'

import type { ProbePair, ProbeQuote } from '@xrp/shared'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { COLORS, fmt, num, Panel } from './ui'

function QuoteCell({ q }: { q: ProbeQuote | undefined }) {
  if (!q) return <span className="text-[#7d8590]">no quote</span>
  const edge = num(q.edgeBps)
  // At ≥ 5 bps the quote sits where it was placed; it is cancelled below 2.5 bps.
  const edgeColor = edge === null ? COLORS.muted : edge >= 5 ? COLORS.green : edge >= 2.5 ? COLORS.yellow : COLORS.red
  return (
    <span className="flex flex-col items-end">
      <span className="tabular-nums text-[#e6edf3]">
        {q.price} <span className="text-[#7d8590]">× {q.qty}</span>
      </span>
      <span className="text-[10px] tabular-nums" style={{ color: edgeColor }}>
        {edge === null ? '—' : `${edge.toFixed(2)} bps`}
        {q.state !== 'open' && <span className="ml-1 text-[#7d8590]">({q.state})</span>}
      </span>
    </span>
  )
}

function PairCard({ p }: { p: ProbePair }) {
  const buy = p.quotes.find((q) => q.side === 'BUY')
  const sell = p.quotes.find((q) => q.side === 'SELL')
  const bid = num(p.bid)
  const ask = num(p.ask)
  const spreadBps = bid !== null && ask !== null ? ((ask - bid) / ((ask + bid) / 2)) * 1e4 : null
  return (
    <div className="rounded-md border border-[#21262d] p-2.5">
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="flex items-center gap-2 font-mono text-sm font-bold text-[#e6edf3]">
          {p.symbol}
          {p.pausedReason && (
            <span className="rounded-full bg-[#d29922]/20 px-2 py-0.5 text-[10px] font-semibold text-[#d29922]" title={`Not quoted: ${p.pausedReason}. Someone else quotes tighter than our margin, so our orders would only fill when the price runs through them.`}>
              PAUSED
            </span>
          )}
        </h3>
        <span className="font-mono text-[11px] text-[#7d8590]">
          fair <span className="tabular-nums text-[#58a6ff]">{fmt(p.fair, 5)}</span>
        </span>
      </div>
      <table className="w-full font-mono text-xs">
        <thead>
          <tr className="text-[10px] uppercase tracking-wide text-[#7d8590]">
            <th scope="col" className="pb-1 text-left font-medium">
              Side
            </th>
            <th scope="col" className="pb-1 text-right font-medium">
              Market
            </th>
            <th scope="col" className="pb-1 text-right font-medium">
              Our quote
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-[#21262d]">
            <th scope="row" className="py-1.5 text-left font-bold text-[#ef5350]">
              ASK
            </th>
            <td className="py-1.5 text-right tabular-nums text-[#ef5350]">{fmt(p.ask)}</td>
            <td className="py-1.5 text-right">
              <QuoteCell q={sell} />
            </td>
          </tr>
          <tr className="border-t border-[#21262d]">
            <th scope="row" className="py-1.5 text-left font-bold text-[#26a69a]">
              BID
            </th>
            <td className="py-1.5 text-right tabular-nums text-[#26a69a]">{fmt(p.bid)}</td>
            <td className="py-1.5 text-right">
              <QuoteCell q={buy} />
            </td>
          </tr>
        </tbody>
      </table>
      <p className="mt-1.5 font-mono text-[10px] text-[#7d8590]">
        market spread {spreadBps === null ? '—' : `${spreadBps.toFixed(1)} bps`} · quote asset {p.quoteAsset}
      </p>
      {p.pausedReason && <p className="mt-0.5 font-mono text-[10px] text-[#d29922]">not quoting: {p.pausedReason}</p>}
    </div>
  )
}

export function PairsPanel({ className }: { className?: string }) {
  const probe = useBot((s) => s.probe)
  const hedgeBid = num(probe?.hedge.bid)
  const hedgeAsk = num(probe?.hedge.ask)
  const hedgeSpread = hedgeBid !== null && hedgeAsk !== null ? ((hedgeAsk - hedgeBid) / ((hedgeAsk + hedgeBid) / 2)) * 1e4 : null
  return (
    <Panel title="Quoted pairs" className={cn('gap-0', className)}>
      {!probe ? (
        <p className="py-6 text-center text-xs text-[#7d8590]">Waiting for the bot…</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
          {probe.pairs.map((p) => (
            <PairCard key={p.symbol} p={p} />
          ))}
          <div className="rounded-md border border-dashed border-[#21262d] p-2.5 font-mono text-xs">
            <div className="flex items-baseline justify-between">
              <h3 className="font-bold text-[#e6edf3]">{probe.hedge.symbol}</h3>
              <span className="text-[10px] uppercase tracking-wide text-[#7d8590]">hedge pair</span>
            </div>
            <p className="mt-1 tabular-nums">
              <span className="text-[#26a69a]">{fmt(probe.hedge.bid, 4)}</span>
              <span className="text-[#7d8590]"> / </span>
              <span className="text-[#ef5350]">{fmt(probe.hedge.ask, 4)}</span>
              <span className="ml-2 text-[10px] text-[#7d8590]">{hedgeSpread === null ? '' : `${hedgeSpread.toFixed(2)} bps`}</span>
            </p>
          </div>
        </div>
      )}
    </Panel>
  )
}
