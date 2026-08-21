# 在桌面创建「docfix 工作台」快捷方式，双击即可启动。
#
#   powershell -ExecutionPolicy Bypass -File tools\docfix-ui\create-shortcut.ps1
#
# 快捷方式指向 start.bat，因此工具更新后无需重新生成。

$ErrorActionPreference = 'Stop'

$startBat = Join-Path $PSScriptRoot 'start.bat'
if (-not (Test-Path $startBat)) {
    Write-Error "找不到 $startBat"
}

$desktop = [Environment]::GetFolderPath('Desktop')
$linkPath = Join-Path $desktop 'docfix 工作台.lnk'

$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($linkPath)
$link.TargetPath = $startBat
# 工作目录设为文章仓库根，doctor 与文档索引都依赖这个位置
$link.WorkingDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$link.Description = 'docfix 文档转换工作台'
$link.IconLocation = "$env:SystemRoot\System32\shell32.dll,14"
$link.Save()

Write-Host "已创建快捷方式：$linkPath"
Write-Host "双击即可启动，浏览器会自动打开。"
