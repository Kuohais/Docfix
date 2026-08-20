/**
 * 将 fix / prose / 第二层扫描结果压成 UI 可跳转的条目列表。
 */
import { scanSuspectLines } from '../../docfix/lib/suspect-scan.mjs';

export const FINDING_META = {
  'unbalanced-fences': {
    label: '围栏不平衡',
    severity: 'error',
    hint: '奇数个 ```，补围栏已跳过，需人工处理',
  },
  'internal-ip': {
    label: '内网 IP',
    severity: 'error',
    hint: '对外文档不应出现内网地址',
  },
  'contact-phrase': {
    label: '联系类表述',
    severity: 'warn',
    hint: '建议改为公开下载/文档链接',
  },
  'contact-email': {
    label: '联系邮箱',
    severity: 'warn',
    hint: '建议替换为资源门户地址',
  },
  'vendor-token': {
    label: '厂商词',
    severity: 'warn',
    hint: '正文中的 CUDA/NVIDIA 等，代码块内可忽略',
  },
  'bare-image-id': {
    label: '裸图片 ID',
    severity: 'warn',
    hint: '疑似未写成 images/... 路径的图片标识',
  },
  'prose-in-bash-fence': {
    label: '代码块内正文',
    severity: 'warn',
    hint: 'bash 围栏里出现中文说明，建议拆出或改成注释',
  },
  'suspected-code': {
    label: '疑似裸代码',
    severity: 'info',
    hint: '可能需要补 ``` 围栏',
  },
  'path-inconsistency': {
    label: '路径不一致',
    severity: 'warn',
    hint: '同一篇同时出现 /data/models 与 /home/models',
  },
  'md-url': {
    label: 'Markdown 化 URL',
    severity: 'warn',
    hint: 'curl 命令里的 [url](url) 会导致复制失败',
  },
  placeholders: {
    label: '未替换占位符',
    severity: 'info',
    hint: '在「资源」面板填值后点应用到文档',
  },
  // 第二层检测：判据与修复器解耦，只提示、不代表工具能自动修
  'suspect-command': {
    label: '疑似命令未入代码框',
    severity: 'warn',
    hint: '第二层检测，工具多半改不动，需手动补 ``` 围栏',
  },
  'suspect-config': {
    label: '疑似配置裸在正文',
    severity: 'warn',
    hint: '第二层检测，yaml/ini 片段建议包进围栏',
  },
  'suspect-log': {
    label: '疑似日志回显',
    severity: 'warn',
    hint: '第二层检测，服务日志建议包进围栏',
  },
  'suspect-table-echo': {
    label: '疑似终端表格回显',
    severity: 'warn',
    hint: '第二层检测，ls/docker ps 等输出建议包进围栏',
  },
  'suspect-bold-heading': {
    label: '疑似加粗充当小标题',
    severity: 'info',
    hint: '第二层检测，确认是标题则改成 ### ',
  },
  'suspect-numbered-prose': {
    label: '疑似纯文字序号标题',
    severity: 'info',
    hint: '第二层检测，确认是标题则改成 ### ',
  },
};

const SEVERITY_RANK = { error: 0, warn: 1, info: 2 };

function metaFor(id) {
  return (
    FINDING_META[id] || {
      label: id,
      severity: 'info',
      hint: '',
    }
  );
}

/**
 * @param {Record<string, any[]>} findings - processFileContent / scanContentFindings 产出
 * @param {Array<{id:string,message:string}>} [proseIssues]
 * @param {string} [content] - 用于补全 suspected-code 的行文本
 */
export function flattenFindings(findings, proseIssues = [], content = '') {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const items = [];
  const seen = new Set();
  /** 已被第一层覆盖的行，第二层不再重复报 */
  const covered = new Set();

  for (const [id, hits] of Object.entries(findings || {})) {
    const meta = metaFor(id);
    for (const hit of hits || []) {
      let line = hit.line || null;
      let text = hit.text || hit.note || '';
      let end = null;
      if (id === 'suspected-code' && hit.start != null) {
        line = hit.start + 1;
        end = (hit.end ?? hit.start) + 1;
        text = lines
          .slice(hit.start, (hit.end ?? hit.start) + 1)
          .map((l) => l.trim())
          .filter(Boolean)
          .join(' · ')
          .slice(0, 120);
        if (end > line) text = `L${line}–${end}: ${text}`;
      }
      const key = `${id}:${line || 0}:${text.slice(0, 40)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (line) for (let n = line; n <= (end || line); n++) covered.add(n);
      items.push({
        id,
        label: meta.label,
        severity: id === 'vendor-token' && hit.inCode ? 'info' : meta.severity,
        hint: meta.hint,
        line,
        text,
        inCode: !!hit.inCode,
      });
    }
  }

  // 第二层：独立判据，专门补第一层（复用修复器谓词）看不见的行
  for (const [id, hits] of Object.entries(scanSuspectLines(content))) {
    const meta = metaFor(id);
    for (const hit of hits) {
      if (covered.has(hit.line)) continue;
      items.push({
        id,
        label: meta.label,
        severity: meta.severity,
        hint: meta.hint,
        line: hit.line,
        text: hit.text,
        inCode: false,
        suspect: true,
      });
    }
  }

  for (const issue of proseIssues || []) {
    const key = `prose:${issue.id}:${issue.message}`;
    if (seen.has(key)) continue;
    // 与 fix findings 同 id 时避免重复摘要条（有行号的保留）
    if (findings?.[issue.id]?.length) continue;
    seen.add(key);
    const meta = metaFor(issue.id);
    items.push({
      id: issue.id,
      label: meta.label,
      severity: meta.severity,
      hint: meta.hint || issue.message,
      line: null,
      text: issue.message,
      inCode: false,
    });
  }

  items.sort((a, b) => {
    const sr = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (sr !== 0) return sr;
    return (a.line || 1e9) - (b.line || 1e9);
  });

  const summary = { error: 0, warn: 0, info: 0, total: items.length };
  for (const it of items) summary[it.severity] = (summary[it.severity] || 0) + 1;
  return { items, summary };
}
