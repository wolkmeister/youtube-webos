<#
  Renews LG webOS Developer Mode so sideloaded apps don't expire.
  One-time setup:   .\Renew-DevMode.ps1 -Setup     (reads token from TV, saves it, creates a scheduled task every 12 hours)
  Manual renew:     .\Renew-DevMode.ps1
  Requires ares-cli (installed by `pnpm install` in this repo) and the TV added via ares-setup-device.
#>
param(
  [switch]$Setup,
  [string]$Device = "tv"
)

$ErrorActionPreference = "Stop"
$TokenFile = Join-Path $env:APPDATA "webos-devmode-token.txt"
$LogFile   = Join-Path $env:APPDATA "webos-devmode-renew.log"

if ($Setup) {
  Write-Host "Reading session token from TV '$Device'..."
  $out = pnpm exec ares-novacom --device $Device --run "cat /var/luna/preferences/devmode_enabled"
  # ares prints "[Info] ..." lines before the output; keep only the token line.
  $token = ($out | Where-Object { $_ -and $_ -notmatch '^\s*\[' } | Select-Object -Last 1)
  if ($token) { $token = $token.Trim() }
  if (-not $token) { throw "No token returned. Is Developer Mode on and the TV added with ares-setup-device?" }
  Set-Content -Path $TokenFile -Value $token
  Write-Host "Token saved to $TokenFile"

  $action  = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`""
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Hours 12)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries
  Register-ScheduledTask -TaskName "LG DevMode Renew" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Host "Scheduled task 'LG DevMode Renew' created (every 12 hours)."
}

$token = (Get-Content $TokenFile -ErrorAction Stop | Where-Object { $_ -and $_ -notmatch '^\s*\[' } | Select-Object -Last 1).Trim()
$url = "https://developer.lge.com/secure/ResetDevModeSession.dev?sessionToken=$token"
try {
  $resp = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 30
  if ($resp.Content -match '"result"\s*:\s*"fail"') { throw "LG rejected renewal: $($resp.Content)" }
  "$(Get-Date -Format s)  OK  $($resp.StatusCode)  $($resp.Content)" | Add-Content $LogFile
  Write-Host "Renewed: $($resp.Content)"
} catch {
  "$(Get-Date -Format s)  FAIL  $($_.Exception.Message)" | Add-Content $LogFile
  throw
}
