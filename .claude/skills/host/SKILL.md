---
name: host
description: Start the Firestore emulator (if this checkout has leaderboard/Firestore code) and the CRA dev server on fake data, and print the URLs to open the app on this PC and on a phone over Tailscale. Use only when the user types /host.
disable-model-invocation: true
---

Run the app on emulator data (never production) and print the URLs. The dev server uses port 3002, the Firestore emulator (when present) uses 8081, both bound to 127.0.0.1, plus `tailscale serve` TCP forwards that expose them to the tailnet only (never the Wi-Fi/LAN, never 0.0.0.0).

It serves the checkout the session is working in (`git rev-parse --show-toplevel`), which is a worktree under `.claude/worktrees/<name>` when one is in use. Run every command below from that folder, never from another checkout.

0. Update from master first: `git fetch origin`, then if the current branch is not `master` and is behind `origin/master`, run `git merge --no-edit origin/master` (uncommitted changes are fine unless they conflict). If the merge conflicts or fails, run `git merge --abort`, say so, and continue with the branch as it is. If it is `master` itself, `git pull --ff-only`. Say in one line what was pulled, or that it was already up to date.
1. Get the Tailscale IP: the IPv4 address of the adapter named `Tailscale` (in 100.64.0.0/10). Do not offer or bind a Wi-Fi/LAN address. If there is no Tailscale adapter, skip the forwards and just print the localhost URL.
1b. Check what already listens on 3002 and, if `firebase.json` in this checkout has an `emulators.firestore` block, on 8081 too (`Get-NetTCPConnection -LocalPort 3002,8081 -State Listen`), and read each owner's command line (`Get-CimInstance Win32_Process`). Reuse a server only if its command line points into this checkout's folder; never start a duplicate. If it is running from a different checkout or worktree of this project, stop it by its process id (and the child holding the port) and start a fresh one here, and say so. If a port is held by something unrelated to this project, say so and use another port for the dev server (never stop unrelated programs).
2. If this checkout has `firebase.json` with an `emulators.firestore` block and 8081 is free, start the emulator from this checkout's root as a background process:
   `$env:JAVA_TOOL_OPTIONS = "-Djdk.net.unixdomain.tmpdir=C:/nonexistent"; npx --yes firebase-tools@latest emulators:start --only firestore --project demo-bridge --config firebase.json`
   (The installed `firebase` CLI is too old for some flags, hence npx.) Wait until it listens on 8081. If `firebase.json` has no `emulators` block, skip this step entirely — that checkout has no leaderboard/Firestore code yet.
3. If `node_modules` is missing in this checkout, run `npm install` first. If 3002 is free, start the dev server as a background process. Node 24 (the installed version) breaks this project's CRA (`react-scripts`), so wrap it: `HOST=127.0.0.1 PORT=3002 BROWSER=none npx -p node@16 react-scripts start`.
3b. If there is a Tailscale IP, run `tailscale serve --bg --tcp <port> tcp://127.0.0.1:<port>` for 3002, and for 8081 too if the emulator was started (check `tailscale serve status` first; leave any other serve config alone).
4. Confirm HTTP 200 on localhost and on the Tailscale address, then print only:
   - `http://localhost:3002/` (this PC)
   - `http://<Tailscale IP>:3002/` (phone, Tailscale app on and signed in to the same account, at home or away); if there is no Tailscale adapter, say so and print only the localhost line
5. Add, only if the emulator was started: this is fake data that resets when the emulator stops, so test scores never reach production. If the phone gets stuck, Windows Firewall may be blocking ports 3002 or 8081 on the Tailscale adapter. Never change firewall settings without asking first.
6. The servers keep running until stopped. Tell the user to say "stop the server", and then remove the forwards with `tailscale serve --tcp=<port> off` for each port that got one (never `tailscale serve reset`), then stop the dev server and emulator (if started) by their process ids (including the child processes holding the ports), and nothing else.
