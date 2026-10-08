/**
 * Backoff for the given attempt (0-based): base·2^attempt scaled by 1 ± jitter, THEN capped,
 * so maxMs is a hard ceiling (at the cap, jitter only ever shortens the delay).
 */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number, jitter: number, random: () => number): number {
  const raw = baseMs * 2 ** attempt
  const jittered = raw * (1 + (random() * 2 * jitter - jitter))
  return Math.round(Math.min(jittered, maxMs))
}
