/**
 * 第二层检测：与修复器**完全解耦**的可疑行扫描。
 *
 * 为什么要单独一套判据：`detectResiduals` 复用了 fix.mjs 的 isCommandLine /
 * isCommandOutputLine，于是「修复器不认识的行」检测器也一并沉默，形成盲区。
 * 本模块不 import fix.mjs 的任何谓词，只按「这行看起来像不像正文」独立判断。
 *
 * 取舍与修复器相反：
 * - 修复器要高精确率——改错就是破坏内容
 * - 本模块要高召回率——只报告不改写，误报的代价仅是人看一眼
 *
 * 因此这里的规则故意宽松，宁可多报也不漏报，结果一律只提示、不参与拦截。
 */

const FENCE = /^\s*(?:`{3,}|~{3,})/;
const CJK = /[\u4e00-\u9fff]/;

/** Markdown 结构行与正常中文正文，一律不看。 */
function isProse(line) {
  const t = line.trim();
  if (!t) return true;
  if (/^[#>|)\]]/.test(t)) return true; // 标题、引用、表格、括号收尾
  if (/^([-*+]|\d+[.)])\s/.test(t)) return true; // 列表
  if (/^!?\[/.test(t)) return true; // 图片 / 链接
  if (/^[\u4e00-\u9fff（【「《]/.test(t)) return true; // 中文开头即正文
  if (/^\*\*[^*]/.test(t) && CJK.test(t)) return true; // 加粗中文，另有专项规则
  return false;
}

/** 命令行常见起手式，独立维护，不与修复器的白名单共享。 */
const VERB =
  /^(?:sudo\s+)?(?:apt|apt-get|yum|dnf|pip|pip3|npm|yarn|conda|docker|podman|kubectl|helm|git|curl|wget|tar|unzip|gzip|scp|ssh|rsync|systemctl|service|mkdir|rm|cp|mv|ls|cat|vi|vim|nano|chmod|chown|export|source|bash|sh|zsh|make|cmake|gcc|python|python3|node|java|mvn|gradle|echo|sed|awk|grep|find|ps|kill|df|du|free|top|lsof|netstat|ping|ifconfig|ip|mount|umount|modprobe|insmod|lsmod|dmesg|journalctl|nvidia-smi|vllm|llamafactory-cli|modelscope|huggingface-cli)\b/;

/** 有 GNU 风格选项或明显路径的行，即便动词不在表里也当命令看。 */
const FLAGGED = /(?:^|\s)--?[A-Za-z][\w-]*(?:=|\s|$)/;
const PATHY = /(?:^|\s)(?:\.{0,2}\/[\w.\-/]+|[A-Za-z]:\\[\w.\\-]+)/;

const RULES = [
  {
    id: 'suspect-command',
    label: '疑似命令未入代码框',
    test: (t) => VERB.test(t) || (FLAGGED.test(t) && PATHY.test(t)),
  },
  {
    id: 'suspect-config',
    label: '疑似配置片段裸在正文',
    // key: value / key: 缩进块，排除「时间 12:30」「比例 1:2」这类
    test: (t) => /^[A-Za-z_][\w.-]*\s*:\s*(?:\S.*)?$/.test(t) && !/^\d+:\d+$/.test(t),
  },
  {
    id: 'suspect-log',
    label: '疑似日志回显',
    test: (t) =>
      /^\(\w+\s+pid=\d+\)/.test(t) ||
      /^\[?\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(t) ||
      /^(?:INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL)\b[:\s]/.test(t) ||
      /\b(?:INFO|ERROR|WARNING):\s{2,}/.test(t),
  },
  {
    id: 'suspect-table-echo',
    label: '疑似终端表格回显',
    test: (t) =>
      /^[-drwxlsSt]{10}[.+]?\s+\d+\s/.test(t) || // ls -l
      /^total\s+\d+$/.test(t) ||
      (/\s{2,}/.test(t) && t.split(/\s{2,}/).length >= 3 && !CJK.test(t)),
  },
  {
    id: 'suspect-bold-heading',
    label: '疑似加粗充当小标题',
    // 整行加粗、短、内层无句读——含标点或成句的属于强调正文
    test: (t) => {
      const m = /^\*\*(.+)\*\*$/.exec(t);
      if (!m) return false;
      const inner = m[1].trim();
      return inner.length <= 24 && !/[。！？；;，,：:]/.test(inner);
    },
  },
  {
    id: 'suspect-numbered-prose',
    label: '疑似纯文字序号标题',
    test: (t) => /^[（(]?\d+[）)、.]\s*、?\s*\S/.test(t) && t.length <= 40 && !/[。；;]$/.test(t),
  },
];

/**
 * 扫描可疑行。围栏内内容一律跳过——那里已经是代码，不是问题。
 * @returns {Record<string, Array<{line:number,text:string,note:string}>>}
 */
export function scanSuspectLines(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const out = {};
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    // 加粗与序号两类本身就长得像正文，需绕过 isProse 的中文短路
    const t = line.trim();
    const boldish = /^\*\*.+\*\*$/.test(t);
    const numbered = /^[（(]?\d+[）)、.]/.test(t);
    if (isProse(line) && !boldish && !numbered) continue;

    for (const rule of RULES) {
      if (!rule.test(t)) continue;
      out[rule.id] = out[rule.id] || [];
      out[rule.id].push({ line: i + 1, text: t.slice(0, 120), note: rule.label });
      break; // 一行只归一类，避免同一行刷屏
    }
  }

  return out;
}

export const SUSPECT_LABELS = Object.fromEntries(RULES.map((r) => [r.id, r.label]));
