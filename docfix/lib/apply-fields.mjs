import { splitFenceRegions, joinFenceRegions } from './shared.mjs';

const PLACEHOLDER_RE = /\{\{([a-zA-Z0-9_.-]+)\}\}/g;

/** 统计每个字段在正文中出现的占位符数量，用于面板提示。 */
export function countPlaceholders(content, fieldKeys) {
  const counts = {};
  for (const key of fieldKeys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = content.match(new RegExp(`\\{\\{${escaped}\\}\\}`, 'g'));
    counts[key] = matches ? matches.length : 0;
  }
  return counts;
}

/** 从正文中提取已有占位符，用于预填面板。 */
export function extractFieldValues(content, fieldKeys) {
  const counts = countPlaceholders(content, fieldKeys);
  const values = {};
  for (const [key, n] of Object.entries(counts)) {
    if (n > 0) values[key] = '';
  }
  return values;
}

/**
 * 将面板字段写入 MD：
 * - {{key}} 占位符：全文替换（含代码块，因多为 URL/路径）
 * - 仅当字段有值时才替换
 */
export function applyFieldsToContent(content, fields) {
  const applied = [];
  let text = content;

  for (const [key, raw] of Object.entries(fields || {})) {
    const value = String(raw ?? '').trim();
    if (!value) continue;

    const token = `{{${key}}}`;
    const before = text;
    text = text.split(token).join(value);

    const re = new RegExp(`\\{\\{${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}\\}`, 'g');
    text = text.replace(re, value);

    if (text !== before) {
      applied.push({ key, count: (before.match(new RegExp(`\\{\\{${key}\\}\\}`, 'g')) || []).length || 1 });
    }
  }

  return { text, applied };
}

/** 扫描正文（不含代码块）中的可替换问题，供面板展示提示。 */
export function scanProseIssues(content) {
  const regions = splitFenceRegions(content);
  const prose = regions.filter((r) => r.kind === 'prose').map((r) => r.text).join('\n');
  const issues = [];

  if (/developers@iluvatar\.com/.test(prose)) {
    issues.push({ id: 'contact-email', message: '正文含 developers@iluvatar.com，建议替换为公开下载地址' });
  }
  if (/请联系|售后|技术支持/.test(prose)) {
    issues.push({ id: 'contact-phrase', message: '正文含「请联系/售后/技术支持」类表述' });
  }
  if (/\[https?:\/\/[^\]]+\]\(https?:\/\/[^\)]+\)/.test(content)) {
    issues.push({ id: 'md-url', message: '存在 Markdown 化的 URL（curl 中会导致复制失败）' });
  }
  if (/\b(?:10|172|192)\.(?:\d{1,3}\.){2}\d{1,3}\b/.test(prose)) {
    issues.push({ id: 'internal-ip', message: '正文含内网 IP 地址' });
  }

  const placeholders = [...content.matchAll(PLACEHOLDER_RE)].map((x) => x[1]);
  const uniq = [...new Set(placeholders)];
  if (uniq.length) {
    issues.push({ id: 'placeholders', message: `未替换占位符: ${uniq.join(', ')}` });
  }

  return issues;
}

export function applyFieldsWithReport(content, fields) {
  const issuesBefore = scanProseIssues(content);
  const { text, applied } = applyFieldsToContent(content, fields);
  const issuesAfter = scanProseIssues(text);
  return { text, applied, issuesBefore, issuesAfter };
}
