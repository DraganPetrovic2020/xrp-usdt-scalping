# VPS runbook: deploy to a Tokyo VPS and run the tests

This is the hands-on companion to [japan-vps-test-plan.md](japan-vps-test-plan.md). It assumes **Ubuntu 24.04** (recommended); Windows notes are at the end. `VPS_IP` is your VPS's public IP and `USER` your Linux user.

> **Before you start:** check MEXC's terms of service for Japan (restricted jurisdictions). Don't run live from Japan if they exclude it.
>
> **One account, one bot.** The PC and the VPS trade the same MEXC account. Never run a bot on both at the same time: stop the PC's bot service before using the VPS.

---

## Step 1: Package the code on your PC

In PowerShell, in `D:\11.trading\xrp-usdt-scalping`:
```powershell
git archive --format=zip -o $HOME\xrp-bot.zip HEAD
scp $HOME\xrp-bot.zip USER@VPS_IP:~
```
`git archive` packs only committed files. It leaves out `node_modules`, `bot\data`, `bot\.env` and `.env.local`, so **no keys leave your PC this way**.

## Step 2: Prepare the VPS (once)

```bash
ssh USER@VPS_IP
sudo apt update && sudo apt upgrade -y
sudo apt install -y unzip tmux chrony build-essential python3
# Node.js 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node -v                       # must print v24.x
sudo corepack enable
# Firewall: SSH only (the bot and dashboard listen on 127.0.0.1)
sudo ufw allow OpenSSH && sudo ufw --force enable
# Clock: must say "System clock synchronized: yes"
timedatectl status
```

## Step 3: Install the project

```bash
mkdir -p ~/xrp-usdt-scalping && cd ~/xrp-usdt-scalping
unzip -o ~/xrp-bot.zip
corepack pnpm install
corepack pnpm --filter @xrp/bot test        # must end with "Tests ... passed", no failures
```

## Step 4: Phase 1 measurements, no keys needed

Use `tmux`, so a measurement keeps running if your SSH connection drops:
- start a session: `tmux new -s m`
- detach: Ctrl+B, then D
- re-attach later: `tmux attach -t m`

```bash
cd ~/xrp-usdt-scalping/bot
node --import tsx src/tools/time-sync.ts                  # 1 min: round trip to MEXC from Tokyo
node --import tsx tools/lead-lag.ts --minutes 120         # run once at 13:00–17:00 UTC (busy)
node --import tsx tools/lead-lag.ts --minutes 120         # and once at night (quiet)
```
Each prints a table at the end. **Paste the tables into the chat.** The full reports are in `bot/data/screens/leadlag-*/report.json`.

## Step 5: API key for the VPS, then the cancel-speed test

1. **In MEXC (website):** create a **new API key** for the VPS:
   - trading allowed, **withdrawals off**;
   - **IP whitelist = VPS_IP only**.
2. **On the VPS:** create `bot/.env`. Type or paste the values **there only**, never into the chat:
   ```bash
   cd ~/xrp-usdt-scalping/bot
   nano .env
   ```
   ```
   MEXC_API_KEY=...
   MEXC_API_SECRET=...
   BOT_CONTROL_TOKEN=<a long random string, e.g. from: openssl rand -hex 32>
   ALLOW_LIVE=false
   ```
   ```bash
   chmod 600 .env
   ```
3. Make sure about **$2.2 of USD1** is free in the account (no other bot running). Then:
   ```bash
   node --import tsx tools/cancel-speed.ts
   ```
   It places 50 tiny post-only orders 5 % below the market, which can't fill, and cancels each one. **Paste the result** (place/cancel times and the GO/NO-GO line).

➡ **I give you the go / no-go** from steps 4–5 (rules in the plan). If NO-GO, stop here.

## Step 6: Run the bot service and the dashboard

```bash
cd ~/xrp-usdt-scalping
# the dashboard needs the same token as bot/.env
echo "BOT_CONTROL_TOKEN=$(grep '^BOT_CONTROL_TOKEN=' bot/.env | cut -d= -f2-)" > .env.local && chmod 600 .env.local
corepack pnpm build
# services (replace USER in both files with your user name first)
sed -i "s/USER/$USER/g" deploy/xrp-bot.service deploy/xrp-dashboard.service
sudo cp deploy/xrp-bot.service deploy/xrp-dashboard.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now xrp-bot xrp-dashboard
systemctl status xrp-bot xrp-dashboard --no-pager           # both "active (running)"
journalctl -u xrp-bot -n 5 --no-pager                       # "bot service on http://127.0.0.1:8787 … commands enabled"
```
**Open the dashboard from your PC** through an SSH tunnel, kept open while you use it:
```powershell
ssh -L 3000:127.0.0.1:3000 USER@VPS_IP
```
Then browse to **http://localhost:3000**.

## Step 7: Phase 2, paper runs (mechanics only)

In the dashboard: **PAPER**, Max h 1, START → CONFIRM. Check:

| Look at | Healthy |
|---|---|
| Top bar | CONNECTED; dots market / fills / binance green |
| Bot log | no repeated `iteration error`, no frequent reconnects |
| Quotes placed / cancelled | roughly 5–15 placements per minute, not hundreds |
| Momentum guard / early warnings | some per minute, not constantly |
| `top` on the VPS | CPU well below 50 %, memory steady |
| Holdings panel | "read 0–3 s ago"; no red or yellow error line (needs the API key in `bot/.env`) |

## Step 8: Phase 3, live verdict runs

1. Funding in the MEXC Spot account: **≥ 4.5 XRP**, plus about **$14.5** across USDT / USD1 / USDC. The rebalancer evens them out.
2. Allow live: edit `bot/.env` to `ALLOW_LIVE=true`, then `sudo systemctl restart xrp-bot`.
3. **Run 3:** dashboard → **LIVE**, Round trips **30**, Max h **24** → START → type LIVE → CONFIRM.
4. Start it on a weekday around **13:00 UTC**.

**Stopping:** STOP → CONFIRM STOP in the dashboard. Emergency fallback on the VPS: `touch ~/xrp-usdt-scalping/bot/data/STOP`.

**Results:** the dashboard shows the verdict. To send me the details, copy a run folder back to your PC:
```powershell
scp -r USER@VPS_IP:~/xrp-usdt-scalping/bot/data/probes-v3/<run-folder> D:\11.trading\xrp-usdt-scalping\bot\data\probes-v3\
```
Then give me the path, as before.

## Updating the code later

On the PC: repeat Step 1. On the VPS:
```bash
cd ~/xrp-usdt-scalping && unzip -o ~/xrp-bot.zip && corepack pnpm install && corepack pnpm build
sudo systemctl restart xrp-bot xrp-dashboard          # only while no run is active
```
`bot/.env`, `.env.local` and `bot/data` are not in the zip, so they're kept.

## If you use Windows Server instead

- Install **Node.js 24** (MSI from nodejs.org). Copy `xrp-bot.zip` over RDP and unzip it.
- Use the same commands in PowerShell, from `bot\`, with `node --import tsx …`.
- Create `bot\.env` with Notepad.
- Start the service with `node --import tsx tools/bot-service.ts` in a console you leave open (or a Task Scheduler task "at startup").
- In that console, turn **QuickEdit Mode** off (title bar → Properties → Options) and don't click inside it: a click pauses console output (title "Select …"). The service no longer freezes on that, but its console lines stop until you press Esc.
- The simplest dashboard is local: `corepack pnpm build`, then `corepack pnpm start -H 127.0.0.1 -p 3000`, opened in a browser **on the VPS** over RDP. No tunnel needed.
