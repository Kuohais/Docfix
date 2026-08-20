#!/usr/bin/env node
/**
 * docfix —— 开发者文档本地工具链
 *
 * 子命令：
 *   fix          结构整理（图片链接、围栏、转义等）
 *   apply-rules  屏蔽词 / 表述替换（仅正文，跳过代码块）
 *   scan-corpus  语料批量干跑，按问题类聚合 residual / 改动
 *   review-local 可选：本地 Ollama 等审查 medium/low（默认不写回）
 *   generate         按模板生成部署文档
 *   validate-params  校验模板步骤顺序与 params 完整性
 *
 * 默认转换路径零依赖、不访问网络、不调用模型。
 * review-local 仅在显式调用时请求本机 OpenAI 兼容口。
 */

import process from 'node:process';
import { loadIndex, selectFiles, TOOL_ROOT } from './lib/shared.mjs';
import { parseFixArgs, runFix } from './lib/fix.mjs';
import { parseRulesArgs, runApplyRules } from './lib/rules.mjs';
import { parseGenerateArgs, runGenerate } from './lib/generate.mjs';
import { parseValidateArgs, runValidate } from './lib/validate.mjs';
import { parseCorpusScanArgs, runCorpusScanCli } from './lib/corpus-scan.mjs';
import { parseReviewLocalArgs, runReviewLocalCli } from './lib/review-local.mjs';
import { runDoctor, VERSION } from './lib/doctor.mjs';

const LEGACY_FLAGS = new Set([
  '--write',
  '--emit-preview',
  '--no-preserve-hard-breaks',
]);
const LEGACY_PREFIX = ['--scope=', '--only=', '--file=', '--report='];

function isLegacyInvocation(argv) {
  const args = argv.slice(2);
  if (args.length === 0) return true;
  const first = args[0];
  if (first.startsWith('-')) {
    if (LEGACY_FLAGS.has(first)) return true;
    if (LEGACY_PREFIX.some((p) => first.startsWith(p))) return true;
  }
  return false;
}

function usage() {
  console.log(`docfix ${VERSION}

用法:
  node tools/docfix/docfix.mjs doctor                  # 环境自检，装完先跑这个
  node tools/docfix/docfix.mjs [fix 选项]              # 默认子命令，兼容旧用法
  node tools/docfix/docfix.mjs fix [选项]
  node tools/docfix/docfix.mjs apply-rules [选项]
  node tools/docfix/docfix.mjs scan-corpus [--scope=all] [--report=...]
  node tools/docfix/docfix.mjs review-local --file=xxx.md [--base-url=...] [--model=...]
  node tools/docfix/docfix.mjs generate --template=... --params=...
  node tools/docfix/docfix.mjs validate-params --template=... [--params=...]

子命令说明见 tools/docfix/README.md`);
}

async function main() {
  const argv = process.argv;
  let sub = 'fix';
  let rest = argv.slice(2);

  if (!isLegacyInvocation(argv) && rest[0] && !rest[0].startsWith('-')) {
    sub = rest[0];
    rest = rest.slice(1);
  }

  try {
    if (sub === 'fix') {
      const opt = parseFixArgs(rest);
      const index = loadIndex();
      const files = selectFiles(opt, index);
      runFix(opt, { index, files, toolRoot: TOOL_ROOT, reportPath: opt.report });
      return;
    }

    if (sub === 'apply-rules') {
      const opt = parseRulesArgs(rest);
      const index = loadIndex();
      const files = selectFiles(opt, index);
      runApplyRules(opt, { index, files });
      return;
    }

    if (sub === 'generate') {
      const opt = parseGenerateArgs(rest);
      runGenerate(opt);
      return;
    }

    if (sub === 'validate-params' || sub === 'validate') {
      const opt = parseValidateArgs(rest);
      runValidate(opt);
      return;
    }

    if (sub === 'scan-corpus' || sub === 'corpus-scan') {
      const opt = parseCorpusScanArgs(rest);
      runCorpusScanCli(opt);
      return;
    }

    if (sub === 'review-local') {
      const opt = parseReviewLocalArgs(rest);
      await runReviewLocalCli(opt);
      return;
    }

    if (sub === 'doctor') {
      runDoctor();
      return;
    }

    if (sub === 'version' || sub === '--version' || sub === '-v') {
      console.log(VERSION);
      return;
    }

    if (sub === 'help' || sub === '-h' || sub === '--help') {
      usage();
      return;
    }

    console.error(`未知子命令: ${sub}`);
    usage();
    process.exit(2);
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

main();
