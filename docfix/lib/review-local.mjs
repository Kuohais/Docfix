/**
 * 可选本地模型审查（Ollama / LM Studio 等 OpenAI 兼容接口）。
 * 仅对 medium/low 改动给出 accept|reject|uncertain，默认不写回正文。
 *
 * 零 npm 依赖；未启动本地服务时优雅失败。
 */

import fs from 'node:fs';
import path from 'node:path';
import { REPO, loadJson, CONFIG } from './shared.mjs';
import { processFileContent } from './fix.mjs';
import { applyRulesToContent } from './rules.mjs';
import { summarizeChanges, classifyDiffRow } from './confidence.mjs';

const DEFAULT_BASE = process.env.DOCFIX_REVIEW_BASE_URL || 'http://127.0.0.1:11434';
const DEFAULT_MODEL = process.env.DOCFIX_REVIEW_MODEL || 'llama3.2';

export function parseReviewLocalArgs(argv) {
  const opt = {
    file: null,
    baseUrl: DEFAULT_BASE,
    model: DEFAULT_MODEL,
    apply: false,
    maxHunks: 12,
    timeoutMs: 120_000,
  };
  for (const a of argv) {
    if (a.startsWith('--file=')) opt.file = a.slice(7);
    else if (a.startsWith('--base-url=')) opt.baseUrl = a.slice(11).replace(/\/$/, '');
    else if (a.startsWith('--model=')) opt.model = a.slice(8);
    else if (a === '--apply') opt.apply = true;
    else if (a.startsWith('--max-hunks=')) opt.maxHunks = Number(a.slice(12)) || 12;
    else if (a.startsWith('--timeout-ms=')) opt.timeoutMs = Number(a.slice(13)) || 120_000;
    else throw new Error(`未知参数: ${a}`);
  }
  if (!opt.file) throw new Error('review-local 需要 --file=xxx.md');
  if (opt.apply) {
    throw new Error('review-local 默认禁止写回；--apply 尚未开放（请人工根据结论改稿或补 fixture）');
  }
  return opt;
}

/** 简易行级 diff，供审查挑 medium/low 行。 */
export function lineDiff(before, after) {
  const a = String(before).replace(/\r\n/g, '\n').split('\n');
  const b = String(after).replace(/\r\n/g, '\n').split('\n');
  const rows = [];
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const left = a[i];
    const right = b[i];
    if (left === right) {
      rows.push({ type: 'same', text: left ?? '', line: i + 1 });
    } else {
      if (left !== undefined) rows.push({ type: 'del', text: left, line: i + 1 });
      if (right !== undefined) rows.push({ type: 'add', text: right, line: i + 1 });
    }
  }
  return rows;
}

export function collectReviewHunks(before, after, changes, maxHunks = 12) {
  const rows = lineDiff(before, after);
  const hunks = [];
  for (const row of rows) {
    if (row.type === 'same') continue;
    const conf = classifyDiffRow(row, changes);
    if (conf !== 'medium' && conf !== 'low') continue;
    hunks.push({
      line: row.line,
      type: row.type,
      confidence: conf,
      text: row.text.slice(0, 200),
    });
    if (hunks.length >= maxHunks) break;
  }
  return hunks;
}

function buildPrompt(file, reviewItems, hunks) {
  const items = reviewItems.map((i) => `- ${i.id} (${i.confidence}): ${i.label} ×${i.count}`).join('\n');
  const body = hunks.map((h) => `L${h.line} [${h.type}/${h.confidence}] ${h.text}`).join('\n');
  return `你是文档转换审阅助手。下面是对 Markdown 博客跑本地确定性转换后的 medium/low 改动。
请对每个 hunk 给出 verdict：accept（合理）、reject（误伤）、uncertain（吃不准）。
只输出 JSON 数组，不要其它文字。格式：
[{"line":1,"verdict":"accept","reason":"简短中文"}]

文件: ${file}

改动类型:
${items || '(无)'}

Diff 片段:
${body || '(无 medium/low 行)'}
`;
}

