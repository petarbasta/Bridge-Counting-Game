# Runs the bridge game on emulator data (never production) for this PC and, over Tailscale, a phone.
# Run from the checkout to serve. -Stop shuts the servers and forwards down.
param([switch]$Stop)

function Fail($message) { Write-Output "ERROR: $message"; exit 1 }

$root = git rev-parse --show-toplevel
if (-not $root) { Fail 'not inside a git checkout' }
$root = $root.Replace('/', '\')
$main = (git worktree list --porcelain | Select-Object -First 1).Substring(9).Replace('/', '\')
$temp = Join-Path $env:TEMP 'bridge-host'
$stateFile = Join-Path $temp 'forwards.txt'
New-Item -ItemType Directory -Force $temp | Out-Null

$tailscale = (Get-Command tailscale -ErrorAction SilentlyContinue).Source

function Get-Listeners($port) {
    Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { -not $port -or $_.LocalPort -eq $port } |
        ForEach-Object {
            $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)"
            # Tailscale's own forwards listen on the same ports; they are not servers
            if ($process.Name -eq 'tailscaled.exe') { return }
            [pscustomobject]@{ Port = $_.LocalPort; Id = $_.OwningProcess; Command = "$($process.CommandLine)".Replace('/', '\') }
        }
}

# The bridge checkout a command line points into, or $null
function Get-Checkout($command) {
    if ($command -match ([regex]::Escape("$main\.claude\worktrees\") + '([^\\"]+)')) { return "$main\.claude\worktrees\$($Matches[1])" }
    if ($command -like "*$main\*") { return $main }
    return $null
}

# Ours if the command line points into a checkout, or is a relative start on the game's own port
function Test-DevServer($listener) {
    if ($listener.Command -notmatch 'react-scripts\\scripts\\start\.js') { return $false }
    if (Get-Checkout $listener.Command) { return $true }
    return $listener.Port -eq 5190 -and $listener.Command -match '\s"?node_modules\\react-scripts'
}
function Test-Emulator($listener) { $listener.Command -match 'demo-bridge' }

function Stop-Tree($id) {
    if (Get-Process -Id $id -ErrorAction SilentlyContinue) { taskkill /T /F /PID $id 2>$null | Out-Null }
}

# Where Tailscale forwards this port to, or $null
function Get-Forward($port) {
    if (-not $tailscale) { return $null }
    $config = & $tailscale serve status --json | Out-String | ConvertFrom-Json
    if ($config.TCP."$port") { return "$($config.TCP."$port".TCPForward)" }
    return $null
}

function Test-ForwardFree($port) {
    $target = Get-Forward $port
    return ($null -eq $target) -or ($target -eq "127.0.0.1:$port")
}

if ($Stop) {
    if (Test-Path $stateFile) {
        foreach ($port in Get-Content $stateFile) {
            if ((Get-Forward $port) -eq "127.0.0.1:$port") { & $tailscale serve "--tcp=$port" off | Out-Null }
        }
        Remove-Item $stateFile
    }
    $ours = @(Get-Listeners | Where-Object { (Test-DevServer $_) -or (Test-Emulator $_) })
    $ours | ForEach-Object { Stop-Tree $_.Id }
    Write-Output $(if ($ours) { 'Stopped the servers and removed the forwards.' } else { 'No servers were running.' })
    exit 0
}

# 0. Update from master
git fetch -q origin
if ($LASTEXITCODE) { Write-Output 'Could not fetch; continuing with what is here.' }
else {
    $branch = git branch --show-current
    $behind = [int](git rev-list --count 'HEAD..origin/master')
    if (-not $behind) { Write-Output 'Already up to date with origin/master.' }
    elseif ($branch -eq 'master') {
        git pull -q --ff-only
        Write-Output $(if ($LASTEXITCODE) { 'Could not fast-forward master; continuing as is.' } else { "Pulled $behind commit(s) into master." })
    } else {
        git merge -q --no-edit origin/master
        if ($LASTEXITCODE) {
            git merge --abort
            Write-Output 'Merging origin/master failed; continuing with the branch as is.'
        } else { Write-Output "Merged $behind commit(s) from origin/master." }
    }
}

# 1. Tailscale address (never the Wi-Fi/LAN one)
$ip = (Get-NetIPAddress -InterfaceAlias Tailscale -AddressFamily IPv4 -ErrorAction SilentlyContinue).IPAddress
if (-not $tailscale) { $ip = $null }

# 2. Emulator: reuse this checkout's, restart another checkout's
$store = @(Get-Listeners 8081)
$foreign = @($store | Where-Object { -not (Test-Emulator $_) })
if ($foreign) { Fail "port 8081 is held by an unrelated program (process $($foreign[0].Id)): $($foreign[0].Command)" }
if (-not $store -or (Get-Checkout $store[0].Command) -ne $root) {
    if ($store) {
        Write-Output 'Restarting the emulator from this checkout.'
        $store | ForEach-Object { Stop-Tree $_.Id }
        Start-Sleep 2
    }
    $env:JAVA_TOOL_OPTIONS = '-Djdk.net.unixdomain.tmpdir=C:/nonexistent'
    Start-Process cmd -WindowStyle Hidden -WorkingDirectory $root -ArgumentList "/c npx --yes firebase-tools@latest emulators:start --only firestore --project demo-bridge > `"$temp\emulator.log`" 2>&1"
}

# 3. Dev server: reuse this checkout's, stop other checkouts', move off a port something else holds
$port = $null
foreach ($server in @(Get-Listeners | Where-Object { Test-DevServer $_ })) {
    if ((Get-Checkout $server.Command) -eq $root -and -not $port) { $port = $server.Port }
    else { Write-Output "Stopping another bridge dev server on port $($server.Port)."; Stop-Tree $server.Id }
}
if (-not $port) {
    Start-Sleep 1
    $port = 5190
    while ((Get-Listeners $port) -or -not (Test-ForwardFree $port)) { $port++ }
    if ($port -ne 5190) { Write-Output "Port 5190 is taken by something else, so using $port." }
    # Worktrees sit inside the main checkout, so Node finds its dependencies without a copy or a link.
    # A worktree with its own install (npm ci) uses that instead.
    $packages = "$root\node_modules"
    if (-not (Test-Path "$packages\react-scripts")) {
        $packages = "$main\node_modules"
        if (-not (Test-Path "$packages\react-scripts")) { Fail "dependencies are not installed in $main" }
        if ((Get-Content "$root\package.json" -Raw) -ne (Get-Content "$main\package.json" -Raw)) {
            Write-Output "package.json here differs from the main checkout's; if the app fails, run npm ci in $root"
        }
    }
    # Create React App 4 crashes on Node 24, so use Node 16
    $node = npx -y -p node@16 -c "node -p process.execPath"
    if ($LASTEXITCODE -or -not $node) { Fail 'could not get Node 16' }
    # CRA takes a port that Tailscale still forwards as busy; the forward is added back below
    if ((Get-Forward $port) -eq "127.0.0.1:$port") { & $tailscale serve "--tcp=$port" off | Out-Null; Start-Sleep 1 }
    $env:HOST = '127.0.0.1'; $env:PORT = "$port"; $env:BROWSER = 'none'
    Start-Process cmd -WindowStyle Hidden -WorkingDirectory $root -ArgumentList "/c `"`"$node`" `"$packages\react-scripts\scripts\start.js`" `"$root\.`" > `"$temp\dev.log`" 2>&1`""
}

# Wait for both ports
$deadline = (Get-Date).AddSeconds(180)
while (-not ((Get-Listeners 8081) -and (Get-Listeners $port))) {
    if ((Get-Date) -gt $deadline) { Fail "servers did not start; see the logs in $temp" }
    Start-Sleep 1
}

# 3b. Tailnet-only forwards, leaving any other serve config alone
if ($ip) {
    foreach ($forward in $port, 8081) {
        if (-not (Test-ForwardFree $forward)) { Fail "Tailscale already forwards port $forward somewhere else" }
        if (-not (Get-Forward $forward)) {
            & $tailscale serve --bg --tcp $forward "tcp://127.0.0.1:$forward" | Out-Null
            if ($LASTEXITCODE) { Fail "tailscale serve failed for port $forward" }
        }
        if (-not (Test-Path $stateFile) -or $forward -notin (Get-Content $stateFile)) { Add-Content $stateFile $forward }
    }
}

# 4. Check and print (the first page load waits for the compile)
foreach ($address in @('127.0.0.1') + @($ip | Where-Object { $_ })) {
    try { Invoke-WebRequest "http://${address}:$port/" -UseBasicParsing -TimeoutSec 180 | Out-Null }
    catch { Fail "http://${address}:$port/ did not answer: $($_.Exception.Message)" }
}
Write-Output ''
Write-Output "This PC: http://localhost:$port/"
if ($ip) { Write-Output "Phone:   http://${ip}:$port/  (Tailscale on, same account)" }
else { Write-Output 'Phone:   not available, no Tailscale adapter' }
Write-Output ''
Write-Output "This is fake data that resets when the emulator stops. If the phone gets stuck, Windows Firewall may be blocking ports $port or 8081 on the Tailscale adapter."
Write-Output 'To shut it down, say "stop the server".'
