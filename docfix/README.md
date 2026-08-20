# docfix

面向开发者文档的本地工具链：**结构整理**、**屏蔽词替换**、**按模板生成部署/评测文章**、**语料扫描**。默认转换路径零依赖，不需要 `npm install`，不访问网络，不调用任何模型。可选子命令 `review-local` 仅在显式调用时请求本机 Ollama 等接口。

只需要本机装有 Node.js 18 以上版本。

### Agent Skill

Cursor 个人 skill：`~/.cursor/skills/docfix/`（转换工作流、pitfalls、≥3 变体纪律、审阅模板）。本目录另有简版 [`SKILL.md`](SKILL.md) 入口。

### 本地工作台（docfix-ui）

```bash
node tools/docfix-ui/server.mjs
# 浏览器打开 http://127.0.0.1:4173
```

双栏编辑 + 预览 + 按 `category_id` 展示资源填入面板；侧栏「问题 / 改动 / 语料 / 资源」。详见 `tools/docfix-ui/README.md`。

### Golden 回归（防规则回退）

```bash
# 在 blogs/ 根目录
node --test tools/docfix/tests/golden.test.mjs
node --test tools/docfix/tests/confidence.test.mjs
node --test tools/docfix/tests/corpus-scan.test.mjs
node --test tools/docfix/tests/review-local.test.mjs

# 或一次跑全部
node --test tools/docfix/tests/*.test.mjs

# 有意改规则后重冻基线（先 git diff 审阅 expected.md）
node tools/docfix/tests/generate-goldens.mjs
```

**一类问题 ≥3 变体**：修边界时同问题类至少 3 个 fixture。详见 `tools/docfix/tests/README.md`。

转换结果还会给每类改动打 **high / medium / low** 置信度：UI 侧栏「改动」Tab + Diff「仅需审阅」优先展示 medium/low。

### 语料扫描（按问题类聚合）

```bash
node tools/docfix/docfix.mjs scan-corpus --scope=all --report=tools/docfix/corpus-report.json
```

干跑全库（或 `--scope=unpublished`），按 residual / finding / change 类汇总，避免「一文修好、另一文仍坏」时盲目打地鼠。UI 侧栏「语料」Tab 可触发同一接口。

### 无预算 AI 审阅

- Cursor 模板（推荐）：[`docs/cursor-review.md`](docs/cursor-review.md)
- 可选本地 Ollama：[`docs/review-local.md`](docs/review-local.md) — **不写回**

## 子命令概览

| 子命令 | 作用 |
| --- | --- |
| `fix` | 图片链接、围栏补全、转义清理等结构整理（默认子命令） |
| `apply-rules` | 按 `config/rules.json` 替换正文表述，**跳过代码块** |
| `scan-corpus` | 语料批量干跑，按问题类聚合 residual / 改动 |
| `review-local` | 可选：本机模型审查 medium/low Diff（默认不写回） |
| `generate` | 按模板 + params JSON 生成完整文档，自动校验步骤顺序 |
| `validate-params` | 校验模板逻辑顺序、列出固定/灵活字段、检查 params 是否齐全 |
| **docfix-ui** | 本地双栏编辑 + 预览 + 资源填入面板（`tools/docfix-ui/`） |

## 核心理念：固定 vs 灵活

| 类型 | 配置位置 | 谁维护 | 示例 |
| --- | --- | --- | --- |
| **固定** | `config/assets.json` → `fixed` | 全站改一次 | 驱动文档 URL、SDK 门户、资源下载首页 |
| **默认** | `config/assets.json` → `defaults` | 有默认值，params 可覆盖 | `service_port`、`gpu_count`、`data_mount` |
| **灵活** | 每篇 `params` JSON | 每篇文章提供 | 镜像安装包 URL、`docker_image_tag`、模型路径、权重直链 |

生成文章时：**固定地址自动引用，灵活链接由你填入 params，脚本插入到对应命令里。**

## 推荐流水线

### 新文章（生成）

```bash
# 1. 看有哪些模板、需要填什么
node tools/docfix/docfix.mjs validate-params --template=model-deploy-vllm

# 2. 生成空白 params 模板（可选）
node tools/docfix/docfix.mjs generate --template=model-deploy-vllm --init-params --params=my-article.json

# 3. 填写灵活资源后校验
node tools/docfix/docfix.mjs validate-params --template=model-deploy-vllm --params=my-article.json

# 4. 干跑预览
node tools/docfix/docfix.mjs generate --template=model-deploy-vllm --params=my-article.json --dry-run

# 5. 写出文件
node tools/docfix/docfix.mjs generate --template=model-deploy-vllm --params=my-article.json --out=8a....md
```

生成器会自动：

1. 按 `deploy_phases` 和 `after` 校验「先装什么、后跑什么」
2. 根据 `weight_source` 选择权重获取方式（ModelScope / URL 直链 / 本地已有）
3. 追加版权声明
4. 跑一遍 `apply-rules` + `fix` 后处理

