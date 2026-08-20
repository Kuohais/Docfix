/**
 * 环境自检：新人装完先跑这个。
 *
 *   node tools/docfix/docfix.mjs doctor
 *
 * 检查的都是实际踩过的坑：Node 版本、工具是否放在仓库根的 tools/ 下、
 * blogs.json 在不在、config 是否齐全。任何一项不过就直接给出修复命令。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { TOOL_ROOT, REPO, INDEX, CONFIG, loadJson } from './shared.mjs';

const MIN_NODE = 18;

export const VERSION = readVersion();

function readVersion() {
  try {
    return fs.readFileSync(path.join(TOOL_ROOT, 'VERSION'), 'utf8').trim();
  } catch {
    return '0.0.0-dev';
  }
}

function checkNode() {
  const major = Number(process.versions.node.split('.')[0]);
  return major >= MIN_NODE
    ? { ok: true, detail: `v${process.versions.node}` }
    : {
        ok: false,
        detail: `v${process.versions.node}，需要 ${MIN_NODE} 以上`,
        fix: '从 https://nodejs.org 安装 LTS 版本后重开终端',
      };
}

function checkLayout() {
  // REPO 是从 tools/docfix 往上两级推出来的，放错位置这里就会指向奇怪的地方
  const expected = path.join(REPO, 'tools', 'docfix');
  if (path.resolve(expected) === path.resolve(TOOL_ROOT)) {
    return { ok: true, detail: REPO };
  }
  return {
    ok: false,
    detail: `工具在 ${TOOL_ROOT}`,
    fix: '工具必须位于「仓库根/tools/docfix」，请把整个 tools 目录移到文章仓库根目录下',
  };
}

function checkIndex() {
  if (!fs.existsSync(INDEX)) {
    return {
      ok: false,
      detail: `缺少 ${INDEX}`,
      fix: '请在文章仓库根目录运行；blogs.json 是文章索引，由文章仓库提供',
    };
  }
  try {
    const raw = loadJson(INDEX);
    if (!Array.isArray(raw)) throw new Error('不是数组');
    return { ok: true, detail: `${raw.length} 篇` };
  } catch (err) {
    return { ok: false, detail: `解析失败：${err.message}`, fix: '检查 blogs.json 是否为合法 JSON 数组' };
  }
}

function checkConfig() {
  const required = ['assets.json', 'rules.json', 'format.json', 'category-fields.json', 'field-labels.json'];
  const missing = required.filter((f) => !fs.existsSync(path.join(CONFIG, f)));
  return missing.length === 0
    ? { ok: true, detail: `${required.length} 个配置就位` }
    : { ok: false, detail: `缺少 ${missing.join('、')}`, fix: '重新拉取工具仓库：git -C tools pull' };
}

const CHECKS = [
  ['Node 版本', checkNode],
  ['目录结构', checkLayout],
  ['文章索引 blogs.json', checkIndex],
  ['配置文件', checkConfig],
];

export function runDoctor() {
  console.log(`docfix ${VERSION}\n`);

  let failed = 0;
  for (const [name, fn] of CHECKS) {
    const r = fn();
    if (!r.ok) failed++;
    console.log(`${r.ok ? '✓' : '✗'} ${name.padEnd(20)} ${r.detail}`);
    if (!r.ok && r.fix) console.log(`  → ${r.fix}`);
  }

  if (failed) {
    console.log(`\n${failed} 项未通过，请按上面的提示处理。`);
    process.exitCode = 1;
    return;
  }

  console.log(`
一切正常。常用命令：

  node tools/docfix-ui/server.mjs          启动可视化工作台（推荐）
  node tools/docfix/docfix.mjs fix --file=xxx.md      干跑单篇，不写盘
  node tools/docfix/docfix.mjs fix --file=xxx.md --write   写回磁盘
  node tools/docfix/docfix.mjs scan-corpus            全库体检，按问题类聚合
`);
}
