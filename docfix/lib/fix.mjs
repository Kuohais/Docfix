import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './shared.mjs';
import {
  loadFormatConfig,
  normalizeHeadings,
  promoteNumberedBoldHeadings,
  repairBrokenEmphasis,
  trimFenceEdges,
  collapseBlankLines,
  normalizeEnvSection,
} from './format.mjs';

const IMAGES = path.join(REPO, 'images');

/** 可执行程序白名单：shell 内建、常用工具、以及本仓库文档常见的推理/部署命令。 */
const COMMAND_WORDS = [
  // shell / 包管理
  'bash', 'sh', 'zsh', 'source', 'export', 'unset', 'set', 'env', 'sudo', 'su',
  'apt-get', 'apt', 'yum', 'dnf', 'rpm', 'dpkg', 'snap', 'brew',
  // 文件与目录
  'cd', 'ls', 'pwd', 'mkdir', 'rm', 'cp', 'mv', 'ln', 'touch', 'chmod', 'chown',
  'cat', 'less', 'more', 'head', 'tail', 'sed', 'awk', 'grep', 'find', 'which', 'whereis',
  'tar', 'unzip', 'zip', 'gunzip', 'gzip', 'bzip2', 'xz', 'rsync', 'du', 'df', 'stat',
  'echo', 'printf', 'tee', 'xargs', 'sort', 'uniq', 'wc', 'diff', 'basename', 'dirname',
  'realpath', 'md5sum', 'sha256sum', 'sleep', 'watch', 'time', 'exit',
  // 编辑器
  'vi', 'vim', 'nano',
  // 进程与系统
  'ps', 'top', 'htop', 'kill', 'killall', 'free', 'uname', 'whoami', 'date', 'uptime',
  'systemctl', 'service', 'journalctl', 'dmesg', 'lsmod', 'modprobe', 'insmod', 'rmmod',
  'lscpu', 'lspci', 'lsblk', 'mount', 'umount', 'sysctl', 'ulimit', 'crontab',
  'swapoff', 'swapon', 'setenforce', 'getenforce', 'firewall-cmd', 'iptables',
  'useradd', 'usermod', 'groupadd', 'passwd', 'screen', 'tmux', 'nohup',
  // 网络
  'curl', 'wget', 'ping', 'ip', 'ifconfig', 'netstat', 'ss', 'telnet', 'nc',
  'ssh', 'scp', 'sftp', 'ftp',
  // 版本管理与构建
  'git', 'make', 'cmake', 'gcc', 'g++', 'ldconfig', 'ldd', 'nm', 'objdump', 'patch',
  'go', 'cargo', 'java', 'javac', 'mvn', 'gradle', 'npm', 'node', 'yarn', 'pnpm',
  // 容器与编排
  'docker', 'docker-compose', 'podman', 'nerdctl', 'ctr', 'crictl',
  'kubectl', 'kubeadm', 'helm', 'minikube',
  // Python 生态
  'python3', 'python', 'pip3', 'pip', 'conda', 'uv', 'poetry', 'pytest', 'jupyter',
  'torchrun', 'accelerate', 'deepspeed', 'mpirun', 'mpiexec', 'ray',
  // 模型与推理工具
  'vllm', 'modelscope', 'huggingface-cli', 'hf', 'llama-server', 'llama-cli', 'llama-bench',
  'lmdeploy', 'sglang', 'ollama', 'xinference', 'xinference-local', 'trtllm-build', 'ixrtexec', 'ixformer',
  'paddleocr', 'paddlex_genai_server', 'mineru', 'mineru-models-download',
  // 天数 / GPU
  'nvidia-smi', 'ixsmi', 'ix-smi', 'corex-installer', 'ixprof',
];

// 长的排前面，保证 `apt-get`、`docker-compose` 这类先于其前缀参与匹配。
// 用 (?=\s|$|[|&;<>]) 代替 \b：避免 `xinference部署…` 这类「命令名+中文」被 \b 误判成命令。
const COMMAND_ALT = [...COMMAND_WORDS]
  .sort((a, b) => b.length - a.length)
  .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');

export const COMMAND_START = new RegExp(`^\\s*(?:${COMMAND_ALT})(?=\\s|$|[|&;<>])`);

/**
 * 以路径直接调用的可执行文件：
 * - `./configure`、`../bin/run.sh` 显式相对调用，可以没有参数
 * - `/usr/local/bin/foo --bar` 绝对路径必须带参数，避免把正文里单独一行的
 *   `/data/models` 当成命令
 */
