import { cn } from '@/lib/utils'

export const COLORS = {
  bg: '#0d1117',
  panel: '#161b22',
  border: '#21262d',
  text: '#e6edf3',
  muted: '#7d8590',
  green: '#26a69a',
  red: '#ef5350',
  blue: '#58a6ff',
  yellow: '#d29922',
}

export function Panel({
  title,
  children,
  className,
  action,
}: {
  title: string
  children: React.ReactNode
  className?: string
  action?: React.ReactNode
}) {
  return (
    <section
      aria-label={title}
      className={cn('flex min-h-0 min-w-0 flex-col rounded-lg border border-[#21262d] bg-[#161b22] p-3', className)}
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-[#7d8590]">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  )
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[#21262d] py-1.5 text-xs last:border-b-0">
      <dt className="text-[#7d8590]">{label}</dt>
      <dd className="font-mono tabular-nums text-[#e6edf3]">{children}</dd>
    </div>
  )
}

/* Wire values are decimal strings; they become numbers only here, for display. */

export const num = (s: string | null | undefined): number | null => (s === null || s === undefined ? null : Number(s))

export function fmt(s: string | null | undefined, decimals?: number): string {
  const n = num(s)
  if (n === null || !Number.isFinite(n)) return '—'
  return decimals === undefined ? (s as string) : n.toFixed(decimals)
}

export function signed(s: string | null | undefined, decimals: number, suffix = ''): string {
  const n = num(s)
  if (n === null || !Number.isFinite(n)) return '—'
  return `${n > 0 ? '+' : ''}${n.toFixed(decimals)}${suffix}`
}

export const tone = (s: string | null | undefined) => {
  const n = num(s)
  return n === null || n === 0 ? COLORS.text : n > 0 ? COLORS.green : COLORS.red
}

export function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-GB', { hour12: false })
}

export function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':')
}
