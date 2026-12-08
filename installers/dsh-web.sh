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
export PATH="${DSH_NODE_DIR:+$DSH_NODE_DIR:}$HOME/.npm-global/bin:$PATH"
export npm_config_fetch_retries=1 npm_config_fetch_timeout=15000
npm_official() {
  npm "$@" --registry=https://registry.npmjs.org/ --prefer-online
}

node -e 'const v=process.versions.node.split(".").map(Number);if(v[0]<24||v[0]===24&&v[1]<9)throw Error("需要系统 Node.js >=24.9.0，请更新 Node.js 后重试");'
read_version() {
  npm_official view "$1" version --json | node -e 'let t="";process.stdin.on("data",c=>t+=c);process.stdin.on("end",()=>{const v=JSON.parse(t);if(typeof v!=="string"||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(v))throw Error("Invalid npm version");process.stdout.write(v)})'
}
DSH_VERSION="${DSH_TARGET_CLI_VERSION:-$(read_version @deepseek-ai/dsh@latest)}"
PNPM_VERSION="${DSH_TARGET_PNPM_VERSION:-$(read_version pnpm@latest)}"
# Standalone runs also verify the target's runtime requirement before installing.
npm_official view "@deepseek-ai/dsh@$DSH_VERSION" engines.node --json | node -e '
let t="";process.stdin.on("data",c=>t+=c);process.stdin.on("end",()=>{const r=JSON.parse(t),m=String(r).match(/^>=\s*(\d+(?:\.\d+){0,2})$/);if(!m)throw Error("Cannot verify DSH Node requirement");const a=process.versions.node.split(".").map(Number),b=[...m[1].split("."),0,0].slice(0,3).map(Number);for(let i=0;i<3;i++){if(a[i]>b[i])return;if(a[i]<b[i])throw Error("Node.js does not meet DSH requirement "+r)}});'
DSH_CMD="${DSH_CLI_EXECUTABLE:-$HOME/.npm-global/bin/dsh}"
echo "PROGRESS 8 安装 DSH CLI / pnpm（首次可能较慢）"
# 2. install/update DSH CLI + pnpm
if [ ! -x "$DSH_CMD" ] || [ "$("$DSH_CMD" --version 2>/dev/null || true)" != "$DSH_VERSION" ] || [ "${DSH_UPDATE:-0}" = "1" ]; then
  [ "${DSH_REUSE_TOOLS:-0}" != '1' ] || { echo 'ERROR: DSH CLI 自检测后发生变化，请重新检测后重试'; exit 1; }
  echo "Installing/updating @deepseek-ai/dsh and pnpm..."
  npm_official install -g --prefix "$HOME/.npm-global" \
    --no-audit --no-fund \
    --allow-scripts=pnpm,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs \
    "@deepseek-ai/dsh@$DSH_VERSION" "pnpm@$PNPM_VERSION"
fi
# Reuse a compatible pnpm; repair must not change an existing profile's store.
PNPM_CMD="${DSH_PNPM_EXECUTABLE:-$(command -v pnpm || true)}"
if [ -z "$PNPM_CMD" ] || ! node -e '
const v=process.argv[1].split(".").map(Number);
process.exit(v[0]>12 || v[0]===12 && v[1]>=23 ? 0 : 1);
' "$("$PNPM_CMD" --version 2>/dev/null || true)"; then
  [ "${DSH_REUSE_TOOLS:-0}" != '1' ] || { echo 'ERROR: pnpm 自检测后发生变化，请重新检测后重试'; exit 1; }
  npm_official install -g --prefix "$HOME/.npm-global" \
    --no-audit --no-fund --allow-scripts=pnpm "pnpm@$PNPM_VERSION"
  PNPM_CMD="$HOME/.npm-global/bin/pnpm"
fi
[ "$("$DSH_CMD" --version)" = "$DSH_VERSION" ] || { echo 'ERROR: DSH CLI 安装后版本验证失败'; exit 1; }
node -e 'const v=process.argv[1].split(".").map(Number);if(v.length!==3||v.some(x=>!Number.isFinite(x))||v[0]<12||v[0]===12&&v[1]<23)throw Error("pnpm installation verification failed");' "$("$PNPM_CMD" --version)"

