import { CommandResultSchema, CommandSchema, type CommandResult } from '@xrp/shared'
import { botUrl } from '@/lib/bot-upstream'

export const dynamic = 'force-dynamic'

const fail = (error: string, status: number) => Response.json({ ok: false, error } satisfies CommandResult, { status })

/**
 * Forwards a dashboard command to the bot, adding BOT_CONTROL_TOKEN on the server so the token never reaches the
 * browser. Only same-origin requests are accepted (a page on another site cannot press STOP for you).
 */
export async function POST(req: Request): Promise<Response> {
  const origin = req.headers.get('origin')
  const host = req.headers.get('host')
  if (!origin || !host || new URL(origin).host !== host) return fail('cross-origin request refused', 403)
  const token = process.env.BOT_CONTROL_TOKEN
  if (!token) return fail('STOP disabled: set BOT_CONTROL_TOKEN in .env.local (the same value as in bot/.env)', 403)
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return fail('invalid JSON', 400)
  }
  const cmd = CommandSchema.safeParse(body)
  if (!cmd.success) return fail('invalid command', 400)
  let res: Response
  try {
    res = await fetch(botUrl('/bot/command'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(cmd.data),
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    })
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === 'TimeoutError'
    return fail(timedOut ? 'no reply from the bot service within 8 s' : 'bot service not running', timedOut ? 504 : 503)
  }
  const result = CommandResultSchema.safeParse(await res.json().catch(() => null))
  if (!result.success) return fail(`unexpected reply from the bot (HTTP ${res.status})`, 502)
  return Response.json(result.data, { status: res.status })
}
