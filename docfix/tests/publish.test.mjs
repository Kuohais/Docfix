/**
 * 提 PR 的纯逻辑与安全护栏
 *
 *   node --test tools/docfix/tests/publish.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifySelection, parseRemote, prHead, validateBranch, validateFiles } from '../lib/publish.mjs';
import { fileFromEntry, idFromFile, mergeIndex, normalizeEntry, validateEntries } from '../lib/blog-index.mjs';
import { looksLikeToken, redact } from '../lib/credentials.mjs';

describe('parseRemote', () => {
  it('解析 https 与 ssh 两种写法', () => {
    const want = { host: 'github.com', owner: 'Deep-Spark', repo: 'blogs' };
    for (const url of [
      'https://github.com/Deep-Spark/blogs.git',
      'https://github.com/Deep-Spark/blogs',
      'git@github.com:Deep-Spark/blogs.git',
      'ssh://git@github.com/Deep-Spark/blogs.git',
    ]) {
      assert.deepEqual(parseRemote(url), want, url);
    }
  });

  it('地址里带用户名也能解析', () => {
    assert.deepEqual(parseRemote('https://someone@github.com/Deep-Spark/blogs.git'), {
      host: 'github.com',
      owner: 'Deep-Spark',
      repo: 'blogs',
    });
  });

  it('无法识别时返回 null', () => {
    assert.equal(parseRemote('/local/path/repo'), null);
    assert.equal(parseRemote(''), null);
  });
});

describe('validateBranch', () => {
  it('正常分支名通过', () => {
    assert.equal(validateBranch('docfix/20260821-1400', 'master'), null);
  });

  it('拒绝提交到默认分支', () => {
    assert.match(validateBranch('master', 'master'), /默认分支/);
    assert.match(validateBranch('main', 'main'), /默认分支/);
  });

  it('拒绝空名与非法字符', () => {
    assert.ok(validateBranch('', 'master'));
    assert.ok(validateBranch('feat branch', 'master'));
    assert.ok(validateBranch('feat~1', 'master'));
    assert.ok(validateBranch('feat..x', 'master'));
    assert.ok(validateBranch('-lead', 'master'));
    assert.ok(validateBranch('trail/', 'master'));
  });
});

describe('validateFiles', () => {
  it('正常文章通过', () => {
    assert.equal(validateFiles(['8a16948a.md', 'demo.md']), null);
  });

  it('空选择被拒', () => {
    assert.ok(validateFiles([]));
    assert.ok(validateFiles(null));
  });

  it('索引不接受手工勾选：由工具依上游重建', () => {
    assert.match(validateFiles(['blogs.json']), /不用勾选/);
  });

  it('其他非 Markdown 仍被拒', () => {
    assert.match(validateFiles(['config.yml']), /只能提交 Markdown/);
    assert.match(validateFiles(['images/a.png']), /只能提交 Markdown/);
  });

  it('工具自身的文件被拒', () => {
    assert.match(validateFiles(['tools/docfix/lib/fix.mjs']), /工具自身/);
    assert.match(validateFiles(['tools/README.md']), /工具自身/);
  });

  it('路径穿越被拒', () => {
    assert.match(validateFiles(['../outside.md']), /非法路径/);
    assert.match(validateFiles(['/etc/x.md']), /非法路径/);
  });
});

describe('prHead', () => {
  it('有写权限时直接用分支名', () => {
    assert.equal(prHead({ mode: 'direct', pushOwner: 'Deep-Spark' }, 'docfix/x'), 'docfix/x');
  });

  it('走 fork 时必须带上 owner 前缀', () => {
    assert.equal(prHead({ mode: 'fork', pushOwner: 'Kuohais' }, 'docfix/x'), 'Kuohais:docfix/x');
  });
});

describe('classifySelection', () => {
  const base = new Set(['keep.md', 'blogs.json']);
  const tracked = new Set(['keep.md', 'internal.md', 'blogs.json']);

  it('区分新文章、已有文章与上游已删除的文章', () => {
    const r = classifySelection(['keep.md', 'internal.md', 'brand-new.md'], base, tracked);
    assert.deepEqual(r.existing, ['keep.md']);
    assert.deepEqual(r.removedUpstream, ['internal.md'], '上游删过的必须单独拎出来');
    assert.deepEqual(r.fresh, ['brand-new.md']);
  });

  it('本地未跟踪且上游没有的才算新文章', () => {
    const r = classifySelection(['brand-new.md'], base, tracked);
    assert.deepEqual(r.fresh, ['brand-new.md']);
    assert.equal(r.removedUpstream.length, 0);
  });
});

describe('索引条目', () => {
  const ok = { id: 'my-post', title: '标题', category: '模型部署', pubtime: '20260821150000', tags: 'x86_64,vLLM' };

  it('id 由文件名推出', () => {
    assert.equal(idFromFile('my-post.md'), 'my-post');
  });

  it('新结构没有 file 字段时按 id 推出文件名', () => {
    assert.equal(fileFromEntry({ id: 'my-post' }), 'my-post.md');
  });

  it('旧结构的 file 字段仍然优先，且只取文件名', () => {
    assert.equal(fileFromEntry({ id: 'x', file: 'blogs/old-post.md' }), 'old-post.md');
    assert.equal(fileFromEntry({ id: 'x', file: 'C:\\a\\old-post.md' }), 'old-post.md');
  });

  it('两个字段都缺时返回空，交由调用方跳过', () => {
    assert.equal(fileFromEntry({}), '');
    assert.equal(fileFromEntry(null), '');
  });

  it('只保留上游的字段，tags 支持逗号分隔', () => {
    const e = normalizeEntry(ok);
    assert.deepEqual(Object.keys(e), ['id', 'title', 'category', 'pubtime', 'visible', 'tags']);
    assert.deepEqual(e.tags, ['x86_64', 'vLLM']);
    assert.equal(e.visible, true);
  });

  it('内部字段不会被带进去', () => {
    const e = normalizeEntry({ ...ok, author: '张三', content_text: '正文', content_hash: 'abc' });
    assert.equal('author' in e, false);
    assert.equal('content_text' in e, false);
  });

  it('条目数与新文章数必须一致', () => {
    assert.match(validateEntries([], ['a.md']), /数量必须一致/);
    assert.match(validateEntries([ok, ok], ['my-post.md']), /数量必须一致/);
  });

  it('条目 id 必须对上文件名', () => {
    assert.match(validateEntries([ok], ['other.md']), /没有对应的新文章文件/);
    assert.equal(validateEntries([ok], ['my-post.md']), null);
  });

  it('缺字段与时间格式错误都被拦下', () => {
    assert.match(validateEntries([{ ...ok, title: '' }], ['my-post.md']), /缺少标题/);
    assert.match(validateEntries([{ ...ok, category: '' }], ['my-post.md']), /缺少分类/);
    assert.match(validateEntries([{ ...ok, pubtime: '2026' }], ['my-post.md']), /14 位数字/);
  });

  it('并入上游索引：追加新条目，同 id 则更新', () => {
    const upstream = JSON.stringify([{ id: 'old', title: '旧', category: 'c', pubtime: '20260101000000', visible: true, tags: [] }]);
    const merged = JSON.parse(mergeIndex(upstream, [ok]));
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, 'old', '上游原有条目必须原样保留');
    assert.equal(merged[1].id, 'my-post');

    const updated = JSON.parse(mergeIndex(upstream, [{ ...ok, id: 'old', title: '新标题' }]));
    assert.equal(updated.length, 1, '同 id 是更新不是追加');
    assert.equal(updated[0].title, '新标题');
  });

  it('带 BOM 的上游索引也能解析，且 BOM 保留', () => {
    const out = mergeIndex('\uFEFF[]', [ok]);
    assert.equal(out.startsWith('\uFEFF'), true, 'BOM 必须原样保留');
    assert.equal(JSON.parse(out.slice(1)).length, 1);
  });

  // 换行风格若被改写，diff 会显示成整份文件删除再新增，看不出真正的改动
  it('原文是 CRLF 时输出也用 CRLF', () => {
    const upstream = ['[', '  {', '    "id": "old"', '  }', ']', ''].join('\r\n');
    const out = mergeIndex(upstream, []);
    assert.equal(out.includes('\r\n'), true);
    assert.equal(/[^\r]\n/.test(out), false, '不得混入裸 LF');
    assert.equal(out.endsWith('\r\n'), true, '结尾换行也要沿用');
  });

  it('原文是 LF 时输出保持 LF', () => {
    const out = mergeIndex('[\n  {\n    "id": "old"\n  }\n]\n', []);
    assert.equal(out.includes('\r'), false);
    assert.equal(out.endsWith('\n'), true);
  });

  it('只加一条时，除新增行外其余逐字节不变', () => {
    const upstream =
      ['[', '  {', '    "id": "old",', '    "title": "旧"', '  }', ']', ''].join('\r\n');
    const out = mergeIndex(upstream, []);
    assert.equal(out, upstream, '没有新增条目时输出应与原文完全一致');
  });
});

describe('凭据处理', () => {
  it('识别常见 PAT 形态', () => {
    assert.equal(looksLikeToken('ghp_' + 'a'.repeat(36)), true);
    assert.equal(looksLikeToken('github_pat_' + 'b'.repeat(30)), true);
    assert.equal(looksLikeToken('a'.repeat(40)), true);
  });

  it('明显不是 token 的输入被拒', () => {
    assert.equal(looksLikeToken(''), false);
    assert.equal(looksLikeToken('我的密码'), false);
    assert.equal(looksLikeToken('123456'), false);
  });

  it('redact 抹掉输出里的 token', () => {
    const token = 'ghp_' + 'c'.repeat(36);
    const msg = `fatal: unable to access 'https://x-access-token:${token}@github.com/o/r.git'`;
    const safe = redact(msg, token);
    assert.equal(safe.includes(token), false, 'token 不得出现在返回信息里');
    assert.match(safe, /\*\*\*/);
  });

  it('即便不知道 token 值也能按前缀抹掉', () => {
    const safe = redact('token=ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    assert.equal(/ghp_[A-Za-z0-9]{10,}/.test(safe), false);
  });
});
