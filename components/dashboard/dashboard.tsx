'use client'

import { useBotStream } from '@/lib/bot-client'
import { LogPanel } from './log-panel'
import { PairsPanel } from './pairs-panel'
import { PriceChart } from './price-chart'
import { RiskPanel } from './risk-panel'
import { RoundTripsTable } from './round-trips-table'
import { StatsBar } from './stats-bar'
import { TopBar } from './top-bar'

export default function Dashboard() {
  useBotStream()
  return (
    <main className="flex min-h-screen flex-col gap-2 bg-[#0d1117] p-2 text-[#e6edf3] xl:h-screen xl:overflow-hidden">
      <TopBar />
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-[320px_1fr_300px]">
        <PairsPanel />
        <PriceChart className="order-first md:col-span-2 xl:order-none xl:col-span-1" />
        <div className="flex min-h-0 flex-col gap-2">
          <StatsBar />
          <RiskPanel className="flex-1" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2 xl:h-[240px] xl:shrink-0 xl:grid-cols-[1fr_420px]">
        <RoundTripsTable className="max-h-[320px] xl:max-h-none" />
        <LogPanel className="max-h-[320px] xl:max-h-none" />
      </div>
    </main>
  )
}
