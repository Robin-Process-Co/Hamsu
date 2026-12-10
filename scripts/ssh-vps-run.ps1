#Requires -Version 5.1
param(
  [Parameter(Mandatory = $true)]
  [string]$RemoteCommand,
  [int]$TimeoutSec = 0
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$envFile = Join-Path $root ".env.vps"
$map = @{}
Get-Content $envFile | ForEach-Object {
  if ($_ -match '^\s*#' -or $_ -match '^\s*$') { return }
  $k, $v = $_ -split '=', 2
  if ($k) {
    if ($null -eq $v) { $v = "" }
    $map[$k.Trim()] = $v.Trim()
  }
}
$hostName = $map["VPS_HOST"]; $user = $map["VPS_USER"]; $port = $map["VPS_PORT"]; $pass = $map["VPS_PASSWORD"]
if (-not $port) { $port = "22" }
if (-not $hostName -or -not $user -or -not $pass) { throw "Missing VPS credentials in .env.vps" }

$askPass = Join-Path $env:TEMP ("hamsu-askpass-{0}.cmd" -f [guid]::NewGuid().ToString("n"))
$escaped = $pass.Replace("^", "^^").Replace("&", "^&").Replace("|", "^|").Replace("<", "^<").Replace(">", "^>")
Set-Content -Path $askPass -Value "@echo off`r`necho $escaped" -Encoding ascii
$env:SSH_ASKPASS = $askPass
$env:SSH_ASKPASS_REQUIRE = "force"
$env:DISPLAY = "unused"
try {
  & ssh -F "$env:USERPROFILE\.ssh\config" -o PreferredAuthentications=password -o PubkeyAuthentication=no -o NumberOfPasswordPrompts=1 hamsu-vps $RemoteCommand
  exit $LASTEXITCODE
}
finally {
  Remove-Item $askPass -Force -ErrorAction SilentlyContinue
}
