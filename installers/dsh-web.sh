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
LOG="$HOME/.dsh/dsh-web.log"
URL=""

echo "== DSH Web installer =="
echo "vault: $VAULT"
echo "PROGRESS 2 准备安装环境"

echo "PROGRESS 4 检查 npm / nvm 配置"
# Keep registry and retry settings local to this installer process.
export PATH="$HOME/.npm-global/bin:$PATH"
export npm_config_fetch_retries=1 npm_config_fetch_timeout=15000
npm_with_fallback() {
  npm "$@" --registry="${DSH_NPM_REGISTRY:-https://registry.npmmirror.com/}" ||
    npm "$@" --registry=https://registry.npmjs.org/
}

echo "PROGRESS 8 安装 DSH CLI / pnpm（首次可能较慢）"
# 2. install/update DSH CLI + pnpm
if ! command -v dsh >/dev/null 2>&1 || [ "${DSH_UPDATE:-0}" = "1" ]; then
  echo "Installing/updating @deepseek-ai/dsh and pnpm..."
  npm_with_fallback install -g --prefix "$HOME/.npm-global" \
    --no-audit --no-fund --prefer-offline \
    --allow-scripts=pnpm,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs \
    @deepseek-ai/dsh@latest pnpm
fi
if ! command -v pnpm >/dev/null 2>&1; then
  npm_with_fallback install -g --prefix "$HOME/.npm-global" \
    --no-audit --no-fund --prefer-offline --allow-scripts=pnpm pnpm
fi

echo "PROGRESS 45 DSH CLI 已就绪"
export PATH="$HOME/.npm-global/bin:$PATH"
for rc in "$HOME/.zshrc" "$HOME/.bashrc"; do
  if [ -f "$rc" ] && ! grep -q 'npm-global/bin' "$rc" 2>/dev/null; then
    echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> "$rc"
  fi
done

echo "PROGRESS 50 安装 ModularOB Connectors"
# Install from the bundled release when supplied by CLI Commander. Otherwise
# use npm; never resolve a GitHub repository or run a Git prepare script.
if [ -n "${DSH_CONNECTOR_TARBALL:-}" ] && [ -f "$DSH_CONNECTOR_TARBALL" ]; then
  dsh plugin --profile web add "$DSH_CONNECTOR_TARBALL" --loglevel=error
else
  dsh plugin --profile web add modularob-connectors@0.6.7 --registry="${DSH_NPM_REGISTRY:-https://registry.npmmirror.com/}" --loglevel=error ||
    dsh plugin --profile web add modularob-connectors@0.6.7 --registry=https://registry.npmjs.org/ --loglevel=error
fi
# Only retire the legacy name after the replacement installed successfully.
if grep -q '"@local/dsh-obsidian-connector"' "$HOME/.dsh/profiles/web/package.json" 2>/dev/null; then
  dsh plugin --profile web remove @local/dsh-obsidian-connector
fi
echo "PROGRESS 70 ModularOB 已安装"

echo "PROGRESS 75 启动 DSH Web"
# 4. stop old 3080 server and start a fresh one
if command -v lsof >/dev/null 2>&1; then
  PIDS=$(lsof -tiTCP:3080 -sTCP:LISTEN 2>/dev/null || true)
  if [ -n "$PIDS" ]; then
    kill $PIDS 2>/dev/null || true
    sleep 1
  fi
fi

: > "$LOG"
nohup dsh web --no-open > "$LOG" 2>&1 &
echo $! > "$HOME/.dsh/dsh-web.pid"

i=0
while [ "$i" -lt 60 ]; do
  URL=$(grep -oE 'http://127\.0\.0\.1:[0-9]+/\?token=[^[:space:]]+' "$LOG" 2>/dev/null | head -1 || true)
  [ -n "$URL" ] && break
  i=$((i + 1))
  sleep 0.5
done

if [ -z "$URL" ]; then
  echo "ERROR: no token URL"
  tail -n 30 "$LOG" || true
  exit 1
fi
printf '%s\n' "$URL" > "$HOME/.dsh/dsh-web.url"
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
