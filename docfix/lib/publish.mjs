/**
 * 一键提 PR：建分支 → 提交选中的文章 → push → 开 PR。
 *
 * 这是整个工具里唯一会**往远端写**的功能，所以护栏比别处密：
 *   - 只提交显式勾选的 .md，绝不 git add -A
 *   - 拒绝提交 tools/ 下的任何东西（那是工具自己，不该进文章仓库）
 *   - 拒绝直接推默认分支
 *   - 拒绝重新提交上游已删除的文章（那批多半是不对外公开的内容）
 *   - 索引由上游那份重建，不接受本地副本
 *   - 任何输出在返回前都过一遍 redact，避免 token 泄进日志
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './shared.mjs';
import { readCredentials, redact } from './credentials.mjs';
import { fetchBase, listBaseFiles, readBaseFile, buildCommit } from './build-commit.mjs';
import { mergeIndex, validateEntries } from './blog-index.mjs';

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

/**
 * 只允许提交仓库根下的 .md。索引由工具依据上游那份重新生成，
 * 不接受用户直接勾选本地 blogs.json——那会推翻上游的公开条目收敛。
 */
export const INDEX_FILE = 'blogs.json';

export function validateFiles(files) {
  if (!Array.isArray(files) || files.length === 0) return '请至少勾选一个文件';
  for (const f of files) {
    const p = String(f || '').replace(/\\/g, '/');
    if (p.startsWith('/') || p.includes('..')) return `非法路径：${p}`;
    if (p.startsWith('tools/')) return `不能提交工具自身的文件：${p}`;
    if (p === INDEX_FILE) return `${INDEX_FILE} 不用勾选，工具会依据上游最新版本自动生成`;
    if (!p.endsWith('.md')) return `只能提交 Markdown 文件：${p}`;
  }
  return null;
}

/**
 * 按「上游是否存在」给选中的文章分类。
 *
 * 上游删掉过大批内部文章，本地克隆若落后于那次收敛，工作区里仍留着它们。
 * 这类文件一旦提交就等于把内部内容重新发布出去，必须拦死。
 */
export function classifySelection(files, baseFiles, trackedLocally) {
  const fresh = [];
  const existing = [];
  const removedUpstream = [];

  for (const f of files) {
    if (baseFiles.has(f)) existing.push(f);
    else if (trackedLocally.has(f)) removedUpstream.push(f);
    else fresh.push(f);
  }
  return { fresh, existing, removedUpstream };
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

  // 只列仓库根下的 .md 与文章索引；tools/ 已被 .git/info/exclude 忽略，这里再挡一道
  const porcelain = gitQuiet(['status', '--porcelain', '--', '*.md', INDEX_FILE]).out;
  const files = porcelain
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ state: l.slice(0, 2).trim(), file: l.slice(2).trim().replace(/^"|"$/g, '') }))
    .filter((f) => !f.file.startsWith('tools/') && f.file.endsWith('.md'));

  // 用已有的 origin 引用先做一次分类给界面提示；真正提交时会重新 fetch 再判一次
  const ref = gitQuiet(['rev-parse', '--verify', '--quiet', `origin/${defaultBranch}`]);
  let classified = files.map((f) => ({ ...f, kind: 'unknown' }));
  if (ref.ok && ref.out) {
    const baseFiles = listBaseFiles(ref.out);
    const tracked = new Set(gitQuiet(['ls-files']).out.split('\n').filter(Boolean));
    classified = files.map((f) => ({
      ...f,
      kind: baseFiles.has(f.file) ? 'existing' : tracked.has(f.file) ? 'removed-upstream' : 'new',
    }));
  }

  const name = gitQuiet(['config', 'user.name']);
  const email = gitQuiet(['config', 'user.email']);

  return {
    ready: true,
    remote: `${remote.owner}/${remote.repo}`,
    host: remote.host,
    currentBranch,
    defaultBranch,
    files: classified,
    identity: name.ok && email.ok ? `${name.out} <${email.out}>` : null,
    hasToken: Boolean(readCredentials().token),
  };
}

/** 同仓库 PR 直接写分支名；跨 fork 的必须写成 owner:branch，否则 GitHub 找不到分支 */
export function prHead({ mode, pushOwner }, branch) {
  return mode === 'direct' ? branch : `${pushOwner}:${branch}`;
}

