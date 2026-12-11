# One-click GitHub publisher for CivicLoop (Pranshu125)
$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RepoDir

$MinGitCmd = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Git.MinGit_Microsoft.Winget.Source_8wekyb3d8bbwe\cmd"
$GhBin = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\GitHub.cli_Microsoft.Winget.Source_8wekyb3d8bbwe\bin"
$env:PATH = "$MinGitCmd;$GhBin;$env:LOCALAPPDATA\Microsoft\WinGet\Links;$env:PATH"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "git not found on PATH."
}
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    throw "gh CLI not found on PATH."
}

$ErrorActionPreference = "Continue"
cmd /c "gh auth status >nul 2>&1"
if ($LASTEXITCODE -ne 0) {
    Write-Host "Signing in to GitHub CLI..." -ForegroundColor Cyan
    $ErrorActionPreference = "Stop"
    gh auth login --web --git-protocol https
}
$ErrorActionPreference = "Stop"

$remoteExists = git remote 2>$null | Select-String -Pattern "^origin$"
if (-not $remoteExists) {
    gh repo create CivicLoop --public --description "CivicLoop: Spatial Liquid Glass platform turning social posts & citizen complaints into routed municipal & contractor action plans with local Ollama AI." --source . --push
} else {
    git push -u origin main
}

Write-Host "`nUploaded CivicLoop cleanly to GitHub!" -ForegroundColor Green
$ErrorActionPreference = "Continue"
gh repo view --web 2>$null
$LASTEXITCODE = 0
