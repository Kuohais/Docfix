import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, TOOL_ROOT, loadJson, renderTemplate } from './shared.mjs';
import {
  loadTemplate,
  validateStepOrder,
  validateParams,
  describeTemplateParams,
  buildGenerationContext,
  matchesWhen,
  pickVariant,
} from './context.mjs';
import { processFileContent } from './fix.mjs';
import { applyRulesToContent } from './rules.mjs';

export function parseGenerateArgs(argv) {
  const opt = {
    template: null,
    params: null,
    out: null,
    assets: path.join(CONFIG, 'assets.json'),
    rules: path.join(CONFIG, 'rules.json'),
    copyright: path.join(CONFIG, 'copyright.json'),
    emitPreview: true,
    postFix: true,
    postRules: true,
    dryRun: false,
    initParams: false,
  };
  for (const a of argv) {
    if (a === '--dry-run') opt.dryRun = true;
    else if (a === '--init-params') opt.initParams = true;
    else if (a === '--no-post-fix') opt.postFix = false;
    else if (a === '--no-post-rules') opt.postRules = false;
    else if (a.startsWith('--template=')) opt.template = a.slice(11);
    else if (a.startsWith('--params=')) opt.params = a.slice(9);
    else if (a.startsWith('--out=')) opt.out = a.slice(6);
    else if (a.startsWith('--assets=')) opt.assets = a.slice(9);
    else if (a.startsWith('--rules=')) opt.rules = a.slice(8);
    else if (a.startsWith('--copyright=')) opt.copyright = a.slice(12);
    else throw new Error(`未知参数: ${a}`);
  }
  if (!opt.template) throw new Error('必须指定 --template=<模板名或路径>');
  if (!opt.params && !opt.initParams) throw new Error('必须指定 --params=<参数 JSON 路径>，或加 --init-params 生成模板');
  return opt;
}

function renderBlock(block, ctx) {
  const missing = [];
  const text = renderTemplate(block, ctx, missing);
  return { text, missing };
}

function renderProse(blocks, ctx) {
  const lines = [];
  const missing = [];
  for (const block of blocks || []) {
    const { text, missing: m } = renderBlock(block, ctx);
    missing.push(...m);
    for (const line of text.split('\n')) lines.push(line);
  }
  return { lines, missing };
}

function renderCommands(commands, lang, ctx) {
  const missing = [];
  const rendered = renderTemplate(commands, ctx, missing).trim();
  if (!rendered) return { lines: [], missing };
  return {
    lines: ['```' + (lang || 'bash'), ...rendered.split('\n'), '```'],
    missing,
  };
}

function resolveBlockContent(block, ctx) {
  const variant = pickVariant(block, ctx);
  return {
    prose: variant?.prose ?? block.prose,
    commands: variant?.commands ?? block.commands,
    note: variant?.note ?? block.note,
    lang: variant?.lang ?? block.lang,
  };
}

function valuePresent(ctx, key) {
  const val = ctx[key];
  return val !== undefined && val !== null && val !== '';
}

function shouldSkipBlock(block, ctx, parentOptional = false) {
  if (!matchesWhen(block.when, ctx)) return true;
  if (!block.optional && !parentOptional) return false;
  const reqs = [
    ...(block.requires || []),
    ...(pickVariant(block, ctx)?.requires || []),
  ];
  if (!reqs.length) return false;
  return !reqs.every((k) => valuePresent(ctx, k));
}

function renderSection(section, ctx) {
  const lines = [];
  const missing = [];

  const headingLevel = section.level || 1;
  const hashes = '#'.repeat(headingLevel);
  lines.push(`${hashes} ${renderTemplate(section.title, ctx, missing)}`, '');

  const sectionBody = resolveBlockContent(section, ctx);
  if (sectionBody.prose) {
    const p = renderProse(sectionBody.prose, ctx);
    lines.push(...p.lines, '');
    missing.push(...p.missing);
  }
  if (sectionBody.commands) {
    const c = renderCommands(sectionBody.commands, sectionBody.lang, ctx);
    lines.push(...c.lines, '');
    missing.push(...c.missing);
  }

  let subIndex = 1;
  for (const sub of section.subsections || []) {
    if (shouldSkipBlock(sub, ctx, section.optional)) continue;

    const subTitle = sub.title || `${subIndex}、${sub.id}`;
    const subHashes = '#'.repeat((section.level || 1) + 1);
    lines.push(`${subHashes} ${renderTemplate(subTitle, ctx, missing)}`, '');

    const content = resolveBlockContent(sub, ctx);
    if (content.note) {
      const n = renderProse([content.note], ctx);
      lines.push(...n.lines, '');
      missing.push(...n.missing);
    }
    if (content.prose) {
      const p = renderProse(content.prose, ctx);
      lines.push(...p.lines, '');
      missing.push(...p.missing);
    }
    if (content.commands) {
      const c = renderCommands(content.commands, content.lang || sub.lang, ctx);
      lines.push(...c.lines, '');
      missing.push(...c.missing);
    }
    subIndex++;
  }

  return { lines, missing };
}