async function gh(pathname, token, init = {}) {
  const res = await fetch(`${API}${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'docfix',
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

/**
 * 查清 token 到底有什么权限。403 可能是「没有写权限」也可能是「token 没勾 repo」，
 * 两者错误信息一模一样，只能问 GitHub 才分得清。
 */
export async function checkAccess(token, owner, repo) {
  const me = await gh('/user', token);
  if (!me.ok) {
    return { ok: false, reason: `token 无效或已过期（${me.data.message || me.status}）` };
  }
  const login = me.data.login;

  const up = await gh(`/repos/${owner}/${repo}`, token);
  if (!up.ok) {
    return { ok: false, login, reason: `读不到 ${owner}/${repo}（${up.data.message || up.status}）` };
  }

  const mine = await gh(`/repos/${login}/${up.data.name}`, token);
  return {
    ok: true,
    login,
    canPush: Boolean(up.data.permissions?.push),
    fork: mine.ok && mine.data.fork ? `${login}/${up.data.name}` : null,
  };
}

/**
 * 决定往哪推。刻意不自动创建 fork——那会在用户账号下凭空多出一个仓库，
 * 应该由用户自己点一下决定。
 */
export async function resolveTarget(token, owner, repo) {
  const access = await checkAccess(token, owner, repo);
  if (!access.ok) throw new Error(`${access.reason}。请重新生成一个勾选了 repo 权限的 token`);

  if (access.canPush) return { mode: 'direct', pushOwner: owner, pushRepo: repo };
  if (access.fork) {
    const [pushOwner, pushRepo] = access.fork.split('/');
    return { mode: 'fork', pushOwner, pushRepo };
  }

  throw new Error(
    `token 对 ${owner}/${repo} 没有写权限，你名下也没有它的 fork。两个办法：` +
      '一是确认 token 勾了 repo 权限（最常见的原因）；' +
      `二是先到 https://github.com/${owner}/${repo} 点 Fork，之后本工具会自动改用你的 fork 提交`
  );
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
 * 执行发布。files 为仓库根的相对路径，entries 为新文章的索引信息。
 *
 * 全程只读本地工作区，不切分支、不产生本地提交：commit 直接构建在刚 fetch
 * 下来的上游提交之上，所以本地落后多少都不会造成冲突。
 */
export async function publish({ branch, title, body = '', files, entries = [] }) {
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
  const steps = [];

  try {
    const base = fetchBase(status.defaultBranch);
    steps.push(`基于上游最新提交 ${base.slice(0, 7)}`);

    const baseFiles = listBaseFiles(base);
    const tracked = new Set(gitQuiet(['ls-files']).out.split('\n').filter(Boolean));
    const { fresh, existing, removedUpstream } = classifySelection(files, baseFiles, tracked);

    if (removedUpstream.length) {
      throw new Error(
        `这些文章上游已经删除，多半属于不对外公开的内容，不能重新提交：${removedUpstream.join('、')}。` +
          '如果确实要发布，请先与仓库维护者确认'
      );
    }

    const entryErr = validateEntries(entries, fresh);
    if (entryErr) throw new Error(entryErr);

    const payload = files.map((f) => ({
      path: f,
      content: fs.readFileSync(path.join(REPO, f), 'utf8'),
    }));

    if (fresh.length) {
      // 索引始终以上游那份为基准重建，避免把本地的旧结构整份推上去
      payload.push({
        path: INDEX_FILE,
        content: mergeIndex(readBaseFile(base, INDEX_FILE), entries),
      });
      steps.push(`索引新增 ${fresh.length} 条`);
    }
    if (existing.length) steps.push(`更新 ${existing.length} 篇已有文章`);

    const commit = buildCommit({ base, message: title, entries: payload });
    steps.push('构建提交');

    const target = await resolveTarget(token, owner, repo);

    // token 只在这条命令里出现，不写进 .git/config；同时禁用凭据助手避免弹窗与缓存
    const pushUrl = `https://x-access-token:${token}@${status.host}/${target.pushOwner}/${target.pushRepo}.git`;
    const push = gitQuiet(['-c', 'credential.helper=', 'push', pushUrl, `${commit}:refs/heads/${branch}`]);
    if (!push.ok) {
      const detail = redact(push.out, token);
      throw new Error(
        /403|not granted/i.test(detail)
          ? `推送被拒绝（403）：token 可能没有勾选 repo 权限，或已过期。请重新生成后在「提交」侧栏保存。原始信息：${detail}`
          : `推送失败：${detail}`
      );
    }
    steps.push(`推送到 ${target.pushOwner}/${target.pushRepo}`);

    const pr = await createPullRequest({
      owner,
      repo,
      token,
      head: prHead(target, branch),
      base: status.defaultBranch,
      title,
      body,
    });
    steps.push(`创建 PR #${pr.number}`);

    return { ok: true, url: pr.url, number: pr.number, branch, steps, mode: target.mode };
  } catch (err) {
    // 没动过工作区和本地分支，因此无需回滚
    throw new Error(redact(err.message, token));
  }
}
