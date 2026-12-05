#!/bin/sh
# 修复 ModularOB-connectors 远端 tag 偏移问题
#
# 问题：远端 v0.6.5 / v0.6.6 各指向了「上一个版本」的 commit，
#       导致 `dsh plugin add ...tar.gz/v0.6.6` 会装到废弃的 @local/dsh-obsidian-connector@0.6.5。
# 本地 tag 全部正确，因此修复 = 用本地 tag 覆盖远端。
#
# 用法：
#   sh fix-tags.sh --check     # 只检查，不改动（默认）
#   sh fix-tags.sh --apply     # 执行修复（需要 GitHub 写权限）
#
# 安全设计：
#   - 只处理 v0.6.5 / v0.6.6 这两个已知有问题的 tag，绝不触碰其他 tag
#   - 本地 tag 内容先自校验（package.json version 必须匹配），不匹配就拒绝
#   - 远端查询失败时直接中止，绝不因为「读不到」而误判成「需修复」

set -eu

REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")" && pwd)}"
REMOTE="${REMOTE:-origin}"
MODE="${1:---check}"

# 已知有问题的 tag 白名单 —— 只允许动这几个
SUSPECT_TAGS="v0.6.5 v0.6.6"

expected_version() {
  case "$1" in
    v0.6.5) echo "0.6.5" ;;
    v0.6.6) echo "0.6.6" ;;
    *) echo "" ;;
  esac
}

tag_pkg_version() {
  git -C "$REPO_DIR" show "$1:package.json" 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).version)}catch(e){console.log("")}})'
}

echo "== 仓库: $REPO_DIR"
echo "== 远端: $REMOTE"
echo

# —— 一次性读取远端全部 tag ——
# 关键：必须区分「远端没有这个 tag」和「压根没连上远端」
REMOTE_LIST=$(git -C "$REPO_DIR" ls-remote --tags "$REMOTE" 2>&1) || {
  echo "== ✗ 无法读取远端 tag，已中止（未做任何改动）。"
  echo "   原始输出："
  echo "$REMOTE_LIST" | sed 's/^/     /'
  exit 2
}

# 远端返回空列表同样视为异常（而不是「全部需要新建」）
if [ -z "$REMOTE_LIST" ]; then
  echo "== ✗ 远端 tag 列表为空，疑似网络或权限异常，已中止（未做任何改动）。"
  exit 2
fi

remote_tag_sha() {
  # 优先解引用 annotated tag（^{}），否则用轻量 tag 本身
  sha=$(printf '%s\n' "$REMOTE_LIST" | awk -v t="refs/tags/$1^{}" '$2==t {print $1; exit}')
  [ -z "$sha" ] && sha=$(printf '%s\n' "$REMOTE_LIST" | awk -v t="refs/tags/$1" '$2==t {print $1; exit}')
  echo "$sha"
}

local_tag_sha() {
  git -C "$REPO_DIR" rev-parse "$1^{}" 2>/dev/null
}

FIX_LIST=""
FAIL=0
UNKNOWN=0

for t in $SUSPECT_TAGS; do
  r=$(remote_tag_sha "$t")
  l=$(local_tag_sha "$t")
  want=$(expected_version "$t")
  got=$(tag_pkg_version "$t")

  printf "%-8s remote=%-13s local=%-13s pkg=%s" "$t" "${r:-<无>}" "${l:-?}" "${got:-?}"

  if [ "$got" != "$want" ]; then
    printf "  ✗ 本地 tag 内容不符（期望 %s），拒绝处理\n" "$want"
    FAIL=1
    continue
  fi

  if [ -z "$r" ]; then
    printf "  ✗ 远端不存在该 tag，需人工确认后再建\n"
    UNKNOWN=1
    continue
  fi

  if [ "$r" = "$l" ]; then
    printf "  ✓ 已一致\n"
  else
    printf "  → 需修复\n"
    FIX_LIST="$FIX_LIST $t"
  fi
done

# 附带展示 v0.6.4 作为对照，但永不修改
printf "%-8s remote=%-13s local=%-13s （对照，不会修改）\n" \
  "v0.6.4" "$(remote_tag_sha v0.6.4)" "$(local_tag_sha v0.6.4)"

echo
if [ "$FAIL" -eq 1 ]; then
  echo "== 本地 tag 校验未通过，中止。请先修正本地 tag："
  echo "   git tag -f v0.6.5 0ce25a88ae20694f78df8885e809a50f0492cb8f"
  echo "   git tag -f v0.6.6 2970da677c8e3958972130f226345bec57f69187"
  exit 1
fi
if [ "$UNKNOWN" -eq 1 ]; then
  echo "== 有 tag 在远端不存在，已中止（本脚本只修指向，不负责新建）。"
  exit 1
fi
if [ -z "$FIX_LIST" ]; then
  echo "== 所有 tag 均已一致，无需修复。"
  exit 0
fi

echo "== 待修复:$FIX_LIST"
echo

if [ "$MODE" != "--apply" ]; then
  echo "== 检查模式，未做任何改动。确认无误后执行："
  echo "   sh fix-tags.sh --apply"
  echo
  echo "== 将执行的命令："
  for t in $FIX_LIST; do
    echo "   git push $REMOTE refs/tags/$t:refs/tags/$t --force-with-lease=refs/tags/$t:<observed-object>"
  done
  exit 0
fi

echo "== 开始推送（--force）..."
for t in $FIX_LIST; do
  echo "--- $t"
  expected=$(printf '%s\n' "$REMOTE_LIST" | awk -v t="refs/tags/$t" '$2==t {print $1; exit}')
  if git -C "$REPO_DIR" push "$REMOTE" "refs/tags/$t:refs/tags/$t" "--force-with-lease=refs/tags/$t:$expected"; then
    echo "    ✓ $t 已更新"
  else
    echo "    ✗ $t 推送失败，已停止。"
    echo "      常见原因：凭据无效 / 无写权限 / 网络不通"
    echo "      修复：gh auth login -h github.com   或改用 SSH remote"
    exit 1
  fi
done

echo
echo "== 修复完成，复核："
REMOTE_LIST=$(git -C "$REPO_DIR" ls-remote --tags "$REMOTE" 2>/dev/null) || exit 2
for t in v0.6.4 $SUSPECT_TAGS; do
  printf "%-8s remote=%s local=%s\n" "$t" "$(remote_tag_sha "$t")" "$(local_tag_sha "$t")"
done

echo
echo "== 提醒：GitHub Release v0.6.5 / v0.6.6 的 tag 指向也随之改变。"
echo "   现有 Release 资产未修改；应分别校验其 package.json 版本。"
