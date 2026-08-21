/**
 * 一键提 PR：建分支 → 提交选中的文章 → push → 开 PR。
 *
 * 这是整个工具里唯一会**往远端写**的功能，所以护栏比别处密：
 *   - 只提交显式勾选的 .md，绝不 git add -A
 *   - 拒绝提交 tools/ 下的任何东西（那是工具自己，不该进文章仓库）
 *   - 拒绝直接推默认分支
 *   - 任何输出在返回前都过一遍 redact，避免 token 泄进日志
 *   - 失败时切回原分支，不留半截状态
 */
import { execFileSync } from 'node:child_process';
import { REPO } from './shared.mjs';
import { readCredentials, redact } from './credentials.mjs';

const API = 'https://api.github.com';

function git(args, opt = {}) {
  return execFileSync('git', args, {
    cwd: REPO,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opt,
  }).trim();
}

function gitQuiet(args, opt = {}) {
  try {
    return { ok: true, out: git(args, opt) };
  } catch (err) {
    return { ok: false, out: `${err.stdout || ''}${err.stderr || ''}`.trim() };
  }
}

/** 支持 https 与 ssh 两种 remote 写法 */
export function parseRemote(url) {
  const u = String(url || '').trim();
  let m = u.match(/^https?:\/\/(?:[^@/]+@)?([^/]+)\/([^/]+)\/(.+?)(?:\.git)?$/);
  if (m) return { host: m[1], owner: m[2], repo: m[3] };
  m = u.match(/^(?:ssh:\/\/)?git@([^:/]+)[:/]([^/]+)\/(.+?)(?:\.git)?$/);
  if (m) return { host: m[1], owner: m[2], repo: m[3] };
  return null;
}

/** 分支名必须能过 git check-ref-format，且不能是默认分支 */
export function validateBranch(name, defaultBranch) {
  const n = String(name || '').trim();
  if (!n) return '分支名不能为空';
  if (n === defaultBranch) return `不能直接提交到默认分支 ${defaultBranch}，请换一个分支名`;
  if (n.length > 200) return '分支名过长';
  if (/[\s~^:?*[\\]/.test(n)) return '分支名不能包含空格或 ~^:?*[\\ 等字符';
  if (/^[-/]|[-/]$|\.\.|@\{|\.lock$/.test(n)) return '分支名格式不合法';
  return null;
}

/** 只允许提交仓库根下的 .md，挡掉 tools/ 与路径穿越 */
export function validateFiles(files) {
  if (!Array.isArray(files) || files.length === 0) return '请至少勾选一个文件';
  for (const f of files) {
    const p = String(f || '').replace(/\\/g, '/');
    if (p.startsWith('/') || p.includes('..')) return `非法路径：${p}`;
    if (p.startsWith('tools/')) return `不能提交工具自身的文件：${p}`;
    if (!p.endsWith('.md')) return `只能提交 Markdown 文件：${p}`;
  }
  return null;
}

function defaultBranchOf() {
  const sym = gitQuiet(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  if (sym.ok && sym.out) return sym.out.replace('refs/remotes/origin/', '');
  // 远端 HEAD 没设过时退回当前分支的上游
  const up = gitQuiet(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (up.ok && up.out.includes('/')) return up.out.split('/').slice(1).join('/');
  return 'main';
}

/** 供 UI 展示：仓库信息 + 本地改动的文章 */
export function getPublishStatus() {
  const inRepo = gitQuiet(['rev-parse', '--is-inside-work-tree']);
  if (!inRepo.ok) return { ready: false, reason: '当前目录不是 git 仓库' };

  const remoteUrl = gitQuiet(['remote', 'get-url', 'origin']);
  if (!remoteUrl.ok) return { ready: false, reason: '仓库没有配置 origin 远端' };

  const remote = parseRemote(remoteUrl.out);
  if (!remote) return { ready: false, reason: `无法解析远端地址：${remoteUrl.out}` };

  const currentBranch = gitQuiet(['rev-parse', '--abbrev-ref', 'HEAD']).out;
  const defaultBranch = defaultBranchOf();

  // 只列仓库根下的 .md；tools/ 已被 .git/info/exclude 忽略，这里再挡一道
  const porcelain = gitQuiet(['status', '--porcelain', '--', '*.md']).out;
  const files = porcelain
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ state: l.slice(0, 2).trim(), file: l.slice(2).trim().replace(/^"|"$/g, '') }))
    .filter((f) => f.file.endsWith('.md') && !f.file.startsWith('tools/'));

  const name = gitQuiet(['config', 'user.name']);
  const email = gitQuiet(['config', 'user.email']);

  return {
    ready: true,
    remote: `${remote.owner}/${remote.repo}`,
    host: remote.host,
    currentBranch,
    defaultBranch,
    files,
    identity: name.ok && email.ok ? `${name.out} <${email.out}>` : null,
    hasToken: Boolean(readCredentials().token),
  };
}

async function createPullRequest({ owner, repo, token, head, base, title, body }) {
  const res = await fetch(`${API}/repos/${owner}/${repo}/pulls`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'docfix',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title, head, base, body }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.errors?.map((e) => e.message).filter(Boolean).join('；') || data.message || `HTTP ${res.status}`;
    throw new Error(`创建 PR 失败：${detail}`);
  }
  return { url: data.html_url, number: data.number };
}

