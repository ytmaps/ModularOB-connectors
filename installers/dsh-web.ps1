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
# The CLI Commander plan pins a system node.exe and npm's validated JS entry.
# Arguments stay an array; npm.cmd and cmd.exe never parse these npm paths.
if ($env:DSH_INSTALL_TRANSACTION -eq '1' -and (-not $env:DSH_NODE_EXECUTABLE -or -not $env:DSH_NPM_CLI_JS -or -not $env:DSH_NPM_PREFIX)) { throw 'Missing verified npm installation plan; run preflight again' }
$npmCommand = $env:DSH_NPM_EXECUTABLE
function Invoke-Npm {
  if ($env:DSH_NODE_EXECUTABLE -and $env:DSH_NPM_CLI_JS) {
    & $env:DSH_NODE_EXECUTABLE $env:DSH_NPM_CLI_JS @args
  } else {
    # Compatibility for standalone scripts; CLI Commander always supplies a plan.
    if (-not $npmCommand) {
      $npmInfo = Get-Command npm.cmd -ErrorAction Stop
      $script:npmCommand = if ($npmInfo.Source) { $npmInfo.Source } else { $npmInfo.Name }
    }
    & $npmCommand @args
  }
}
function Invoke-NpmInstall {
  $installArguments = @($args) + @('--registry=https://registry.npmjs.org/', '--prefer-online')
  Write-Host ('RUN npm ' + ($installArguments -join ' '))
  Invoke-Npm @installArguments
  if ($LASTEXITCODE -ne 0) { throw "npm.cmd installation failed (exit $LASTEXITCODE); see the npm output above" }
}

