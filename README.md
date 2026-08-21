# docfix —— 开发者网站文档转换工具

把从富文本编辑器粘出来的 Markdown 整理成规范格式：命令补代码框、标题分层级、清掉粘贴残留。
**全程在你本机跑，不联网、不调用任何大模型 API。**

## 安装（一次）

前置只有一个：Node.js 18 以上（[官网下载 LTS](https://nodejs.org)）。

在**文章仓库的根目录**下执行两条命令。第一条拉工具，第二条收尾——
它会让 git 忽略工具目录、跑一遍环境自检，Windows 上还会生成桌面快捷方式。

Windows：

```powershell
git clone https://github.com/Kuohais/Docfix.git tools
powershell -ExecutionPolicy Bypass -File tools\install.ps1
```

macOS / Linux：

```bash
git clone https://github.com/Kuohais/Docfix.git tools
./tools/install.sh
```

看到自检输出「一切正常」就装好了。

> 目录名必须是 `tools`，且必须在文章仓库根目录下——工具靠这个相对位置找到文章。
> 装错位置自检会直接告诉你。

忽略规则写在 `.git/info/exclude` 里，只对你本地生效，工具目录不会混进文章仓库的提交，
也不需要为它提 PR。

## 日常使用

### 图形界面（推荐）

```bash
node tools/docfix-ui/server.mjs
```

浏览器会自动打开。更省事的方式是双击启动脚本：Windows 用 `tools\docfix-ui\start.bat`，
macOS / Linux 用 `./tools/docfix-ui/start.sh`，它们会先跑一遍环境自检再启动。

安装脚本会顺手在桌面放一个「docfix 工作台」，之后双击即可。要单独重新生成：

```powershell
powershell -ExecutionPolicy Bypass -File tools\docfix-ui\create-shortcut.ps1   # Windows
```

```bash
./tools/docfix-ui/create-shortcut.sh                                          # macOS / Linux
```

macOS 上生成的是 `.command` 文件（Finder 双击即用终端启动），Linux 上是 `.desktop`。
两者都只是指向启动脚本，所以工具更新后不用重新生成。

端口被占用时可以自己指定：`node tools/docfix-ui/server.mjs 8080`；不指定则自动往后顺延找空闲端口，
浏览器也会跟着打开实际使用的那个端口。

工作流是：**选文档 → 点「转换」→ 看 Diff → 确认没问题再保存**。
详细的窗口和侧栏说明见 [docfix-ui/README.md](docfix-ui/README.md)。

### 命令行

```bash
# 干跑，只看会改什么，不写盘
node tools/docfix/docfix.mjs fix --file=xxx.md

# 确认无误后写回
node tools/docfix/docfix.mjs fix --file=xxx.md --write

# 全库体检，按问题类聚合
node tools/docfix/docfix.mjs scan-corpus
```

## 提 PR

侧栏「提交」页签可以一键完成建分支、提交、开 PR，不需要你敲任何 git 命令。

**首次要做两件事。** 一是到 GitHub → Settings → Developer settings → Personal access
tokens 生成一个勾了 `repo` 权限的 token（不是登录密码，GitHub 早就不支持密码认证了），
贴进侧栏保存；它存在仓库之外，不会被误提交。二是点「检测权限」确认能不能提交，
没有上游写权限时会自动改用你名下的 fork。

**日常流程**是：勾选要提交的文章 → 填分支名和 PR 标题 → 点提交。

新增文章时，下方会为每篇自动出现一行索引表单，填标题、分类、标签即可。
**不要去动 `blogs.json`**——工具会取上游最新那份，只把你填的条目插进去。
本地那份往往落后于上游的调整，整份提交上去会覆盖别人的改动。

几条护栏会在出错前拦住你：上游已删除的文章不可勾选，分支名不能是默认分支，
索引条目数必须与新文章数一致。

提交是构建在**刚拉取的上游最新提交**之上的，所以本地落后多少都不会产生冲突，
你的工作区和当前分支也完全不受影响。

想先自查一遍的话，跑一次干跑看还有没有能改的：

```bash
node tools/docfix/docfix.mjs fix --file=你改的文章.md
```

## 更新工具

```bash
git -C tools pull
```

## 两件必须知道的事

**工具不是全自动的。** 它只修自己有把握的部分。侧栏里标着「疑似」的条目是**提示你手动处理**，
点转换不会动它们——这是刻意的设计，因为那类判断宽松，自动改写容易改坏内容。

**转换通过不等于文档合格。** 工具看不见的问题还有不少（裸配置片段、纯文字充当标题等）。
最后还是要自己扫一眼，判断标准很简单：**该是代码的地方有没有代码框，该是标题的地方是不是真标题**。

## 出问题时

| 现象 | 原因 | 处理 |
|---|---|---|
| 提示找不到 blogs.json | 不在文章仓库根目录下运行 | `cd` 到仓库根目录再执行 |
| 改了工具代码但 UI 没反应 | Node 启动时已把代码读进内存 | 重启 UI 进程，光刷新页面没用 |
| 端口被占用 | 上次的进程还在 | 换端口 `server.mjs 8080`，或不带参数让它自动选 |
| 转换结果不对 | 可能是规则漏洞 | 把原文片段发给维护者，会补成测试用例 |

先跑 `node tools/docfix/docfix.mjs doctor`，多数环境问题它能直接指出来。
