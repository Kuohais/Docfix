/**
 * 文章索引（blogs.json）的构建。
 *
 * 关键约束：**绝不提交本地的 blogs.json**。上游做过一次收敛，只保留对外公开的
 * 条目并裁掉了内部字段；本地克隆里那份仍是旧结构，整份提交上去会把上游的收敛
 * 推翻、把内部文章重新发布出去。所以这里永远以上游那份为基准，只往里插新条目。
 */

/** 上游条目的字段集合，多余字段一律不写入 */
const FIELDS = ['id', 'title', 'category', 'pubtime', 'visible', 'tags'];

/** 文件名与条目 id 一一对应：<id>.md */
export function idFromFile(file) {
  return String(file || '').replace(/\.md$/i, '');
}

/**
 * 取条目对应的文件名。
 * 旧结构里有独立的 file 字段，新结构去掉了它、约定文件名就是 <id>.md，
 * 两种都要认——否则换成新结构后整个文档列表会变空。
 */
export function fileFromEntry(entry) {
  const explicit = String(entry?.file || '').split(/[\\/]/).pop();
  if (explicit) return explicit;
  const id = String(entry?.id || '').trim();
  return id ? `${id}.md` : '';
}

export function nowPubtime(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function normalizeEntry(raw) {
  const e = {
    id: String(raw.id || '').trim(),
    title: String(raw.title || '').trim(),
    category: String(raw.category || '').trim(),
    pubtime: String(raw.pubtime || '').trim() || nowPubtime(),
    visible: raw.visible === false ? false : true,
    tags: Array.isArray(raw.tags)
      ? raw.tags.map((t) => String(t).trim()).filter(Boolean)
      : String(raw.tags || '')
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
  };
  return Object.fromEntries(FIELDS.map((k) => [k, e[k]]));
}

/**
 * 校验索引条目与本次要提交的新文章是否严格对应。
 * 数量对不上或 id 对不上都直接拦下——漏填索引会导致文章进了仓库却不显示。
 */
export function validateEntries(entries, newFiles) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length !== newFiles.length) {
    return `新文章有 ${newFiles.length} 篇，但索引信息填了 ${list.length} 条，数量必须一致`;
  }

  const wanted = new Set(newFiles.map(idFromFile));
  const seen = new Set();

  for (const raw of list) {
    const e = normalizeEntry(raw);
    if (!e.id) return '索引条目缺少 id';
    if (!e.title) return `文章 ${e.id} 缺少标题`;
    if (!e.category) return `文章 ${e.id} 缺少分类`;
    if (!/^\d{14}$/.test(e.pubtime)) return `文章 ${e.id} 的发布时间应为 14 位数字（年月日时分秒）`;
    if (!wanted.has(e.id)) return `索引条目 ${e.id} 没有对应的新文章文件 ${e.id}.md`;
    if (seen.has(e.id)) return `索引条目 ${e.id} 重复`;
    seen.add(e.id);
  }
  return null;
}

/**
 * 把新条目并入上游索引；同 id 视为更新。
 *
 * 换行风格与 BOM 都沿用原文：这份索引在上游是 CRLF，若按 LF 写回，
 * 每一行的结尾字节都会变，diff 会显示成「整份删除再新增」，
 * 看不出真正加了哪一条。
 */
export function mergeIndex(baseJson, entries) {
  const text = String(baseJson);
  const hasBom = text.startsWith('\uFEFF');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';

  const base = JSON.parse(hasBom ? text.slice(1) : text);
  const out = [...base];

  for (const raw of entries || []) {
    const e = normalizeEntry(raw);
    const at = out.findIndex((x) => x.id === e.id);
    if (at >= 0) out[at] = e;
    else out.push(e);
  }

  const body = JSON.stringify(out, null, 2).split('\n').join(eol);
  return `${hasBom ? '\uFEFF' : ''}${body}${eol}`;
}
