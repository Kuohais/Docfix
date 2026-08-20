---
name: docfix
description: >
  开发者网站 Markdown 文档转换与清洗（docfix / docfix-ui）。完整可移植说明见个人
  Cursor skill；本文件是仓库内入口，指向工具与测试纪律。
---

# docfix（仓库入口）

本目录是 **确定性文档转换工具**（零依赖热路径）。Agent 完整工作流、pitfalls、审阅模板见：

- 个人 skill：`~/.cursor/skills/docfix/`（`SKILL.md` / `patterns.md` / `pitfalls.md` / `review-template.md`）

## 本地速查

```bash
# 在 blogs/ 根
node tools/docfix-ui/server.mjs
node tools/docfix/docfix.mjs scan-corpus --scope=all
node --test tools/docfix/tests/*.test.mjs
```

**修 bug**：一类 ≥3 fixture → 改规则 → generate-goldens → 全绿 → scan-corpus 看类计数下降。  
**禁止**：只改规则不入库；默认云端 API 全文 rewrite。