/**
 * 执行发布。files 为仓库根的相对路径。
 */
export async function publish({ branch, title, body = '', files }) {
  const status = getPublishStatus();
  if (!status.ready) throw new Error(status.reason);

  // 先校验入参：没配 token 也该能立刻知道分支名或选择有问题
  const branchErr = validateBranch(branch, status.defaultBranch);
  if (branchErr) throw new Error(branchErr);
  const filesErr = validateFiles(files);
  if (filesErr) throw new Error(filesErr);
  if (!String(title || '').trim()) throw new Error('请填写 PR 标题');

  const { token } = readCredentials();
  if (!token) throw new Error('还没配置 GitHub token，请先在「提交」侧栏保存');
  if (!status.identity) {
    throw new Error('git 还没配置提交身份，请先执行：git config user.name "你的名字" 与 git config user.email "你的邮箱"');
  }

  const [owner, repo] = status.remote.split('/');
  const origin = status.currentBranch;
  const steps = [];
  let switched = false;

  try {
    const exists = gitQuiet(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    if (exists.ok && exists.out) throw new Error(`本地已存在分支 ${branch}，请换个名字`);

    const co = gitQuiet(['checkout', '-b', branch]);
    if (!co.ok) throw new Error(`建分支失败：${redact(co.out, token)}`);
    switched = true;
    steps.push(`建立分支 ${branch}`);

    const add = gitQuiet(['add', '--', ...files]);
    if (!add.ok) throw new Error(`暂存文件失败：${redact(add.out, token)}`);

    const staged = gitQuiet(['diff', '--cached', '--name-only']).out;
    if (!staged) throw new Error('勾选的文件没有实际改动，无需提交');
    steps.push(`提交 ${staged.split('\n').filter(Boolean).length} 个文件`);

    const commit = gitQuiet(['commit', '-m', title]);
    if (!commit.ok) throw new Error(`提交失败：${redact(commit.out, token)}`);

    // token 只在这条命令里出现，不写进 .git/config；同时禁用凭据助手避免弹窗与缓存
    const pushUrl = `https://x-access-token:${token}@${status.host}/${owner}/${repo}.git`;
    const push = gitQuiet(['-c', 'credential.helper=', 'push', pushUrl, `HEAD:refs/heads/${branch}`]);
    if (!push.ok) throw new Error(`推送失败：${redact(push.out, token)}`);
    steps.push('推送到远端');

    const pr = await createPullRequest({
      owner,
      repo,
      token,
      head: branch,
      base: status.defaultBranch,
      title,
      body,
    });
    steps.push(`创建 PR #${pr.number}`);

    gitQuiet(['checkout', origin]);

    return { ok: true, url: pr.url, number: pr.number, branch, steps };
  } catch (err) {
    // 不留半截状态：切回原分支，删掉刚建的空分支
    if (switched) {
      gitQuiet(['checkout', origin]);
      gitQuiet(['branch', '-D', branch]);
    }
    throw new Error(redact(err.message, token));
  }
}