const PATH_EXEC = /^(?:\.{1,2}\/[\w.+-]+(?:\/[\w.+-]+)*(?:\s|$)|\/[\w.+-]+(?:\/[\w.+-]+)*\s+\S)/;

/** `VLLM_USE_V1=0 FOO="bar" vllm serve ...` 里的环境变量前缀。 */
const ENV_PREFIX = /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/;

/** 行首的 shell 提示符：`#docker ps`、`$ sudo ls`、`> make`。 */
const PROMPT = /^([#$>])[ \t]*(?=\S)/;

/**
 * 带主机名的完整提示符，直接从终端粘贴时最常见：
 * - `[root@localhost ~]# docker ps`
 * - `user@node-01:~$ docker ps`
 * 整段剥掉才能看到后面的命令头，否则既不进围栏也不会被扫描报出来。
 */
const HOST_PROMPT = /^(?:\[[^\]\s]+@[^\]]*\]|[\w.-]+@[\w.-]+:[^\s#$]*)([#$])[ \t]*(?=\S)/;

const CJK = /[\u4e00-\u9fff]/;
const FLAG_LINE = /^\s*(-{1,2}[A-Za-z0-9]|["'{}\[\]])/;

/** 任意形态的主机提示符行首，用于排除误判，不要求后面跟命令。 */
const HOST_PROMPT_HEAD = /^\s*(?:\[[^\]\s]+@[^\]]*\]|[\w.-]+@[\w.-]+:[^\s#$]*)[#$]/;

/**
 * 是否是命令的续行（`--flag`、JSON 片段等）。
 * `[root@localhost ~]# 说明文字` 以 `[` 开头会被 FLAG_LINE 误判成 JSON 续行，
 * 必须先排除，否则提示符开头的中文正文会被吸进上一段围栏。
 */
function isFlagContinuation(line) {
  if (HOST_PROMPT_HEAD.test(line)) return false;
  return FLAG_LINE.test(line);
}
const HEADING = /^\s{0,3}#{1,6}\s/;
const FENCE = /^\s*```/;

/** 剥掉环境变量前缀后，是否以已知命令或路径可执行文件开头。 */
function hasCommandHead(text) {
  const core = text.replace(ENV_PREFIX, '');
  if (COMMAND_START.test(core) || PATH_EXEC.test(core)) return true;
  // `#unknown-tool --host …`：提示符后带 GNU 风格参数，按命令处理（避免被当成 Markdown 标题）
  if (/^[\w.+-]+\s+-{1,2}[A-Za-z0-9]/.test(core)) return true;
  return false;
}

/**
 * 拆出行首提示符。
 * `#docker ps` / `#bash xxx.run，说明文字`：提示符后是命令头即认定，
 * 允许行尾中文注释；`#  进入容器` 这种「# 后直接中文」仍当标题。
 */
function splitPrompt(line) {
  const indent = line.match(/^\s*/)[0];
  const rest = line.slice(indent.length);

  const host = rest.match(HOST_PROMPT);
  if (host) {
    const afterHost = rest.slice(host[0].length);
    // `[root@localhost ~]# 进入容器`：提示符后是中文说明，仍按正文处理
    if (/^\s*[\u4e00-\u9fff]/.test(afterHost)) return { body: rest, prompt: null, indent };
    if (!hasCommandHead(afterHost)) return { body: rest, prompt: null, indent };
    return { body: afterHost, prompt: host[1], indent };
  }

  const m = rest.match(PROMPT);
  if (!m) return { body: rest, prompt: null, indent };

  const after = rest.slice(m[0].length);
  // 真标题：提示符后以中文开头（可有空白）
  if (/^\s*[\u4e00-\u9fff]/.test(after)) return { body: rest, prompt: null, indent };
  if (!hasCommandHead(after)) return { body: rest, prompt: null, indent };
  return { body: after, prompt: m[1], indent };
}

/** 这一行是否可以作为一段命令块的开头。 */
export function isCommandLine(line) {
  if (!line || !line.trim()) return false;
  const { body, prompt } = splitPrompt(line);
  if (!hasCommandHead(body)) return false;
  // 无提示符且含中文：多半是正文（`echo "中文"` 带引号的除外）
  if (!prompt && CJK.test(body) && !/["']/.test(body)) return false;
  // `# kubectl 输出表变体`：提示符+命令名后几乎全是中文、无选项 → 当标题/正文，不进框
  const core = body.replace(ENV_PREFIX, '');
  const afterCmd = core.replace(COMMAND_START, '').trim();
  if (
    prompt &&
    afterCmd &&
    CJK.test(afterCmd) &&
    !/-{1,2}[A-Za-z0-9]/.test(afterCmd) &&
    !/["'`]/.test(afterCmd) &&
    !/[|&;<>]/.test(afterCmd)
  ) {
    return false;
  }
  return true;
}

/** 去掉提示符后的命令正文，保留原缩进，便于直接复制执行。 */
function stripPrompt(line, stat) {
  const { body, prompt, indent } = splitPrompt(line);
  if (!prompt) return line;
  stat?.count('prompt-strip');
  return indent + body;
}

/** 真正的 Markdown 标题（排除 `# docker ps` 这类提示符命令）。 */
function isRealHeading(line) {
  return HEADING.test(line) && !isCommandLine(line);
}

/**
 * 紧跟在命令后的终端回显/表格行（如 docker ps 输出）。
 * 不含中文开头的说明句，避免把「查看容器id」吃进代码框。
 */
export function isCommandOutputLine(line) {
  if (!line || !line.trim()) return false;
  if (FENCE.test(line) || isRealHeading(line) || isCommandLine(line)) return false;
  const t = line.trim();
  if (/^[\u4e00-\u9fff]/.test(t)) return false;

  if (
    /^(CONTAINER ID|REPOSITORY|NAMESPACE|NAME\s+READY|STATUS\s+ROLES|IMAGE ID|POD\s+READY)\b/i.test(t)
  ) {
    return true;
  }
  // docker / k8s 常见短 ID
  if (/^[0-9a-f]{12}\b/i.test(t)) return true;
  // 多列表格：至少两处「连续空白」分列，且几乎无中文
  const gaps = t.match(/\s{2,}/g);
  if (gaps && gaps.length >= 2 && !CJK.test(t) && /[A-Za-z0-9]/.test(t)) return true;
  return false;
}

/**
 * 跟踪一行结束时的引号 / 括号状态，用来判断命令是否还没写完。
 * 处理转义字符与行内 `#` 注释；引号内的括号不计入深度。
 */
function scanDelims(state, line) {
  let { quote, depth } = state;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth = Math.max(0, depth - 1);
  }
  return { quote, depth };
}

const OPEN_STATE = { quote: null, depth: 0 };
const isOpen = (s) => s.quote !== null || s.depth > 0;

/** 带语言标注的围栏（```bash / ```python），按 Markdown 规范只能是开头。 */
const FENCE_WITH_INFO = /^\s*```+\s*\S/;

/** 这一行是否像代码，用于给漏收口的围栏找一个合适的收口位置。 */
function looksLikeCode(line) {
  if (!line.trim()) return false;
  if (isCommandLine(line)) return true;
  if (/^\s*#/.test(line)) return true;
  if (FLAG_LINE.test(line)) return true;
  if (/\\\s*$/.test(line)) return true;
  // 不含中文、又带路径 / 参数 / 赋值特征
  return !CJK.test(line) && /[/=]|^\s*\S+\s+\S/.test(line);
}

/** 在 out 里为 openIdx 处的围栏补一个收口，位置取最后一行像代码的内容之后。 */
function insertClose(out, openIdx) {
  let k = out.length - 1;
  while (k > openIdx && !out[k].trim()) k--; // 跳过尾部空行
  const lastContent = k;
  while (k > openIdx && !looksLikeCode(out[k])) k--;
  const at = (k > openIdx ? k : lastContent) + 1;
  out.splice(at, 0, '```');
}

/** 两级以上的井号，几乎不会是 shell 注释。 */
const STRONG_HEADING = /^\s{0,3}#{2,6}\s+\S/;

/** 单个 `#` 后带中文序号，是标题而非 shell 注释（`# 一、准备` vs `# 安装依赖`）。 */
const NUMBERED_H1 = /^\s{0,3}#\s+[一二三四五六七八九十]+[、.]|^\s{0,3}#\s+\d+\s*[、.]/;

/**
 * 能否据此断定围栏在此之前就该收口。
 * 单个 `#` 在代码块里常是注释，故只认两级以上或带序号的一级标题。
 */
function isHeadingBoundary(line) {
  if (isCommandLine(line)) return false;
  return STRONG_HEADING.test(line) || NUMBERED_H1.test(line);
}

/** 这些语言的代码块里出现 `## xxx` 属于正常示例内容，不作为漏收口信号。 */
const MARKUP_FENCE = /^\s*`{3,}\s*(markdown|md|mdx|text|txt|diff|patch)\b/i;

/**
 * 修复漏写的收口围栏。文档里常见 ```bash 开头、忘了写结尾 ```，
 * 于是后面每个围栏标记的开/闭身份全部错位，整篇的代码框都划错。
 * 带语言标注的标记必为开头，遇到「块内又见开头」即判定上一块漏收口。
 *
 * 另一种形态：漏收口的围栏后面又有个多余的裸 ```，两者会互相配对，
 * 把中间的标题和正文整段吞进代码框。故围栏内遇到二级以上标题也判漏收口。
 */
function repairUnclosedFences(lines, stat) {
  const out = [];
  let openIdx = -1;
  let markupBlock = false;
  let state = OPEN_STATE;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!FENCE.test(line)) {
      if (openIdx >= 0 && !markupBlock && isHeadingBoundary(line)) {
        insertClose(out, openIdx);
        stat?.count('fence-repair');
        openIdx = -1;
      }
      state = scanDelims(state, line);
      out.push(line);
      continue;
    }

    // 命令中途冒出的裸 ```：丢掉，否则它会和漏收口的围栏互相配对
    if (isOpen(state) && !FENCE_WITH_INFO.test(line)) {
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (next && looksLikeCode(next) && !isRealHeading(next)) {
        stat?.count('fence-stray-drop');
        continue;
      }
    }

    if (openIdx < 0) {
      openIdx = out.length;
      markupBlock = MARKUP_FENCE.test(line);
      state = OPEN_STATE;
      out.push(line);
      continue;
    }

    if (FENCE_WITH_INFO.test(line)) {
      insertClose(out, openIdx);
      stat?.count('fence-repair');
      openIdx = out.length;
      markupBlock = MARKUP_FENCE.test(line);
      state = OPEN_STATE;
      out.push(line);
      continue;
    }

    out.push(line);
    openIdx = -1;
    markupBlock = false;
    state = OPEN_STATE;
  }

  if (openIdx >= 0) {
    const hasContent = out.slice(openIdx + 1).some((l) => l.trim());
    if (hasContent) {
      insertClose(out, openIdx);
      stat?.count('fence-repair');
    } else {
      out.splice(openIdx, 1); // 结尾的孤立围栏标记，直接去掉
      stat?.count('fence-repair');
    }
  }

  return out;
}

/** 未闭合状态下最多再吸收多少行，避免正文里的单引号导致失控。 */
const MAX_ABSORB = 60;

/**
 * 修正「围栏提前收口」：正文里存在 ```bash 开头、但结束 ``` 落在
 * `-d "{` 这类还没写完的命令中间，导致后半段 JSON 掉在代码框外。
 * 检测到收口时引号/括号仍未闭合，就把后续行继续并入围栏。
 */
function extendUnterminatedFences(lines, stat) {
  const out = [];
  let i = 0;

  while (i < lines.length) {
    if (!FENCE.test(lines[i])) {
      out.push(lines[i]);
      i++;
      continue;
    }

    const open = lines[i];
    const body = [];
    let state = OPEN_STATE;
    i++;

    while (i < lines.length && !FENCE.test(lines[i])) {
      state = scanDelims(state, lines[i]);
      body.push(lines[i]);
      i++;
    }

    const close = i < lines.length ? lines[i] : null;
    if (close !== null) i++;

    if (close !== null && isOpen(state)) {
      let absorbed = 0;
      while (i < lines.length && absorbed < MAX_ABSORB) {
        const cur = lines[i];
        if (FENCE.test(cur) || isRealHeading(cur)) break;
        // 连续空行视为段落边界，说明命令其实已经结束
        if (cur.trim() === '' && (lines[i + 1] ?? '').trim() === '') break;

        state = scanDelims(state, cur);
        body.push(cur);
        i++;
        absorbed++;
        if (!isOpen(state)) break;
      }
      if (absorbed) stat?.count('fence-extend', absorbed);
    }

    out.push(open, ...body);
    if (close !== null) out.push(close);
  }

  return out;
}

export const FINDINGS = {
  'bare-image-id': /(?<![0-9a-zA-Z])[0-9a-f]{12}(?![0-9a-zA-Z])/g,
  'internal-ip': /\b(?:10|172|192|169|58|210)\.(?:\d{1,3}\.){2}\d{1,3}\b/g,
  'contact-phrase': /请联系|售后|客服|商务|技术支持|联系我们/g,
  'vendor-token': /(?<![A-Za-z])(CUDA|cuda|NVIDIA|nvidia)(?![A-Za-z])/g,
};

const NON_SHELL_CODE =
  /^(\s*(import|from|def |class |@\w|return |if __name__)|[A-Za-z_][\w.]*\s*=\s*\S|\s{4,}\S|[{}\[\]],?\s*$)/;

export function parseFixArgs(argv) {
  const opt = {
    scope: 'unpublished',
    write: false,
    only: null,
    file: null,
    report: null,
    preserveHardBreaks: true,
    emitPreview: false,
  };
  for (const a of argv) {
    if (a === '--write') opt.write = true;
    else if (a === '--emit-preview') opt.emitPreview = true;
    else if (a === '--no-preserve-hard-breaks') opt.preserveHardBreaks = false;
    else if (a.startsWith('--scope=')) opt.scope = a.slice(8);
    else if (a.startsWith('--only=')) opt.only = a.slice(7).split(',').map((s) => s.trim());
    else if (a.startsWith('--file=')) opt.file = a.slice(7);
    else if (a.startsWith('--report=')) opt.report = a.slice(9);
    else throw new Error(`未知参数: ${a}`);
  }
  if (!['all', 'published', 'unpublished'].includes(opt.scope)) {
    throw new Error(`--scope 只能是 all / published / unpublished，收到: ${opt.scope}`);
  }
  return opt;
}

function enabled(opt, rule) {
  return !opt.only || opt.only.includes(rule);
}

function fixImageLinks(text, stat) {
  return text.replace(
    /\]\(\/api\/v1\/blog-images\/([^/)\s]+)\/([^)\s]+)\)/g,
    (whole, blogId, imgId) => {
      if (fs.existsSync(path.join(IMAGES, blogId, imgId))) {
        stat.count('image-link');
        return `](images/${blogId}/${imgId})`;
      }
      stat.unresolved.push(`${blogId}/${imgId}`);
      return whole;
    }
  );
}

