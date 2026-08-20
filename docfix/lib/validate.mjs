import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { CONFIG, TOOL_ROOT, loadJson } from './shared.mjs';
import {
  loadTemplate,
  validateStepOrder,
  validateParams,
  describeTemplateParams,
  buildGenerationContext,
} from './context.mjs';

export function parseValidateArgs(argv) {
  const opt = {
    template: null,
    params: null,
    assets: path.join(CONFIG, 'assets.json'),
    listTemplates: false,
  };
  for (const a of argv) {
    if (a === '--list-templates') opt.listTemplates = true;
    else if (a.startsWith('--template=')) opt.template = a.slice(11);
    else if (a.startsWith('--params=')) opt.params = a.slice(9);
    else if (a.startsWith('--assets=')) opt.assets = a.slice(9);
    else throw new Error(`未知参数: ${a}`);
  }
  return opt;
}

function listTemplates() {
  const dir = path.join(TOOL_ROOT, 'templates');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  console.log('可用模板:');
  for (const f of files) {
    const t = loadJson(path.join(dir, f));
    console.log(`  ${t.id || f.replace(/\.json$/, '')}  —  ${t.title || '(无标题)'}`);
  }
}

export function runValidate(opt) {
  if (opt.listTemplates) {
    listTemplates();
    return;
  }

  if (!opt.template) throw new Error('必须指定 --template=<模板名>，或 --list-templates');

  const template = loadTemplate(opt.template);
  const assetsDoc = loadJson(opt.assets);
  const order = validateStepOrder(template);
  const desc = describeTemplateParams(template, assetsDoc);

  console.log(`validate  模板=${template.id}`);
  console.log('');
  console.log('== 部署阶段（模板定义的执行顺序） ==');
  if (desc.deployPhases.length) {
    for (const [i, p] of desc.deployPhases.entries()) console.log(`  ${i + 1}. ${p}`);
  } else {
    console.log('  （未声明 deploy_phases，仅校验 after 依赖）');
  }

  console.log('');
  console.log('== 步骤顺序校验 ==');
  if (order.ok) console.log('  通过');
  else {
    for (const e of order.errors) console.log(`  ✗ ${e}`);
    process.exitCode = 1;
  }

  console.log('');
  console.log('== 字段分类 ==');
  console.log(`  固定（assets.fixed，全站统一，一般不用每篇改）: ${desc.fixedBacked.join(', ') || '无'}`);
  console.log(`  默认（assets.defaults，params 可覆盖）       : ${desc.defaultBacked.join(', ') || '无'}`);
  console.log(`  灵活（每篇文章需在 params 提供）           : ${desc.flexibleNeeded.join(', ') || '无'}`);

  if (!opt.params) {
    console.log('');
    console.log('未指定 --params，跳过参数完整性校验。');
    console.log('示例: node tools/docfix/docfix.mjs validate-params --template=model-deploy-vllm --params=my.json');
    return;
  }

  const userParams = loadJson(path.resolve(opt.params));
  const check = validateParams(template, assetsDoc, userParams);
  const ctx = buildGenerationContext(assetsDoc, userParams);

  console.log('');
  console.log('== 参数完整性 ==');
  if (check.ok) console.log('  通过');
  else {
    for (const m of check.missing) console.log(`  ✗ 缺少: ${m}`);
    process.exitCode = 1;
  }

  console.log('');
  console.log('== 将注入的灵活资源（预览） ==');
  const previewKeys = [
    'mirror_installer_url',
    'docker_image_tag',
    'model_path',
    'model_weight_url',
    'modelscope_id',
    'benchmark_tool_url',
    'dataset_hub',
    'dataset_id',
  ];
  let any = false;
  for (const k of previewKeys) {
    if (ctx[k]) {
      any = true;
      console.log(`  ${k}: ${ctx[k]}`);
    }
  }
  if (!any) console.log('  （无）');

  console.log('');
  console.log('== 固定资源（来自 assets.json，生成时自动引用） ==');
  for (const [k, v] of Object.entries(assetsDoc.fixed || {})) {
    console.log(`  assets.${k}: ${v}`);
  }
}
