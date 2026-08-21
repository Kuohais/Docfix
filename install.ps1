# docfix 安装 / 更新脚本（Windows PowerShell）
#
# 先把工具拉下来，再在「文章仓库根目录」下执行本脚本收尾：
#   git clone https://github.com/Kuohais/Docfix.git tools
#   powershell -ExecutionPolicy Bypass -File tools\install.ps1
#
# 它会补上 git 忽略规则、跑环境自检、生成桌面快捷方式。
# 之后重复执行即为更新（等价于 git -C tools pull）。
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

# 不要在这里的表达式里写双引号：PowerShell 传参时会把它们吃掉，node 会收到语法错误的表达式
$nodeMajor = [int](node -p "parseInt(process.versions.node, 10)")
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

$shortcut = Join-Path $Target 'docfix-ui\create-shortcut.ps1'
if (Test-Path $shortcut) {
    Write-Host ''
    & powershell -ExecutionPolicy Bypass -File $shortcut
}

Write-Host ''
Say '双击桌面的「docfix 工作台」即可启动，浏览器会自动打开。'