function unwrapAutoLinks(text, stat) {
  const norm = (s) => s.trim().replace(/^[_*`"'[\]]+/, '').replace(/[_*`"'[\]]+$/, '');
  return text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (whole, label, href) => {
    const a = norm(label);
    const b = norm(href);
    if (a === b || a === href.trim()) {
      stat.count('autolink-unwrap');
      return href;
    }
    return whole;
  });
}

function fixQuoteSpace(text, stat) {
  return text.replace(/(["'])[ \t]+(https?:\/\/)/g, (whole, quote, scheme) => {
    stat.count('quote-space');
    return quote + scheme;
  });
}

function fixEscapedDashes(text, stat) {
  return text.replace(/\\(?=-{3,})/g, () => {
    stat.count('escaped-dash');
    return '';
  });
}

function fixEscapedFlags(text, stat) {
  let out = text.replace(/^([ \t]*)\\(?=-)/gm, (whole, indent) => {
    stat.count('escaped-flag');
    return indent;
  });
  out = out.replace(/\\(?=--[A-Za-z])/g, () => {
    stat.count('escaped-flag');
    return '';
  });
  return out;
}

/**
 * 从渲染页面复制正文时，`#` 常被转义成 `\#`，标题就退化成了普通文字。
 * 必须在标题定级之前还原，否则 relevel 只看得见剩下的少数真标题，会把层级判反。
 */
function fixEscapedHeadings(text, stat) {
  const lines = text.split(/\r?\n/);
  let inFence = false;

  const out = lines.map((line) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;

    // 要求 # 后必须有空白再接内容，避免误伤 `\#tag` 这类行内写法
    const m = line.match(/^([ \t]{0,3})\\(#{1,6})[ \t]+(\S.*)$/);
    if (!m) return line;
    stat.count('escaped-heading');
    return `${m[1]}${m[2]} ${m[3].trim()}`;
  });

  return out.join('\n');
}

function wrapBareCommands(lines, stat) {
  const out = [];
  let i = 0;
  let inFence = false;

  const isCmd = (l) => isCommandLine(l);
  const isBlank = (l) => l.trim() === '';
  const contd = (l) => /\\\s*$/.test(l);

  while (i < lines.length) {
    const line = lines[i];

    if (FENCE.test(line)) {
      inFence = !inFence;
      out.push(line);
      i++;
      continue;
    }
    if (inFence || !isCmd(line)) {
      out.push(line);
      i++;
      continue;
    }

    const group = [];
    let j = i;
    let state = OPEN_STATE;
    while (j < lines.length) {
      const cur = lines[j];
      if (isRealHeading(cur) || FENCE.test(cur)) break;

      if (isBlank(cur)) {
        // 命令尚未闭合（如 -d "{ 之后的 JSON），空行也属于命令的一部分
        if (isOpen(state) && (lines[j + 1] ?? '').trim() !== '') {
          group.push(cur);
          j++;
          continue;
        }
        const next = lines[j + 1];
        const joinable =
          next !== undefined && !isBlank(next) && (isCmd(next) || (group.length > 0 && isFlagContinuation(next)));
        if (joinable) {
          group.push(cur);
          j++;
          continue;
        }
        break;
      }

      const prev = j > i ? lines[j - 1] : null;
      const stillOpen = isOpen(state) && group.length > 0 && group.length < MAX_ABSORB;
      if (stillOpen || isCmd(cur) || (prev !== null && contd(prev)) || (group.length > 0 && isFlagContinuation(cur))) {
        state = scanDelims(state, cur);
        group.push(cur);
        j++;
        continue;
      }
      break;
    }

    // 命令后紧跟的终端回显表（docker ps / kubectl 等）并入同一围栏
    while (j < lines.length && group.length < MAX_ABSORB) {
      const cur = lines[j];
      if (isBlank(cur)) {
        const next = lines[j + 1];
        if (next !== undefined && isCommandOutputLine(next)) {
          group.push(cur);
          j++;
          continue;
        }
        break;
      }
      if (isCommandOutputLine(cur)) {
        group.push(cur);
        j++;
        continue;
      }
      break;
    }

    while (group.length && isBlank(group[group.length - 1])) group.pop();
    if (group.length === 0) {
      out.push(line);
      i++;
      continue;
    }

    out.push('```bash');
    for (const g of group) {
      if (isBlank(g)) continue;
      const body = isCommandOutputLine(g) ? g.replace(/[ \t]+$/, '') : stripPrompt(g, stat).replace(/[ \t]+$/, '');
      out.push(body);
    }
    out.push('```');
    const wrappedLines = group.filter((g) => !isBlank(g));
    const outputN = wrappedLines.filter((g) => isCommandOutputLine(g)).length;
    if (outputN) stat.count('fence-output', outputN);
    stat.count('fence-wrap', wrappedLines.length);
    i += group.length;
  }

  return out;
}

/**
 * 独立回显块补围栏：处理前面没有命令行、因而 wrapBareCommands 够不着的整段回显。
 *
 * 判据比第二层检测收得紧得多——第二层可以宁可多报，这里改写出错就是破坏内容。
 * 因此只认两种形态极固定的块，且必须连续 ≥2 行，单行孤立出现一律不动。
 */
const ECHO_LOG_PID = /^\(\w[\w.-]*\s+pid=\d+\)\s+\S/;
const ECHO_LOG_LEVEL = /^(?:INFO|WARNING|WARN|ERROR|DEBUG|CRITICAL|FATAL):\s{2,}\S/;
const ECHO_LS_TOTAL = /^total\s+\d+$/;
const ECHO_LS_PERM = /^[-dlbcps][-rwxSsTt]{9}[.+]?\s+\d+\s+\S+\s+\S+\s+\d+\s+\S/;

function echoKind(line) {
  const t = line.trim();
  if (!t || CJK.test(t)) return null;
  if (ECHO_LOG_PID.test(t) || ECHO_LOG_LEVEL.test(t)) return 'log';
  if (ECHO_LS_TOTAL.test(t) || ECHO_LS_PERM.test(t)) return 'ls';
  return null;
}

function wrapEchoBlocks(lines, stat) {
  const out = [];
  let i = 0;
  let inFence = false;

  while (i < lines.length) {
    const line = lines[i];
    if (FENCE.test(line)) {
      inFence = !inFence;
      out.push(line);
      i++;
      continue;
    }

    const kind = inFence ? null : echoKind(line);
    if (!kind) {
      out.push(line);
      i++;
      continue;
    }

    // 同一块必须同类且连续，空行即断开
    const group = [];
    let j = i;
    while (j < lines.length && echoKind(lines[j]) === kind) {
      group.push(lines[j]);
      j++;
    }

    // ls 块要求真出现权限行，只有一行 total 不足以判定
    const strong = group.length >= 2 && (kind === 'log' || group.some((g) => ECHO_LS_PERM.test(g.trim())));
    if (!strong) {
      out.push(line);
      i++;
      continue;
    }

    // 紧跟在代码块之后的回显，并进上一个块，避免出现两个相邻围栏
    let back = out.length - 1;
    while (back >= 0 && out[back].trim() === '') back--;
    const merge = back >= 0 && /^```\s*$/.test(out[back]);
    if (merge) out.length = back;
    else out.push('```text');

    for (const g of group) out.push(g.replace(/[ \t]+$/, ''));
    out.push('```');
    stat.count('fence-echo-block', group.length);
    i = j;
  }

  return out;
}

function normalizeBashFences(lines, stat) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```bash\s*$/.test(line)) {
      const inner = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) {
        inner.push(lines[i]);
        i++;
      }
      out.push('```bash');
      for (const l of inner) {
        if (l.trim() === '') {
          stat.count('fence-blank-collapse');
          continue;
        }
        out.push(l.replace(/[ \t]+$/, ''));
      }
      if (i < lines.length) {
        out.push(lines[i]);
        i++;
      }
      continue;
    }
    out.push(line);
    i++;
  }
  return out;
}

