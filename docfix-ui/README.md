# docfix-ui

**docfix-ui | 开发者网站文档转换系统**

本地文档转换工作台：原文预览 → **转换** → 结果预览；可按需打开源码编辑、Diff、问题/资源侧栏。窗口可拖拽调宽、可任意关闭。

与 `tools/docfix` CLI 共用同一套配置（`assets.json`、`rules.json`、`category-fields.json`），运行时**不调用任何大模型 API**。

## 启动

```bash
# 在仓库根目录（blogs/）执行
node tools/docfix-ui/server.mjs
```

浏览器打开 **http://127.0.0.1:4173**

Windows 也可双击 `tools/docfix-ui/start.bat`。

## 功能

打开文档时显示「原文预览」+ 侧栏。点「转换」（`Ctrl+Enter`）后**只展开「转换后预览」**；原文 / 源码 / Diff / 侧栏需通过顶栏按钮再打开。分隔条可拖动调宽（双击恢复均分），宽度记在浏览器本地。

| 窗口 | 打开文档时 | 转换后 | 作用 |
| --- | --- | --- | --- |
| **原文预览** | 显示 | 关闭（可点开） | 原文渲染，只读；「重新载入」拉取磁盘最新版 |
| **转换后预览** | 关闭 | **显示** | 转换结果渲染（本地渲染器，不联网） |
| **转换后源码** | 关闭 | 关闭（可点开） | 可编辑 Markdown；行号高亮问题行；`Ctrl+S` 保存 |
| **Diff** | 关闭 | 关闭（可点开） | 原文 → 转换结果行级差异；「仅改动」「仅需审阅」 |
| **侧栏** | 显示 | 关闭（可点开） | **问题** / **改动** / **资源** |

### 侧栏 · 问题

- 打开文档或转换后自动扫描（`/api/scan`）
- 按 error / warn / info 分级，可筛选
- **点击条目跳转到源码对应行**（并高亮 Diff 行）
- 顶栏同步显示剩余问题数量徽章

### 侧栏 · 改动

转换后按置信度列出本次触发的规则：

| 级别 | 含义 |
| --- | --- |
| **high** | 机械整理（空白、去序号、提示符剥离等），默认可接受 |
| **medium** | 结构推断（围栏延伸/修复、层级重排、裸命令补框），建议扫 Diff |
| **low** | 启发式较强或 `rules.json` 标了 low，需人工确认 |

顶栏显示「需审阅 N」徽章；有 medium/low 时预选「改动」Tab（侧栏需手动打开），并勾选 Diff「仅需审阅」。

### 侧栏 · 语料

对仓库内博客批量干跑（与 CLI `scan-corpus` 相同），按 **问题类** 聚合 residual / finding / change。修某一类后重扫，看该类计数是否下降。

### 侧栏 · 资源

- 按 `category_id` 优先展示字段
- 标注占位符出现次数；填值后「应用到文档」

### 顶栏

- 搜索框过滤文档标题 / 文件名
- **转换**（`Ctrl+Enter`）：内存中跑 `fix` + `apply-rules`，生成转换结果
- **保存**（`Ctrl+S`）：仅写入「转换后源码」窗口内容

## 审阅与本地模型

- Cursor 审阅模板：`tools/docfix/docs/cursor-review.md`（无云 API）
- 可选本机 Ollama：`tools/docfix/docs/review-local.md`（不进入默认「转换」按钮）

## 字段配置

- `tools/docfix/config/field-labels.json` — 右侧面板中文标签与提示
- `tools/docfix/config/category-fields.json` — 各 `category_id` 优先展示哪些字段
- `tools/docfix/config/assets.json` — 固定 / 默认 / 灵活字段定义

## 与后续 CI 的关系

本地 UI 与未来将上线的 GitHub Actions 使用**同一套** `docfix` 脚本和配置。CI 阶段将产出「报告 + 可下载 md」，逻辑与本地「转换」一致，不在 PR 上自动 commit。建议 CI 增加 `scan-corpus` 报表工件。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `DOCFIX_UI_PORT` | `4173` | 监听端口 |
| `DOCFIX_UI_HOST` | `127.0.0.1` | 监听地址 |
