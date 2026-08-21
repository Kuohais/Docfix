const $ = (sel) => document.querySelector(sel);

const PANES = ['original', 'source', 'result', 'diff', 'panel'];
const LAYOUT_KEY = 'docfix-ui.layout.v3';

const state = {
  config: null,
  blogItems: [],
  currentFile: null,
  currentMeta: null,
  originalText: '',
  converted: false,
  placeholderCounts: {},
  dirty: false,
  previewTimer: null,
  visible: { original: true, source: false, result: false, diff: false, panel: true },
  findings: [],
  findingSummary: { error: 0, warn: 0, info: 0, total: 0 },
  activeFindingKey: null,
  changeItems: [],
  changeSummary: { high: 0, medium: 0, low: 0, total: 0, review: 0 },
  mergedChanges: {},
  diffRows: [],
  panelTab: 'findings',
  corpusReport: null,
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function setStatus(msg, isError = false) {
  const el = $('#status');
  el.textContent = msg;
  el.style.color = isError ? '#f87171' : '';
}

function markDirty(v = true) {
  state.dirty = v;
  $('#btnSave').disabled = !state.currentFile || !state.converted || !state.dirty;
}

function escapeAttr(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/* ---------- 窗口显隐与拖拽 ---------- */

const paneEl = (name) => document.querySelector(`.pane[data-pane="${name}"]`);
const visiblePanes = () => PANES.filter((p) => state.visible[p]).map(paneEl);

function layout() {
  for (const name of PANES) {
    paneEl(name).hidden = !state.visible[name];
    document
      .querySelector(`.pane-toggles [data-pane="${name}"]`)
      .classList.toggle('on', state.visible[name]);
  }

  const shown = visiblePanes();
  document.querySelectorAll('.splitter').forEach((s) => (s.hidden = true));
  shown.slice(0, -1).forEach((pane) => {
    const next = pane.nextElementSibling;
    if (next?.classList.contains('splitter')) next.hidden = false;
  });

  saveLayout();
}

function togglePane(name, on) {
  const next = on === undefined ? !state.visible[name] : on;

  if (next && (name === 'source' || name === 'result') && !state.converted && state.currentFile) {
    seedFromOriginal();
  }
  if (next && name === 'diff' && !state.diffRows.length && state.converted) {
    rebuildDiff();
  }

  state.visible[name] = next;
  layout();
  if (next) refreshResult();
}

function saveLayout() {
  const widths = {};
  for (const name of PANES) {
    const g = paneEl(name).style.flexGrow;
    if (g) widths[name] = g;
  }
  localStorage.setItem(
    LAYOUT_KEY,
    JSON.stringify({ widths, panelTab: state.panelTab, visible: state.visible })
  );
}

function restoreLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}');
    for (const [name, grow] of Object.entries(saved.widths || {})) {
      const el = paneEl(name);
      if (el) {
        el.style.flexGrow = grow;
        el.style.flexBasis = '0';
      }
    }
    if (
      saved.panelTab === 'fields' ||
      saved.panelTab === 'findings' ||
      saved.panelTab === 'changes' ||
      saved.panelTab === 'corpus'
    ) {
      state.panelTab = saved.panelTab;
    }
  } catch {
    /* 布局损坏时用默认值 */
  }
}

function initSplitters() {
  document.querySelectorAll('.splitter').forEach((splitter) => {
    splitter.addEventListener('pointerdown', (e) => {
      const shown = visiblePanes();
      const left = splitter.previousElementSibling;
      const idx = shown.indexOf(left);
      const right = shown[idx + 1];
      if (!left || !right) return;

      const sizes = shown.map((p) => p.offsetWidth);
      shown.forEach((p, i) => {
        p.style.flexBasis = '0';
        p.style.flexGrow = String(sizes[i]);
      });

      const startX = e.clientX;
      const leftW = left.offsetWidth;
      const rightW = right.offsetWidth;
      const MIN = 140;

      splitter.setPointerCapture(e.pointerId);
      splitter.classList.add('dragging');
      document.body.classList.add('resizing');

      const onMove = (ev) => {
        const dx = Math.max(MIN - leftW, Math.min(rightW - MIN, ev.clientX - startX));
        left.style.flexGrow = String(leftW + dx);
        right.style.flexGrow = String(rightW - dx);
      };
      const onUp = () => {
        splitter.removeEventListener('pointermove', onMove);
        splitter.removeEventListener('pointerup', onUp);
        splitter.classList.remove('dragging');
        document.body.classList.remove('resizing');
        saveLayout();
      };
      splitter.addEventListener('pointermove', onMove);
      splitter.addEventListener('pointerup', onUp);
    });

    splitter.addEventListener('dblclick', () => {
      visiblePanes().forEach((p) => {
        p.style.flexGrow = '';
        p.style.flexBasis = '';
      });
      saveLayout();
    });
  });
}

/* ---------- 渲染 ---------- */

function render(el, md) {
  try {
    el.innerHTML = window.miniMarkdown.parse(md || '');
  } catch (e) {
    el.innerHTML = `<p style="color:#f87171">预览渲染失败: ${e.message}</p>`;
  }
}

function refreshResult() {
  render($('#resultView'), $('#source').value);
}

function scheduleResult() {
  clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(() => {
    refreshResult();
    syncSourceGutter();
  }, 180);
}

function seedFromOriginal() {
  $('#source').value = state.originalText;
  $('#sourceSub').textContent = '尚未转换（原文副本）';
  refreshPlaceholderCounts();
  syncSourceGutter();
}