function stripTrailing(lines, stat, preserveHardBreaks) {
  let inFence = false;
  return lines.map((line) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return line.replace(/[ \t]+$/, '');
    }
    const m = line.match(/[ \t]+$/);
    if (!m) return line;
    if (!inFence && preserveHardBreaks && m[0] === '  ') return line;
    stat.count('trailing-ws');
    return line.replace(/[ \t]+$/, '');
  });
}

function scanFindings(lines, findings) {
  let inFence = false;
  let run = null;

  lines.forEach((line, idx) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return;
    }
    for (const [name, re] of Object.entries(FINDINGS)) {
      re.lastIndex = 0;
      const hits = line.match(re);
      if (hits) {
        findings[name] = findings[name] || [];
        findings[name].push({ line: idx + 1, text: line.trim().slice(0, 120), inCode: inFence });
      }
    }
    if (!inFence && NON_SHELL_CODE.test(line) && !COMMAND_START.test(line)) {
      if (run && run.end === idx - 1) run.end = idx;
      else {
        run = { start: idx, end: idx };
        findings['suspected-code'] = findings['suspected-code'] || [];
        findings['suspected-code'].push(run);
      }
    }
    if (inFence && /[\u4e00-\u9fff]/.test(line) && !/^\s*#/.test(line) && !COMMAND_START.test(line.trim())) {
      findings['prose-in-bash-fence'] = findings['prose-in-bash-fence'] || [];
      findings['prose-in-bash-fence'].push({ line: idx + 1, text: line.trim().slice(0, 120) });
    }
  });

  const text = lines.join('\n');
  if (/\/data\/models/.test(text) && /\/home\/models/.test(text)) {
    findings['path-inconsistency'] = [{ note: '同一篇里同时出现 /data/models 与 /home/models' }];
  }
}

