#!/usr/bin/env node
/**
 * 根据 fixtures 下各用例的 input.md 生成 / 更新 expected.md。
 *
 *   node tools/docfix/tests/generate-goldens.mjs
 *   node tools/docfix/tests/generate-goldens.mjs --only=fence-json-mid-close
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { processFileContent } from '../lib/fix.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(ROOT, 'fixtures');

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

const dirs = fs
  .readdirSync(FIXTURES, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((name) => !only || name === only)
  .sort();

if (!dirs.length) {
  console.error(only ? `未找到 fixture: ${only}` : 'fixtures/ 下没有用例');
  process.exit(1);
}

for (const name of dirs) {
  const dir = path.join(FIXTURES, name);
  const inputPath = path.join(dir, 'input.md');
  if (!fs.existsSync(inputPath)) {
    console.warn(`跳过 ${name}：缺少 input.md`);
    continue;
  }
  const input = fs.readFileSync(inputPath, 'utf8');
  const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
  const expectedPath = path.join(dir, 'expected.md');
  fs.writeFileSync(expectedPath, text, 'utf8');

  const meta = {
    description: fs.existsSync(path.join(dir, 'README.md'))
      ? undefined
      : `auto-generated ${new Date().toISOString().slice(0, 10)}`,
    changes: stat.changes,
  };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
  console.log(`✓ ${name}`);
  console.log(`  changes: ${JSON.stringify(stat.changes)}`);
}

console.log(`\n已更新 ${dirs.length} 个 golden。请用 git diff 审阅后再提交。`);
