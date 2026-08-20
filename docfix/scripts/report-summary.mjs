#!/usr/bin/env node
/**
 * 把 scan-corpus 的 JSON 报告渲染成 Markdown 摘要（写到 stdout）。
 *
 *   node tools/docfix/scripts/report-summary.mjs corpus-report.json
 *
 * CI 里通常重定向到 $GITHUB_STEP_SUMMARY。
 */
import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('用法: report-summary.mjs <corpus-report.json>');
  process.exit(1);
}

const report = JSON.parse(fs.readFileSync(file, 'utf8'));
const { summary, byClass = [] } = report;
const lines = [];

lines.push('## docfix 语料扫描');
lines.push('');
lines.push(
  `扫描 **${summary.filesScanned}** 篇，其中 **${summary.filesChanged}** 篇会被改写，共 **${summary.classCount}** 个问题类。`
);
lines.push('');
lines.push(
  `待人工审阅条目：medium ${summary.confidence.medium} / low ${summary.confidence.low}`
);
lines.push('');

const kinds = [
  ['residual', '转换后残留（优先修）'],
  ['finding', '静态检查命中'],
  ['confidence', '需人工审阅的改动'],
  ['change', '自动改动统计'],
];

for (const [kind, title] of kinds) {
  const rows = byClass.filter((c) => c.kind === kind);
  if (!rows.length) continue;
  lines.push(`### ${title}`);
  lines.push('');
  lines.push('| 问题类 | 次数 | 涉及文章 | 样例 |');
  lines.push('|---|---:|---:|---|');
  for (const c of rows.slice(0, 25)) {
    const s = c.samples?.[0];
    const sample = s ? `${s.file}${s.line ? ` L${s.line}` : ''}: ${(s.text || s.note || '').replace(/\|/g, '\\|').slice(0, 60)}` : '';
    lines.push(`| \`${c.id}\` | ${c.count} | ${c.fileCount} | ${sample} |`);
  }
  if (rows.length > 25) lines.push(`| … 另有 ${rows.length - 25} 类 | | | |`);
  lines.push('');
}

process.stdout.write(lines.join('\n') + '\n');