function syncSourceGutter() {
  const ta = $('#source');
  const gutter = $('#sourceGutter');
  const text = ta.value;
  const n = text ? text.split('\n').length : 1;
  const hitLines = new Map();
  for (const f of state.findings) {
    if (!f.line) continue;
    const prev = hitLines.get(f.line);
    if (!prev || f.severity === 'error' || (f.severity === 'warn' && prev !== 'error')) {
      hitLines.set(f.line, f.severity);
    }
  }
  const parts = [];
  for (let i = 1; i <= n; i++) {
    const sev = hitLines.get(i);
    const cls = sev === 'error' ? 'hit hit-error' : sev ? 'hit' : '';
    parts.push(`<span class="${cls}">${i}</span>`);
  }
  gutter.innerHTML = parts.join('');
  gutter.scrollTop = ta.scrollTop;
}

/* ---------- 面板 Tab ---------- */

function setPanelTab(name) {
  state.panelTab = name;
  document.querySelectorAll('.panel-tabs .tab').forEach((btn) => {
    btn.classList.toggle('on', btn.dataset.tab === name);
  });
  document.querySelectorAll('[data-tab-pane]').forEach((pane) => {
    pane.classList.toggle('on', pane.dataset.tabPane === name);
  });
  // 提交面板的数据依赖 git 状态，每次打开都重新读一次
  if (name === 'publish') loadPublishStatus();
  saveLayout();
}

/* ---------- 改动置信度 ---------- */

