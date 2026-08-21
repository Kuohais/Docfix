/**
 * GitHub 凭据存取。
 *
 * 存放位置刻意选在**仓库之外**（~/.docfix/credentials.json）：
 * 放进仓库目录早晚会被 `git add -A` 捎带提交，那等于把账号写权限公开出去。
 *
 * token 只在服务端使用，任何接口都不回传给浏览器，前端只能知道「配没配」。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = path.join(os.homedir(), '.docfix');
const FILE = path.join(DIR, 'credentials.json');

export const CREDENTIALS_PATH = FILE;

/** GitHub 的 PAT 形态：classic 是 ghp_，fine-grained 是 github_pat_ */
export function looksLikeToken(token) {
  const t = String(token || '').trim();
  if (!t) return false;
  if (/^gh[pousr]_[A-Za-z0-9]{16,}$/.test(t)) return true;
  if (/^github_pat_[A-Za-z0-9_]{20,}$/.test(t)) return true;
  // 老式 40 位十六进制 token
  return /^[a-f0-9]{40}$/i.test(t);
}

export function readCredentials() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
    return { token: raw.token || '', login: raw.login || '' };
  } catch {
    return { token: '', login: '' };
  }
}

export function hasCredentials() {
  return Boolean(readCredentials().token);
}

export function writeCredentials({ token, login = '' }) {
  if (!looksLikeToken(token)) {
    throw new Error('token 格式不对。请到 GitHub → Settings → Developer settings → Personal access tokens 生成，需要 repo 权限');
  }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ token: String(token).trim(), login }, null, 2), 'utf8');
  // POSIX 上收紧权限；Windows 无此概念，忽略失败
  try {
    fs.chmodSync(FILE, 0o600);
  } catch {
    /* ignore */
  }
  return { path: FILE };
}

export function clearCredentials() {
  try {
    fs.unlinkSync(FILE);
    return true;
  } catch {
    return false;
  }
}

/** 日志/错误信息里凡是可能带 token 的字符串，先过一遍这个 */
export function redact(text, token) {
  let s = String(text ?? '');
  if (token) s = s.split(token).join('***');
  return s.replace(/(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '$1***');
}
