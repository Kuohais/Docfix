/**
 * 第二层检测：与修复器解耦的可疑行扫描
 *
 *   node --test tools/docfix/tests/suspect-scan.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scanSuspectLines } from '../lib/suspect-scan.mjs';
import { detectResiduals } from '../lib/corpus-scan.mjs';

const ids = (r) => Object.keys(r);
const lines = (r) => Object.values(r).reduce((s, a) => s + a.length, 0);

describe('scanSuspectLines · 召回', () => {
  it('命令行尾带中文注释仍报出（修复器盲区）', () => {
    const r = scanSuspectLines('# 主题\n\nvi /data/conf/app.yml # 修改模型路径\n');
    assert.ok(r['suspect-command']?.length >= 1);
  });

  it('中文连接词串起的两条命令报出', () => {
    const r = scanSuspectLines('# 主题\n\napt-get install git-lfs 或者yum install git-lfs\n');
    assert.ok(r['suspect-command']?.length >= 1);
  });

  it('YAML 配置片段裸在正文报出', () => {
    const r = scanSuspectLines('# 主题\n\npaths:\n  checkpoint_dir: /data/models/demo\n');
    assert.ok(r['suspect-config']?.length >= 1);
  });

  it('服务日志回显报出', () => {
    const r = scanSuspectLines('# 主题\n\n(APIServer pid=12345) INFO:     Started server process\n');
    assert.ok(r['suspect-log']?.length >= 1);
  });

  it('ls -l 三行全部报出，不因形态差异漏掉', () => {
    const text = [
      '# 主题',
      '',
      'total 12',
      'drwxr-xr-x 2 root root 4096 Jan  1 00:00 models',
      '-rw-r--r-- 1 root root  128 Jan  1 00:00 app.yml',
    ].join('\n');
    const r = scanSuspectLines(text);
    assert.equal(r['suspect-table-echo']?.length, 3);
  });

  it('加粗与纯文字充当小标题报出', () => {
    const r = scanSuspectLines('# 主题\n\n**加粗充当小标题**\n\n1）、纯文字序号标题\n');
    assert.ok(r['suspect-bold-heading']?.length >= 1);
    assert.ok(r['suspect-numbered-prose']?.length >= 1);
  });
});

describe('scanSuspectLines · 不误报', () => {
  it('围栏内的命令与日志一律不报', () => {
    const text = [
      '# 主题',
      '',
      '```bash',
      'docker run -d --name svc example/runtime:2.0',
      'paths:',
      '(APIServer pid=1) INFO:     started',
      'total 12',
      '```',
    ].join('\n');
    assert.deepEqual(scanSuspectLines(text), {});
  });

  it('中文正文、列表、引用、图片不报', () => {
    const text = [
      '# 主题',
      '',
      '## 章节',
      '',
      '本文介绍如何部署模型，请先确认环境。',
      '',
      '- 第一项说明',
      '- 第二项说明',
      '',
      '> 注意：需要 4 张卡。',
      '',
      '![截图](images/a/b.png)',
      '',
      '训练耗时约 12:30 结束。',
    ].join('\n');
    assert.deepEqual(scanSuspectLines(text), {});
  });

  it('整句加粗中文与带句末标点的加粗不当作标题', () => {
    const text = '# 主题\n\n**注意：这一段是强调说明，不是小标题。**\n';
    assert.equal(scanSuspectLines(text)['suspect-bold-heading'], undefined);
  });

  it('已规范化的干净文档零报告', () => {
    const text = ['# 主题', '', '## 安装', '', '```bash', 'pip install demo', '```', ''].join('\n');
    assert.deepEqual(scanSuspectLines(text), {});
  });
});

describe('与修复器解耦', () => {
  it('修复器沉默的内容，第二层仍能报出', () => {
    const text = [
      '# 主题',
      '',
      '## 安装',
      '',
      'apt-get install git-lfs 或者yum install git-lfs',
      '',
      'paths:',
      '  checkpoint_dir: /data/models/demo',
    ].join('\n');

    // detectResiduals 复用修复器谓词，对这些行给不出任何 residual-bare-command
    const residual = detectResiduals(text);
    assert.equal(residual['residual-bare-command'], undefined);

    // 第二层判据独立，能看见
    const suspect = scanSuspectLines(text);
    assert.ok(lines(suspect) >= 3, `应报出多行，实际 ${lines(suspect)}：${ids(suspect)}`);
  });
});
