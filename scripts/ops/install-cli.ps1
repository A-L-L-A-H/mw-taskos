[CmdletBinding()]
param(
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$binSource = Join-Path $repoRoot ".bin\plan-taskos.exe"
$installDir = Join-Path $env:USERPROFILE ".local\bin"
$installTarget = Join-Path $installDir "plan-taskos.exe"

if ($DryRun) {
  Write-Output "[DRY-RUN] Would compile $binSource and install to $installTarget"
  exit 0
}

Push-Location $repoRoot
try {
  bun run build:bin
  if ($LASTEXITCODE -ne 0) {
    throw "bun run build:bin failed with exit code $LASTEXITCODE"
  }
} finally {
  Pop-Location
}

if (-not (Test-Path $installDir)) {
  New-Item -ItemType Directory -Path $installDir -Force | Out-Null
}

Copy-Item -Path $binSource -Destination $installTarget -Force

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$pathParts = if ($userPath) { $userPath.Split(";") | Where-Object { $_ -ne "" } } else { @() }
if (-not ($pathParts -contains $installDir)) {
  $nextPath = (@($pathParts + $installDir) -join ";")
  [Environment]::SetEnvironmentVariable("Path", $nextPath, "User")
  $env:Path = "$env:Path;$installDir"
}

& $installTarget --help | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw "Installed binary verification failed ($LASTEXITCODE)"
}

$skillSource = Join-Path $repoRoot "skill"
$skillTargets = @(
  (Join-Path $env:USERPROFILE ".gemini\config\skills\plan-taskos"),
  (Join-Path $env:USERPROFILE ".agents\skills\plan-taskos"),
  (Join-Path $env:USERPROFILE ".kiro\skills\plan-taskos"),
  (Join-Path $env:USERPROFILE ".claude\skills\plan-taskos"),
  (Join-Path $env:USERPROFILE ".codex\skills\plan-taskos")
)
foreach ($dest in $skillTargets) {
  if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
  New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
  Copy-Item -Path $skillSource -Destination $dest -Recurse -Force
}

& $installTarget setup --no-start --repo (Split-Path -Parent $repoRoot) | Out-Null

Write-Output "Installed plan-taskos binary at $installTarget and synced global agent skills + steering"