/** 只扫描不修改：供 UI / lint 展示行级问题。 */
export function scanContentFindings(body) {
  const findings = {};
  const lines = toLf(body).split('\n');
  const fenceCount = lines.filter((l) => FENCE.test(l)).length;
  if (fenceCount % 2 !== 0) {
    findings['unbalanced-fences'] = [{ note: `围栏标记 ${fenceCount} 个，为奇数` }];
  }
  scanFindings(lines, findings);
  return findings;
}

function makeStat() {
  return {
    changes: {},
    unresolved: [],
    count(rule, n = 1) {
      this.changes[rule] = (this.changes[rule] || 0) + n;
    },
  };
}

/** 统一为 LF，去掉异常的孤立 \\r（如 \\r\\r\\n），避免标题正则因行尾 \\r 匹配失败。 */
function toLf(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

export function processFileContent(body, opt, { name = 'inline' } = {}) {
  const stat = makeStat();
  const findings = {};
  let text = toLf(body);

  if (enabled(opt, 'image-link')) text = fixImageLinks(text, stat);
  if (enabled(opt, 'autolink-unwrap')) text = unwrapAutoLinks(text, stat);
  if (enabled(opt, 'quote-space')) text = fixQuoteSpace(text, stat);
  if (enabled(opt, 'escaped-dash')) text = fixEscapedDashes(text, stat);
  if (enabled(opt, 'escaped-flag')) text = fixEscapedFlags(text, stat);
  if (enabled(opt, 'escaped-heading')) text = fixEscapedHeadings(text, stat);

  let lines = text.split(/\r?\n/);

  // 先补上漏写的收口，否则后面所有围栏的开/闭身份都是错位的
  if (enabled(opt, 'fence-repair')) lines = repairUnclosedFences(lines, stat);

  const fenceCount = lines.filter((l) => FENCE.test(l)).length;
  const balanced = fenceCount % 2 === 0;
  if (!balanced) findings['unbalanced-fences'] = [{ note: `围栏标记 ${fenceCount} 个，为奇数，已跳过补围栏` }];

  // 先把提前收口的围栏补全，再去包裹裸命令，否则后半段会被当成正文
  if (enabled(opt, 'fence-extend') && balanced) lines = extendUnterminatedFences(lines, stat);
  if (enabled(opt, 'fence-wrap') && balanced) lines = wrapBareCommands(lines, stat);
  // 放在 fence-wrap 之后：跟在命令后面的回显已被并入围栏，这里只收剩下的独立块
  if (enabled(opt, 'fence-echo') && balanced) lines = wrapEchoBlocks(lines, stat);
  if (enabled(opt, 'fence-normalize')) lines = normalizeBashFences(lines, stat);

  const fmt = opt.formatConfig || loadFormatConfig();
  if (enabled(opt, 'heading-numbering')) {
    if (fmt?.heading?.repair_emphasis !== false) lines = repairBrokenEmphasis(lines, stat);
    if (fmt?.heading?.promote_numbered_bold !== false) lines = promoteNumberedBoldHeadings(lines, stat);
    lines = normalizeHeadings(lines, stat, fmt);
  }
  if (enabled(opt, 'env-section')) lines = normalizeEnvSection(lines, stat, fmt, findings);
  if (enabled(opt, 'fence-trim')) lines = trimFenceEdges(lines, stat, fmt);
  if (enabled(opt, 'trailing-ws')) lines = stripTrailing(lines, stat, opt.preserveHardBreaks);
  if (enabled(opt, 'blank-collapse')) lines = collapseBlankLines(lines, stat, fmt);

  scanFindings(lines, findings);

  return { text: lines.join('\n'), stat, findings, name };
}

export function processFile(name, opt, toolRoot) {
  const abs = path.join(REPO, name);
  const original = fs.readFileSync(abs, 'utf8');
  const hasBom = original.charCodeAt(0) === 0xfeff;
  const body = hasBom ? original.slice(1) : original;
  const crlf = body.includes('\r\n');

  const r = processFileContent(body, opt, { name });
  let result = r.text;
  if (crlf) result = result.replace(/\n/g, '\r\n');
  if (hasBom) result = '\ufeff' + result;

  const changed = result !== original;
  if (changed && opt.write) fs.writeFileSync(abs, result, 'utf8');

  if (changed && opt.emitPreview) {
    const dst = path.join(toolRoot, 'preview', name);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, result, 'utf8');
  }

  return { name, changed, stat: r.stat, findings: r.findings };
}

