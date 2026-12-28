$ErrorActionPreference = 'Stop'
$MinimumNode = [Version]'22.13.0'
$NodeDownloadUrl = 'https://nodejs.org/en/download'
$InstallerScript = Join-Path $PSScriptRoot 'first-run.mjs'

function Refresh-Path {
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = @($env:Path, $machinePath, $userPath) -join ';'
}

function Get-NodeCandidates {
  Refresh-Path
  $candidates = @()
  $command = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($command) { $candidates += $command.Source }
  if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles 'nodejs\node.exe') }
  if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe') }
  if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe') }
  return $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
}

function Confirm-NodeSignature($candidate) {
  try {
    $signature = Get-AuthenticodeSignature -FilePath $candidate
    $subject = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { '' }
    if ($signature.Status -eq 'Valid' -and $subject -match 'O=(Node\.js Foundation|OpenJS Foundation)(,|$)') { return $true }
    Write-Host "警告：無法確認此 node.exe 的發布者簽章（狀態：$($signature.Status)；簽署者：$subject）：$candidate"
    Write-Host "Warning: could not verify this node.exe publisher signature (status: $($signature.Status); signer: $subject): $candidate"
  } catch {
    Write-Host "警告：無法檢查 node.exe 的發布者簽章：$candidate"
    Write-Host "Warning: could not check the node.exe publisher signature: $candidate"
  }
  $answer = Read-Host '若不是你從 nodejs.org 官方安裝的，請輸入 N 並改裝官方版；仍要使用請輸入 Y / If this was not installed from nodejs.org, enter N and install the official build; enter Y to use it anyway'
  return $answer -match '^[Yy]'
}

function Get-CompatibleNode {
  foreach ($candidate in (Get-NodeCandidates)) {
    if (-not (Confirm-NodeSignature $candidate)) { continue }
    try {
      $versionText = (& $candidate -p 'process.versions.node' 2>$null | Out-String).Trim()
      if ($LASTEXITCODE -eq 0 -and $versionText -match '^\d+\.\d+\.\d+$' -and ([Version]$versionText) -ge $MinimumNode) {
        return $candidate
      }
    } catch { }
  }
  return $null
}

$nodePath = $null
while (-not $nodePath) {
  $nodePath = Get-CompatibleNode
  if ($nodePath) { break }

  Write-Host ''
  Write-Host '需要 Node.js 22.13.0 或更新版本。'
  Write-Host 'Node.js 22.13.0 or newer is required.'
  Write-Host "官方下載頁：$NodeDownloadUrl"
  Write-Host "Official download page: $NodeDownloadUrl"
  Write-Host '即將開啟 Node.js 官方下載頁。請選 Windows Installer (.msi)，依照安裝畫面完成安裝。'
  Write-Host 'Opening the official Node.js download page. Choose the Windows Installer (.msi) and follow the installer.'
  Start-Process $NodeDownloadUrl
  [void](Read-Host '安裝完成後回到此視窗按 Enter，程式會刷新 PATH 並自動重新檢查；若取消安裝，請關閉視窗 / After installing, return here and press Enter to re-check automatically; close this window to cancel')
}

$version = (& $nodePath -p 'process.versions.node').Trim()
Write-Host "使用 Node.js：$version / Using Node.js: $version"
& $nodePath $InstallerScript
exit $LASTEXITCODE
