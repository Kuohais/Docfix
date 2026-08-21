@echo off
chcp 65001 >nul
title docfix 工作台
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
echo [docfix] 启动中，浏览器会自动打开；关闭本窗口即停止服务
rem --open 交给服务端开浏览器，端口顺延时才不会打开到错误地址
node tools\docfix-ui\server.mjs --open %*

echo.
echo [docfix] 服务已停止
pause
