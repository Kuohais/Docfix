#!/usr/bin/env bash
# docfix 安装 / 更新脚本（macOS / Linux）
#
# 先把工具拉下来，再在「文章仓库根目录」下执行本脚本收尾：
#   git clone https://github.com/Kuohais/Docfix.git tools
#   ./tools/install.sh
#
# 它会补上 git 忽略规则、修好脚本执行权限、跑环境自检。
# 之后重复执行即为更新（等价于 git -C tools pull）。
set -euo pipefail

REPO_URL="${DOCFIX_REPO:-https://github.com/Kuohais/Docfix.git}"
TARGET="tools"

say() { printf '[docfix] %s\n' "$1"; }
die() { printf '[docfix] %s\n' "$1" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "未找到 node，请先安装 Node.js LTS：https://nodejs.org"
command -v git  >/dev/null 2>&1 || die "未找到 git"

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || die "Node 版本过低（当前 $(node -v)），需要 18 以上"

[ -d .git ] || die "请在文章仓库的根目录下执行本脚本"
[ -f blogs.json ] || die "当前目录没有 blogs.json，确认这里是文章仓库根目录"

if [ -d "$TARGET/.git" ]; then
  say "已安装，执行更新…"
  git -C "$TARGET" pull --ff-only
else
  [ -n "$REPO_URL" ] || die "工具仓库地址为空，可用 DOCFIX_REPO=<git地址> 覆盖"
  [ -e "$TARGET" ] && die "$TARGET 已存在且不是 git 仓库，请先处理"
  say "拉取工具到 $TARGET/ …"
  git clone --depth 1 "$REPO_URL" "$TARGET"
fi

# 让文章仓库忽略工具目录，只作用于本地，不需要提 PR
EXCLUDE=".git/info/exclude"
if ! grep -qxF "/$TARGET/" "$EXCLUDE" 2>/dev/null; then
  mkdir -p "$(dirname "$EXCLUDE")"
  printf '/%s/\n' "$TARGET" >> "$EXCLUDE"
  say "已让 git 忽略 /$TARGET/（仅本地生效）"
fi

chmod +x "$TARGET/docfix-ui/start.sh" "$TARGET/docfix-ui/create-shortcut.sh" 2>/dev/null || true

echo
node "$TARGET/docfix/docfix.mjs" doctor

if [ -x "$TARGET/docfix-ui/create-shortcut.sh" ]; then
  echo
  "$TARGET/docfix-ui/create-shortcut.sh" || true
fi

echo
say "双击桌面的「docfix 工作台」即可启动，浏览器会自动打开。"
