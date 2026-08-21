/**
 * 转换改动置信度：指导 UI 优先审阅 medium / low。
 *
 * high   — 机械整理，误伤面小，默认可直接接受
 * medium — 结构推断（围栏延伸/修复、层级重排等），建议扫一眼 Diff
 * low    — 启发式较强或规则本身标了 low，需人工确认
 */

export const CHANGE_META = {
  // —— high ——
  'image-link': { confidence: 'high', label: '图片链接改写', hint: 'blog-images API → images/ 本地路径' },
  'autolink-unwrap': { confidence: 'high', label: '裸 URL 展开', hint: '[url](url) → 裸链接' },
  'quote-space': { confidence: 'high', label: '引号空格', hint: '去掉引号与 URL 之间的空格' },
  'escaped-dash': { confidence: 'high', label: '转义横线', hint: '去掉无意义的 \\---' },
  'escaped-flag': { confidence: 'high', label: '转义参数', hint: '去掉命令参数前多余反斜杠' },
  'escaped-heading': { confidence: 'high', label: '转义标题', hint: '还原被转义成 \\# 的标题' },
  'prompt-strip': { confidence: 'high', label: '提示符剥离', hint: '去掉 #/$/> 后写入代码框' },
  'heading-numbering': { confidence: 'high', label: '标题去序号', hint: '去掉「一、」「1.」等前缀' },
  'heading-spacing': { confidence: 'high', label: '标题空格', hint: '规范 # 与标题文字间距' },
  'heading-empty-drop': {
    confidence: 'high',
    label: '空标题删除',
    hint: '删除无文字的 ### / ## 等空标题行',
  },
  'emphasis-junk-drop': {
    confidence: 'high',
    label: '空加粗废行',
    hint: '删除仅含 ** / **** 的富文本残留行',
  },
  'fence-trim': { confidence: 'high', label: '围栏边缘空行', hint: '去掉 ``` 紧邻的空行' },
  'fence-blank-collapse': { confidence: 'high', label: '围栏内空行', hint: '压缩 bash 围栏内空行' },
  'trailing-ws': { confidence: 'high', label: '行尾空白', hint: '去掉行尾空格' },
  'blank-collapse': { confidence: 'high', label: '空行压缩', hint: '围栏外连续空行压到 1 行' },
  'env-section': { confidence: 'high', label: '环境章节规范', hint: '统一 ● 字段格式' },

  // —— medium ——
  'emphasis-heading-repair': {
    confidence: 'medium',
    label: '加粗撕碎标题修复',
    hint: '**#****Qwen** / ### **Qwen****-W4A8** → 合法标题',
  },
  'fence-wrap': {
    confidence: 'medium',
    label: '裸命令补围栏',
    hint: '按命令白名单把裸命令包进 ```bash',
  },
  'fence-output': {
    confidence: 'medium',
    label: '命令回显并入围栏',
    hint: 'docker ps / kubectl 等命令后的表格输出一并包进代码框',
  },
  'fence-echo-block': {
    confidence: 'medium',
    label: '独立回显块补围栏',
    hint: '前面没有命令的整段服务日志 / ls -l 输出，包进 ```text',
  },
  'fence-extend': {
    confidence: 'medium',
    label: '围栏延伸',
    hint: '中途收口时引号/括号未闭合，后续行并入围栏',
  },
  'fence-repair': {
    confidence: 'medium',
    label: '漏写收口修复',
    hint: '补上缺失的 ```，纠正全篇开/闭错位',
  },
  'bold-heading-promote': {
    confidence: 'medium',
    label: '加粗伪标题还原',
    hint: '同节内连续序号的纯加粗行还原为标题，孤例不动',
  },
  'fence-stray-drop': {
    confidence: 'medium',
    label: '多余收口清理',
    hint: '命令中途冒出的 ``` 会与漏收口的围栏互相配对，吞掉中间的标题',
  },
  'fence-normalize': {
    confidence: 'medium',
    label: '围栏规范化',
    hint: '统一 bash 围栏内部格式',
  },
  'heading-relevel': {
    confidence: 'medium',
    label: '标题层级重排',
    hint: '主题=一级，章节=二级，子步骤=三级',
  },

  // —— low（默认；rules.json 里标 low 的也会落到这里）——
};

