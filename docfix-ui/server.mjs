#!/usr/bin/env node
/**
 * docfix-ui 本地工作台
 * 双栏编辑 + Markdown 预览 + 右侧资源填入面板
 *
 * 启动:
 *   node tools/docfix-ui/server.mjs           # 从 4173 起自动找空闲端口
 *   node tools/docfix-ui/server.mjs 8080      # 指定端口
 *   node tools/docfix-ui/server.mjs --host=0.0.0.0 8080
 */

import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadJson } from '../docfix/lib/shared.mjs';
import { fileFromEntry } from '../docfix/lib/blog-index.mjs';
import { processFileContent, scanContentFindings } from '../docfix/lib/fix.mjs';
import { applyRulesToContent } from '../docfix/lib/rules.mjs';
import {
  applyFieldsWithReport,
  countPlaceholders,
  scanProseIssues,
} from '../docfix/lib/apply-fields.mjs';
import { flattenFindings, FINDING_META } from './lib/findings.mjs';
import { summarizeChanges } from '../docfix/lib/confidence.mjs';
import { parseCorpusScanArgs, runCorpusScan } from '../docfix/lib/corpus-scan.mjs';
import { getPublishStatus, publish, checkAccess, parseRemote } from '../docfix/lib/publish.mjs';
import { writeCredentials, clearCredentials, readCredentials, CREDENTIALS_PATH } from '../docfix/lib/credentials.mjs';
import { loadIndex, selectFiles } from '../docfix/lib/shared.mjs';

const UI_ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(UI_ROOT, 'public');
const REPO = path.resolve(UI_ROOT, '..', '..');
const DOCfix = path.join(REPO, 'tools', 'docfix');
const CONFIG = path.join(DOCfix, 'config');
/** 不指定端口时的起点，占用了就往后顺延。 */
const DEFAULT_PORT = 4173;
const PORT_SCAN_RANGE = 50;

/**
 * 端口来源优先级：命令行 > 环境变量 > 自动挑选。
 * 位置参数直接写数字（`server.mjs 8080`），也接受 `--port=8080`。
 */
function parseArgs(argv) {
  let port = null;
  let host = process.env.DOCFIX_UI_HOST || '127.0.0.1';

  let open = false;

  for (const a of argv) {
    if (a.startsWith('--port=')) port = Number(a.slice(7));
    else if (a.startsWith('--host=')) host = a.slice(7);
    else if (a === '--open') open = true;
    else if (/^\d+$/.test(a)) port = Number(a);
  }
  if (port === null && process.env.DOCFIX_UI_PORT) port = Number(process.env.DOCFIX_UI_PORT);

  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    console.error(`端口不合法: ${port}（应为 1-65535 的整数）`);
    process.exit(1);
  }
  return { port, host, explicit: port !== null, open };
}

/** 由服务端自己打开浏览器，这样端口顺延时也不会打开到错误的地址 */
function openBrowser(url) {
  const cmd =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]];
  try {
    spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* 打不开就算了，命令行里已经打印了地址 */
  }
}

function isPortFree(host, port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, host);
  });
}

async function pickPort(host, start) {
  for (let p = start; p < start + PORT_SCAN_RANGE; p++) {
    if (await isPortFree(host, p)) return p;
  }
  console.error(`${start} 起连续 ${PORT_SCAN_RANGE} 个端口都被占用，请用 server.mjs <端口> 指定`);
  process.exit(1);
}

const {
  port: WANTED_PORT,
  host: HOST,
  explicit: PORT_EXPLICIT,
  open: OPEN_BROWSER,
} = parseArgs(process.argv.slice(2));

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function safeBasename(name) {
  const base = path.basename(name);
  if (!base.endsWith('.md') || base.includes('..')) return null;
  return base;
}

function loadBlogsIndex() {
  const raw = loadJson(path.join(REPO, 'blogs.json'));
  const byFile = new Map();
  for (const entry of raw) {
    const file = fileFromEntry(entry);
    if (!file) continue;
    byFile.set(file, entry);
  }
  return { list: raw, byFile };
}

function getFieldKeysForCategory(categoryId, assets, categoryFields) {
  const fromCat = categoryFields.by_category?.[categoryId];
  const keys = fromCat || categoryFields.default || assets.flexible || [];
  const all = new Set([...keys, ...(assets.flexible || [])]);
  return [...all];
}

