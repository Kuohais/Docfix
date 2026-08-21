/**
 * 提 PR 的纯逻辑与安全护栏
 *
 *   node --test tools/docfix/tests/publish.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseRemote, validateBranch, validateFiles } from '../lib/publish.mjs';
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

  it('非 Markdown 被拒', () => {
    assert.match(validateFiles(['blogs.json']), /只能提交 Markdown/);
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
