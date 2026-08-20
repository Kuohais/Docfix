import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './shared.mjs';

const FENCE = /^\s*```/;
const HEADING = /^(\s{0,3})(#{1,6})\s*(.*)$/;

/**
 * 标题序号前缀，例如「一、」「1、」「1)、」「（1）」「1.」、以及「3 启动容器」
 * 这种「数字 + 空白 + 中文」写法。
 * 末尾的 (?!\d) / 中文前瞻 避免把「4.4.0 版本说明」的版本号当成序号吃掉。
 */
const NUMBERING =
  /^(?:[（(]?\s*(?:第\s*)?(?:[一二三四五六七八九十百千]+|\d+)(?:\s*[、.．。,，)）]+(?!\d)|\s+(?=[\u4e00-\u9fff])))+/;

/** 序号剥离后可能残留的分隔符（含成对强调符）。 */
const LEADING_SEPARATOR = /^[\s、.．。,，:：)）*_~]+/;

/** 标题尾部无意义符号：冒号、逗号、句点、星号、强调符等。 */
const TRAILING_SYMBOLS = /[\s:：,，、。.．*_~]+$/;

/** 零宽字符（零宽空格 / 连接符 / BOM 等），肉眼不可见但会污染标题。 */
const ZERO_WIDTH = /[\u200B\u200C\u200D\u2060\uFEFF]/g;

/** Markdown 转义反斜杠，如 `1\.`、`\-`、`\(` —— 去掉反斜杠保留原字符。 */
const MD_ESCAPE = /\\([\\`*_{}\[\]()#+\-.!~|>])/g;

/** 仅由 * / 空白构成的废行（富文本残留的空加粗）。 */
const EMPHASIS_JUNK = /^\s*\*(?:\s*\*)*\s*$/;

/**
 * 修复富文本粘贴造成的「加粗撕碎标题」：
 * - 删除纯 `**` / `****` 废行
 * - `###  **Qwen****-W4A8**` → 去掉标题内 * 
 * - `**#****Qwen**` / `******#使用v1**`：去 * 后若是「# 紧贴正文」，还原为合法标题
 *
 * 安全边界：去 * 后若是 `# 正文`（井号后已有空格），视为普通加粗，不动。
 */
export function repairBrokenEmphasis(lines, stat) {
  let inFence = false;
  const out = [];

  for (const line of lines) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }

    if (EMPHASIS_JUNK.test(line) && line.includes('*')) {
      stat?.count('emphasis-junk-drop');
      continue;
    }

    const headingMatch = line.match(/^(\s{0,3})(#{1,6})(.*)$/);
    if (headingMatch) {
      const [, indent, hashes, rest] = headingMatch;
      if (!/\*/.test(rest)) {
        out.push(line);
        continue;
      }
      const title = rest.replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
      if (!title) {
        stat?.count('heading-empty-drop');
        continue;
      }
      const rebuilt = `${indent}${hashes} ${title}`;
      if (rebuilt !== line) stat?.count('emphasis-heading-repair');
      out.push(rebuilt);
      continue;
    }

    // `**#**  **标题**`：井号自成一对 `**`，与标题之间还隔着空格。
    // 区别于正文里的 `**# 文字**`（井号与文字同在一个加粗段内），后者必须保留。
    const boxedHash = line.match(/^\s{0,3}\*\*(#{1,6})\*\*\s*(\S.*)$/);
    if (boxedHash) {
      const title = boxedHash[2].replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
      if (title) {
        stat?.count('emphasis-heading-repair');
        out.push(`${boxedHash[1]} ${title}`);
        continue;
      }
    }

    if (/\*/.test(line) && /#/.test(line)) {
      const stripped = line.replace(/\*+/g, '').trim();
      // 仅修复「# 与正文粘连」——富文本撕碎的典型形态
      const glued = stripped.match(/^(#{1,6})(\S.*)$/);
      if (glued) {
        stat?.count('emphasis-heading-repair');
        out.push(`${glued[1]} ${glued[2].trim()}`);
        continue;
      }
    }

    out.push(line);
  }

  return out;
}

/** 整行被 ** 包裹的加粗行（含 `**2）****执行**` 这种被撕成多段的），返回去掉 * 后的文字。 */
function boldOnlyText(line) {
  const t = line.trim();
  if (!t.startsWith('**') || !t.endsWith('**')) return null;
  const inner = t.replace(/\*+/g, '').trim();
  return inner || null;
}

/** 加粗行开头的阿拉伯序号，取其数值；没有序号返回 null。 */
function boldLeadingNumber(text) {
  const m = text.match(/^[（(]?\s*(\d+)\s*[）)、.．,，]\s*\S/);
  return m ? Number(m[1]) : null;
}

/**
 * 把「加粗充当小标题」还原成真标题，仅在有序列证据时动手。
 *
 * 单看一行无法区分小标题和普通强调，猜错就改坏原意。但同一节内出现两行以上
 * 纯加粗、序号连续（1）2）3）…）的行，几乎不可能是普通强调。要求连续是关键：
 * 孤例和序号对不上的都放过，宁可漏也不误改。
 *
 * 提升后保留序号原样，交给 normalizeHeadings 统一剥离与重排层级。
 */
export function promoteNumberedBoldHeadings(lines, stat) {
  let inFence = false;
  let sectionLevel = 0;
  let group = [];
  const promote = new Map();

  const flush = () => {
    if (group.length >= 2) {
      let ok = true;
      for (let k = 1; k < group.length; k++) {
        if (group[k].num !== group[k - 1].num + 1) ok = false;
      }
      if (ok) for (const c of group) promote.set(c.idx, c);
    }
    group = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const h = line.match(HEADING);
    if (h) {
      flush();
      sectionLevel = h[2].length;
      continue;
    }

    const text = boldOnlyText(line);
    if (!text) continue;
    const num = boldLeadingNumber(text);
    if (num === null) {
      flush();
      continue;
    }
    group.push({ idx: i, text, level: Math.min(6, Math.max(2, sectionLevel + 1)) });
    group[group.length - 1].num = num;
  }
  flush();

  if (!promote.size) return lines;

  const out = lines.slice();
  for (const [idx, c] of promote) {
    out[idx] = `${'#'.repeat(c.level)} ${c.text}`;
    stat?.count('bold-heading-promote');
  }
  return out;
}

/** 判断序号种类：中文数字（章节）还是阿拉伯数字（子步骤）。 */
function numberingKind(title) {
  const m = title.match(
    /^[（(]?\s*(?:第\s*)?([一二三四五六七八九十百千]+|\d+)(?:\s*[、.．。,，)）]+|\s+(?=[\u4e00-\u9fff]))/
  );
  if (!m) return 'none';
  return /\d/.test(m[1]) ? 'arabic' : 'cjk';
}

/** 清理标题文字：去零宽字符、去 Markdown 转义反斜杠。 */
function cleanHeadingText(raw) {
  return raw.replace(ZERO_WIDTH, '').replace(MD_ESCAPE, '$1');
}

/**
 * 依据序号种类重排标题层级：
 * - 首个标题 → 一级（文档主题）
 * - 中文数字章节（一、二、）→ 二级
 * - 阿拉伯数字子步骤（1. 2.）→ 见过章节时三级，否则二级
 * - 无序号：残留在一级的（与主题同级）降为二级，其余保持原级
 * 只在存在序号信号时才动手，避免打乱本就规范的文档。
 */
function relevelHeadings(meta) {
  let sawSection = false;
  // 当前章节在原文里的层级，以及它被移动了多少级；
  // 章节下面没有序号的子标题要跟着平移，否则父子会被拍平成同级。
  let sectionLevel = null;
  let delta = 0;

  const openSection = (h) => {
    h.newLevel = 2;
    sawSection = true;
    sectionLevel = h.level;
    delta = 2 - h.level;
  };

  meta.forEach((h, i) => {
    if (i === 0) {
      h.newLevel = 1;
      return;
    }
    if (h.kind === 'cjk') {
      openSection(h);
      return;
    }
    if (h.kind === 'arabic') {
      // 井号深度与所在章节相同（如「# 一、」后面的「# 3.」）说明是并列章节，不是子步骤
      if (sawSection && sectionLevel !== null && h.level <= sectionLevel) {
        openSection(h);
        return;
      }
      h.newLevel = sawSection ? 3 : 2;
      return;
    }
    if (sectionLevel !== null && h.level > sectionLevel) {
      h.newLevel = Math.min(6, Math.max(2, h.level + delta));
      return;
    }
    if (h.level <= 1) {
      openSection(h);
      return;
    }
    h.newLevel = h.level;
    if (h.level === 2) openSection(h);
  });

  // 层级最多比上一个标题深一级，避免出现 2 → 4 这种跳跃
  let prev = 1;
  meta.forEach((h, i) => {
    if (i === 0) {
      prev = h.newLevel;
      return;
    }
    h.newLevel = Math.max(2, Math.min(h.newLevel, prev + 1));
    prev = h.newLevel;
  });
}

let cached = null;

export function loadFormatConfig(file) {
  if (cached && !file) return cached;
  const p = file || path.join(CONFIG, 'format.json');
  const doc = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
  if (!file) cached = doc;
  return doc;
}

/** 在中日韩字符与拉丁字母/数字之间补一个空格，仅用于字段名。 */
export function spaceCJKLatin(s) {
  return s
    .replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2')
    .replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * 标题规范化：
 * - 去零宽字符与 Markdown 转义反斜杠（`1\.` → `1.`）
 * - 删除序号前缀（「一、」「1.」等）与首尾无意义符号
 * - 删除无文字的空标题行（单独的 `###` / `## ` 等）
 * - 可选按序号种类重排层级（主题=一级，章节=二级，子步骤=三级）
 * - 统一 `#  标题` 为 `# 标题`
 */
export function normalizeHeadings(lines, stat, cfg) {
  const conf = cfg?.heading || {};
  if (!conf.strip_numbering && !conf.normalize_spacing && !conf.relevel) return lines;

  let inFence = false;
  const meta = [];
  const removeIdx = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const m = line.match(HEADING);
    if (!m) continue;

    const [, indent, hashes, rawTitle] = m;
    let title = cleanHeadingText(rawTitle);
    // 标题内残留的加粗撕碎片段（****）先清掉，避免符号暴露
    if (/\*/.test(title)) {
      title = title.replace(/\*+/g, '');
      stat?.count('emphasis-heading-repair');
    }
    let kind = 'none';

    if (conf.strip_numbering) {
      kind = numberingKind(title);
      const stripped = title.replace(NUMBERING, '');
      if (stripped !== title && stripped.trim()) title = stripped;
      else kind = 'none';
    }

    title = title.replace(LEADING_SEPARATOR, '').replace(TRAILING_SYMBOLS, '').trim();
    // 空标题（原文 `###` / 剥序号后无字）会在预览里露出无意义的 #，直接删掉
    if (!title) {
      removeIdx.add(i);
      continue;
    }

    meta.push({ idx: i, indent, level: hashes.length, title, kind });
  }

  if (conf.relevel && meta.length) relevelHeadings(meta);

  const out = lines.slice();
  for (const h of meta) {
    const level = conf.relevel && h.newLevel ? h.newLevel : h.level;
    const rebuilt = `${h.indent}${'#'.repeat(level)} ${h.title}`;
    if (rebuilt === lines[h.idx]) continue;
    if (h.kind !== 'none') stat?.count('heading-numbering');
    if (conf.relevel && h.newLevel && h.newLevel !== h.level) stat?.count('heading-relevel');
    if (h.kind === 'none' && (!h.newLevel || h.newLevel === h.level)) stat?.count('heading-spacing');
    out[h.idx] = rebuilt;
  }

  if (!removeIdx.size) return out;

  const cleaned = [];
  for (let i = 0; i < out.length; i++) {
    if (removeIdx.has(i)) {
      stat?.count('heading-empty-drop');
      continue;
    }
    cleaned.push(out[i]);
  }
  return cleaned;
}

/** 每个围栏块内部：去掉紧邻开头与结尾的空行。 */
export function trimFenceEdges(lines, stat, cfg) {
  if (cfg?.fence?.trim_edges === false) return lines;

  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!FENCE.test(line)) {
      out.push(line);
      i++;
      continue;
    }

    const open = line;
    const inner = [];
    i++;
    while (i < lines.length && !FENCE.test(lines[i])) {
      inner.push(lines[i]);
      i++;
    }
    const close = i < lines.length ? lines[i] : null;
    if (close !== null) i++;

    let start = 0;
    let end = inner.length;
    while (start < end && inner[start].trim() === '') start++;
    while (end > start && inner[end - 1].trim() === '') end--;
    const trimmedCount = inner.length - (end - start);
    if (trimmedCount > 0) stat?.count('fence-trim', trimmedCount);

    out.push(open, ...inner.slice(start, end));
    if (close !== null) out.push(close);
  }
  return out;
}

/** 围栏外连续空行压缩到至多 max 行。 */
export function collapseBlankLines(lines, stat, cfg) {
  const max = cfg?.fence?.max_blank_lines ?? 1;
  const out = [];
  let inFence = false;
  let blanks = 0;

  for (const line of lines) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      blanks = 0;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    if (line.trim() === '') {
      blanks++;
      if (blanks > max) {
        stat?.count('blank-collapse');
        continue;
      }
      out.push(line);
      continue;
    }
    blanks = 0;
    out.push(line);
  }
  return out;
}

/**
 * 只认识白名单里的字段名，避免「驱动与 SDK 安装说明见：https://…」
 * 这类带冒号的正常句子被误判成环境字段。
 */
function canonicalKey(rawKey, aliases, known) {
  const key = rawKey.trim();
  if (aliases[key]) return aliases[key];

  const compact = key.replace(/\s+/g, '');
  if (aliases[compact]) return aliases[compact];

  const spaced = spaceCJKLatin(key);
  if (known.has(spaced)) return spaced;

  return null;
}

/** 从一段自由文本里尽力抽取环境字段（用于「sdk4.4版、X86环境、MR100卡」这类整句）。 */
/**
 * 从散文里抽字段。同时返回命中的原文片段，供调用方判断这行是否已被完全覆盖——
 * 只有完全覆盖的行才可以删，否则一律原样保留，避免丢失「arm 环境」这类未建模的信息。
 */
function extractFromProse(text) {
  const fields = {};
  const matched = [];
  const take = (m, key, value) => {
    if (!m || fields[key] !== undefined) return;
    fields[key] = value;
    matched.push(m[0]);
  };

  const sdk = text.match(/sdk\s*[:：]?\s*v?(\d+(?:\.\d+)*)/i);
  take(sdk, 'SDK 版本', sdk?.[1]);

  const gpu = text.match(/\b(BI-?V\d+[A-Za-z]*|MR-?V?\d+|KC\d+)\b/i);
  take(gpu, 'GPU 型号', gpu?.[1].toUpperCase().replace(/^BIV/, 'BI-V'));

  const arch = text.match(/\b(x86_64|aarch64|arm64)\b/i);
  if (arch) take(arch, 'CPU 架构', arch[1].toLowerCase());
  else {
    const x86 = text.match(/\bX86\b/i);
    take(x86, 'CPU 架构', 'x86_64');
  }

  const count =
    text.match(/(?:最低|所需|需要)?\s*GPU\s*(?:数量|卡数)\s*[:：]?\s*(\d+)/i) ||
    text.match(/(\d+)\s*卡\b/);
  take(count, '模型所需最低 GPU 数量', count?.[1]);

  return { fields, matched };
}

/** 去掉已抽走的片段后，这行是否还剩有意义的内容。 */
function hasResidue(line, matched) {
  let rest = line;
  for (const frag of matched) rest = rest.split(frag).join('');
  // 连接词、项目符号、标点不算内容
  rest = rest
    .replace(/^\s*(?:[-*+]|●|·|•)\s*/, '')
    .replace(/(?:环境|下|中|上|测试|使用|基于|以及|和|与|或|的|在)/g, '')
    .replace(/[\s,，。、；;：:（）()【】\[\]"'"']/g, '');
  return /[\u4e00-\u9fff]|[A-Za-z0-9]/.test(rest);
}

function parseKeyValueLine(line, aliases, known) {
  const cleaned = line.replace(/^\s*(?:[-*+]|●|·|•)\s*/, '').trim();
  if (!cleaned) return null;
  const m = cleaned.match(/^\**\s*([^：:]{1,24}?)\s*\**\s*[：:]\s*(.+?)\s*\**$/);
  if (!m) return null;
  const key = canonicalKey(m[1].replace(/\*/g, ''), aliases, known);
  const value = m[2].replace(/\*+$/, '').trim();
  if (!key || !value) return null;
  return { key, value };
}

/**
 * 规范首个环境章节：
 * - 标题统一为 canonical_title 且去掉序号
 * - 字段统一为 `● 字段：值`，按 field_order 排序
 * - 抽不到的字段留 placeholder，方便人工补
 */
export function normalizeEnvSection(lines, stat, cfg, findings) {
  const conf = cfg?.env_section || {};
  if (conf.enabled === false) return lines;

  const titlePatterns = conf.title_patterns || ['测试环境', '测试条件'];
  const aliases = conf.key_aliases || {};
  const bullet = conf.bullet || '●';
  const order = conf.field_order || [];
  const placeholder = conf.placeholder || '（待补充）';

  let inFence = false;
  let startIdx = -1;
  let hashes = '#';

  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = lines[i].match(HEADING);
    if (!m) continue;
    const title = m[3].replace(NUMBERING, '').trim();
    if (titlePatterns.some((p) => title.includes(p))) {
      startIdx = i;
      hashes = m[2];
      break;
    }
  }

  if (startIdx < 0) return lines;

  let endIdx = lines.length;
  let fenceInBody = false;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (FENCE.test(lines[i])) {
      fenceInBody = !fenceInBody;
      continue;
    }
    if (fenceInBody) continue;
    if (HEADING.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  const body = lines.slice(startIdx + 1, endIdx);
  if (body.some((l) => FENCE.test(l))) return lines;

  const known = new Set([...order, ...Object.values(aliases)]);
  const fields = {};
  const leftovers = [];

  for (const line of body) {
    if (!line.trim()) {
      // 保留段落间的空行，否则两段正文会被并成一段
      if (leftovers.length) leftovers.push('');
      continue;
    }
    const kv = parseKeyValueLine(line, aliases, known);
    if (kv) fields[kv.key] = kv.value;
    else leftovers.push(line.trimEnd());
  }
  while (leftovers.length && leftovers[leftovers.length - 1] === '') leftovers.pop();

  if (leftovers.some((l) => l !== '')) {
    const extracted = extractFromProse(leftovers.join(' ')).fields;
    for (const [k, v] of Object.entries(extracted)) {
      if (!fields[k]) fields[k] = v;
    }
  }

  if (Object.keys(fields).length === 0) return lines;

  const orderedKeys = [...order, ...Object.keys(fields).filter((k) => !order.includes(k))];
  const rendered = [];
  const stillMissing = [];

  for (const key of orderedKeys) {
    const value = fields[key];
    if (value === undefined) {
      if (order.includes(key)) {
        // 缺失字段只进报告。写占位符等于往正文里塞假内容，而没人会回头补
        if (conf.placeholder_missing === true) rendered.push(`${bullet} ${key}：${placeholder}`);
        stillMissing.push(key);
      }
      continue;
    }
    rendered.push(`${bullet} ${key}：${value}`);
  }

  // 只删「整行内容都已被抽成字段」的行；剩一星半点没建模的信息就整行留着
  const unparsed = leftovers.filter((l) => {
    if (l === '') return true;
    const { matched } = extractFromProse(l);
    if (!matched.length) return true;
    return hasResidue(l, matched);
  });
  while (unparsed.length && unparsed[0] === '') unparsed.shift();
  while (unparsed.length && unparsed[unparsed.length - 1] === '') unparsed.pop();

  const replacement = [
    `${hashes} ${conf.canonical_title || '测试环境'}`,
    '',
    ...rendered,
  ];

  if (unparsed.length) {
    replacement.push('', ...unparsed);
  }
  if (stillMissing.length) {
    findings['env-section-missing'] = stillMissing.map((k) => ({ field: k }));
  }

  stat?.count('env-section');

  return [...lines.slice(0, startIdx), ...replacement, '', ...lines.slice(endIdx)];
}
