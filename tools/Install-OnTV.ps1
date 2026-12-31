<#
  Builds youtube-webos and installs it on the LG TV.
  Run from the repo root:
    Set-ExecutionPolicy -Scope Process Bypass -Force
    .\tools\Install-OnTV.ps1 -TvIp 192.168.1.50
  After the first run, just re-run it (IP optional) to rebuild and redeploy.
#>
param(
  [string]$TvIp,
  [string]$Device = "tv"
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

function Need($cmd, $hint) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$cmd not found. $hint" }
}
Need node "Install Node.js LTS from https://nodejs.org, then reopen PowerShell."
Need git  "Install Git from https://git-scm.com, then reopen PowerShell."

Write-Host "== Installing dependencies =="
# Repo is locked to pnpm 10; pnpm 11+ rejects its build-script config.
$pnpmVer = if (Get-Command pnpm -ErrorAction SilentlyContinue) { (pnpm --version) } else { "" }
if ($pnpmVer -notlike "10.*") {
  npm install -g --allow-scripts=pnpm pnpm@10.33.0; if ($LASTEXITCODE) { throw "npm install -g pnpm@10 failed" }
  $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")
}
pnpm install
if ($LASTEXITCODE) { throw "pnpm install failed" }

$devices = (pnpm exec ares-setup-device --list) -join "`n"
if ($devices -notmatch "(?m)^$Device\b") {
  if (-not $TvIp) { throw "First run: pass -TvIp with the IP shown in the TV's Developer Mode app." }
  Write-Host "== Adding TV '$Device' at $TvIp =="
  pnpm exec ares-setup-device -a $Device -i "{'host':'$TvIp','port':'9922','username':'prisoner'}"
  pnpm exec ares-setup-device -f $Device

  Write-Host "== Getting SSH key from TV =="
  Write-Host "When asked, type the Passphrase shown in the Developer Mode app (case-sensitive)."
  pnpm exec ares-novacom --device $Device --getkey
  if ($LASTEXITCODE) { throw "Key fetch failed. Is Key Server ON in the Dev Mode app?" }
} elseif ($TvIp) {
  pnpm exec ares-setup-device -m $Device -i "{'host':'$TvIp'}"
}

Write-Host "== Building =="
pnpm run build;   if ($LASTEXITCODE) { throw "Build failed" }
pnpm run package; if ($LASTEXITCODE) { throw "Package failed" }

Write-Host "== Keeping the kids settings =="
# Some TVs erase what an app saved when it is updated. This never stops the install.
node tools/kid-settings.js save $Device
# An app that is still open would go on running the version from before.
try { pnpm exec ares-launch --close youtube.leanback.v4 } catch { }

Write-Host "== Installing on TV =="
pnpm run deploy;  if ($LASTEXITCODE) { throw "Install failed" }
pnpm run launch
node tools/kid-settings.js restore $Device

Write-Host "Done. YouTube AdFree should now be open on the TV. Down brings up four videos to pick from, and Right then opens the kids menu."
