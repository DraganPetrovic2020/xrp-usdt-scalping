import { describe, expect, it } from 'vitest'
import { crossCorrelation, eventStudy, midAt, summarize, type Series } from '../tools/lead-lag.js'

const T0 = 1_760_000_000_000

/** A random-walk-ish series every 10 ms, and a copy of it delayed by `delayMs`. */
function pair(delayMs: number, seconds = 600) {
  const leader: Series = []
  let m = 1.37
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  for (let t = 0; t <= seconds * 1000; t += 10) {
    if (t % 3000 === 0 && t > 0) m *= 1 + (rnd() < 0.5 ? -1 : 1) * 0.0004 // a 4 bps step every 3 s
    else m *= 1 + (rnd() - 0.5) * 0.00002
    leader.push({ t: T0 + t, mid: m })
  }
  const follower: Series = leader.map((x) => ({ t: x.t + delayMs, mid: x.mid }))
  return { leader, follower }
}

describe('lead-lag screen', () => {
  it('midAt returns the last value at or before t', () => {
    const s: Series = [
      { t: 10, mid: 1 },
      { t: 20, mid: 2 },
    ]
    expect(midAt(s, 5)).toBeNull()
    expect(midAt(s, 10)).toBe(1)
    expect(midAt(s, 19)).toBe(1)
    expect(midAt(s, 25)).toBe(2)
  })

  it('a feed that MEXC copies 120 ms later is found as a leader with ~120 ms head start', () => {
    const { leader, follower } = pair(120)
    const events = eventStudy(leader, follower)
    expect(events.length).toBeGreaterThan(100)
    const followed = events.filter((e) => e.followed)
    expect(followed.length / events.length).toBeGreaterThan(0.9)
    const leads = followed.map((e) => e.leadMs!).sort((a, b) => a - b)
    expect(leads[leads.length >> 1]).toBeGreaterThanOrEqual(110)
    expect(leads[leads.length >> 1]).toBeLessThanOrEqual(130)
    const s = summarize('x', leader, follower, 600 / 3600)
    expect(s.corrPeak?.lagMs).toBe(100) // nearest 50 ms bin with the strongest link
    expect(s.verdict).toBe('LEADER')
  })

  it('a feed that moves AFTER MEXC is not a leader (MEXC moved first)', () => {
    const { leader, follower } = pair(120)
    const s = summarize('late', follower, leader, 600 / 3600) // roles swapped: the "leader" lags by 120 ms
    expect(s.alreadyMovedShare!).toBeGreaterThan(0.8)
    expect(s.verdict).toBe('NOT A USABLE LEADER')
  })

  it('cross-correlation peaks at the true delay', () => {
    const { leader, follower } = pair(200, 300)
    const cc = crossCorrelation(leader, follower, T0 + 1_000, T0 + 299_000)
    const best = cc.filter((x) => x.corr !== null).sort((a, b) => b.corr! - a.corr!)[0]!
    expect(best.lagMs).toBe(200)
  })
})
