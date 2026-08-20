# docfix 安装脚本（Windows PowerShell）
#
# 在「文章仓库根目录」下执行：
#   powershell -ExecutionPolicy Bypass -File tools\install.ps1
# 需要换源时设 $env:DOCFIX_REPO 覆盖默认地址。

$ErrorActionPreference = 'Stop'
$Target = 'tools'
$RepoUrl = if ($env:DOCFIX_REPO) { $env:DOCFIX_REPO } else { 'https://github.com/Kuohais/Docfix.git' }

function Say($m) { Write-Host "[docfix] $m" }
function Die($m) { Write-Host "[docfix] $m" -ForegroundColor Red; exit 1 }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Die '未找到 node，请先安装 Node.js LTS：https://nodejs.org'
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Die '未找到 git'
}

$nodeMajor = [int](node -p 'process.versions.node.split(".")[0]')
if ($nodeMajor -lt 18) { Die "Node 版本过低（当前 $(node -v)），需要 18 以上" }

if (-not (Test-Path .git)) { Die '请在文章仓库的根目录下执行本脚本' }
if (-not (Test-Path blogs.json)) { Die '当前目录没有 blogs.json，确认这里是文章仓库根目录' }

if (Test-Path "$Target\.git") {
    Say '已安装，执行更新…'
    git -C $Target pull --ff-only
} else {
    if (Test-Path $Target) { Die "$Target 已存在且不是 git 仓库，请先处理" }
    Say "拉取工具到 $Target\ …"
    git clone --depth 1 $RepoUrl $Target
}

# 让文章仓库忽略工具目录，只作用于本地，不需要提 PR
$exclude = '.git\info\exclude'
$line = "/$Target/"
if (-not (Test-Path $exclude) -or -not (Select-String -Path $exclude -Pattern ([regex]::Escape($line)) -Quiet)) {
    New-Item -ItemType Directory -Force -Path (Split-Path $exclude) | Out-Null
    Add-Content -Path $exclude -Value $line
    Say "已让 git 忽略 /$Target/（仅本地生效）"
}

Write-Host ''
node "$Target\docfix\docfix.mjs" doctor

Write-Host ''
Say '启动工作台：node tools\docfix-ui\server.mjs（或双击 tools\docfix-ui\start.bat）'
