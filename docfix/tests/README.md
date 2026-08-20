# docfix golden 回归

锁定「转换正确输出」，防止改 `fix` / `format` 规则时 silent 回退。

零依赖，使用 Node 自带测试运行器（需 Node 18+）。

## 运行

```bash
# 在 blogs/ 根目录
node --test tools/docfix/tests/golden.test.mjs
node --test tools/docfix/tests/*.test.mjs
```

## 一类问题 ≥3 变体（强制）

「规则明确」落成可测契约：修某一类边界时，**同问题类至少 3 个 fixture**（1 个最小复现 + ≥2 个故意变体），禁止只冻「修好的那一篇」。

| 问题类 | 变体 fixture（示例） |
| --- | --- |
| 标题序号 / 层级 | `heading-escape-relevel`, `heading-plain-digit-cjk`, （可再扩） |
| 空标题 | `heading-empty-drop`, `heading-empty-variants` |
| JSON 中途收口 | `fence-json-mid-close`, `fence-json-single-quote-mid` |
| 提示符 + 命令回显表 | `fence-prompt-continuation`, `fence-cmd-output-table`, `fence-cmd-output-kubectl`, `fence-prompt-dollar` |
| 漏写收口 | `fence-unclosed-repair`, `fence-unclosed-mid-section` |
| 加粗撕碎标题 | `emphasis-hash-wrap`, `emphasis-in-heading`, `emphasis-hash-inline` |
| 环境前缀 / 路径执行 | `env-prefix-and-path-exec` |
| 勿误包正文 | `no-wrap-prose-and-output` |

变体建议维度：空格、`$`/`#`/`>` 提示符、表头（docker / kubectl）、转义 `1\.`、中文尾注、单/双引号 JSON。

## 用例一览

| 目录 | 覆盖场景 |
| --- | --- |
| `heading-escape-relevel` | `1\.` 转义序号、零宽字符、主题/章节/子步骤层级 |
| `heading-plain-digit-cjk` | `## 3 启动` 数字+空格+中文序号 |
| `fence-json-mid-close` | `-d "{` JSON 中途收口，后半段应并入围栏 |
| `fence-json-single-quote-mid` | `-d '{` 单引号 JSON 中途收口 |
| `fence-prompt-continuation` | `#apt-get` 提示符 + 续行；`docker ps` 回显表并入围栏 |
| `fence-cmd-output-table` | `#bash …中文` 进框而非标题；`docker ps` 表完整 |
| `fence-cmd-output-kubectl` | `kubectl get pods` 表并入围栏 |
| `fence-prompt-dollar` | `$ sudo` / `$ docker` 提示符 |
| `fence-unclosed-repair` | 漏写 \`\`\` 导致全篇围栏错位 |
| `fence-unclosed-mid-section` | 文中段漏收口 |
| `env-prefix-and-path-exec` | `VLLM_*=1 vllm serve`、`./configure` |
| `heading-empty-drop` | 删除无文字的 `###` / `## ` / `####` 空标题行 |
| `heading-empty-variants` | `#` / `###` / 仅空白标题等变体 |
| `emphasis-hash-wrap` | `**#****Qwen**` 还原；空 `**` 删除；正文 `**# 空格**` 保留 |
| `emphasis-in-heading` | `### **Qwen****-W4A8**` 标题内撕碎加粗清除 |
| `emphasis-hash-inline` | `******#使用v1` / `**#使用` / `#使用` 粘连井号 |
| `no-wrap-prose-and-output` | 中文说明 / 裸路径 / 真标题不应误包 |

每个用例：

- `input.md` — 手写的「脏」输入（从真实稿蒸馏）
- `expected.md` — 冻结的正确输出（golden）
- `meta.json` — 生成时记录的 `changes` 统计，便于对照

## 新增用例（标准流程）

1. 从坏文裁剪最小 `input.md`，并再写 2 个变体目录
2. 跑 `generate-goldens.mjs --only=<name>`
3. 审阅 `expected.md`
4. 在 `golden.test.mjs` 的 `structural invariants` 里补结构断言
5. 跑 `node --test tools/docfix/tests/*.test.mjs` 全绿

```bash
node tools/docfix/tests/generate-goldens.mjs
node tools/docfix/tests/generate-goldens.mjs --only=fence-json-mid-close
```

## 语料门禁与审阅

```bash
node tools/docfix/docfix.mjs scan-corpus --scope=all --report=tools/docfix/corpus-report.json
```

Cursor 审阅模板：[docs/cursor-review.md](../docs/cursor-review.md)  
可选本地模型：[docs/review-local.md](../docs/review-local.md)
