/**
 * 直接在上游最新提交之上构建一个 commit，全程不碰工作区、不切分支。
 *
 * 为什么不用 checkout：本地克隆常常落后上游很多，`checkout -b` 会试图把
 * 工作区改写成上游的样子；一旦本地有改动就直接失败，成功了又会把用户的
 * 文件搅乱。用底层的临时索引拼一棵树，既避开这些副作用，也天然消除了
 * 「基线过时导致冲突」——因为基线永远取的是刚 fetch 下来的上游提交。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO } from './shared.mjs';

function git(args, env = {}) {
  return execFileSync('git', args, {
    cwd: REPO,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  }).trim();
}

/** 拉取上游最新状态，返回基线提交号 */
export function fetchBase(defaultBranch) {
  git(['fetch', 'origin', defaultBranch]);
  return git(['rev-parse', `origin/${defaultBranch}`]);
}

/** 上游基线上有哪些文件（用于判断某篇文章在上游是否存在） */
export function listBaseFiles(base) {
  return new Set(git(['ls-tree', '-r', '--name-only', base]).split('\n').filter(Boolean));
}

/** 读取上游基线里某个文件的内容 */
export function readBaseFile(base, file) {
  return git(['show', `${base}:${file}`]);
}

/**
 * 以 base 为父提交，把 entries 里的内容写成一个新 commit。
 * entries: [{ path, content }]，content 为最终要落盘的文本。
 */
export function buildCommit({ base, message, entries }) {
  const tmpIndex = path.join(os.tmpdir(), `docfix-index-${process.pid}-${Date.now()}`);
  const env = { GIT_INDEX_FILE: tmpIndex };
  const tmpFiles = [];

  try {
    git(['read-tree', base], env);

    for (const { path: p, content } of entries) {
      const tmp = path.join(os.tmpdir(), `docfix-blob-${Math.random().toString(36).slice(2)}`);
      fs.writeFileSync(tmp, content, 'utf8');
      tmpFiles.push(tmp);
      const blob = git(['hash-object', '-w', '--path', p, '--', tmp], env);
      git(['update-index', '--add', '--cacheinfo', `100644,${blob},${p}`], env);
    }

    const tree = git(['write-tree'], env);
    if (tree === git(['rev-parse', `${base}^{tree}`])) {
      throw new Error('相对上游没有任何实质改动，无需提交');
    }
    return git(['commit-tree', tree, '-p', base, '-m', message], env);
  } finally {
    for (const f of [...tmpFiles, tmpIndex]) {
      try {
        fs.unlinkSync(f);
      } catch {
        /* ignore */
      }
    }
  }
}
