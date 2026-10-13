/** Where the bot's dashboard server listens (server-side only; the bot binds to 127.0.0.1). */
export function botUrl(path: string): string {
  const port = process.env.DASHBOARD_PORT || '8787'
  return `http://127.0.0.1:${port}${path}`
}
