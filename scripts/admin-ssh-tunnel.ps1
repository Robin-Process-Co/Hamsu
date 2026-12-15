# Open an SSH local-forward to the development Admin Panel (localhost-only on the VPS).
# Requires gitignored .env.vps (see .env.vps.example). Does not print or transmit passwords
# to chat — enter SSH credentials via your own terminal prompt or OpenSSH agent.
#
# Usage (from repository root on Windows):
#   powershell -ExecutionPolicy Bypass -File .\scripts\admin-ssh-tunnel.ps1
#
# Then browse: http://127.0.0.1:3100/login
# Enter Super Admin password and TOTP only in that browser tab. Never paste them into chat.

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $root ".env.vps"
if (-not (Test-Path $envPath)) {
  Write-Error "Missing .env.vps. Copy .env.vps.example and fill VPS_HOST / VPS_USER (and auth)."
}

$map = @{}
Get-Content $envPath | Where-Object { $_ -match "=" -and $_ -notmatch "^\s*#" } | ForEach-Object {
  $k, $v = $_ -split "=", 2
  $map[$k.Trim()] = $v.Trim()
}

$hostName = $map["VPS_HOST"]
$user = $map["VPS_USER"]
$port = if ($map["VPS_PORT"]) { $map["VPS_PORT"] } else { "22" }
if (-not $hostName -or -not $user) {
  Write-Error "VPS_HOST and VPS_USER are required in .env.vps"
}

$localPort = 3100
$remote = "127.0.0.1:3100"

Write-Host "Tunnel: http://127.0.0.1:$localPort  ->  ${user}@${hostName}:$remote"
Write-Host "Keep this window open. Open http://127.0.0.1:$localPort/login in your browser."
Write-Host "Do not use the public http://<VPS>:3100 URL for authentication."

# Prefer key/agent auth. Password auth (if configured) is handled by the SSH client prompt.
& ssh -N -L "${localPort}:${remote}" -p $port "${user}@${hostName}"
