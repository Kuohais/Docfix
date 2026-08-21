/**
 * Golden regression：fixtures 各用例 input.md → processFileContent → 须等于 expected.md
 *
 *   node --test tools/docfix/tests/golden.test.mjs
 *
 * 更新基线（改完规则后）：
 *   node tools/docfix/tests/generate-goldens.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { processFileContent } from '../lib/fix.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(ROOT, 'fixtures');

function listFixtures() {
  return fs
    .readdirSync(FIXTURES, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

function normalize(text) {
  return String(text).replace(/\r\n/g, '\n');
}

function firstDiff(actual, expected) {
  const a = actual.split('\n');
  const b = expected.split('\n');
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) {
      return {
        line: i + 1,
        actual: a[i] ?? '<missing>',
        expected: b[i] ?? '<missing>',
      };
    }
  }
  return null;
}

function assertHeadings(text, predicates) {
  const FENCE = /^\s*```/;
  const H = /^\s{0,3}(#{1,6})\s+(.*)$/;
  let inFence = false;
  const headings = [];
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(H);
    if (m) headings.push({ level: m[1].length, title: m[2] });
  }
  for (const pred of predicates) pred(headings);
}

function assertFencesBalanced(text) {
  const count = text.split('\n').filter((l) => /^\s*```/.test(l)).length;
  assert.equal(count % 2, 0, `围栏标记数为奇数: ${count}`);
}

function assertNoNumberedHeading(text) {
  const FENCE = /^\s*```/;
  const BAD = /^\s{0,3}#{1,6}\s+(?:[一二三四五六七八九十]+[、.]|\d+\\?[、.）)])/;
  let inFence = false;
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    assert.equal(BAD.test(line), false, `标题仍含序号: ${JSON.stringify(line)}`);
  }
}

describe('docfix golden fixtures', () => {
  const fixtures = listFixtures();
  assert.ok(fixtures.length > 0, 'fixtures/ 下应至少有一个用例');

  for (const name of fixtures) {
    describe(name, () => {
      const dir = path.join(FIXTURES, name);
      const input = fs.readFileSync(path.join(dir, 'input.md'), 'utf8');
      const expectedPath = path.join(dir, 'expected.md');

      it('matches expected.md', () => {
        assert.ok(fs.existsSync(expectedPath), `${name}: 缺少 expected.md，请先跑 generate-goldens.mjs`);
        const expected = normalize(fs.readFileSync(expectedPath, 'utf8'));
        const { text } = processFileContent(input, { preserveHardBreaks: true });
        const actual = normalize(text);
        if (actual !== expected) {
          const d = firstDiff(actual, expected);
          assert.fail(
            `${name} 与 golden 不一致 @ L${d.line}\n` +
              `  actual  : ${JSON.stringify(d.actual)}\n` +
              `  expected: ${JSON.stringify(d.expected)}\n` +
              `若改动是有意的，运行: node tools/docfix/tests/generate-goldens.mjs --only=${name}`
          );
        }
      });

      it('is idempotent (跑两遍结果不变)', () => {
        const once = processFileContent(input, { preserveHardBreaks: true }).text;
        const twice = processFileContent(once, { preserveHardBreaks: true }).text;
        assert.equal(normalize(twice), normalize(once), `${name}: 非幂等`);
      });

      it('keeps fences balanced', () => {
        const { text } = processFileContent(input, { preserveHardBreaks: true });
        assertFencesBalanced(text);
      });
    });
  }

  describe('structural invariants on key fixtures', () => {
    it('heading-escape-relevel: 主题=H1、章节=H2、子步骤=H3，无序号与零宽字符', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'heading-escape-relevel', 'input.md'), 'utf8');
      const { text } = processFileContent(input, { preserveHardBreaks: true });
      assertNoNumberedHeading(text);
      assert.equal(/[\u200B\u200C\u200D\uFEFF]/.test(text), false, '仍含零宽字符');
      assertHeadings(text, [
        (hs) => {
          assert.equal(hs[0]?.level, 1);
          assert.match(hs[0]?.title || '', /llamacpp/);
          assert.ok(hs.some((h) => h.level === 2 && h.title === '测试环境'));
          assert.ok(hs.some((h) => h.level === 2 && h.title === '创建容器'));
          assert.ok(hs.some((h) => h.level === 3 && h.title === '下载权重'));
          assert.ok(hs.some((h) => h.level === 3 && h.title === '获取镜像'));
        },
      ]);
    });

    it('fence-json-mid-close: JSON 请求体整段落在同一 bash 围栏内', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-json-mid-close', 'input.md'), 'utf8');
      const { text } = processFileContent(input, { preserveHardBreaks: true });
      const block = text.match(/```bash\n[\s\S]*?```/);
      assert.ok(block, '应有 bash 围栏');
      assert.match(block[0], /DeepSeek-OCR/);
      assert.match(block[0], /max_tokens/);
      assert.match(block[0], /temperature/);
      // 收口后不应再残留裸露的 JSON 行
      const after = text.slice(text.indexOf(block[0]) + block[0].length);
      assert.equal(/\\"model\\"/.test(after), false, '围栏外仍有 JSON 片段');
    });

    it('fence-prompt-continuation: 提示符命令进框且续行完整，输出表并入围栏', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-prompt-continuation', 'input.md'), 'utf8');
      const { text } = processFileContent(input, { preserveHardBreaks: true });
      assert.match(text, /```bash\n[\s\S]*apt-get install -y glib2\.0 \\[\s\S]*bison\n```/);
      assert.match(text, /```bash\ndocker ps\nCONTAINER ID[\s\S]*core4\.8-ixstream\n```/);
      const fences = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
      for (const body of fences) {
        assert.equal(/进入容器后/.test(body), false);
      }
    });

    it('fence-unclosed-repair: 漏写收口后整篇围栏恢复成对', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-unclosed-repair', 'input.md'), 'utf8');
      const before = input.split('\n').filter((l) => /^\s*```/.test(l)).length;
      assert.equal(before % 2, 1, 'fixture 本身应是奇数围栏（漏收口）');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assertFencesBalanced(text);
      assert.ok((stat.changes['fence-repair'] || 0) >= 1, '应触发 fence-repair');
      assert.match(text, /```bash\n# 下载安装包\n[\s\S]*?daemon\.json \/home\n```/);
    });

    it('env-prefix-and-path-exec: 环境变量前缀与 ./configure 进框', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'env-prefix-and-path-exec', 'input.md'), 'utf8');
      const { text } = processFileContent(input, { preserveHardBreaks: true });
      assert.match(text, /```bash\nVLLM_ENFORCE_CUDA_GRAPH=1 VLLM_USE_V1=0 vllm serve/);
      assert.match(text, /```bash\n[\s\S]*\.\/configure --enable-shared/);
      assert.match(text, /sed -i/);
      const fences = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
      assert.ok(fences.some((b) => /sed -i/.test(b)), 'sed 应落在某个 bash 围栏内');
    });

    it('no-wrap-prose-and-output: 中文说明与裸路径不进框；docker ps 回显并入框', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'no-wrap-prose-and-output', 'input.md'), 'utf8');
      const { text } = processFileContent(input, { preserveHardBreaks: true });
      assert.match(text, /```bash\ndocker ps\nCONTAINER ID[\s\S]*```/);
      const fences = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
      for (const body of fences) {
        assert.equal(/解压文件/.test(body), false);
        assert.equal(/进入容器后/.test(body), false);
        assert.equal(body.trim() === '/data/models', false);
      }
      assert.match(text, /^## 进入容器进行配置$/m);
      assert.match(text, /^## 测试环境$/m);
    });

    it('fence-cmd-output-table: #bash 含中文注释进框；docker ps 表完整；标题去「3 」序号', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-cmd-output-table', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.equal(/^#{1,6}\s+bash /m.test(text), false, '#bash 行不应被当成标题');
      assert.match(text, /```bash\nbash corex-docker-installer[\s\S]*选择install\n```/);
      assert.match(text, /```bash\ndocker run -dit[\s\S]*\/bin\/bash\n```/);
      assert.match(text, /```bash\ndocker ps\nCONTAINER ID[\s\S]*core4\.8-ixstream\n```/);
      assert.match(text, /^## 启动容器$/m);
      assert.ok((stat.changes['fence-output'] || 0) >= 1);
    });

    it('heading-empty-drop: 删除无文字的空标题行', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'heading-empty-drop', 'input.md'), 'utf8');
      assert.match(input, /^\s*#{1,6}\s*$/m, 'fixture 应含空标题');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.equal(/^\s*#{1,6}\s*$/m.test(text), false, '转换后仍有空标题');
      assert.ok((stat.changes['heading-empty-drop'] || 0) >= 1);
      assert.match(text, /## 准备镜像/);
      assert.match(text, /## 离线拉取镜像|### 离线拉取镜像/);
      assert.equal(/准备镜像\n+#+\n+离线拉取/.test(text), false);
    });

    it('heading-plain-digit-cjk: 「N 中文」序号剥离', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'heading-plain-digit-cjk', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assertNoNumberedHeading(text);
      assert.ok((stat.changes['heading-numbering'] || 0) >= 1);
      assert.match(text, /^## 环境准备$/m);
      assert.match(text, /^## 启动容器$/m);
    });

    it('fence-cmd-output-kubectl: kubectl 表并入围栏', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-cmd-output-kubectl', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.match(text, /```bash\nkubectl get pods\nNAME[\s\S]*Running[\s\S]*```/);
      assert.ok((stat.changes['fence-output'] || 0) >= 1);
      const fences = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
      for (const body of fences) {
        assert.equal(/查看详情后进入下一步/.test(body), false);
      }
    });

    it('fence-prompt-dollar: $ 提示符剥离并包框', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-prompt-dollar', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.ok((stat.changes['prompt-strip'] || 0) >= 1);
      assert.match(text, /```bash\nsudo apt-get install -y curl \\[\s\S]*git\n/);
      assert.match(text, /```bash\n[\s\S]*docker ps\nCONTAINER ID[\s\S]*```/);
      assert.equal(/^\$\s/m.test(text), false, '不应残留 $ 提示符行');
    });

    it('fence-json-single-quote-mid: 单引号 JSON 中途收口延伸', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-json-single-quote-mid', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      // 丢弃多余收口或把后续行并入围栏，两条路径都能得到正确产物
      const merged = (stat.changes['fence-extend'] || 0) + (stat.changes['fence-stray-drop'] || 0);
      assert.ok(merged >= 1);
      const block = text.match(/```bash\n[\s\S]*?```/);
      assert.ok(block);
      assert.match(block[0], /max_tokens/);
      assert.match(block[0], /\/data\/models\/demo/);
    });

    it('fence-unclosed-mid-section: 文中漏收口可修复', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-unclosed-mid-section', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assertFencesBalanced(text);
      assert.ok((stat.changes['fence-repair'] || 0) >= 1);
    });

    it('fence-unclosed-stray-close: 漏收口撞上多余收口，标题不被吞', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-unclosed-stray-close', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assertFencesBalanced(text);
      assert.ok((stat.changes['fence-stray-drop'] || 0) >= 1);
      for (const h of ['## 解压安装包', '## 发起请求', '## 查看状态']) {
        assert.match(text, new RegExp(`^${h}$`, 'm'), `${h} 应保持为标题`);
      }
      // curl 与它的 JSON 尾巴必须在同一个围栏里
      assert.match(text, /```bash\ncurl[\s\S]*max_tokens[\s\S]*?```/);
    });

    it('fence-markdown-sample: markdown 示例块内的多级标题不被切开', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'fence-markdown-sample', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assertFencesBalanced(text);
      assert.equal(stat.changes['fence-repair'] || 0, 0, 'markdown 示例块不应触发漏收口修复');
      assert.match(text, /```markdown\n[\s\S]*### 三级标题\n```/);
    });

    it('heading-arabic-sibling: 与章节同级的阿拉伯序号不降为子步骤', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'heading-arabic-sibling', 'input.md'), 'utf8');
      const { text } = processFileContent(input, { preserveHardBreaks: true });
      for (const h of ['## 环境准备', '## 安装依赖', '## 启动服务', '## 验证']) {
        assert.match(text, new RegExp(`^${h}$`, 'm'), `${h} 应与其它章节同级`);
      }
      assert.equal(/^### 启动服务$/m.test(text), false, '并列章节不应被降级');
    });

    it('emphasis-boxed-hash: **#** **标题** 还原，正文加粗不动', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'emphasis-boxed-hash', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.ok((stat.changes['emphasis-heading-repair'] || 0) >= 3);
      assert.match(text, /^## 空格形态的撕碎标题$/m);
      assert.match(text, /\*\*# 带空格的加粗井号\*\*/, '正文里的加粗井号必须保留');
      assert.match(text, /^\*\*这是一整行加粗正文，不该变成标题。\*\*$/m, '整行加粗不应升级为标题');
      assert.equal(/\*\*\*\*/.test(text), false, '不应残留 **** 撕碎片段');
    });

    it('heading-bold-sequence: 连续序号的加粗行还原为标题', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'heading-bold-sequence', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.equal(stat.changes['bold-heading-promote'] || 0, 3);
      for (const h of ['### 准备目录', '### 下载权重', '### 解压']) {
        assert.match(text, new RegExp(`^${h}$`, 'm'));
      }
      assert.match(text, /^\*\*这一行是加粗正文，没有序号，不该变成标题。\*\*$/m, '无序号的加粗正文不应提升');
    });

    it('heading-bold-sequence-negative: 孤例、断号、纯强调一律不动', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'heading-bold-sequence-negative', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.equal(stat.changes['bold-heading-promote'] || 0, 0, '证据不足时不应提升');
      assert.match(text, /^\*\*2）\*\*\*\*执行\*\*$/m, '孤例保持原样');
      assert.match(text, /^\*\*1）第一步\*\*$/m, '序号不连续保持原样');
      assert.match(text, /^\*\*5）第五步\*\*$/m);
      assert.match(text, /^\*\*注意：这行是强调，不是标题。\*\*$/m);
    });

    it('echo-block-standalone: 前面没有命令的整段回显也补围栏', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'echo-block-standalone', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.equal(stat.changes['fence-echo-block'] || 0, 8);
      for (const sample of [
        '(APIServer pid=12345) INFO:     Started server process [12345]',
        'drwxr-xr-x 2 root root 4096 Jan  1 00:00 models',
        'INFO:     Uvicorn running on http://0.0.0.0:8000',
      ]) {
        const idx = text.split('\n').indexOf(sample);
        assert.ok(idx > 0, `未找到 ${sample}`);
        assert.ok(
          text.split('\n').slice(0, idx).filter((l) => /^```/.test(l)).length % 2 === 1,
          `${sample} 应位于围栏内`
        );
      }
      assert.equal((text.match(/^```text$/gm) || []).length, 3, '三段回显各自成块，不应粘连');
    });

    it('echo-block-negative: 证据不足时不补围栏', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'echo-block-negative', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.equal(stat.changes['fence-echo-block'] || 0, 0);
      assert.match(text, /^total 12$/m, '孤立单行保持原样');
      assert.match(text, /^total 48$/m, '只有 total 没有权限行不动手');
      assert.match(text, /^INFO:     这一行带中文说明，不当作纯回显$/m);
      assert.equal((text.match(/^```/gm) || []).length, 2, '不应新增围栏');
    });

    it('escaped-heading: 还原 \\# 标题，但不碰代码框与行内写法', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'escaped-heading', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });

      assert.equal(stat.changes['escaped-heading'], 3, '三个转义标题都应还原');
      assert.match(text, /^# docker 启动命令报 OCI runtime create failed$/m, '首行标题还原为 H1');
      assert.match(text, /^## 解决方法$/m, '# 后多个空格也应还原');

      assert.equal(/^\\#/m.test(text.split('```')[0]), false, '正文里不应残留行首 \\#');
      assert.match(text, /echo "\\# 这不是标题"/, '代码框内原样保留');
      assert.match(text, /sed -i 's\/\\#foo\/bar\/'/, '代码框内原样保留');
      assert.match(text, /行内的 \\#tag/, '行内写法不是标题，不能动');
      assert.match(text, /^\\#紧贴文字/m, '# 后无空白不算标题');
    });

    it('env-section-safe: 抽不干净的行整行保留，缺失字段不写占位符', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'env-section-safe', 'input.md'), 'utf8');
      const { text, findings } = processFileContent(input, { preserveHardBreaks: true });
      assert.match(text, /^● SDK 版本：4\.2$/m);
      assert.match(text, /^● GPU 型号：BI-V150$/m);
      assert.match(text, /arm 环境/, '未建模的信息不得丢失');
      assert.match(text, /驱动与 SDK 安装说明见随包文档/);
      assert.equal(/（待补充）/.test(text), false, '缺失字段不应写进正文');
      assert.ok(
        (findings['env-section-missing'] || []).some((f) => f.field === 'CPU 架构'),
        '缺失字段应进报告'
      );
    });

    it('env-section-full: 字段齐全时归一别名并排序', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'env-section-full', 'input.md'), 'utf8');
      const { text, findings } = processFileContent(input, { preserveHardBreaks: true });
      const want = ['● SDK 版本：4.2', '● GPU 型号：BI-V150', '● CPU 架构：x86_64', '● 模型所需最低 GPU 数量：8'];
      const got = text.split('\n').filter((l) => l.startsWith('● '));
      assert.deepEqual(got, want, '字段顺序应固定');
      assert.equal(findings['env-section-missing'], undefined);
    });

    it('heading-empty-variants: 多种空标题均删除', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'heading-empty-variants', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.equal(/^\s*#{1,6}\s*$/m.test(text), false);
      assert.ok((stat.changes['heading-empty-drop'] || 0) >= 3);
      assert.match(text, /内容甲/);
      assert.match(text, /内容丙/);
    });

    it('emphasis-hash-wrap: **#****Qwen** 还原为标题，空 ** 删除，正文加粗保留', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'emphasis-hash-wrap', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.ok((stat.changes['emphasis-heading-repair'] || 0) >= 1);
      assert.ok((stat.changes['emphasis-junk-drop'] || 0) >= 1);
      assert.match(text, /^## Qwen3\.6-35B-A3B$/m);
      assert.match(text, /^## Qwen3\.6-35B-A3B-W4A8$/m);
      assert.match(text, /\*\*加粗文字\*\*/);
      assert.match(text, /\*\*# 带空格的加粗井号\*\*/);
      assert.equal(/\*\*#\*\*\*\*/.test(text), false);
      assert.equal(/^\s*\*+\s*$/m.test(text), false);
    });

    it('emphasis-in-heading: 标题内 **** 撕碎清除', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'emphasis-in-heading', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.ok((stat.changes['emphasis-heading-repair'] || 0) >= 1);
      assert.match(text, /^### Qwen3\.6-35B-A3B$/m);
      assert.match(text, /^### Qwen3\.6-35B-A3B-W4A8$/m);
      assert.match(text, /^#### 子步骤标题$/m);
      assert.equal(/\*/.test(text), false);
    });

    it('emphasis-hash-inline: 粘连 #使用… 与 ******# 还原', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'emphasis-hash-inline', 'input.md'), 'utf8');
      const { text } = processFileContent(input, { preserveHardBreaks: true });
      assert.match(text, /^## 使用v1 chat接口$/m);
      assert.match(text, /^## 使用v1 completions接口$/m);
      assert.match(text, /^## 使用v1 embeddings接口$/m);
      assert.equal(/\*#|#\*/.test(text), false);
      assert.equal(/^#使用/m.test(text), false);
    });

    it('prompt-host-bracket: [root@host ~]# 剥离并包框，续行完整', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'prompt-host-bracket', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.ok((stat.changes['prompt-strip'] || 0) >= 3);
      assert.match(text, /```bash\ndocker run -d --name demo \\\n[\s\S]*example\/runtime:1\.0\n```/);
      assert.match(text, /```bash\ndocker exec -it demo \/bin\/bash\n```/);
      assert.match(text, /```bash\nexit\n```/);
      // 提示符后跟中文说明的行留在正文，不进围栏
      const fences = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
      for (const body of fences) assert.equal(/先确认挂载/.test(body), false);
      assert.match(text, /^\[root@localhost ~\]# 进入容器后先确认挂载是否正确$/m);
    });

    it('prompt-host-colon: user@host:~$ 剥离，docker ps 回显并入围栏', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'prompt-host-colon', 'input.md'), 'utf8');
      const { text, stat } = processFileContent(input, { preserveHardBreaks: true });
      assert.ok((stat.changes['prompt-strip'] || 0) >= 3);
      assert.match(text, /```bash\ndocker ps\nCONTAINER ID[\s\S]*demo\n```/);
      // ls -l 的目录回显原先裸在正文，现由 fence-echo-block 并入同一个围栏
      assert.match(text, /```bash\nls -l\ntotal 8\ndrwxr-xr-x[^\n]*\n```/);
      assert.equal(/^\s*(?:user|root)@node-01:/m.test(text), false, '不应残留 user@host 提示符');
    });

    it('prompt-host-cjk-prose: 提示符后跟中文说明仍是正文；邮箱不误判', () => {
      const input = fs.readFileSync(path.join(FIXTURES, 'prompt-host-cjk-prose', 'input.md'), 'utf8');
      const { text } = processFileContent(input, { preserveHardBreaks: true });
      assert.match(text, /^\[root@localhost ~\]# 进入容器后执行下面的命令$/m);
      assert.match(text, /^user@node-01:~\$ 该步骤需要管理员权限$/m);
      assert.match(text, /^admin@example\.com 是接收告警的地址$/m);
      assert.match(text, /```bash\ndocker ps -a\n```/);
      const fences = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
      for (const body of fences) {
        assert.equal(/管理员权限|接收告警/.test(body), false);
      }
    });
  });
});
