/**
 * 语料批量 convert 扫描：按「问题类」聚合改动与 residual，便于一次修一类。
 *
 * 只读干跑，不写盘。可选接入 apply-rules 统计。
 */

import fs from 'node:fs';
import path from 'node:path';
import { REPO, loadIndex, selectFiles, loadJson, CONFIG } from './shared.mjs';
import { processFileContent, isCommandLine, isCommandOutputLine, scanContentFindings } from './fix.mjs';
import { applyRulesToContent } from './rules.mjs';
import { summarizeChanges } from './confidence.mjs';
import { scanSuspectLines } from './suspect-scan.mjs';

const FENCE = /^\s*```/;
const HEADING = /^\s{0,3}(#{1,6})(?:\s+(.*))?$/;
const EMPTY_HEADING = /^\s{0,3}#{1,6}\s*$/;
const NUMBERED_HEADING =
  /^\s{0,3}#{1,6}\s+(?:[一二三四五六七八九十]+[、.]|\d+\\?[、.）)]|\d+\s+[\u4e00-\u9fff])/;

/**
 * 转换后仍可能残留的问题类（启发式）。
 * @returns {Record<string, Array<{line:number,text:string,note?:string}>>}
 */
export function detectResiduals(text) {
  const lines = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');
  const out = {};

  const push = (cls, item) => {
    out[cls] = out[cls] || [];
    out[cls].push(item);
  };

  const fenceCount = lines.filter((l) => FENCE.test(l)).length;
  if (fenceCount % 2 !== 0) {
    push('residual-unbalanced-fences', {
      line: 0,
      text: '',
      note: `围栏标记 ${fenceCount} 个，为奇数`,
    });
  }

  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const n = i + 1;
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    if (EMPTY_HEADING.test(line)) {
      push('residual-empty-heading', { line: n, text: line.trim().slice(0, 80) });
    }
    if (NUMBERED_HEADING.test(line)) {
      push('residual-numbered-heading', { line: n, text: line.trim().slice(0, 120) });
    }
    if (isCommandLine(line)) {
      push('residual-bare-command', { line: n, text: line.trim().slice(0, 120) });
    }
    if (isCommandOutputLine(line)) {
      push('residual-bare-output', { line: n, text: line.trim().slice(0, 120) });
    }
    // 富文本撕碎标题残留
    if (/\*{2,}/.test(line) && /#/.test(line)) {
      push('residual-emphasis-heading', { line: n, text: line.trim().slice(0, 120) });
    } else if (/^\s*\*+\s*$/.test(line)) {
      push('residual-emphasis-junk', { line: n, text: line.trim().slice(0, 40) });
    }
  }

  const findings = scanContentFindings(text);
  for (const [id, hits] of Object.entries(findings)) {
    if (id === 'unbalanced-fences') continue; // 已用 residual-unbalanced-fences
    const list = Array.isArray(hits) ? hits : [{ note: String(hits) }];
    for (const h of list) {
      push(`finding-${id}`, {
        line: h.line || 0,
        text: (h.text || h.note || '').slice(0, 120),
        note: h.note,
      });
    }
  }

  return out;
}

function bumpClass(byClass, id, kind, file, sample, n = 1) {
  const slot = byClass[id] || {
    id,
    kind,
    count: 0,
    files: new Set(),
    samples: [],
  };
  slot.count += n;
  slot.files.add(file);
  if (sample && slot.samples.length < 8) {
    slot.samples.push(sample);
  }
  byClass[id] = slot;
}

function serializeClasses(byClass) {
  return Object.values(byClass)
    .map((c) => ({
      id: c.id,
      kind: c.kind,
      count: c.count,
      fileCount: c.files.size,
      files: [...c.files].sort(),
      samples: c.samples,
    }))
    .sort((a, b) => {
      if (a.kind !== b.kind) {
        const order = { residual: 0, suspect: 1, finding: 2, change: 3, confidence: 4 };
        return (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
      }
      return b.count - a.count;
    });
}

export function parseCorpusScanArgs(argv) {
  const opt = {
    scope: 'all',
    file: null,
    report: null,
    applyRules: true,
    includeLowRules: false,
    limit: 0,
  };
  for (const a of argv) {
    if (a.startsWith('--scope=')) opt.scope = a.slice(8);
    else if (a.startsWith('--file=')) opt.file = a.slice(7);
    else if (a.startsWith('--report=')) opt.report = a.slice(9);
    else if (a === '--no-rules') opt.applyRules = false;
    else if (a === '--include-low-rules') opt.includeLowRules = true;
    else if (a.startsWith('--limit=')) opt.limit = Number(a.slice(8)) || 0;
    else throw new Error(`未知参数: ${a}`);
  }
  if (!['all', 'published', 'unpublished'].includes(opt.scope)) {
    throw new Error(`--scope 只能是 all / published / unpublished，收到: ${opt.scope}`);
  }
  return opt;
}

/**
 * @param {object} opt
 * @param {{ files?: string[], index?: Map }} [ctx]
 */
export function runCorpusScan(opt, ctx = {}) {
  const index = ctx.index || loadIndex();
  let files = ctx.files || selectFiles(opt, index);
  if (opt.limit > 0) files = files.slice(0, opt.limit);

  const rulesDoc = opt.applyRules ? loadJson(path.join(CONFIG, 'rules.json')) : null;
  const assetsDoc = opt.applyRules ? loadJson(path.join(CONFIG, 'assets.json')) : null;

  const byClass = {};
  const fileRows = [];
  let changedCount = 0;
  const confidenceTotals = { high: 0, medium: 0, low: 0, review: 0 };

  for (const name of files) {
    const abs = path.join(REPO, name);
    if (!fs.existsSync(abs)) continue;
    const original = fs.readFileSync(abs, 'utf8');
    const hasBom = original.charCodeAt(0) === 0xfeff;
    const body = hasBom ? original.slice(1) : original;

    const fixed = processFileContent(body, { only: null, preserveHardBreaks: true }, { name });
    let text = fixed.text;
    let ruleChanges = {};
    if (opt.applyRules && rulesDoc) {
      const ruled = applyRulesToContent(text, {
        rulesDoc,
        assetsDoc,
        includeLow: opt.includeLowRules,
      });
      text = ruled.text;
      ruleChanges = ruled.stats.changes || {};
    }

    const residuals = detectResiduals(text);
    const suspects = scanSuspectLines(text);
    const changePack = summarizeChanges(fixed.stat.changes, ruleChanges, rulesDoc?.rules || []);
    const changed = text.replace(/\r\n/g, '\n') !== body.replace(/\r\n/g, '\n');
    if (changed) changedCount++;

    for (const [id, n] of Object.entries(fixed.stat.changes || {})) {
      if (!n) continue;
      bumpClass(byClass, id, 'change', name, { file: name, note: `fix:${id} ×${n}` }, n);
    }
    for (const [id, n] of Object.entries(ruleChanges)) {
      if (!n) continue;
      bumpClass(byClass, id, 'change', name, { file: name, note: `rule:${id} ×${n}` }, n);
    }
    for (const [id, hits] of Object.entries(residuals)) {
      for (const h of hits) {
        bumpClass(byClass, id, id.startsWith('finding-') ? 'finding' : 'residual', name, {
          file: name,
          line: h.line,
          text: h.text,
          note: h.note,
        });
      }
    }

    // 第二层检测：判据与修复器解耦，只提示、不参与任何拦截
    for (const [id, hits] of Object.entries(suspects)) {
      for (const h of hits) {
        bumpClass(byClass, id, 'suspect', name, { file: name, line: h.line, text: h.text, note: h.note });
      }
    }

    for (const it of changePack.items) {
      if (it.confidence === 'medium' || it.confidence === 'low') {
        bumpClass(byClass, `confidence-${it.confidence}:${it.id}`, 'confidence', name, {
          file: name,
          note: `${it.label} ×${it.count}`,
        });
        confidenceTotals[it.confidence] += 1;
        confidenceTotals.review += 1;
      } else {
        confidenceTotals.high += 1;
      }
    }

    const residualCount = Object.values(residuals).reduce((s, a) => s + a.length, 0);
    fileRows.push({
      file: name,
      changed,
      fixChanges: fixed.stat.changes,
      ruleChanges,
      residualCount,
      residuals,
      suspectCount: Object.values(suspects).reduce((s, a) => s + a.length, 0),
      suspects,
      changeSummary: changePack.summary,
      reviewItems: changePack.items.filter((i) => i.confidence === 'medium' || i.confidence === 'low'),
    });
  }

  const classes = serializeClasses(byClass);
  const report = {
    generatedAt: new Date().toISOString(),
    opt: {
      scope: opt.scope,
      applyRules: opt.applyRules,
      includeLowRules: opt.includeLowRules,
      file: opt.file || null,
      limit: opt.limit || null,
    },
    summary: {
      filesScanned: fileRows.length,
      filesChanged: changedCount,
      classCount: classes.length,
      residualClasses: classes.filter((c) => c.kind === 'residual').length,
      suspectClasses: classes.filter((c) => c.kind === 'suspect').length,
      suspectLines: classes
        .filter((c) => c.kind === 'suspect')
        .reduce((s, c) => s + c.count, 0),
      findingClasses: classes.filter((c) => c.kind === 'finding').length,
      confidence: confidenceTotals,
    },
    /** 按问题类聚合（主视图） */
    byClass: classes,
    files: fileRows,
  };

  return report;
}

export function printCorpusReport(report) {
  const { summary, byClass } = report;
  console.log(
    `scan-corpus  扫描=${summary.filesScanned}  会改写=${summary.filesChanged}  问题类=${summary.classCount}`
  );
  console.log(
    `  置信度条目  high=${summary.confidence.high}  medium=${summary.confidence.medium}  low=${summary.confidence.low}  需审阅类命中=${summary.confidence.review}`
  );
  console.log(
    `  第二层检测  可疑行=${summary.suspectLines ?? 0}（${summary.suspectClasses ?? 0} 类，只提示不拦截）`
  );
  console.log('');
  console.log('== 按问题类（residual / finding 优先） ==');
  if (!byClass.length) {
    console.log('  无');
    return;
  }
  for (const c of byClass) {
    const tag = c.kind.padEnd(10);
    console.log(
      `  ${tag} ${c.id.padEnd(36)} ${String(c.count).padStart(5)} 次 / ${c.fileCount} 篇`
    );
    for (const s of (c.samples || []).slice(0, 2)) {
      const loc = s.line ? `L${s.line}` : '';
      const bit = (s.text || s.note || '').slice(0, 70);
      if (bit) console.log(`           · ${s.file}${loc ? ' ' + loc : ''}: ${bit}`);
    }
  }
}

export function runCorpusScanCli(opt) {
  const index = loadIndex();
  const files = selectFiles(opt, index);
  const report = runCorpusScan(opt, { index, files });
  printCorpusReport(report);

  if (opt.report) {
    const out = path.resolve(REPO, opt.report);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    // files 可能很大：报告默认带 byClass + 精简 file 摘要
    const slim = {
      ...report,
      files: report.files.map((f) => ({
        file: f.file,
        changed: f.changed,
        residualCount: f.residualCount,
        residualKeys: Object.keys(f.residuals || {}),
        changeSummary: f.changeSummary,
        reviewItemIds: (f.reviewItems || []).map((i) => i.id),
        fixChanges: f.fixChanges,
        ruleChanges: f.ruleChanges,
      })),
    };
    fs.writeFileSync(out, JSON.stringify(slim, null, 2), 'utf8');
    console.log('');
    console.log(`报告已写入 ${path.relative(REPO, out)}`);
  }

  return report;
}
