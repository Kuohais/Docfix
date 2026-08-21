import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileFromEntry } from './blog-index.mjs';

export const TOOL_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const REPO = path.resolve(TOOL_ROOT, '..', '..');
export const INDEX = path.join(REPO, 'blogs.json');
export const CONFIG = path.join(TOOL_ROOT, 'config');

export function loadJson(file) {
  // Windows 上的编辑器常写出带 BOM 的 JSON，JSON.parse 会直接抛错
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

export function loadIndex() {
  const raw = loadJson(INDEX);
  const map = new Map();
  for (const entry of raw) {
    const name = fileFromEntry(entry);
    if (!name) continue;
    map.set(name, entry.visible === true || entry.visible === 'True');
  }
  return map;
}

export function selectFiles(opt, index) {
  if (opt.file) return [opt.file];
  const all = fs.readdirSync(REPO).filter((f) => f.endsWith('.md'));
  return all.filter((f) => {
    if (!index.has(f)) return false;
    const visible = index.get(f);
    if (opt.scope === 'all') return true;
    return opt.scope === 'published' ? visible : !visible;
  });
}

export function parseCommonArgs(argv) {
  const opt = {
    scope: 'unpublished',
    write: false,
    file: null,
    report: null,
  };
  for (const a of argv) {
    if (a === '--write') opt.write = true;
    else if (a.startsWith('--scope=')) opt.scope = a.slice(8);
    else if (a.startsWith('--file=')) opt.file = a.slice(7);
    else if (a.startsWith('--report=')) opt.report = a.slice(9);
  }
  if (!['all', 'published', 'unpublished'].includes(opt.scope)) {
    throw new Error(`--scope 只能是 all / published / unpublished，收到: ${opt.scope}`);
  }
  return opt;
}

/** 把文档切成「正文」与「代码围栏」片段，便于只在正文里做替换。 */
export function splitFenceRegions(text) {
  const lines = text.split(/\r?\n/);
  const regions = [];
  let inFence = false;
  let buf = [];
  let kind = 'prose';

  const flush = () => {
    if (buf.length === 0) return;
    regions.push({ kind, text: buf.join('\n') });
    buf = [];
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      flush();
      regions.push({ kind: inFence ? 'prose' : 'fence', text: line });
      inFence = !inFence;
      kind = inFence ? 'fence' : 'prose';
      continue;
    }
    if (buf.length === 0) kind = inFence ? 'fence' : 'prose';
    buf.push(line);
  }
  flush();
  return regions;
}

/**
 * splitFenceRegions 已按行切分且围栏标记独占一个 region，
 * 因此直接用换行拼接即可还原原文，不能再额外插入空行。
 */
export function joinFenceRegions(regions) {
  return regions.map((r) => r.text).join('\n');
}

/** 简单 {{a.b}} 模板替换，仅支持一层点路径。 */
export function renderTemplate(str, ctx, missing = []) {
  if (typeof str !== 'string') return str;
  return str.replace(/\{\{([a-zA-Z0-9_.-]+)\}\}/g, (whole, key) => {
    const val = resolvePath(ctx, key);
    if (val === undefined || val === null || val === '') {
      missing.push(key);
      return whole;
    }
    return String(val);
  });
}

export function resolvePath(ctx, dotted) {
  const parts = dotted.split('.');
  let cur = ctx;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

export function deepMerge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object' && out[k] && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}