async function chatCompletion(baseUrl, model, prompt, timeoutMs) {
  const url = `${baseUrl}/v1/chat/completions`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: 'You review markdown conversion diffs. Reply with JSON only.' },
          { role: 'user', content: prompt },
        ],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      throw new Error(`本地模型 HTTP ${res.status}: ${t.slice(0, 200)}`);
    }
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || '';
    return content;
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonArray(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('模型未返回 JSON 数组');
  return JSON.parse(text.slice(start, end + 1));
}

function resolveDocPath(file) {
  const raw = String(file || '');
  const candidates = [path.resolve(REPO, raw), path.join(REPO, path.basename(raw))];
  for (const abs of candidates) {
    const rel = path.relative(REPO, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    if (fs.existsSync(abs) && abs.endsWith('.md')) return abs;
  }
  throw new Error(`文件不存在: ${file}`);
}

/**
 * 对单文件跑转换并请求本地模型审查 medium/low hunk。
 * 永不写盘。
 */
export async function reviewFileLocal(opt) {
  const abs = resolveDocPath(opt.file);

  const original = fs.readFileSync(abs, 'utf8');
  const body = original.charCodeAt(0) === 0xfeff ? original.slice(1) : original;
  const rulesDoc = loadJson(path.join(CONFIG, 'rules.json'));
  const assetsDoc = loadJson(path.join(CONFIG, 'assets.json'));

  const fixed = processFileContent(body, { preserveHardBreaks: true });
  const ruled = applyRulesToContent(fixed.text, { rulesDoc, assetsDoc, includeLow: false });
  const mergedChanges = { ...fixed.stat.changes, ...ruled.stats.changes };
  const changePack = summarizeChanges(fixed.stat.changes, ruled.stats.changes, rulesDoc.rules || []);
  const reviewItems = changePack.items.filter((i) => i.confidence === 'medium' || i.confidence === 'low');
  const hunks = collectReviewHunks(body, ruled.text, mergedChanges, opt.maxHunks);

  const result = {
    file: path.relative(REPO, abs).replace(/\\/g, '/'),
    baseUrl: opt.baseUrl,
    model: opt.model,
    changeSummary: changePack.summary,
    reviewItems,
    hunks,
    decisions: [],
    error: null,
    writeback: false,
  };

  if (!hunks.length) {
    result.note = '无 medium/low Diff 行，跳过模型调用';
    return result;
  }

  try {
    const raw = await chatCompletion(
      opt.baseUrl,
      opt.model,
      buildPrompt(result.file, reviewItems, hunks),
      opt.timeoutMs
    );
    result.raw = raw;
    result.decisions = parseJsonArray(raw);
  } catch (err) {
    result.error = err.message || String(err);
    result.hint =
      '请确认本机已启动 Ollama/LM Studio，且 OpenAI 兼容口可用：' +
      `${opt.baseUrl}/v1/chat/completions ；或用 Cursor 按 docs/cursor-review.md 人工审阅。`;
  }

  return result;
}

export async function runReviewLocalCli(opt) {
  console.log(`review-local  file=${opt.file}  model=${opt.model}  base=${opt.baseUrl}`);
  console.log('（只审阅，不写回）');
  console.log('');
  const result = await reviewFileLocal(opt);
  if (result.error) {
    console.error(`失败: ${result.error}`);
    if (result.hint) console.error(result.hint);
    process.exitCode = 1;
  } else if (result.note) {
    console.log(result.note);
  } else {
    console.log(`hunks=${result.hunks.length}  decisions=${result.decisions.length}`);
    for (const d of result.decisions) {
      console.log(`  L${d.line}  ${d.verdict}  ${d.reason || ''}`);
    }
  }
  console.log('');
  console.log(JSON.stringify({ ...result, raw: undefined }, null, 2));
  return result;
}
