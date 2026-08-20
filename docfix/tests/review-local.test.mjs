/**
 * review-local：本地审查辅助（不连网）
 *
 *   node --test tools/docfix/tests/review-local.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collectReviewHunks, lineDiff, parseReviewLocalArgs } from '../lib/review-local.mjs';

describe('lineDiff / collectReviewHunks', () => {
  it('挑出 medium 相关 Diff 行', () => {
    const before = '# 题\n\ndocker ps\n';
    const after = '# 题\n\n```bash\ndocker ps\n```\n';
    const changes = { 'fence-wrap': 1 };
    const hunks = collectReviewHunks(before, after, changes, 20);
    assert.ok(hunks.length >= 1);
    assert.ok(hunks.every((h) => h.confidence === 'medium' || h.confidence === 'low'));
  });

  it('无改动时 hunk 为空', () => {
    const text = '# 题\n';
    assert.equal(collectReviewHunks(text, text, {}, 10).length, 0);
    assert.ok(lineDiff(text, text).every((r) => r.type === 'same'));
  });
});

describe('parseReviewLocalArgs', () => {
  it('要求 --file，并拒绝 --apply 写回', () => {
    assert.throws(() => parseReviewLocalArgs([]), /--file/);
    assert.throws(() => parseReviewLocalArgs(['--file=a.md', '--apply']), /禁止写回/);
    const opt = parseReviewLocalArgs(['--file=a.md', '--model=llama3.2']);
    assert.equal(opt.file, 'a.md');
    assert.equal(opt.model, 'llama3.2');
    assert.equal(opt.apply, false);
  });
});