### 存量文章（清洗）

```bash
node tools/docfix/docfix.mjs --report=tools/docfix/report.json   # 结构整理，干跑
node tools/docfix/docfix.mjs --write
node tools/docfix/docfix.mjs apply-rules --write
```

## 内置模板

### `model-deploy-vllm`

标准 vLLM 部署流程：

环境 → 下载镜像包 → 安装镜像 → 创建容器 → 进容器 → **下载权重** → **启动服务** → curl 验证 → （可选）benchmark

权重获取方式由 `weight_source` 控制：

| `weight_source` | 需要提供的 params | 生成的命令 |
| --- | --- | --- |
| `modelscope`（默认） | `modelscope_id`, `model_path` | `modelscope download ...` |
| `url` | `model_weight_url`, `model_path` | `wget -O ... {{model_weight_url}}` |
| `local` | `model_path` | 说明文字，不生成下载命令 |

示例：

```bash
# ModelScope 下载（默认）
node tools/docfix/docfix.mjs generate \
  --template=model-deploy-vllm \
  --params=tools/docfix/examples/qwen2.5-coder-deploy.json

# 权重直链（.pt / .safetensors 等）
node tools/docfix/docfix.mjs generate \
  --template=model-deploy-vllm \
  --params=tools/docfix/examples/custom-model-url-weights.json
```

### `model-deploy-vllm-bench`

部署 + 数据集评测（如 MathVista）：

环境 → 容器 → 权重 → 启动服务 → **下载数据集** → **执行评测脚本**

示例：

```bash
node tools/docfix/docfix.mjs generate \
  --template=model-deploy-vllm-bench \
  --params=tools/docfix/examples/qwen3-vl-mathvista.json \
  --dry-run
```

## 配置说明

### `config/assets.json`

```json
{
  "fixed": {
    "driver_docs_url": "驱动文档，全站固定"
  },
  "defaults": {
    "sdk_version": "4.4.0",
    "weight_source": "modelscope"
  },
  "flexible": [
    "mirror_installer_url",
    "docker_image_tag",
    "model_path",
    "model_weight_url"
  ]
}
```

**先把 `fixed` 里的 example.com 地址换成你们真实的开发者门户地址**，之后每篇新文章不用重复填写。

### `config/rules.json`

屏蔽词规则，只在正文生效。代码围栏内的 `CUDA`、`VLLM_ENFORCE_CUDA_GRAPH` 等不会被改动。

### `templates/*.json`

模板用 JSON 描述文章结构。关键字段：

- `deploy_phases` —— 部署阶段顺序（环境 → 容器 → 权重 → 服务 → 验证）
- `after` —— 步骤依赖（写错顺序会直接报错）
- `variants` —— 同一小节按条件输出不同内容（如三种权重获取方式）
- `optional` —— 整节可选（如 benchmark）

## fix 子命令

### 会自动修改

| 规则 | 做什么 |
| --- | --- |
| `image-link` | `/api/v1/blog-images/...` → `images/...` |
| `autolink-unwrap` | `[http://x](http://x)` → 裸 URL |
| `fence-wrap` | 裸命令自动补 ` ```bash ` 围栏 |
| `fence-trim` | 围栏内首尾空行清掉，代码紧贴 ` ``` ` |
| `heading-numbering` | 删除标题中的「一、」「1、」等序号 |
| `env-section` | 首个环境章节规范成 `● SDK 版本：…` 格式 |
| `blank-collapse` | 围栏外连续空行压到 1 行 |
| `trailing-ws` | 行尾空白 |

格式相关行为由 `config/format.json` 控制：

```json
{
  "heading": { "strip_numbering": true },
  "fence":   { "trim_edges": true, "max_blank_lines": 1 },
  "env_section": {
    "canonical_title": "测试环境",
    "bullet": "●",
    "field_order": ["SDK 版本", "GPU 型号", "CPU 架构", "模型所需最低 GPU 数量"]
  }
}
```

`env_section` 只识别 `key_aliases` / `field_order` 里的字段名，其余带冒号的正常句子（如「驱动与 SDK 安装说明见：…」）会原样保留。抽取不到的字段填 `（待补充）`。

### 只报告不修改

`bare-image-id`、`internal-ip`、`contact-phrase`、`vendor-token`、`path-inconsistency`

## 扩展

1. 复制 `templates/model-deploy-vllm.json` 改成你的场景
2. 用 `deploy_phases` + `after` 声明正确的执行顺序
3. 用 `variants` 处理「同一位置、不同获取方式」的分支
4. `validate-params --template=你的模板` 检查字段是否齐全

如果步骤顺序写错（例如「启动模型」写在「下载权重」前面），生成器会直接报错，不会产出错误文档。
