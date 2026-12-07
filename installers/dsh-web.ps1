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
  & npm @args '--registry=https://registry.npmjs.org/' '--prefer-online'
  if ($LASTEXITCODE -ne 0) { throw 'npm official installation failed' }
}

# 2. ensure npm global bin is on PATH
$npmBin = (npm config get prefix)
if ($env:Path -notlike "*$npmBin*") { $env:Path = "$npmBin;$env:Path" }

Write-Host 'PROGRESS 8 安装 DSH CLI / pnpm（首次可能较慢）'
# 3. install DSH CLI + pnpm if missing
$dshReady = $false
if (Get-Command dsh -ErrorAction SilentlyContinue) {
  & dsh --version *> $null
  $dshReady = $LASTEXITCODE -eq 0
}
if ((-not $dshReady) -or ($env:DSH_UPDATE -eq '1')) {
  Write-Host 'Installing/updating @deepseek-ai/dsh and pnpm...'
  Invoke-NpmInstall install -g --no-audit --no-fund `
    --allow-scripts=pnpm,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs `
    @deepseek-ai/dsh@latest pnpm
}
$pnpmReady = $false
if (Get-Command pnpm -ErrorAction SilentlyContinue) {
  $pnpmVersion = (& pnpm --version | Out-String).Trim()
  $pnpmParts = $pnpmVersion -split '\.'
  $pnpmReady = $pnpmVersion -match '^\d+\.\d+\.\d+$' -and (([int]$pnpmParts[0] -gt 12) -or (([int]$pnpmParts[0] -eq 12) -and ([int]$pnpmParts[1] -ge 23)))
}
if (-not $pnpmReady) {
  Invoke-NpmInstall install -g --no-audit --no-fund --allow-scripts=pnpm pnpm@latest
}
Write-Host 'PROGRESS 45 DSH CLI 已就绪'

Write-Host 'PROGRESS 50 安装 ModularOB Connectors'
# Resolve official latest once, then install and verify that exact version.
$webPackage = Join-Path $dshHome 'profiles\web\package.json'
$versionJson = & npm view modularob-connectors@latest version --json --prefer-online --registry=https://registry.npmjs.org/
if ($LASTEXITCODE -ne 0) { throw 'Could not read npm official latest' }
$connectorVersion = ($versionJson | Out-String | ConvertFrom-Json)
if ($connectorVersion -isnot [string] -or $connectorVersion -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw 'npm latest must be a stable version' }
& dsh plugin --profile web add "modularob-connectors@$connectorVersion" --save-exact --registry=https://registry.npmjs.org/ --minimum-release-age-exclude=modularob-connectors
if ($LASTEXITCODE -ne 0) { throw 'Connector installation failed; existing plugin preserved' }
$installed = Get-Content -Raw (Join-Path $dshHome 'profiles\web\node_modules\modularob-connectors\package.json') | ConvertFrom-Json
if ($installed.name -ne 'modularob-connectors' -or $installed.version -ne $connectorVersion) { throw 'Connector installation version mismatch' }
Write-Host "Installed ModularOB $connectorVersion from npm official"
if (Select-String -Path $webPackage -Pattern '"@local/dsh-obsidian-connector"' -Quiet -ErrorAction SilentlyContinue) {
  & dsh plugin --profile web remove @local/dsh-obsidian-connector
  if ($LASTEXITCODE -ne 0) { throw 'Could not retire the legacy connector' }
}
Write-Host 'PROGRESS 70 ModularOB 已安装'

Write-Host 'PROGRESS 75 启动 DSH Web'
# Reuse only the authenticated saved 30890 service. Leave other processes running.
$reuseScript = @'
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
let url;
try { url = new URL(fs.readFileSync(path.join(process.argv[1], 'url'), 'utf8').trim()); } catch { process.exit(0); }
if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== '30890' || url.pathname !== '/' ||
    url.username || url.password || url.hash || url.searchParams.getAll('token').length !== 1 || !url.searchParams.get('token')) process.exit(0);
const request = http.get(url, response => {
  const cookies = response.headers['set-cookie'] || [];
  if (response.statusCode === 303 && response.headers.location === './' && cookies.some(c => c.startsWith('dsh-auth-'))) process.stdout.write(url.href);
  response.resume();
});
request.setTimeout(1500, () => request.destroy());
request.on('error', () => {});
'@
$url = (& node -e $reuseScript $stateDir | Out-String).Trim()
if (-not $url) {
Remove-Item $log, $err -ErrorAction SilentlyContinue
$dsh = (Get-Command dsh).Source
# dsh is usually dsh.cmd; launch it through cmd.exe for reliable redirection.
$cmdLine = '/c ""' + $dsh + '" web --host 127.0.0.1 --port 30890 --no-open"'
$serverProcess = Start-Process -FilePath 'cmd.exe' -ArgumentList $cmdLine `
  -RedirectStandardOutput $log -RedirectStandardError $err -WindowStyle Hidden -PassThru
Write-Host "DSH_INSTALL_PID $($serverProcess.Id)"

for ($i = 0; $i -lt 60; $i++) {
  if (Test-Path $log) {
    $m = Select-String -Path $log -Pattern 'http://127\.0\.0\.1:30890/\?token=\S+' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($m) { $url = $m.Matches[0].Value; break }
  }
  if (Select-String -Path $log,$err -Pattern 'EADDRINUSE' -Quiet -ErrorAction SilentlyContinue) { break }
  Start-Sleep -Milliseconds 500
}

if (-not $url) {
  Write-Error '无法启动固定端口 30890；如已被其他程序占用，请先关闭占用程序后重试。'
  if (Test-Path $log) { Get-Content $log }
  exit 1
}
Set-Content -Path (Join-Path $stateDir 'pid') -Value $serverProcess.Id
} else {
  Write-Host 'Reusing authenticated DSH Web on 30890'
}
Set-Content -Path (Join-Path $stateDir 'url') -Value $url
Write-Host "URL: $url"
Write-Host 'PROGRESS 90 已获取 token URL'

if ($env:DSH_NO_OPEN -ne '1') {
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

}
Write-Host 'PROGRESS 100 完成'
Write-Host 'Done.'
