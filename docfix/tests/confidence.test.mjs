/**
 * 置信度汇总单测
 *
 *   node --test tools/docfix/tests/confidence.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeChanges, classifyDiffRow } from '../lib/confidence.mjs';

describe('summarizeChanges', () => {
  it('ranks medium/low into review count', () => {
    const { items, summary } = summarizeChanges(
      { 'trailing-ws': 3, 'fence-extend': 13, 'heading-relevel': 2 },
      { 'sftp-download-hint': 1 },
      [{ id: 'sftp-download-hint', confidence: 'low' }]
    );
    assert.equal(summary.high, 1);
    assert.equal(summary.medium, 2);
    assert.equal(summary.low, 1);
    assert.equal(summary.review, 3);
    assert.equal(items[0].confidence, 'high');
    assert.ok(items.some((i) => i.id === 'sftp-download-hint' && i.confidence === 'low'));
  });
});

describe('classifyDiffRow', () => {
  it('marks whitespace-only as high', () => {
    assert.equal(classifyDiffRow({ type: 'add', text: '   ', wsOnly: true }, {}), 'high');
  });

  it('marks fence-extend JSON lines as medium', () => {
    assert.equal(
      classifyDiffRow({ type: 'add', text: '        \\"model\\": \\"/data/x\\",' }, { 'fence-extend': 5 }),
      'medium'
    );
  });

  it('marks heading-relevel as medium', () => {
    assert.equal(
      classifyDiffRow({ type: 'add', text: '## 创建容器' }, { 'heading-relevel': 1 }),
      'medium'
    );
  });
});
