/**
 * 本地 Markdown 渲染器（无外部依赖、不联网）。
 * 覆盖文档常用语法：标题、围栏代码、行内代码、粗斜体、链接、图片、
 * 列表（含 ● · • 项目符号）、引用、分隔线、表格。
 */
(function (global) {
  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function inline(text) {
    let out = escapeHtml(text);

    const codes = [];
    out = out.replace(/`([^`]+)`/g, (_, c) => {
      codes.push(c);
      return `\u0000CODE${codes.length - 1}\u0000`;
    });

    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, alt, src) =>
      `<img alt="${alt}" src="${src}" />`
    );
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, label, href) =>
      `<a href="${href}" target="_blank" rel="noreferrer">${label}</a>`
    );
    out = out.replace(/(^|[\s(（])((?:https?:\/\/)[^\s<)）]+)/g, (m, pre, url) =>
      `${pre}<a href="${url}" target="_blank" rel="noreferrer">${url}</a>`
    );

    out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(codes[Number(i)])}</code>`);
    return out;
  }

  function isBullet(line) {
    return /^\s*(?:[-*+]|●|·|•)\s+/.test(line);
  }
  function isOrdered(line) {
    return /^\s*\d+[.)]\s+/.test(line);
  }
  function isTableRow(line) {
    return /^\s*\|.*\|\s*$/.test(line);
  }
  function isTableSep(line) {
    return /^\s*\|[\s:|-]+\|\s*$/.test(line);
  }

  function renderTable(rows) {
    const cells = (r) =>
      r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    const head = cells(rows[0]);
    const body = rows.slice(2).map(cells);
    let html = '<table><thead><tr>';
    for (const h of head) html += `<th>${inline(h)}</th>`;
    html += '</tr></thead><tbody>';
    for (const row of body) {
      html += '<tr>';
      for (let i = 0; i < head.length; i++) html += `<td>${inline(row[i] || '')}</td>`;
      html += '</tr>';
    }
    return html + '</tbody></table>';
  }

  function parse(src) {
    const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      const fence = line.match(/^\s*```\s*([A-Za-z0-9_+-]*)\s*$/);
      if (fence) {
        const lang = fence[1] || '';
        const buf = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        html.push(
          `<pre data-lang="${escapeHtml(lang)}"><code>${escapeHtml(buf.join('\n'))}</code></pre>`
        );
        continue;
      }

      if (!line.trim()) {
        i++;
        continue;
      }

      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        const level = h[1].length;
        html.push(`<h${level}>${inline(h[2])}</h${level}>`);
        i++;
        continue;
      }

      if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        html.push('<hr />');
        i++;
        continue;
      }

      if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const rows = [];
        while (i < lines.length && isTableRow(lines[i])) {
          rows.push(lines[i]);
          i++;
        }
        html.push(renderTable(rows));
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          buf.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        html.push(`<blockquote>${parse(buf.join('\n'))}</blockquote>`);
        continue;
      }

      if (isBullet(line) || isOrdered(line)) {
        const ordered = isOrdered(line);
        const tag = ordered ? 'ol' : 'ul';
        const items = [];
        while (i < lines.length && (isBullet(lines[i]) || isOrdered(lines[i]))) {
          items.push(lines[i].replace(/^\s*(?:[-*+]|●|·|•|\d+[.)])\s+/, ''));
          i++;
        }
        html.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`);
        continue;
      }

      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^\s*```/.test(lines[i]) &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !isBullet(lines[i]) &&
        !isOrdered(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !isTableRow(lines[i])
      ) {
        para.push(lines[i]);
        i++;
      }
      if (para.length) html.push(`<p>${inline(para.join('\n')).replace(/\n/g, '<br />')}</p>`);
    }

    return html.join('\n');
  }

  global.miniMarkdown = { parse };
})(window);
