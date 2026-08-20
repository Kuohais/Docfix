import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG,
  REPO,
  TOOL_ROOT,
  loadJson,
  loadIndex,
  selectFiles,
  splitFenceRegions,
  joinFenceRegions,
  renderTemplate,
  deepMerge,
} from './shared.mjs';
import { processFileContent } from './fix.mjs';

export function parseRulesArgs(argv) {
  const opt = {
    scope: 'unpublished',
    write: false,
    file: null,
    report: null,
    rules: path.join(CONFIG, 'rules.json'),
    assets: path.join(CONFIG, 'assets.json'),
    includeLow: false,
    emitPreview: false,
    postFix: true,
  };
  for (const a of argv) {
    if (a === '--write') opt.write = true;
    else if (a === '--include-low') opt.includeLow = true;
    else if (a === '--emit-preview') opt.emitPreview = true;
    else if (a === '--no-post-fix') opt.postFix = false;
    else if (a.startsWith('--scope=')) opt.scope = a.slice(8);
    else if (a.startsWith('--file=')) opt.file = a.slice(7);
    else if (a.startsWith('--report=')) opt.report = a.slice(9);
    else if (a.startsWith('--rules=')) opt.rules = a.slice(8);
    else if (a.startsWith('--assets=')) opt.assets = a.slice(9);
    else throw new Error(`未知参数: ${a}`);
  }
  if (!['all', 'published', 'unpublished'].includes(opt.scope)) {
    throw new Error(`--scope 只能是 all / published / unpublished，收到: ${opt.scope}`);
  }
  return opt;
}

function buildContext(assets, extra = {}) {
  return deepMerge({ assets: assets.fixed || {}, defaults: assets.defaults || {} }, extra);
}

function applyRuleToText(text, rule, ctx, stats) {
  let out = text;
  const entries = rule.patterns || [];
  for (const entry of entries) {
    const pattern = typeof entry === 'string' ? entry : entry.match;
    const replaceTpl = typeof entry === 'string' ? rule.replace : entry.replace || rule.replace;
    if (!pattern || !replaceTpl) continue;

    const missing = [];
    const replacement = renderTemplate(replaceTpl, ctx, missing);
    if (missing.length) {
      stats.skipped.push({ rule: rule.id, reason: `缺少变量: ${missing.join(', ')}` });
      continue;
    }

    const re = new RegExp(pattern, rule.flags || 'g');
    const before = out;
    out = out.replace(re, () => {
      stats.count(rule.id);
      return replacement;
    });
    if (before === out && rule.report_if_no_match) {
      stats.unchanged.push(rule.id);
    }
  }
  return out;
}

export function applyRulesToContent(body, { rulesDoc, assetsDoc, includeLow = false }) {
  const ctx = buildContext(assetsDoc);
  const stats = { changes: {}, skipped: [], unchanged: [], count(id, n = 1) { this.changes[id] = (this.changes[id] || 0) + n; } };
  const regions = splitFenceRegions(body);

  const outRegions = regions.map((region) => {
    if (region.kind === 'fence') return region;
    let text = region.text;
    for (const rule of rulesDoc.rules || []) {
      if (rule.scope === 'code') continue;
      if (rule.confidence === 'low' && !includeLow) continue;
      text = applyRuleToText(text, rule, ctx, stats);
    }
    return { ...region, text };
  });

  let result = joinFenceRegions(outRegions);

  // scope=all 的规则可以作用于全文（极少使用）
  for (const rule of rulesDoc.rules || []) {
    if (rule.scope !== 'all') continue;
    if (rule.confidence === 'low' && !includeLow) continue;
    result = applyRuleToText(result, rule, ctx, stats);
  }

  return { text: result, stats };
}

function appendCopyright(body, copyrightDoc, params) {
  if (!copyrightDoc?.enabled) return body;
  const lines = [copyrightDoc.separator || '---', '', copyrightDoc.heading || '## 声明', ''];
  for (const line of copyrightDoc.intro || []) lines.push(line, '');
  const models = params.models || (params.model_display_name ? [params.model_display_name] : []);
  for (const model of models) {
    const note = copyrightDoc.model_notes?.[model] || copyrightDoc.model_note_default;
    if (note) lines.push(`- **${model}** — ${note}`);
  }
  for (const ds of params.datasets || []) {
    const note = copyrightDoc.dataset_notes?.[ds] || copyrightDoc.dataset_note_default;
    if (note) lines.push(`- **${ds}** — ${note}`);
  }
  for (const line of copyrightDoc.footer || []) lines.push(line);
  return `${body.replace(/\s+$/, '')}\n\n${lines.join('\n').trim()}\n`;
}

export function processRulesFile(name, opt, { rulesDoc, assetsDoc, copyrightDoc }) {
  const abs = path.join(REPO, name);
  const original = fs.readFileSync(abs, 'utf8');
  const hasBom = original.charCodeAt(0) === 0xfeff;
  const body = hasBom ? original.slice(1) : original;
  const crlf = body.includes('\r\n');

  let { text, stats } = applyRulesToContent(body, {
    rulesDoc,
    assetsDoc,
    includeLow: opt.includeLow,
  });

  if (copyrightDoc?.append_on_apply) {
    text = appendCopyright(text, copyrightDoc, {});
  }

  if (opt.postFix) {
    const fixed = processFileContent(text, {
      only: null,
      preserveHardBreaks: true,
    });
    text = fixed.text;
  }

  let result = text;
  if (crlf) result = result.replace(/\n/g, '\r\n');
  if (hasBom) result = '\ufeff' + result;

  const changed = result !== original;
  if (changed && opt.write) fs.writeFileSync(abs, result, 'utf8');
  if (changed && opt.emitPreview) {
    const dst = path.join(TOOL_ROOT, 'preview-rules', name);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, result, 'utf8');
  }

  return { name, changed, stats };
}

export function runApplyRules(opt, { index, files }) {
  const rulesDoc = loadJson(opt.rules);
  const assetsDoc = loadJson(opt.assets);
  const copyrightPath = path.join(CONFIG, 'copyright.json');
  const copyrightDoc = fs.existsSync(copyrightPath) ? loadJson(copyrightPath) : null;

  console.log(`apply-rules  范围=${opt.scope}  模式=${opt.write ? '写入' : '干跑'}  文件数=${files.length}`);
  console.log(`  规则文件: ${path.relative(REPO, opt.rules)}`);
  console.log('');

  const totals = {};
  const skipped = [];
  let changedCount = 0;

  for (const f of files) {
    const r = processRulesFile(f, opt, { rulesDoc, assetsDoc, copyrightDoc });
    if (r.changed) changedCount++;
    for (const [k, v] of Object.entries(r.stats.changes)) totals[k] = (totals[k] || 0) + v;
    skipped.push(...(r.stats.skipped || []));
  }

  console.log(`== 替换统计（${changedCount} / ${files.length} 篇发生变化） ==`);
  if (Object.keys(totals).length === 0) console.log('  无');
  for (const [rule, n] of Object.entries(totals).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${rule.padEnd(24)} ${String(n).padStart(6)}`);
  }

  if (skipped.length) {
    console.log('');
    console.log(`== 因缺少配置而跳过的规则（${skipped.length} 条） ==`);
    for (const s of skipped.slice(0, 20)) console.log(`  ${s.rule}: ${s.reason}`);
  }

  if (!opt.write) {
    console.log('');
    console.log('当前为干跑。确认无误后加 --write 执行。');
  }
}
