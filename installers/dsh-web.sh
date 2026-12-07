#!/bin/sh
set -eu

# Obsidian launched from Finder may not inherit nvm/homebrew PATH.
if ! command -v npm >/dev/null 2>&1; then
  for d in "$HOME/.nvm/versions/node"/*/bin /opt/homebrew/bin /usr/local/bin; do
    if [ -x "$d/npm" ]; then PATH="$d:$PATH"; break; fi
  done
fi
export PATH

VAULT="${DSH_VAULT_PATH:-$(pwd)}"
STATE_DIR="${DSH_HOME:-$HOME/.dsh}/obsidian-web"
mkdir -p "$STATE_DIR"
LOG="$STATE_DIR/web.log"
URL=""

echo "== DSH Web installer =="
echo "vault: $VAULT"
echo "PROGRESS 2 准备安装环境"

echo "PROGRESS 4 检查 npm / nvm 配置"
# Keep registry and retry settings local to this installer process.
export PATH="$HOME/.npm-global/bin:$PATH"
export npm_config_fetch_retries=1 npm_config_fetch_timeout=15000
npm_official() {
  npm "$@" --registry=https://registry.npmjs.org/ --prefer-online
}

echo "PROGRESS 8 安装 DSH CLI / pnpm（首次可能较慢）"
# 2. install/update DSH CLI + pnpm
if ! command -v dsh >/dev/null 2>&1 || ! dsh --version >/dev/null 2>&1 || [ "${DSH_UPDATE:-0}" = "1" ]; then
  echo "Installing/updating @deepseek-ai/dsh and pnpm..."
  npm_official install -g --prefix "$HOME/.npm-global" \
    --no-audit --no-fund \
    --allow-scripts=pnpm,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs \
    @deepseek-ai/dsh@latest pnpm
fi
# This flag is supported starting with pnpm 12.23; keep the global tool current.
if ! command -v pnpm >/dev/null 2>&1 || ! node -e '
const v=process.argv[1].split(".").map(Number);
process.exit(v[0]>12 || v[0]===12 && v[1]>=23 ? 0 : 1);
' "$(pnpm --version)"; then
  npm_official install -g --prefix "$HOME/.npm-global" \
    --no-audit --no-fund --allow-scripts=pnpm pnpm@latest
fi

echo "PROGRESS 45 DSH CLI 已就绪"
export PATH="$HOME/.npm-global/bin:$PATH"
for rc in "$HOME/.zshrc" "$HOME/.bashrc"; do
  if [ -f "$rc" ] && ! grep -q 'npm-global/bin' "$rc" 2>/dev/null; then
    echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> "$rc"
  fi
done

echo "PROGRESS 50 安装 ModularOB Connectors"
# Resolve official latest once, then install and verify that exact version.
CONNECTOR_VERSION=$(npm_official view modularob-connectors@latest version --json | node -e '
let text=""; process.stdin.on("data",chunk=>text+=chunk); process.stdin.on("end",()=>{
  const version=JSON.parse(text);
  if (typeof version!=="string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw Error("npm latest must be a stable version");
  process.stdout.write(version);
});')
dsh plugin --profile web add "modularob-connectors@$CONNECTOR_VERSION" --save-exact \
  --registry=https://registry.npmjs.org/ --minimum-release-age-exclude=modularob-connectors
node -e '
const fs=require("node:fs");
const installed=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
if (installed.name!=="modularob-connectors" || installed.version!==process.argv[2]) throw Error("Connector installation version mismatch");
' "${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/modularob-connectors/package.json" "$CONNECTOR_VERSION"
echo "Installed ModularOB $CONNECTOR_VERSION from npm official"
# Only retire the legacy name after the replacement installed successfully.
if grep -q '"@local/dsh-obsidian-connector"' "${DSH_HOME:-$HOME/.dsh}/profiles/web/package.json" 2>/dev/null; then
  dsh plugin --profile web remove @local/dsh-obsidian-connector
fi
echo "PROGRESS 70 ModularOB 已安装"

echo "PROGRESS 75 启动 DSH Web"
# Reuse only the authenticated saved 30890 service. Never stop another process.
REUSE_SCRIPT=$(cat <<'NODE'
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
NODE
)
URL=$(node -e "$REUSE_SCRIPT" "$STATE_DIR")
if [ -z "$URL" ]; then
: > "$LOG"
nohup dsh web --host 127.0.0.1 --port 30890 --no-open > "$LOG" 2>&1 &
WEB_PID=$!

i=0
while [ "$i" -lt 60 ]; do
  URL=$(grep -oE 'http://127\.0\.0\.1:30890/\?token=[^[:space:]]+' "$LOG" 2>/dev/null | head -1 || true)
  [ -n "$URL" ] && break
  if grep -q 'EADDRINUSE' "$LOG" 2>/dev/null; then break; fi
  i=$((i + 1))
  sleep 0.5
done

if [ -z "$URL" ]; then
  echo "ERROR: 无法启动固定端口 30890；如已被其他程序占用，请先关闭占用程序后重试。"
  tail -n 30 "$LOG" || true
  exit 1
fi
printf '%s\n' "$WEB_PID" > "$STATE_DIR/pid"
else
  echo "Reusing authenticated DSH Web on 30890"
fi
printf '%s\n' "$URL" > "$STATE_DIR/url"
echo "URL: $URL"
echo "PROGRESS 90 已获取 token URL"

echo "PROGRESS 95 打开 Obsidian Web Viewer"
# 5. open token URL in Obsidian Web Viewer through Obsidian CLI
OBS=""
if command -v obsidian >/dev/null 2>&1; then
  OBS=$(command -v obsidian)
elif [ -x /usr/local/bin/obsidian ]; then
  OBS=/usr/local/bin/obsidian
elif [ -x "$HOME/.local/bin/obsidian" ]; then
  OBS="$HOME/.local/bin/obsidian"
fi

opened=0
if [ -n "$OBS" ]; then
  if "$OBS" web url="$URL" newtab; then opened=1; fi
fi
if [ "$opened" -eq 0 ]; then
  if command -v open >/dev/null 2>&1; then
    open "$URL" || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" || true
  else
    echo "Open this URL manually: $URL"
  fi
fi

echo "PROGRESS 100 完成"
echo "Done."
