$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [Console]::OutputEncoding
$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $HOME '.dsh' }
$stateDir = Join-Path $dshHome 'obsidian-web'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$log = Join-Path $stateDir 'web.log'
$err = Join-Path $stateDir 'web.err.log'
$url = ''

Write-Host '== DSH Web installer =='
Write-Host 'PROGRESS 2 准备安装环境'

Write-Host 'PROGRESS 4 检查 npm / nvm 配置'
# Process-local configuration; do not rewrite the user's npm settings.
$env:npm_config_fetch_retries = '1'
$env:npm_config_fetch_timeout = '15000'
function Invoke-NpmInstall {
  $registry = if ($env:DSH_NPM_REGISTRY) { $env:DSH_NPM_REGISTRY } else { 'https://registry.npmmirror.com/' }
  & npm @args "--registry=$registry"
  if ($LASTEXITCODE -ne 0) { & npm @args '--registry=https://registry.npmjs.org/' }
  if ($LASTEXITCODE -ne 0) { throw 'npm installation failed on both registries' }
}

# 2. ensure npm global bin is on PATH
$npmBin = (npm config get prefix)
if ($env:Path -notlike "*$npmBin*") { $env:Path = "$npmBin;$env:Path" }

Write-Host 'PROGRESS 8 安装 DSH CLI / pnpm（首次可能较慢）'
# 3. install DSH CLI + pnpm if missing
if ((-not (Get-Command dsh -ErrorAction SilentlyContinue)) -or ($env:DSH_UPDATE -eq '1')) {
  Write-Host 'Installing/updating @deepseek-ai/dsh and pnpm...'
  Invoke-NpmInstall install -g --no-audit --no-fund --prefer-offline `
    --allow-scripts=pnpm,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs `
    @deepseek-ai/dsh@latest pnpm
}
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  Invoke-NpmInstall install -g --no-audit --no-fund --prefer-offline --allow-scripts=pnpm pnpm
}
Write-Host 'PROGRESS 45 DSH CLI 已就绪'

Write-Host 'PROGRESS 50 安装 ModularOB Connectors'
# Install the bundled package without a network request, or use npm registries.
$webPackage = Join-Path $dshHome 'profiles\web\package.json'
if ($env:DSH_CONNECTOR_TARBALL -and (Test-Path $env:DSH_CONNECTOR_TARBALL)) {
  & dsh plugin --profile web add $env:DSH_CONNECTOR_TARBALL --loglevel=error
} else {
  $registry = if ($env:DSH_NPM_REGISTRY) { $env:DSH_NPM_REGISTRY } else { 'https://registry.npmmirror.com/' }
  & dsh plugin --profile web add modularob-connectors@0.6.9 "--registry=$registry" --loglevel=error
  if ($LASTEXITCODE -ne 0) {
    & dsh plugin --profile web add modularob-connectors@0.6.9 --registry=https://registry.npmjs.org/ --loglevel=error
  }
}
if ($LASTEXITCODE -ne 0) { throw 'Connector installation failed; existing plugin preserved' }
if (Select-String -Path $webPackage -Pattern '"@local/dsh-obsidian-connector"' -Quiet -ErrorAction SilentlyContinue) {
  & dsh plugin --profile web remove @local/dsh-obsidian-connector
  if ($LASTEXITCODE -ne 0) { throw 'Could not retire the legacy connector' }
}
Write-Host 'PROGRESS 70 ModularOB 已安装'

Write-Host 'PROGRESS 75 启动 DSH Web'
# Let DSH bind an OS-assigned port; leave other processes running.
Remove-Item (Join-Path $stateDir 'url') -ErrorAction SilentlyContinue
Remove-Item $log, $err -ErrorAction SilentlyContinue
$dsh = (Get-Command dsh).Source
# dsh is usually dsh.cmd; launch it through cmd.exe for reliable redirection.
$cmdLine = '/c ""' + $dsh + '" web --host 127.0.0.1 --port 0 --no-open"'
$serverProcess = Start-Process -FilePath 'cmd.exe' -ArgumentList $cmdLine `
  -RedirectStandardOutput $log -RedirectStandardError $err -WindowStyle Hidden -PassThru
Set-Content -Path (Join-Path $stateDir 'pid') -Value $serverProcess.Id

for ($i = 0; $i -lt 60; $i++) {
  if (Test-Path $log) {
    $m = Select-String -Path $log -Pattern 'http://127\.0\.0\.1:\d+/\?token=\S+' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($m) { $url = $m.Matches[0].Value; break }
  }
  Start-Sleep -Milliseconds 500
}

if (-not $url) {
  Write-Error 'No token URL found'
  if (Test-Path $log) { Get-Content $log }
  exit 1
}
Set-Content -Path (Join-Path $stateDir 'url') -Value $url
Write-Host "URL: $url"
Write-Host 'PROGRESS 90 已获取 token URL'

Write-Host 'PROGRESS 95 打开 Obsidian Web Viewer'
# 6. open in Obsidian Web Viewer
$obs = Get-Command obsidian -ErrorAction SilentlyContinue
$opened = $false
if ($obs) {
  & $obs.Source web "url=$url" newtab
  if ($LASTEXITCODE -eq 0) { $opened = $true }
}
if (-not $opened) {
  Start-Process $url
}

Write-Host 'PROGRESS 100 完成'
Write-Host 'Done.'
