import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT, loadJson, deepMerge } from './shared.mjs';

/** 合并 assets + 用户 params，并把 defaults 展平到顶层供 {{key}} 使用。 */
export function buildGenerationContext(assetsDoc, userParams = {}) {
  const merged = deepMerge(
    {
      assets: assetsDoc.fixed || {},
      defaults: assetsDoc.defaults || {},
    },
    userParams
  );

  const ctx = { ...merged };
  for (const [k, v] of Object.entries(merged.defaults || {})) {
    if (ctx[k] === undefined) ctx[k] = v;
  }

  if (ctx.model_weight_url && !ctx.model_weight_filename) {
    try {
      const name = new URL(ctx.model_weight_url).pathname.split('/').filter(Boolean).pop();
      if (name) ctx.model_weight_filename = name;
    } catch {
      // 非 URL 时由 params 显式提供文件名
    }
  }

  if (!ctx.weight_source) ctx.weight_source = merged.defaults?.weight_source || 'modelscope';

  return ctx;
}

export function resolveTemplatePath(nameOrPath) {
  if (path.isAbsolute(nameOrPath) || nameOrPath.includes('/') || nameOrPath.includes('\\')) {
    return path.resolve(nameOrPath);
  }
  const p = path.join(TOOL_ROOT, 'templates', `${nameOrPath}.json`);
  if (!fs.existsSync(p)) throw new Error(`找不到模板: ${p}`);
  return p;
}

export function loadTemplate(nameOrPath) {
  return loadJson(resolveTemplatePath(nameOrPath));
}

export function collectSteps(template) {
  const steps = [];
  for (const section of template.sections || []) {
    steps.push({
      id: section.id,
      after: section.after || [],
      title: section.title,
      kind: 'section',
      phase: section.phase,
    });
    for (const sub of section.subsections || []) {
      steps.push({
        id: sub.id,
        after: sub.after || [],
        title: sub.title,
        kind: 'subsection',
        parent: section.id,
        phase: section.phase,
      });
    }
  }
  return steps;
}

/** 校验步骤依赖顺序：后出现的步骤必须声明依赖已出现的步骤。 */
export function validateStepOrder(template) {
  const steps = collectSteps(template);
  const order = [];
  const byId = new Map(steps.map((s) => [s.id, s]));
  const errors = [];

  for (const step of steps) {
    for (const dep of step.after) {
      if (!byId.has(dep)) errors.push(`步骤 ${step.id} 依赖未知步骤: ${dep}`);
      else if (!order.includes(dep)) {
        errors.push(`步骤 ${step.id} 出现在依赖步骤 ${dep} 之前（模板顺序错误）`);
      }
    }
    order.push(step.id);
  }

  const phases = (template.deploy_phases || []).map((p) => p.id);
  if (phases.length) {
    let lastPhaseIdx = -1;
    for (const step of steps) {
      if (!step.phase) continue;
      const idx = phases.indexOf(step.phase);
      if (idx < 0) errors.push(`步骤 ${step.id} 使用了未知阶段: ${step.phase}`);
      else if (idx < lastPhaseIdx) {
        errors.push(`步骤 ${step.id} 所属阶段 ${step.phase} 出现在更早阶段之后（部署逻辑错误）`);
      } else {
        lastPhaseIdx = Math.max(lastPhaseIdx, idx);
      }
    }
  }

  return { ok: errors.length === 0, errors, steps };
}

export function matchesWhen(when, ctx) {
  if (!when || Object.keys(when).length === 0) return true;
  for (const [k, expected] of Object.entries(when)) {
    const actual = ctx[k];
    const allowed = String(expected).split('|').map((s) => s.trim());
    if (!allowed.includes(String(actual))) return false;
  }
  return true;
}

function valuePresent(ctx, key) {
  const val = ctx[key];
  return val !== undefined && val !== null && val !== '';
}

function checkRequires(requires, ctx, flexible, missing) {
  for (const req of requires || []) {
    if (!valuePresent(ctx, req)) {
      if (flexible.has(req)) missing.push(`${req}（灵活资源，请在 params 中提供）`);
      else missing.push(req);
    }
  }
}

export function validateParams(template, assetsDoc, userParams) {
  const ctx = buildGenerationContext(assetsDoc, userParams);
  const missing = [];
  const flexible = new Set(assetsDoc.flexible || []);

  for (const key of template.required || []) {
    if (!valuePresent(ctx, key)) {
      if (flexible.has(key)) missing.push(`${key}（灵活资源，请在 params 中提供）`);
      else missing.push(key);
    }
  }

  for (const section of template.sections || []) {
    if (section.optional) {
      const reqs = [
        ...(section.requires || []),
        ...(section.subsections || []).flatMap((s) => s.requires || []),
      ];
      if (!reqs.every((k) => valuePresent(ctx, k))) continue;
    } else {
      checkRequires(section.requires, ctx, flexible, missing);
    }

    for (const sub of section.subsections || []) {
      if (!matchesWhen(sub.when, ctx)) continue;
      if (sub.optional || section.optional) {
        const reqs = sub.requires || [];
        if (reqs.length && !reqs.every((k) => valuePresent(ctx, k))) continue;
      }
      checkRequires(sub.requires, ctx, flexible, missing);

      const variant = pickVariant(sub, ctx);
      if (variant?.requires) checkRequires(variant.requires, ctx, flexible, missing);
    }
  }

  return { ok: missing.length === 0, missing: [...new Set(missing)], ctx };
}

export function pickVariant(block, ctx) {
  for (const v of block.variants || []) {
    if (matchesWhen(v.when, ctx)) return v;
  }
  return null;
}

/** 列出模板会用到哪些固定/灵活字段，便于写 params JSON。 */
export function describeTemplateParams(template, assetsDoc) {
  const flexible = new Set(assetsDoc.flexible || []);
  const fixed = new Set(Object.keys(assetsDoc.fixed || {}));
  const defaults = new Set(Object.keys(assetsDoc.defaults || {}));
  const required = new Set(template.required || []);
  const used = new Set();

  function collectRequires(requires) {
    for (const k of requires || []) used.add(k);
  }

  function collectBlock(block) {
    collectRequires(block.requires);
    for (const v of block.variants || []) collectRequires(v.requires);
    for (const s of block.subsections || []) {
      collectBlock(s);
    }
  }

  for (const section of template.sections || []) collectBlock(section);

  const flexibleNeeded = [];
  const defaultBacked = [];
  const fixedBacked = [];

  for (const k of used) {
    if (required.has(k) || flexible.has(k)) flexibleNeeded.push(k);
    else if (fixed.has(k) || k.startsWith('assets.')) fixedBacked.push(k);
    else if (defaults.has(k)) defaultBacked.push(k);
    else flexibleNeeded.push(k);
  }

  return {
    templateId: template.id,
    required: [...required],
    flexibleNeeded: [...new Set(flexibleNeeded)].sort(),
    defaultBacked: [...new Set(defaultBacked)].sort(),
    fixedBacked: [...new Set(fixedBacked)].sort(),
    deployPhases: (template.deploy_phases || []).map((p) => p.id),
  };
}
