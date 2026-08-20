# review-local：可选本地模型审查

对单篇文档跑与 UI「转换」相同的确定性流水线后，把 **medium / low** Diff 行发给本机 OpenAI 兼容接口（Ollama / LM Studio 等），返回 `accept | reject | uncertain`。

**默认不写回正文。** `--apply` 未开放。

不替代 `scan-corpus` 与 golden；只是可选的第二双眼睛。

## 前置

1. 本机已启动模型服务（例：Ollama）
2. 提供 OpenAI 兼容口，例如 `http://127.0.0.1:11434/v1/chat/completions`
3. 已拉取模型（例：`ollama pull llama3.2`）

## 用法

```bash
# 在 blogs/ 根目录
node tools/docfix/docfix.mjs review-local --file=某篇文章.md

# 自定义地址与模型
node tools/docfix/docfix.mjs review-local --file=某篇文章.md \
  --base-url=http://127.0.0.1:11434 \
  --model=llama3.2
```

环境变量（可选）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `DOCFIX_REVIEW_BASE_URL` | `http://127.0.0.1:11434` | 去掉尾斜杠 |
| `DOCFIX_REVIEW_MODEL` | `llama3.2` | 模型名 |

## 输出

stdout 打印每条 `verdict`，并附 JSON（含 `hunks` / `decisions`）。服务未启动时优雅失败，并提示改用 [cursor-review.md](./cursor-review.md)。

## 不做什么

- 不进入 UI「转换」按钮默认路径
- 不调用云端付费 API
- 不根据模型输出自动改写仓库文件
