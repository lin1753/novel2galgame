# Novel2Galgame One-Line Installer for Windows (PowerShell 5.1+)
# Usage: irm https://raw.githubusercontent.com/lin1753/novel2galgame/main/scripts/install.ps1 | iex

$ErrorActionPreference = "Stop"

$InstallDir = if ($env:N2G_HOME) { $env:N2G_HOME } else { Join-Path $HOME ".novel2galgame" }
$Branch = if ($env:N2G_BRANCH) { $env:N2G_BRANCH } else { "main" }
$RepoUrl = if ($env:N2G_REPO) { $env:N2G_REPO } else { "https://github.com/lin1753/novel2galgame.git" }
$BinDir = Join-Path $HOME ".local\bin"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  All Novel Can Be Galgame (n2g CLI)" -ForegroundColor Cyan
Write-Host "  Windows Installer" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# 1. Check git
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] git is not installed." -ForegroundColor Red
    Write-Host "Install via: winget install Git.Git" -ForegroundColor Yellow
    exit 1
}

# 2. Check Node.js >= 20
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] Node.js (>= 20) is not installed." -ForegroundColor Red
    Write-Host "Install via: winget install OpenJS.NodeJS.LTS" -ForegroundColor Yellow
    exit 1
}
$nodeVerRaw = (& node -v).Trim()
$nodeMajor = [int](($nodeVerRaw -replace '^v', '') -split '\.')[0]
if ($nodeMajor -lt 20) {
    Write-Host "[ERROR] Node.js $nodeVerRaw found, but >= 20 is required." -ForegroundColor Red
    Write-Host "Upgrade via: winget install OpenJS.NodeJS.LTS" -ForegroundColor Yellow
    exit 1
}
Write-Host "[OK] Node.js $nodeVerRaw" -ForegroundColor Green

# 3. Ensure pnpm >= 9
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Host "[INFO] pnpm not found; enabling via corepack..." -ForegroundColor Yellow
    try {
        corepack enable | Out-Null
        corepack prepare pnpm@9.15.4 --activate | Out-Null
    } catch {}
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        Write-Host "[INFO] corepack failed; installing pnpm globally via npm..." -ForegroundColor Yellow
        npm install -g pnpm@9.15.4
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to install pnpm. Please run: npm install -g pnpm@9.15.4"
        }
    }
}
$pnpmVer = (& pnpm --version).Trim()
Write-Host "[OK] pnpm v$pnpmVer" -ForegroundColor Green

# 4. Clone or fast-forward update repository
if (Test-Path (Join-Path $InstallDir ".git")) {
    Write-Host "[1/4] Existing installation detected at $InstallDir, updating ($Branch)..." -ForegroundColor Yellow
    Push-Location $InstallDir
    try {
        $dirty = (& git status --porcelain) | Where-Object { $_ -and $_ -notmatch '\sdata(\\|/|$)' }
        if ($dirty) {
            throw "Uncommitted changes exist in $InstallDir. Commit or stash them before re-running the installer."
        }
        git fetch origin $Branch
        if ($LASTEXITCODE -ne 0) { throw "git fetch failed" }
        git checkout $Branch
        if ($LASTEXITCODE -ne 0) { throw "git checkout $Branch failed" }
        git pull --ff-only origin $Branch
        if ($LASTEXITCODE -ne 0) { throw "git pull failed" }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "[1/4] Cloning $RepoUrl ($Branch) -> $InstallDir..." -ForegroundColor Yellow
    if (Test-Path $InstallDir) {
        $items = Get-ChildItem -Force $InstallDir -ErrorAction SilentlyContinue
        if ($items.Count -gt 0) {
            throw "Target directory $InstallDir exists and is not empty. Set `$env:N2G_HOME to another path."
        }
    }
    git clone --branch $Branch $RepoUrl $InstallDir
    if ($LASTEXITCODE -ne 0) { throw "git clone failed" }
}

# 5. Install dependencies and build workspace
Push-Location $InstallDir
try {
    Write-Host "[2/4] Installing workspace dependencies (pnpm install --frozen-lockfile)..." -ForegroundColor Yellow
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw "pnpm install failed" }

    Write-Host "[3/4] Building packages and workbench (pnpm build)..." -ForegroundColor Yellow
    pnpm build
    if ($LASTEXITCODE -ne 0) { throw "pnpm build failed" }
} finally {
    Pop-Location
}

# 6. Install user-level n2g shims into $HOME\.local\bin
Write-Host "[4/4] Registering global 'n2g' command in $BinDir..." -ForegroundColor Yellow
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
$EntryJs = Join-Path $InstallDir "bin\n2g.mjs"

$CmdWrapper = "@echo off`r`nnode `"$EntryJs`" %*`r`n"
[System.IO.File]::WriteAllText((Join-Path $BinDir "n2g.cmd"), $CmdWrapper, [System.Text.Encoding]::ASCII)

$PsWrapper = "& node `"$EntryJs`" @args`r`nexit `$LASTEXITCODE`r`n"
[System.IO.File]::WriteAllText((Join-Path $BinDir "n2g.ps1"), $PsWrapper, [System.Text.Encoding]::ASCII)

# Add $BinDir to User PATH cleanly without duplicates
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
$Segments = @()
if ($UserPath) {
    $Segments = $UserPath -split ';' | Where-Object { $_.Trim() -ne "" }
}
$NormalizedBin = $BinDir.TrimEnd('\').ToLowerInvariant()
$AlreadyPresent = $Segments | Where-Object { $_.TrimEnd('\').ToLowerInvariant() -eq $NormalizedBin }
if (-not $AlreadyPresent) {
    $NewUserPath = (@($Segments) + @($BinDir)) -join ';'
    [Environment]::SetEnvironmentVariable("Path", $NewUserPath, "User")
    Write-Host "[OK] Added $BinDir to User PATH." -ForegroundColor Green
}

if (-not (($env:PATH -split ';') | Where-Object { $_.TrimEnd('\').ToLowerInvariant() -eq $NormalizedBin })) {
    $env:PATH = "$BinDir;$env:PATH"
}

Write-Host "`n========================================" -ForegroundColor Green
Write-Host "  Installation Complete!" -ForegroundColor Green
Write-Host "  Install Dir: $InstallDir" -ForegroundColor Green
Write-Host "  Commands:" -ForegroundColor Green
Write-Host "    n2g start    Start workbench (http://localhost:3002)" -ForegroundColor Green
Write-Host "    n2g doctor   Check environment & DB health" -ForegroundColor Green
Write-Host "    n2g update   Pull latest updates & rebuild" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host "Tip: Open a new terminal if 'n2g' is not recognized in older sessions." -ForegroundColor Cyan
