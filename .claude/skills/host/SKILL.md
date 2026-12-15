---
name: host
description: Start the Firestore emulator and the dev server on fake data, and print the URLs to open the game on this PC and on a phone over Tailscale. Use only when the user types /host.
disable-model-invocation: true
---

Run the game on emulator data (never production) and print the URLs. The dev server uses port 5190, the Firestore emulator uses 8081, both bound to 127.0.0.1, plus `tailscale serve` TCP forwards that expose the same two ports to the tailnet only (never the Wi-Fi/LAN, never 0.0.0.0). In development the app talks to the emulator at the page's own hostname (see `src/leaderboard.ts`), so the phone's database traffic comes through the forward too.

It serves the checkout the session is working in (`git rev-parse --show-toplevel`), which is a worktree under `.claude/worktrees/<name>` when one is in use. Run every command below from that folder, never from another checkout.

0. Update from master first: `git fetch origin`, then if the current branch is not `master` and is behind `origin/master`, run `git merge --no-edit origin/master` (uncommitted changes are fine unless they conflict). If the merge conflicts or fails, run `git merge --abort`, say so, and continue with the branch as it is. If it is `master` itself, `git pull --ff-only`. Say in one line what was pulled, or that it was already up to date.
1. Get the Tailscale IP: the IPv4 address of the adapter named `Tailscale` (in 100.64.0.0/10), or `tailscale ip -4`. Do not offer or bind a Wi-Fi/LAN address. If there is no Tailscale adapter, skip the forwards.
1b. Check what already listens on 5190 and 8081 (`Get-NetTCPConnection -LocalPort 5190,8081 -State Listen`), and read each owner's command line (`Get-CimInstance Win32_Process`). Reuse a server only if its command line points into this checkout's folder; never start a duplicate. If it is running from a different checkout or worktree of this project, stop it by its process id (and the child holding the port) and start a fresh one here, and say so. If a port is held by something unrelated to this project, say so and use another port for the dev server (never stop unrelated programs).
2. If 8081 is free, start the emulator from this checkout's root as a background process:
   `$env:JAVA_TOOL_OPTIONS = "-Djdk.net.unixdomain.tmpdir=C:/nonexistent"; npx --yes firebase-tools@latest emulators:start --only firestore --project demo-bridge`
   (The installed `firebase` CLI is too old for the current emulators, hence npx.) Wait until the port listens.
3. If 5190 is free, start the dev server as a background process. This project is Create React App 4, which crashes on Node 24, so run it on Node 16 (the first run needs approval for the download):
   `$env:HOST = "127.0.0.1"; $env:PORT = "5190"; $env:BROWSER = "none"; npx -y -p node@16 -c "node node_modules/react-scripts/scripts/start.js"`
   If `node_modules` is missing in a worktree, link it to the main checkout's with a junction (`cmd /c mklink /J node_modules <main checkout>\node_modules`). `src/firebaseConfig.json` is untracked, so copy it into a worktree from the main checkout if it is missing.
3b. If there is a Tailscale IP, run `tailscale serve --bg --tcp <port> tcp://127.0.0.1:<port>` for each of 5190 and 8081 (check `tailscale serve status` first; leave any other serve config alone).
4. Confirm HTTP 200 on localhost and on the Tailscale address, then print only:
   - `http://localhost:5190/` (this PC)
   - `http://<Tailscale IP>:5190/` (phone, Tailscale app on and signed in to the same account, at home or away); if there is no Tailscale adapter, say so and print only the localhost line
5. Add: this is fake data that resets when the emulator stops, so test scores never reach the real leaderboard. If the phone gets stuck, Windows Firewall may be blocking ports 5190 or 8081 on the Tailscale adapter. Never change firewall settings without asking first.
6. The servers keep running with no timeout until stopped. Tell the user to say "stop the server", and then remove the forwards with `tailscale serve --tcp=<port> off` for 5190 and 8081 (never `tailscale serve reset`), then stop the dev server and emulator by their process ids (including the child processes holding the ports), and nothing else.
