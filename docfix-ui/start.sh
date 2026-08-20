#!/usr/bin/env bash
# 启动 docfix 工作台。可传端口：./tools/docfix-ui/start.sh 8080
set -euo pipefail

cd "$(dirname "$0")/../.."

if ! command -v node >/dev/null 2>&1; then
  echo "[docfix] 未找到 node，请先安装 Node.js LTS：https://nodejs.org"
  exit 1
fi

node tools/docfix/docfix.mjs doctor

PORT="${1:-4173}"
URL="http://127.0.0.1:${PORT}"

echo
echo "[docfix] 启动工作台：${URL}（Ctrl+C 停止）"
if command -v open >/dev/null 2>&1; then
  open "$URL" 2>/dev/null || true
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$URL" 2>/dev/null || true
fi

exec node tools/docfix-ui/server.mjs "$@"
