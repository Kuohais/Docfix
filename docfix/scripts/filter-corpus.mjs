#!/usr/bin/env node
/**
 * 从 stdin 读文件列表（每行一个），只保留出现在 blogs.json 里的语料文章。
 *
 *   git diff --name-only ... | node tools/docfix/scripts/filter-corpus.mjs
 *
 * 用途：CI 只对语料文章做红灯拦截，README、docs/ 等仓库自身文档不参与。
 */
import fs from 'node:fs';
import { INDEX } from '../lib/shared.mjs';
import { fileFromEntry } from '../lib/blog-index.mjs';

const index = new Set(
  JSON.parse(fs.readFileSync(INDEX, 'utf8').replace(/^\uFEFF/, ''))
    .map(fileFromEntry)
    .filter(Boolean)
);

const input = fs.readFileSync(0, 'utf8');
for (const line of input.split('\n')) {
  const rel = line.trim();
  if (!rel) continue;
  // 仓库根目录下的语料文章才算数
  if (rel.includes('/')) continue;
  if (index.has(rel)) console.log(rel);
}