# 2. ensure npm global bin is on PATH
$npmBin = $env:DSH_NPM_PREFIX
if (-not $npmBin) {
  $npmBin = (Invoke-Npm config get prefix | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { throw "npm config get prefix failed (exit $LASTEXITCODE)" }
}
if (-not $npmBin -or -not [IO.Path]::IsPathRooted($npmBin)) { throw 'Could not determine npm global prefix' }
$env:Path = "$env:DSH_NODE_DIR;$npmBin;$env:Path"
$nodeVersion = (& node --version | Out-String).Trim() -replace '^v',''
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^\d+\.\d+\.\d+$' -or [version]$nodeVersion -lt [version]'24.9.0') { throw '需要系统 Node.js >=24.9.0，请更新 Node.js 并重启 Obsidian。' }
function Read-NpmVersion($spec) {
  $text = Invoke-Npm view $spec version --json --prefer-online --registry=https://registry.npmjs.org/
  if ($LASTEXITCODE -ne 0) { throw "Could not read npm official $spec" }
  $v = ($text | Out-String | ConvertFrom-Json)
  if ($v -isnot [string] -or $v -notmatch '^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$') { throw 'Invalid npm version' }
  return $v
}
$dshVersion = if ($env:DSH_TARGET_CLI_VERSION) { $env:DSH_TARGET_CLI_VERSION } else { Read-NpmVersion '@deepseek-ai/dsh@latest' }
$pnpmTarget = if ($env:DSH_TARGET_PNPM_VERSION) { $env:DSH_TARGET_PNPM_VERSION } else { Read-NpmVersion 'pnpm@latest' }
$engineJson = Invoke-Npm view "@deepseek-ai/dsh@$dshVersion" engines.node --json --prefer-online --registry=https://registry.npmjs.org/
if ($LASTEXITCODE -ne 0) { throw 'Could not verify DSH Node requirement' }
$engine = ($engineJson | Out-String | ConvertFrom-Json)
if ($engine -notmatch '^>=\s*(\d+(?:\.\d+){0,2})$') { throw 'Cannot verify DSH Node requirement' }
$minimum = (($Matches[1] -split '\.') + @('0','0'))[0..2] -join '.'
if ([version]$nodeVersion -lt [version]$minimum) { throw "Node.js $nodeVersion does not meet DSH requirement $engine" }
$dshCommand = if ($env:DSH_CLI_EXECUTABLE) { $env:DSH_CLI_EXECUTABLE } else { Join-Path $npmBin 'dsh.cmd' }

Write-Host 'PROGRESS 8 安装 DSH CLI / pnpm（首次可能较慢）'
# 3. install DSH CLI + pnpm if missing
$dshReady = $false
if (Get-Command $dshCommand -ErrorAction SilentlyContinue) {
  $installedDshVersion = (& $dshCommand --version | Out-String).Trim()
  $dshReady = $LASTEXITCODE -eq 0 -and $installedDshVersion -eq $dshVersion
}
if ((-not $dshReady) -or ($env:DSH_UPDATE -eq '1')) {
  if ($env:DSH_REUSE_TOOLS -eq '1') { throw 'DSH CLI changed after preflight; retry the checks' }
  Write-Host 'Installing/updating @deepseek-ai/dsh and pnpm...'
  Invoke-NpmInstall install -g --no-audit --no-fund `
    '--allow-scripts=pnpm,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs' `
    "@deepseek-ai/dsh@$dshVersion" "pnpm@$pnpmTarget"
}
$pnpmReady = $false
function Resolve-PnpmCommand {
  foreach ($candidate in @($env:DSH_PNPM_EXECUTABLE, (Join-Path $npmBin 'pnpm.cmd'), 'pnpm.cmd', 'pnpm')) {
    if (-not $candidate) { continue }
    $info = Get-Command $candidate -ErrorAction SilentlyContinue
    if ($info) { if ($info.Source) { return $info.Source } else { return $info.Name } }
  }
  return ''
}
$pnpmCommand = Resolve-PnpmCommand
if ($pnpmCommand) {
  $pnpmVersion = (& $pnpmCommand --version | Out-String).Trim()
  $pnpmParts = $pnpmVersion -split '\.'
  $pnpmReady = $pnpmVersion -match '^\d+\.\d+\.\d+$' -and (([int]$pnpmParts[0] -gt 12) -or (([int]$pnpmParts[0] -eq 12) -and ([int]$pnpmParts[1] -ge 23)))
}
if (-not $pnpmReady) {
  if ($env:DSH_REUSE_TOOLS -eq '1') { throw 'pnpm changed after preflight; retry the checks' }
  Invoke-NpmInstall install -g --no-audit --no-fund --allow-scripts=pnpm "pnpm@$pnpmTarget"
  $pnpmCommand = Resolve-PnpmCommand
}
$installedDshVersion = (& $dshCommand --version | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $installedDshVersion -ne $dshVersion) { throw 'DSH CLI installation version mismatch' }
$verifiedPnpm = (& $pnpmCommand --version | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $verifiedPnpm -notmatch '^\d+\.\d+\.\d+$' -or [version]$verifiedPnpm -lt [version]'12.23.0') { throw 'pnpm installation verification failed' }
Write-Host 'PROGRESS 45 DSH CLI 已就绪'
if ([IO.Path]::IsPathRooted($pnpmCommand)) { $env:Path = "$(Split-Path $pnpmCommand);$env:Path" }

Write-Host 'PROGRESS 50 安装 ModularOB Connectors'
# Resolve official latest once, then install and verify that exact version.
$webPackage = Join-Path $dshHome 'profiles\web\package.json'
$connectorVersion = if ($env:DSH_TARGET_CONNECTOR_VERSION) { $env:DSH_TARGET_CONNECTOR_VERSION } else { Read-NpmVersion 'modularob-connectors@latest' }
if ($connectorVersion -isnot [string] -or $connectorVersion -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw 'npm latest must be a stable version' }
& $dshCommand plugin --profile web add "modularob-connectors@$connectorVersion" --save-exact --registry=https://registry.npmjs.org/ --minimum-release-age-exclude=modularob-connectors
if ($LASTEXITCODE -ne 0) { throw 'Connector installation failed; existing plugin preserved' }
$installed = Get-Content -Raw (Join-Path $dshHome 'profiles\web\node_modules\modularob-connectors\package.json') | ConvertFrom-Json
if ($installed.name -ne 'modularob-connectors' -or $installed.version -ne $connectorVersion) { throw 'Connector installation version mismatch' }
# Persist before any later pnpm operation (including retiring the legacy name).
$policyScript = @'
const PNPM_POLICY_B64 = "Ly8gS2VlcCB0aGlzIGNvbm5lY3RvcidzIG5wbSByZWxlYXNlLWFnZSBleGVtcHRpb24gaW4gaXRzIG93biBEU0ggcHJvZmlsZS4KY29uc3QgZnMgPSByZXF1aXJlKCdub2RlOmZzJyk7CmNvbnN0IHBhdGggPSByZXF1aXJlKCdub2RlOnBhdGgnKTsKY29uc3QgY3J5cHRvID0gcmVxdWlyZSgnbm9kZTpjcnlwdG8nKTsKY29uc3QgUEFDS0FHRSA9ICdtb2R1bGFyb2ItY29ubmVjdG9ycyc7CgpmdW5jdGlvbiBlbnN1cmVQcm9maWxlUG9saWN5KHByb2ZpbGVEaXIsIHsgeWFtbEZpbGUgPSBwYXRoLmpvaW4oX19kaXJuYW1lLCAndmVuZG9yL3lhbWwvZGlzdC9pbmRleC5qcycpIH0gPSB7fSkgewogIGlmICghcHJvZmlsZURpciB8fCAhcGF0aC5pc0Fic29sdXRlKHByb2ZpbGVEaXIpKSB0aHJvdyBFcnJvcignQSByZXNvbHZlZCBEU0ggcHJvZmlsZSBkaXJlY3RvcnkgaXMgcmVxdWlyZWQuJyk7CiAgLy8gQSBkZXZlbG9wbWVudCBsaW5rLCB0YXJiYWxsLCB1bnJlbGF0ZWQgZGlyZWN0b3J5IG9yIHN0YWxlIGRlcGVuZGVuY3kgaXMgbm90IGFuIG5wbSBpbnN0YWxsLgogIHRyeSB7CiAgICBjb25zdCBtYW5pZmVzdCA9IEpTT04ucGFyc2UoZnMucmVhZEZpbGVTeW5jKHBhdGguam9pbihwcm9maWxlRGlyLCAncGFja2FnZS5qc29uJyksICd1dGY4JykpOwogICAgY29uc3Qgc3BlYyA9IG1hbmlmZXN0LmRlcGVuZGVuY2llcz8uW1BBQ0tBR0VdOwogICAgY29uc3QgaW5zdGFsbGVkID0gSlNPTi5wYXJzZShmcy5yZWFkRmlsZVN5bmMocGF0aC5qb2luKHByb2ZpbGVEaXIsICdub2RlX21vZHVsZXMnLCBQQUNLQUdFLCAncGFja2FnZS5qc29uJyksICd1dGY4JykpOwogICAgaWYgKHR5cGVvZiBzcGVjICE9PSAnc3RyaW5nJyB8fCAhL14oPzpsYXRlc3R8XCp8W35eXT9cZFteXHNdKikkLy50ZXN0KHNwZWMpIHx8IGluc3RhbGxlZC5uYW1lICE9PSBQQUNLQUdFKSByZXR1cm4geyBjaGFuZ2VkOiBmYWxzZSB9OwogIH0gY2F0Y2ggKGVycm9yKSB7CiAgICBpZiAoZXJyb3IuY29kZSA9PT0gJ0VOT0VOVCcpIHJldHVybiB7IGNoYW5nZWQ6IGZhbHNlIH07CiAgICB0aHJvdyBlcnJvcjsKICB9CiAgY29uc3QgWUFNTCA9IHJlcXVpcmUoeWFtbEZpbGUpOwogIGNvbnN0IGZpbGUgPSBwYXRoLmpvaW4ocHJvZmlsZURpciwgJ3BucG0td29ya3NwYWNlLnlhbWwnKTsKICBsZXQgb3JpZ2luYWwgPSAnJywgcHJlc2VudCA9IGZhbHNlLCBtb2RlID0gMG82MDA7CiAgdHJ5IHsKICAgIGNvbnN0IHN0YXQgPSBmcy5sc3RhdFN5bmMoZmlsZSk7CiAgICBpZiAoIXN0YXQuaXNGaWxlKCkpIHRocm93IEVycm9yKCdwbnBtLXdvcmtzcGFjZS55YW1sIG11c3QgYmUgYSByZWd1bGFyIGZpbGUuJyk7CiAgICBvcmlnaW5hbCA9IGZzLnJlYWRGaWxlU3luYyhmaWxlLCAndXRmOCcpOyBwcmVzZW50ID0gdHJ1ZTsgbW9kZSA9IHN0YXQubW9kZSAmIDBvNzc3OwogIH0gY2F0Y2ggKGVycm9yKSB7IGlmIChlcnJvci5jb2RlICE9PSAnRU5PRU5UJykgdGhyb3cgZXJyb3I7IH0KICBjb25zdCBkb2MgPSBZQU1MLnBhcnNlRG9jdW1lbnQob3JpZ2luYWwpOwogIGlmIChkb2MuZXJyb3JzLmxlbmd0aCkgdGhyb3cgRXJyb3IoYENhbm5vdCB1cGRhdGUgcG5wbSBwb2xpY3k6ICR7ZG9jLmVycm9yc1swXS5tZXNzYWdlfWApOwogIGlmIChkb2MuY29udGVudHMgPT09IG51bGwpIGRvYy5jb250ZW50cyA9IGRvYy5jcmVhdGVOb2RlKHt9KTsKICBpZiAoIVlBTUwuaXNNYXAoZG9jLmNvbnRlbnRzKSkgdGhyb3cgRXJyb3IoJ3BucG0td29ya3NwYWNlLnlhbWwgbXVzdCBjb250YWluIGEgbWFwcGluZy4nKTsKICBsZXQgZW50cmllcyA9IGRvYy5nZXQoJ21pbmltdW1SZWxlYXNlQWdlRXhjbHVkZScsIHRydWUpOwogIGlmIChlbnRyaWVzID09PSB1bmRlZmluZWQpIHsKICAgIGVudHJpZXMgPSBkb2MuY3JlYXRlTm9kZShbXSk7CiAgICBkb2Muc2V0KCdtaW5pbXVtUmVsZWFzZUFnZUV4Y2x1ZGUnLCBlbnRyaWVzKTsKICB9CiAgaWYgKCFZQU1MLmlzU2VxKGVudHJpZXMpIHx8IGVudHJpZXMuaXRlbXMuc29tZShpdGVtID0+ICFZQU1MLmlzU2NhbGFyKGl0ZW0pIHx8IHR5cGVvZiBpdGVtLnZhbHVlICE9PSAnc3RyaW5nJykpIHsKICAgIHRocm93IEVycm9yKCdtaW5pbXVtUmVsZWFzZUFnZUV4Y2x1ZGUgbXVzdCBiZSBhIGxpc3Qgb2YgcGFja2FnZSBzcGVjaWZpY2F0aW9ucy4nKTsKICB9CiAgaWYgKGVudHJpZXMuaXRlbXMuc29tZShpdGVtID0+IGl0ZW0udmFsdWUgPT09IFBBQ0tBR0UpKSByZXR1cm4geyBjaGFuZ2VkOiBmYWxzZSwgZmlsZSB9OwogIGVudHJpZXMuYWRkKFBBQ0tBR0UpOwogIGxldCBuZXh0ID0gZG9jLnRvU3RyaW5nKCk7CiAgaWYgKG9yaWdpbmFsLmluY2x1ZGVzKCdcclxuJykpIG5leHQgPSBuZXh0LnJlcGxhY2UoL1xuL2csICdcclxuJyk7CiAgaWYgKG9yaWdpbmFsLnN0YXJ0c1dpdGgoJ1x1RkVGRicpKSBuZXh0ID0gJ1x1RkVGRicgKyBuZXh0OwogIGNvbnN0IHRlbXBvcmFyeSA9IGZpbGUgKyAnLm1vZHVsYXJvYi0nICsgY3J5cHRvLnJhbmRvbVVVSUQoKSArICcudG1wJzsKICB0cnkgewogICAgZnMud3JpdGVGaWxlU3luYyh0ZW1wb3JhcnksIG5leHQsIHsgZmxhZzogJ3d4JywgbW9kZSB9KTsKICAgIC8vIFJlZnVzZSBhbiBpbnRlcnZlbmluZyBlZGl0IHJhdGhlciB0aGFuIG92ZXJ3cml0ZSBhbm90aGVyIHBhY2thZ2UgbWFuYWdlcidzIHNldHRpbmdzLgogICAgbGV0IGN1cnJlbnQ7CiAgICB0cnkgeyBjdXJyZW50ID0gZnMucmVhZEZpbGVTeW5jKGZpbGUsICd1dGY4Jyk7IH0gY2F0Y2ggKGVycm9yKSB7IGlmIChlcnJvci5jb2RlICE9PSAnRU5PRU5UJykgdGhyb3cgZXJyb3I7IH0KICAgIGlmIChwcmVzZW50ID8gY3VycmVudCAhPT0gb3JpZ2luYWwgOiBjdXJyZW50ICE9PSB1bmRlZmluZWQpIHRocm93IEVycm9yKCdwbnBtIHBvbGljeSBjaGFuZ2VkIGNvbmN1cnJlbnRseTsgcmV0cnkgdGhlIG9wZXJhdGlvbi4nKTsKICAgIGZzLnJlbmFtZVN5bmModGVtcG9yYXJ5LCBmaWxlKTsKICB9IGZpbmFsbHkgeyBmcy5ybVN5bmModGVtcG9yYXJ5LCB7IGZvcmNlOiB0cnVlIH0pOyB9CiAgcmV0dXJuIHsgY2hhbmdlZDogdHJ1ZSwgZmlsZSB9Owp9Cm1vZHVsZS5leHBvcnRzID0geyBlbnN1cmVQcm9maWxlUG9saWN5IH07Cg==";
const policyModule = {exports:{}};
new Function("require", "module", "exports", Buffer.from(PNPM_POLICY_B64, "base64").toString())(require, policyModule, policyModule.exports);
const profile = process.argv[2], path = require("node:path");
policyModule.exports.ensureProfilePolicy(profile, {yamlFile: path.join(profile, "node_modules/modularob-connectors/lib/vendor/yaml/dist/index.js")});
'@
$policyScript | & node - (Join-Path $dshHome 'profiles\web')
if ($LASTEXITCODE -ne 0) { throw 'Could not save the connector release-age policy' }
Write-Host "Installed ModularOB $connectorVersion from npm official"
if (Select-String -Path $webPackage -Pattern '"@local/dsh-obsidian-connector"' -Quiet -ErrorAction SilentlyContinue) {
  & $dshCommand plugin --profile web remove @local/dsh-obsidian-connector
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
$dsh = (Get-Command $dshCommand).Source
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
if ($env:DSH_INSTALL_RUN_ID) {
  $result = @{runId=$env:DSH_INSTALL_RUN_ID;connectorVersion=$connectorVersion;dshVersion=$dshVersion;port=30890}
  Write-Output ('DSH_INSTALL_RESULT ' + ($result | ConvertTo-Json -Compress))
}
Write-Host 'Done.'
