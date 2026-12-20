# LichSpec one-command install for Windows (PowerShell).
#
#   git clone --depth 1 https://github.com/ufuksagcan/LichSpec; cd LichSpec; powershell -ExecutionPolicy Bypass -File install.ps1
#
# Sets up a local Python environment (.venv) with the optional server's packages,
# starts LichSpec at http://localhost:8000 and opens it in the browser.
# The models and star catalogues are already in the repository, so nothing else is downloaded.
#
# Options:
#   -Static     skip the Python packages and serve the static site only (same as the hosted site)
#   -NoOpen     do not open the browser
#   -NoStart    install only, do not start LichSpec
#   -Port 8080  use another port
param(
    [switch]$Static,
    [switch]$NoOpen,
    [switch]$NoStart,
    [int]$Port = 8000
)
# Native tools (python, pip) report failure through $LASTEXITCODE, which is checked below.
$ErrorActionPreference = "Continue"
Set-Location -Path $PSScriptRoot

function Say($msg)  { Write-Host "==> $msg" -ForegroundColor Cyan }
function Warn($msg) { Write-Host "!!  $msg" -ForegroundColor Yellow }

# ---------------------------------------------------------------- Python
# "py -3" is the Python launcher; "python" may be the Microsoft Store stub, which fails the version check.
$pyExe = $null
$pyArgs = @()
foreach ($cand in @("py|-3", "python", "python3")) {
    $parts = $cand -split "\|"
    $exe = $parts[0]
    $extra = @($parts | Select-Object -Skip 1)
    if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { continue }
    try {
        & $exe @extra -c "import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)" 2>$null
        if ($LASTEXITCODE -eq 0) { $pyExe = $exe; $pyArgs = $extra; break }
    } catch { }
}
if (-not $pyExe) {
    Write-Host "Python 3.9 or newer is needed. Install it with:  winget install Python.Python.3.12" -ForegroundColor Red
    Write-Host "or from https://www.python.org/downloads/ , then open a new PowerShell window and run this again." -ForegroundColor Red
    exit 1
}
Say ("Using " + (& $pyExe @pyArgs --version 2>&1))

# ---------------------------------------------------------------- packages
$venvPy = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (-not $Static) {
    if (-not (Test-Path $venvPy)) {
        Say "Creating .venv"
        & $pyExe @pyArgs -m venv .venv
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path $venvPy)) {
            Warn "Could not create a virtual environment; falling back to the static site, which needs no packages."
            $Static = $true
        }
    }
}
if (-not $Static) {
    Say "Installing packages from server\requirements.txt"
    & $venvPy -m pip install --disable-pip-version-check -q --upgrade pip
    if ($LASTEXITCODE -eq 0) { & $venvPy -m pip install --disable-pip-version-check -q -r server\requirements.txt }
    if ($LASTEXITCODE -eq 0) { Say "Packages installed" }
    else {
        Warn "Installing the packages failed; falling back to the static site, which needs no packages."
        $Static = $true
    }
}

if ($NoStart) { Say "Installed. Start it with: .venv\Scripts\python.exe server\app.py"; exit 0 }

# ---------------------------------------------------------------- start
function Test-PortBusy([int]$p) {
    $c = New-Object System.Net.Sockets.TcpClient
    try { $c.Connect("127.0.0.1", $p); return $true } catch { return $false } finally { $c.Close() }
}
$tries = 0
while (Test-PortBusy $Port) {
    $tries++
    if ($tries -ge 20) { Write-Host "No free port found near $Port; pass one with -Port" -ForegroundColor Red; exit 1 }
    $Port++
}
$url = "http://localhost:$Port"

if (-not $NoOpen) {
    # wait in the background until the site answers, then open it
    Start-Job -ArgumentList $url -ScriptBlock {
        param($u)
        for ($i = 0; $i -lt 60; $i++) {
            try { Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 1 | Out-Null; Start-Process $u; return } catch { Start-Sleep -Milliseconds 500 }
        }
    } | Out-Null
}

Write-Host ""
Say "LichSpec is starting at $url  (stop it with Ctrl+C)"
if ($Static) {
    Say "Static mode: everything runs in the browser, as on the hosted site"
    & $pyExe @pyArgs -m http.server $Port --bind 127.0.0.1 --directory web
} else {
    $env:PORT = "$Port"
    & $venvPy server\app.py
}
