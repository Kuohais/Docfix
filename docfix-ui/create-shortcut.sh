#!/usr/bin/env bash
# 在桌面创建可双击启动的「docfix 工作台」（macOS / Linux）。
#
#   ./tools/docfix-ui/create-shortcut.sh
#
# macOS 上生成 .command 文件，Finder 里双击即用终端运行。
# Linux 上生成 .desktop 文件。两者都只是指向 start.sh，工具更新后无需重新生成。
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
START="$HERE/start.sh"
[ -f "$START" ] || { echo "[docfix] 找不到 $START" >&2; exit 1; }
chmod +x "$START" 2>/dev/null || true

DESKTOP="$HOME/Desktop"
[ -d "$DESKTOP" ] || DESKTOP="$HOME"

if [ "$(uname -s)" = "Darwin" ]; then
  LINK="$DESKTOP/docfix 工作台.command"
  cat > "$LINK" <<EOF
#!/usr/bin/env bash
# 由 create-shortcut.sh 生成，可安全删除后重新生成
exec "$START"
EOF
  chmod +x "$LINK"
else
  LINK="$DESKTOP/docfix-workbench.desktop"
  cat > "$LINK" <<EOF
[Desktop Entry]
Type=Application
Name=docfix 工作台
Comment=docfix 文档转换工作台
Exec=$START
Terminal=true
EOF
  chmod +x "$LINK"
fi

echo "[docfix] 已创建：$LINK"
echo "[docfix] 双击即可启动，浏览器会自动打开。"
