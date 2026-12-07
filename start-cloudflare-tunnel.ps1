$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ServerDir = Join-Path $RootDir "server"
$Cloudflared = "C:\Program Files (x86)\cloudflared\cloudflared.exe"
$TunnelLog = Join-Path $env:TEMP "serviceteam-cloudflared.log"

Write-Host "=== Service Desk: Auto Start & Deploy to Cloudflare Pages ===" -ForegroundColor Cyan

# 1. Start backend on port 4001 if not already listening
$listening = netstat -ano | Select-String ":4001\s+.*LISTENING"
if (-not $listening) {
  Write-Host "[1/4] Starting Backend API on port 4001..." -ForegroundColor Yellow
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c cd /d `"$ServerDir`" && npm.cmd start" -WindowStyle Minimized
  Start-Sleep -Seconds 4
} else {
  Write-Host "[1/4] Backend API is already running on port 4001." -ForegroundColor Green
}

# 2. Restart cloudflared quick tunnel and capture URL
Get-Process -Name "cloudflared" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if (Test-Path $TunnelLog) { Remove-Item $TunnelLog -Force }

Write-Host "[2/4] Starting Cloudflare Tunnel..." -ForegroundColor Yellow
Start-Process -FilePath $Cloudflared -ArgumentList "tunnel --url http://localhost:4001 --logfile `"$TunnelLog`"" -WindowStyle Minimized

$tunnelUrl = $null
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Path $TunnelLog) {
    $match = Select-String -Path $TunnelLog -Pattern "https://[a-z0-9-]+\.trycloudflare\.com" | Select-Object -First 1
    if ($match) {
      $tunnelUrl = $match.Matches[0].Value
      break
    }
  }
}

if (-not $tunnelUrl) {
  Write-Host "ERROR: Could not get trycloudflare.com URL from $TunnelLog" -ForegroundColor Red
  exit 1
}
Write-Host "      Tunnel URL: $tunnelUrl" -ForegroundColor Green

# 3. Build frontend pointing to the new tunnel URL
Write-Host "[3/4] Building Frontend..." -ForegroundColor Yellow
Push-Location $RootDir
$env:VITE_API_URL = $tunnelUrl
npm.cmd run build
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }

# 4. Deploy to Cloudflare Pages
Write-Host "[4/4] Deploying to Cloudflare Pages (serviceteam-frontend)..." -ForegroundColor Yellow
wrangler.cmd pages deploy dist --project-name serviceteam-frontend --branch main --commit-dirty=true
Pop-Location

Write-Host ""
Write-Host "=== DONE ===" -ForegroundColor Green
Write-Host "Frontend : https://serviceteam-frontend.pages.dev/"
Write-Host "API      : $tunnelUrl"
Write-Host "LINE URL : $tunnelUrl/api/line/webhook"
Write-Host ""
Read-Host "Press Enter to close (Backend & Tunnel will keep running in background)"