echo "PROGRESS 45 DSH CLI 已就绪"
export PATH="$(dirname "$PNPM_CMD"):${DSH_NODE_DIR:+$DSH_NODE_DIR:}$HOME/.npm-global/bin:$PATH"

echo "PROGRESS 50 安装 ModularOB Connectors"
# Resolve official latest once, then install and verify that exact version.
CONNECTOR_VERSION="${DSH_TARGET_CONNECTOR_VERSION:-$(npm_official view modularob-connectors@latest version --json | node -e '
let text=""; process.stdin.on("data",chunk=>text+=chunk); process.stdin.on("end",()=>{
  const version=JSON.parse(text);
  if (typeof version!=="string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw Error("npm latest must be a stable version");
  process.stdout.write(version);
});')}"
"$DSH_CMD" plugin --profile web add "modularob-connectors@$CONNECTOR_VERSION" --save-exact \
  --registry=https://registry.npmjs.org/ --minimum-release-age-exclude=modularob-connectors
node -e '
const fs=require("node:fs");
const installed=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
if (installed.name!=="modularob-connectors" || installed.version!==process.argv[2]) throw Error("Connector installation version mismatch");
' "${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/modularob-connectors/package.json" "$CONNECTOR_VERSION"
# Persist before any later pnpm operation (including retiring the legacy name).
node -e '
const PNPM_POLICY_B64 = "Ly8gS2VlcCB0aGlzIGNvbm5lY3RvcidzIG5wbSByZWxlYXNlLWFnZSBleGVtcHRpb24gaW4gaXRzIG93biBEU0ggcHJvZmlsZS4KY29uc3QgZnMgPSByZXF1aXJlKCdub2RlOmZzJyk7CmNvbnN0IHBhdGggPSByZXF1aXJlKCdub2RlOnBhdGgnKTsKY29uc3QgY3J5cHRvID0gcmVxdWlyZSgnbm9kZTpjcnlwdG8nKTsKY29uc3QgUEFDS0FHRSA9ICdtb2R1bGFyb2ItY29ubmVjdG9ycyc7CgpmdW5jdGlvbiBlbnN1cmVQcm9maWxlUG9saWN5KHByb2ZpbGVEaXIsIHsgeWFtbEZpbGUgPSBwYXRoLmpvaW4oX19kaXJuYW1lLCAndmVuZG9yL3lhbWwvZGlzdC9pbmRleC5qcycpIH0gPSB7fSkgewogIGlmICghcHJvZmlsZURpciB8fCAhcGF0aC5pc0Fic29sdXRlKHByb2ZpbGVEaXIpKSB0aHJvdyBFcnJvcignQSByZXNvbHZlZCBEU0ggcHJvZmlsZSBkaXJlY3RvcnkgaXMgcmVxdWlyZWQuJyk7CiAgLy8gQSBkZXZlbG9wbWVudCBsaW5rLCB0YXJiYWxsLCB1bnJlbGF0ZWQgZGlyZWN0b3J5IG9yIHN0YWxlIGRlcGVuZGVuY3kgaXMgbm90IGFuIG5wbSBpbnN0YWxsLgogIHRyeSB7CiAgICBjb25zdCBtYW5pZmVzdCA9IEpTT04ucGFyc2UoZnMucmVhZEZpbGVTeW5jKHBhdGguam9pbihwcm9maWxlRGlyLCAncGFja2FnZS5qc29uJyksICd1dGY4JykpOwogICAgY29uc3Qgc3BlYyA9IG1hbmlmZXN0LmRlcGVuZGVuY2llcz8uW1BBQ0tBR0VdOwogICAgY29uc3QgaW5zdGFsbGVkID0gSlNPTi5wYXJzZShmcy5yZWFkRmlsZVN5bmMocGF0aC5qb2luKHByb2ZpbGVEaXIsICdub2RlX21vZHVsZXMnLCBQQUNLQUdFLCAncGFja2FnZS5qc29uJyksICd1dGY4JykpOwogICAgaWYgKHR5cGVvZiBzcGVjICE9PSAnc3RyaW5nJyB8fCAhL14oPzpsYXRlc3R8XCp8W35eXT9cZFteXHNdKikkLy50ZXN0KHNwZWMpIHx8IGluc3RhbGxlZC5uYW1lICE9PSBQQUNLQUdFKSByZXR1cm4geyBjaGFuZ2VkOiBmYWxzZSB9OwogIH0gY2F0Y2ggKGVycm9yKSB7CiAgICBpZiAoZXJyb3IuY29kZSA9PT0gJ0VOT0VOVCcpIHJldHVybiB7IGNoYW5nZWQ6IGZhbHNlIH07CiAgICB0aHJvdyBlcnJvcjsKICB9CiAgY29uc3QgWUFNTCA9IHJlcXVpcmUoeWFtbEZpbGUpOwogIGNvbnN0IGZpbGUgPSBwYXRoLmpvaW4ocHJvZmlsZURpciwgJ3BucG0td29ya3NwYWNlLnlhbWwnKTsKICBsZXQgb3JpZ2luYWwgPSAnJywgcHJlc2VudCA9IGZhbHNlLCBtb2RlID0gMG82MDA7CiAgdHJ5IHsKICAgIGNvbnN0IHN0YXQgPSBmcy5sc3RhdFN5bmMoZmlsZSk7CiAgICBpZiAoIXN0YXQuaXNGaWxlKCkpIHRocm93IEVycm9yKCdwbnBtLXdvcmtzcGFjZS55YW1sIG11c3QgYmUgYSByZWd1bGFyIGZpbGUuJyk7CiAgICBvcmlnaW5hbCA9IGZzLnJlYWRGaWxlU3luYyhmaWxlLCAndXRmOCcpOyBwcmVzZW50ID0gdHJ1ZTsgbW9kZSA9IHN0YXQubW9kZSAmIDBvNzc3OwogIH0gY2F0Y2ggKGVycm9yKSB7IGlmIChlcnJvci5jb2RlICE9PSAnRU5PRU5UJykgdGhyb3cgZXJyb3I7IH0KICBjb25zdCBkb2MgPSBZQU1MLnBhcnNlRG9jdW1lbnQob3JpZ2luYWwpOwogIGlmIChkb2MuZXJyb3JzLmxlbmd0aCkgdGhyb3cgRXJyb3IoYENhbm5vdCB1cGRhdGUgcG5wbSBwb2xpY3k6ICR7ZG9jLmVycm9yc1swXS5tZXNzYWdlfWApOwogIGlmIChkb2MuY29udGVudHMgPT09IG51bGwpIGRvYy5jb250ZW50cyA9IGRvYy5jcmVhdGVOb2RlKHt9KTsKICBpZiAoIVlBTUwuaXNNYXAoZG9jLmNvbnRlbnRzKSkgdGhyb3cgRXJyb3IoJ3BucG0td29ya3NwYWNlLnlhbWwgbXVzdCBjb250YWluIGEgbWFwcGluZy4nKTsKICBsZXQgZW50cmllcyA9IGRvYy5nZXQoJ21pbmltdW1SZWxlYXNlQWdlRXhjbHVkZScsIHRydWUpOwogIGlmIChlbnRyaWVzID09PSB1bmRlZmluZWQpIHsKICAgIGVudHJpZXMgPSBkb2MuY3JlYXRlTm9kZShbXSk7CiAgICBkb2Muc2V0KCdtaW5pbXVtUmVsZWFzZUFnZUV4Y2x1ZGUnLCBlbnRyaWVzKTsKICB9CiAgaWYgKCFZQU1MLmlzU2VxKGVudHJpZXMpIHx8IGVudHJpZXMuaXRlbXMuc29tZShpdGVtID0+ICFZQU1MLmlzU2NhbGFyKGl0ZW0pIHx8IHR5cGVvZiBpdGVtLnZhbHVlICE9PSAnc3RyaW5nJykpIHsKICAgIHRocm93IEVycm9yKCdtaW5pbXVtUmVsZWFzZUFnZUV4Y2x1ZGUgbXVzdCBiZSBhIGxpc3Qgb2YgcGFja2FnZSBzcGVjaWZpY2F0aW9ucy4nKTsKICB9CiAgaWYgKGVudHJpZXMuaXRlbXMuc29tZShpdGVtID0+IGl0ZW0udmFsdWUgPT09IFBBQ0tBR0UpKSByZXR1cm4geyBjaGFuZ2VkOiBmYWxzZSwgZmlsZSB9OwogIGVudHJpZXMuYWRkKFBBQ0tBR0UpOwogIGxldCBuZXh0ID0gZG9jLnRvU3RyaW5nKCk7CiAgaWYgKG9yaWdpbmFsLmluY2x1ZGVzKCdcclxuJykpIG5leHQgPSBuZXh0LnJlcGxhY2UoL1xuL2csICdcclxuJyk7CiAgaWYgKG9yaWdpbmFsLnN0YXJ0c1dpdGgoJ1x1RkVGRicpKSBuZXh0ID0gJ1x1RkVGRicgKyBuZXh0OwogIGNvbnN0IHRlbXBvcmFyeSA9IGZpbGUgKyAnLm1vZHVsYXJvYi0nICsgY3J5cHRvLnJhbmRvbVVVSUQoKSArICcudG1wJzsKICB0cnkgewogICAgZnMud3JpdGVGaWxlU3luYyh0ZW1wb3JhcnksIG5leHQsIHsgZmxhZzogJ3d4JywgbW9kZSB9KTsKICAgIC8vIFJlZnVzZSBhbiBpbnRlcnZlbmluZyBlZGl0IHJhdGhlciB0aGFuIG92ZXJ3cml0ZSBhbm90aGVyIHBhY2thZ2UgbWFuYWdlcidzIHNldHRpbmdzLgogICAgbGV0IGN1cnJlbnQ7CiAgICB0cnkgeyBjdXJyZW50ID0gZnMucmVhZEZpbGVTeW5jKGZpbGUsICd1dGY4Jyk7IH0gY2F0Y2ggKGVycm9yKSB7IGlmIChlcnJvci5jb2RlICE9PSAnRU5PRU5UJykgdGhyb3cgZXJyb3I7IH0KICAgIGlmIChwcmVzZW50ID8gY3VycmVudCAhPT0gb3JpZ2luYWwgOiBjdXJyZW50ICE9PSB1bmRlZmluZWQpIHRocm93IEVycm9yKCdwbnBtIHBvbGljeSBjaGFuZ2VkIGNvbmN1cnJlbnRseTsgcmV0cnkgdGhlIG9wZXJhdGlvbi4nKTsKICAgIGZzLnJlbmFtZVN5bmModGVtcG9yYXJ5LCBmaWxlKTsKICB9IGZpbmFsbHkgeyBmcy5ybVN5bmModGVtcG9yYXJ5LCB7IGZvcmNlOiB0cnVlIH0pOyB9CiAgcmV0dXJuIHsgY2hhbmdlZDogdHJ1ZSwgZmlsZSB9Owp9Cm1vZHVsZS5leHBvcnRzID0geyBlbnN1cmVQcm9maWxlUG9saWN5IH07Cg==";
const policyModule = {exports:{}};
new Function("require", "module", "exports", Buffer.from(PNPM_POLICY_B64, "base64").toString())(require, policyModule, policyModule.exports);
const profile = process.argv[1], path = require("node:path");
policyModule.exports.ensureProfilePolicy(profile, {yamlFile: path.join(profile, "node_modules/modularob-connectors/lib/vendor/yaml/dist/index.js")});
' "${DSH_HOME:-$HOME/.dsh}/profiles/web"
echo "Installed ModularOB $CONNECTOR_VERSION from npm official"
# Only retire the legacy name after the replacement installed successfully.
if grep -q '"@local/dsh-obsidian-connector"' "${DSH_HOME:-$HOME/.dsh}/profiles/web/package.json" 2>/dev/null; then
  "$DSH_CMD" plugin --profile web remove @local/dsh-obsidian-connector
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
nohup "${DSH_CLI_EXECUTABLE:-dsh}" web --host 127.0.0.1 --port 30890 --no-open > "$LOG" 2>&1 &
WEB_PID=$!
echo "DSH_INSTALL_PID $WEB_PID"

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

if [ "${DSH_NO_OPEN:-0}" != "1" ]; then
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

fi
echo "PROGRESS 100 完成"
if [ -n "${DSH_INSTALL_RUN_ID:-}" ]; then
node -e 'console.log("DSH_INSTALL_RESULT "+JSON.stringify({runId:process.env.DSH_INSTALL_RUN_ID,connectorVersion:process.argv[1],dshVersion:process.argv[2],port:30890}))' "$CONNECTOR_VERSION" "$DSH_VERSION"
fi
echo "Done."
