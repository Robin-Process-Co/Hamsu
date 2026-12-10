#Requires -Version 5.1
<#
.SYNOPSIS
  Connect to the Hamsu Linux VPS using local .env.vps (gitignored).
  Windows = IDE only; all infra commands run on the remote host via SSH.
#>
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$envFile = Join-Path $root ".env.vps"
if (-not (Test-Path $envFile)) {
  Write-Error "Missing .env.vps — copy .env.vps.example and fill VPS_HOST / VPS_USER / VPS_PASSWORD."
}

$map = @{}
Get-Content $envFile | ForEach-Object {
  if ($_ -match '^\s*#' -or $_ -match '^\s*$') { return }
  $k, $v = $_ -split '=', 2
  if ($k) { $map[$k.Trim()] = ($v ?? "").Trim() }
}

$hostName = $map["VPS_HOST"]
$user = $map["VPS_USER"]
$port = if ($map["VPS_PORT"]) { $map["VPS_PORT"] } else { "22" }
if (-not $hostName -or -not $user) {
  Write-Error "VPS_HOST and VPS_USER must be set in .env.vps"
}

$sshConfig = Join-Path $env:USERPROFILE ".ssh\config"
if (Test-Path $sshConfig) {
  $cfg = Get-Content $sshConfig -Raw
  $cfg = [regex]::Replace($cfg, "(?m)(Host hamsu-vps[\s\S]*?HostName )\S+", "`${1}$hostName")
  $cfg = [regex]::Replace($cfg, "(?m)(Host hamsu-vps[\s\S]*?User )\S+", "`${1}$user")
  $cfg = [regex]::Replace($cfg, "(?m)(Host hamsu-vps[\s\S]*?Port )\S+", "`${1}$port")
  Set-Content -Path $sshConfig -Value $cfg.TrimEnd() -Encoding ascii
}

Write-Host "Connecting to ${user}@${hostName}:${port} (password from .env.vps is not echoed; OpenSSH will prompt unless you use an agent)."
Write-Host "Tip: prefer ssh hamsu-vps after filling ~/.ssh/config — password is prompted interactively (not stored in SSH config)."
& ssh -p $port "$user@$hostName" @args