function serveStatic(req, res, urlPath) {
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  rel = rel.split('?')[0];

  // 正文里的图片写作 images/xxx/yyy.jpg，预览时需要从仓库根目录取。
  const root = rel.startsWith('/images/') ? REPO : PUBLIC;
  const filePath = path.join(root, rel);
  if (!filePath.startsWith(root)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath);
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
  };
  res.writeHead(200, {
    'Content-Type': types[ext] || 'application/octet-stream',
    // 前端文件改动频繁，避免浏览器缓存住旧版本。
    'Cache-Control': root === PUBLIC ? 'no-cache, no-store, must-revalidate' : 'max-age=3600',
  });
  fs.createReadStream(filePath).pipe(res);
}

async function handleApi(req, res, url) {
  const { byFile } = loadBlogsIndex();

  if (req.method === 'GET' && url.pathname === '/api/blogs') {
    const { list } = loadBlogsIndex();
    const items = list
      .map((e) => ({
        id: e.id,
        title: e.title,
        category: e.category,
        category_id: e.category_id,
        visible: e.visible === true || e.visible === 'True',
        file: fileFromEntry(e),
        author: e.author,
      }))
      .filter((e) => e.file);

    // 磁盘上还没登记进索引的文章也要能打开：新文章的索引条目是提交时才生成的
    const known = new Set(items.map((e) => e.file));
    const extra = fs
      .readdirSync(REPO)
      .filter((f) => f.endsWith('.md') && f !== 'README.md' && !known.has(f))
      .map((f) => ({
        id: f.replace(/\.md$/i, ''),
        title: f,
        category: '未登记',
        visible: false,
        file: f,
        unindexed: true,
      }));

    const all = [...extra, ...items].sort((a, b) => {
      if (Boolean(a.unindexed) !== Boolean(b.unindexed)) return a.unindexed ? -1 : 1;
      return String(a.title).localeCompare(String(b.title), 'zh-CN');
    });
    return json(res, 200, { items: all });
  }

  if (req.method === 'GET' && url.pathname === '/api/config') {
    const assets = loadJson(path.join(CONFIG, 'assets.json'));
    const labels = fs.existsSync(path.join(CONFIG, 'field-labels.json'))
      ? loadJson(path.join(CONFIG, 'field-labels.json'))
      : {};
    const categoryFields = fs.existsSync(path.join(CONFIG, 'category-fields.json'))
      ? loadJson(path.join(CONFIG, 'category-fields.json'))
      : { default: assets.flexible };
    return json(res, 200, { assets, labels, categoryFields });
  }

  const fileMatch = url.pathname.match(/^\/api\/file\/([^/]+)$/);
  if (fileMatch) {
    const base = safeBasename(decodeURIComponent(fileMatch[1]));
    if (!base) return json(res, 400, { error: '非法文件名' });
    const abs = path.join(REPO, base);
    if (!abs.startsWith(REPO)) return json(res, 403, { error: '禁止访问' });

    if (req.method === 'GET') {
      if (!fs.existsSync(abs)) return json(res, 404, { error: '文件不存在' });
      const content = fs.readFileSync(abs, 'utf8');
      const meta = byFile.get(base) || null;
      const assets = loadJson(path.join(CONFIG, 'assets.json'));
      const categoryFields = loadJson(path.join(CONFIG, 'category-fields.json'));
      const fieldKeys = getFieldKeysForCategory(meta?.category_id, assets, categoryFields);
      const placeholderCounts = countPlaceholders(content, fieldKeys);
      return json(res, 200, { file: base, content, meta, placeholderCounts });
    }

    if (req.method === 'PUT') {
      const body = await readBody(req);
      if (typeof body.content !== 'string') return json(res, 400, { error: '缺少 content' });
      fs.writeFileSync(abs, body.content, 'utf8');
      return json(res, 200, { ok: true, file: base });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/publish/status') {
    return json(res, 200, { ...getPublishStatus(), credentialsPath: CREDENTIALS_PATH });
  }

  if (req.method === 'GET' && url.pathname === '/api/publish/access') {
    const s = getPublishStatus();
    if (!s.ready) return json(res, 400, { error: s.reason });
    const { token } = readCredentials();
    if (!token) return json(res, 400, { error: '还没配置 GitHub token' });
    const [owner, repo] = s.remote.split('/');
    try {
      return json(res, 200, await checkAccess(token, owner, repo));
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/publish/credentials') {
    const body = await readBody(req);
    try {
      // 只回存放位置，绝不回显 token
      const r = writeCredentials({ token: body.token, login: body.login || '' });
      return json(res, 200, { ok: true, path: r.path });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (req.method === 'DELETE' && url.pathname === '/api/publish/credentials') {
    return json(res, 200, { ok: clearCredentials() });
  }

  if (req.method === 'POST' && url.pathname === '/api/publish') {
    const body = await readBody(req);
    try {
      const r = await publish({
        branch: body.branch,
        title: body.title,
        body: body.body || '',
        files: body.files || [],
        entries: body.entries || [],
      });
      return json(res, 200, r);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/apply-fields') {
    const body = await readBody(req);
    if (typeof body.content !== 'string') return json(res, 400, { error: '缺少 content' });
    const result = applyFieldsWithReport(body.content, body.fields || {});
    const packed = flattenFindings(scanContentFindings(result.text), result.issuesAfter, result.text);
    return json(res, 200, { ...result, findingItems: packed.items, findingSummary: packed.summary });
  }

  if (req.method === 'POST' && url.pathname === '/api/scan') {
    const body = await readBody(req);
    if (typeof body.content !== 'string') return json(res, 400, { error: '缺少 content' });
    const findings = scanContentFindings(body.content);
    const proseIssues = scanProseIssues(body.content);
    const packed = flattenFindings(findings, proseIssues, body.content);
    return json(res, 200, {
      findingItems: packed.items,
      findingSummary: packed.summary,
      findings,
      proseIssues,
      meta: FINDING_META,
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/postprocess') {
    const body = await readBody(req);
    if (typeof body.content !== 'string') return json(res, 400, { error: '缺少 content' });
    const rulesDoc = loadJson(path.join(CONFIG, 'rules.json'));
    const assetsDoc = loadJson(path.join(CONFIG, 'assets.json'));

    let text = body.content;
    const fixed = processFileContent(text, { only: null, preserveHardBreaks: true });
    text = fixed.text;

    const ruled = applyRulesToContent(text, { rulesDoc, assetsDoc, includeLow: false });
    text = ruled.text;

    const packed = flattenFindings(scanContentFindings(text), scanProseIssues(text), text);
    const changePack = summarizeChanges(fixed.stat.changes, ruled.stats.changes, rulesDoc.rules || []);
    return json(res, 200, {
      text,
      fixChanges: fixed.stat.changes,
      ruleChanges: ruled.stats.changes,
      findings: fixed.findings,
      findingItems: packed.items,
      findingSummary: packed.summary,
      changeItems: changePack.items,
      changeSummary: changePack.summary,
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/corpus-scan') {
    const body = await readBody(req);
    const opt = parseCorpusScanArgs([]);
    opt.scope = ['all', 'published', 'unpublished'].includes(body.scope) ? body.scope : 'all';
    if (body.file) opt.file = safeBasename(String(body.file));
    if (body.limit) opt.limit = Number(body.limit) || 0;
    if (body.applyRules === false) opt.applyRules = false;
    const index = loadIndex();
    const files = selectFiles(opt, index);
    const report = runCorpusScan(opt, { index, files });
    const slim = {
      generatedAt: report.generatedAt,
      summary: report.summary,
      byClass: report.byClass,
      files: report.files.map((f) => ({
        file: f.file,
        changed: f.changed,
        residualCount: f.residualCount,
        residualKeys: Object.keys(f.residuals || {}),
        changeSummary: f.changeSummary,
        reviewItemIds: (f.reviewItems || []).map((i) => i.id),
      })),
    };
    return json(res, 200, slim);
  }

  json(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      serveStatic(req, res, url.pathname);
    }
  } catch (err) {
    console.error(err);
    json(res, 500, { error: err.message || String(err) });
  }
});

// 显式指定的端口被占用时直接报错，不擅自换一个——否则用户会对着写错的地址干等
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error('');
    console.error(`  端口 ${WANTED_PORT} 已被占用。`);
    console.error('  换一个端口: node tools/docfix-ui/server.mjs <端口>');
    console.error('  或省略端口让它自动挑: node tools/docfix-ui/server.mjs');
    console.error('');
    process.exit(1);
  }
  throw err;
});

const PORT = PORT_EXPLICIT ? WANTED_PORT : await pickPort(HOST, DEFAULT_PORT);

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  docfix-ui 已启动');
  console.log(`  打开浏览器: http://${HOST}:${PORT}`);
  console.log(`  文档目录  : ${REPO}`);
  if (!PORT_EXPLICIT && PORT !== DEFAULT_PORT) {
    console.log(`  （${DEFAULT_PORT} 被占用，已自动顺延到 ${PORT}）`);
  }
  console.log('');
  console.log('  按 Ctrl+C 停止');
  console.log('');
  if (OPEN_BROWSER) openBrowser(`http://${HOST}:${PORT}`);
});
