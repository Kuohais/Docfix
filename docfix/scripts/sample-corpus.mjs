#!/usr/bin/env node
/**
 * 从语料索引里确定性抽样，用于人工标注 / 漏报率评估。
 *
 *   node tools/docfix/scripts/sample-corpus.mjs --n=20 --seed=20260819
 *   node tools/docfix/scripts/sample-corpus.mjs --n=20 --scope=published
 *
 * 只输出文件名（每行一个），不读取正文，便于配合 git show 提取历史版本。
 * 固定 seed 保证同一批样本可复现，评估结果才可比较。
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO, loadIndex } from '../lib/shared.mjs';

function parseArgs(argv) {
  const opt = { n: 20, seed: 1, scope: 'all' };
  for (const a of argv) {
    if (a.startsWith('--n=')) opt.n = Number(a.slice(4)) || 20;
    else if (a.startsWith('--seed=')) opt.seed = Number(a.slice(7)) || 1;
    else if (a.startsWith('--scope=')) opt.scope = a.slice(8);
    else throw new Error(`未知参数: ${a}`);
  }
  if (!['all', 'published', 'unpublished'].includes(opt.scope)) {
    throw new Error(`--scope 只能是 all / published / unpublished，收到: ${opt.scope}`);
  }
  return opt;
}

/** mulberry32：小而稳的伪随机数发生器，保证跨平台同 seed 同结果。 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const opt = parseArgs(process.argv.slice(2));
const index = loadIndex();

const pool = [...index.entries()]
  .filter(([name, visible]) => {
    if (!fs.existsSync(path.join(REPO, name))) return false;
    if (opt.scope === 'all') return true;
    return opt.scope === 'published' ? visible : !visible;
  })
  .map(([name]) => name)
  .sort();

if (pool.length === 0) throw new Error('语料池为空');

// Fisher-Yates，取前 n 个
const rand = rng(opt.seed);
const shuffled = [...pool];
for (let i = shuffled.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
}

for (const name of shuffled.slice(0, Math.min(opt.n, shuffled.length))) {
  console.log(name);
}
