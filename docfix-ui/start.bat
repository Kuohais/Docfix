@echo off
chcp 65001 >nul
cd /d "%~dp0..\.."

where node >nul 2>nul
if errorlevel 1 (
  echo [docfix] 未找到 node，请先从 https://nodejs.org 安装 LTS 版本
  pause
  exit /b 1
)

node tools\docfix\docfix.mjs doctor
if errorlevel 1 (
  echo.
  echo [docfix] 环境自检未通过，请按上面的提示处理
  pause
  exit /b 1
)

echo.
echo [docfix] 启动工作台，浏览器会自动打开；关闭本窗口即停止服务
start "" http://127.0.0.1:4173
node tools\docfix-ui\server.mjs %*
pause
