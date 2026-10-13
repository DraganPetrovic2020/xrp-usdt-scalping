'use client'

import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { clock, num } from './ui'

const HEADERS = ['Time', 'Type', 'Pair', 'Side', 'Price', 'Qty (XRP)', 'Value']

/** Every actual trade of the run: our quote fills on the thin pairs and the hedges on the liquid pair. */
export function FillsTable() {
  const fills = useBot((s) => s.fills)
  const rows = [...fills].reverse().slice(0, 200)
  if (!rows.length) return <p className="py-6 text-center text-xs text-[#7d8590]">No fills yet. Our quotes are resting until someone trades with them.</p>
  return (
    <table className="w-full text-left text-xs">
      <thead className="sticky top-0 bg-[#161b22]">
        <tr className="border-b border-[#21262d] text-[10px] uppercase tracking-wide text-[#7d8590]">
          {HEADERS.map((h) => (
            <th key={h} scope="col" className="px-2 py-1.5 font-medium">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="font-mono">
        {rows.map((f, i) => {
          const price = num(f.price) ?? 0
          const qty = num(f.qty) ?? 0
          const quoteAsset = f.symbol.replace(/^XRP/, '')
          return (
            <tr key={`${f.ts}-${i}`} className="border-b border-[#21262d] last:border-b-0 hover:bg-[#21262d]/40">
              <td className="px-2 py-1.5 text-[#7d8590]">{clock(f.ts)}</td>
              <td className="px-2 py-1.5">
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    f.kind === 'quote' ? 'bg-[#58a6ff]/15 text-[#58a6ff]' : 'bg-[#7d8590]/15 text-[#7d8590]',
                  )}
                  title={f.kind === 'quote' ? 'Someone traded with one of our resting quotes (maker)' : 'Our market order on the liquid pair that flattens the quote fill (taker)'}
                >
                  {f.kind === 'quote' ? 'QUOTE FILL' : 'HEDGE'}
                </span>
              </td>
              <td className="px-2 py-1.5 text-[#e6edf3]">{f.symbol}</td>
              <td className={cn('px-2 py-1.5 font-bold', f.side === 'BUY' ? 'text-[#26a69a]' : 'text-[#ef5350]')}>{f.side}</td>
              <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{price.toFixed(4)}</td>
              <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{f.qty}</td>
              <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">
                {(price * qty).toFixed(2)} <span className="text-[#7d8590]">{quoteAsset}</span>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
