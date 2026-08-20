# Cursor 审阅 → fixture 沉淀（无云 API）

转换热路径保持本地确定性规则。Cursor（或人工）只审 **medium / low** 改动，并把确认过的样例沉进 golden。

## 何时用

- UI Diff 勾了「仅需审阅」，或侧栏「改动」里有 medium/low
- `scan-corpus` 报表里某 residual / finding 类仍有计数
- 改完启发式后，需要确认没有误伤

## 提示词模板

把下面整段贴进 Cursor，并附上：改动类型、前后文（或 Diff 片段）、原文文件名。

```text
你是 docfix 转换审阅助手。下面是本地确定性转换产生的 medium/low 改动。
对每个改动给出且仅给出一个结论：

- keep — 改动正确，可接受
- revert — 误伤，应恢复原文逻辑（说明原因）
- new-fixture-sketch — 规则方向对，但需补变体用例；给出最小 input.md 草稿

禁止改写全文；禁止引入云端 API。若建议改规则，必须同时给出可测的 fixture 草稿。

【文件】
（文件名）

【改动类型】
（例如 fence-wrap ×3, fence-extend ×2）

【Diff / 前后文】
（粘贴相关行）
```

## 沉淀纪律

1. `keep` 且代表新模式 → 裁剪成 `tests/fixtures/<name>/input.md`
2. 同问题类至少再补 **2 个变体**（空格、提示符 `$/#`、表头略变、转义序号等），合计 **≥3**
3. `node tools/docfix/tests/generate-goldens.mjs --only=<name>`
4. `git diff` 审 `expected.md`，再跑 `node --test tools/docfix/tests/*.test.mjs`
5. **禁止只改规则不入库**

详见 [tests/README.md](../tests/README.md)。

## 与语料扫描配合

```bash
node tools/docfix/docfix.mjs scan-corpus --scope=all --report=tools/docfix/corpus-report.json
```

按 `byClass` 一次修一类；修完重扫，确认该类计数下降。
