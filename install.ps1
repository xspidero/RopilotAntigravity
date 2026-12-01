param(
  [switch]$FromSource,
  [string]$ReleaseBaseUrl = 'https://github.com/xspidero/RopilotAntigravity/releases/latest/download'
)

$ErrorActionPreference = 'Stop'

function AssertCmd($name) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
    throw "Missing required tool: $name"
  }
}

AssertCmd 'node'
AssertCmd 'npm'

$agyCandidates = @(
  (Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe'),
  (Join-Path $env:USERPROFILE '.gemini\bin\agy.exe')
)
$agyFound = ($agyCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1)
if (-not $agyFound) {
  $cmdAgy = Get-Command 'agy.exe' -ErrorAction SilentlyContinue
  if ($cmdAgy) { $agyFound = $cmdAgy.Source }
}
if (-not $agyFound) {
  throw "Antigravity CLI (agy.exe) not found in %LOCALAPPDATA%\agy\bin, %USERPROFILE%\.gemini\bin, or PATH."
}
Write-Host "Found Antigravity CLI: $agyFound"

$nodeModules = Join-Path $PSScriptRoot 'node_modules\@electron\asar'
if (-not (Test-Path $nodeModules)) {
  Write-Host 'Installing @electron/asar...'
  Push-Location $PSScriptRoot
  try {
    & npm.cmd install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  } finally {
    Pop-Location
  }
}

function Invoke-RustCompile($sourceFile, $outputFile) {
  $rustc = Get-Command 'rustc' -ErrorAction SilentlyContinue
  $rustup = Get-Command 'rustup' -ErrorAction SilentlyContinue
  if (-not $rustc -and (Test-Path (Join-Path $env:USERPROFILE '.cargo\bin\rustc.exe'))) {
    $rustc = Get-Command (Join-Path $env:USERPROFILE '.cargo\bin\rustc.exe')
  }
  if (-not $rustup -and (Test-Path (Join-Path $env:USERPROFILE '.cargo\bin\rustup.exe'))) {
    $rustup = Get-Command (Join-Path $env:USERPROFILE '.cargo\bin\rustup.exe')
  }
  if (-not $rustc) { return $false }

  & $rustc.Source --edition 2021 -O -C debuginfo=0 $sourceFile -o $outputFile 2>$null
  if ($LASTEXITCODE -eq 0 -and (Test-Path $outputFile)) { return $true }

  # Fallback when Visual Studio MSVC link.exe is not installed: use self-contained GNU toolchain
  if ($rustup) {
    $installed = & $rustup.Source toolchain list
    if (-not ($installed -match 'stable-x86_64-pc-windows-gnu')) {
      Write-Host 'MSVC linker not found; installing minimal stable-x86_64-pc-windows-gnu toolchain...'
      & $rustup.Source toolchain install stable-x86_64-pc-windows-gnu --profile minimal --no-self-update
      if ($LASTEXITCODE -ne 0) { return $false }
    }
    & $rustup.Source run stable-x86_64-pc-windows-gnu rustc --edition 2021 -O -C debuginfo=0 $sourceFile -o $outputFile
    return ($LASTEXITCODE -eq 0 -and (Test-Path $outputFile))
  }
  return $false
}

function Try-DownloadPrebuilt($stageDir) {
  if (-not $ReleaseBaseUrl) { return $false }
  try {
    $checksumsPath = Join-Path $stageDir 'checksums.txt'
    Invoke-WebRequest -Uri "$ReleaseBaseUrl/checksums.txt" -OutFile $checksumsPath -UseBasicParsing
    $checksums = @{}
    foreach ($line in Get-Content $checksumsPath) {
      if ($line -match '^([a-fA-F0-9]{64})\s+\*?(.+)$') {
        $checksums[$Matches[2].Trim()] = $Matches[1].ToLowerInvariant()
      }
    }
    $bridgeAsset = 'ropilot-antigravity-bridge-win32-x64.exe'
    $routerAsset = 'ropilot-mcp-router-win32-x64.exe'
    $stagedBridge = Join-Path $stageDir 'claude.exe'
    $stagedRouter = Join-Path $stageDir 'ropilot-mcp-router.exe'
    Invoke-WebRequest -Uri "$ReleaseBaseUrl/$bridgeAsset" -OutFile $stagedBridge -UseBasicParsing
    Invoke-WebRequest -Uri "$ReleaseBaseUrl/$routerAsset" -OutFile $stagedRouter -UseBasicParsing

    if ($checksums[$bridgeAsset] -and ((Get-FileHash $stagedBridge -Algorithm SHA256).Hash.ToLowerInvariant() -ne $checksums[$bridgeAsset])) {
      throw "Checksum mismatch for $bridgeAsset"
    }
    if ($checksums[$routerAsset] -and ((Get-FileHash $stagedRouter -Algorithm SHA256).Hash.ToLowerInvariant() -ne $checksums[$routerAsset])) {
      throw "Checksum mismatch for $routerAsset"
    }
    return $true
  } catch {
    Write-Warning "Prebuilt release download skipped: $($_.Exception.Message)"
    return $false
  }
}

$stageDir = Join-Path $env:TEMP ("ropilot-antigravity-stage-$PID")
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

try {
  $stagedBridge = Join-Path $stageDir 'claude.exe'
  $stagedRouter = Join-Path $stageDir 'ropilot-mcp-router.exe'

  $ready = $false
  if (-not $FromSource -and $ReleaseBaseUrl) {
    $ready = Try-DownloadPrebuilt $stageDir
  }
  if (-not $ready) {
    Write-Host 'Building RopilotAntigravity bridge and MCP router from source...'
    $bOk = Invoke-RustCompile (Join-Path $PSScriptRoot 'src\bridge.rs') $stagedBridge
    $rOk = Invoke-RustCompile (Join-Path $PSScriptRoot 'src\router.rs') $stagedRouter
    $ready = ($bOk -and $rOk)
  }
  if (-not $ready) {
    throw 'Could not build or download bridge binaries. Install Rust (https://rustup.rs) or pass -ReleaseBaseUrl.'
  }

  $ropilotData = Join-Path $env:APPDATA 'ropilot'
  $ropilotProg = Join-Path $env:LOCALAPPDATA 'Programs\Ropilot Studio'
  Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessName -eq 'Ropilot Studio' -or
    ($_.Path -and ($_.Path.StartsWith($ropilotData, 'OrdinalIgnoreCase') -or $_.Path.StartsWith($ropilotProg, 'OrdinalIgnoreCase')))
  } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 700

  Write-Host 'Patching Ropilot Studio app.asar...'
  & node (Join-Path $PSScriptRoot 'patcher\patch_asar.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'app.asar patching failed; aborting binary swap.' }

  $claudeDir = Join-Path $ropilotData 'claude'
  $binDir = Join-Path $ropilotData 'bin'
  New-Item -ItemType Directory -Force -Path $claudeDir, $binDir | Out-Null

  $claudeExe = Join-Path $claudeDir 'claude.exe'
  $claudeReal = Join-Path $claudeDir 'claude-real.exe'
  if ((Test-Path $claudeExe) -and -not (Test-Path $claudeReal)) {
    Copy-Item $claudeExe $claudeReal -Force
  }

  Copy-Item $stagedBridge $claudeExe -Force
  Copy-Item $stagedRouter (Join-Path $binDir 'ropilot-mcp-router.exe') -Force
  Write-Host 'RopilotAntigravity installed cleanly. Restart Ropilot Studio to use Google Antigravity.'
} finally {
  Remove-Item -Recurse -Force $stageDir -ErrorAction SilentlyContinue
}