export function runFix(opt, { index, files, toolRoot, reportPath }) {
  console.log(`fix  范围=${opt.scope}  模式=${opt.write ? '写入' : '干跑'}  文件数=${files.length}`);
  console.log('');

  const totals = {};
  const allFindings = {};
  const results = [];
  let changedCount = 0;

  for (const f of files) {
    const r = processFile(f, opt, toolRoot);
    results.push(r);
    if (r.changed) changedCount++;
    for (const [k, v] of Object.entries(r.stat.changes)) totals[k] = (totals[k] || 0) + v;
    for (const [k, v] of Object.entries(r.findings)) {
      allFindings[k] = allFindings[k] || { files: 0, hits: 0 };
      allFindings[k].files++;
      allFindings[k].hits += Array.isArray(v) ? v.length : 1;
    }
  }

  console.log(`== 修改统计（${changedCount} / ${files.length} 篇发生变化） ==`);
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  if (rows.length === 0) console.log('  无');
  for (const [rule, n] of rows) console.log(`  ${rule.padEnd(20)} ${String(n).padStart(6)}`);

  console.log('');
  console.log('== 只报告不修改 ==');
  const fr = Object.entries(allFindings).sort((a, b) => b[1].hits - a[1].hits);
  if (fr.length === 0) console.log('  无');
  for (const [name, v] of fr) {
    console.log(`  ${name.padEnd(20)} ${String(v.hits).padStart(6)} 处，分布在 ${v.files} 篇`);
  }

  const unbalanced = results.filter((r) => r.findings['unbalanced-fences']).map((r) => r.name);
  if (unbalanced.length) {
    console.log('');
    console.log(`== 围栏不平衡，已跳过补围栏（${unbalanced.length} 篇，需人工处理） ==`);
    for (const n of unbalanced) console.log(`  ${n}`);
  }

  const unresolved = results.flatMap((r) => r.stat.unresolved);
  if (unresolved.length) {
    console.log('');
    console.log(`== 图片链接无法映射到本地文件（${unresolved.length} 条，已跳过） ==`);
    for (const u of unresolved.slice(0, 20)) console.log(`  ${u}`);
  }

  if (reportPath) {
    const out = path.resolve(REPO, reportPath);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ opt, totals, allFindings, unbalanced, results }, null, 2), 'utf8');
    console.log('');
    console.log(`报告已写入 ${path.relative(REPO, out)}`);
  }

  if (!opt.write) {
    console.log('');
    console.log('当前为干跑，未写入任何文件。确认无误后加 --write 执行。');
  }
}
