'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'

export interface Column<T> {
  key: string
  header: string
  /** Sort value; columns without one are not sortable. */
  sort?: (row: T) => number | string | null
  cell: (row: T) => React.ReactNode
  className?: string
  /** Tooltip on the header. */
  title?: string
}

type Dir = 'asc' | 'desc'

/**
 * A scrolling table whose header stays visible and whose columns sort on click (again to reverse). Sorting is stable:
 * equal values keep their original (chronological) order.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  initialSort,
  empty,
  maxRows = 500,
}: {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T, i: number) => string
  initialSort: { key: string; dir: Dir }
  empty: React.ReactNode
  maxRows?: number
}) {
  const [sort, setSort] = useState(initialSort)
  const col = columns.find((c) => c.key === sort.key)
  const sorted = col?.sort
    ? rows
        .map((r, i) => ({ r, i, v: col.sort!(r) }))
        .sort((a, b) => {
          if (a.v === b.v) return a.i - b.i
          if (a.v === null) return 1 // empty values last, whatever the direction
          if (b.v === null) return -1
          const c = a.v < b.v ? -1 : 1
          return sort.dir === 'asc' ? c : -c
        })
        .map((x) => x.r)
    : rows
  const shown = sorted.slice(0, maxRows)

  const onHeader = (c: Column<T>) => {
    if (!c.sort) return
    setSort((s) => (s.key === c.key ? { key: c.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'desc' }))
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-[#7d8590]">{empty}</p>
      ) : (
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sort.key === c.key
                return (
                  <th
                    key={c.key}
                    scope="col"
                    title={c.title}
                    aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    // Sticky on the cells (not the <thead>) with their own background, so the header stays painted.
                    className="sticky top-0 z-10 border-b border-[#21262d] bg-[#161b22] px-2 py-1.5 text-[10px] font-medium uppercase tracking-wide text-[#7d8590]"
                  >
                    {c.sort ? (
                      <button type="button" onClick={() => onHeader(c)} className={cn('flex items-center gap-1 uppercase hover:text-[#e6edf3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff]', active && 'text-[#e6edf3]')}>
                        {c.header}
                        <span aria-hidden="true" className={cn('text-[9px]', !active && 'opacity-30')}>
                          {active && sort.dir === 'asc' ? '▲' : '▼'}
                        </span>
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="font-mono">
            {shown.map((r, i) => (
              <tr key={rowKey(r, i)} className="hover:bg-[#21262d]/40">
                {columns.map((c) => (
                  <td key={c.key} className={cn('border-b border-[#21262d] px-2 py-1.5', c.className)}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sorted.length > maxRows && <p className="py-1 text-center font-mono text-[10px] text-[#7d8590]">showing {maxRows} of {sorted.length}</p>}
    </div>
  )
}
