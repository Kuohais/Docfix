#!/usr/bin/env bash
# 启动 docfix 工作台。可传端口：./tools/docfix-ui/start.sh 8080
set -euo pipefail

cd "$(dirname "$0")/../.."

if ! command -v node >/dev/null 2>&1; then
  echo "[docfix] 未找到 node，请先安装 Node.js LTS：https://nodejs.org"
  exit 1
fi

node tools/docfix/docfix.mjs doctor

echo
echo "[docfix] 启动中，浏览器会自动打开（Ctrl+C 停止）"
# --open 交给服务端开浏览器，端口顺延时才不会打开到错误地址
exec node tools/docfix-ui/server.mjs --open "$@"