const RANK = { high: 0, medium: 1, low: 2 };

function metaFor(id, ruleConfidence) {
  const base = CHANGE_META[id] || {
    confidence: 'medium',
    label: id,
    hint: '未登记的改动类型，按 medium 审阅',
  };
  // rules.json 的 confidence 优先（尤其是 low）
  if (ruleConfidence === 'low' || ruleConfidence === 'medium' || ruleConfidence === 'high') {
    return { ...base, confidence: ruleConfidence };
  }
  return base;
}

/**
 * @param {Record<string, number>} fixChanges
 * @param {Record<string, number>} ruleChanges
 * @param {Array<{id:string,confidence?:string}>} [rules]
 */
export function summarizeChanges(fixChanges = {}, ruleChanges = {}, rules = []) {
  const ruleConf = new Map((rules || []).map((r) => [r.id, r.confidence]));
  const items = [];

  for (const [id, count] of Object.entries(fixChanges || {})) {
    if (!count) continue;
    const meta = metaFor(id);
    items.push({ id, count, source: 'fix', ...meta });
  }
  for (const [id, count] of Object.entries(ruleChanges || {})) {
    if (!count) continue;
    const meta = metaFor(id, ruleConf.get(id));
    items.push({ id, count, source: 'rule', ...meta });
  }

  items.sort((a, b) => {
    const r = (RANK[a.confidence] ?? 9) - (RANK[b.confidence] ?? 9);
    if (r !== 0) return r;
    return b.count - a.count;
  });

  const summary = { high: 0, medium: 0, low: 0, total: 0, review: 0 };
  for (const it of items) {
    summary[it.confidence] = (summary[it.confidence] || 0) + 1;
    summary.total += 1;
    if (it.confidence === 'medium' || it.confidence === 'low') summary.review += 1;
  }
  return { items, summary };
}

/**
 * 给 Diff 行打一个启发式置信度，便于「仅需审阅」过滤。
 * @param {{type:string,text:string,wsOnly?:boolean}} row
 * @param {Record<string, number>} changes  merge 后的 fix+rule changes
 */
export function classifyDiffRow(row, changes = {}) {
  if (!row || row.type === 'same') return null;
  if (row.wsOnly) return 'high';

  const t = row.text || '';
  const has = (id) => (changes[id] || 0) > 0;

  // 空白类改动
  if (!t.trim()) return 'high';

  // 标题相关
  if (/^\s{0,3}#{1,6}\s/.test(t)) {
    if (has('heading-relevel')) return 'medium';
    return 'high';
  }

  // 围栏边界 / 延伸 / 修复
  if (/^\s*```/.test(t)) {
    if (has('fence-extend') || has('fence-repair') || has('fence-wrap')) return 'medium';
    return 'high';
  }

  // JSON / 花括号续行（典型 fence-extend）
  if (has('fence-extend') && (/^\s*[\[{}"'\\]/.test(t) || /\\["']/.test(t) || /^\s*[}\]],?/.test(t))) {
    return 'medium';
  }

  // 续行缩进包（fence-wrap 吸收）
  if (has('fence-wrap') && (/^\s{2,}\S/.test(t) || /\\\s*$/.test(t) || /^\s*-{1,2}[A-Za-z]/.test(t))) {
    return 'medium';
  }

  // 提示符剥离后的命令行
  if (has('prompt-strip') && /^(apt|docker|curl|cd|pip|vllm|sudo)\b/.test(t.trim())) {
    return 'high';
  }

  // 低置信规则改写的正文，难以精确归因，遇到 low 规则命中时把非代码行标 low
  const lowHit = Object.keys(changes).some((id) => {
    const m = CHANGE_META[id];
    return changes[id] > 0 && m?.confidence === 'low';
  });
  if (lowHit && !/^\s{0,3}#{1,6}\s|^\s*```|^\s*(-{1,2}|\\|\{|\[)/.test(t)) {
    return 'low';
  }

  if (has('fence-wrap') || has('fence-extend') || has('fence-repair') || has('heading-relevel')) {
    return 'medium';
  }
  return 'high';
}
