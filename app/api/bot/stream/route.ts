import { botUrl } from '@/lib/bot-upstream'

export const dynamic = 'force-dynamic'

/** Same-origin pass-through of the bot's Server-Sent Events stream. */
export async function GET(req: Request): Promise<Response> {
  let upstream: Response
  try {
    upstream = await fetch(botUrl('/bot/stream'), { signal: req.signal, cache: 'no-store' })
  } catch {
    return Response.json({ ok: false, error: 'bot not running' }, { status: 503 })
  }
  if (!upstream.ok || !upstream.body) return Response.json({ ok: false, error: `bot stream HTTP ${upstream.status}` }, { status: 502 })
  return new Response(upstream.body, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
