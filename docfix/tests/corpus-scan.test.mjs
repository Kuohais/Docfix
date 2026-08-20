/**
 * corpus-scan：residual 检测与按类聚合
 *
 *   node --test tools/docfix/tests/corpus-scan.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectResiduals, runCorpusScan } from '../lib/corpus-scan.mjs';

describe('detectResiduals', () => {
  it('检出奇数围栏、空标题、裸命令与回显表', () => {
    const text = [
      '# 主题',
      '',
      '###',
      '',
      'docker ps',
      '',
      'CONTAINER ID   IMAGE         COMMAND',
      'abc123def456   nginx         "nginx"',
      '',
      '```bash',
      'echo hi',
    ].join('\n');

    const r = detectResiduals(text);
    assert.ok(r['residual-unbalanced-fences']?.length >= 1);
    assert.ok(r['residual-empty-heading']?.length >= 1);
    assert.ok(r['residual-bare-command']?.some((h) => /docker ps/.test(h.text)));
    assert.ok(r['residual-bare-output']?.some((h) => /CONTAINER ID/.test(h.text)));
  });

  it('干净文档不应残留空标题/奇数围栏/裸命令', () => {
    const text = ['# 主题', '', '## 章节', '', '```bash', 'echo ok', '```', ''].join('\n');
    const r = detectResiduals(text);
    assert.equal(r['residual-unbalanced-fences'], undefined);
    assert.equal(r['residual-empty-heading'], undefined);
    assert.equal(r['residual-bare-command'], undefined);
  });

  it('检出残留数字空格序号标题', () => {
    const text = '# 主题\n\n## 3 启动容器\n';
    const r = detectResiduals(text);
    assert.ok(r['residual-numbered-heading']?.length >= 1);
  });

  it('检出残留加粗撕碎标题', () => {
    const text = '# 主题\n\n**#****Qwen3.6**\n\n**\n';
    const r = detectResiduals(text);
    assert.ok(r['residual-emphasis-heading']?.length >= 1);
    assert.ok(r['residual-emphasis-junk']?.length >= 1);
  });
});

describe('runCorpusScan', () => {
  it('空文件列表仍返回结构化报告', () => {
    const report = runCorpusScan(
      { scope: 'all', applyRules: false, includeLowRules: false, limit: 0, file: null },
      { files: [], index: new Map() }
    );
    assert.equal(report.summary.filesScanned, 0);
    assert.equal(report.summary.filesChanged, 0);
    assert.equal(report.byClass.length, 0);
    assert.ok(Array.isArray(report.files));
  });
});