/** 与 tools/docfix/lib/confidence.mjs 的 classifyDiffRow 对齐（前端无 bundler，就地一份）。 */
function classifyDiffRow(row, changes = {}) {
  if (!row || row.type === 'same') return null;
  if (row.wsOnly) return 'high';
  const t = row.text || '';
  const has = (id) => (changes[id] || 0) > 0;
  if (!t.trim()) return 'high';
  if (/^\s{0,3}#{1,6}\s/.test(t)) return has('heading-relevel') ? 'medium' : 'high';
  if (/^\s*```/.test(t)) {
    if (has('fence-extend') || has('fence-repair') || has('fence-wrap')) return 'medium';
    return 'high';
  }
  if (has('fence-extend') && (/^\s*[\[{}"'\\]/.test(t) || /\\["']/.test(t) || /^\s*[}\]],?/.test(t))) {
    return 'medium';
  }
  if (has('fence-wrap') && (/^\s{2,}\S/.test(t) || /\\\s*$/.test(t) || /^\s*-{1,2}[A-Za-z]/.test(t))) {
    return 'medium';
  }
  if (has('fence-wrap') || has('fence-extend') || has('fence-repair') || has('heading-relevel')) {
    return 'medium';
  }
  return 'high';
}

function renderChangeBadges() {
  const box = $('#changeBadges');
  const s = state.changeSummary || {};
  if (!state.converted || !s.total) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  const parts = [];
  if (s.review) parts.push(`<span class="badge conf-review">需审阅 ${s.review}</span>`);
  if (s.high) parts.push(`<span class="badge conf-high">${s.high} high</span>`);
  if (s.medium) parts.push(`<span class="badge conf-medium">${s.medium} medium</span>`);
  if (s.low) parts.push(`<span class="badge conf-low">${s.low} low</span>`);
  box.innerHTML = parts.join('');
}

function renderChanges() {
  const box = $('#changesList');
  const countEl = $('#tabChangeCount');
  const filter = $('#changeConfidenceFilter')?.value || 'review';
  const items = state.changeItems || [];
  const reviewN = items.filter((c) => c.confidence === 'medium' || c.confidence === 'low').length;

  countEl.textContent = String(reviewN || items.length);
  countEl.classList.toggle('has', reviewN > 0);
  renderChangeBadges();

  if (!state.converted) {
    box.innerHTML =
      '<div class="finding-empty" style="background:#152238;border-color:#1e3a8a;color:#93c5fd">转换后这里列出改动类型与置信度</div>';
    return;
  }
  if (!items.length) {
    box.innerHTML = '<div class="finding-empty">本次转换无改动</div>';
    return;
  }

  const filtered = items.filter((c) => {
    if (filter === 'all') return true;
    if (filter === 'review') return c.confidence === 'medium' || c.confidence === 'low';
    return c.confidence === filter;
  });

  if (!filtered.length) {
    box.innerHTML =
      '<div class="finding-empty" style="background:#152238;border-color:#1e3a8a;color:#93c5fd">当前筛选下无改动（可切到「全部置信度」）</div>';
    return;
  }

  box.innerHTML = filtered
    .map((c) => {
      const src = c.source === 'rule' ? '规则' : '结构';
      return `<div class="finding conf-${c.confidence}">
        <div class="finding-top">
          <span class="finding-sev">${c.confidence}</span>
          <span class="finding-label">${escapeHtml(c.label || c.id)}</span>
          <span class="finding-line">×${c.count}</span>
        </div>
        <div class="finding-text">${escapeHtml(c.id)} · ${src}</div>
        ${c.hint ? `<div class="finding-hint">${escapeHtml(c.hint)}</div>` : ''}
      </div>`;
    })
    .join('');
}

/* ---------- 语料扫描 ---------- */

/** 文章标题，取不到就退回文件名（语料文件名是不可读的 ID）。 */
function fileLabel(file) {
  const item = (state.blogItems || []).find((b) => b.file === file);
  return item?.title?.trim() || file;
}

const CORPUS_FILES_SHOWN = 6;

/** 把问题类命中的文章渲染成可点击的按钮，点了直接打开那篇。 */
function renderCorpusFiles(files) {
  if (!files.length) return '';
  const chips = files
    .slice(0, CORPUS_FILES_SHOWN)
    .map(
      (f) =>
        `<button type="button" class="corpus-file" data-open-file="${escapeAttr(f)}" title="${escapeAttr(f)}">${escapeHtml(fileLabel(f))}</button>`
    )
    .join('');
  const rest = files.length - CORPUS_FILES_SHOWN;
  return chips + (rest > 0 ? `<span class="corpus-more">还有 ${rest} 篇</span>` : '');
}

function renderCorpus() {
  const box = $('#corpusList');
  if (!box) return;
  const report = state.corpusReport;
  if (!report) {
    box.innerHTML =
      '<div class="finding-empty">按问题类聚合全库干跑结果。修某一类后重扫，看该类计数是否下降。扫描后点文章名可直接打开那篇。</div>';
    return;
  }
  const s = report.summary || {};
  const head = `<div class="finding-empty" style="background:#152238;border-color:#1e3a8a;color:#93c5fd">
    扫描 ${s.filesScanned || 0} 篇 · 会改写 ${s.filesChanged || 0} · 问题类 ${s.classCount || 0}
    · residual ${(report.byClass || []).filter((c) => c.kind === 'residual').length}
    · 可疑行 ${s.suspectLines || 0}（只提示）
  </div>`;
  const rows = (report.byClass || [])
    .slice(0, 80)
    .map((c) => {
      const sample = (c.samples && c.samples[0]) || {};
      const bit = sample.text || sample.note || '';
      const sev = c.kind === 'residual' ? 'low' : c.kind === 'finding' || c.kind === 'suspect' ? 'medium' : 'high';
      return `<div class="finding conf-${sev}">
        <div class="finding-top">
          <span class="finding-sev">${escapeHtml(c.kind)}</span>
          <span class="finding-label">${escapeHtml(c.id)}</span>
          <span class="finding-line">${c.count}× / ${c.fileCount}篇</span>
        </div>
        ${bit ? `<div class="finding-text">${escapeHtml(String(bit).slice(0, 100))}</div>` : ''}
        <div class="finding-hint corpus-files">${renderCorpusFiles(c.files || [])}</div>
      </div>`;
    })
    .join('');
  box.innerHTML = head + (rows || '<div class="finding-empty">无问题类</div>');
}

async function runCorpusScanUi() {
  const scope = $('#corpusScope')?.value || 'all';
  setStatus('语料扫描中…');
  const data = await api('/api/corpus-scan', {
    method: 'POST',
    body: JSON.stringify({ scope }),
  });
  state.corpusReport = data;
  renderCorpus();
  setPanelTab('corpus');
  togglePane('panel', true);
  setStatus(
    `语料扫描完成：${data.summary?.filesScanned || 0} 篇，${data.summary?.classCount || 0} 个问题类`
  );
}

/* ---------- Findings ---------- */

function findingKey(f, idx) {
  return `${f.id}:${f.line || 0}:${idx}`;
}

function renderFindingBadges() {
  const box = $('#findingBadges');
  const s = state.findingSummary || {};
  if (!state.currentFile || !s.total) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  const parts = [];
  if (s.error) parts.push(`<span class="badge sev-error">${s.error} error</span>`);
  if (s.warn) parts.push(`<span class="badge sev-warn">${s.warn} warn</span>`);
  if (s.info) parts.push(`<span class="badge sev-info">${s.info} info</span>`);
  box.innerHTML = parts.join('');
}

function renderFindings() {
  const box = $('#findingsList');
  const countEl = $('#tabFindingCount');
  const filter = $('#findingSeverityFilter').value;
  const items = state.findings || [];

  countEl.textContent = String(items.length);
  countEl.classList.toggle('has', items.some((f) => f.severity === 'error' || f.severity === 'warn'));

  renderFindingBadges();

  if (!state.currentFile) {
    box.innerHTML = '<div class="finding-empty" style="background:#2a2210;border-color:#854d0e;color:#fcd34d">请先在上方选择一篇文档</div>';
    return;
  }

  const filtered = items.filter((f) => {
    if (filter === 'error') return f.severity === 'error';
    if (filter === 'warn') return f.severity === 'error' || f.severity === 'warn';
    return true;
  });

  if (!filtered.length) {
    box.innerHTML =
      items.length === 0
        ? '<div class="finding-empty">未发现明显问题</div>'
        : '<div class="finding-empty" style="background:#152238;border-color:#1e3a8a;color:#93c5fd">当前筛选下无条目</div>';
    return;
  }

  box.innerHTML = filtered
    .map((f, idx) => {
      const key = findingKey(f, items.indexOf(f));
      const active = key === state.activeFindingKey ? ' active' : '';
      const line = f.line ? `<span class="finding-line">L${f.line}</span>` : '';
      const codeBadge = f.inCode ? '<span class="finding-sev" title="位于代码块内">code</span>' : '';
      const hint = f.hint ? `<div class="finding-hint">${escapeHtml(f.hint)}</div>` : '';
      return `<button type="button" class="finding sev-${f.severity}${active}" data-finding-idx="${items.indexOf(f)}" data-key="${escapeAttr(key)}">
        <div class="finding-top">
          <span class="finding-sev">${f.severity}</span>
          ${codeBadge}
          <span class="finding-label">${escapeHtml(f.label)}</span>
          ${line}
        </div>
        <div class="finding-text">${escapeHtml(f.text || '')}</div>
        ${hint}
      </button>`;
    })
    .join('');
}

function jumpToSourceLine(line) {
  if (!line) return;
  if (!$('#source').value && state.originalText) seedFromOriginal();
  togglePane('source', true);
  const ta = $('#source');
  const lines = ta.value.split('\n');
  let start = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1;
  const end = start + (lines[line - 1]?.length || 0);
  ta.focus();
  ta.setSelectionRange(start, Math.max(start, end));

  const style = getComputedStyle(ta);
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.55;
  const pad = parseFloat(style.paddingTop) || 0;
  ta.scrollTop = Math.max(0, pad + (line - 1) * lineHeight - ta.clientHeight / 3);
  syncSourceGutter();
}

function activateFinding(idx) {
  const f = state.findings[idx];
  if (!f) return;
  state.activeFindingKey = findingKey(f, idx);
  renderFindings();
  if (f.line) {
    jumpToSourceLine(f.line);
    highlightDiffLine(f.line);
  } else {
    setStatus(`${f.label}：${f.text || f.hint || '无具体行号'}`);
  }
}

async function scanFindings() {
  if (!state.currentFile) return;
  const content = currentText();
  const data = await api('/api/scan', {
    method: 'POST',
    body: JSON.stringify({ content }),
  });
  state.findings = data.findingItems || [];
  state.findingSummary = data.findingSummary || { error: 0, warn: 0, info: 0, total: 0 };
  renderFindings();
  syncSourceGutter();
}

/* ---------- Diff：公共前后缀 + 中段 LCS（文档规模足够） ---------- */

function lineDiffOps(a, b) {
  let a0 = 0;
  let b0 = 0;
  const a1 = a.length;
  const b1 = b.length;
  const prefix = [];
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) {
    prefix.push({ type: 'same', a: a0, b: b0 });
    a0++;
    b0++;
  }
  let aEnd = a1;
  let bEnd = b1;
  const suffix = [];
  while (aEnd > a0 && bEnd > b0 && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd--;
    bEnd--;
    suffix.push({ type: 'same', a: aEnd, b: bEnd });
  }
  suffix.reverse();

  const aa = a.slice(a0, aEnd);
  const bb = b.slice(b0, bEnd);
  const mid = aa.length + bb.length > 2500 ? coarseMiddle(aa, bb, a0, b0) : lcsMiddle(aa, bb, a0, b0);
  return [...prefix, ...mid, ...suffix];
}

function coarseMiddle(aa, bb, a0, b0) {
  const ops = [];
  const n = Math.max(aa.length, bb.length);
  for (let i = 0; i < n; i++) {
    if (i >= aa.length) ops.push({ type: 'add', b: b0 + i });
    else if (i >= bb.length) ops.push({ type: 'del', a: a0 + i });
    else if (aa[i] === bb[i]) ops.push({ type: 'same', a: a0 + i, b: b0 + i });
    else {
      ops.push({ type: 'del', a: a0 + i });
      ops.push({ type: 'add', b: b0 + i });
    }
  }
  return ops;
}

function lcsMiddle(aa, bb, a0, b0) {
  const n = aa.length;
  const m = bb.length;
  if (!n && !m) return [];
  if (!n) return bb.map((_, i) => ({ type: 'add', b: b0 + i }));
  if (!m) return aa.map((_, i) => ({ type: 'del', a: a0 + i }));

  // dp[i][j] = LCS length of aa[0..i) and bb[0..j)
  const dp = Array.from({ length: n + 1 }, () => new Int16Array(m + 1));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] =
        aa[i - 1] === bb[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }

  const ops = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && aa[i - 1] === bb[j - 1]) {
      ops.push({ type: 'same', a: a0 + i - 1, b: b0 + j - 1 });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      ops.push({ type: 'add', b: b0 + j - 1 });
      j--;
    } else {
      ops.push({ type: 'del', a: a0 + i - 1 });
      i--;
    }
  }
  ops.reverse();
  return ops;
}

function buildDiffRows(before, after) {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  const ops = lineDiffOps(a, b);
  const rows = [];
  for (const op of ops) {
    if (op.type === 'same') {
      rows.push({
        type: 'same',
        aLine: op.a + 1,
        bLine: op.b + 1,
        text: a[op.a],
        wsOnly: false,
      });
    } else if (op.type === 'del') {
      rows.push({ type: 'del', aLine: op.a + 1, bLine: null, text: a[op.a], wsOnly: false });
    } else {
      rows.push({ type: 'add', aLine: null, bLine: op.b + 1, text: b[op.b], wsOnly: false });
    }
  }

  for (let i = 0; i < rows.length - 1; i++) {
    const x = rows[i];
    const y = rows[i + 1];
    if (x.type === 'del' && y.type === 'add') {
      const nx = x.text.replace(/\s+/g, ' ').trim();
      const ny = y.text.replace(/\s+/g, ' ').trim();
      if (nx === ny) {
        x.wsOnly = true;
        y.wsOnly = true;
      }
    }
  }
  return rows;
}

function rebuildDiff() {
  if (!state.converted) {
    state.diffRows = [];
    $('#diffView').innerHTML =
      '<div class="diff-empty">打开文档并执行「转换」后，这里显示原文 → 转换结果的行级差异。可用顶栏打开本窗口。</div>';
    $('#diffSub').textContent = '转换后显示';
    return;
  }
  state.diffRows = buildDiffRows(state.originalText, $('#source').value).map((r) => ({
    ...r,
    confidence: classifyDiffRow(r, state.mergedChanges),
  }));
  renderDiff();
}

function renderDiff() {
  const onlyChanged = $('#diffOnlyChanged').checked;
  const onlyReview = $('#diffOnlyReview')?.checked;
  const rows = state.diffRows;
  if (!rows.length) {
    $('#diffView').innerHTML = '<div class="diff-empty">无差异</div>';
    $('#diffSub').textContent = '无差异';
    return;
  }

  const changed = rows.filter((r) => r.type !== 'same');
  const add = changed.filter((r) => r.type === 'add').length;
  const del = changed.filter((r) => r.type === 'del').length;
  const ws = changed.filter((r) => r.wsOnly).length;
  const reviewRows = changed.filter((r) => r.confidence === 'medium' || r.confidence === 'low');
  $('#diffSub').textContent =
    `+${add} −${del}` +
    (ws ? `（${ws} 行空白）` : '') +
    (reviewRows.length ? ` · 需审阅 ${reviewRows.length} 行` : '');

  let show = onlyChanged ? rows.filter((r) => r.type !== 'same') : rows;
  if (onlyReview) {
    show = show.filter((r) => r.type === 'same' || r.confidence === 'medium' || r.confidence === 'low');
    if (onlyChanged) show = show.filter((r) => r.type !== 'same');
  }

  if (!show.length) {
    $('#diffView').innerHTML = onlyReview
      ? '<div class="diff-empty">没有 medium/low 相关 Diff 行。可取消「仅需审阅」，或查看侧栏「改动」Tab。</div>'
      : '<div class="diff-empty">勾选「仅改动」后无可见行（或与原文完全一致）。</div>';
    return;
  }

  $('#diffView').innerHTML = show
    .map((r) => {
      const mark = r.type === 'add' ? '+' : r.type === 'del' ? '−' : ' ';
      const confCls = r.confidence && r.type !== 'same' ? ` conf-${r.confidence}` : '';
      const cls = `diff-row ${r.type}${r.wsOnly ? ' ws' : ''}${confCls}`;
      const aLn = r.aLine != null ? r.aLine : '';
      const bLn = r.bLine != null ? r.bLine : '';
      const jump = r.bLine || r.aLine || '';
      const badge =
        r.confidence && r.type !== 'same' && r.confidence !== 'high'
          ? `<span class="diff-conf">${r.confidence}</span>`
          : '';
      return `<div class="${cls}" data-jump="${jump}">
        <span class="ln">${aLn}</span>
        <span class="ln">${bLn}</span>
        <span class="mark">${mark}</span>
        <span class="code">${escapeHtml(r.text)}${badge}</span>
      </div>`;
    })
    .join('');
}

function highlightDiffLine(line) {
  if (!state.visible.diff) return;
  const rows = $('#diffView').querySelectorAll('.diff-row');
  rows.forEach((el) => el.classList.remove('active'));
  for (const el of rows) {
    if (Number(el.dataset.jump) === line) {
      el.classList.add('active');
      el.scrollIntoView({ block: 'center' });
      break;
    }
  }
}

function diffLineCount(before, after) {
  const rows = buildDiffRows(before, after);
  let total = 0;
  let visible = 0;
  for (const r of rows) {
    if (r.type === 'same') continue;
    total++;
    if (!r.wsOnly) visible++;
  }
  return { total, visible };
}

/* ---------- 字段面板 ---------- */

function priorityKeys(categoryId) {
  const cfg = state.config?.categoryFields;
  if (!cfg) return new Set();
  return new Set(cfg.by_category?.[categoryId] || cfg.default || []);
}

function buildFieldForm(meta) {
  const form = $('#fieldForm');
  form.innerHTML = '';

  const assets = state.config?.assets;
  if (!assets) {
    form.innerHTML = '<p class="panel-hint">配置未加载</p>';
    return;
  }

  const labels = state.config.labels || {};
  const allKeys = assets.flexible || [];
  const pri = priorityKeys(meta?.category_id);
  const counts = state.placeholderCounts || {};
  const ordered = [...allKeys.filter((k) => pri.has(k)), ...allKeys.filter((k) => !pri.has(k))];

  for (const key of ordered) {
    const info = labels[key] || { label: key, hint: '', placeholder: '' };
    const n = counts[key] || 0;
    const badge = state.currentFile
      ? n > 0
        ? `<span class="ph-count hit">文中 ${n} 处</span>`
        : `<span class="ph-count miss">无占位符</span>`
      : '';

    const div = document.createElement('div');
    div.className = 'field-group' + (pri.has(key) ? ' priority' : '') + (n > 0 ? ' has-ph' : '');
    div.innerHTML = `
      <label for="f-${key}">${escapeAttr(info.label)} ${badge}</label>
      <div class="hint">${escapeAttr(info.hint || key)} · <code>{{${key}}}</code></div>
      <input id="f-${key}" name="${key}" type="text" placeholder="${escapeAttr(info.placeholder || '')}" />
    `;
    form.appendChild(div);
  }
}

function collectFields() {
  const fields = {};
  $('#fieldForm')
    .querySelectorAll('input[name]')
    .forEach((inp) => {
      if (inp.value.trim()) fields[inp.name] = inp.value.trim();
    });
  return fields;
}

function renderMeta(meta) {
  const box = $('#metaBadges');
  if (!meta) {
    box.innerHTML = '';
    return;
  }
  const vis =
    meta.visible === true || meta.visible === 'True'
      ? '<span class="badge visible">已发布</span>'
      : '<span class="badge draft">未发布</span>';
  box.innerHTML = `${vis}<span class="badge">${escapeAttr(meta.category || '未分类')}</span>`;
}

function currentText() {
  return $('#source').value || state.originalText;
}

function refreshPlaceholderCounts() {
  const content = currentText();
  const keys = state.config?.assets?.flexible || [];
  const counts = {};
  for (const k of keys) {
    const m = content.match(new RegExp(`\\{\\{${k}\\}\\}`, 'g'));
    counts[k] = m ? m.length : 0;
  }
  state.placeholderCounts = counts;

  for (const k of keys) {
    const group = document.querySelector(`#f-${CSS.escape(k)}`)?.closest('.field-group');
    const badge = group?.querySelector('.ph-count');
    if (!badge) continue;
    const n = counts[k];
    badge.textContent = n > 0 ? `文中 ${n} 处` : '无占位符';
    badge.className = 'ph-count ' + (n > 0 ? 'hit' : 'miss');
    group.classList.toggle('has-ph', n > 0);
  }
}

/* ---------- 文件操作 ---------- */

function populateFileSelect(filter = '') {
  const sel = $('#fileSelect');
  const q = filter.trim().toLowerCase();
  const current = state.currentFile;
  sel.innerHTML = '<option value="">选择文档…</option>';
  let n = 0;
  for (const item of state.blogItems) {
    const hay = `${item.title || ''} ${item.file} ${item.category || ''}`.toLowerCase();
    if (q && !hay.includes(q)) continue;
    const opt = document.createElement('option');
    opt.value = item.file;
    opt.textContent = `${item.visible ? '●' : '○'} ${item.title || item.file}`;
    sel.appendChild(opt);
    n++;
  }
  if (current) sel.value = current;
  setStatus(q ? `筛选到 ${n} 篇` : `已加载 ${state.blogItems.length} 篇文档索引`);
}

async function loadFileList() {
  const { items } = await api('/api/blogs');
  state.blogItems = items;
  populateFileSelect($('#fileFilter').value);
}

async function openFile(name) {
  const data = await api(`/api/file/${encodeURIComponent(name)}`);
  state.currentFile = name;
  state.currentMeta = data.meta;
  state.originalText = data.content;
  state.converted = false;
  state.placeholderCounts = data.placeholderCounts || {};
  state.findings = [];
  state.findingSummary = { error: 0, warn: 0, info: 0, total: 0 };
  state.changeItems = [];
  state.changeSummary = { high: 0, medium: 0, low: 0, total: 0, review: 0 };
  state.mergedChanges = {};
  state.activeFindingKey = null;
  state.diffRows = [];

  render($('#originalView'), data.content);
  $('#originalSub').textContent = name;
  $('#source').value = '';
  $('#sourceSub').textContent = '尚未转换';
  render($('#resultView'), '');
  $('#diffView').innerHTML =
    '<div class="diff-empty">打开文档并执行「转换」后，这里显示原文 → 转换结果的行级差异。可用顶栏打开本窗口。</div>';
  $('#diffSub').textContent = '转换后显示';
  syncSourceGutter();

  state.visible.original = true;
  state.visible.source = false;
  state.visible.result = false;
  state.visible.diff = false;
  state.visible.panel = true;
  layout();

  renderMeta(data.meta);
  buildFieldForm(data.meta);
  markDirty(false);

  $('#btnApply').disabled = false;
  $('#btnPostprocess').disabled = false;

  setPanelTab('findings');
  renderChanges();
  setStatus(`已打开 ${name} — 点「转换」或 Ctrl+Enter`);
  await scanFindings();
}

async function saveFile() {
  if (!state.currentFile || !state.converted) return;
  await api(`/api/file/${encodeURIComponent(state.currentFile)}`, {
    method: 'PUT',
    body: JSON.stringify({ content: $('#source').value }),
  });
  markDirty(false);
  setStatus(`已保存 ${state.currentFile}`);
}

async function applyFields() {
  const fields = collectFields();
  if (!Object.keys(fields).length) {
    setStatus('请至少填写一个字段', true);
    return;
  }
  if (!$('#source').value) seedFromOriginal();

  const result = await api('/api/apply-fields', {
    method: 'POST',
    body: JSON.stringify({ content: $('#source').value, fields }),
  });
  $('#source').value = result.text;
  state.converted = true;
  state.findings = result.findingItems || [];
  state.findingSummary = result.findingSummary || { error: 0, warn: 0, info: 0, total: 0 };
  togglePane('source', true);
  togglePane('result', true);
  scheduleResult();
  markDirty(true);
  renderFindings();
  refreshPlaceholderCounts();
  rebuildDiff();

  const n = (result.applied || []).length;
  setStatus(n ? `已应用 ${n} 个字段` : '未找到匹配的占位符 —— 请先在正文里写上 {{字段名}}');
}

async function postprocess() {
  const result = await api('/api/postprocess', {
    method: 'POST',
    body: JSON.stringify({ content: state.originalText }),
  });

  const fc = Object.values(result.fixChanges || {}).reduce((a, b) => a + b, 0);
  const rc = Object.values(result.ruleChanges || {}).reduce((a, b) => a + b, 0);

  $('#source').value = result.text;
  state.converted = true;
  state.findings = result.findingItems || [];
  state.findingSummary = result.findingSummary || { error: 0, warn: 0, info: 0, total: 0 };
  state.changeItems = result.changeItems || [];
  state.changeSummary = result.changeSummary || { high: 0, medium: 0, low: 0, total: 0, review: 0 };
  state.mergedChanges = { ...(result.fixChanges || {}), ...(result.ruleChanges || {}) };
  // 转换后默认只展示「转换后预览」；原文 / 源码 / Diff / 侧栏需点顶栏再打开
  state.visible.original = false;
  state.visible.source = false;
  state.visible.result = true;
  state.visible.diff = false;
  state.visible.panel = false;
  layout();
  refreshResult();
  markDirty(true);
  syncSourceGutter();
  rebuildDiff();

  const reviewN = state.changeSummary.review || 0;
  // 有需审阅改动时预选「改动」Tab；侧栏本身默认关闭，点开即可看到
  if (reviewN > 0) {
    setPanelTab('changes');
    if ($('#diffOnlyReview')) $('#diffOnlyReview').checked = true;
    renderDiff();
  } else {
    setPanelTab('findings');
    if ($('#diffOnlyReview')) $('#diffOnlyReview').checked = false;
  }
  renderFindings();
  renderChanges();
  refreshPlaceholderCounts();

  const changed = diffLineCount(state.originalText, result.text);
  $('#sourceSub').textContent = `${changed.total} 行有改动，其中 ${changed.visible} 行影响渲染`;

  const detail = Object.entries({ ...result.fixChanges, ...result.ruleChanges })
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${k}:${v}`)
    .join('  ');
  const sum = state.findingSummary;
  const findingHint = sum.total
    ? ` · 剩余问题 ${sum.error}e/${sum.warn}w/${sum.info}i`
    : ' · 无剩余问题';
  const reviewHint = reviewN ? ` · 需审阅 ${reviewN} 类改动` : ' · 无需额外审阅';
  setStatus(
    changed.visible === 0 && changed.total > 0
      ? `转换完成 — 改了 ${changed.total} 行（多为空白整理）${reviewHint}${findingHint}`
      : `转换完成 — 结构 ${fc} 处，规则 ${rc} 处${reviewHint}${findingHint}　${detail}`
  );
}

/* ---------- 事件绑定 ---------- */

function initEvents() {
  $('#fileSelect').addEventListener('change', async (e) => {
    const name = e.target.value;
    if (!name) return;
    if (state.dirty && !confirm('转换结果未保存，确定切换？')) {
      e.target.value = state.currentFile || '';
      return;
    }
    try {
      await openFile(name);
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  let filterTimer = null;
  $('#fileFilter').addEventListener('input', (e) => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => populateFileSelect(e.target.value), 120);
  });

  const source = $('#source');
  source.addEventListener('input', () => {
    state.converted = true;
    scheduleResult();
    markDirty(true);
  });
  source.addEventListener('scroll', () => {
    $('#sourceGutter').scrollTop = source.scrollTop;
  });

  document.querySelectorAll('.pane-toggles [data-pane]').forEach((btn) => {
    btn.addEventListener('click', () => togglePane(btn.dataset.pane));
  });
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => togglePane(btn.dataset.close, false));
  });

  document.querySelectorAll('.panel-tabs .tab').forEach((btn) => {
    btn.addEventListener('click', () => setPanelTab(btn.dataset.tab));
  });

  $('#findingSeverityFilter').addEventListener('change', renderFindings);
  $('#changeConfidenceFilter')?.addEventListener('change', renderChanges);
  $('#btnRescan').addEventListener('click', () =>
    scanFindings().catch((e) => setStatus(e.message, true))
  );
  $('#btnCorpusScan')?.addEventListener('click', () =>
    runCorpusScanUi().catch((e) => setStatus(e.message, true))
  );

  $('#corpusList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-file]');
    if (!btn) return;
    const name = btn.dataset.openFile;
    openFile(name)
      .then(() => {
        const sel = $('#fileSelect');
        if (sel) sel.value = name;
      })
      .catch((err) => setStatus(err.message, true));
  });

  $('#findingsList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-finding-idx]');
    if (!btn) return;
    activateFinding(Number(btn.dataset.findingIdx));
  });

  $('#diffOnlyChanged').addEventListener('change', renderDiff);
  $('#diffOnlyReview')?.addEventListener('change', renderDiff);
  $('#diffView').addEventListener('click', (e) => {
    const row = e.target.closest('.diff-row');
    if (!row?.dataset.jump) return;
    const line = Number(row.dataset.jump);
    if (line) jumpToSourceLine(line);
  });

  document.querySelector('[data-reload]').addEventListener('click', async () => {
    if (!state.currentFile) return;
    const data = await api(`/api/file/${encodeURIComponent(state.currentFile)}`);
    state.originalText = data.content;
    render($('#originalView'), data.content);
    setStatus('原文已重新载入');
    if (state.converted) rebuildDiff();
  });

  $('#btnSave').addEventListener('click', () => saveFile().catch((e) => setStatus(e.message, true)));
  $('#btnSaveToken').addEventListener('click', () => saveToken().catch((e) => setStatus(e.message, true)));
  $('#btnClearToken').addEventListener('click', () =>
    api('/api/publish/credentials', { method: 'DELETE' })
      .then(loadPublishStatus)
      .then(() => setStatus('token 已清除'))
      .catch((e) => setStatus(e.message, true))
  );
  $('#btnCheckAccess').addEventListener('click', () => checkAccess());
  $('#btnPublishRefresh').addEventListener('click', () => loadPublishStatus());
  $('#btnPublish').addEventListener('click', () => doPublish());

  $('#btnApply').addEventListener('click', () => applyFields().catch((e) => setStatus(e.message, true)));
  $('#btnPostprocess').addEventListener('click', () =>
    postprocess().catch((e) => setStatus(e.message, true))
  );

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (state.dirty) saveFile().catch((err) => setStatus(err.message, true));
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!$('#btnPostprocess').disabled) {
        postprocess().catch((err) => setStatus(err.message, true));
      }
    }
  });
}

/* ---------- 提交 PR ---------- */

function defaultBranchName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `docfix/${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

async function loadPublishStatus() {
  const repoEl = $('#publishRepo');
  const filesEl = $('#publishFiles');
  try {
    const s = await api('/api/publish/status');
    if (!s.ready) {
      repoEl.innerHTML = `<span style="color:#f87171">${escapeHtml(s.reason)}</span>`;
      filesEl.innerHTML = '';
      return;
    }

    repoEl.innerHTML = `
      <div><b>${escapeHtml(s.remote)}</b> · 默认分支 ${escapeHtml(s.defaultBranch)}</div>
      <div class="publish-sub">当前分支 ${escapeHtml(s.currentBranch)}${
        s.identity ? ' · ' + escapeHtml(s.identity) : ' · <span style="color:#fbbf24">未配置 git 提交身份</span>'
      }</div>`;

    $('#publishTokenState').textContent = s.hasToken ? '已配置' : '未配置';
    $('#publishTokenState').classList.toggle('on', !!s.hasToken);

    const KIND = {
      new: { tag: '新文章', cls: 'kind-new' },
      existing: { tag: '已有', cls: 'kind-existing' },
      'removed-upstream': { tag: '上游已删除', cls: 'kind-blocked' },
      unknown: { tag: '', cls: '' },
    };
    const row = (f, checked) => {
      const k = KIND[f.kind] || KIND.unknown;
      const blocked = f.kind === 'removed-upstream';
      return `<label class="publish-file ${blocked ? 'blocked' : ''}" ${
        blocked ? 'title="上游已删除这篇文章，多半是不对外公开的内容，不能重新提交"' : ''
      }>
        <input type="checkbox" data-publish-file="${escapeAttr(f.file)}" data-kind="${escapeAttr(f.kind)}"
          ${checked ? 'checked' : ''} ${blocked ? 'disabled' : ''} />
        <span class="publish-file-state">${escapeHtml(f.state || 'M')}</span>
        <span>${escapeHtml(f.kind === 'new' ? f.file : fileLabel(f.file))}</span>
        ${k.tag ? `<span class="publish-kind ${k.cls}">${k.tag}</span>` : ''}
      </label>`;
    };

    // 新文章排前面，上游已删除的沉底且不可勾选
    const order = { new: 0, existing: 1, unknown: 2, 'removed-upstream': 3 };
    const sorted = [...s.files].sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));
    filesEl.innerHTML = sorted.length
      ? sorted.map((f) => row(f, f.kind === 'new')).join('')
      : '<div class="finding-empty">没有改动的文章</div>';

    filesEl.querySelectorAll('[data-publish-file]').forEach((el) =>
      el.addEventListener('change', syncEntries)
    );
    syncEntries();

    if (!$('#publishBranch').value) $('#publishBranch').value = defaultBranchName();
  } catch (e) {
    repoEl.innerHTML = `<span style="color:#f87171">${escapeHtml(e.message)}</span>`;
  }
}

async function saveToken() {
  const input = $('#publishToken');
  const token = input.value.trim();
  if (!token) return setStatus('请先填入 token', true);
  await api('/api/publish/credentials', { method: 'POST', body: JSON.stringify({ token }) });
  input.value = '';
  setStatus('token 已保存到仓库之外');
  await loadPublishStatus();
}

/** 勾选的新文章各自对应一行索引信息，勾选变化时增删对应行（已填内容保留） */
function syncEntries() {
  const section = $('#publishEntriesSection');
  const host = $('#publishEntries');
  const fresh = [...document.querySelectorAll('[data-publish-file]:checked')]
    .filter((el) => el.dataset.kind === 'new')
    .map((el) => el.dataset.publishFile);

  section.hidden = fresh.length === 0;
  $('#publishEntryHint').textContent = fresh.length ? `${fresh.length} 篇新文章` : '';

  const kept = new Map(
    [...host.querySelectorAll('[data-entry-id]')].map((el) => [el.dataset.entryId, el])
  );

  host.innerHTML = '';
  for (const file of fresh) {
    const id = file.replace(/\.md$/i, '');
    if (kept.has(id)) {
      host.appendChild(kept.get(id));
      continue;
    }
    const box = document.createElement('div');
    box.className = 'publish-entry';
    box.dataset.entryId = id;
    box.innerHTML = `
      <div class="publish-entry-head">${escapeHtml(file)}</div>
      <input type="text" data-entry-field="title" placeholder="标题（必填）" />
      <input type="text" data-entry-field="category" placeholder="分类（必填，如 模型部署）" />
      <input type="text" data-entry-field="tags" placeholder="标签，逗号分隔（如 x86_64,vLLM）" />
      <label class="publish-entry-visible">
        <input type="checkbox" data-entry-field="visible" checked /> 对外可见
      </label>`;
    host.appendChild(box);
  }
}

function collectEntries() {
  return [...document.querySelectorAll('[data-entry-id]')].map((box) => {
    const val = (name) => box.querySelector(`[data-entry-field="${name}"]`);
    return {
      id: box.dataset.entryId,
      title: val('title').value.trim(),
      category: val('category').value.trim(),
      tags: val('tags').value,
      visible: val('visible').checked,
    };
  });
}

async function checkAccess() {
  const out = $('#publishResult');
  out.innerHTML = '<div class="publish-sub">查询中…</div>';
  try {
    const a = await api('/api/publish/access');
    if (!a.ok) {
      out.innerHTML = `<div class="publish-err">${escapeHtml(a.reason)}</div>`;
      return;
    }
    const verdict = a.canPush
      ? '可以直接提交到上游'
      : a.fork
      ? `没有上游写权限，将通过 ${a.fork} 提交`
      : '没有上游写权限，名下也没有 fork：请确认 token 勾了 repo 权限，或先到上游仓库点 Fork';
    out.innerHTML = `<div class="${a.canPush || a.fork ? 'publish-ok' : 'publish-err'}">
        登录身份 ${escapeHtml(a.login)}
        <div class="publish-sub">${escapeHtml(verdict)}</div>
      </div>`;
  } catch (e) {
    out.innerHTML = `<div class="publish-err">${escapeHtml(e.message)}</div>`;
  }
}

async function doPublish() {
  const btn = $('#btnPublish');
  const out = $('#publishResult');
  const files = [...document.querySelectorAll('[data-publish-file]:checked')].map(
    (el) => el.dataset.publishFile
  );
  const branch = $('#publishBranch').value.trim();
  const title = $('#publishTitle').value.trim();

  if (!title) return setStatus('请填写 PR 标题', true);

  btn.disabled = true;
  out.innerHTML = '<div class="publish-sub">提交中…</div>';
  try {
    const r = await api('/api/publish', {
      method: 'POST',
      body: JSON.stringify({
        branch,
        title,
        body: $('#publishBody').value,
        files,
        entries: collectEntries(),
      }),
    });
    const via = r.mode === 'direct' ? '直接提交到上游' : '通过你的 fork 提交';
    out.innerHTML = `<div class="publish-ok">
        已创建 PR #${r.number}（${escapeHtml(via)}）：
        <a href="${escapeAttr(r.url)}" target="_blank" rel="noreferrer">${escapeHtml(r.url)}</a>
        <div class="publish-sub">${r.steps.map(escapeHtml).join(' · ')}</div>
      </div>`;
    setStatus(`PR #${r.number} 已创建`);
    $('#publishBranch').value = '';
    await loadPublishStatus();
  } catch (e) {
    out.innerHTML = `<div class="publish-err">${escapeHtml(e.message)}</div>`;
    setStatus('提交失败', true);
  } finally {
    btn.disabled = false;
  }
}

async function boot() {
  try {
    restoreLayout();
    setPanelTab(state.panelTab);
    layout();
    initSplitters();
    state.config = await api('/api/config');
    buildFieldForm(null);
    renderFindings();
    renderChanges();
    await loadFileList();
    initEvents();
    setStatus('就绪 · 快捷键：Ctrl+Enter 转换 · Ctrl+S 保存');
  } catch (e) {
    setStatus('启动失败: ' + e.message, true);
    $('#fieldForm').innerHTML = `<p class="panel-hint" style="color:#f87171">${e.message}</p>`;
  }
}

boot();