function appendCopyright(body, copyrightDoc, params) {
  if (!copyrightDoc?.enabled) return body;
  const lines = [copyrightDoc.separator || '---', '', copyrightDoc.heading || '## 声明', ''];
  for (const line of copyrightDoc.intro || []) lines.push(line, '');

  const models = params.models || (params.model_display_name ? [params.model_display_name] : []);
  for (const model of models) {
    const note = copyrightDoc.model_notes?.[model] || copyrightDoc.model_note_default;
    if (note) lines.push(`- **${model}** — ${note}`);
  }
  for (const ds of params.datasets || []) {
    const note = copyrightDoc.dataset_notes?.[ds] || copyrightDoc.dataset_note_default;
    if (note) lines.push(`- **${ds}** — ${note}`);
  }
  for (const line of copyrightDoc.footer || []) lines.push(line);
  return `${body.replace(/\s+$/, '')}\n\n${lines.join('\n').trim()}\n`;
}

function writeInitParams(opt, template, assetsDoc) {
  const desc = describeTemplateParams(template, assetsDoc);
  const scaffold = {
    _comment: '灵活字段：每篇文档按需填写。固定地址见 config/assets.json 的 fixed 段，一般不用改。',
    weight_source: 'modelscope',
  };

  for (const k of desc.flexibleNeeded) {
    if (k === 'weight_source') continue;
    scaffold[k] = '';
  }

  if (template.id?.includes('bench') || template.id?.includes('dataset')) {
    scaffold.datasets = ['数据集名称'];
  } else {
    scaffold.models = ['模型显示名'];
  }

  const outPath = opt.params
    ? path.resolve(opt.params)
    : path.join(TOOL_ROOT, 'examples', `${template.id}-params.json`);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(scaffold, null, 2) + '\n', 'utf8');
  console.log(`已生成参数模板: ${outPath}`);
  console.log('请填写灵活资源字段后执行 generate。');
  return outPath;
}

export { validateStepOrder } from './context.mjs';

export function generateArticle(opt) {
  const template = loadTemplate(opt.template);
  const assetsDoc = loadJson(opt.assets);
  const copyrightDoc = fs.existsSync(opt.copyright) ? loadJson(opt.copyright) : null;
  const rulesDoc = fs.existsSync(opt.rules) ? loadJson(opt.rules) : null;

  if (opt.initParams) {
    writeInitParams(opt, template, assetsDoc);
    return { initOnly: true };
  }

  const userParams = loadJson(path.resolve(opt.params));

  const orderCheck = validateStepOrder(template);
  if (!orderCheck.ok) {
    throw new Error(`模板步骤顺序校验失败:\n  - ${orderCheck.errors.join('\n  - ')}`);
  }

  const paramCheck = validateParams(template, assetsDoc, userParams);
  if (!paramCheck.ok) {
    throw new Error(`缺少必填参数:\n  - ${paramCheck.missing.join('\n  - ')}`);
  }

  const ctx = paramCheck.ctx;
  const lines = [];
  const missing = [];

  const title = renderTemplate(template.title, ctx, missing);
  lines.push(`# ${title}`, '');

  if (template.intro) {
    const intro = renderProse(template.intro, ctx);
    lines.push(...intro.lines, '');
    missing.push(...intro.missing);
  }

  for (const section of template.sections || []) {
    if (shouldSkipBlock(section, ctx)) continue;
    const rendered = renderSection(section, ctx);
    lines.push(...rendered.lines);
    missing.push(...rendered.missing);
  }

  let body = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  body = appendCopyright(body, copyrightDoc, userParams);

  if (opt.postRules && rulesDoc) {
    const ruled = applyRulesToContent(body, { rulesDoc, assetsDoc, includeLow: false });
    body = ruled.text;
  }

  if (opt.postFix) {
    body = processFileContent(body, { only: null, preserveHardBreaks: true }).text;
  }

  const uniqMissing = [...new Set(missing)];
  if (uniqMissing.length) {
    console.warn(`警告: 文中仍有未替换占位符: ${uniqMissing.join(', ')}`);
  }

  const outPath = opt.out
    ? path.resolve(opt.out)
    : path.join(TOOL_ROOT, 'generated', `${template.id || 'article'}.md`);

  if (!opt.dryRun) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, body, 'utf8');
  }

  return { body, outPath, template: template.id, missing: uniqMissing, steps: orderCheck.steps };
}

export function runGenerate(opt) {
  console.log(`generate  模板=${opt.template}  参数=${opt.params || '(init-params)'}`);
  const result = generateArticle(opt);
  if (result.initOnly) return;

  console.log('');
  console.log(`模板 ID : ${result.template}`);
  console.log(`输出路径: ${opt.dryRun ? '（干跑，未写入）' : result.outPath}`);
  console.log(`步骤数  : ${result.steps.length}`);
  if (result.missing.length) {
    console.log(`未替换占位符: ${result.missing.join(', ')}`);
  } else {
    console.log('占位符    : 全部已替换');
  }
  if (opt.dryRun) {
    console.log('');
    console.log('--- 预览（前 100 行）---');
    console.log(result.body.split('\n').slice(0, 100).join('\n'));
  }
}
