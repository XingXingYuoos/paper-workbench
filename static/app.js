/* Paper Workbench Desktop · Apple Liquid Glass × Three-Pane Studio + Rebuttal + MCP */
(function () {
  'use strict';

  const REV_STATUS_META = {
    pending: { label: '待审核', cls: 'status-pending' },
    approved: { label: '已确认', cls: 'status-approved' },
    needs_work: { label: '需再改', cls: 'status-needs_work' },
    pushed: { label: '已推送', cls: 'status-pushed' },
    unchanged: { label: '原稿', cls: 'status-unchanged' },
  };

  const CHG_LABEL = {
    keep: { text: '保留', cls: 'chg-keep' },
    add: { text: '新增', cls: 'chg-add' },
    replace: { text: '替换', cls: 'chg-replace' },
    remove: { text: '删除', cls: 'chg-remove' },
  };

  const REB_SECTIONS = {
    S: '论文概述', P: '优点', W: '不足 (Weakness)', Q: '审稿人问题', J: '推荐理由',
    F: '回复重点', C: '引用文献', O: '评审概述', A: '改进建议', M: '细节问题',
    R: '参考文献', T: '论文标题', N: '阶段通知',
  };
  const REB_ISSUE_SECTIONS = new Set(['W', 'Q', 'F', 'A', 'M']);
  const REB_STATUS_LABEL = { todo: '未开始', writing: '写作中', done: '已完成' };

  const ICON_LOCK_CLOSED = '<svg class="icon icon-xs" viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="9" width="11" height="7.5" rx="2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/></svg>';
  const ICON_LOCK_OPEN = '<svg class="icon icon-xs" viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="9" width="11" height="7.5" rx="2"/><path d="M7 9V6.5a3 3 0 0 1 5.7-1.2"/></svg>';
  const ICON_EDIT = '<svg class="icon icon-xs" viewBox="0 0 20 20" aria-hidden="true"><path d="M13.5 3.5a2.1 2.1 0 0 1 3 3L7 16l-3.5 1 1-3.5Z"/></svg>';
  const ICON_CHECK = '<svg class="icon icon-xs" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5 8.2 14.2 15.8 6.4"/></svg>';
  const ICON_LINK = '<svg class="icon icon-xs" viewBox="0 0 20 20" aria-hidden="true"><path d="M8.5 11.5 11.5 8.5M7 13l-1.5 1.5a2.8 2.8 0 0 1-4-4L3 9m10-2 1.5-1.5a2.8 2.8 0 0 1 4 4L17 11"/></svg>';

  function readPref(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }
  function savePref(key, val) {
    try { localStorage.setItem(key, String(val)); } catch (_) {}
  }

  const app = {
    mode: 'revision',
    theme: ['light', 'warm', 'dark'].includes(readPref('pw:theme', 'light')) ? readPref('pw:theme', 'light') : 'light',
    railCollapsed: readPref('pw:railCollapsedV2', '1') === '1',
    sidebarCollapsed: readPref('pw:sidebarCollapsedV2', '1') === '1',
    stageBarOpen: readPref('pw:stageBarOpen', '0') === '1',
    cmdOpen: false,
    cmdItems: [],
    cmdIndex: 0,
    selCtx: null,

    workspaces: { activeId: '', items: [], singleMode: false, workspacesRoot: '' },
    manuscript: null,
    revState: null,
    pushHistory: [],
    latex: { activeBackend: 'local', configured: true, current: {}, backends: {}, hasCachedPdf: false },

    activeSection: 'all',
    activeId: '',
    revFilter: 'all',
    revisionView: readPref('pw:revisionView', 'editor') === 'translate' ? 'translate' : 'editor', // editor (Overleaf A/B + PDF) | translate
    ovShowPaneA: readPref('pw:ovShowPaneA', '1') !== '0',
    ovShowDiff: readPref('pw:ovShowDiff', '1') !== '0',
    ovLang: readPref('pw:ovLang', 'zh') === 'en' ? 'en' : 'zh',
    ovFontMono: readPref('pw:ovFontMono', '1') !== '0',
    ovPdfMode: readPref('pw:ovPdfMode', 'live') === 'compiled' ? 'compiled' : 'live', // live | compiled
    ovPdfScope: readPref('pw:ovPdfScope', 'all') === 'current' ? 'current' : 'all', // all | current
    ovZoom: Math.min(140, Math.max(75, Number(readPref('pw:ovZoom', '100')) || 100)),
    ovNoteOpen: false,
    ovWidths: (() => {
      try {
        const parsed = JSON.parse(readPref('pw:ovWidths', '[24,36,40]'));
        if (Array.isArray(parsed) && parsed.length === 3) return parsed;
      } catch (_) {}
      return [24, 36, 40];
    })(),
    ovLiveTimer: null,
    ovCompiledLoadedKey: '',
    fullPaperMode: true,
    fpSubMode: 'translate',
    fpTransFilter: 'all', // all | pending | locked
    fpColMode: readPref('pw:fpColMode', 'tri'),
    fpLang: readPref('pw:fpLang', 'zh') === 'en' ? 'en' : 'zh',
    fpScrollObserver: null,
    fpTransDiffMap: {}, // itemId -> boolean (show diff vs orig_en in translate view)
    hubDirSearch: '',
    revLang: readPref('pw:revLang', 'both'),
    revView: readPref('pw:revView', 'tri'), // tri | inline | side | stacked
    finalMode: { zh: 'preview', en: 'preview' }, // preview | edit | vs-orig | vs-ai | vs-baseline
    syncScroll: readPref('pw:syncScroll', '1') !== '0',
    showStrike: false,
    showTint: true,
    cleanTex: true,
    origZhOpen: false,
    isComposingZh: false,
    revSearch: '',
    revSaveTimer: null,
    revPendingPatch: {},
    undoStack: { zh: {}, en: {} },
    paraCache: { zh: { orig: [], ai: [] }, en: { orig: [], ai: [] } },
    citeIndex: new Map(),
    labelIndex: new Map(),
    eqNumbers: new Map(),
    includedTex: {},

    rebData: null,
    rebState: null,
    rebCaps: { codex: false, limit: 1500, message: '' },
    rebSearch: '',
    rebSaveTimer: null,
    rebPollingJobs: new Set(),

    bridge: { revisionStatus: {}, byRevision: {} },
    skills: [],
    activeSkills: [],
    issues: [],
    pickerBackend: 'local',
    linkingPointId: '',
    texliteProjects: [],
    tlSelectedProj: null,
    hubTab: 'mine',
    renamingWsId: '',
    freshDismissed: false,
    showAllLocal: false,
    transPanelOpen: false,
    pendingWebTexContent: '',
    pendingWebTexFilename: '',
  };

  const $ = (id) => document.getElementById(id);

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const charCount = (str) => Array.from(String(str ?? '')).length;
  const nowIso = () => new Date().toISOString();

  function fileStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  }

  let toastTimer = null;
  let toastUndoHandler = null;
  function showToast(msg, ms = 2700, undoFn = null) {
    const el = $('toast');
    const msgEl = $('toast-msg');
    const undoBtn = $('toast-undo-btn');
    if (msgEl) msgEl.textContent = msg;
    else el.textContent = msg;
    toastUndoHandler = typeof undoFn === 'function' ? undoFn : null;
    if (undoBtn) undoBtn.hidden = !toastUndoHandler;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
      toastUndoHandler = null;
    }, toastUndoHandler ? Math.max(ms, 4200) : ms);
  }

  function setSaveStatus(state, text) {
    const el = $('save-status');
    el.dataset.state = state;
    el.textContent = text;
  }

  function downloadFile(filename, text, type = 'text/plain;charset=utf-8') {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
  }

  async function copyToClipboard(text, successMsg = '已复制到剪贴板') {
    if (!text) {
      showToast('当前没有可复制的内容');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
      return;
    } catch (_) {}
    $('manual-copy-text').value = text;
    $('manual-copy-dialog').showModal();
    $('manual-copy-text').focus();
    $('manual-copy-text').select();
  }

  const SLIDING_SEG_IDS = [
    'topbar-paper-tabs', 'top-read-seg', 'ov-lang-seg', 'ov-pdf-mode-seg', 'ov-pdf-scope-seg',
    'fp-col-seg', 'fp-lang-seg', 'fp-trans-filter-seg', 'theme-switcher-seg', 'mode-switcher',
    'view-segment', 'lang-segment', 'filter-segment',
    'zh-final-mode', 'en-final-mode',
    'reb-filter-control', 'reb-lang-control', 'reb-editor-mode-control',
  ];

  function syncSlidingThumb(container, instant = false) {
    if (!container) return;
    let thumb = container.querySelector(':scope > .seg-thumb');
    const firstInit = !thumb;
    if (!thumb) {
      container.classList.add('has-sliding-thumb', 'is-thumb-init');
      thumb = document.createElement('span');
      thumb.className = 'seg-thumb';
      thumb.setAttribute('aria-hidden', 'true');
      container.insertBefore(thumb, container.firstChild);
    } else if (instant) {
      container.classList.add('is-thumb-init');
    }
    const active = container.querySelector(':scope > button[aria-pressed="true"], :scope > button[aria-selected="true"]');
    if (!active || active.offsetWidth === 0 || container.offsetParent === null) {
      thumb.style.opacity = '0';
      return;
    }
    const x = active.offsetLeft;
    const w = active.offsetWidth;
    thumb.style.width = `${w}px`;
    thumb.style.transform = `translate3d(${x}px, 0, 0)`;
    thumb.style.opacity = '1';
    if (firstInit || instant) {
      void thumb.offsetWidth;
      requestAnimationFrame(() => container.classList.remove('is-thumb-init'));
    }
  }

  function syncAllSlidingThumbs(instant = false) {
    for (const id of SLIDING_SEG_IDS) {
      syncSlidingThumb($(id), instant);
    }
  }

  function applyTheme(theme, suppressTransition = true) {
    const t = ['light', 'warm', 'dark'].includes(theme) ? theme : 'light';
    app.theme = t;
    savePref('pw:theme', t);
    if (suppressTransition) document.documentElement.classList.add('theme-switching');
    document.documentElement.dataset.theme = t;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', t === 'dark' ? '#111113' : (t === 'warm' ? '#efeae0' : '#f3f3f6'));
    }
    updateSegment($('theme-switcher-seg'), 'themeChoice', t);
    if (hasDesktopHost()) {
      callDesktopHost('setTheme', { theme: t });
    }
    if (suppressTransition) {
      void document.documentElement.offsetHeight;
      requestAnimationFrame(() => document.documentElement.classList.remove('theme-switching'));
    }
  }

  function updateSegment(container, attr, value) {
    if (!container) return;
    for (const btn of container.querySelectorAll('button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset[attr] === value));
    }
    syncSlidingThumb(container);
  }

  // =========================================================================
  // NATIVE DESKTOP SHELL BRIDGE (WebView2 postMessage)
  // =========================================================================
  const desktopPending = new Map();
  let desktopSeq = 0;

  window.addEventListener('pw-desktop-reply', (ev) => {
    const detail = ev.detail || {};
    const cb = desktopPending.get(detail.id);
    if (cb) {
      desktopPending.delete(detail.id);
      cb(detail);
    }
  });

  function hasDesktopHost() {
    return Boolean(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function');
  }

  function callDesktopHost(action, payload = {}) {
    if (!hasDesktopHost()) return Promise.resolve({ ok: false, unsupported: true });
    return new Promise((resolve) => {
      const id = `pw_${++desktopSeq}_${Date.now()}`;
      desktopPending.set(id, resolve);
      window.chrome.webview.postMessage(JSON.stringify({ id, action, ...payload }));
      setTimeout(() => {
        if (desktopPending.has(id)) {
          desktopPending.delete(id);
          resolve({ ok: false, timeout: true });
        }
      }, 120000);
    });
  }

  // =========================================================================
  // NAVIGATION & GLOBAL TOPBAR
  // =========================================================================
  function applyShellState() {
    $('desktop-frame').classList.toggle('rail-collapsed', app.railCollapsed);
    $('rail-collapse-label').textContent = app.railCollapsed ? '展开目录' : '收起目录';
    const topRailBtn = $('btn-topbar-rail');
    if (topRailBtn) {
      topRailBtn.setAttribute('aria-pressed', String(!app.railCollapsed));
      topRailBtn.title = app.railCollapsed ? '展开左侧目录 (快捷键 \\)' : '收起左侧目录 (快捷键 \\)';
      $('topbar-rail-label').hidden = false;
    }

    const isEditor = app.mode === 'revision' && app.revisionView === 'editor';
    const isTrans = app.mode === 'revision' && app.revisionView === 'translate';
    $('app-shell').classList.toggle('is-fullpaper-mode', isTrans);
    $('ov-workbench').hidden = !isEditor;
    $('fullpaper-reader').hidden = !isTrans;
    $('workspace').hidden = true;

    const showStageBar = app.mode === 'revision' && app.stageBarOpen;
    $('stage-bar').hidden = !showStageBar;
    const stBtn = $('btn-toggle-stage-bar');
    if (stBtn) {
      stBtn.hidden = app.mode !== 'revision';
      stBtn.setAttribute('aria-pressed', String(app.stageBarOpen));
    }

    // Unified topbar 3-way mode pill (Overleaf Editor | Bilingual Translation | Rebuttal)
    const activeReadMode = app.mode === 'rebuttal'
      ? 'rebuttal'
      : (isTrans ? 'translate' : 'editor');
    updateSegment($('top-read-seg'), 'readMode', activeReadMode);
    updateSegment($('ov-lang-seg'), 'ovLang', app.ovLang);
    updateSegment($('ov-pdf-mode-seg'), 'pdfMode', app.ovPdfMode);
    updateSegment($('ov-pdf-scope-seg'), 'pdfScope', app.ovPdfScope);
    updateSegment($('fp-view-seg'), 'fpView', 'full');
    updateSegment($('fp-col-seg'), 'fpCol', app.fpColMode);
    updateSegment($('fp-lang-seg'), 'fpLang', app.fpLang);
    updateSegment($('fp-trans-filter-seg'), 'transFilter', app.fpTransFilter);
    $('fp-tog-clean-tex').setAttribute('aria-pressed', String(app.cleanTex));
    $('ov-tog-pane-a').setAttribute('aria-pressed', String(app.ovShowPaneA));
    $('ov-tog-diff').setAttribute('aria-pressed', String(app.ovShowDiff));

    $('ov-bar-controls').hidden = !isEditor;
    $('fp-tri-controls').hidden = true;
    $('fp-trans-controls').hidden = !isTrans;
    $('fp-shared-controls').hidden = app.mode !== 'revision';
    $('studio-overall-progress').hidden = true;
    $('btn-pdf').hidden = isEditor; // Right pane already embeds PDF directly in editor mode!

    $('fp-cols-head').hidden = true;
    $('fp-trans-cols-head').hidden = !isTrans;
    $('fp-sheet').dataset.cols = 'tri';
    $('fp-sheet').dataset.lang = app.fpLang;
    $('fp-sheet').dataset.fpMode = 'translate';

    // Apply Overleaf Pane A visibility & saved column widths
    const wb = $('ov-workbench');
    wb.classList.toggle('hide-pane-a', !app.ovShowPaneA);
    wb.style.setProperty('--ov-w-a', `${app.ovWidths[0]}fr`);
    wb.style.setProperty('--ov-w-b', `${app.ovWidths[1]}fr`);
    wb.style.setProperty('--ov-w-pdf', `${app.ovWidths[2]}fr`);
    $('ov-live-pdf-tools').hidden = app.ovPdfMode !== 'live';
    $('ov-live-pdf-view').hidden = app.ovPdfMode !== 'live';
    $('ov-compiled-pdf-view').hidden = app.ovPdfMode !== 'compiled';

    const wsEl = $('workspace');
    wsEl.classList.toggle('sidebar-collapsed', app.sidebarCollapsed);
    $('sidebar-toggle-label').textContent = app.sidebarCollapsed ? '展开目录' : '收起目录';

    $('zh-tri-stage').dataset.view = app.revView;
    $('en-tri-stage').dataset.view = app.revView;
    const singleLang = app.revLang !== 'both';
    $('zh-tri-stage').classList.toggle('is-single-lang', singleLang);
    $('en-tri-stage').classList.toggle('is-single-lang', singleLang);
    $('btn-jump-en').hidden = app.revLang !== 'both';
    $('btn-jump-zh').hidden = app.revLang !== 'both';

    updateSegment($('view-segment'), 'view', app.revView);
    updateSegment($('lang-segment'), 'lang', app.revLang);
    updateSegment($('theme-switcher-seg'), 'themeChoice', app.theme);
    $('tog-sync-scroll').setAttribute('aria-pressed', String(app.syncScroll));
    $('tog-sync-scroll').disabled = app.revView === 'stacked';
    $('btn-open-browser').hidden = !hasDesktopHost();
    requestAnimationFrame(() => syncAllSlidingThumbs(false));
  }

  function setAppMode(mode) {
    if (mode !== 'revision' && mode !== 'rebuttal') return;
    app.mode = mode;
    $('app-shell').dataset.mode = mode;
    $('view-revision').hidden = mode !== 'revision';
    $('view-rebuttal').hidden = mode !== 'rebuttal';
    $('rev-top-actions').hidden = mode !== 'revision';
    $('reb-top-actions').hidden = mode !== 'rebuttal';
    for (const btn of $('mode-switcher').querySelectorAll('[data-app-mode]')) {
      btn.setAttribute('aria-selected', String(btn.dataset.appMode === mode));
    }
    syncSlidingThumb($('mode-switcher'));
    applyShellState();
    if (mode === 'revision') renderRevisionAll();
    else renderRebuttalAll();
    savePref('pw:lastMode', mode);
  }

  function renderTopbarMeta() {
    const ms = app.manuscript || {};
    const brand = ms.brandName || 'Paper Workbench';
    const venue = ms.targetVenue || 'LaTeX Manuscript';
    const mark = ms.brandMark || brand.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'PW';
    document.title = `${brand} · Paper Workbench`;
    $('brand-mark').textContent = mark;
    $('rail-ws-name').textContent = brand;
    $('rail-ws-sub').textContent = app.workspaces?.singleMode ? '单工作区模式' : `${(app.workspaces?.items || []).length} 个工作区`;
    $('brand-name').textContent = '工作区';
    $('brand-venue').textContent = venue;

    // Render topbar instant paper tabs (18091 style)
    const wsItems = app.workspaces?.items || [];
    const realWs = wsItems.filter((w) => w.id !== 'demo-workspace');
    const shownTabs = realWs.length ? realWs : wsItems;
    const tabsEl = $('topbar-paper-tabs');
    if (tabsEl) {
      tabsEl.innerHTML = shownTabs.map((w) => {
        const shortName = (w.name || w.id).split('·')[0].trim();
        const shortVenue = (w.venue || '').replace(/IEEE Transactions on Cybernetics/i, 'IEEE TCYB').replace(/ACL 2027 Main.*/i, 'ACL Main').replace(/IEEE ICME 2027.*/i, 'ICME 2027').slice(0, 16);
        return `<button type="button" class="paper-tab" role="tab" data-top-ws="${escHtml(w.id)}" aria-selected="${String(Boolean(w.active))}" title="${escHtml(w.name)} (${escHtml(w.venue || '')})"><span class="paper-tab-dot"></span><span>${escHtml(shortName)}</span>${shortVenue ? `<span class="paper-tab-venue">${escHtml(shortVenue)}</span>` : ''}</button>`;
      }).join('');
      syncSlidingThumb(tabsEl, true);
    }
    renderHubDirectoryTree();

    const cur = app.latex?.current || {};
    const bName = cur.name || app.latex?.activeBackend || 'Local TeX';
    const projName = cur.activeProjectName || cur.mainFile || '';
    $('backend-label').textContent = projName ? `${bName} · ${projName}` : bName;
    $('backend-dot').classList.toggle('warn', !app.latex?.configured);

    const extLink = $('backend-open-link');
    if (cur.projectUrl) { extLink.href = cur.projectUrl; extLink.hidden = false; }
    else extLink.hidden = true;

    $('ws-count-badge').textContent = String((app.workspaces?.items || []).length || 1);
    $('skills-count-badge').textContent = String(app.activeSkills.length);
    const openIssues = app.issues.filter((i) => i.status !== 'resolved').length;
    const issBadge = $('issues-count-badge');
    issBadge.hidden = openIssues === 0;
    issBadge.textContent = String(openIssues);
  }

  // =========================================================================
  // HIERARCHICAL LOSSLESS DIFF ENGINE & UNIVERSAL LATEX RENDERER (KaTeX)
  // =========================================================================
  function mathPattern() {
    return /\\begin\{(?:figure\*?|table\*?|equation\*?|align\*?|gather\*?|multline\*?)\}[\s\S]*?\\end\{(?:figure\*?|table\*?|equation\*?|align\*?|gather\*?|multline\*?)\}|\\input\{[^}]+\}|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$(?!\$)(?:\\.|[^$\\\n])+\$/g;
  }

  function atomicDiffPattern() {
    const b2 = '(?:[^{}]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*';
    return new RegExp(
      '\\\\begin\\{(?:figure\\*?|table\\*?|equation\\*?|align\\*?|gather\\*?|multline\\*?)\\}[\\s\\S]*?\\\\end\\{(?:figure\\*?|table\\*?|equation\\*?|align\\*?|gather\\*?|multline\\*?)\\}' +
      '|\\\\input\\{[^}]+\\}' +
      `|\\\\(?:textbf|textit|emph|underline|textsc|mbox|section|subsection|subsubsection|paragraph)\\*?\\{${b2}\\}` +
      '|\\$\\$[\\s\\S]*?\\$\\$|\\\\\\[[\\s\\S]*?\\\\\\]|\\\\\\([\\s\\S]*?\\\\\\)|\\$(?!\\$)(?:\\\\.|[^$\\\\\\n])+\\$',
      'g'
    );
  }

  function readBalancedGroup(str, startIdx, openCh = '{', closeCh = '}') {
    let i = startIdx;
    while (i < str.length && /\s/.test(str[i])) i++;
    if (str[i] !== openCh) return null;
    let depth = 1;
    let j = i + 1;
    while (j < str.length && depth > 0) {
      if (str[j] === '\\' && j + 1 < str.length) { j += 2; continue; }
      if (str[j] === openCh) depth++;
      else if (str[j] === closeCh) depth--;
      j++;
    }
    if (depth !== 0) return null;
    return { content: str.slice(i + 1, j - 1), end: j };
  }

  function expandBalancedMacro(str, cmdName, argCount, replacer, optionalPrefixCount = 0) {
    const token = '\\' + cmdName;
    let out = str;
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      let res = '';
      let idx = 0;
      while (idx < out.length) {
        const hit = out.indexOf(token, idx);
        if (hit < 0) { res += out.slice(idx); break; }
        const after = hit + token.length;
        const nextCh = out[after] || '';
        if (/[A-Za-z@]/.test(nextCh)) {
          res += out.slice(idx, after);
          idx = after;
          continue;
        }
        let pos = after;
        if (out[pos] === '*') pos++;
        const optArgs = [];
        for (let k = 0; k < optionalPrefixCount; k++) {
          const g = readBalancedGroup(out, pos, '[', ']');
          if (!g) break;
          optArgs.push(g.content);
          pos = g.end;
        }
        const args = [];
        let ok = true;
        for (let k = 0; k < argCount; k++) {
          const g = readBalancedGroup(out, pos, '{', '}');
          if (!g) { ok = false; break; }
          args.push(g.content);
          pos = g.end;
        }
        if (!ok) {
          res += out.slice(idx, after);
          idx = after;
          continue;
        }
        res += out.slice(idx, hit) + replacer(args, optArgs);
        idx = pos;
        changed = true;
      }
      out = res;
      if (!changed) break;
    }
    return out;
  }

  function unwrapBalancedTwoColumn(str) {
    let out = str;
    let guard = 0;
    while (out.includes('\\twocolumn') && guard++ < 20) {
      const hit = out.indexOf('\\twocolumn');
      const g = readBalancedGroup(out, hit + 10, '[', ']');
      if (!g) break;
      let inner = g.content.trim();
      if (inner.startsWith('{') && inner.endsWith('}')) inner = inner.slice(1, -1).trim();
      // Wrap standalone tabular blocks cleanly inside table* without swallowing sibling figures
      if (/\\begin\{tabular/.test(inner) && !/\\begin\{table/.test(inner)) {
        inner = inner.replace(
          /((?:\\caption\{(?:[^{}]|\{[^{}]*\})*\}\s*(?:\\label\{[^}]*\}\s*)?)?\\begin\{(tabularx|tabular\*?)\}[\s\S]*?\\end\{\2\})/g,
          '\n\\begin{table*}[t]\n$1\n\\end{table*}\n'
        );
      }
      out = out.slice(0, hit) + `\n${inner}\n` + out.slice(g.end);
    }
    return out;
  }

  function preprocessDisplayLatex(raw, trimEdges = true) {
    let s = String(raw || '');
    // Unwrap \IfFileExists{file}{true}{false} -> true
    s = expandBalancedMacro(s, 'IfFileExists', 3, ([_f, yes]) => yes);
    s = expandBalancedMacro(s, 'mbox', 1, ([a]) => a);
    // Strip \makeatletter ... \makeatother helper macro declarations
    s = s.replace(/\\makeatletter[\s\S]*?\\makeatother/g, '');
    s = expandBalancedMacro(s, 'newcommand', 2, () => '', 1);
    s = expandBalancedMacro(s, 'renewcommand', 2, () => '', 1);
    // Convert \twocolumn[...] blocks into clean unwrapped sections/tables
    s = unwrapBalancedTwoColumn(s);
    // Wrap any standalone \begin{tabular*}/\begin{tabularx} (not inside table*) into table*
    if (/\\begin\{tabular/.test(s)) {
      const tblHold = [];
      s = s.replace(/\\begin\{table\*?\}[\s\S]*?\\end\{table\*?\}/g, (m) => {
        const idx = tblHold.length; tblHold.push(m); return `‹TBH_${idx}›`;
      });
      s = s.replace(/((?:\\caption\{(?:[^{}]|\{[^{}]*\})*\}\s*(?:\\label\{[^}]*\}\s*)?)?\\begin\{(tabularx|tabular\*?)\}[\s\S]*?\\end\{\2\})/g, '\n\\begin{table*}[t]\n$1\n\\end{table*}\n');
      s = s.replace(/‹TBH_(\d+)›/g, (_, idx) => tblHold[Number(idx)] || '');
    }
    // ALWAYS wrap any standalone \includegraphics{...} (not inside figure* or table*) into figure*!
    if (/\\includegraphics/.test(s)) {
      const fltHold = [];
      s = s.replace(/\\begin\{(?:figure\*?|table\*?)\}[\s\S]*?\\end\{(?:figure\*?|table\*?)\}/g, (m) => {
        const idx = fltHold.length; fltHold.push(m); return `‹FGH_${idx}›`;
      });
      s = s.replace(/\\includegraphics(?:\[[^\]]*\])?\{[^}]+\}(?:\s*\\caption\{(?:[^{}]|\{[^{}]*\})*\})?/g, (m) => `\n\\begin{figure*}[t]\n${m}\n\\end{figure*}\n`);
      s = s.replace(/‹FGH_(\d+)›/g, (_, idx) => fltHold[Number(idx)] || '');
    }
    // Strip list wrappers, spacing/layout boilerplate, and collapse redundant blank lines so zero empty highlight bars appear!
    s = s.replace(/\\(?:begin|end)\{(?:abstract|center|minipage|itemize|enumerate)\}(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, '');
    s = s.replace(/\{\\interlinepenalty=\d+\s*([\s\S]*?)\}/g, '$1');
    s = s.replace(/\\interlinepenalty=\d+\s*/g, '');
    s = s.replace(/\\(?:begingroup|endgroup|[A-Za-z]+Set(?:Fig|Table)Cap|selectfont|par|centering|noindent|clearpage|newpage|smallskip|medskip|bigskip|FloatBarrier|scriptsize|footnotesize|small|tiny|normalsize|large|Large|raggedright|raggedleft|nobreak)\b/g, '');
    s = s.replace(/\\def\\@captype\{[^}]*\}/g, '');
    s = s.replace(/\\fontsize\{[^}]*\}\{[^}]*\}/g, '');
    s = s.replace(/\\setlength\{[^}]*\}\{[^}]*\}/g, '');
    s = s.replace(/\\(?:vspace|hspace|label)\*?\{[^}]*\}/g, '');
    s = s.replace(/[ \t]+\n/g, '\n');
    s = s.replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n');
    s = s.replace(/\n+(?=[ \t]*\\item\b)/g, '\n');
    return trimEdges ? s.trim() : s;
  }

  function compressCitationNums(nums) {
    const uniq = [...new Set(nums)].sort((a, b) => a - b);
    if (!uniq.length) return '';
    const out = [];
    let s = uniq[0];
    let p = uniq[0];
    for (let i = 1; i <= uniq.length; i++) {
      const cur = uniq[i];
      if (cur === p + 1) { p = cur; continue; }
      if (p - s >= 2) out.push(`${s}–${p}`);
      else if (p === s + 1) out.push(`${s}, ${p}`);
      else out.push(`${s}`);
      s = cur; p = cur;
    }
    return `[${out.join(', ')}]`;
  }

  function buildManuscriptLatexIndex(manuscript) {
    const citeMap = new Map();
    const labelMap = new Map();
    const eqMap = new Map();
    let citeSeq = 0;
    let eqSeq = 0;
    let figSeq = 0;
    let tabSeq = 0;
    const citeRe = /\\(?:citep|citet|citeyearpar|cite)\{([^}]*)\}/g;
    const eqRe = /\\begin\{(?:equation|align|gather|multline)\}[\s\S]*?\\end\{(?:equation|align|gather|multline)\}/g;
    const figRe = /\\begin\{figure\*?\}[\s\S]*?\\end\{figure\*?\}/g;
    const tabRe = /\\begin\{table\*?\}[\s\S]*?\\end\{table\*?\}/g;
    const secRe = /\\(?:sub)*section\*?\{([^}]+)\}(?:\s*\\label\{([^}]+)\})?/g;

    for (const it of (manuscript?.items || [])) {
      for (const txt of [it.rev_en || '', it.orig_en || '', it.rev_zh || '', it.orig_zh || '']) {
        if (!txt) continue;
        let m;
        citeRe.lastIndex = 0;
        while ((m = citeRe.exec(txt)) !== null) {
          for (const rawKey of m[1].split(',')) {
            const k = rawKey.trim();
            if (k && !citeMap.has(k)) citeMap.set(k, ++citeSeq);
          }
        }
      }
      const primary = it.rev_en || it.orig_en || '';
      let m;
      eqRe.lastIndex = 0;
      while ((m = eqRe.exec(primary)) !== null) {
        if (!eqMap.has(m[0])) eqMap.set(m[0], ++eqSeq);
        const lb = (m[0].match(/\\label\{([^}]+)\}/) || [])[1];
        if (lb && !labelMap.has(lb)) labelMap.set(lb, `(${eqMap.get(m[0])})`);
      }
      figRe.lastIndex = 0;
      while ((m = figRe.exec(primary)) !== null) {
        figSeq++;
        const lb = (m[0].match(/\\label\{([^}]+)\}/) || [])[1];
        if (lb && !labelMap.has(lb)) labelMap.set(lb, `Fig. ${figSeq}`);
      }
      tabRe.lastIndex = 0;
      while ((m = tabRe.exec(primary)) !== null) {
        tabSeq++;
        const lb = (m[0].match(/\\label\{([^}]+)\}/) || [])[1];
        if (lb && !labelMap.has(lb)) labelMap.set(lb, `Table ${tabSeq}`);
      }
      secRe.lastIndex = 0;
      while ((m = secRe.exec(primary)) !== null) {
        if (m[2] && !labelMap.has(m[2])) labelMap.set(m[2], it.code || m[1]);
      }
    }
    app.citeIndex = citeMap;
    app.labelIndex = labelMap;
    app.eqNumbers = eqMap;
  }

  function tokenizePlain(text, isEn) {
    if (!text) return [];
    if (isEn) {
      const re = /\\setlength\{\\[A-Za-z]+\}\{[^{}]*\}|\\(?:citep|citet|citeyearpar|cite|eqref|[Cc]?ref|label|section|subsection|subsubsection|paragraph|textit|textbf|emph|texttt)\*?\{[^{}]*\}|\\(?:begin|end)\{(?:itemize|enumerate)\}|\\item\b|\\[%&_]|\\[A-Za-z]+|---|--|\s+|[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]/g;
      return text.match(re) || [];
    }
    const re = /\\setlength\{\\[A-Za-z]+\}\{[^{}]*\}|\\(?:citep|citet|citeyearpar|cite|eqref|[Cc]?ref|label|section|subsection|subsubsection|paragraph|textit|textbf|emph|texttt)\*?\{[^{}]*\}|\\(?:begin|end)\{(?:itemize|enumerate)\}|\\item\b|\\[%&_]|\\[A-Za-z]+|---|--|[A-Za-z0-9]+(?:[.,\-–—/][A-Za-z0-9]+)*|\s+|[\u4e00-\u9fff]|[^\s\u4e00-\u9fffA-Za-z0-9]/g;
    return text.match(re) || [];
  }

  function tokenize(text, isEn) {
    if (!text) return [];
    const tokens = [];
    const re = atomicDiffPattern();
    let last = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      if (match.index > last) tokens.push(...tokenizePlain(text.slice(last, match.index), isEn));
      tokens.push(match[0]);
      last = re.lastIndex;
    }
    if (last < text.length) tokens.push(...tokenizePlain(text.slice(last), isEn));
    return tokens;
  }

  function diffTokens(a, b) {
    let prefix = 0;
    const minLen = Math.min(a.length, b.length);
    while (prefix < minLen && a[prefix] === b[prefix]) prefix++;
    let suffix = 0;
    while (suffix < minLen - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;

    const midA = a.slice(prefix, a.length - suffix);
    const midB = b.slice(prefix, b.length - suffix);
    const n = midA.length;
    const m = midB.length;
    const ops = [];
    if (prefix > 0) ops.push({ type: 'eq', text: a.slice(0, prefix).join('') });

    if (n === 0 && m === 0) {
      // identical
    } else if (n === 0) {
      ops.push({ type: 'add', text: midB.join('') });
    } else if (m === 0) {
      ops.push({ type: 'del', text: midA.join('') });
    } else if (n * m > 350000) {
      ops.push({ type: 'del', text: midA.join('') });
      ops.push({ type: 'add', text: midB.join('') });
    } else {
      const stride = m + 1;
      const dp = new Uint16Array((n + 1) * stride);
      for (let i = n - 1; i >= 0; i--) {
        const ai = midA[i];
        const row = i * stride;
        const nextRow = (i + 1) * stride;
        for (let j = m - 1; j >= 0; j--) {
          if (ai === midB[j]) dp[row + j] = dp[nextRow + j + 1] + 1;
          else dp[row + j] = dp[nextRow + j] >= dp[row + j + 1] ? dp[nextRow + j] : dp[row + j + 1];
        }
      }
      let i = 0;
      let j = 0;
      const raw = [];
      while (i < n && j < m) {
        if (midA[i] === midB[j]) { raw.push({ type: 'eq', token: midA[i] }); i++; j++; }
        else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) { raw.push({ type: 'del', token: midA[i++] }); }
        else { raw.push({ type: 'add', token: midB[j++] }); }
      }
      while (i < n) raw.push({ type: 'del', token: midA[i++] });
      while (j < m) raw.push({ type: 'add', token: midB[j++] });
      for (const r of raw) {
        const prev = ops[ops.length - 1];
        if (prev && prev.type === r.type) prev.text += r.token;
        else ops.push({ type: r.type, text: r.token });
      }
    }
    if (suffix > 0) ops.push({ type: 'eq', text: a.slice(a.length - suffix).join('') });

    const polished = [];
    for (let k = 0; k < ops.length; k++) {
      const cur = ops[k];
      if (
        cur.type === 'eq' && cur.text.length <= 2 && /^[\s,，、；;:：]+$/.test(cur.text) &&
        k > 0 && k < ops.length - 1 && ops[k - 1].type === 'del' && ops[k + 1].type === 'add'
      ) {
        polished[polished.length - 1].text += cur.text;
        polished.push({ type: 'add', text: cur.text });
        continue;
      }
      const prev = polished[polished.length - 1];
      if (prev && prev.type === cur.type) prev.text += cur.text;
      else polished.push({ type: cur.type, text: cur.text });
    }
    return polished;
  }

  function splitPreservingSep(text, sepRe) {
    if (!text) return [];
    const parts = text.split(sepRe);
    const out = [];
    for (let i = 0; i < parts.length; i++) if (parts[i] !== '') out.push(parts[i]);
    return out;
  }

  function blockTokenSet(block, isEn) {
    const toks = tokenize(block, isEn);
    const s = new Set();
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i].trim();
      if (t) s.add(t);
    }
    return s;
  }

  function blockSim(a, setA, b, setB) {
    if (a === b) return 1.5;
    const wsA = /^\s+$/.test(a);
    const wsB = /^\s+$/.test(b);
    if (wsA && wsB) return 1.0;
    if (wsA || wsB) return 0.0;
    if (setA.size === 0 || setB.size === 0) return 0.0;
    let inter = 0;
    const [small, big] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
    for (const tok of small) if (big.has(tok)) inter++;
    return (2 * inter) / (setA.size + setB.size);
  }

  function alignBlocksAndDiff(blocksA, blocksB, isEn, subDiffFn) {
    const P = blocksA.length;
    const Q = blocksB.length;
    if (P === 0) return blocksB.length ? [{ type: 'add', text: blocksB.join('') }] : [];
    if (Q === 0) return [{ type: 'del', text: blocksA.join('') }];

    const setsA = blocksA.map((b) => blockTokenSet(b, isEn));
    const setsB = blocksB.map((b) => blockTokenSet(b, isEn));
    const stride = Q + 1;
    const dp = new Float32Array((P + 1) * stride);
    const choice = new Uint8Array((P + 1) * stride);

    for (let i = P - 1; i >= 0; i--) {
      const row = i * stride;
      const nextRow = (i + 1) * stride;
      for (let j = Q - 1; j >= 0; j--) {
        let best = dp[nextRow + j];
        let ch = 2;
        if (dp[row + j + 1] > best) { best = dp[row + j + 1]; ch = 3; }
        const sim = blockSim(blocksA[i], setsA[i], blocksB[j], setsB[j]);
        if (sim >= 0.22) {
          const cand = sim + dp[nextRow + j + 1];
          if (cand > best) { best = cand; ch = 1; }
        }
        dp[row + j] = best;
        choice[row + j] = ch;
      }
    }

    const ops = [];
    const pushOp = (type, text) => {
      if (!text) return;
      const prev = ops[ops.length - 1];
      if (prev && prev.type === type) prev.text += text;
      else ops.push({ type, text });
    };
    let i = 0; let j = 0;
    while (i < P && j < Q) {
      const ch = choice[i * stride + j];
      if (ch === 1) {
        if (blocksA[i] === blocksB[j]) pushOp('eq', blocksA[i]);
        else for (const op of subDiffFn(blocksA[i], blocksB[j])) pushOp(op.type, op.text);
        i++; j++;
      } else if (ch === 2) pushOp('del', blocksA[i++]);
      else pushOp('add', blocksB[j++]);
    }
    while (i < P) pushOp('del', blocksA[i++]);
    while (j < Q) pushOp('add', blocksB[j++]);
    return ops;
  }

  function splitAtomicLines(str) {
    // Split on newlines WITHOUT ever slicing inside \begin{figure|table|equation|align}...\end{...} blocks!
    const parts = [];
    const blockRe = /\\begin\{(?:figure\*?|table\*?|equation\*?|align\*?|gather\*?|multline\*?)\}[\s\S]*?\\end\{(?:figure\*?|table\*?|equation\*?|align\*?|gather\*?|multline\*?)\}/g;
    let last = 0;
    let m;
    while ((m = blockRe.exec(str)) !== null) {
      if (m.index > last) parts.push(...splitPreservingSep(str.slice(last, m.index), /(\n)/));
      parts.push(m[0]);
      last = blockRe.lastIndex;
    }
    if (last < str.length) parts.push(...splitPreservingSep(str.slice(last), /(\n)/));
    return parts;
  }

  function diffText(orig, rev, isEn) {
    if (orig === rev) return orig ? [{ type: 'eq', text: orig }] : [];
    const tokA = tokenize(orig, isEn);
    const tokB = tokenize(rev, isEn);
    if (tokA.length * tokB.length <= 320000) return diffTokens(tokA, tokB);

    const diffLineLevel = (aStr, bStr) => {
      if (aStr === bStr) return aStr ? [{ type: 'eq', text: aStr }] : [];
      const tA = tokenize(aStr, isEn);
      const tB = tokenize(bStr, isEn);
      if (tA.length * tB.length <= 320000) return diffTokens(tA, tB);
      const linesA = splitAtomicLines(aStr);
      const linesB = splitAtomicLines(bStr);
      if (linesA.length * linesB.length <= 200000 && (linesA.length > 1 || linesB.length > 1)) {
        return alignBlocksAndDiff(linesA, linesB, isEn, (la, lb) => diffTokens(tokenize(la, isEn), tokenize(lb, isEn)));
      }
      return diffTokens(tA, tB);
    };

    const parasA = splitParagraphs(orig);
    const parasB = splitParagraphs(rev);
    if (parasA.length > 1 || parasB.length > 1) {
      const interleave = (arr) => {
        const res = [];
        arr.forEach((p, idx) => { if (idx > 0) res.push('\n\n'); if (p) res.push(p); });
        return res;
      };
      return alignBlocksAndDiff(interleave(parasA), interleave(parasB), isEn, diffLineLevel);
    }
    return diffLineLevel(orig, rev);
  }

  function extractBraceArg(str, cmdStartIdx) {
    const open = str.indexOf('{', cmdStartIdx);
    if (open < 0) return '';
    let depth = 1;
    let i = open + 1;
    while (i < str.length && depth > 0) {
      if (str[i] === '{' && str[i - 1] !== '\\') depth++;
      else if (str[i] === '}' && str[i - 1] !== '\\') depth--;
      i++;
    }
    return depth === 0 ? str.slice(open + 1, i - 1).trim() : '';
  }

  function expandPaperCellMacros(raw) {
    let s = String(raw || '');
    s = expandBalancedMacro(s, 'pmcellw', 2, ([a, b]) => `${a} ± ${b}`);
    s = expandBalancedMacro(s, 'pmcell', 2, ([a, b]) => `${a} ± ${b}`);
    s = expandBalancedMacro(s, 'pgpair', 2, ([a, b]) => `${a} ± ${b}`);
    s = expandBalancedMacro(s, 'numcell', 1, ([a]) => a);
    s = expandBalancedMacro(s, 'dcell', 1, ([a]) => a);
    s = expandBalancedMacro(s, 'shortstack', 1, ([a]) => a.replace(/\\\\/g, ' '), 1);
    s = expandBalancedMacro(s, 'pgup', 1, ([a]) => `‹PGUP:${a}›`);
    s = expandBalancedMacro(s, 'pgdown', 1, ([a]) => `‹PGDOWN:${a}›`);
    s = expandBalancedMacro(s, 'textcolor', 2, ([_c, txt]) => txt);
    s = expandBalancedMacro(s, 'textnormal', 1, ([a]) => a);
    s = expandBalancedMacro(s, 'mbox', 1, ([a]) => a);
    s = expandBalancedMacro(s, 'rlap', 1, ([a]) => a);
    s = expandBalancedMacro(s, 'makebox', 1, ([a]) => a, 2);
    s = expandBalancedMacro(s, 'makecell', 1, ([a]) => a.replace(/\\\\/g, ' '), 1);
    s = expandBalancedMacro(s, 'resizebox', 3, ([_w, _h, body]) => body);
    s = s.replace(/\\siga\b(?:\{\})?/g, '∗');
    s = s.replace(/\\sigb\b(?:\{\})?/g, '∗∗');
    s = s.replace(/\\sigc\b(?:\{\})?/g, '∗∗∗');
    s = s.replace(/\\daga\b(?:\{\})?/g, '†');
    s = s.replace(/\\dagb\b(?:\{\})?/g, '††');
    s = s.replace(/\\dagc\b(?:\{\})?/g, '†††');
    s = s.replace(/\\sigdag\b(?:\{\})?/g, '‹SIGDAG›');
    s = s.replace(/\\(?:scriptsize|footnotesize|small|tiny|normalsize|centering|raggedright|raggedleft|nobreak|selectfont|begingroup|endgroup|par)\b/g, '');
    s = s.replace(/\\fontsize\{[^}]*\}\{[^}]*\}/g, '');
    s = s.replace(/\\(?:hspace|vspace)\*?\{[^}]*\}/g, '');
    s = s.replace(/\\,/g, ' ');
    return s;
  }

  function decorateCellHtml(html) {
    return html
      .replace(/‹SIGDAG›/g, '<span class="tex-sig">†</span>')
      .replace(/‹PGUP:([^›]*)›/g, ' <span class="tex-gain-up">($1)</span>')
      .replace(/‹PGDOWN:([^›]*)›/g, ' <span class="tex-gain-down">($1)</span>');
  }

  function renderLatexFigureCard(raw, isEn) {
    const capIdx = raw.indexOf('\\caption');
    const cap = capIdx >= 0 ? extractBraceArg(raw, capIdx) : '';
    const lb = (raw.match(/\\label\{([^}]+)\}/) || [])[1];
    const tag = (lb && app.labelIndex.get(lb)) || (isEn ? 'Figure' : '插图');
    const imgMatches = [...raw.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g)];
    const wsId = encodeURIComponent(app.workspaces?.activeId || 'default');
    const imgsHtml = imgMatches.length
      ? `<div class="tex-fig-imgs">${imgMatches.map((m) => {
          const figPath = m[1].trim();
          const url = `/api/latex/asset?path=${encodeURIComponent(figPath)}&ws=${wsId}`;
          return `<img class="tex-fig-img" src="${url}" alt="${escHtml(figPath)}" title="点击放大查看原图：${escHtml(figPath)}" loading="lazy" data-zoom-src="${url}">`;
        }).join('')}</div>`
      : '';
    const body = cap ? decorateCellHtml(formatFragment(expandPaperCellMacros(cap), isEn)) : escHtml(isEn ? '(Figure block)' : '（插图区块）');
    return `<div class="tex-fig-card">${imgsHtml}<div class="tex-fig-cap"><strong>${escHtml(tag)}</strong>：${body}</div></div>`;
  }

  function extractTabularBody(raw) {
    const m = raw.match(/\\begin\{(tabularx|tabular\*?)\}/);
    if (!m) return null;
    const env = m[1];
    const endTag = `\\end{${env}}`;
    const endIdx = raw.indexOf(endTag, m.index);
    if (endIdx < 0) return null;
    let i = m.index + m[0].length;
    const skipBrace = () => {
      while (i < endIdx && /\s/.test(raw[i])) i++;
      if (raw[i] === '[') {
        while (i < endIdx && raw[i] !== ']') i++;
        if (raw[i] === ']') i++;
      }
      while (i < endIdx && /\s/.test(raw[i])) i++;
      if (raw[i] === '{') {
        let depth = 1;
        i++;
        while (i < endIdx && depth > 0) {
          if (raw[i] === '{' && raw[i - 1] !== '\\') depth++;
          else if (raw[i] === '}' && raw[i - 1] !== '\\') depth--;
          i++;
        }
      }
    };
    if (env === 'tabularx' || env === 'tabular*') skipBrace(); // width arg
    skipBrace(); // column spec arg
    return raw.slice(i, endIdx);
  }

  function renderLatexTableCard(raw, isEn) {
    const capIdx = raw.indexOf('\\caption');
    const cap = capIdx >= 0 ? extractBraceArg(raw, capIdx) : '';
    const lb = (raw.match(/\\label\{([^}]+)\}/) || [])[1];
    const tag = (lb && app.labelIndex.get(lb)) || (isEn ? 'Table' : '表格');
    const capHtml = cap
      ? `<div class="tex-table-cap"><strong>${escHtml(tag)}</strong>：${decorateCellHtml(formatFragment(expandPaperCellMacros(cap), isEn))}</div>`
      : `<div class="tex-table-cap"><strong>${escHtml(tag)}</strong></div>`;
    const headBar = `<div class="tex-table-head">${capHtml}<button type="button" class="tex-table-expand" data-expand-table="1">放大查看表格</button></div>`;
    const rawBody = extractTabularBody(raw);
    if (!rawBody) {
      return `<div class="tex-table-wrap">${headBar}<div class="muted">${isEn ? 'Complex LaTeX table — click PDF or disable Render LaTeX to inspect source.' : '复杂 LaTeX 表格，请点顶栏 PDF 预览或关闭「渲染 LaTeX」查看源码。'}</div></div>`;
    }
    let body = rawBody
      .replace(/(?<!\\)%[^\n]*/g, '')
      .replace(/\\SPGstripe\{[^{}]*\}\{[^{}]*\}/g, '‹ROW_HL›')
      .replace(/\\methodrow\b/g, '‹ROW_HL›')
      .replace(/\\rowcolor(?:\[[^\]]*\])?\{[^}]*\}/g, '‹ROW_HL›')
      .replace(/\\(?:toprule|bottomrule|hline|cline\{[^}]*\}|cmidrule(?:\([^)]*\))?\{[^}]*\}|addlinespace(?:\[[^\]]*\])?|setlength\{[^}]*\}\{[^}]*\}|renewcommand\{[^}]*\}\{[^}]*\}|arrayrulecolor\{[^}]*\})/g, '');
    body = expandBalancedMacro(body, 'shortstack', 1, ([a]) => a.replace(/\\\\/g, ' '), 1);

    const firstMid = body.search(/\\midrule\b/);
    const headPart = firstMid >= 0 ? body.slice(0, firstMid) : '';
    const bodyPart = firstMid >= 0 ? body.slice(firstMid + 8) : body;

    const parseRows = (src, cellTag) => {
      const rows = src.split(/\\\\(?:\[[^\]]*\])?/);
      const outRows = [];
      let pendingSep = false;
      for (const rRaw of rows) {
        let r = rRaw.trim();
        if (!r) continue;
        if (/^\\midrule\b/.test(r)) {
          pendingSep = true;
          r = r.replace(/\\midrule\b/g, '').trim();
        }
        if (!r) continue;
        const isHl = r.includes('‹ROW_HL›');
        r = r.replace(/‹ROW_HL›/g, '').trim();
        if (!r) continue;
        const clsList = [];
        if (pendingSep) { clsList.push('tex-row-sep'); pendingSep = false; }
        if (isHl) clsList.push('tex-row-hl');
        const cells = r.split(/(?<!\\)&/).map((c) => {
          let cell = c.trim();
          let colspan = 1;
          const mcIdx = cell.indexOf('\\multicolumn');
          if (mcIdx >= 0) {
            const g1 = readBalancedGroup(cell, mcIdx + 12);
            const g2 = g1 ? readBalancedGroup(cell, g1.end) : null;
            const g3 = g2 ? readBalancedGroup(cell, g2.end) : null;
            if (g1 && g2 && g3) {
              colspan = Number(g1.content.trim()) || 1;
              cell = (cell.slice(0, mcIdx) + ' ' + g3.content + ' ' + cell.slice(g3.end)).trim();
            }
          }
          if (cell.startsWith('\\multirow')) {
            let p = 9;
            const opt = readBalancedGroup(cell, p, '[', ']');
            if (opt) p = opt.end;
            const g1 = readBalancedGroup(cell, p);
            const g2 = g1 ? readBalancedGroup(cell, g1.end) : null;
            const g3 = g2 ? readBalancedGroup(cell, g2.end) : null;
            if (g3) cell = g3.content.trim();
          }
          const expanded = expandPaperCellMacros(cell);
          const rendered = decorateCellHtml(formatFragment(expanded, isEn));
          const attr = colspan > 1 ? ` colspan="${colspan}"` : '';
          return `<${cellTag}${attr}>${rendered}</${cellTag}>`;
        });
        const trAttr = clsList.length ? ` class="${clsList.join(' ')}"` : '';
        outRows.push(`<tr${trAttr}>${cells.join('')}</tr>`);
      }
      return outRows.join('');
    };

    const thead = headPart.trim() ? `<thead>${parseRows(headPart, 'th')}</thead>` : '';
    const tbody = `<tbody>${parseRows(bodyPart, 'td')}</tbody>`;
    return `<div class="tex-table-wrap">${headBar}<table class="tex-table">${thead}${tbody}</table></div>`;
  }

  function formatPlainFragment(text, isEn) {
    if (!app.cleanTex) return escHtml(text);
    // Expand nested-brace styling/heading/macro commands cleanly using sentinel markers before escaping
    let src = expandPaperCellMacros(text);
    const wrapMarkers = [];
    const stashHtml = (html) => {
      const id = wrapMarkers.length;
      wrapMarkers.push(html);
      return `‹STASH_${id}›`;
    };
    const renderNested = (inner) => formatFragment(inner, isEn);

    src = expandBalancedMacro(src, 'section', 1, ([a]) => stashHtml(`<div class="tex-heading h-sec">${renderNested(a)}</div>`));
    src = expandBalancedMacro(src, 'subsection', 1, ([a]) => stashHtml(`<div class="tex-heading h-sub">${renderNested(a)}</div>`));
    src = expandBalancedMacro(src, 'subsubsection', 1, ([a]) => stashHtml(`<div class="tex-heading">${renderNested(a)}</div>`));
    src = expandBalancedMacro(src, 'paragraph', 1, ([a]) => stashHtml(`<strong>${renderNested(a)}</strong> `));
    src = expandBalancedMacro(src, 'textbf', 1, ([a]) => stashHtml(`<strong>${renderNested(a)}</strong>`));
    src = expandBalancedMacro(src, 'textit', 1, ([a]) => stashHtml(`<em>${renderNested(a)}</em>`));
    src = expandBalancedMacro(src, 'emph', 1, ([a]) => stashHtml(`<em>${renderNested(a)}</em>`));
    src = expandBalancedMacro(src, 'underline', 1, ([a]) => stashHtml(`<u>${renderNested(a)}</u>`));
    src = expandBalancedMacro(src, 'textsc', 1, ([a]) => stashHtml(`<span style="font-variant:small-caps">${renderNested(a)}</span>`));
    src = expandBalancedMacro(src, 'texttt', 1, ([a]) => stashHtml(`<code class="tex-code-inline">${escHtml(a)}</code>`));
    src = expandBalancedMacro(src, 'caption', 1, ([a]) => stashHtml(`<div class="tex-fig-cap">${renderNested(a)}</div>`));
    src = expandBalancedMacro(src, 'IEEEPARstart', 2, ([a, b]) => a + b);

    const parts = [];
    const re = /\\(?:citep|citet|citeyearpar|cite)\{([^}]*)\}|\\eqref\{([^}]*)\}|\\(?:[Cc]?ref)\{([^}]*)\}|\\label\{[^}]*\}|\\(?:vspace|hspace|setlength)\*?\{[^{}]*\}(?:\{[^{}]*\})?|\\(?:begin|end)\{(?:itemize|enumerate|abstract|center|minipage)\}(?:\[[^\]]*\])?(?:\{[^}]*\})?|\\(?:noindent|centering|clearpage|newpage|smallskip|medskip|bigskip|FloatBarrier|begingroup|endgroup|par|scriptsize|footnotesize|small|tiny|normalsize|selectfont|linewidth|textwidth)\b|\\[%&_]|\\item\b|---|--|~/g;
    let last = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) parts.push(escHtml(src.slice(last, m.index)));
      if (m[1] !== undefined) {
        const keys = m[1].split(',').map((s) => s.trim()).filter(Boolean);
        const nums = keys.map((k) => app.citeIndex.get(k)).filter((n) => typeof n === 'number');
        const label = nums.length === keys.length && nums.length > 0
          ? compressCitationNums(nums)
          : `[${keys.length === 1 ? keys[0].replace(/\d{4}.*$/, '') : `${keys.length} refs`}]`;
        parts.push(`<span class="cite-pill" title="${escHtml(m[0])}">${escHtml(label)}</span>`);
      } else if (m[2] !== undefined) {
        const lbl = app.labelIndex.get(m[2]) || `(${m[2]})`;
        parts.push(`<span class="cite-pill" title="${escHtml(m[0])}">Eq. ${escHtml(lbl)}</span>`);
      } else if (m[3] !== undefined) {
        const keys = m[3].split(',').map((s) => s.trim()).filter(Boolean);
        const labels = keys.map((k) => app.labelIndex.get(k) || k.replace(/^(?:sec|ssec|fig|tab|eq|app):/i, ''));
        parts.push(`<span class="cite-pill" title="${escHtml(m[0])}">${escHtml(labels.join(', '))}</span>`);
      } else if (/^\\[%&_]$/.test(m[0])) {
        parts.push(escHtml(m[0].slice(1)));
      } else if (m[0] === '\\item') {
        parts.push('• ');
      } else if (m[0] === '---') {
        parts.push('—');
      } else if (m[0] === '--') {
        parts.push('–');
      } else if (m[0] === '~') {
        parts.push(' ');
      } else {
        parts.push('');
      }
      last = re.lastIndex;
    }
    if (last < src.length) parts.push(escHtml(src.slice(last)));
    let joined = decorateCellHtml(parts.join(''));
    joined = joined.replace(/‹STASH_(\d+)›/g, (_, idx) => wrapMarkers[Number(idx)] || '');
    return joined;
  }

  function formatFragment(text, isEn) {
    if (!app.cleanTex) return escHtml(text);
    let pre = preprocessDisplayLatex(text, false);
    // Protect figure/table/input/display-math environments before expanding inline balanced styling macros
    const protectedBlocks = [];
    const blockRe = /\\begin\{(?:figure\*?|table\*?|equation\*?|align\*?|gather\*?|multline\*?)\}[\s\S]*?\\end\{(?:figure\*?|table\*?|equation\*?|align\*?|gather\*?|multline\*?)\}|\\input\{[^}]+\}/g;
    pre = pre.replace(blockRe, (m) => {
      const idx = protectedBlocks.length;
      protectedBlocks.push(m);
      return `‹PBLK_${idx}›`;
    });
    // Expand inline/heading balanced macros BEFORE inline $...$ splitting so \textbf{$\Delta$ vs.} renders cleanly!
    const styledStashes = [];
    const stashStyled = (html) => {
      const idx = styledStashes.length;
      styledStashes.push(html);
      return `‹STY_${idx}›`;
    };
    const renderInner = (inner) => formatFragment(inner, isEn);
    pre = expandBalancedMacro(pre, 'section', 1, ([a]) => stashStyled(`<div class="tex-heading h-sec">${renderInner(a)}</div>`));
    pre = expandBalancedMacro(pre, 'subsection', 1, ([a]) => stashStyled(`<div class="tex-heading h-sub">${renderInner(a)}</div>`));
    pre = expandBalancedMacro(pre, 'subsubsection', 1, ([a]) => stashStyled(`<div class="tex-heading">${renderInner(a)}</div>`));
    pre = expandBalancedMacro(pre, 'paragraph', 1, ([a]) => stashStyled(`<strong>${renderInner(a)}</strong> `));
    pre = expandBalancedMacro(pre, 'textbf', 1, ([a]) => stashStyled(`<strong>${renderInner(a)}</strong>`));
    pre = expandBalancedMacro(pre, 'textit', 1, ([a]) => stashStyled(`<em>${renderInner(a)}</em>`));
    pre = expandBalancedMacro(pre, 'emph', 1, ([a]) => stashStyled(`<em>${renderInner(a)}</em>`));
    pre = expandBalancedMacro(pre, 'underline', 1, ([a]) => stashStyled(`<u>${renderInner(a)}</u>`));
    pre = expandBalancedMacro(pre, 'textsc', 1, ([a]) => stashStyled(`<span style="font-variant:small-caps">${renderInner(a)}</span>`));
    pre = expandBalancedMacro(pre, 'texttt', 1, ([a]) => stashStyled(`<code class="tex-code-inline">${escHtml(a)}</code>`));
    pre = expandBalancedMacro(pre, 'caption', 1, ([a]) => stashStyled(`<div class="tex-fig-cap">${renderInner(a)}</div>`));
    pre = expandBalancedMacro(pre, 'IEEEPARstart', 2, ([a, b]) => a + b);
    pre = pre.replace(/‹PBLK_(\d+)›/g, (_, idx) => protectedBlocks[Number(idx)] || '');

    const parts = [];
    const re = mathPattern();
    let last = 0;
    let m;
    while ((m = re.exec(pre)) !== null) {
      if (m.index > last) parts.push(formatPlainFragment(pre.slice(last, m.index), isEn));
      const raw = m[0];
      if (/^\\begin\{figure\*?\}/.test(raw)) {
        parts.push(renderLatexFigureCard(raw, isEn));
        last = re.lastIndex;
        continue;
      }
      if (/^\\begin\{table\*?\}/.test(raw)) {
        parts.push(renderLatexTableCard(raw, isEn));
        last = re.lastIndex;
        continue;
      }
      const inpM = raw.match(/^\\input\{([^}]+)\}$/);
      if (inpM) {
        const key = inpM[1].trim();
        const inc = app.includedTex?.[key] || app.includedTex?.[`${key}.tex`];
        parts.push(inc ? formatFragment(inc, isEn) : `<span class="cite-pill" title="${escHtml(raw)}">↳ ${escHtml(key)}</span>`);
        last = re.lastIndex;
        continue;
      }
      const isEnv = raw.startsWith('\\begin{');
      const displayMode = isEnv || raw.startsWith('$$') || raw.startsWith('\\[');
      let tex = isEnv
        ? raw.replace(/^\\begin\{[^}]+\}/, '').replace(/\\end\{[^}]+\}$/, '')
        : (raw.startsWith('\\(') ? raw.slice(2, -2) : raw.slice(displayMode ? 2 : 1, -(displayMode ? 2 : 1)));
      const eqLb = (raw.match(/\\label\{([^}]+)\}/) || [])[1];
      tex = tex.replace(/\\label\{[^}]*\}/g, '').trim();
      const eqNum = app.eqNumbers.get(raw) || (eqLb && app.labelIndex.get(eqLb)?.replace(/[()]/g, ''));
      if (eqNum && isEnv) tex += ` \\tag{${eqNum}}`;
      if (window.katex && typeof window.katex.renderToString === 'function') {
        try {
          const mathHtml = window.katex.renderToString(tex, {
            displayMode,
            output: 'mathml',
            throwOnError: false,
            trust: false,
            strict: false,
          });
          parts.push(`<span class="rendered-math${displayMode ? ' is-display-math' : ''}" title="${escHtml(raw)}">${mathHtml}</span>`);
        } catch (_) {
          parts.push(`<span class="math-source-fallback">${escHtml(raw)}</span>`);
        }
      } else {
        parts.push(`<span class="math-source-fallback">${escHtml(raw)}</span>`);
      }
      last = re.lastIndex;
    }
    if (last < pre.length) parts.push(formatPlainFragment(pre.slice(last), isEn));
    return parts.join('').replace(/‹STY_(\d+)›/g, (_, idx) => styledStashes[Number(idx)] || '');
  }

  function cleanBlankLinesHtml(html) {
    return String(html || '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n+(<div class="tex-)/g, '\n$1')
      .replace(/(<\/div>)\n{2,}/g, '$1\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\s+|\s+$/g, '');
  }

  function wrapDiffFragment(f, type) {
    const hasVisible = /\S/.test(f.replace(/<[^>]+>/g, '')) || /<(?:img|table|math)\b/i.test(f);
    if (!hasVisible) return f;
    // Never wrap block-level figure/table cards inside inline <span>/<strong> tags
    if (/^\s*<div class="tex-(?:fig-card|table-wrap|heading)/.test(f)) return f;
    if (type === 'del') return `<span class="diff-del">${f}</span>`;
    if (type === 'add') return `<strong class="diff-add">${f}</strong>`;
    return f;
  }

  function renderDiffViews(orig, rev, isEn) {
    const cleanOrig = app.cleanTex ? preprocessDisplayLatex(orig) : orig;
    const cleanRev = app.cleanTex ? preprocessDisplayLatex(rev) : rev;
    const ops = diffText(cleanOrig, cleanRev, isEn);
    let origHtml = '';
    let revHtml = '';
    let inlineHtml = '';
    let delChars = 0;
    let addChars = 0;
    for (const op of ops) {
      const f = formatFragment(op.text, isEn);
      const hasVisible = /\S/.test(f.replace(/<[^>]+>/g, '')) || /<(?:img|table|math)\b/i.test(f);
      if (op.type === 'eq') {
        origHtml += f;
        revHtml += f;
        inlineHtml += f;
      } else if (op.type === 'del') {
        if (hasVisible) delChars += op.text.trim().length;
        const w = wrapDiffFragment(f, 'del');
        origHtml += w;
        inlineHtml += w;
      } else if (op.type === 'add') {
        if (hasVisible) addChars += op.text.trim().length;
        const w = wrapDiffFragment(f, 'add');
        revHtml += w;
        inlineHtml += w;
      }
    }
    return {
      ops,
      origHtml: cleanBlankLinesHtml(origHtml),
      revHtml: cleanBlankLinesHtml(revHtml),
      inlineHtml: cleanBlankLinesHtml(inlineHtml),
      delChars,
      addChars,
      identical: delChars === 0 && addChars === 0,
    };
  }

  function splitParagraphs(text) {
    const input = String(text || '').replace(/\r\n/g, '\n');
    const result = [''];
    const appendPlain = (part) => {
      const chunks = part.split(/\n\s*\n/);
      result[result.length - 1] += chunks[0];
      for (let i = 1; i < chunks.length; i++) result.push(chunks[i]);
    };
    const re = /\\begin\{(?:figure\*?|table\*?|equation\*?|align\*?|gather\*?|multline\*?)\}[\s\S]*?\\end\{(?:figure\*?|table\*?|equation\*?|align\*?|gather\*?|multline\*?)\}/g;
    let last = 0;
    let m;
    while ((m = re.exec(input)) !== null) {
      appendPlain(input.slice(last, m.index));
      result[result.length - 1] += m[0];
      last = re.lastIndex;
    }
    appendPlain(input.slice(last));
    return result;
  }

  function buildParagraphBlocksHtml(ops, side, isEn, langKey) {
    const paras = [''];
    for (const op of ops) {
      if (side === 'orig' && op.type === 'add') continue;
      if (side === 'ai' && op.type === 'del') continue;
      const chunks = splitParagraphs(op.text);
      for (let c = 0; c < chunks.length; c++) {
        if (c > 0) paras.push('');
        const chunk = chunks[c];
        if (!chunk) continue;
        const f = formatFragment(chunk, isEn);
        if (op.type === 'del') paras[paras.length - 1] += wrapDiffFragment(f, 'del');
        else if (op.type === 'add') paras[paras.length - 1] += wrapDiffFragment(f, 'add');
        else paras[paras.length - 1] += f;
      }
    }
    const cleanParas = paras.map((p) => cleanBlankLinesHtml(p)).filter(Boolean);
    if (side === 'inline') {
      return cleanParas.map((html, idx) =>
        `<div class="para-block is-inline-block" data-para-idx="${idx}"><div class="para-text">${html}</div></div>`
      ).join('');
    }
    return cleanParas.map((html, idx) =>
      `<div class="para-block" data-para-idx="${idx}" data-para-lang="${langKey}" data-para-side="${side}"><button type="button" class="para-adopt-btn" data-adopt-lang="${langKey}" data-adopt-side="${side}" data-para-idx="${idx}" title="将这一段采用到右侧「最终定稿」（支持撤销）">采用此段 →</button><div class="para-text">${html}</div></div>`
    ).join('');
  }

  function countTextUnits(text, isEn) {
    const s = String(text || '').trim();
    if (!s) return isEn ? '0 words' : '0 字';
    if (isEn) return `${s.split(/\s+/).filter(Boolean).length} words`;
    return `${s.replace(/\s+/g, '').length} 字`;
  }

  function autoResizePaneTextarea(ta) {
    if (!ta) return;
    if (app.revView !== 'stacked' && app.revView !== 'side') {
      ta.style.height = '';
      return;
    }
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(150, ta.scrollHeight + 8)}px`;
  }

  // =========================================================================
  // REVISION STUDIO DATA & THREE-PANE RENDERING
  // =========================================================================
  function getRevItem(id) {
    return (app.manuscript?.items || []).find((x) => x.id === id) || null;
  }

  function getRevItemState(id) {
    const it = getRevItem(id);
    const rec = app.revState?.items?.[id] || {};
    return {
      status: rec.status || (it?.hasProposal ? 'pending' : 'unchanged'),
      orig_zh: rec.orig_zh || '',
      rev_zh: rec.rev_zh !== undefined ? rec.rev_zh : (it?.rev_zh || ''),
      rev_en: rec.rev_en !== undefined ? rec.rev_en : (it?.rev_en || ''),
      zhLocked: Boolean(rec.zhLocked),
      zhLockedAt: rec.zhLockedAt || '',
      zhNeedsEnSync: Boolean(rec.zhNeedsEnSync),
      zhEditedAt: rec.zhEditedAt || '',
      enSyncedAt: rec.enSyncedAt || '',
      ownerNote: rec.ownerNote || '',
      pushedEn: rec.pushedEn || '',
      pushedAt: rec.pushedAt || '',
    };
  }

  function checkLatexIntegrity(origEn, revEn) {
    const extract = (txt, re) => {
      const out = [];
      const seen = new Set();
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(txt || '')) !== null) {
        for (const p of (m[1] || '').split(',')) {
          const k = p.trim();
          if (k && !seen.has(k)) { seen.add(k); out.push(k); }
        }
      }
      return out;
    };
    const origCites = extract(origEn, /\\(?:citep|citet|citeyearpar|cite)\{([^}]*)\}/g);
    const revCites = new Set(extract(revEn, /\\(?:citep|citet|citeyearpar|cite)\{([^}]*)\}/g));
    const missingCites = origCites.filter((k) => !revCites.has(k));

    const origLabels = extract(origEn, /\\label\{([^}]*)\}/g);
    const revLabels = new Set(extract(revEn, /\\label\{([^}]*)\}/g));
    const missingLabels = origLabels.filter((k) => !revLabels.has(k));

    const origRefs = extract(origEn, /\\(?:eqref|[Cc]?ref)\{([^}]*)\}/g);
    const revRefs = new Set(extract(revEn, /\\(?:eqref|[Cc]?ref)\{([^}]*)\}/g));
    const missingRefs = origRefs.filter((k) => !revRefs.has(k));

    const origInputs = extract(origEn, /\\input\{([^}]*)\}/g);
    const revInputs = new Set(extract(revEn, /\\input\{([^}]*)\}/g));
    const missingInputs = origInputs.filter((k) => !revInputs.has(k));

    const figOrig = ((origEn || '').match(/\\begin\{figure\*?\}/g) || []).length;
    const figRev = ((revEn || '').match(/\\begin\{figure\*?\}/g) || []).length;
    const tabOrig = ((origEn || '').match(/\\begin\{table\*?\}/g) || []).length;
    const tabRev = ((revEn || '').match(/\\begin\{table\*?\}/g) || []).length;

    const issues = [];
    if (missingCites.length) issues.push(`缺 ${missingCites.length} 个引用 (${missingCites.slice(0, 3).join(', ')})`);
    if (missingLabels.length) issues.push(`缺 ${missingLabels.length} 个标签 (${missingLabels.slice(0, 2).join(', ')})`);
    if (missingRefs.length) issues.push(`缺 ${missingRefs.length} 个交叉引用`);
    if (missingInputs.length) issues.push(`缺 ${missingInputs.length} 个表格引入`);
    if (figRev < figOrig) issues.push(`插图少 ${figOrig - figRev} 个`);
    if (tabRev < tabOrig) issues.push(`表格少 ${tabOrig - tabRev} 个`);

    return {
      ok: issues.length === 0,
      issueCount: missingCites.length + missingLabels.length + missingRefs.length + missingInputs.length + Math.max(0, figOrig - figRev) + Math.max(0, tabOrig - tabRev),
      summary: issues.length ? issues.join(' · ') : '引用、标签与图表锚点完整',
      hasAnchors: (origCites.length + origLabels.length + origRefs.length + origInputs.length + figOrig + tabOrig) > 0,
    };
  }

  async function toggleSectionZhLock(itemId, nextLocked) {
    await flushRevSave();
    const it = getRevItem(itemId);
    if (!it) return;
    try {
      const res = await fetch('/api/revision/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, locked: Boolean(nextLocked) }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '更新锁定状态失败');
      app.revState = data.revisionState;
      if (data.bridge) app.bridge = data.bridge;
      const scroller = $('fullpaper-reader');
      const savedTop = scroller ? scroller.scrollTop : 0;
      renderRevisionAll();
      if (scroller && app.fullPaperMode) scroller.scrollTop = savedTop;
      showToast(
        nextLocked ? `已锁定 ${it.code} 中文定稿，整体变暗并禁止修改` : `已解锁 ${it.code} 中文定稿，可继续编辑`,
        3600,
        () => toggleSectionZhLock(itemId, !nextLocked),
      );
    } catch (err) {
      showToast(`锁定操作失败：${err.message}`, 3600);
    }
  }

  function getEffectiveOrigZh(item) {
    const rec = app.revState?.items?.[item.id] || {};
    return (rec.orig_zh && rec.orig_zh.trim()) ? rec.orig_zh : (item.orig_zh || '');
  }

  function hasEffectiveChange(item) {
    const st = getRevItemState(item.id);
    return st.rev_en.trim() !== item.orig_en.trim() || st.rev_zh.trim() !== getEffectiveOrigZh(item).trim();
  }

  function isPushCandidate(item) {
    const st = getRevItemState(item.id);
    if (st.rev_en.trim() === item.orig_en.trim()) return false;
    if (st.status === 'approved') return true;
    if (st.status === 'pushed' && st.pushedEn.trim() !== st.rev_en.trim()) return true;
    return false;
  }

  function getVisibleRevItems() {
    const q = app.revSearch.trim().toLowerCase();
    return (app.manuscript?.items || []).filter((it) => {
      if (app.activeSection !== 'all' && it.section !== app.activeSection) return false;
      const st = getRevItemState(it.id);
      if (app.revFilter === 'proposed' && !hasEffectiveChange(it) && !it.hasProposal) return false;
      if (app.revFilter === 'pending' && st.status !== 'pending' && st.status !== 'needs_work') return false;
      if (app.revFilter === 'approved' && st.status !== 'approved') return false;
      if (app.revFilter === 'pushed' && st.status !== 'pushed') return false;
      if (q) {
        const hay = `${it.code} ${it.title} ${it.orig_zh} ${st.rev_zh} ${it.orig_en} ${st.rev_en} ${st.ownerNote}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function pushUndo(langKey, id, prevText) {
    const map = app.undoStack[langKey];
    const stack = map[id] || (map[id] = []);
    if (stack.length && stack[stack.length - 1] === prevText) return;
    stack.push(prevText);
    if (stack.length > 25) stack.shift();
  }
  function popUndo(langKey, id) {
    const stack = app.undoStack[langKey]?.[id];
    return stack && stack.length ? stack.pop() : null;
  }
  function hasUndo(langKey, id) {
    return Boolean(app.undoStack[langKey]?.[id]?.length);
  }

  function queueRevSave(id, patch) {
    const cur = app.revState.items[id] || (app.revState.items[id] = getRevItemState(id));
    Object.assign(cur, patch);
    app.revPendingPatch[id] = Object.assign(app.revPendingPatch[id] || {}, patch);
    setSaveStatus('busy', '正在保存…');
    clearTimeout(app.revSaveTimer);
    app.revSaveTimer = setTimeout(flushRevSave, 420);
  }

  async function flushRevSave() {
    const items = app.revPendingPatch;
    if (!Object.keys(items).length) return;
    app.revPendingPatch = {};
    try {
      const res = await fetch('/api/revision/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '保存失败');
      app.revState.updatedAt = data.updatedAt;
      if (data.bridge) app.bridge = data.bridge;
      setSaveStatus('ok', '已自动保存');
    } catch (err) {
      setSaveStatus('error', '保存失败');
      showToast(`保存失败：${err.message}`, 3500);
    }
  }

  function renderRevStats() {
    const items = app.manuscript?.items || [];
    const proposed = items.filter((it) => it.hasProposal || hasEffectiveChange(it));
    const approvedOrPushed = proposed.filter((it) => {
      const s = getRevItemState(it.id).status;
      return s === 'approved' || s === 'pushed';
    });
    const pendingCount = proposed.filter((it) => {
      const s = getRevItemState(it.id).status;
      return s === 'pending' || s === 'needs_work';
    }).length;
    const pushed = items.filter((it) => getRevItemState(it.id).status === 'pushed');
    const readyToPush = items.filter(isPushCandidate);
    const needSync = items.filter((it) => getRevItemState(it.id).zhNeedsEnSync);
    const lockedCount = items.filter((it) => getRevItemState(it.id).zhLocked).length;

    $('stat-approved').textContent = String(approvedOrPushed.length);
    $('stat-proposed').textContent = String(proposed.length);
    $('stat-locked').textContent = String(lockedCount);
    $('stat-pushed').textContent = String(pushed.length);
    $('progress-fill').style.width = `${proposed.length ? Math.round((approvedOrPushed.length / proposed.length) * 100) : 0}%`;

    const lockPill = $('fp-lock-progress');
    if (lockPill) {
      lockPill.textContent = `已锁 ${lockedCount}/${items.length}`;
      lockPill.classList.toggle('is-all-locked', items.length > 0 && lockedCount === items.length);
    }
    const mastStats = $('fp-masthead-stats');
    if (mastStats) {
      const parts = [`${items.length} 节`, `${approvedOrPushed.length} 已确认`];
      if (lockedCount) parts.push(`${lockedCount} 已锁中文`);
      if (needSync.length) parts.push(`${needSync.length} 待译`);
      mastStats.textContent = parts.join(' · ');
    }

    const railBadge = $('rail-rev-badge');
    railBadge.hidden = pendingCount === 0;
    railBadge.textContent = String(pendingCount);

    $('btn-zh-sync-list').hidden = needSync.length === 0;
    $('zh-sync-badge').textContent = String(needSync.length);
    $('push-count-badge').textContent = String(readyToPush.length);
    $('btn-push').classList.toggle('has-ready', readyToPush.length > 0);
    $('rev-fresh-callout').hidden = proposed.length > 0 || app.freshDismissed;
  }

  function renderRevSections() {
    const nav = $('section-nav');
    const allItems = app.manuscript?.items || [];
    const tabs = [
      { id: 'all', label: '全部章节' },
      ...(app.manuscript?.sections || []).map((s) => ({
        id: s.id,
        label: s.code === 'ABS' ? 'Abstract' : `${s.code}. ${s.title}`,
      })),
    ];
    nav.innerHTML = tabs.map((t) => {
      const subset = t.id === 'all' ? allItems : allItems.filter((x) => x.section === t.id);
      const pending = subset.filter((x) => {
        const s = getRevItemState(x.id).status;
        return (x.hasProposal || hasEffectiveChange(x)) && (s === 'pending' || s === 'needs_work');
      }).length;
      const modified = subset.filter((x) => x.hasProposal || hasEffectiveChange(x)).length;
      const badge = pending > 0
        ? `<span class="sec-count has-pending">${pending} 待审</span>`
        : modified > 0 ? `<span class="sec-count">${modified} 改</span>` : `<span class="sec-count">${subset.length}</span>`;
      return `<button class="sec-tab" role="tab" data-sec="${escHtml(t.id)}" aria-selected="${app.activeSection === t.id}">${escHtml(t.label)}${badge}</button>`;
    }).join('');
  }

  function renderRevOutline() {
    const list = $('outline-list');
    const visible = getVisibleRevItems();
    $('list-count').textContent = `${visible.length} 项`;
    if (!visible.length) {
      list.innerHTML = `<div class="unchanged-banner">当前筛选条件下暂无段落。可切换顶部章节或点击「全文」。</div>`;
      return;
    }
    if (!visible.some((x) => x.id === app.activeId)) app.activeId = visible[0].id;

    list.innerHTML = visible.map((it) => {
      const st = getRevItemState(it.id);
      const meta = REV_STATUS_META[st.status] || REV_STATUS_META.unchanged;
      const dirty = st.status === 'pushed' && st.pushedEn.trim() !== st.rev_en.trim();
      const pillLabel = dirty ? '有新改待推' : meta.label;
      const pillCls = dirty ? 'status-approved' : meta.cls;
      const preview = app.revLang === 'en' ? st.rev_en : st.rev_zh;
      const linkedRebs = app.bridge?.byRevision?.[it.id] || [];
      const flags = [];
      if (st.zhLocked) flags.push(`<span class="locked-state-pill">${ICON_LOCK_CLOSED} 已锁中文</span>`);
      if (st.zhNeedsEnSync) flags.push(`<span class="oi-sync-flag">待译英文</span>`);
      if (linkedRebs.length) flags.push(`<span class="oi-link-flag">${ICON_LINK} ${linkedRebs.length} 条审稿关联</span>`);
      const noteFlag = st.ownerNote.trim() ? `<div class="oi-note-flag">${escHtml(st.ownerNote.trim().slice(0, 42))}</div>` : '';
      const shortTitle = (it.title || '').includes(' · ') ? it.title.split(' · ')[0] : (it.title || '');
      const cleanShort = shortTitle.replace(/\$[^$]+\$/g, (m) => m.slice(1, -1)).replace(/\\,/g, ' ');
      return `
        <button class="outline-item ${it.id === app.activeId ? 'is-selected' : ''} ${st.zhLocked ? 'is-locked-item' : ''}" data-id="${escHtml(it.id)}" title="${escHtml(it.code + ' · ' + it.title)}">
          <div class="oi-top">
            <span class="oi-code-group">
              <span class="oi-code">${escHtml(it.code)}</span>
              <span class="oi-line">${escHtml(it.lineRange || '')}</span>
            </span>
            <span class="status-pill ${pillCls}">${escHtml(pillLabel)}</span>
          </div>
          <div class="oi-title">${escHtml(cleanShort)}</div>
          ${flags.length ? `<div class="oi-flags">${flags.join('')}</div>` : ''}
          ${noteFlag}
        </button>
      `;
    }).join('');
  }

  function renderFinalPaneState(it, langKey) {
    const isEn = langKey === 'en';
    const st = getRevItemState(it.id);
    const origText = isEn ? it.orig_en : getEffectiveOrigZh(it);
    const aiText = isEn ? it.rev_en : it.rev_zh;
    const finalText = isEn ? st.rev_en : st.rev_zh;
    const mode = app.finalMode[langKey];

    const originPill = $(`${langKey}-final-origin`);
    if (finalText.trim() === origText.trim()) {
      originPill.textContent = '同原稿';
      originPill.className = 'origin-pill is-orig';
    } else if (finalText.trim() === aiText.trim()) {
      originPill.textContent = '同 AI 稿';
      originPill.className = 'origin-pill is-ai';
    } else {
      originPill.textContent = '已自定稿';
      originPill.className = 'origin-pill is-custom';
    }

    $(`${langKey}-final-count`).textContent = countTextUnits(finalText, isEn);
    $(`btn-${langKey}-undo`).hidden = !hasUndo(langKey, it.id);
    const isZhLocked = !isEn && st.zhLocked;
    const effectiveMode = isZhLocked && mode === 'edit' ? 'preview' : mode;
    if (isZhLocked && mode === 'edit') app.finalMode.zh = 'preview';
    updateSegment($(`${langKey}-final-mode`), 'fmode', effectiveMode);
    if (!isEn) {
      const editBtn = $('zh-final-mode')?.querySelector('[data-fmode="edit"]');
      if (editBtn) editBtn.disabled = isZhLocked;
    }

    const ta = $(`${langKey}-inline-editor`);
    const diffEl = $(`${langKey}-final-diff`);
    ta.readOnly = isZhLocked;
    ta.disabled = isZhLocked;
    if (isEn) {
      ta.classList.toggle('raw-tex-area', !app.cleanTex);
      diffEl.classList.toggle('raw-tex', !app.cleanTex);
    }

    if (effectiveMode === 'edit') {
      ta.hidden = false;
      diffEl.hidden = true;
      diffEl.classList.remove('is-clickable-preview');
      autoResizePaneTextarea(ta);
    } else if (effectiveMode === 'preview') {
      ta.hidden = true;
      diffEl.hidden = false;
      diffEl.classList.toggle('is-clickable-preview', !isZhLocked);
      diffEl.title = isZhLocked ? '当前章节中文已锁定，点击右上角「解锁中文」后可编辑' : '蓝色标出相对原稿新增或修改的内容；双击文字可立即编辑';
      const baseSnap = app.revState?.baselineSnapshot?.items?.[it.id];
      let refBase = origText;
      let refName = '原稿';
      if (origText.trim() === finalText.trim() && baseSnap) {
        const snapTxt = isEn ? (baseSnap.rev_en ?? origText) : (baseSnap.rev_zh ?? origText);
        if (snapTxt.trim() !== finalText.trim()) { refBase = snapTxt; refName = '锁定初版'; }
      }
      const d = renderDiffViews(refBase, finalText, isEn);
      const editHintHtml = isZhLocked
        ? `<span class="locked-state-pill">${ICON_LOCK_CLOSED} 已锁定</span>`
        : `<span class="preview-edit-hint" data-switch-edit="${langKey}">双击或点此编辑</span>`;
      if (d.identical) {
        diffEl.innerHTML = `
          <div class="final-diff-meta">
            <span>与${refName}一致</span>
            ${editHintHtml}
          </div>
          <div class="final-diff-body">${formatFragment(finalText, isEn)}</div>
        `;
      } else {
        diffEl.innerHTML = `
          <div class="final-diff-meta">
            <span>相对${refName}：</span>
            <span class="stat-red">删改 ${d.delChars}</span>
            <span>·</span>
            <span class="stat-bold">标蓝 ${d.addChars}</span>
            ${editHintHtml}
          </div>
          <div class="final-diff-body">${d.revHtml}</div>
        `;
      }
    } else {
      ta.hidden = true;
      diffEl.hidden = false;
      diffEl.classList.remove('is-clickable-preview');
      const baseSnap = app.revState?.baselineSnapshot?.items?.[it.id];
      let baseRef = mode === 'vs-orig' ? origText : aiText;
      let baseLabel = mode === 'vs-orig' ? '原稿' : 'AI 拟改';
      if (mode === 'vs-baseline' && baseSnap) {
        baseRef = isEn ? (baseSnap.rev_en ?? origText) : (baseSnap.rev_zh ?? origText);
        baseLabel = '锁定初版';
      }
      const d = renderDiffViews(baseRef, finalText, isEn);
      if (d.identical) {
        diffEl.innerHTML = `<div class="unchanged-banner">当前最终定稿与「${baseLabel}」完全一致。点击上方「编辑」即可直接打磨内容。</div>`;
      } else {
        diffEl.innerHTML = `
          <div class="final-diff-meta">
            <span>定稿对比${baseLabel}：</span>
            <span class="stat-red">删改 ${d.delChars}</span>
            <span>·</span>
            <span class="stat-bold">新写 ${d.addChars}</span>
          </div>
          <div class="final-diff-body">${d.inlineHtml}</div>
        `;
      }
    }

    if (!isEn) {
      $('zh-sync-pill').hidden = !st.zhNeedsEnSync;
      $('btn-mark-en-synced').hidden = !st.zhNeedsEnSync;
      $('zh-locked-pill').hidden = !st.zhLocked;
      $('zh-studio').classList.toggle('is-zh-locked', st.zhLocked);
      const lockBtn = $('btn-studio-zh-lock');
      if (lockBtn) {
        lockBtn.setAttribute('aria-pressed', String(st.zhLocked));
        $('studio-zh-lock-label').textContent = st.zhLocked ? '解锁中文' : '锁定中文';
      }
    } else {
      const integ = checkLatexIntegrity(it.orig_en, st.rev_en);
      const pill = $('en-integrity-pill');
      if (pill) {
        pill.hidden = !integ.hasAnchors && integ.ok;
        pill.className = `integrity-pill ${integ.ok ? 'ok' : 'warn'}`;
        pill.textContent = integ.ok ? '引文与锚点完整' : `缺 ${integ.issueCount} 处锚点`;
        pill.title = integ.summary;
      }
    }
  }

  function renderReferencePanes(it, langKey) {
    const isEn = langKey === 'en';
    const st = getRevItemState(it.id);
    const origText = isEn ? it.orig_en : getEffectiveOrigZh(it);
    const aiText = isEn ? it.rev_en : it.rev_zh;
    const finalText = isEn ? st.rev_en : st.rev_zh;

    app.paraCache[langKey] = {
      orig: splitParagraphs(origText),
      ai: splitParagraphs(aiText),
    };

    // If AI proposal equals original but user has edited Pane 3, highlight original vs user's edit!
    const compareTarget = (origText.trim() === aiText.trim() && finalText.trim() !== origText.trim()) ? finalText : aiText;
    const d = renderDiffViews(origText, compareTarget, isEn);
    const statsEl = $(`${langKey}-diff-stats`);
    statsEl.innerHTML = d.identical
      ? `<span>前后内容一致</span>`
      : `<span>前后差异：</span><span class="stat-red">原稿标红 ${d.delChars}</span><span>·</span><span class="stat-bold">新改标蓝 ${d.addChars}</span>`;

    const origEl = $(`${langKey}-pane-orig`);
    const aiEl = $(`${langKey}-pane-ai`);
    if (isEn) {
      origEl.classList.toggle('raw-tex', !app.cleanTex);
      aiEl.classList.toggle('raw-tex', !app.cleanTex);
    }

    if (app.revView === 'inline') {
      $(`${langKey}-ai-pane-name`).textContent = '行内对照（原稿 / 拟改）';
      $(`${langKey}-ai-pane-sub`).textContent = '红删 / 蓝增';
      aiEl.innerHTML = buildParagraphBlocksHtml(d.ops, 'inline', isEn, langKey);
    } else {
      $(`${langKey}-ai-pane-name`).textContent = '拟改参考';
      $(`${langKey}-ai-pane-sub`).textContent = '新增标蓝';
      origEl.innerHTML = buildParagraphBlocksHtml(d.ops, 'orig', isEn, langKey);
      aiEl.innerHTML = buildParagraphBlocksHtml(d.ops, 'ai', isEn, langKey);
    }
  }

  function renderRevInspector() {
    const it = getRevItem(app.activeId);
    if (!it) return;
    const st = getRevItemState(it.id);
    const origZh = getEffectiveOrigZh(it);
    const secObj = (app.manuscript.sections || []).find((s) => s.id === it.section);

    applyShellState();
    renderWorkflowStage();

    $('ins-section').textContent = secObj ? (secObj.code === 'ABS' ? 'Abstract' : `${secObj.code}. ${secObj.title}`) : it.section;
    $('ins-code').textContent = it.code;
    $('ins-line').textContent = it.lineRange || '';
    $('ins-title').textContent = it.title;

    const aStat = (app.revState.anchorStatus || {})[it.id];
    const anchorPill = $('ins-anchor-pill');
    if (aStat === 'ready' || aStat === 'ready_repush') {
      anchorPill.hidden = false; anchorPill.className = 'anchor-pill ok'; anchorPill.textContent = '锚点已对齐 ✓';
    } else if (aStat === 'already_applied') {
      anchorPill.hidden = false; anchorPill.className = 'anchor-pill ok'; anchorPill.textContent = '已在 LaTeX 生效 ✓';
    } else if (aStat === 'drifted') {
      anchorPill.hidden = false; anchorPill.className = 'anchor-pill warn'; anchorPill.textContent = 'LaTeX 原文已变动';
    } else {
      anchorPill.hidden = true;
    }

    const linkedRebs = app.bridge?.byRevision?.[it.id] || [];
    const bridgeStrip = $('ins-linked-rebuttals');
    if (linkedRebs.length) {
      bridgeStrip.hidden = false;
      bridgeStrip.innerHTML = `<span class="bridge-label">关联审稿意见：</span>` + linkedRebs.map((r) =>
        `<button class="bridge-chip" data-jump-rebuttal-rev="${escHtml(r.reviewer)}" data-jump-rebuttal-pt="${escHtml(r.pointId)}" title="点击跳转至审稿回复视图">${escHtml(r.pointId)} · ${escHtml(r.title.slice(0, 26))} ↗</button>`
      ).join('');
    } else {
      bridgeStrip.hidden = true;
    }

    $('btn-mark-approved').setAttribute('aria-pressed', String(st.status === 'approved' || st.status === 'pushed'));
    $('btn-mark-approved').querySelector('span').textContent =
      st.status === 'pushed' && st.pushedEn.trim() === st.rev_en.trim() ? '已推送' : '确认修改';
    $('btn-mark-rework').setAttribute('aria-pressed', String(st.status === 'needs_work'));
    $('btn-mark-keep').setAttribute('aria-pressed', String(st.status === 'unchanged'));

    const canvas = $('diff-canvas');
    canvas.classList.toggle('show-strike', app.showStrike);
    canvas.classList.toggle('no-tint', !app.showTint);

    const showZh = app.revLang === 'both' || app.revLang === 'zh';
    const showEn = app.revLang === 'both' || app.revLang === 'en';
    $('zh-studio').hidden = !showZh;
    $('en-studio').hidden = !showEn;

    $('orig-zh-editor-wrap').hidden = !app.origZhOpen;
    $('btn-toggle-orig-zh').setAttribute('aria-pressed', String(app.origZhOpen));
    const origTa = $('orig-zh-editor');
    if (document.activeElement !== origTa && origTa.value !== origZh) origTa.value = origZh;

    const zhTa = $('zh-inline-editor');
    if (document.activeElement !== zhTa && zhTa.value !== st.rev_zh) zhTa.value = st.rev_zh;
    if (showZh) { renderReferencePanes(it, 'zh'); renderFinalPaneState(it, 'zh'); }

    const enTa = $('en-inline-editor');
    if (document.activeElement !== enTa && enTa.value !== st.rev_en) enTa.value = st.rev_en;
    if (showEn) { renderReferencePanes(it, 'en'); renderFinalPaneState(it, 'en'); }

    const changes = it.changes || [];
    $('change-list').innerHTML = changes.length
      ? changes.map((c) => {
          const m = CHG_LABEL[c.type] || CHG_LABEL.keep;
          return `<li><span class="chg-tag ${m.cls}">${m.text}</span><span>${escHtml(c.text)}</span></li>`;
        }).join('')
      : `<li><span class="chg-tag chg-keep">原稿</span><span>左看原稿、中看拟改、右栏直接定稿；悬停段落可一键「采用此段 →」。</span></li>`;

    const ev = $('evidence-box');
    if (it.evidenceNote) { ev.hidden = false; ev.textContent = `核验依据：${it.evidenceNote}`; }
    else ev.hidden = true;

    if (document.activeElement !== $('owner-note') && $('owner-note').value !== st.ownerNote) {
      $('owner-note').value = st.ownerNote;
    }
    $('note-saved').textContent = st.ownerNote.trim() ? '已记录' : '';

    const visible = getVisibleRevItems();
    const idx = visible.findIndex((x) => x.id === it.id);
    $('btn-prev').disabled = idx <= 0;
    $('btn-next').disabled = idx < 0 || idx >= visible.length - 1;
  }

  function renderWorkflowStage() {
    if (!app.revState) return;
    const stage = app.revState.workflowStage || 'macro';
    const snap = app.revState.baselineSnapshot;
    const reqs = app.revState.localRequests || [];
    const openReqs = reqs.filter((r) => r.status !== 'resolved');
    const items = app.manuscript?.items || [];
    const needSync = items.filter((it) => getRevItemState(it.id).zhNeedsEnSync);

    for (const btn of $('stage-stepper').querySelectorAll('[data-stage]')) {
      btn.setAttribute('aria-selected', String(btn.dataset.stage === stage));
    }

    const localBadge = $('stage-local-badge');
    localBadge.hidden = openReqs.length === 0;
    localBadge.textContent = String(openReqs.length);

    const transBadge = $('stage-trans-badge');
    transBadge.hidden = needSync.length === 0;
    transBadge.textContent = String(needSync.length);

    const lockPill = $('baseline-lock-pill');
    if (snap?.lockedAt) {
      lockPill.hidden = false;
      const fullLabel = snap.label || '已锁初版';
      lockPill.textContent = `✓ ${fullLabel}`;
      lockPill.title = fullLabel;
    } else {
      lockPill.hidden = true;
    }

    $('btn-zh-vs-baseline').hidden = !snap;
    $('btn-en-vs-baseline').hidden = !snap;

    $('btn-lock-baseline').hidden = stage !== 'macro';
    $('btn-copy-local-queue').hidden = stage !== 'local';
    $('btn-enter-translation').hidden = stage !== 'local';
    $('btn-toggle-trans-panel').hidden = stage !== 'translation';
    $('btn-copy-trans-queue').hidden = stage !== 'translation';
    $('btn-stage-push').hidden = true; // Topbar already provides primary Push button

    // Stage 2 Local Fine-Tuning Panel (single slim bar; queue collapses when empty)
    const curReqs = reqs.filter((r) => r.itemId === app.activeId);
    $('local-finetune-panel').hidden = stage !== 'local' && !curReqs.some((r) => r.status !== 'resolved');
    const shownReqs = app.showAllLocal ? reqs : curReqs;
    $('btn-toggle-all-local').setAttribute('aria-pressed', String(app.showAllLocal));
    $('btn-toggle-all-local').textContent = app.showAllLocal ? `全篇 (${reqs.length})` : `队列 (${curReqs.length}/${reqs.length})`;

    const reqList = $('local-req-list');
    if (!shownReqs.length) {
      reqList.hidden = true;
      reqList.innerHTML = '';
    } else {
      reqList.hidden = false;
      reqList.innerHTML = shownReqs.map((r) => {
        const stLabel = r.status === 'resolved' ? '已完成' : (r.status === 'proposed' ? 'AI 已提案' : '待 AI 微调');
        const stCls = r.status === 'resolved' ? 'status-approved' : (r.status === 'proposed' ? 'status-pushed' : 'status-needs_work');
        return `
          <div class="local-req-card ${r.status === 'resolved' ? 'is-resolved' : ''}">
            <div class="local-req-main">
              <div class="local-req-top">
                <strong>${escHtml(r.id)}</strong>
                <span class="skill-badge">${escHtml(r.itemCode || r.itemId)}</span>
                <span class="skill-badge">${r.lang === 'en' ? 'EN' : 'ZH'}</span>
                <span class="status-pill ${stCls}">${stLabel}</span>
                <span class="muted">${escHtml(r.localTime || '')}</span>
              </div>
              ${r.selectedText ? `<div class="local-req-span">“${escHtml(r.selectedText)}”</div>` : ''}
              <div>${escHtml(r.instruction)}</div>
            </div>
            <div class="local-req-actions">
              ${app.showAllLocal && r.itemId !== app.activeId ? `<button type="button" class="btn btn-sm btn-quiet" data-loc-jump="${escHtml(r.itemId)}">定位</button>` : ''}
              <button type="button" class="btn btn-sm btn-subtle" data-loc-prompt="${escHtml(r.id)}" data-loc-item="${escHtml(r.itemId)}">复制给 AI</button>
              <button type="button" class="btn btn-sm btn-quiet" data-loc-toggle="${escHtml(r.id)}" data-loc-next="${r.status === 'resolved' ? 'open' : 'resolved'}">${r.status === 'resolved' ? '重开' : '标为完成'}</button>
              <button type="button" class="btn btn-sm btn-quiet" style="color:var(--al-red)" data-loc-del="${escHtml(r.id)}">删</button>
            </div>
          </div>
        `;
      }).join('');
    }

    // Stage 3 Translation & Submission Panel (collapsed by default to keep top chrome ultra-slim!)
    const chk = app.revState.submissionChecklist || {};
    let doneCnt = 0;
    for (const inp of $('submission-checklist').querySelectorAll('input[data-sub-chk]')) {
      const val = Boolean(chk[inp.dataset.subChk]);
      inp.checked = val;
      if (val) doneCnt++;
    }
    $('trans-chk-progress').textContent = `${doneCnt} / 4`;
    $('trans-pill-progress').textContent = `${doneCnt}/4`;
    $('btn-toggle-trans-panel').setAttribute('aria-expanded', String(stage === 'translation' && app.transPanelOpen));
    $('translation-stage-panel').hidden = stage !== 'translation' || !app.transPanelOpen;
    if (stage === 'translation' && app.transPanelOpen) {
      const anchors = app.revState.anchorStatus || {};
      const drifted = items.filter((it) => anchors[it.id] === 'drifted').length;
      const unpushed = items.filter((it) => getRevItemState(it.id).status === 'approved').length;
      const comp = app.revState.lastCompile;
      const compErr = comp ? (comp.errorCount || 0) : null;
      $('trans-readiness-metrics').innerHTML = `
        <span class="trans-metric-pill ${needSync.length ? 'warn' : 'ok'}">待译：${needSync.length} 段</span>
        <span class="trans-metric-pill ${openReqs.length ? 'warn' : 'ok'}">未结微调：${openReqs.length}</span>
        <span class="trans-metric-pill ${unpushed ? 'warn' : 'ok'}">待推：${unpushed}</span>
        <span class="trans-metric-pill ${drifted ? 'warn' : 'ok'}">漂移：${drifted}</span>
        <span class="trans-metric-pill ${compErr === 0 ? 'ok' : (compErr ? 'warn' : '')}">编译：${comp ? `${compErr} 报错` : '未编译'}</span>
      `;
      $('trans-queue-mini').innerHTML = needSync.length
        ? needSync.map((it) => `
            <div class="trans-mini-row">
              <span><strong>${escHtml(it.code)}</strong> · ${escHtml(it.title)}</span>
              <span>
                <button type="button" class="btn btn-sm btn-quiet" data-trans-jump="${escHtml(it.id)}">定位</button>
                <button type="button" class="btn btn-sm btn-subtle" data-trans-prompt="${escHtml(it.id)}">复制翻译指令</button>
              </span>
            </div>
          `).join('')
        : `<div class="muted">✓ 全部已改中文均已对齐英文 LaTeX，可直接点右上角「推送」。</div>`;
    }
  }

  function renderHubDirectoryTree() {
    const tree = $('hub-dir-tree');
    if (!tree) return;
    const wsItems = app.workspaces?.items || [];
    const realWs = wsItems.filter((w) => w.id !== 'demo-workspace');
    const list = realWs.length ? realWs : wsItems;
    const q = (app.hubDirSearch || '').trim().toLowerCase();
    const kicker = $('hub-dir-kicker');
    if (kicker) kicker.textContent = `论文目录 · ${list.length} 篇`;

    const curItems = app.manuscript?.items || [];
    const curSecs = app.manuscript?.sections || [];

    tree.innerHTML = list.map((w, idx) => {
      const shortName = (w.name || w.id).split('·')[0].trim();
      const shortVenue = (w.venue || '').replace(/IEEE Transactions on Cybernetics/i, 'IEEE TCYB').replace(/ACL 2027 Main.*/i, 'ACL Main').replace(/IEEE ICME 2027.*/i, 'ICME 2027');
      const isAct = Boolean(w.active);
      let chapsHtml = '';
      if (isAct && curSecs.length) {
        const filteredSecs = curSecs.filter((s) => {
          if (!q) return true;
          return `${shortName} ${s.code} ${s.title} ${s.title_zh || ''}`.toLowerCase().includes(q);
        });
        chapsHtml = `<div class="hub-chap-list">${filteredSecs.map((s) => {
          const secItems = curItems.filter((it) => it.section === s.id);
          const firstItem = secItems[0];
          const allLocked = secItems.length > 0 && secItems.every((it) => getRevItemState(it.id).zhLocked);
          const isCur = app.activeSection === s.id || (firstItem && app.activeId === firstItem.id);
          const label = s.title_zh || s.title;
          return `
            <div class="hub-chap-row ${isCur ? 'is-current' : ''} ${allLocked ? 'is-locked-chap' : ''}" data-hub-sec="${escHtml(s.id)}" data-hub-first="${escHtml(firstItem?.id || '')}">
              <span class="hub-chap-main">
                <span class="hub-chap-code">${escHtml(s.code)}</span>
                <span class="hub-chap-name">${escHtml(label)}</span>
                ${allLocked ? `<span class="hub-chap-lock-ico" title="本章中文已全部锁定">${ICON_LOCK_CLOSED}</span>` : ''}
              </span>
              <button type="button" class="hub-chap-studio" data-hub-studio="${escHtml(firstItem?.id || '')}" title="进入单节精修">精修</button>
            </div>
          `;
        }).join('')}</div>`;
      } else if (q && !`${w.name} ${w.venue}`.toLowerCase().includes(q)) {
        return '';
      }
      return `
        <div class="hub-paper-group ${isAct ? 'is-active' : ''}">
          <button type="button" class="hub-paper-head" data-hub-ws="${escHtml(w.id)}">
            <span class="hub-paper-title"><span class="paper-tab-dot"></span><span>${String(idx + 1).padStart(2, '0')} · ${escHtml(shortName)}</span></span>
            <span class="hub-paper-count">${w.approvedCount || 0}/${w.itemCount || 0}</span>
          </button>
          <div class="hub-paper-sub">${escHtml(shortVenue)}</div>
          <div class="hub-paper-pills">
            <button type="button" class="hub-paper-pill ${isAct && app.revisionView === 'editor' ? 'is-on' : ''}" data-hub-open-full="${escHtml(w.id)}">编辑</button>
            <button type="button" class="hub-paper-pill ${isAct && app.revisionView === 'translate' ? 'is-on' : ''}" data-hub-open-trans="${escHtml(w.id)}">翻译</button>
            <button type="button" class="hub-paper-pill" data-hub-open-studio="${escHtml(w.id)}">原版PDF</button>
            <button type="button" class="hub-paper-pill" data-hub-open-pdf="${escHtml(w.id)}">弹窗PDF</button>
          </div>
          ${chapsHtml}
        </div>
      `;
    }).join('');
  }

  function renderFullPaperCellPair(it, langKey) {
    const isEn = langKey === 'en';
    const st = getRevItemState(it.id);
    const isLocked = !isEn && st.zhLocked;
    const origText = isEn ? it.orig_en : getEffectiveOrigZh(it);
    const aiText = isEn ? it.rev_en : it.rev_zh;
    const finalText = isEn ? st.rev_en : st.rev_zh;

    const cmpAi = (origText.trim() === aiText.trim() && finalText.trim() !== origText.trim()) ? finalText : aiText;
    const dAi = renderDiffViews(origText, cmpAi, isEn);
    const dFin = renderDiffViews(origText, finalText, isEn);
    const enCls = isEn ? ' is-en' : '';

    const aiBar = isLocked
      ? ''
      : `<div class="fp-cell-bar"><button type="button" class="fp-cell-action" data-fp-fill="${escHtml(it.id)}" data-fp-fill-lang="${langKey}" title="将拟改内容填入右侧定稿">填入右栏</button></div>`;

    return `
      <div class="fp-cols-grid">
        <div class="fp-cell col-orig${enCls}">
          <div class="fp-prose">${dAi.origHtml || formatFragment(origText, isEn)}</div>
        </div>
        <div class="fp-cell col-ai${enCls}">
          ${aiBar}
          <div class="fp-prose">${dAi.revHtml || formatFragment(aiText, isEn)}</div>
        </div>
        <div class="fp-cell col-final${enCls}" data-fp-edit-cell="${escHtml(it.id)}" data-fp-edit-lang="${langKey}">
          <div class="fp-prose">${dFin.revHtml || formatFragment(finalText, isEn)}</div>
        </div>
      </div>
    `;
  }

  function renderFullPaperTranslateRow(it) {
    const st = getRevItemState(it.id);
    const origZh = getEffectiveOrigZh(it);
    const dZh = renderDiffViews(origZh, st.rev_zh, false);
    const showEnDiff = Boolean(app.fpTransDiffMap[it.id]);
    const dEn = renderDiffViews(it.orig_en, st.rev_en, true);
    const integ = checkLatexIntegrity(it.orig_en, st.rev_en);

    const zhEditBtn = st.zhLocked
      ? `<span class="locked-state-pill">${ICON_LOCK_CLOSED} 中文已锁定</span>`
      : `<button type="button" class="fp-cell-action always-show" data-fp-start-edit="${escHtml(it.id)}" data-fp-edit-lang="zh">${ICON_EDIT}<span>编辑中文</span></button>`;

    const integBadge = integ.ok
      ? (integ.hasAnchors ? `<span class="integrity-pill ok" title="${escHtml(integ.summary)}">${ICON_CHECK} 锚点完整</span>` : '')
      : `<span class="integrity-pill warn" title="${escHtml(integ.summary)}">缺 ${integ.issueCount} 处锚点</span>`;

    const enContent = showEnDiff
      ? (dEn.inlineHtml || formatFragment(st.rev_en, true))
      : (dEn.revHtml || formatFragment(st.rev_en, true));

    return `
      <div class="fp-trans-grid">
        <div class="fp-trans-zh-col ${st.zhLocked ? 'is-zh-locked' : ''}" data-fp-edit-cell="${escHtml(it.id)}" data-fp-edit-lang="zh">
          <div class="fp-trans-meta-bar">
            <span class="fp-trans-meta-left">${zhEditBtn}</span>
            <span class="fp-trans-meta-right"><span class="count-pill">${countTextUnits(st.rev_zh, false)}</span></span>
          </div>
          <div class="fp-prose">${dZh.revHtml || formatFragment(st.rev_zh, false)}</div>
        </div>
        <div class="fp-trans-en-col" data-fp-edit-cell="${escHtml(it.id)}" data-fp-edit-lang="en">
          <div class="fp-trans-meta-bar">
            <span class="fp-trans-meta-left">
              ${integBadge}
              ${st.zhNeedsEnSync ? `<span class="sync-pill">待译英文</span>` : `<span class="status-pill status-approved">已对齐</span>`}
              <span class="count-pill">${countTextUnits(st.rev_en, true)}</span>
            </span>
            <span class="fp-trans-meta-right">
              <button type="button" class="btn btn-sm btn-quiet" data-fp-trans-diff="${escHtml(it.id)}" aria-pressed="${String(showEnDiff)}" title="切换显示英文红删蓝增对比">${showEnDiff ? '关闭对比' : '比原英文'}</button>
              <button type="button" class="btn btn-sm btn-subtle" data-fp-copy-trans="${escHtml(it.id)}" title="复制带 Active Skills 与中文定稿的中译英提示词">复制翻译指令</button>
              ${st.zhNeedsEnSync ? `<button type="button" class="btn btn-sm btn-subtle" data-fp-mark-synced="${escHtml(it.id)}" title="确认当前英文译稿已同步，清除待译状态">标为已译</button>` : ''}
              <button type="button" class="btn btn-sm btn-subtle" data-fp-start-edit="${escHtml(it.id)}" data-fp-edit-lang="en">${ICON_EDIT}<span>编辑英文</span></button>
            </span>
          </div>
          <div class="fp-prose">${enContent}</div>
        </div>
      </div>
    `;
  }

  function wireFullPaperScrollSpy() {
    if (app.fpScrollObserver) {
      app.fpScrollObserver.disconnect();
      app.fpScrollObserver = null;
    }
    const root = $('fullpaper-reader');
    if (!root || !app.fullPaperMode || typeof IntersectionObserver === 'undefined') return;
    const blocks = [...root.querySelectorAll('.fp-sec-block[data-fp-section]')];
    if (!blocks.length) return;
    app.fpScrollObserver = new IntersectionObserver((entries) => {
      const visible = entries.filter((en) => en.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (!visible.length) return;
      const secId = visible[0].target.dataset.fpSection;
      if (!secId) return;
      for (const tab of $('section-nav').querySelectorAll('.sec-tab')) {
        tab.classList.toggle('is-scroll-active', tab.dataset.sec === secId);
      }
    }, { root, rootMargin: '-8% 0px -75% 0px', threshold: 0 });
    blocks.forEach((b) => app.fpScrollObserver.observe(b));
  }

  function renderFullPaperReader() {
    const body = $('fp-sections-body');
    if (!body || !app.manuscript) return;
    const ms = app.manuscript;
    const items = ms.items || [];
    const isTrans = app.fpSubMode === 'translate';
    $('fp-sheet-title').textContent = `${ms.brandName || 'Paper'} · ${ms.targetVenue || ''}`;
    if ($('fp-masthead-title')) $('fp-masthead-title').textContent = ms.brandName || 'Paper Workbench';
    if ($('fp-masthead-venue')) $('fp-masthead-venue').textContent = ms.targetVenue || 'LaTeX Manuscript';

    let shown = app.activeSection === 'all' ? items : items.filter((it) => it.section === app.activeSection);
    if (isTrans) {
      if (app.fpTransFilter === 'pending') shown = shown.filter((it) => getRevItemState(it.id).zhNeedsEnSync);
      else if (app.fpTransFilter === 'locked') shown = shown.filter((it) => getRevItemState(it.id).zhLocked);
    }

    if (!shown.length) {
      body.innerHTML = `<div style="padding:36px 24px;"><div class="unchanged-banner">${isTrans && app.fpTransFilter === 'pending' ? '全部章节的中文修改均已对齐英文 LaTeX，当前无待译段落。' : (isTrans && app.fpTransFilter === 'locked' ? '尚未锁定任何中文定稿章节。在章节标题栏点击「锁定中文」即可归档定稿。' : '当前章节暂无内容。')}</div></div>`;
      return;
    }

    body.innerHTML = shown.map((it) => {
      const st = getRevItemState(it.id);
      const shortTitle = (it.title || '').includes(' · ') ? it.title.split(' · ')[0] : (it.title || '');
      const statusMeta = REV_STATUS_META[st.status] || REV_STATUS_META.unchanged;
      const showStatusPill = st.status === 'approved' || st.status === 'pushed' || st.status === 'needs_work';
      const secLockedCls = (!isTrans && app.fpLang === 'zh' && st.zhLocked) ? ' is-zh-locked' : '';
      const lockBtn = `<button type="button" class="btn btn-lock-toggle" data-fp-lock="${escHtml(it.id)}" aria-pressed="${String(st.zhLocked)}" title="${st.zhLocked ? '点击解锁，恢复本节中文编辑权限' : '中文全部确定后加锁：整体变暗且不可修改'}">${st.zhLocked ? ICON_LOCK_CLOSED : ICON_LOCK_OPEN}<span>${st.zhLocked ? '中文已锁定 · 解锁' : '锁定中文'}</span></button>`;
      const syncHint = (!isTrans && st.zhNeedsEnSync)
        ? `<button type="button" class="sync-pill" data-fp-go-trans="${escHtml(it.id)}" title="中文已改动，点击前往中英翻译视图同步英文">待译英文</button>`
        : '';

      const inner = isTrans ? renderFullPaperTranslateRow(it) : renderFullPaperCellPair(it, app.fpLang);
      return `
        <section class="fp-sec-block${secLockedCls}" id="fp-sec-${escHtml(it.id)}" data-fp-section="${escHtml(it.section)}">
          <div class="fp-sec-head">
            <div class="fp-sec-title-group">
              <h2 class="fp-sec-title"><span class="fp-sec-code">${escHtml(it.code)}</span>${escHtml(shortTitle)}</h2>
              ${syncHint}
              ${showStatusPill ? `<span class="status-pill ${statusMeta.cls}">${escHtml(statusMeta.label)}</span>` : ''}
            </div>
            <div class="fp-sec-actions">
              ${lockBtn}
              <button type="button" class="btn btn-sm btn-quiet" data-fp-approve="${escHtml(it.id)}">${st.status === 'approved' || st.status === 'pushed' ? '已确认' : '确认'}</button>
              <button type="button" class="btn btn-sm btn-subtle" data-fp-to-studio="${escHtml(it.id)}">单节精修</button>
            </div>
          </div>
          ${inner}
        </section>
      `;
    }).join('');
    wireFullPaperScrollSpy();
  }

  function openFullPaperInlineEditor(cellEl) {
    if (!cellEl || cellEl.classList.contains('is-editing')) return;
    const iid = cellEl.dataset.fpEditCell;
    const langKey = cellEl.dataset.fpEditLang;
    const it = getRevItem(iid);
    if (!it) return;
    const st = getRevItemState(iid);
    if (langKey === 'zh' && st.zhLocked) {
      showToast(`${it.code} 中文已锁定，请先点击右上角「解锁」后再修改`);
      return;
    }
    const curVal = langKey === 'en' ? st.rev_en : st.rev_zh;
    const proseEl = cellEl.querySelector('.fp-prose');
    const prevHeight = proseEl ? Math.max(96, proseEl.offsetHeight) : 120;

    cellEl.classList.add('is-editing');
    const ta = document.createElement('textarea');
    ta.className = 'fp-inline-ta';
    if (langKey === 'en') { ta.lang = 'en'; ta.spellcheck = true; }
    ta.value = curVal;
    ta.style.height = `${prevHeight}px`;

    if (proseEl) {
      proseEl.replaceWith(ta);
    } else {
      cellEl.innerHTML = '';
      cellEl.appendChild(ta);
    }

    const resize = () => { ta.style.height = 'auto'; ta.style.height = `${Math.max(prevHeight, ta.scrollHeight + 4)}px`; };
    resize();
    ta.focus();

    let composing = false;
    let closed = false;
    const saveVal = (val) => {
      const latestSt = getRevItemState(iid);
      if (langKey === 'zh' && latestSt.zhLocked) return;
      if (langKey === 'en') {
        const nextStatus = latestSt.status === 'unchanged' && val.trim() !== it.orig_en.trim() ? 'pending' : latestSt.status;
        queueRevSave(iid, { rev_en: val, zhNeedsEnSync: false, enSyncedAt: nowIso(), status: nextStatus });
      } else {
        const origZh = getEffectiveOrigZh(it);
        const matchesAi = val.trim() === it.rev_zh.trim();
        const matchesOrig = val.trim() === origZh.trim();
        const needsSync = !matchesAi && !(matchesOrig && latestSt.rev_en.trim() === it.orig_en.trim());
        const nextStatus = matchesOrig && latestSt.rev_en.trim() === it.orig_en.trim() ? 'unchanged' : (latestSt.status === 'unchanged' ? 'pending' : latestSt.status);
        queueRevSave(iid, { rev_zh: val, zhNeedsEnSync: needsSync, zhEditedAt: nowIso(), status: nextStatus });
      }
      renderRevStats();
    };
    ta.addEventListener('compositionstart', () => { composing = true; });
    ta.addEventListener('compositionend', () => { composing = false; saveVal(ta.value); resize(); });
    ta.addEventListener('input', () => { resize(); if (!composing) saveVal(ta.value); });

    const closeEditor = () => {
      if (closed) return;
      closed = true;
      saveVal(ta.value);
      cellEl.classList.remove('is-editing');
      const scroller = $('fullpaper-reader');
      const savedTop = scroller ? scroller.scrollTop : 0;
      renderFullPaperReader();
      renderRevStats();
      if (scroller) scroller.scrollTop = savedTop;
    };
    ta.addEventListener('blur', closeEditor);
    ta.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ta.blur(); } });
  }

  // =========================================================================
  // OVERLEAF-STYLE SPLIT WORKBENCH: WORKSPACE A | WORKSPACE B | PDF PREVIEW
  // =========================================================================
  function getVersionASourceSnapshot() {
    const activeA = app.revState?.activeVersionA || (app.revState?.baselineSnapshot ? 'baseline' : 'orig');
    if (activeA === 'orig') return null;
    const hist = app.revState?.versionSnapshots || [];
    const hit = hist.find((s) => s.id === activeA);
    if (hit) return hit;
    return app.revState?.baselineSnapshot || null;
  }

  function getVersionAText(item, langKey) {
    if (!item) return '';
    const isEn = langKey === 'en';
    const snap = getVersionASourceSnapshot();
    const rec = snap?.items?.[item.id];
    if (rec) {
      const val = isEn ? rec.rev_en : rec.rev_zh;
      if (typeof val === 'string') return val;
    }
    return isEn ? (item.orig_en || '') : getEffectiveOrigZh(item);
  }

  function renderOvVersionASelect() {
    const sel = $('ov-a-select');
    if (!sel) return;
    const activeA = app.revState?.activeVersionA || (app.revState?.baselineSnapshot ? 'baseline' : 'orig');
    const hist = [...(app.revState?.versionSnapshots || [])];
    const base = app.revState?.baselineSnapshot;
    if (base && !hist.some((s) => s.id === base.id)) {
      hist.unshift({ ...base, id: base.id || 'baseline' });
    }
    const opts = [];
    for (const s of hist) {
      const sid = s.id || 'baseline';
      opts.push(`<option value="${escHtml(sid)}" ${activeA === sid || (activeA === 'baseline' && sid === (base?.id || 'baseline')) ? 'selected' : ''}>${escHtml(s.label || '已定基准 A')}</option>`);
    }
    opts.push(`<option value="orig" ${activeA === 'orig' || !hist.length ? 'selected' : ''}>原始初稿（原稿）</option>`);
    sel.innerHTML = opts.join('');
  }

  function renderOvSectionSelect() {
    const sel = $('ov-sec-select');
    if (!sel) return;
    const items = app.manuscript?.items || [];
    if (!items.length) {
      sel.innerHTML = '<option value="">无章节</option>';
      return;
    }
    if (!items.some((x) => x.id === app.activeId)) app.activeId = items[0].id;
    sel.innerHTML = items.map((it) => {
      const st = getRevItemState(it.id);
      const shortTitle = (it.title || '').includes(' · ') ? it.title.split(' · ')[0] : (it.title || '');
      const lockMark = st.zhLocked ? '🔒 ' : '';
      return `<option value="${escHtml(it.id)}" ${it.id === app.activeId ? 'selected' : ''}>${lockMark}${escHtml(it.code)} · ${escHtml(shortTitle)}</option>`;
    }).join('');
    const idx = items.findIndex((x) => x.id === app.activeId);
    $('btn-ov-prev-sec').disabled = idx <= 0;
    $('btn-ov-next-sec').disabled = idx < 0 || idx >= items.length - 1;
  }

  let ovGutterMirror = null;
  function syncOvGutter() {
    const ta = $('ov-b-editor');
    const gutter = $('ov-b-gutter');
    if (!ta || !gutter) return;
    const lines = (ta.value || '').split('\n');
    const cs = getComputedStyle(ta);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const innerW = Math.max(80, ta.clientWidth - padL - padR);
    if (!ovGutterMirror) {
      ovGutterMirror = document.createElement('div');
      ovGutterMirror.className = 'ov-gutter-mirror';
      ovGutterMirror.setAttribute('aria-hidden', 'true');
      document.body.appendChild(ovGutterMirror);
    }
    ovGutterMirror.style.width = `${innerW}px`;
    ovGutterMirror.style.fontFamily = cs.fontFamily;
    ovGutterMirror.style.fontSize = cs.fontSize;
    ovGutterMirror.style.lineHeight = cs.lineHeight;
    ovGutterMirror.style.letterSpacing = cs.letterSpacing;
    ovGutterMirror.innerHTML = lines.map((ln) => `<div>${escHtml(ln) || '&nbsp;'}</div>`).join('');
    const rows = ovGutterMirror.children;
    const fallbackH = parseFloat(cs.lineHeight) || 23;
    const html = [];
    for (let i = 0; i < lines.length; i++) {
      const h = rows[i] ? Math.max(fallbackH, rows[i].getBoundingClientRect().height) : fallbackH;
      html.push(`<span class="ov-gutter-num" style="height:${h.toFixed(2)}px;line-height:${fallbackH.toFixed(2)}px">${i + 1}</span>`);
    }
    gutter.innerHTML = html.join('');
    gutter.scrollTop = ta.scrollTop;
  }

  function updateOvCursorPos() {
    const ta = $('ov-b-editor');
    const posEl = $('ov-cursor-pos');
    if (!ta || !posEl) return;
    const pos = ta.selectionStart || 0;
    const before = ta.value.slice(0, pos);
    const parts = before.split('\n');
    posEl.textContent = `行 ${parts.length} · 列 ${parts[parts.length - 1].length + 1}`;
  }

  function renderOvPaneA() {
    const body = $('ov-a-body');
    const stat = $('ov-a-diff-stat');
    if (!body) return;
    const it = getRevItem(app.activeId);
    if (!it) {
      body.innerHTML = '';
      if (stat) stat.textContent = '无内容';
      return;
    }
    const isEn = app.ovLang === 'en';
    const st = getRevItemState(it.id);
    const textA = getVersionAText(it, app.ovLang);
    const textB = isEn ? st.rev_en : st.rev_zh;

    body.classList.toggle('is-serif', !app.ovFontMono);
    const linesA = textA.split('\n');
    if (!app.ovShowDiff || textA.trim() === textB.trim()) {
      body.innerHTML = linesA.map((ln, idx) =>
        `<div class="ov-code-line"><span class="ov-ln">${idx + 1}</span><span class="ov-line-txt">${escHtml(ln) || ' '}</span></div>`
      ).join('');
      if (stat) stat.textContent = textA.trim() === textB.trim() ? '工作区 B 与基准 A 完全一致' : '只读基准参考（差异标红已关闭）';
      return;
    }

    const d = renderDiffViews(textA, textB, isEn);
    // Split rendered original diff HTML by newlines while keeping line numbers
    const rawLines = [];
    let curLine = '';
    for (const op of d.ops) {
      if (op.type === 'add') continue;
      const chunks = op.text.split('\n');
      for (let c = 0; c < chunks.length; c++) {
        if (c > 0) { rawLines.push(curLine); curLine = ''; }
        if (!chunks[c]) continue;
        const safe = escHtml(chunks[c]);
        curLine += op.type === 'del' ? `<span class="diff-del">${safe}</span>` : safe;
      }
    }
    rawLines.push(curLine);
    body.innerHTML = rawLines.map((htmlLn, idx) => {
      const hasDiff = htmlLn.includes('class="diff-del"');
      return `<div class="ov-code-line ${hasDiff ? 'has-diff' : ''}"><span class="ov-ln">${idx + 1}</span><span class="ov-line-txt">${htmlLn || ' '}</span></div>`;
    }).join('');
    if (stat) {
      stat.innerHTML = `相对 A：<span class="stat-red">删改 ${d.delChars}</span> · <span class="stat-bold">新增 ${d.addChars}</span>`;
    }
  }

  function renderOvEditorB() {
    const it = getRevItem(app.activeId);
    const ta = $('ov-b-editor');
    if (!it || !ta) return;
    const isEn = app.ovLang === 'en';
    const st = getRevItemState(it.id);
    const curVal = isEn ? st.rev_en : st.rev_zh;
    const isLocked = !isEn && st.zhLocked;

    renderOvVersionASelect();
    renderOvSectionSelect();

    $('ov-pane-b').classList.toggle('is-zh-locked', isLocked);
    $('ov-b-lock-notice').hidden = !isLocked;
    ta.readOnly = isLocked;
    ta.lang = isEn ? 'en' : 'zh-CN';
    ta.spellcheck = isEn;
    ta.classList.toggle('is-mono', app.ovFontMono);
    ta.classList.toggle('is-serif', !app.ovFontMono);
    $('btn-ov-font-mode').setAttribute('aria-pressed', String(app.ovFontMono));
    $('btn-ov-font-mode').textContent = app.ovFontMono ? '等宽' : '衬线';

    if (document.activeElement !== ta || ta.dataset.boundKey !== `${it.id}:${app.ovLang}`) {
      ta.value = curVal;
      ta.dataset.boundKey = `${it.id}:${app.ovLang}`;
      ta.scrollTop = 0;
    }
    syncOvGutter();
    updateOvCursorPos();

    // Lock button, Approve button, Restore from A button
    const lockBtn = $('btn-ov-zh-lock');
    lockBtn.setAttribute('aria-pressed', String(st.zhLocked));
    $('ov-zh-lock-label').textContent = st.zhLocked ? '已锁 · 解锁' : '锁定中文';
    $('btn-ov-a-to-b').disabled = isLocked;
    $('btn-ov-approve').textContent = (st.status === 'approved' || st.status === 'pushed') ? '已确认 ✓' : '确认';
    $('btn-ov-approve').setAttribute('aria-pressed', String(st.status === 'approved' || st.status === 'pushed'));

    // Footer metrics & integrity
    $('ov-b-count').textContent = countTextUnits(curVal, isEn);
    const integ = checkLatexIntegrity(it.orig_en, st.rev_en);
    const integEl = $('ov-en-integrity');
    integEl.hidden = !isEn || (!integ.hasAnchors && integ.ok);
    integEl.className = `integrity-pill ${integ.ok ? 'ok' : 'warn'}`;
    integEl.textContent = integ.ok ? '锚点完整' : `缺 ${integ.issueCount} 锚点`;
    integEl.title = integ.summary;

    $('ov-sync-badge').hidden = !st.zhNeedsEnSync;
    $('ov-note-drawer').hidden = !app.ovNoteOpen;
    $('btn-ov-note-toggle').setAttribute('aria-pressed', String(app.ovNoteOpen));
    $('btn-ov-note-toggle').textContent = st.ownerNote.trim() ? '批注 •' : '批注';
    if (document.activeElement !== $('ov-b-note')) $('ov-b-note').value = st.ownerNote || '';
  }

  function renderOvPaperSectionInner(it) {
    const isEn = app.ovLang === 'en';
    const st = getRevItemState(it.id);
    const textA = getVersionAText(it, app.ovLang);
    const textB = isEn ? st.rev_en : st.rev_zh;
    if (app.ovShowDiff && textA.trim() !== textB.trim()) {
      const d = renderDiffViews(textA, textB, isEn);
      return d.revHtml || formatFragment(textB, isEn);
    }
    return formatFragment(textB, isEn);
  }

  function refreshOvCompiledPdfFrame(forceReload = false) {
    const frame = $('ov-compiled-pdf-frame');
    const empty = $('ov-compiled-pdf-empty');
    if (!frame || !empty) return;
    const hasPdf = Boolean(app.latex?.hasCachedPdf);
    frame.hidden = !hasPdf;
    empty.hidden = hasPdf;
    if (!hasPdf) {
      frame.removeAttribute('src');
      app.ovCompiledLoadedKey = '';
      return;
    }
    const wsKey = `${app.workspaces?.activeId || 'default'}:${app.revState?.lastCompile?.finishedAt || 'init'}`;
    if (forceReload || app.ovCompiledLoadedKey !== wsKey) {
      app.ovCompiledLoadedKey = wsKey;
      frame.src = `/api/latex/pdf?ws=${encodeURIComponent(app.workspaces?.activeId || 'default')}&t=${Date.now()}#view=FitH`;
    }
  }

  function renderOvPdfPreview(scrollActiveIntoView = false) {
    const ms = app.manuscript;
    if (!ms) return;
    $('ov-zoom-label').textContent = `${app.ovZoom}%`;
    const pageEl = $('ov-paper-page');
    if (pageEl) {
      pageEl.style.fontSize = `${(app.ovZoom / 100).toFixed(2)}em`;
      pageEl.style.maxWidth = `${Math.round(780 * (app.ovZoom / 100))}px`;
    }

    if (app.ovPdfMode === 'compiled') {
      refreshOvCompiledPdfFrame(false);
      return;
    }

    const items = ms.items || [];
    const lockedCnt = items.filter((it) => getRevItemState(it.id).zhLocked).length;
    const snap = getVersionASourceSnapshot();
    $('ov-paper-venue').textContent = ms.targetVenue || 'LaTeX Manuscript';
    $('ov-paper-title').textContent = ms.paperTitle || ms.brandName || 'Paper Workbench';
    $('ov-paper-meta').textContent = `${app.ovLang === 'en' ? 'English LaTeX 实时排版' : '中文实时排版'} · 对比基准：${snap ? (snap.label || '基准 A') : '原始初稿'} · 共 ${items.length} 节${lockedCnt ? ` · 已锁 ${lockedCnt} 节` : ''}`;

    const shown = app.ovPdfScope === 'current'
      ? items.filter((it) => it.id === app.activeId)
      : (app.activeSection === 'all' ? items : items.filter((it) => it.section === app.activeSection));

    const body = $('ov-paper-body');
    const enCls = app.ovLang === 'en' ? ' is-en' : '';
    body.innerHTML = shown.map((it) => {
      const st = getRevItemState(it.id);
      const isAct = it.id === app.activeId;
      const isLocked = app.ovLang === 'zh' && st.zhLocked;
      const shortTitle = (it.title || '').includes(' · ') ? it.title.split(' · ')[0] : (it.title || '');
      return `
        <section class="ov-paper-sec ${isAct ? 'is-active-sec' : ''} ${isLocked ? 'is-zh-locked' : ''}" id="ov-pdf-sec-${escHtml(it.id)}" data-ov-jump-id="${escHtml(it.id)}" title="点击定位到工作区 B 编辑此节">
          <div class="ov-paper-sec-head">
            <h2 class="ov-paper-sec-title"><span class="ov-paper-sec-code">${escHtml(it.code)}</span>${escHtml(shortTitle)}</h2>
            <span class="ov-paper-sec-badges">
              ${st.zhLocked ? `<span class="locked-state-pill">${ICON_LOCK_CLOSED} 已锁</span>` : ''}
              ${st.zhNeedsEnSync ? `<span class="sync-pill">待译</span>` : ''}
            </span>
          </div>
          <div class="ov-paper-prose${enCls}" id="ov-pdf-prose-${escHtml(it.id)}">${renderOvPaperSectionInner(it)}</div>
        </section>
      `;
    }).join('');

    if (scrollActiveIntoView && app.activeId) {
      const target = $(`ov-pdf-sec-${app.activeId}`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function updateOvLiveSectionFast(itemId) {
    const it = getRevItem(itemId);
    if (!it) return;
    renderOvPaneA();
    const prose = $(`ov-pdf-prose-${itemId}`);
    if (prose && app.ovPdfMode === 'live') {
      prose.innerHTML = renderOvPaperSectionInner(it);
    }
  }

  function selectOvSection(itemId, scrollPdf = true) {
    if (!getRevItem(itemId)) return;
    app.activeId = itemId;
    renderOvEditorB();
    renderOvPaneA();
    renderHubDirectoryTree();
    if (app.ovPdfMode === 'live') {
      if (app.ovPdfScope === 'current') {
        renderOvPdfPreview(false);
      } else {
        document.querySelectorAll('.ov-paper-sec.is-active-sec').forEach((el) => el.classList.remove('is-active-sec'));
        const target = $(`ov-pdf-sec-${itemId}`);
        if (target) {
          target.classList.add('is-active-sec');
          if (scrollPdf) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else {
          renderOvPdfPreview(scrollPdf);
        }
      }
    }
  }

  async function saveCurrentBAsVersionA(customLabel = '') {
    await flushRevSave();
    const prevActiveA = app.revState?.activeVersionA || 'orig';
    try {
      const res = await fetch('/api/revision/snapshot-a', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: customLabel }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '保存基准 A 失败');
      app.revState = data.revisionState;
      renderRevisionAll();
      showToast(`已将当前工作区 B 定格存为「${data.snapshot?.label || '基准 A'}」`, 4200, async () => {
        await selectVersionA(prevActiveA, true);
        showToast('已恢复上一次工作区 A 基准选择');
      });
    } catch (err) {
      showToast(`保存基准 A 失败：${err.message}`, 3600);
    }
  }

  async function selectVersionA(versionId, silent = false) {
    try {
      const res = await fetch('/api/revision/select-a', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '切换基准 A 失败');
      app.revState = data.revisionState;
      renderOvEditorB();
      renderOvPaneA();
      renderOvPdfPreview(false);
      if (!silent) showToast(versionId === 'orig' ? '工作区 A 已切回「原始初稿」' : '已切换工作区 A 基准版本');
    } catch (err) {
      showToast(`切换基准 A 失败：${err.message}`, 3600);
    }
  }

  async function compileAndRefreshRightPdf() {
    await flushRevSave();
    const btn = $('btn-ov-compile-pdf');
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = '编译中…';
    setSaveStatus('busy', '正在编译 LaTeX PDF…');
    try {
      const res = await fetch('/api/latex/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '编译失败');
      if (data.status) app.latex = data.status;
      else app.latex.hasCachedPdf = true;
      app.ovPdfMode = 'compiled';
      savePref('pw:ovPdfMode', 'compiled');
      applyShellState();
      refreshOvCompiledPdfFrame(true);
      setSaveStatus('ok', 'PDF 已更新');
      showToast(`LaTeX 编译成功（${data.pages || '?'} 页），右侧原版 PDF 已刷新 ✓`, 3500);
    } catch (err) {
      setSaveStatus('error', '编译失败');
      showToast(`编译失败：${err.message}`, 4200);
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }

  function renderOvWorkbench(scrollPdf = false) {
    if (!app.manuscript) return;
    const items = app.manuscript.items || [];
    if (items.length && !items.some((x) => x.id === app.activeId)) {
      app.activeId = items[0].id;
    }
    renderOvEditorB();
    renderOvPaneA();
    renderOvPdfPreview(scrollPdf);
  }

  function renderRevisionAll() {
    applyShellState();
    renderRevStats();
    renderWorkflowStage();
    renderRevSections();
    renderHubDirectoryTree();
    if (app.revisionView === 'translate') {
      renderFullPaperReader();
    } else {
      renderOvWorkbench(false);
    }
  }

  function flashFinalPane(langKey) {
    const wrap = $(`${langKey}-pane-final-wrap`);
    wrap.classList.remove('just-adopted');
    void wrap.offsetWidth;
    wrap.classList.add('just-adopted');
    setTimeout(() => wrap.classList.remove('just-adopted'), 650);
  }

  function applyFinalDraft(langKey, newText, toastMsg, recordUndo = true) {
    const it = getRevItem(app.activeId);
    if (!it) return;
    const isEn = langKey === 'en';
    const st = getRevItemState(it.id);
    if (!isEn && st.zhLocked) {
      showToast(`${it.code} 中文已锁定，请先解锁后再修改`);
      return;
    }
    const curText = isEn ? st.rev_en : st.rev_zh;
    if (recordUndo && curText !== newText) pushUndo(langKey, it.id, curText);

    $(`${langKey}-inline-editor`).value = newText;
    if (isEn) {
      const nextStatus = st.status === 'unchanged' && newText.trim() !== it.orig_en.trim() ? 'pending' : st.status;
      queueRevSave(it.id, { rev_en: newText, zhNeedsEnSync: false, enSyncedAt: nowIso(), status: nextStatus });
    } else {
      const origZh = getEffectiveOrigZh(it);
      const matchesAi = newText.trim() === it.rev_zh.trim();
      const matchesOrig = newText.trim() === origZh.trim();
      const needsSync = !matchesAi && !(matchesOrig && st.rev_en.trim() === it.orig_en.trim());
      const nextStatus = matchesOrig && st.rev_en.trim() === it.orig_en.trim() ? 'unchanged' : (st.status === 'unchanged' ? 'pending' : st.status);
      queueRevSave(it.id, { rev_zh: newText, zhNeedsEnSync: needsSync, zhEditedAt: nowIso(), status: nextStatus });
    }
    renderReferencePanes(it, langKey);
    renderFinalPaneState(it, langKey);
    renderRevStats();
    renderRevOutline();
    flashFinalPane(langKey);
    if (toastMsg) showToast(toastMsg);
  }

  function adoptParagraph(langKey, side, paraIdx) {
    const it = getRevItem(app.activeId);
    if (!it) return;
    if (langKey === 'zh' && getRevItemState(it.id).zhLocked) {
      showToast(`${it.code} 中文已锁定，请先解锁后再采用`);
      return;
    }
    const isEn = langKey === 'en';
    const srcParas = app.paraCache[langKey]?.[side] || [];
    const chosen = srcParas[paraIdx];
    if (chosen === undefined) return;

    const st = getRevItemState(it.id);
    const finalParas = splitParagraphs(isEn ? st.rev_en : st.rev_zh);
    if (finalParas.length === srcParas.length) {
      finalParas[paraIdx] = chosen;
    } else {
      const peerSide = side === 'orig' ? 'ai' : 'orig';
      const peerText = (app.paraCache[langKey]?.[peerSide] || [])[paraIdx] || chosen;
      const chosenSet = blockTokenSet(chosen, isEn);
      const peerSet = blockTokenSet(peerText, isEn);
      let bestIdx = -1;
      let bestScore = 0.22;
      for (let i = 0; i < finalParas.length; i++) {
        const fs = blockTokenSet(finalParas[i], isEn);
        const sc = Math.max(blockSim(chosen, chosenSet, finalParas[i], fs), blockSim(peerText, peerSet, finalParas[i], fs));
        if (sc > bestScore) { bestScore = sc; bestIdx = i; }
      }
      if (bestIdx >= 0) finalParas[bestIdx] = chosen;
      else finalParas.splice(Math.min(paraIdx, finalParas.length), 0, chosen);
    }
    if (app.finalMode[langKey] !== 'edit') app.finalMode[langKey] = 'edit';
    const srcLabel = side === 'orig' ? '原稿' : 'AI 拟改';
    applyFinalDraft(langKey, finalParas.join('\n\n'), `已将「${srcLabel}」第 ${paraIdx + 1} 段采用至最终定稿（可点撤销）`);
  }

  function wireSyncScroll(langKey) {
    const origBox = $(`${langKey}-scroll-orig`);
    const aiBox = $(`${langKey}-scroll-ai`);
    const finalTa = $(`${langKey}-inline-editor`);
    const finalWrap = $(`${langKey}-scroll-final`);
    let activeLeader = null;
    let releaseTimer = null;

    function syncFrom(sourceEl) {
      if (!app.syncScroll || app.revView === 'stacked' || app.revView === 'side') return;
      if (activeLeader && activeLeader !== sourceEl) return;
      activeLeader = sourceEl;
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => { activeLeader = null; }, 80);

      const maxSrc = sourceEl.scrollHeight - sourceEl.clientHeight;
      if (maxSrc <= 0) return;
      const ratio = sourceEl.scrollTop / maxSrc;
      const finalScroller = app.finalMode[langKey] === 'edit' ? finalTa : finalWrap;
      for (const el of [origBox, aiBox, finalScroller]) {
        if (!el || el === sourceEl || el.hidden) continue;
        if (el === finalTa && document.activeElement === finalTa && sourceEl !== finalTa) continue;
        const maxT = el.scrollHeight - el.clientHeight;
        if (maxT > 0) el.scrollTop = Math.round(ratio * maxT);
      }
    }
    [origBox, aiBox, finalTa, finalWrap].forEach((el) => el.addEventListener('scroll', () => syncFrom(el), { passive: true }));
  }

  function wirePeerHover(stageId) {
    const stage = $(stageId);
    let lastIdx = null;
    stage.addEventListener('mouseover', (e) => {
      const blk = e.target.closest('.para-block[data-para-side]');
      const idx = blk ? blk.dataset.paraIdx : null;
      if (idx === lastIdx) return;
      if (lastIdx !== null) stage.querySelectorAll('.para-block.is-peer-hover').forEach((el) => el.classList.remove('is-peer-hover'));
      lastIdx = idx;
      if (idx !== null) stage.querySelectorAll(`.para-block[data-para-idx="${idx}"]`).forEach((el) => el.classList.add('is-peer-hover'));
    });
    stage.addEventListener('mouseleave', () => {
      lastIdx = null;
      stage.querySelectorAll('.para-block.is-peer-hover').forEach((el) => el.classList.remove('is-peer-hover'));
    });
  }

  function jumpToRevisionItem(itemId) {
    if (!getRevItem(itemId)) return showToast(`未找到论文段落：${itemId}`);
    app.activeSection = 'all';
    app.revFilter = 'all';
    app.revSearch = '';
    $('search-input').value = '';
    $('search-clear').hidden = true;
    updateSegment($('filter-segment'), 'filter', 'all');
    app.activeId = itemId;
    app.origZhOpen = false;
    setAppMode('revision');
    $('inspector-scroll').scrollTop = 0;
    showToast(`已跳转至论文段落 ${getRevItem(itemId).code}`);
  }

  // =========================================================================
  // MULTI-PAPER PROJECT HUB & QUICK SWITCHER
  // =========================================================================
  async function refreshTexLiteCatalog(silent = true) {
    if (!app.latex?.backends?.texlite?.configured) {
      app.texliteProjects = [];
      $('hub-tl-count').textContent = '0';
      return;
    }
    try {
      const res = await fetch('/api/latex/projects?backend=texlite', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '读取失败');
      app.texliteProjects = data.projects || [];
      $('hub-tl-count').textContent = String(app.texliteProjects.length);
      if (!$('project-popover').hidden) renderProjectPopover();
      if ($('workspaces-dialog').open && app.hubTab === 'texlite') renderTexLiteHubList();
    } catch (err) {
      if (!silent) showToast(`读取 TexLite 项目失败：${err.message}`, 3600);
    }
  }

  async function switchWorkspaceById(wsId) {
    const res = await fetch('/api/workspaces/switch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: wsId }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) return showToast(data.error || '切换失败');
    app.freshDismissed = false;
    applyBootstrapPayload(data);
    $('project-popover').hidden = true;
    $('workspaces-dialog').close();
    showToast(`已切换工作区：${data.manuscript?.brandName || ''} ✓`);
  }

  function renderProjectPopover() {
    const wsItems = app.workspaces?.items || [];
    $('popover-ws-list').innerHTML = wsItems.length
      ? wsItems.map((w) => `
          <button type="button" class="popover-ws-item ${w.active ? 'is-active' : ''}" data-pop-ws="${escHtml(w.id)}">
            <div class="popover-ws-meta">
              <div class="popover-ws-title">${escHtml(w.name)}</div>
              <div class="popover-ws-sub">${escHtml(w.venue || 'LaTeX')} · ${escHtml(w.backend || 'local')} · ${w.approvedCount || 0}/${w.itemCount || 0} 段</div>
            </div>
            <span class="status-pill ${w.active ? 'status-approved' : 'status-unchanged'}">${w.active ? '当前' : '打开'}</span>
          </button>
        `).join('')
      : `<div class="muted" style="padding:6px 8px;">暂无论文工作区</div>`;

    const tlConfigured = Boolean(app.latex?.backends?.texlite?.configured);
    if (!tlConfigured) {
      $('popover-tl-list').innerHTML = `<div class="muted" style="padding:6px 8px;">尚未配置 TexLite 连接，点下方设置即可接入。</div>`;
      return;
    }
    if (!app.texliteProjects.length) {
      $('popover-tl-list').innerHTML = `<div class="muted" style="padding:6px 8px;">正在读取或当前账号下无远端项目…</div>`;
      return;
    }
    $('popover-tl-list').innerHTML = app.texliteProjects.map((p) => {
      const existingWs = wsItems.find((w) => w.backend === 'texlite' && w.backendProjectId === p.id);
      return `
        <button type="button" class="popover-ws-item" data-pop-tl="${escHtml(p.id)}">
          <div class="popover-ws-meta">
            <div class="popover-ws-title">${escHtml(p.name)}</div>
            <div class="popover-ws-sub">${escHtml(p.mainFile || 'main.tex')} · ${existingWs ? `已建区：${escHtml(existingWs.name)}` : '点击导入为工作区'}</div>
          </div>
          <span class="status-pill ${existingWs ? 'status-pushed' : 'status-pending'}">${existingWs ? '直达' : '导入'}</span>
        </button>
      `;
    }).join('');
  }

  function setHubTab(tab) {
    app.hubTab = tab;
    updateSegment($('ws-hub-tabs'), 'hubTab', tab);
    for (const k of ['mine', 'texlite', 'local', 'connections']) {
      $(`hub-pane-${k}`).hidden = k !== tab;
    }
    if (tab === 'mine') renderWorkspacesDialog();
    else if (tab === 'texlite') {
      renderTexLiteHubList();
      if (!app.texliteProjects.length && app.latex?.backends?.texlite?.configured) refreshTexLiteCatalog(false);
    } else if (tab === 'connections') {
      renderConnectionsTab();
    }
  }

  function openProjectHub(tab = 'mine') {
    $('project-popover').hidden = true;
    app.renamingWsId = '';
    $('ws-rename-box').hidden = true;
    renderWorkspacesDialog();
    renderConnectionsTab();
    setHubTab(tab);
    $('workspaces-dialog').showModal();
  }

  function renderWorkspacesDialog() {
    const items = app.workspaces?.items || [];
    $('hub-mine-count').textContent = String(items.length);
    const list = $('ws-list');
    if (!items.length) {
      list.innerHTML = `<div class="unchanged-banner">暂无论文工作区。可从上方切换到「TexLite 项目库」或「本地 .tex 导入」。</div>`;
      return;
    }
    list.innerHTML = items.map((w) => {
      const total = Math.max(1, w.itemCount || 1);
      const pct = Math.min(100, Math.round(((w.approvedCount || 0) / total) * 100));
      const tfLabel = (w.texFiles && w.texFiles.length > 1) ? `${w.texFile || 'main.tex'} 等 ${w.texFiles.length} 个文件` : (w.texFile || 'main.tex');
      return `
        <div class="ws-card ${w.active ? 'is-active' : ''}">
          <div class="ws-card-info">
            <div class="ws-card-title">
              <span>${escHtml(w.name)}</span>
              <span class="status-pill ${w.active ? 'status-approved' : 'status-unchanged'}">${w.active ? '当前打开' : escHtml(w.backend || 'local')}</span>
              ${w.backendProject ? `<span class="skill-badge">${escHtml(w.backendProject)}</span>` : ''}
            </div>
            <div class="ws-card-sub">
              <span>${escHtml(w.venue || 'LaTeX Manuscript')}</span>
              <span>·</span>
              <code>${escHtml(tfLabel)}</code>
              <span>·</span>
              <span>${w.itemCount || 0} 段落（已确认 ${w.approvedCount || 0}）</span>
              <span>·</span>
              <span>${w.reviewerCount || 0} 审稿人</span>
            </div>
            <div class="ws-card-prog"><div style="width:${pct}%"></div></div>
          </div>
          <div class="ws-card-actions">
            ${w.active ? '' : `<button type="button" class="btn btn-sm btn-primary" data-ws-switch="${escHtml(w.id)}">打开</button>`}
            <button type="button" class="btn btn-sm btn-subtle" data-ws-rename="${escHtml(w.id)}">重命名</button>
            ${(!app.workspaces.singleMode && items.length > 1) ? `<button type="button" class="btn btn-sm btn-quiet" style="color:var(--al-red)" data-ws-del="${escHtml(w.id)}">移除</button>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderTexLiteHubList() {
    const list = $('ws-tl-list');
    const q = ($('ws-tl-search').value || '').trim().toLowerCase();
    if (!app.latex?.backends?.texlite?.configured) {
      list.innerHTML = `<div class="unchanged-banner">尚未连接 TexLite 服务。请点右上角「配置账号」填写地址与用户名密码。</div>`;
      return;
    }
    const projs = app.texliteProjects.filter((p) => !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));
    if (!projs.length) {
      list.innerHTML = `<div class="unchanged-banner">${app.texliteProjects.length ? '没有匹配的 TexLite 项目。' : '当前 TexLite 账号下无项目，或请点击「刷新项目列表」。'}</div>`;
      return;
    }
    list.innerHTML = projs.map((p) => {
      const sel = app.tlSelectedProj?.id === p.id;
      const existingWs = (app.workspaces?.items || []).find((w) => w.backend === 'texlite' && w.backendProjectId === p.id);
      return `
        <button type="button" class="tl-proj-card ${sel ? 'is-selected' : ''}" data-tl-pick="${escHtml(p.id)}">
          <div class="tl-proj-name">
            <span>${escHtml(p.name)}</span>
            ${existingWs ? `<span class="status-pill status-pushed">已导入</span>` : `<span class="status-pill status-unchanged">远端</span>`}
          </div>
          <div class="tl-proj-sub">${escHtml(p.mainFile || 'main.tex')} · ${escHtml(p.id.slice(0, 12))}</div>
        </button>
      `;
    }).join('');
  }

  async function selectTexLiteHubProject(proj) {
    if (!proj) return;
    app.tlSelectedProj = proj;
    renderTexLiteHubList();
    $('ws-tl-selected-title').textContent = proj.name;
    $('ws-tl-name').value = proj.name;
    if (!$('ws-tl-venue').value.trim()) $('ws-tl-venue').value = 'LaTeX Manuscript';
    const sel = $('ws-tl-texfile');
    sel.innerHTML = `<option value="${escHtml(proj.mainFile || 'main.tex')}">${escHtml(proj.mainFile || 'main.tex')} (正在拉取文件列表…)</option>`;
    $('btn-ws-tl-import').disabled = false;
    try {
      const res = await fetch(`/api/latex/files?backend=texlite&projectRef=${encodeURIComponent(proj.id)}`);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '读取文件失败');
      const mainF = proj.mainFile || 'main.tex';
      const texFiles = (data.texFiles && data.texFiles.length ? data.texFiles : [mainF]).slice();
      texFiles.sort((a, b) => (a === mainF ? -1 : b === mainF ? 1 : a.localeCompare(b)));
      sel.innerHTML = texFiles.map((f) => `<option value="${escHtml(f)}" ${f === mainF ? 'selected' : ''}>${escHtml(f)}</option>`).join('');
    } catch (err) {
      sel.innerHTML = `<option value="${escHtml(proj.mainFile || 'main.tex')}">${escHtml(proj.mainFile || 'main.tex')}</option>`;
    }
  }

  function renderConnectionsTab() {
    const tl = app.latex?.backends?.texlite || {};
    const ol = app.latex?.backends?.overleaf || {};
    $('conn-tl-badge').textContent = tl.configured ? `已连接 (${tl.username || 'ok'})` : '未配置';
    $('conn-tl-badge').className = `status-pill ${tl.configured ? 'status-approved' : 'status-unchanged'}`;
    if (tl.baseUrl && !$('cfg-tl-url').value) $('cfg-tl-url').value = tl.baseUrl;
    if (tl.username && !$('cfg-tl-user').value) $('cfg-tl-user').value = tl.username;

    $('conn-ol-badge').textContent = ol.configured ? '已配置' : '未配置';
    $('conn-ol-badge').className = `status-pill ${ol.configured ? 'status-approved' : 'status-unchanged'}`;
    if (ol.mcpUrl && !$('cfg-ol-url').value) $('cfg-ol-url').value = ol.mcpUrl;
    $('btn-ws-ol-import').disabled = !ol.configured;
    $('btn-ws-ol-files').disabled = !ol.configured;
  }

  function applyBootstrapPayload(data) {
    app.workspaces = data.workspaces || app.workspaces;
    app.manuscript = data.manuscript;
    app.revState = data.revisionState;
    app.includedTex = data.includedTex || {};
    buildManuscriptLatexIndex(app.manuscript);
    app.pushHistory = data.pushHistory || [];
    app.latex = data.latex || app.latex;
    app.rebData = data.rebuttal?.data;
    app.rebState = data.rebuttal?.state;
    app.rebCaps = data.rebuttal?.capabilities || app.rebCaps;
    app.skills = data.skills?.items || [];
    app.activeSkills = data.skills?.active || [];
    app.issues = data.issues || [];
    app.bridge = data.bridge || { revisionStatus: {}, byRevision: {} };
    app.undoStack = { zh: {}, en: {} };
    const allItems = app.manuscript?.items || [];
    const firstProp = allItems.find((x) => x.hasProposal) || allItems[0];
    app.activeId = firstProp ? firstProp.id : '';
    app.activeSection = 'all';
    renderTopbarMeta();
    const rebCount = (app.rebData?.reviewers || []).length;
    const rb = $('rail-reb-badge');
    rb.hidden = rebCount === 0;
    rb.textContent = String(rebCount);
    if (app.mode === 'revision') renderRevisionAll();
    else renderRebuttalAll();
  }

  // =========================================================================
  // REBUTTAL STUDIO
  // =========================================================================
  const rebLimit = () => app.rebData?.project?.characterLimit || 1500;
  const rebReviewers = () => app.rebData?.reviewers || [];
  const rebPoints = () => app.rebData?.points || [];
  const rebDraftFor = (who) => app.rebState?.reviewerDrafts?.[who] || { zh: '', workspace: '', status: 'todo', updatedAt: '' };
  const rebSummaryFor = (who) => app.rebState?.summaries?.[who] || { en: '', zh: '', updatedAt: '', generatedAt: '', sourceSignature: '', lastJobId: '', history: [] };

  function rebMaterialsFor(who) {
    const draft = rebDraftFor(who);
    return rebPoints().filter((p) => p.reviewer === who).map((p, idx) => ({
      id: p.id, title: p.title, section: p.section,
      comment_en: p.original_en, comment_zh: p.original_zh,
      chinese_full: idx === 0 ? draft.zh : '', revision: '',
    }));
  }

  function rebSourceSignature(who) {
    const text = 'reviewer-final-v1:' + JSON.stringify(rebMaterialsFor(who));
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return text.length + ':' + (hash >>> 0).toString(16);
  }

  function queueRebSave() {
    app.rebState.updatedAt = nowIso();
    setSaveStatus('busy', '正在保存…');
    clearTimeout(app.rebSaveTimer);
    app.rebSaveTimer = setTimeout(flushRebSave, 420);
  }

  async function flushRebSave() {
    if (!app.rebState) return;
    try {
      const res = await fetch('/api/rebuttal/state', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(app.rebState),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '保存失败');
      setSaveStatus('ok', '已自动保存');
    } catch (err) {
      setSaveStatus('error', '保存失败');
      showToast(`审稿回复保存失败：${err.message}`, 3500);
    }
  }

  function renderBridgeChipHtml(revId) {
    const info = app.bridge?.revisionStatus?.[revId];
    if (!info) return `<span class="bridge-chip">${escHtml(revId)}</span>`;
    const meta = REV_STATUS_META[info.status] || REV_STATUS_META.unchanged;
    const cls = info.zhNeedsEnSync ? 'warn' : (info.status === 'pushed' || info.status === 'approved' ? 'pushed' : '');
    const badge = info.zhNeedsEnSync ? '待译英文' : meta.label;
    return `<button type="button" class="bridge-chip ${cls}" data-jump-rev="${escHtml(revId)}" title="点击跳转到论文精修段落 ${escHtml(info.code)}">${escHtml(info.code)} · ${escHtml(badge)} ↗</button>`;
  }

  function renderRebNav() {
    const revs = rebReviewers();
    const who = app.rebState.activeReviewer;
    $('reb-reviewer-nav').innerHTML = revs.map((r) => {
      const cnt = rebPoints().filter((p) => p.reviewer === r.id).length;
      const score = r.score != null ? `${r.score}分` : `${cnt}条`;
      return `<button class="sec-tab" role="tab" data-reb-reviewer="${escHtml(r.id)}" aria-selected="${r.id === who}">${escHtml(r.label)}<span class="sec-count">${escHtml(score)}</span></button>`;
    }).join('');
    const done = revs.filter((r) => rebDraftFor(r.id).status === 'done').length;
    $('reb-progress-label').textContent = `${done} / ${revs.length} 人`;
    $('reb-progress-fill').style.width = `${revs.length ? Math.round((done / revs.length) * 100) : 0}%`;
  }

  function rebVisiblePoints() {
    const q = app.rebSearch.trim().toLowerCase();
    return rebPoints().filter((p) => {
      if (p.reviewer !== app.rebState.activeReviewer) return false;
      if (app.rebState.filter === 'issues' && !REB_ISSUE_SECTIONS.has(p.section)) return false;
      if (q && ![p.id, p.title, p.original_en, p.original_zh].some((t) => String(t || '').toLowerCase().includes(q))) return false;
      return true;
    });
  }

  function renderRebLeft() {
    const who = app.rebState.activeReviewer;
    const rev = rebReviewers().find((r) => r.id === who);
    const pts = rebVisiblePoints();
    const all = rebPoints().filter((p) => p.reviewer === who);
    $('reb-left-count').textContent = `${pts.length} 条`;
    $('reb-reviewer-meta').textContent = rev
      ? `${rev.label}${rev.score != null ? ` · 评分 ${rev.score}` : ''}${rev.confidence != null ? ` / 信心 ${rev.confidence}` : ''}`
      : '尚未添加审稿人，点击右上角「审稿材料」添加。';
    $('reb-search-clear').hidden = !app.rebSearch;
    updateSegment($('reb-filter-control'), 'rebFilter', app.rebState.filter || 'all');
    updateSegment($('reb-lang-control'), 'rebLang', app.rebState.language || 'both');

    if (!pts.length) {
      $('reb-review-list').innerHTML = `<div class="unchanged-banner">${all.length ? '当前筛选/搜索下无匹配意见。' : '还没有审稿意见，点击右上角「审稿材料」添加。'}</div>`;
      return;
    }

    let lastSec = null;
    const lang = app.rebState.language || 'both';
    $('reb-review-list').innerHTML = pts.map((p) => {
      let heading = '';
      if (p.section !== lastSec) {
        lastSec = p.section;
        const secCnt = pts.filter((x) => x.section === lastSec).length;
        heading = `<div class="reb-section-heading${lastSec === 'W' ? ' weakness' : ''}">${escHtml(REB_SECTIONS[lastSec] || lastSec)} (${secCnt})</div>`;
      }
      const chipsHtml = (p.linkedRevisions || []).map(renderBridgeChipHtml).join('');
      return heading + `
        <article class="review-card${p.section === 'W' ? ' weakness' : ''}" data-point-id="${escHtml(p.id)}" aria-current="${p.id === app.rebState.activeId}" tabindex="0">
          <div class="rc-top"><span class="rc-id">${escHtml(p.id)}${p.section === 'W' ? ' · 不足 Weakness' : ''}</span></div>
          <h3 class="rc-title">${escHtml(p.title)}</h3>
          <div class="rc-copy-row">
            ${p.original_en ? `<button type="button" class="btn btn-sm btn-subtle" data-copy-pt="${escHtml(p.id)}" data-copy-lang="en">复制英文</button>` : ''}
            ${p.original_zh ? `<button type="button" class="btn btn-sm btn-subtle" data-copy-pt="${escHtml(p.id)}" data-copy-lang="zh">复制中文</button>` : ''}
            ${p.original_en && p.original_zh ? `<button type="button" class="btn btn-sm btn-subtle" data-copy-pt="${escHtml(p.id)}" data-copy-lang="both">中英一起复制</button>` : ''}
          </div>
          ${lang !== 'zh' && p.original_en ? `<p class="rc-en" lang="en">${escHtml(p.original_en)}</p>` : ''}
          ${lang !== 'en' && p.original_zh ? `<p class="rc-zh">${escHtml(p.original_zh)}</p>` : ''}
          <div class="rc-bridge-row">${chipsHtml}<button type="button" class="bridge-chip bridge-chip-add" data-link-point="${escHtml(p.id)}">＋ 关联论文段落</button></div>
        </article>
      `;
    }).join('');
    $('reb-left-foot-label').textContent = `当前显示 ${pts.length} / ${all.length} 条 · 橙色卡片为 Weakness`;
  }

  function renderRebEditor() {
    const revs = rebReviewers();
    const empty = !revs.length;
    const isSummary = app.rebState.editorMode === 'summary' && !empty;
    $('reb-empty-workspace').hidden = !empty;
    $('reb-point-workspace').hidden = empty || isSummary;
    $('reb-summary-workspace').hidden = empty || !isSummary;
    $('reb-tab-summary-label').textContent = `英文翻译 · ${rebLimit()}字符`;
    updateSegment($('reb-editor-mode-control'), 'rebMode', isSummary ? 'summary' : 'point');
    if (empty) return;

    const who = app.rebState.activeReviewer;
    const rev = revs.find((r) => r.id === who);
    const draft = rebDraftFor(who);
    const pts = rebPoints().filter((p) => p.reviewer === who);

    $('reb-status-select').value = draft.status || 'todo';
    $('reb-editor-breadcrumb').textContent = `${who} / REVIEWER RESPONSE`;
    $('reb-editor-title').textContent = `${rev ? rev.label : who} · 完整回复`;
    $('reb-entry-position').textContent = `${pts.length} 条意见共用一份回复`;
    $('reb-trans-hint').textContent = `将当前审稿人的「最终版」整理或翻译为不超过 ${rebLimit()} 字符的英文回复（空格、标点、换行均严格计入）。`;

    if (document.activeElement !== $('reb-reply-zh')) $('reb-reply-zh').value = draft.zh || '';
    if (document.activeElement !== $('reb-reply-ws')) $('reb-reply-ws').value = draft.workspace || '';
    $('reb-zh-count').textContent = `${charCount(draft.zh)} 字符`;
    $('reb-ws-count').textContent = `${charCount(draft.workspace)} 字符`;

    const uniqueLinks = [...new Set(pts.flatMap((p) => p.linkedRevisions || []))];
    const sumBox = $('reb-linked-summary');
    if (uniqueLinks.length) { sumBox.hidden = false; $('reb-linked-summary-chips').innerHTML = uniqueLinks.map(renderBridgeChipHtml).join(''); }
    else sumBox.hidden = true;

    $('reb-legacy-drafts').innerHTML = pts.map((p) => {
      const e = app.rebState.edits?.[p.id] || {};
      const lines = [e.zh ? `原中文最终版：\n${e.zh}` : '', e.en ? `原英文草稿：\n${e.en}` : '', p.route ? `回复思路：\n${p.route}` : '', p.action ? `待核实：\n${p.action}` : ''].filter(Boolean).join('\n\n');
      return `<details class="history-entry"><summary>${escHtml(p.id)} · ${escHtml(p.title)}</summary><p>${escHtml(lines || '暂无逐条旧草稿。')}</p></details>`;
    }).join('');
    if (isSummary) renderRebSummary();
  }

  function renderRebSummaryCounts() {
    const limit = rebLimit();
    const enVal = $('reb-summary-en').value;
    const count = charCount(enVal);
    const over = count > limit;
    $('reb-limit-strong').textContent = `每位审稿人：${limit} 个英文字符`;
    $('reb-summary-en-count').textContent = `${count} / ${limit} 字符${over ? ` · 超出 ${count - limit}` : ''}`;
    $('reb-summary-en-count').classList.toggle('over-limit', over);
    $('reb-en-card').classList.toggle('is-over-limit', over);
    $('reb-copy-summary-en').disabled = over;
    $('reb-export-summary').disabled = !enVal.trim() || over;
    $('reb-summary-zh-count').textContent = `${charCount($('reb-summary-zh').value)} 字符`;
    const fb = $('reb-limit-feedback');
    fb.textContent = over ? `超出 ${count - limit} 个字符，请精简后再复制或导出（绝不自动截断原文）。` : `还可输入 ${limit - count} 个字符 · 空格、标点和换行全部计入。`;
    fb.classList.toggle('over-limit', over);
  }

  function renderRebSummary() {
    const who = app.rebState.summaryReviewer || app.rebState.activeReviewer;
    app.rebState.summaryReviewer = who;
    const summ = rebSummaryFor(who);
    const draft = rebDraftFor(who);
    const limit = rebLimit();

    $('reb-summary-reviewer-nav').innerHTML = rebReviewers().map((r) => {
      const hasEn = Boolean(rebSummaryFor(r.id).en);
      return `<button class="btn btn-sm ${r.id === who ? 'btn-primary' : 'btn-subtle'}" data-reb-sum-rev="${escHtml(r.id)}">${escHtml(r.id)}${hasEn ? ' ✓' : ''}</button>`;
    }).join('');

    if (document.activeElement !== $('reb-summary-en')) $('reb-summary-en').value = summ.en || '';
    if (document.activeElement !== $('reb-summary-zh')) $('reb-summary-zh').value = summ.zh || '';
    $('reb-source-preview').textContent = draft.zh || '（这位审稿人的「最终版」尚未填写）';
    $('reb-summary-stale').hidden = !summ.sourceSignature || summ.sourceSignature === rebSourceSignature(who);

    const activeSk = app.activeSkills.length ? `已注入 ${app.activeSkills.length} 个 Active Skills` : '未勾选 Skill';
    $('reb-source-info').textContent = `${who} · 仅翻译此人完整最终版（${activeSk}）`;

    const job = app.rebState.generationJobs?.[who];
    $('reb-generate-summary').disabled = Boolean(job) || !app.rebCaps.codex || !draft.zh.trim();
    $('reb-generate-summary').textContent = job ? 'Codex 正在整合…' : `Codex 整合翻译（≤${limit}字符）`;
    $('reb-gen-status').textContent = job ? (job.message || '正在后台运行 Codex 整理…') : (app.rebCaps.codex ? '可一键调用本机 Codex 自动翻译并在超限时自动二次压缩。' : app.rebCaps.message);

    const hist = summ.history || [];
    $('reb-summary-history-list').innerHTML = hist.length
      ? hist.map((h, i) => `<details class="history-entry"><summary>${escHtml(h.label || '历史稿')} · ${charCount(h.en)} 字符</summary><p lang="en">${escHtml(h.en)}</p><p>${escHtml(h.zh)}</p><button class="btn btn-sm btn-subtle" data-restore-sum="${i}">恢复采用这一版</button></details>`).join('')
      : `<div class="unchanged-banner">每次重新整理或覆盖前，旧版本会自动归档在这里（保留最近 20 版）。</div>`;
    renderRebSummaryCounts();
  }

  function renderRebuttalAll() {
    if (!app.rebData || !app.rebState) return;
    if (!app.rebState.activeReviewer && rebReviewers().length) app.rebState.activeReviewer = rebReviewers()[0].id;
    renderRebNav();
    renderRebLeft();
    renderRebEditor();
  }

  function jumpToRebuttalComment(reviewerId, pointId) {
    app.rebState.activeReviewer = reviewerId;
    app.rebState.activeId = pointId;
    app.rebState.filter = 'all';
    app.rebSearch = '';
    $('reb-search-input').value = '';
    setAppMode('rebuttal');
    $('reb-review-list').querySelector(`[data-point-id="${CSS.escape(pointId)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // =========================================================================
  // LATEX BACKEND / TEXLITE / COMMENTS / PUSH / PDF
  // =========================================================================
  async function openBackendDialog() {
    app.pickerBackend = app.latex.activeBackend || 'local';
    renderBackendCards();
    $('backend-dialog').showModal();
    if (app.pickerBackend === 'texlite' && app.latex.backends?.texlite?.configured) await loadTexLiteProjects();
  }

  function renderBackendCards() {
    const bs = app.latex.backends || {};
    const order = [
      { key: 'texlite', title: 'TexLite', sub: '原生直连 · 实时 Yjs 刷新、在线编译、行内评论' },
      { key: 'overleaf', title: 'Overleaf MCP', sub: '云端版本快照（严格校验）、Track Changes 与在线编译' },
      { key: 'local', title: 'Local TeX', sub: '100% 离线读写本地 .tex、自动快照与本地编译' },
    ];
    $('backend-cards').innerHTML = order.map((item) => {
      const info = bs[item.key] || {};
      const sel = app.pickerBackend === item.key;
      const pill = info.configured ? `<span class="status-pill status-approved">可用</span>` : `<span class="status-pill status-unchanged">未配置</span>`;
      return `<button type="button" class="backend-card ${sel ? 'is-selected' : ''}" data-pick-backend="${item.key}"><div class="bc-title"><span>${item.title}</span>${pill}</div><div class="bc-sub">${item.sub}</div></button>`;
    }).join('');
    $('backend-project-picker').hidden = app.pickerBackend !== 'texlite';
    $('backend-local-picker').hidden = app.pickerBackend !== 'local';
    if (app.pickerBackend === 'local') $('backend-local-path').value = bs.local?.mainFile || 'main.tex';
  }

  async function loadTexLiteProjects() {
    const sel = $('backend-project-select');
    sel.innerHTML = `<option value="">正在读取 TexLite 项目…</option>`;
    try {
      const res = await fetch('/api/latex/projects?backend=texlite');
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '读取失败');
      const curId = app.latex.backends?.texlite?.activeProjectId || '';
      const projs = data.projects || [];
      if (!projs.length) { sel.innerHTML = `<option value="">（当前账号下无项目）</option>`; return; }
      sel.innerHTML = projs.map((p) => `<option value="${escHtml(p.id)}" ${p.id === curId ? 'selected' : ''}>${escHtml(p.name)} (${escHtml(p.mainFile || 'main.tex')})</option>`).join('');
    } catch (err) {
      sel.innerHTML = `<option value="">读取失败：${escHtml(err.message)}</option>`;
    }
  }

  async function applyBackendSelection() {
    let projectRef = '';
    if (app.pickerBackend === 'texlite') projectRef = $('backend-project-select').value;
    else if (app.pickerBackend === 'local') projectRef = $('backend-local-path').value.trim();
    try {
      const res = await fetch('/api/latex/select', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backend: app.pickerBackend, projectRef: projectRef || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '切换失败');
      app.latex = data.status;
      if (data.workspaces) app.workspaces = data.workspaces;
      renderTopbarMeta();
      $('backend-dialog').close();
      showToast(`已切换至 ${app.latex.current?.name || app.pickerBackend} ✓`);
    } catch (err) {
      showToast(`切换失败：${err.message}`, 3600);
    }
  }

  async function syncFromLatex() {
    const btn = $('btn-sync');
    btn.disabled = true;
    setSaveStatus('busy', '正在同步 LaTeX…');
    try {
      const res = await fetch('/api/latex/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '同步失败');
      app.revState.lastSyncedAt = data.lastSyncedAt;
      app.revState.anchorStatus = data.anchorStatus;
      if (data.latex) app.latex = data.latex;
      renderTopbarMeta();
      renderRevInspector();
      const drifted = Object.values(data.anchorStatus || {}).filter((v) => v === 'drifted').length;
      setSaveStatus('ok', 'LaTeX 已对齐');
      showToast(drifted === 0 ? `已从 ${data.backend} 同步 ${data.texFile}（${data.lineCount} 行），全部锚点对齐 ✓` : `同步完成，有 ${drifted} 处段落锚点在远端已变动`, 3600);
    } catch (err) {
      setSaveStatus('error', '同步失败');
      showToast(`同步失败：${err.message}`, 4000);
    } finally {
      btn.disabled = false;
    }
  }

  async function openCommentsDialog() {
    $('comments-dialog-title').textContent = `${app.latex.current?.name || 'LaTeX'} 行内审阅评论`;
    $('comments-body').innerHTML = `<div class="unchanged-banner">正在拉取评论…</div>`;
    $('comments-dialog').showModal();
    await loadComments();
  }

  async function loadComments() {
    try {
      const res = await fetch('/api/latex/comments');
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '拉取评论失败');
      const list = data.comments || [];
      if (!list.length) { $('comments-body').innerHTML = `<div class="unchanged-banner">当前项目中暂无行内审阅评论。</div>`; return; }
      $('comments-body').innerHTML = list.map((c) => {
        const cid = c.id || c.commentId || '';
        const replies = (c.replies || []).map((r) => `<div><strong>${escHtml(r.author || r.username || 'Reply')}</strong>: ${escHtml(r.content || r.text || '')}</div>`).join('');
        return `
          <div class="comment-card" data-cid="${escHtml(cid)}">
            <div class="comment-meta"><span><strong>${escHtml(c.author || c.username || 'Reviewer')}</strong> · <code>${escHtml(c.filePath || 'main.tex')}</code>${c.line ? ` L${c.line}` : ''}</span><span>${escHtml(c.createdAt || '')}</span></div>
            <div class="comment-text">${escHtml(c.content || c.text || '')}</div>
            ${replies ? `<div class="comment-replies">${replies}</div>` : ''}
            <div class="comment-reply-row"><input type="text" placeholder="输入回复内容…" data-reply-input="${escHtml(cid)}"><button class="btn btn-sm btn-primary" data-reply-send="${escHtml(cid)}">回复</button></div>
          </div>
        `;
      }).join('');
    } catch (err) {
      $('comments-body').innerHTML = `<div class="result-banner err">${escHtml(err.message)}</div>`;
    }
  }

  function openPushDialog() {
    const candidates = (app.manuscript?.items || []).filter(isPushCandidate);
    const cur = app.latex.current || {};
    $('push-target-backend').textContent = cur.activeProjectName ? `${cur.name} · ${cur.activeProjectName}` : (cur.name || app.latex.activeBackend);
    $('push-tex-file').textContent = app.manuscript?.texFile || 'main.tex';
    $('opt-track-row').hidden = !cur.supportsTrackChanges;
    $('opt-skip-snap-row').hidden = app.latex.activeBackend !== 'overleaf';
    $('opt-allow-skip-snapshot').checked = false;
    $('push-step-config').hidden = false;
    $('push-step-running').hidden = true;
    $('push-step-result').hidden = true;
    $('push-dialog-actions').hidden = false;
    $('opt-version-comment').value = `Before Workbench Push (${fileStamp()})`;

    const checklist = $('push-checklist');
    if (!candidates.length) {
      checklist.innerHTML = `<div class="unchanged-banner">当前还没有标为「已确认修改」的段落。请先审阅并点击「确认修改」。</div>`;
      $('push-selected-summary').textContent = '0 项待推';
      $('btn-confirm-push').disabled = true;
    } else {
      checklist.innerHTML = candidates.map((it) => {
        const st = getRevItemState(it.id);
        const warn = st.zhNeedsEnSync ? `<span class="push-warn-tag">⚠ 中文待译</span>` : '';
        return `<label class="push-check-row"><input type="checkbox" value="${escHtml(it.id)}" ${st.zhNeedsEnSync ? '' : 'checked'}><span class="push-check-code">${escHtml(it.code)}</span><span class="push-check-title">${escHtml(it.title)}</span>${warn}<span class="push-check-line">${escHtml(it.lineRange)}</span></label>`;
      }).join('');
      updatePushSummary();
    }
    $('push-dialog').showModal();
  }

  function updatePushSummary() {
    const boxes = [...$('push-checklist').querySelectorAll('input[type="checkbox"]')];
    const checked = boxes.filter((b) => b.checked);
    $('push-selected-summary').textContent = `已勾选 ${checked.length} / ${boxes.length} 项`;
    $('btn-confirm-push').disabled = checked.length === 0 || !app.latex.configured;
  }

  async function executePush() {
    await flushRevSave();
    const ids = [...$('push-checklist').querySelectorAll('input[type="checkbox"]:checked')].map((b) => b.value);
    if (!ids.length) return;
    $('push-step-config').hidden = true;
    $('push-step-running').hidden = false;
    $('push-step-result').hidden = true;
    $('push-dialog-actions').hidden = true;
    $('running-title').textContent = `正在推送 ${ids.length} 处修改至 ${app.latex.current?.name || app.latex.activeBackend}…`;

    try {
      const res = await fetch('/api/latex/push', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemIds: ids,
          trackChanges: $('opt-track-changes').checked,
          compile: $('opt-do-compile').checked,
          versionComment: $('opt-version-comment').value.trim(),
          allowSkipSnapshot: $('opt-allow-skip-snapshot').checked,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '推送失败');
      app.revState = data.revisionState;
      app.pushHistory = data.pushHistory || app.pushHistory;
      if (data.latex) app.latex = data.latex;
      if (data.bridge) app.bridge = data.bridge;
      renderRevisionAll();

      const c = data.compile || {};
      const ok = c.status === 'success' || c.status === 'skipped';
      $('push-step-running').hidden = true;
      $('push-step-result').hidden = false;
      $('push-step-result').innerHTML = `
        <div class="result-banner ${ok ? 'ok' : 'err'}">
          <strong>${ok ? '✓ 推送完成' : '⚠ 写入完成，但编译存在异常'}</strong><br>
          已写入 ${data.appliedCount} 处修改（${escHtml((data.appliedCodes || []).join('、') || '无新增改动')}）· 编译状态：${escHtml(c.status || '-')}
          ${c.pages ? ` · ${c.pages} 页` : ''}${data.snapshotMessage ? `<br><small>${escHtml(data.snapshotMessage)}</small>` : ''}
        </div>
        <div class="result-actions">
          ${c.hasCachedPdf ? '<button class="btn btn-primary" id="btn-result-pdf">预览最新 PDF</button>' : ''}
          ${data.projectUrl ? `<a class="btn btn-subtle" href="${escHtml(data.projectUrl)}" target="_blank" rel="noopener">打开远端项目 ↗</a>` : ''}
          <button class="btn btn-subtle" data-close="push-dialog">完成</button>
        </div>
        ${c.logTail ? `<details class="log-details"><summary>查看编译日志（报错 ${c.errorCount || 0} / 警告 ${c.warningCount || 0}）</summary><pre class="log-pre">${escHtml(c.logTail)}</pre></details>` : ''}
      `;
      $('btn-result-pdf')?.addEventListener('click', () => { $('push-dialog').close(); openPdfModal(); });
    } catch (err) {
      $('push-step-running').hidden = true;
      $('push-step-result').hidden = false;
      $('push-step-result').innerHTML = `<div class="result-banner err"><strong>推送中止</strong><br>${escHtml(err.message)}</div><div class="result-actions"><button class="btn btn-primary" data-close="push-dialog">关闭</button></div>`;
    }
  }

  async function compileOnlyAndPreview(openAfter = false) {
    setSaveStatus('busy', 'LaTeX 编译中…');
    showToast('正在触发编译，请稍候…', 3500);
    try {
      const res = await fetch('/api/latex/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const c = await res.json();
      if (!res.ok || !c.ok) throw new Error(c.error || `编译状态：${c.status}`);
      app.latex.hasCachedPdf = Boolean(c.hasCachedPdf);
      app.revState.lastCompile = c;
      setSaveStatus('ok', '编译通过');
      showToast(`编译成功 · ${c.pages ?? '?'} 页 · ${c.errorCount || 0} 报错（${c.elapsedSec}s）`, 3200);
      if (openAfter && c.hasCachedPdf) openPdfModal();
    } catch (err) {
      setSaveStatus('error', '编译失败');
      showToast(`编译失败：${err.message}`, 4200);
    }
  }

  function openPdfModal() {
    if (!app.latex.hasCachedPdf) { compileOnlyAndPreview(true); return; }
    const c = app.revState.lastCompile;
    $('pdf-dialog-title').textContent = c?.pages ? `最新编译预览（${c.pages} 页 · ${c.errorCount || 0} 报错）` : '最新编译结果预览';
    $('pdf-frame').src = `/api/latex/pdf?t=${Date.now()}`;
    const ext = $('pdf-ext-link');
    if (app.latex.current?.projectUrl) { ext.href = app.latex.current.projectUrl; ext.hidden = false; }
    else ext.hidden = true;
    $('pdf-dialog').showModal();
  }

  // =========================================================================
  // SKILLS / ISSUES / MCP / BRIDGE / MATERIALS
  // =========================================================================
  function renderSkillsDialog() {
    const list = $('skills-list');
    if (!app.skills.length) { list.innerHTML = `<div class="unchanged-banner">未发现 Skill。可在下方添加自定义 Skill。</div>`; return; }
    list.innerHTML = app.skills.map((sk) => {
      const checked = app.activeSkills.includes(sk.name);
      const srcLabel = sk.source === 'custom' ? '自定义' : (sk.source === 'bundled' ? '内置' : '自动发现');
      const rulesHtml = (sk.rulesPreview || []).length ? `<ul class="skill-rules">${sk.rulesPreview.map((r) => `<li>${escHtml(r)}</li>`).join('')}</ul>` : '';
      const delBtn = sk.editable ? `<button type="button" class="btn btn-sm btn-quiet" data-del-skill="${escHtml(sk.name)}" style="color:var(--al-red)">删除</button>` : '';
      return `
        <label class="skill-card ${checked ? 'is-active' : ''}">
          <input type="checkbox" value="${escHtml(sk.name)}" ${checked ? 'checked' : ''}>
          <div class="skill-card-body">
            <div class="skill-card-top"><span class="skill-name">${escHtml(sk.name)}</span><span class="skill-badge ${sk.source === 'custom' ? 'custom' : ''}">${srcLabel}</span><span class="skill-badge">${escHtml(sk.scope || 'both')}</span>${delBtn}</div>
            <div class="skill-desc">${escHtml(sk.description)}</div>
            ${rulesHtml}
          </div>
        </label>
      `;
    }).join('');
  }

  async function saveActiveSkills() {
    const selected = [...$('skills-list').querySelectorAll('input[type="checkbox"]:checked')].map((x) => x.value);
    const res = await fetch('/api/skills/active', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ skills: selected }) });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || '保存失败');
    app.skills = data.items || app.skills;
    app.activeSkills = data.active || [];
    renderTopbarMeta();
    if (app.mode === 'rebuttal') renderRebEditor();
    $('skills-dialog').close();
    showToast(`已启用 ${app.activeSkills.length} 个 Skill（MCP 与 Codex 实时生效）✓`);
  }

  async function copyComposedSkillPrompt(taskType, extra = {}) {
    const body = { taskType, ...extra };
    if (['revision', 'local_finetune', 'translation'].includes(taskType) && !body.itemId) body.itemId = app.activeId;
    else if (taskType === 'rebuttal' && !body.reviewerId) body.reviewerId = app.rebState.activeReviewer;
    try {
      const res = await fetch('/api/skills/compose', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '生成失败');
      await copyToClipboard(data.prompt, `已复制提示词（含 ${data.activeSkills.length} 个 Active Skills，${data.charCount} 字符）✓`);
    } catch (err) {
      showToast(`生成提示词失败：${err.message}`, 3500);
    }
  }

  async function setPaperStage(stage, opts = {}) {
    try {
      const res = await fetch('/api/revision/stage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage, lockBaseline: Boolean(opts.lockBaseline), baselineLabel: opts.baselineLabel || '' }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '阶段切换失败');
      app.revState = data.revisionState;
      renderRevisionAll();
      const names = { macro: '阶段 1 · AI 大调整', local: '阶段 2 · 局部微调', translation: '阶段 3 · 翻译投稿' };
      showToast(opts.lockBaseline ? `已锁定初版快照并进入${names[stage] || stage} ✓` : `已切换至${names[stage] || stage} ✓`, 3000);
    } catch (err) {
      showToast(err.message, 3600);
    }
  }

  function captureEditorOrProseSelection() {
    for (const [elId, lang] of [['zh-inline-editor', 'zh'], ['en-inline-editor', 'en']]) {
      const ta = $(elId);
      if (ta && !ta.hidden && typeof ta.selectionStart === 'number' && ta.selectionEnd > ta.selectionStart) {
        const txt = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
        if (txt) return { text: txt, lang };
      }
    }
    const sel = window.getSelection();
    const s = sel ? sel.toString().trim() : '';
    if (s) {
      const node = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      const inEn = Boolean(node && node.closest('#en-studio'));
      return { text: s, lang: inEn ? 'en' : 'zh' };
    }
    return null;
  }

  function renderIssuesDialog() {
    $('iss-mode').value = app.mode;
    $('iss-context').value = app.mode === 'revision'
      ? `Revision · ${app.activeId} (${getRevItem(app.activeId)?.code || ''})`
      : `Rebuttal · ${app.rebState?.activeReviewer || ''} / ${app.rebState?.activeId || ''}`;
    const list = $('issues-list');
    if (!app.issues.length) { list.innerHTML = `<div class="unchanged-banner">尚未记录使用问题。遇到任何交互不便可记在这里。</div>`; return; }
    list.innerHTML = app.issues.map((iss) => `
      <div class="issue-card ${iss.status === 'resolved' ? 'resolved' : ''}">
        <div class="issue-meta">
          <span><strong>${escHtml(iss.id)}</strong> · ${escHtml(iss.title)}</span>
          <span><span class="sev-pill sev-${escHtml(iss.severity)}">${escHtml(iss.severity)}</span> <span class="skill-badge">${escHtml(iss.mode)}</span> <button type="button" class="btn btn-sm btn-quiet" data-toggle-issue="${escHtml(iss.id)}" data-next-st="${iss.status === 'resolved' ? 'open' : 'resolved'}">${iss.status === 'resolved' ? '重开' : '标为已解决'}</button></span>
        </div>
        <div class="muted" style="margin-bottom:4px">上下文：${escHtml(iss.context || '-')} · ${escHtml(iss.localTime || iss.createdAt)}</div>
        ${iss.notes ? `<div class="issue-notes">${escHtml(iss.notes)}</div>` : ''}
      </div>
    `).join('');
  }

  async function openMcpDialog() {
    $('mcp-dialog').showModal();
    try {
      const res = await fetch('/api/mcp/info');
      const data = await res.json();
      const url = data.endpoint || `${location.origin}/mcp`;
      $('mcp-endpoint-url').textContent = url;
      $('mcp-http-snippet').textContent = JSON.stringify({ mcpServers: { 'paper-workbench': { url } } }, null, 2);
      $('mcp-stdio-snippet').textContent = JSON.stringify({ mcpServers: { 'paper-workbench': { command: 'python', args: ['mcp_stdio.py', '--url', url] } } }, null, 2);
      const tools = data.tools || [];
      $('mcp-tools-count').textContent = `共 ${tools.length} 个工具`;
      $('mcp-tools-grid').innerHTML = tools.map((t) => `<div class="mcp-tool-item"><div class="mcp-tool-name">${escHtml(t.name)}</div><div class="mcp-tool-desc">${escHtml(t.description)}</div></div>`).join('');
    } catch (err) {
      showToast(`读取 MCP 信息失败：${err.message}`);
    }
  }

  function openLinkRevisionDialog(pointId) {
    const pt = rebPoints().find((p) => p.id === pointId);
    if (!pt) return;
    app.linkingPointId = pointId;
    $('link-rev-title').textContent = `关联论文段落 → ${pt.id} (${pt.title.slice(0, 28)})`;
    const curLinks = new Set(pt.linkedRevisions || []);
    $('link-rev-checklist').innerHTML = (app.manuscript?.items || []).map((it) => {
      const st = getRevItemState(it.id);
      const meta = REV_STATUS_META[st.status] || REV_STATUS_META.unchanged;
      return `<label class="push-check-row"><input type="checkbox" value="${escHtml(it.id)}" ${curLinks.has(it.id) ? 'checked' : ''}><span class="push-check-code">${escHtml(it.code)}</span><span class="push-check-title">${escHtml(it.title)}</span><span class="status-pill ${meta.cls}">${escHtml(meta.label)}</span></label>`;
    }).join('');
    $('link-rev-dialog').showModal();
  }

  function openRebMaterialsDialog() {
    $('reb-project-title').value = app.rebData.project.title || '';
    $('reb-project-limit').value = rebLimit();
    const revs = rebReviewers();
    $('reb-mat-reviewer').innerHTML = revs.map((r) => `<option value="${escHtml(r.id)}">${escHtml(r.label)} (${escHtml(r.id)})</option>`).join('') + '<option value="__new__">＋ 添加新审稿人</option>';
    $('reb-mat-reviewer').value = revs.some((r) => r.id === app.rebState.activeReviewer) ? app.rebState.activeReviewer : '__new__';
    fillRebMaterialOptions();
    $('reb-project-dialog').showModal();
  }

  function fillRebMaterialOptions() {
    const who = $('reb-mat-reviewer').value;
    $('reb-new-reviewer-fields').hidden = who !== '__new__';
    let n = 1;
    while (rebReviewers().some((r) => r.id === `R${n}`)) n++;
    $('reb-new-rev-id').value = `R${n}`;
    $('reb-new-rev-label').value = `审稿人 ${n} (R${n})`;
    const pts = rebPoints().filter((p) => p.reviewer === who);
    $('reb-mat-point').innerHTML = '<option value="__new__">＋ 添加一条新意见</option>' + pts.map((p) => `<option value="${escHtml(p.id)}">${escHtml(p.id)} · ${escHtml(p.title)}</option>`).join('');
    $('reb-mat-point').value = '__new__';
    fillRebMaterialPoint();
  }

  function fillRebMaterialPoint() {
    const p = rebPoints().find((x) => x.id === $('reb-mat-point').value);
    $('reb-mat-section').value = p?.section || 'W';
    $('reb-mat-title').value = p?.title || '';
    $('reb-mat-en').value = p?.original_en || '';
    $('reb-mat-zh').value = p?.original_zh || '';
    $('reb-project-message').textContent = '';
  }

  async function saveRebProjectToServer(projectObj, nextState) {
    const res = await fetch('/api/rebuttal/project', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: projectObj, state: nextState || app.rebState }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || '保存材料失败');
    app.rebData = data.data;
    app.rebState = data.state;
    if (data.bridge) app.bridge = data.bridge;
    renderRebuttalAll();
  }

  async function startCodexConsolidation() {
    const who = app.rebState.summaryReviewer || app.rebState.activeReviewer;
    const materials = rebMaterialsFor(who);
    if (!materials.some((m) => m.chinese_full.trim())) return showToast('请先在「最终版」中填写这位审稿人的中文回应。');
    const id = crypto.randomUUID().replace(/-/g, '');
    const sig = rebSourceSignature(who);
    app.rebState.generationJobs = app.rebState.generationJobs || {};
    app.rebState.generationJobs[who] = { id, startedAt: nowIso(), baseUpdatedAt: rebSummaryFor(who).updatedAt || '' };
    renderRebSummary();
    try {
      const res = await fetch('/api/rebuttal/generate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: id, sourceSha256: app.rebData.source_sha256, reviewer: who, limit: rebLimit(), sourceSignature: sig, materials }),
      });
      const data = await res.json();
      if (!res.ok) {
        delete app.rebState.generationJobs[who];
        renderRebSummary();
        return showToast(data.message || data.error || '无法启动 Codex 整理', 3800);
      }
      pollCodexJob(who, id);
    } catch (err) {
      delete app.rebState.generationJobs[who];
      renderRebSummary();
      showToast(`启动失败：${err.message}`, 3600);
    }
  }

  async function pollCodexJob(who, id) {
    if (app.rebPollingJobs.has(id)) return;
    app.rebPollingJobs.add(id);
    try {
      while (app.rebState.generationJobs?.[who]?.id === id) {
        const res = await fetch(`/api/rebuttal/jobs/${id}`, { cache: 'no-store' });
        if (!res.ok) break;
        const job = await res.json();
        if (job.status === 'succeeded' && job.result) {
          const old = rebSummaryFor(who);
          const history = [...(old.history || [])];
          if (old.en || old.zh) history.unshift({ en: old.en, zh: old.zh, updatedAt: old.updatedAt, sourceSignature: old.sourceSignature, label: 'Codex 更新前的整合稿' });
          const stamp = job.finishedAt || nowIso();
          app.rebState.summaries[who] = {
            en: job.result.english, zh: job.result.chinese, updatedAt: stamp, generatedAt: stamp,
            sourceSignature: job.sourceSignature || '', lastJobId: id, history: history.slice(0, 20),
          };
          delete app.rebState.generationJobs[who];
          queueRebSave(); renderRebSummary();
          showToast(`${who} 整合完成：${charCount(job.result.english)} / ${rebLimit()} 字符 ✓`, 3400);
          return;
        }
        if (job.status === 'failed') { delete app.rebState.generationJobs[who]; renderRebSummary(); showToast(job.message || 'Codex 整理失败', 4000); return; }
        app.rebState.generationJobs[who].message = job.message;
        renderRebSummary();
        await new Promise((r) => setTimeout(r, 1800));
      }
    } finally { app.rebPollingJobs.delete(id); }
  }

  // =========================================================================
  // EVENT WIRING
  // =========================================================================
  function wireEvents() {
    // Activity Rail & Shell
    const toggleRail = () => {
      app.railCollapsed = !app.railCollapsed;
      savePref('pw:railCollapsedV2', app.railCollapsed ? '1' : '0');
      applyShellState();
    };
    $('btn-rail-collapse').addEventListener('click', toggleRail);
    $('btn-topbar-rail').addEventListener('click', toggleRail);
    $('btn-toggle-stage-bar').addEventListener('click', () => {
      app.stageBarOpen = !app.stageBarOpen;
      savePref('pw:stageBarOpen', app.stageBarOpen ? '1' : '0');
      applyShellState();
    });
    $('btn-toggle-sidebar').addEventListener('click', () => {
      app.sidebarCollapsed = !app.sidebarCollapsed;
      savePref('pw:sidebarCollapsedV2', app.sidebarCollapsed ? '1' : '0');
      applyShellState();
    });
    $('mode-switcher').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-app-mode]');
      if (btn) setAppMode(btn.dataset.appMode);
    });

    // Workspaces & Project Hub + Topbar Quick Switcher
    $('btn-workspaces').addEventListener('click', () => openProjectHub('mine'));
    $('btn-rail-workspaces').addEventListener('click', () => openProjectHub('mine'));
    $('act-import-tex').addEventListener('click', () => openProjectHub('local'));

    $('btn-topbar-project').addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = $('project-popover');
      const willOpen = pop.hidden;
      $('more-menu').hidden = true;
      $('reb-backup-menu').hidden = true;
      if (willOpen) {
        renderProjectPopover();
        if (!app.texliteProjects.length && app.latex?.backends?.texlite?.configured) refreshTexLiteCatalog(true);
      }
      pop.hidden = !willOpen;
      $('btn-topbar-project').setAttribute('aria-expanded', String(willOpen));
    });
    $('project-popover').addEventListener('click', (e) => e.stopPropagation());
    $('pop-open-hub').addEventListener('click', () => openProjectHub('mine'));
    $('pop-refresh-tl').addEventListener('click', () => refreshTexLiteCatalog(false));
    $('pop-import-local').addEventListener('click', () => openProjectHub('local'));
    $('pop-config-conn').addEventListener('click', () => openProjectHub('connections'));

    $('popover-ws-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pop-ws]');
      if (btn) switchWorkspaceById(btn.dataset.popWs);
    });
    $('popover-tl-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pop-tl]');
      if (!btn) return;
      const pid = btn.dataset.popTl;
      const existing = (app.workspaces?.items || []).find((w) => w.backend === 'texlite' && w.backendProjectId === pid);
      if (existing) {
        switchWorkspaceById(existing.id);
        return;
      }
      const proj = app.texliteProjects.find((p) => p.id === pid);
      openProjectHub('texlite');
      if (proj) selectTexLiteHubProject(proj);
    });

    $('ws-hub-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-hub-tab]');
      if (btn) setHubTab(btn.dataset.hubTab);
    });
    $('btn-ws-tl-go-conn').addEventListener('click', () => setHubTab('connections'));
    $('btn-ws-tl-refresh').addEventListener('click', () => refreshTexLiteCatalog(false));
    $('ws-tl-search').addEventListener('input', renderTexLiteHubList);
    $('ws-tl-list').addEventListener('click', (e) => {
      const card = e.target.closest('[data-tl-pick]');
      if (!card) return;
      const proj = app.texliteProjects.find((p) => p.id === card.dataset.tlPick);
      if (proj) selectTexLiteHubProject(proj);
    });

    $('btn-ws-tl-import').addEventListener('click', async () => {
      if (!app.tlSelectedProj) return showToast('请先在左侧选择一篇 TexLite 论文');
      const name = $('ws-tl-name').value.trim() || app.tlSelectedProj.name;
      const btn = $('btn-ws-tl-import');
      btn.disabled = true;
      btn.textContent = '正在拉取并解析…';
      try {
        const res = await fetch('/api/workspaces/create', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            venue: $('ws-tl-venue').value.trim() || 'LaTeX Manuscript',
            backend: 'texlite',
            projectRef: app.tlSelectedProj.id,
            texFile: $('ws-tl-texfile').value || app.tlSelectedProj.mainFile || 'main.tex',
            recursive: $('ws-tl-recursive').checked,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '导入失败');
        app.freshDismissed = false;
        applyBootstrapPayload(data);
        $('workspaces-dialog').close();
        showToast(`已从 TexLite 导入「${name}」（${data.manuscript?.items?.length || 0} 个段落）✓`, 3600);
      } catch (err) {
        showToast(`导入失败：${err.message}`, 4000);
      } finally {
        btn.disabled = false;
        btn.textContent = '导入并打开此论文';
      }
    });

    $('btn-save-tl-cfg').addEventListener('click', async () => {
      const btn = $('btn-save-tl-cfg');
      btn.disabled = true;
      try {
        const res = await fetch('/api/latex/configure', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            backend: 'texlite',
            url: $('cfg-tl-url').value.trim(),
            username: $('cfg-tl-user').value.trim(),
            password: $('cfg-tl-pass').value,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '连接失败');
        $('cfg-tl-pass').value = '';
        app.latex = data.status || app.latex;
        app.texliteProjects = data.projects || [];
        $('hub-tl-count').textContent = String(app.texliteProjects.length);
        renderTopbarMeta();
        renderConnectionsTab();
        showToast(`TexLite 连接成功，发现 ${app.texliteProjects.length} 个项目 ✓`, 3500);
      } catch (err) {
        showToast(`TexLite 配置失败：${err.message}`, 4200);
      } finally {
        btn.disabled = false;
      }
    });

    $('btn-save-ol-cfg').addEventListener('click', async () => {
      const btn = $('btn-save-ol-cfg');
      btn.disabled = true;
      try {
        const res = await fetch('/api/latex/configure', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            backend: 'overleaf',
            mcpUrl: $('cfg-ol-url').value.trim(),
            token: $('cfg-ol-token').value,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '验证失败');
        $('cfg-ol-token').value = '';
        app.latex = data.status || app.latex;
        const texFiles = (data.files || []).filter((f) => f.toLowerCase().endsWith('.tex'));
        if (texFiles.length) {
          $('ws-ol-texfile').innerHTML = texFiles.map((f) => `<option value="${escHtml(f)}">${escHtml(f)}</option>`).join('');
        }
        renderTopbarMeta();
        renderConnectionsTab();
        showToast(`Overleaf MCP 验证成功（${texFiles.length} 个 .tex 文件）✓`, 3500);
      } catch (err) {
        showToast(`Overleaf 配置失败：${err.message}`, 4200);
      } finally {
        btn.disabled = false;
      }
    });

    $('btn-ws-ol-files').addEventListener('click', async () => {
      try {
        const res = await fetch('/api/latex/files?backend=overleaf');
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '读取失败');
        const texFiles = data.texFiles?.length ? data.texFiles : ['main.tex'];
        $('ws-ol-texfile').innerHTML = texFiles.map((f) => `<option value="${escHtml(f)}">${escHtml(f)}</option>`).join('');
        showToast(`已拉取 ${texFiles.length} 个 .tex 文件 ✓`);
      } catch (err) {
        showToast(`读取 Overleaf 文件失败：${err.message}`, 3600);
      }
    });

    $('btn-ws-ol-import').addEventListener('click', async () => {
      const name = $('ws-ol-name').value.trim() || 'Overleaf Paper';
      const btn = $('btn-ws-ol-import');
      btn.disabled = true;
      try {
        const res = await fetch('/api/workspaces/create', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            venue: $('ws-ol-venue').value.trim() || 'LaTeX Manuscript',
            backend: 'overleaf',
            texFile: $('ws-ol-texfile').value || 'main.tex',
            recursive: true,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '导入失败');
        app.freshDismissed = false;
        applyBootstrapPayload(data);
        $('workspaces-dialog').close();
        showToast(`已从 Overleaf 导入「${name}」✓`);
      } catch (err) {
        showToast(`导入失败：${err.message}`, 3800);
      } finally {
        btn.disabled = false;
      }
    });

    $('btn-ws-pick-tex').addEventListener('click', async () => {
      const r = await callDesktopHost('pickTexFile');
      if (r.ok && r.path) {
        app.pendingWebTexContent = '';
        app.pendingWebTexFilename = '';
        $('ws-new-tex-path').value = r.path;
        if (!$('ws-new-name').value.trim()) {
          const parts = r.path.replace(/\\/g, '/').split('/');
          $('ws-new-name').value = parts.length >= 2 ? parts[parts.length - 2] : 'MyPaper';
        }
      } else if (r.unsupported) {
        $('ws-web-tex-file').click();
      }
    });
    $('ws-web-tex-file').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (!f) return;
      app.pendingWebTexContent = await f.text();
      app.pendingWebTexFilename = f.name;
      $('ws-new-tex-path').value = `[网页已选文件] ${f.name}`;
      if (!$('ws-new-name').value.trim()) {
        $('ws-new-name').value = f.name.replace(/\.tex$/i, '') || 'MyPaper';
      }
      showToast(`已读取 ${f.name}，点击「创建并打开工作区」即可导入 ✓`);
    });
    $('btn-backend-pick-local').addEventListener('click', async () => {
      const r = await callDesktopHost('pickTexFile');
      if (r.ok && r.path) $('backend-local-path').value = r.path;
      else if (r.unsupported) showToast('请直接输入本地 .tex 路径或目录', 2600);
    });

    $('btn-ws-create').addEventListener('click', async () => {
      const name = $('ws-new-name').value.trim();
      if (!name) return showToast('请输入论文名称');
      const rawPath = $('ws-new-tex-path').value.trim();
      const isWebPicked = Boolean(app.pendingWebTexContent && rawPath.startsWith('[网页已选文件]'));
      try {
        const res = await fetch('/api/workspaces/create', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            venue: $('ws-new-venue').value.trim() || 'LaTeX Manuscript',
            texPath: isWebPicked ? null : (rawPath || null),
            texContent: isWebPicked ? app.pendingWebTexContent : null,
            texFilename: isWebPicked ? (app.pendingWebTexFilename || 'main.tex') : 'main.tex',
            granularity: $('ws-new-granularity').value,
            recursive: $('ws-new-recursive').checked,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '创建失败');
        $('ws-new-name').value = ''; $('ws-new-tex-path').value = '';
        app.pendingWebTexContent = ''; app.pendingWebTexFilename = '';
        app.freshDismissed = false;
        applyBootstrapPayload(data);
        renderWorkspacesDialog();
        $('workspaces-dialog').close();
        showToast(`已创建并打开工作区：${name} ✓`);
      } catch (err) {
        showToast(`创建失败：${err.message}`, 3800);
      }
    });

    $('btn-ws-rename-cancel').addEventListener('click', () => { app.renamingWsId = ''; $('ws-rename-box').hidden = true; });
    $('btn-ws-rename-save').addEventListener('click', async () => {
      if (!app.renamingWsId) return;
      try {
        const res = await fetch('/api/workspaces/rename', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: app.renamingWsId,
            name: $('ws-edit-name').value.trim(),
            venue: $('ws-edit-venue').value.trim(),
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '重命名失败');
        app.workspaces = data.workspaces;
        if (app.workspaces.activeId === app.renamingWsId && app.manuscript) {
          app.manuscript.brandName = $('ws-edit-name').value.trim() || app.manuscript.brandName;
          app.manuscript.targetVenue = $('ws-edit-venue').value.trim() || app.manuscript.targetVenue;
        }
        app.renamingWsId = '';
        $('ws-rename-box').hidden = true;
        renderTopbarMeta();
        renderWorkspacesDialog();
        showToast('已保存工作区名称 ✓');
      } catch (err) {
        showToast(err.message, 3400);
      }
    });

    $('ws-list').addEventListener('click', async (e) => {
      const sw = e.target.closest('[data-ws-switch]');
      if (sw) { switchWorkspaceById(sw.dataset.wsSwitch); return; }
      const rn = e.target.closest('[data-ws-rename]');
      if (rn) {
        const w = (app.workspaces?.items || []).find((x) => x.id === rn.dataset.wsRename);
        if (w) {
          app.renamingWsId = w.id;
          $('ws-edit-name').value = w.name || '';
          $('ws-edit-venue').value = w.venue || '';
          $('ws-rename-box').hidden = false;
          $('ws-edit-name').focus();
        }
        return;
      }
      const del = e.target.closest('[data-ws-del]');
      if (del) {
        const res = await fetch('/api/workspaces/delete', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: del.dataset.wsDel, removeFiles: false }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) return showToast(data.error || '移除失败');
        applyBootstrapPayload(data);
        renderWorkspacesDialog();
        showToast('已从工作区列表移除（磁盘文件夹保留）');
      }
    });

    $('btn-fresh-dismiss').addEventListener('click', () => { app.freshDismissed = true; $('rev-fresh-callout').hidden = true; });
    $('btn-fresh-mcp-prompt').addEventListener('click', () => copyComposedSkillPrompt('revision'));

    // Backend Switcher
    $('btn-backend-pill').addEventListener('click', openBackendDialog);
    $('backend-status-pill').addEventListener('click', openBackendDialog);
    $('act-backend-switch').addEventListener('click', openBackendDialog);
    $('backend-cards').addEventListener('click', async (e) => {
      const card = e.target.closest('[data-pick-backend]');
      if (!card) return;
      app.pickerBackend = card.dataset.pickBackend;
      renderBackendCards();
      if (app.pickerBackend === 'texlite' && app.latex.backends?.texlite?.configured) await loadTexLiteProjects();
    });
    $('btn-refresh-projects').addEventListener('click', loadTexLiteProjects);
    $('btn-apply-backend').addEventListener('click', applyBackendSelection);

    // External link helper for WebView2
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[target="_blank"]');
      if (a && a.href && hasDesktopHost() && a.href.startsWith('http')) {
        e.preventDefault();
        callDesktopHost('openExternal', { url: a.href });
      }
    });

    // Skills Dialog
    $('btn-skills').addEventListener('click', () => { renderSkillsDialog(); $('skills-dialog').showModal(); });
    $('btn-save-skills').addEventListener('click', () => saveActiveSkills().catch((err) => showToast(err.message)));
    $('btn-skills-refresh').addEventListener('click', async () => {
      const res = await fetch('/api/skills/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (data.ok) { app.skills = data.items; app.activeSkills = data.active; renderSkillsDialog(); renderTopbarMeta(); showToast('已重新扫描 Skills 目录 ✓'); }
    });
    $('btn-save-custom-skill').addEventListener('click', async () => {
      try {
        const res = await fetch('/api/skills/custom', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: $('cs-name').value.trim(), scope: $('cs-scope').value, description: $('cs-desc').value.trim(), content: $('cs-body').value, activate: true }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '保存失败');
        app.skills = data.items; app.activeSkills = data.active;
        $('cs-name').value = ''; $('cs-desc').value = ''; $('cs-body').value = '';
        $('custom-skill-details').open = false;
        renderSkillsDialog(); renderTopbarMeta();
        showToast(`已创建并启用自定义 Skill：${data.skill.name} ✓`);
      } catch (err) { showToast(err.message, 3600); }
    });
    $('skills-list').addEventListener('click', async (e) => {
      const del = e.target.closest('[data-del-skill]');
      if (!del) return;
      e.preventDefault(); e.stopPropagation();
      const name = del.dataset.delSkill;
      const res = await fetch('/api/skills/custom/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      const data = await res.json();
      if (data.ok) { app.skills = data.items; app.activeSkills = data.active; renderSkillsDialog(); renderTopbarMeta(); showToast(`已删除自定义 Skill：${name}`); }
    });

    // Issues Dialog
    $('btn-issues').addEventListener('click', () => { renderIssuesDialog(); $('issues-dialog').showModal(); });
    $('btn-submit-issue').addEventListener('click', async () => {
      try {
        const res = await fetch('/api/issues', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: $('iss-title').value, mode: $('iss-mode').value, severity: $('iss-sev').value, context: $('iss-context').value, notes: $('iss-notes').value }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '记录失败');
        app.issues = data.issues; $('iss-title').value = ''; $('iss-notes').value = '';
        renderIssuesDialog(); renderTopbarMeta(); showToast(`已记录 ${data.issue.id} 到 usage_issues.md ✓`);
      } catch (err) { showToast(err.message, 3400); }
    });
    $('issues-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-toggle-issue]');
      if (!btn) return;
      const res = await fetch('/api/issues/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: btn.dataset.toggleIssue, status: btn.dataset.nextSt }) });
      const data = await res.json();
      if (data.ok) { app.issues = data.issues; renderIssuesDialog(); renderTopbarMeta(); }
    });

    // MCP Dialog
    $('btn-mcp').addEventListener('click', openMcpDialog);
    $('btn-copy-mcp-url').addEventListener('click', () => copyToClipboard($('mcp-endpoint-url').textContent, '已复制 MCP 地址 ✓'));
    $('btn-copy-mcp-http').addEventListener('click', () => copyToClipboard($('mcp-http-snippet').textContent, '已复制 Streamable HTTP MCP 配置 ✓'));
    $('btn-copy-mcp-stdio').addEventListener('click', () => copyToClipboard($('mcp-stdio-snippet').textContent, '已复制 Stdio MCP 配置 ✓'));

    // Comments Dialog
    $('btn-comments').addEventListener('click', openCommentsDialog);
    $('btn-refresh-comments').addEventListener('click', loadComments);
    $('comments-body').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-reply-send]');
      if (!btn) return;
      const cid = btn.dataset.replySend;
      const inp = $('comments-body').querySelector(`[data-reply-input="${CSS.escape(cid)}"]`);
      const text = inp?.value.trim() || '';
      if (!text) return;
      btn.disabled = true;
      try {
        const res = await fetch('/api/latex/comments/reply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ commentId: cid, content: text }) });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '回复失败');
        showToast('评论回复已提交 ✓'); await loadComments();
      } catch (err) { showToast(`回复失败：${err.message}`, 3600); } finally { btn.disabled = false; }
    });

    // Desktop <-> Web Live Bridge & 3-Stage Paper Workflow
    $('btn-open-browser').addEventListener('click', () => {
      callDesktopHost('openExternal', { url: window.location.origin });
    });

    $('stage-stepper').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-stage]');
      if (btn) setPaperStage(btn.dataset.stage, { lockBaseline: btn.dataset.stage === 'local' && !app.revState?.baselineSnapshot });
    });
    $('btn-lock-baseline').addEventListener('click', () => setPaperStage('local', { lockBaseline: true }));
    $('btn-enter-translation').addEventListener('click', () => setPaperStage('translation'));
    $('btn-stage-push').addEventListener('click', openPushDialog);

    $('btn-copy-local-queue').addEventListener('click', () => {
      const openReqs = (app.revState?.localRequests || []).filter((r) => r.status !== 'resolved');
      if (!openReqs.length) return showToast('当前没有待处理的局部微调指令');
      const lines = openReqs.map((r) => `- [${r.id}] 段落 ${r.itemCode} (${r.itemId}, ${r.lang.toUpperCase()}): ${r.instruction}${r.selectedText ? ` | 指定片段: "${r.selectedText}"` : ''}`);
      const sk = app.activeSkills.length ? `，严格遵守已启用的 Skills（${app.activeSkills.join(', ')}）` : '';
      copyToClipboard(
        `请通过 Paper Workbench MCP 读取 revision_list_local_requests 中的局部微调队列${sk}。注意：本稿已锁定初版，请仅修改下列指定片段，保持其余句子原样不变；改完后调用 revision_propose_edit 与 revision_resolve_local_request：\n\n${lines.join('\n')}`,
        `已复制 ${openReqs.length} 条局部微调指令给 AI ✓`,
      );
    });

    $('btn-toggle-trans-panel').addEventListener('click', () => {
      app.transPanelOpen = !app.transPanelOpen;
      renderWorkflowStage();
    });

    $('btn-copy-trans-queue').addEventListener('click', () => {
      const list = (app.manuscript?.items || []).filter((it) => getRevItemState(it.id).zhNeedsEnSync);
      const codes = list.map((it) => `${it.code}(${it.id})`).join('、');
      const sk = app.activeSkills.length ? `，严格遵守已启用的 Skills（${app.activeSkills.join(', ')}）` : '';
      copyToClipboard(
        list.length
          ? `【阶段 3 · 翻译投稿同步】请通过 Paper Workbench MCP 读取 revision_list_zh_sync_queue（${codes}）${sk}，忠实翻译为出版级英文 LaTeX，保留全部引用键与公式，并调用 revision_propose_edit(mark_en_synced=true) 写回。`
          : `【阶段 3 · 翻译投稿核验】请通过 Paper Workbench MCP 逐段核查 revision_list_items 中英文 LaTeX 的学术表述、数字口径与引用完整性${sk}。`,
        '已复制阶段 3 翻译投稿指令 ✓',
      );
    });

    $('btn-capture-selection').addEventListener('click', () => {
      const cap = captureEditorOrProseSelection();
      if (!cap) return showToast('请先在下方任意栏中用鼠标框选需要调整的词句');
      $('local-req-span').value = cap.text;
      $('local-req-lang').value = cap.lang;
      $('local-req-instruction').focus();
      showToast('已抓取选中文本，请输入要调整的具体要求 ✓');
    });

    $('btn-toggle-all-local').addEventListener('click', () => {
      app.showAllLocal = !app.showAllLocal;
      renderWorkflowStage();
    });

    $('btn-add-local-req').addEventListener('click', async () => {
      if (!app.activeId) return;
      const inst = $('local-req-instruction').value.trim();
      if (!inst) return showToast('请填写局部调整要求');
      try {
        const res = await fetch('/api/revision/local-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            itemId: app.activeId,
            lang: $('local-req-lang').value,
            selectedText: $('local-req-span').value.trim(),
            instruction: inst,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '添加失败');
        app.revState.localRequests = data.localRequests;
        $('local-req-span').value = '';
        $('local-req-instruction').value = '';
        renderWorkflowStage();
        showToast(`已加入局部微调队列：${data.request.id} ✓`);
      } catch (err) {
        showToast(err.message, 3400);
      }
    });

    $('local-req-list').addEventListener('click', async (e) => {
      const jmp = e.target.closest('[data-loc-jump]');
      if (jmp) { jumpToRevisionItem(jmp.dataset.locJump); return; }
      const prm = e.target.closest('[data-loc-prompt]');
      if (prm) { copyComposedSkillPrompt('local_finetune', { itemId: prm.dataset.locItem, requestId: prm.dataset.locPrompt }); return; }
      const tog = e.target.closest('[data-loc-toggle]');
      if (tog) {
        const res = await fetch('/api/revision/local-requests/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: tog.dataset.locToggle, status: tog.dataset.locNext }),
        });
        const data = await res.json();
        if (data.ok) { app.revState.localRequests = data.localRequests; renderWorkflowStage(); }
        return;
      }
      const del = e.target.closest('[data-loc-del]');
      if (del) {
        const res = await fetch('/api/revision/local-requests/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: del.dataset.locDel }),
        });
        const data = await res.json();
        if (data.ok) { app.revState.localRequests = data.localRequests; renderWorkflowStage(); showToast('已移除局部调整指令'); }
      }
    });

    $('btn-trans-open-sync').addEventListener('click', () => $('btn-zh-sync-list').click());
    $('trans-queue-mini').addEventListener('click', (e) => {
      const jmp = e.target.closest('[data-trans-jump]');
      if (jmp) { jumpToRevisionItem(jmp.dataset.transJump); return; }
      const prm = e.target.closest('[data-trans-prompt]');
      if (prm) { copyComposedSkillPrompt('translation', { itemId: prm.dataset.transPrompt }); }
    });
    $('submission-checklist').addEventListener('change', async (e) => {
      const inp = e.target.closest('input[data-sub-chk]');
      if (!inp) return;
      const patch = { [inp.dataset.subChk]: inp.checked };
      const res = await fetch('/api/revision/submission-checklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (data.ok) {
        app.revState.submissionChecklist = data.submissionChecklist;
        renderWorkflowStage();
      }
    });

    // Topbar Paper Tabs + Unified 3-Way Mode Switch (Overleaf Editor | Translate | Rebuttal)
    const setFullPaperMode = (flag, jumpItemId = '', subMode = null) => {
      if (subMode === 'translate') {
        app.revisionView = 'translate';
      } else {
        app.revisionView = 'editor';
      }
      savePref('pw:revisionView', app.revisionView);
      if (jumpItemId) app.activeId = jumpItemId;
      if (app.mode !== 'revision') setAppMode('revision');
      else renderRevisionAll();
      if (jumpItemId) {
        if (app.revisionView === 'translate') {
          setTimeout(() => $(`fp-sec-${jumpItemId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
        } else {
          setTimeout(() => selectOvSection(jumpItemId, true), 40);
        }
      }
    };

    const copyBatchTranslationPrompt = () => {
      const items = app.manuscript?.items || [];
      const pending = items.filter((it) => getRevItemState(it.id).zhNeedsEnSync);
      const locked = items.filter((it) => getRevItemState(it.id).zhLocked);
      const targets = pending.length ? pending : locked;
      const codes = targets.map((it) => `${it.code}(${it.id}${getRevItemState(it.id).zhLocked ? ',已锁中文' : ''})`).join('、');
      const sk = app.activeSkills.length ? `，严格遵守已启用的 Skills（${app.activeSkills.join(', ')}）` : '';
      const prompt = targets.length
        ? `【中译英批量同步任务】请通过 Paper Workbench MCP 逐段读取 ${pending.length ? 'revision_list_zh_sync_queue' : 'revision_list_items(zh_locked=true)'}（共 ${targets.length} 节：${codes}）${sk}。\n要求：\n1. 严格以最终中文定稿为准逐句忠实翻译为出版级英文 LaTeX，严禁改动已锁定的中文内容；\n2. 完整保留全部 \\cite{}、\\label{}、\\ref{}、\\eqref{}、图表环境与实验数值；\n3. 翻译后调用 revision_propose_edit(item_id=..., rev_en=..., mark_en_synced=true) 写回。`
        : `【全篇中译英核验】请通过 Paper Workbench MCP 逐段核查 revision_list_items 中的中英文一致性、引文完整度与学术表述${sk}。`;
      copyToClipboard(prompt, targets.length ? `已复制 ${targets.length} 节中译英批量指令` : '已复制全篇中译英核验指令');
    };

    $('topbar-paper-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-top-ws]');
      if (b && b.dataset.topWs !== app.workspaces?.activeId) switchWorkspaceById(b.dataset.topWs);
    });
    $('top-read-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-read-mode]');
      if (!b) return;
      const rm = b.dataset.readMode;
      if (rm === 'rebuttal') setAppMode('rebuttal');
      else if (rm === 'translate') setFullPaperMode(true, '', 'translate');
      else setFullPaperMode(true, '', 'editor');
    });

    // ---- Overleaf A/B + Right PDF Preview Controls & Events ----
    $('ov-lang-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-ov-lang]');
      if (!b) return;
      app.ovLang = b.dataset.ovLang === 'en' ? 'en' : 'zh';
      savePref('pw:ovLang', app.ovLang);
      applyShellState();
      renderOvWorkbench(false);
    });
    $('ov-tog-pane-a').addEventListener('click', () => {
      app.ovShowPaneA = !app.ovShowPaneA;
      savePref('pw:ovShowPaneA', app.ovShowPaneA ? '1' : '0');
      applyShellState();
    });
    $('btn-ov-close-a').addEventListener('click', () => {
      app.ovShowPaneA = false;
      savePref('pw:ovShowPaneA', '0');
      applyShellState();
    });
    $('ov-tog-diff').addEventListener('click', () => {
      app.ovShowDiff = !app.ovShowDiff;
      savePref('pw:ovShowDiff', app.ovShowDiff ? '1' : '0');
      applyShellState();
      renderOvPaneA();
      renderOvPdfPreview(false);
    });
    $('ov-a-select').addEventListener('change', (e) => selectVersionA(e.target.value));
    $('btn-ov-save-a').addEventListener('click', () => saveCurrentBAsVersionA(''));
    $('btn-ov-copy-a').addEventListener('click', () => {
      const it = getRevItem(app.activeId);
      if (it) copyToClipboard(getVersionAText(it, app.ovLang), '已复制工作区 A 基准内容');
    });
    $('btn-ov-copy-b').addEventListener('click', () => {
      copyToClipboard($('ov-b-editor').value, '已复制工作区 B 当前内容');
    });
    $('btn-ov-a-to-b').addEventListener('click', () => {
      const it = getRevItem(app.activeId);
      if (!it) return;
      const isEn = app.ovLang === 'en';
      const prevSt = getRevItemState(it.id);
      if (!isEn && prevSt.zhLocked) {
        showToast(`${it.code} 中文已锁定，请先解锁后再恢复`);
        return;
      }
      const prevVal = isEn ? prevSt.rev_en : prevSt.rev_zh;
      const prevSync = prevSt.zhNeedsEnSync;
      const aVal = getVersionAText(it, app.ovLang);
      $('ov-b-editor').value = aVal;
      if (isEn) queueRevSave(it.id, { rev_en: aVal, zhNeedsEnSync: false, enSyncedAt: nowIso() });
      else queueRevSave(it.id, { rev_zh: aVal, zhNeedsEnSync: aVal.trim() !== it.rev_zh.trim(), zhEditedAt: nowIso() });
      syncOvGutter();
      renderOvEditorB();
      updateOvLiveSectionFast(it.id);
      renderRevStats();
      showToast(`已将基准 A 恢复到工作区 B (${it.code})`, 4200, () => {
        $('ov-b-editor').value = prevVal;
        queueRevSave(it.id, isEn ? { rev_en: prevVal, zhNeedsEnSync: prevSync } : { rev_zh: prevVal, zhNeedsEnSync: prevSync });
        syncOvGutter();
        renderOvEditorB();
        updateOvLiveSectionFast(it.id);
        renderRevStats();
        showToast('已撤销恢复操作');
      });
    });

    $('ov-sec-select').addEventListener('change', (e) => selectOvSection(e.target.value, true));
    const stepOvSection = (delta) => {
      const items = app.manuscript?.items || [];
      const idx = items.findIndex((x) => x.id === app.activeId);
      const next = items[idx + delta];
      if (next) selectOvSection(next.id, true);
    };
    $('btn-ov-prev-sec').addEventListener('click', () => stepOvSection(-1));
    $('btn-ov-next-sec').addEventListener('click', () => stepOvSection(1));
    $('btn-ov-zh-lock').addEventListener('click', () => {
      if (!app.activeId) return;
      toggleSectionZhLock(app.activeId, !getRevItemState(app.activeId).zhLocked);
    });
    $('btn-ov-approve').addEventListener('click', () => {
      const it = getRevItem(app.activeId);
      if (!it) return;
      const prev = getRevItemState(it.id).status;
      const next = prev === 'approved' ? 'pending' : 'approved';
      queueRevSave(it.id, { status: next });
      renderRevisionAll();
      showToast(next === 'approved' ? `已确认 ${it.code}，加入推送清单` : `已取消 ${it.code} 确认状态`, 3800, () => {
        queueRevSave(it.id, { status: prev });
        renderRevisionAll();
      });
    });
    $('btn-ov-font-mode').addEventListener('click', () => {
      app.ovFontMono = !app.ovFontMono;
      savePref('pw:ovFontMono', app.ovFontMono ? '1' : '0');
      renderOvEditorB();
      renderOvPaneA();
    });
    $('btn-ov-note-toggle').addEventListener('click', () => {
      app.ovNoteOpen = !app.ovNoteOpen;
      renderOvEditorB();
      if (app.ovNoteOpen) $('ov-b-note').focus();
    });
    $('btn-ov-note-close').addEventListener('click', () => {
      app.ovNoteOpen = false;
      renderOvEditorB();
    });
    $('ov-b-note').addEventListener('input', (e) => {
      if (!app.activeId) return;
      queueRevSave(app.activeId, { ownerNote: e.target.value });
      $('btn-ov-note-toggle').textContent = e.target.value.trim() ? '批注 •' : '批注';
    });
    $('ov-sync-badge').addEventListener('click', () => {
      app.fpTransFilter = 'all';
      setFullPaperMode(true, app.activeId, 'translate');
    });

    // Live Overleaf Editor B Input, Gutter Sync & 60ms Real-Time PDF Preview Refresh
    const ovEditor = $('ov-b-editor');
    let ovComposing = false;
    const commitOvEditorInput = () => {
      const it = getRevItem(app.activeId);
      if (!it) return;
      const isEn = app.ovLang === 'en';
      const st = getRevItemState(it.id);
      if (!isEn && st.zhLocked) return;
      const val = ovEditor.value;
      if (isEn) {
        const nextStatus = st.status === 'unchanged' && val.trim() !== it.orig_en.trim() ? 'pending' : st.status;
        queueRevSave(it.id, { rev_en: val, zhNeedsEnSync: false, enSyncedAt: nowIso(), status: nextStatus });
        const integ = checkLatexIntegrity(it.orig_en, val);
        const integEl = $('ov-en-integrity');
        integEl.hidden = !integ.hasAnchors && integ.ok;
        integEl.className = `integrity-pill ${integ.ok ? 'ok' : 'warn'}`;
        integEl.textContent = integ.ok ? '锚点完整' : `缺 ${integ.issueCount} 锚点`;
      } else {
        const origZh = getEffectiveOrigZh(it);
        const matchesAi = val.trim() === it.rev_zh.trim();
        const matchesOrig = val.trim() === origZh.trim();
        const needsSync = !matchesAi && !(matchesOrig && st.rev_en.trim() === it.orig_en.trim());
        const nextStatus = matchesOrig && st.rev_en.trim() === it.orig_en.trim() ? 'unchanged' : (st.status === 'unchanged' ? 'pending' : st.status);
        queueRevSave(it.id, { rev_zh: val, zhNeedsEnSync: needsSync, zhEditedAt: nowIso(), status: nextStatus });
        $('ov-sync-badge').hidden = !needsSync;
      }
      $('ov-b-count').textContent = countTextUnits(val, isEn);
      renderRevStats();
      clearTimeout(app.ovLiveTimer);
      app.ovLiveTimer = setTimeout(() => updateOvLiveSectionFast(it.id), 60);
    };
    ovEditor.addEventListener('compositionstart', () => { ovComposing = true; });
    ovEditor.addEventListener('compositionend', () => { ovComposing = false; syncOvGutter(); updateOvCursorPos(); commitOvEditorInput(); });
    ovEditor.addEventListener('input', () => { syncOvGutter(); updateOvCursorPos(); if (!ovComposing) commitOvEditorInput(); });
    ovEditor.addEventListener('scroll', () => { $('ov-b-gutter').scrollTop = ovEditor.scrollTop; }, { passive: true });
    ovEditor.addEventListener('keyup', updateOvCursorPos);
    ovEditor.addEventListener('click', updateOvCursorPos);

    // Right PDF Preview Controls (Live Typeset PDF | Compiled PDF | Scope | Zoom | SyncTeX Click)
    $('ov-pdf-mode-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pdf-mode]');
      if (!b) return;
      app.ovPdfMode = b.dataset.pdfMode === 'compiled' ? 'compiled' : 'live';
      savePref('pw:ovPdfMode', app.ovPdfMode);
      applyShellState();
      renderOvPdfPreview(false);
    });
    $('ov-pdf-scope-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pdf-scope]');
      if (!b) return;
      app.ovPdfScope = b.dataset.pdfScope === 'current' ? 'current' : 'all';
      savePref('pw:ovPdfScope', app.ovPdfScope);
      applyShellState();
      renderOvPdfPreview(false);
    });
    const setOvZoom = (next) => {
      app.ovZoom = Math.min(140, Math.max(75, next));
      savePref('pw:ovZoom', app.ovZoom);
      renderOvPdfPreview(false);
    };
    $('ov-zoom-out').addEventListener('click', () => setOvZoom(app.ovZoom - 10));
    $('ov-zoom-in').addEventListener('click', () => setOvZoom(app.ovZoom + 10));
    $('btn-ov-compile-pdf').addEventListener('click', compileAndRefreshRightPdf);
    $('btn-ov-compile-empty').addEventListener('click', compileAndRefreshRightPdf);

    // SyncTeX-like Click on Right PDF Preview -> Jumps Editor B + Workspace A, Zooms Images & Tables
    $('ov-paper-body').addEventListener('click', (e) => {
      const zoomImg = e.target.closest('img[data-zoom-src]');
      if (zoomImg) {
        const lb = document.createElement('div');
        lb.className = 'tex-lightbox';
        lb.innerHTML = `<img src="${escHtml(zoomImg.dataset.zoomSrc)}" alt="">`;
        lb.addEventListener('click', () => lb.remove());
        document.body.appendChild(lb);
        return;
      }
      const expBtn = e.target.closest('[data-expand-table]');
      if (expBtn) {
        const wrap = expBtn.closest('.tex-table-wrap');
        if (wrap) {
          const next = !wrap.classList.contains('is-expanded');
          wrap.classList.toggle('is-expanded', next);
          expBtn.textContent = next ? '收起表格' : '放大查看表格';
        }
        return;
      }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return;
      const secEl = e.target.closest('[data-ov-jump-id]');
      if (secEl && secEl.dataset.ovJumpId !== app.activeId) {
        selectOvSection(secEl.dataset.ovJumpId, false);
      }
    });

    // Live Reading Progress Hairline on Overleaf PDF Scroll
    const ovPdfScroll = $('ov-live-pdf-view');
    let ovScrollRaf = 0;
    ovPdfScroll.addEventListener('scroll', () => {
      hideSelectionPopover();
      if (ovScrollRaf) return;
      ovScrollRaf = requestAnimationFrame(() => {
        ovScrollRaf = 0;
        const bar = $('read-progress-bar');
        if (!bar) return;
        const maxS = ovPdfScroll.scrollHeight - ovPdfScroll.clientHeight;
        const ratio = maxS > 20 ? Math.min(1, Math.max(0, ovPdfScroll.scrollTop / maxS)) : 0;
        bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
        bar.classList.toggle('is-active', maxS > 20 && ovPdfScroll.scrollTop > 6);
      });
    }, { passive: true });

    // Draggable 1:1 Pointer-Capture Resizers between A | B | PDF
    const wireResizer = (resizerId, leftIdx, rightIdx) => {
      const handle = $(resizerId);
      if (!handle) return;
      handle.addEventListener('dblclick', () => {
        app.ovWidths = [24, 36, 40];
        savePref('pw:ovWidths', JSON.stringify(app.ovWidths));
        applyShellState();
      });
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('is-dragging');
        const wb = $('ov-workbench');
        wb.classList.add('is-resizing');
        const startX = e.clientX;
        const totalW = wb.clientWidth || 1200;
        const startWidths = [...app.ovWidths];
        const sumPair = startWidths[leftIdx] + startWidths[rightIdx];
        const totalFr = app.ovShowPaneA ? (startWidths[0] + startWidths[1] + startWidths[2]) : (startWidths[1] + startWidths[2]);

        const onMove = (ev) => {
          const dxFr = ((ev.clientX - startX) / totalW) * totalFr;
          const minFr = 16;
          const nextL = Math.min(sumPair - minFr, Math.max(minFr, startWidths[leftIdx] + dxFr));
          app.ovWidths[leftIdx] = Math.round(nextL * 10) / 10;
          app.ovWidths[rightIdx] = Math.round((sumPair - nextL) * 10) / 10;
          wb.style.setProperty('--ov-w-a', `${app.ovWidths[0]}fr`);
          wb.style.setProperty('--ov-w-b', `${app.ovWidths[1]}fr`);
          wb.style.setProperty('--ov-w-pdf', `${app.ovWidths[2]}fr`);
        };
        const onUp = () => {
          handle.classList.remove('is-dragging');
          wb.classList.remove('is-resizing');
          savePref('pw:ovWidths', JSON.stringify(app.ovWidths));
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      });
    };
    wireResizer('ov-resizer-ab', 0, 1);
    wireResizer('ov-resizer-bp', 1, 2);
    $('fp-view-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fp-view]');
      if (b) setFullPaperMode(b.dataset.fpView === 'full');
    });
    $('fp-col-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fp-col]');
      if (!b) return;
      app.fpColMode = b.dataset.fpCol;
      savePref('pw:fpColMode', app.fpColMode);
      applyShellState();
    });
    $('fp-lang-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fp-lang]');
      if (!b) return;
      app.fpLang = b.dataset.fpLang;
      savePref('pw:fpLang', app.fpLang);
      applyShellState();
      renderFullPaperReader();
    });
    $('fp-trans-filter-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-trans-filter]');
      if (!b) return;
      app.fpTransFilter = b.dataset.transFilter;
      applyShellState();
      renderFullPaperReader();
    });
    $('btn-batch-trans-prompt').addEventListener('click', copyBatchTranslationPrompt);
    $('btn-open-translate-from-dialog').addEventListener('click', () => {
      $('zh-sync-dialog').close();
      app.fpTransFilter = 'pending';
      setFullPaperMode(true, '', 'translate');
    });
    $('fp-tog-clean-tex').addEventListener('click', () => {
      app.cleanTex = !app.cleanTex;
      $('tog-clean-tex').setAttribute('aria-pressed', String(app.cleanTex));
      applyShellState();
      if (app.revisionView === 'translate') renderFullPaperReader();
      else renderOvPdfPreview(false);
    });

    $('hub-dir-search').addEventListener('input', (e) => {
      app.hubDirSearch = e.target.value;
      renderHubDirectoryTree();
    });
    $('hub-dir-tree').addEventListener('click', async (e) => {
      const studioJump = e.target.closest('[data-hub-studio]');
      if (studioJump) {
        e.stopPropagation();
        app.activeSection = 'all';
        setFullPaperMode(false, studioJump.dataset.hubStudio);
        return;
      }
      const openFull = e.target.closest('[data-hub-open-full]');
      if (openFull) {
        if (openFull.dataset.hubOpenFull !== app.workspaces?.activeId) await switchWorkspaceById(openFull.dataset.hubOpenFull);
        setFullPaperMode(true, '', 'editor');
        return;
      }
      const openTrans = e.target.closest('[data-hub-open-trans]');
      if (openTrans) {
        if (openTrans.dataset.hubOpenTrans !== app.workspaces?.activeId) await switchWorkspaceById(openTrans.dataset.hubOpenTrans);
        setFullPaperMode(true, '', 'translate');
        return;
      }
      const openStudio = e.target.closest('[data-hub-open-studio]');
      if (openStudio) {
        if (openStudio.dataset.hubOpenStudio !== app.workspaces?.activeId) await switchWorkspaceById(openStudio.dataset.hubOpenStudio);
        app.ovPdfMode = 'compiled';
        savePref('pw:ovPdfMode', 'compiled');
        setFullPaperMode(true, '', 'editor');
        return;
      }
      const openPdf = e.target.closest('[data-hub-open-pdf]');
      if (openPdf) {
        if (openPdf.dataset.hubOpenPdf !== app.workspaces?.activeId) await switchWorkspaceById(openPdf.dataset.hubOpenPdf);
        openPdfModal();
        return;
      }
      const chapRow = e.target.closest('[data-hub-sec]');
      if (chapRow) {
        const secId = chapRow.dataset.hubSec;
        const firstId = chapRow.dataset.hubFirst;
        if (app.revisionView === 'translate') {
          if (app.activeSection !== 'all') { app.activeSection = 'all'; renderFullPaperReader(); }
          const target = $(`fp-sec-${firstId}`) || document.querySelector(`[data-fp-section="${CSS.escape(secId)}"]`);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (firstId) app.activeId = firstId;
          renderHubDirectoryTree();
        } else {
          app.activeSection = 'all';
          if (firstId) selectOvSection(firstId, true);
        }
        return;
      }
      const wsHead = e.target.closest('[data-hub-ws]');
      if (wsHead && wsHead.dataset.hubWs !== app.workspaces?.activeId) {
        switchWorkspaceById(wsHead.dataset.hubWs);
      }
    });

    // Full-paper clicks (non-accidental edit: edit via explicit Edit button OR dblclick!)
    $('fp-sections-body').addEventListener('click', (e) => {
      const zoomImg = e.target.closest('img[data-zoom-src]');
      if (zoomImg) {
        const lb = document.createElement('div');
        lb.className = 'tex-lightbox';
        lb.innerHTML = `<img src="${escHtml(zoomImg.dataset.zoomSrc)}" alt="">`;
        lb.addEventListener('click', () => lb.remove());
        document.body.appendChild(lb);
        return;
      }
      const expBtn = e.target.closest('[data-expand-table]');
      if (expBtn) {
        const wrap = expBtn.closest('.tex-table-wrap');
        if (wrap) {
          const next = !wrap.classList.contains('is-expanded');
          wrap.classList.toggle('is-expanded', next);
          expBtn.textContent = next ? '收起表格' : '放大查看表格';
        }
        return;
      }
      const lockBtn = e.target.closest('[data-fp-lock]');
      if (lockBtn) {
        const iid = lockBtn.dataset.fpLock;
        const cur = getRevItemState(iid).zhLocked;
        toggleSectionZhLock(iid, !cur);
        return;
      }
      const goTrans = e.target.closest('[data-fp-go-trans]');
      if (goTrans) {
        app.fpTransFilter = 'all';
        setFullPaperMode(true, goTrans.dataset.fpGoTrans, 'translate');
        return;
      }
      const transDiffBtn = e.target.closest('[data-fp-trans-diff]');
      if (transDiffBtn) {
        const iid = transDiffBtn.dataset.fpTransDiff;
        app.fpTransDiffMap[iid] = !app.fpTransDiffMap[iid];
        const scroller = $('fullpaper-reader');
        const top = scroller ? scroller.scrollTop : 0;
        renderFullPaperReader();
        if (scroller) scroller.scrollTop = top;
        return;
      }
      const copyTransBtn = e.target.closest('[data-fp-copy-trans]');
      if (copyTransBtn) {
        copyComposedSkillPrompt('translation', { itemId: copyTransBtn.dataset.fpCopyTrans });
        return;
      }
      const markSyncedBtn = e.target.closest('[data-fp-mark-synced]');
      if (markSyncedBtn) {
        const iid = markSyncedBtn.dataset.fpMarkSynced;
        queueRevSave(iid, { zhNeedsEnSync: false, enSyncedAt: nowIso() });
        const scroller = $('fullpaper-reader');
        const top = scroller ? scroller.scrollTop : 0;
        renderRevisionAll();
        if (scroller) scroller.scrollTop = top;
        showToast('已标为中英翻译对齐');
        return;
      }
      const startEdit = e.target.closest('[data-fp-start-edit]');
      if (startEdit) {
        const cell = startEdit.closest('[data-fp-edit-cell]');
        if (cell) openFullPaperInlineEditor(cell);
        return;
      }
      const fillBtn = e.target.closest('[data-fp-fill]');
      if (fillBtn) {
        const iid = fillBtn.dataset.fpFill;
        const lk = fillBtn.dataset.fpFillLang;
        const it = getRevItem(iid);
        if (!it) return;
        const prevSt = getRevItemState(iid);
        if (lk === 'zh' && prevSt.zhLocked) {
          showToast(`${it.code} 中文已锁定，请先解锁后再填入`);
          return;
        }
        const prevVal = lk === 'en' ? prevSt.rev_en : prevSt.rev_zh;
        const prevSync = prevSt.zhNeedsEnSync;
        const val = lk === 'en' ? it.rev_en : it.rev_zh;
        queueRevSave(iid, lk === 'en' ? { rev_en: val, zhNeedsEnSync: false } : { rev_zh: val });
        const scroller = $('fullpaper-reader');
        const top = scroller ? scroller.scrollTop : 0;
        renderFullPaperReader();
        renderRevStats();
        if (scroller) scroller.scrollTop = top;
        const updatedCell = document.querySelector(`[data-fp-edit-cell="${CSS.escape(iid)}"][data-fp-edit-lang="${lk}"]`);
        if (updatedCell) {
          updatedCell.classList.add('just-updated');
          setTimeout(() => updatedCell.classList.remove('just-updated'), 720);
        }
        showToast(`已将 ${it.code} 拟改填入右栏定稿`, 4200, () => {
          queueRevSave(iid, lk === 'en' ? { rev_en: prevVal, zhNeedsEnSync: prevSync } : { rev_zh: prevVal, zhNeedsEnSync: prevSync });
          const stTop = scroller ? scroller.scrollTop : 0;
          renderFullPaperReader();
          renderRevStats();
          if (scroller) scroller.scrollTop = stTop;
          showToast(`已撤销 ${it.code} 填入操作`);
        });
        return;
      }
      const appBtn = e.target.closest('[data-fp-approve]');
      if (appBtn) {
        const iid = appBtn.dataset.fpApprove;
        const prevStatus = getRevItemState(iid).status;
        queueRevSave(iid, { status: 'approved' });
        const scroller = $('fullpaper-reader');
        const top = scroller ? scroller.scrollTop : 0;
        renderRevisionAll();
        if (scroller) scroller.scrollTop = top;
        showToast('已标为确认修改', 3800, () => {
          queueRevSave(iid, { status: prevStatus });
          renderRevisionAll();
          if (scroller) scroller.scrollTop = top;
          showToast('已撤销确认状态');
        });
        return;
      }
      const toStudio = e.target.closest('[data-fp-to-studio]');
      if (toStudio) {
        app.activeSection = 'all';
        setFullPaperMode(false, toStudio.dataset.fpToStudio);
        return;
      }
      const editCell = e.target.closest('[data-fp-edit-cell]');
      if (editCell && !e.target.closest('button, a, img, textarea, .fp-trans-meta-bar')) {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim()) return;
        openFullPaperInlineEditor(editCell);
      }
    });

    $('btn-studio-zh-lock').addEventListener('click', () => {
      if (!app.activeId) return;
      toggleSectionZhLock(app.activeId, !getRevItemState(app.activeId).zhLocked);
    });
    $('btn-studio-copy-trans').addEventListener('click', () => {
      if (!app.activeId) return;
      copyComposedSkillPrompt('translation', { itemId: app.activeId });
    });

    // Revision Studio Navigation & Three-Pane Controls
    $('section-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.sec-tab'); if (!btn) return;
      app.activeSection = btn.dataset.sec;
      if (app.revisionView === 'editor') {
        const items = app.manuscript?.items || [];
        const firstInSec = app.activeSection === 'all' ? items[0] : items.find((x) => x.section === app.activeSection);
        if (firstInSec) app.activeId = firstInSec.id;
        renderRevisionAll();
        if (firstInSec && app.ovPdfMode === 'live') {
          const target = $(`ov-pdf-sec-${firstInSec.id}`);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      } else {
        renderRevisionAll();
        $('fullpaper-reader').scrollTop = 0;
      }
    });
    $('outline-list').addEventListener('click', (e) => {
      const btn = e.target.closest('.outline-item'); if (!btn) return;
      app.activeId = btn.dataset.id; app.origZhOpen = false;
      renderRevOutline(); renderRevInspector(); $('inspector-scroll').scrollTop = 0;
      $('app-shell').dataset.mobile = 'detail';
    });
    $('search-input').addEventListener('input', (e) => {
      app.revSearch = e.target.value; $('search-clear').hidden = !app.revSearch; renderRevOutline(); renderRevInspector();
    });
    $('search-clear').addEventListener('click', () => {
      app.revSearch = ''; $('search-input').value = ''; $('search-clear').hidden = true; renderRevOutline(); renderRevInspector();
    });
    $('filter-segment').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-filter]'); if (!b) return;
      app.revFilter = b.dataset.filter; updateSegment($('filter-segment'), 'filter', app.revFilter);
      renderRevOutline(); renderRevInspector();
    });
    $('lang-segment').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-lang]'); if (!b) return;
      app.revLang = b.dataset.lang; savePref('pw:revLang', app.revLang);
      renderRevOutline(); renderRevInspector();
    });
    $('view-segment').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-view]'); if (!b) return;
      app.revView = b.dataset.view; savePref('pw:revView', app.revView);
      renderRevInspector();
    });
    $('tog-sync-scroll').addEventListener('click', () => {
      app.syncScroll = !app.syncScroll; savePref('pw:syncScroll', app.syncScroll ? '1' : '0'); applyShellState();
    });
    $('tog-strike').addEventListener('click', () => { app.showStrike = !app.showStrike; $('tog-strike').setAttribute('aria-pressed', String(app.showStrike)); renderRevInspector(); });
    $('tog-tint').addEventListener('click', () => { app.showTint = !app.showTint; $('tog-tint').setAttribute('aria-pressed', String(app.showTint)); renderRevInspector(); });
    $('tog-clean-tex').addEventListener('click', () => { app.cleanTex = !app.cleanTex; $('tog-clean-tex').setAttribute('aria-pressed', String(app.cleanTex)); renderRevInspector(); });

    $('btn-jump-en').addEventListener('click', () => $('en-studio').scrollIntoView({ behavior: 'smooth', block: 'start' }));
    $('btn-jump-zh').addEventListener('click', () => $('zh-studio').scrollIntoView({ behavior: 'smooth', block: 'start' }));

    // Final Pane Mode Switchers (preview / edit / vs-orig / vs-ai / vs-baseline)
    $('zh-final-mode').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-fmode]'); if (!b) return;
      if (b.dataset.fmode === 'edit' && app.activeId && getRevItemState(app.activeId).zhLocked) {
        showToast('本节中文已锁定，请先点击「解锁中文」后再修改');
        return;
      }
      app.finalMode.zh = b.dataset.fmode; const it = getRevItem(app.activeId); if (it) renderFinalPaneState(it, 'zh');
      if (b.dataset.fmode === 'edit') $('zh-inline-editor').focus();
    });
    $('en-final-mode').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-fmode]'); if (!b) return;
      app.finalMode.en = b.dataset.fmode; const it = getRevItem(app.activeId); if (it) renderFinalPaneState(it, 'en');
      if (b.dataset.fmode === 'edit') $('en-inline-editor').focus();
    });
    const openEditFromPreview = (langKey) => {
      if (app.finalMode[langKey] !== 'preview') return;
      if (langKey === 'zh' && app.activeId && getRevItemState(app.activeId).zhLocked) {
        showToast('本节中文已锁定，请先点击「解锁中文」后再修改');
        return;
      }
      app.finalMode[langKey] = 'edit';
      const it = getRevItem(app.activeId);
      if (it) renderFinalPaneState(it, langKey);
      $(`${langKey}-inline-editor`).focus();
    };
    $('zh-final-diff').addEventListener('dblclick', () => openEditFromPreview('zh'));
    $('en-final-diff').addEventListener('dblclick', () => openEditFromPreview('en'));
    $('diff-canvas').addEventListener('click', (e) => {
      const zoomImg = e.target.closest('img[data-zoom-src]');
      if (zoomImg) {
        const lb = document.createElement('div');
        lb.className = 'tex-lightbox';
        lb.innerHTML = `<img src="${escHtml(zoomImg.dataset.zoomSrc)}" alt="">`;
        const closeLb = () => lb.remove();
        lb.addEventListener('click', closeLb);
        document.body.appendChild(lb);
        return;
      }
      const expBtn = e.target.closest('[data-expand-table]');
      if (expBtn) {
        const wrap = expBtn.closest('.tex-table-wrap');
        if (wrap) {
          const next = !wrap.classList.contains('is-expanded');
          wrap.classList.toggle('is-expanded', next);
          expBtn.textContent = next ? '收起表格 ✕' : '放大查看表格';
        }
        return;
      }
      const sw = e.target.closest('[data-switch-edit]');
      if (sw) { openEditFromPreview(sw.dataset.switchEdit); return; }
      const adoptBtn = e.target.closest('[data-adopt-lang]');
      if (adoptBtn) {
        adoptParagraph(adoptBtn.dataset.adoptLang, adoptBtn.dataset.adoptSide, Number(adoptBtn.dataset.paraIdx));
      }
    });
    $('btn-zh-adopt-orig').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      if (app.finalMode.zh !== 'edit') app.finalMode.zh = 'edit';
      applyFinalDraft('zh', getEffectiveOrigZh(it), '已整节采用中文原稿至最终定稿（可点撤销）');
    });
    $('btn-zh-adopt-ai').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      if (app.finalMode.zh !== 'edit') app.finalMode.zh = 'edit';
      applyFinalDraft('zh', it.rev_zh, '已整节采用 AI 中文拟改至最终定稿（可点撤销）');
    });
    $('btn-en-adopt-orig').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      if (app.finalMode.en !== 'edit') app.finalMode.en = 'edit';
      applyFinalDraft('en', it.orig_en, '已整节采用原稿 LaTeX（可点撤销）');
    });
    $('btn-en-adopt-ai').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      if (app.finalMode.en !== 'edit') app.finalMode.en = 'edit';
      applyFinalDraft('en', it.rev_en, '已整节采用 AI 拟改 LaTeX（可点撤销）');
    });
    $('btn-zh-undo').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      const prev = popUndo('zh', it.id);
      if (prev !== null) applyFinalDraft('zh', prev, '已撤销上一次中文采用操作', false);
    });
    $('btn-en-undo').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      const prev = popUndo('en', it.id);
      if (prev !== null) applyFinalDraft('en', prev, '已撤销上一次英文采用操作', false);
    });

    // Copy buttons across 3 panes
    $('btn-zh-copy-orig').addEventListener('click', () => { const it = getRevItem(app.activeId); if (it) copyToClipboard(getEffectiveOrigZh(it), '已复制中文原稿'); });
    $('btn-zh-copy-ai').addEventListener('click', () => { const it = getRevItem(app.activeId); if (it) copyToClipboard(it.rev_zh, '已复制 AI 中文拟改'); });
    $('btn-copy-zh').addEventListener('click', () => copyToClipboard($('zh-inline-editor').value, '已复制最终中文定稿'));
    $('btn-en-copy-orig').addEventListener('click', () => { const it = getRevItem(app.activeId); if (it) copyToClipboard(it.orig_en, '已复制原稿 LaTeX'); });
    $('btn-en-copy-ai').addEventListener('click', () => { const it = getRevItem(app.activeId); if (it) copyToClipboard(it.rev_en, '已复制 AI 拟改 LaTeX'); });
    $('btn-copy-en').addEventListener('click', () => copyToClipboard($('en-inline-editor').value, '已复制最终 LaTeX'));
    $('btn-rev-skill-prompt').addEventListener('click', () => copyComposedSkillPrompt('revision'));

    // Direct Editing (ZH & EN)
    const commitZhEdit = () => {
      const it = getRevItem(app.activeId); if (!it) return;
      applyFinalDraft('zh', $('zh-inline-editor').value, '', false);
    };
    $('zh-inline-editor').addEventListener('compositionstart', () => { app.isComposingZh = true; });
    $('zh-inline-editor').addEventListener('compositionend', () => { app.isComposingZh = false; commitZhEdit(); });
    $('zh-inline-editor').addEventListener('input', () => { autoResizePaneTextarea($('zh-inline-editor')); if (!app.isComposingZh) commitZhEdit(); });

    $('en-inline-editor').addEventListener('input', (e) => {
      const it = getRevItem(app.activeId); if (!it) return;
      autoResizePaneTextarea(e.target);
      applyFinalDraft('en', e.target.value, '', false);
    });

    $('btn-toggle-orig-zh').addEventListener('click', () => { app.origZhOpen = !app.origZhOpen; renderRevInspector(); if (app.origZhOpen) $('orig-zh-editor').focus(); });
    $('orig-zh-editor').addEventListener('input', (e) => {
      const it = getRevItem(app.activeId); if (!it) return;
      queueRevSave(it.id, { orig_zh: e.target.value }); renderReferencePanes(it, 'zh'); renderFinalPaneState(it, 'zh');
    });
    $('btn-reset-orig-zh').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      $('orig-zh-editor').value = it.orig_zh; queueRevSave(it.id, { orig_zh: '' }); renderReferencePanes(it, 'zh'); renderFinalPaneState(it, 'zh');
    });
    $('btn-mark-en-synced').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      queueRevSave(it.id, { zhNeedsEnSync: false, enSyncedAt: nowIso() }); renderRevisionAll(); showToast('已清除待同步英文标记');
    });

    $('owner-note').addEventListener('input', (e) => {
      const it = getRevItem(app.activeId); if (!it) return;
      queueRevSave(it.id, { ownerNote: e.target.value });
      $('note-saved').textContent = e.target.value.trim() ? '已记录' : '';
      renderRevOutline();
    });
    const setRevStatus = (status) => {
      const it = getRevItem(app.activeId); if (!it) return;
      queueRevSave(it.id, { status }); renderRevisionAll();
      showToast(`${it.code}：${(REV_STATUS_META[status] || {}).label || status}`);
    };
    $('btn-mark-approved').addEventListener('click', () => setRevStatus('approved'));
    $('btn-mark-rework').addEventListener('click', () => { setRevStatus('needs_work'); $('owner-note').focus(); });
    $('btn-mark-keep').addEventListener('click', () => setRevStatus('unchanged'));
    $('btn-approve-section').addEventListener('click', () => {
      const targets = getVisibleRevItems().filter((it) => {
        const s = getRevItemState(it.id).status;
        return (it.hasProposal || hasEffectiveChange(it)) && s !== 'approved' && s !== 'pushed';
      });
      if (!targets.length) return showToast('当前列表没有待确认修订');
      targets.forEach((it) => queueRevSave(it.id, { status: 'approved' }));
      renderRevisionAll(); showToast(`已将 ${targets.length} 处修订标为已确认 ✓`);
    });

    const stepRev = (delta) => {
      const visible = getVisibleRevItems();
      const idx = visible.findIndex((x) => x.id === app.activeId);
      const next = visible[idx + delta];
      if (!next) return;
      app.activeId = next.id; app.origZhOpen = false;
      renderRevOutline(); renderRevInspector(); $('inspector-scroll').scrollTop = 0;
    };
    $('btn-prev').addEventListener('click', () => stepRev(-1));
    $('btn-next').addEventListener('click', () => stepRev(1));

    $('ins-linked-rebuttals').addEventListener('click', (e) => {
      const b = e.target.closest('[data-jump-rebuttal-pt]');
      if (b) jumpToRebuttalComment(b.dataset.jumpRebuttalRev, b.dataset.jumpRebuttalPt);
    });

    // Topbar Revision Actions
    $('btn-sync').addEventListener('click', syncFromLatex);
    $('btn-pdf').addEventListener('click', openPdfModal);
    $('btn-push').addEventListener('click', openPushDialog);
    $('btn-confirm-push').addEventListener('click', executePush);
    $('push-checklist').addEventListener('change', updatePushSummary);
    $('btn-pdf-recompile').addEventListener('click', () => compileOnlyAndPreview(true));
    $('btn-zh-sync-list').addEventListener('click', () => {
      const items = app.manuscript?.items || [];
      const list = items.filter((it) => getRevItemState(it.id).zhNeedsEnSync);
      const lockedCnt = items.filter((it) => getRevItemState(it.id).zhLocked).length;
      const summaryHtml = `
        <div class="zh-sync-summary">
          <span class="trans-metric-pill ${lockedCnt ? 'ok' : ''}">已锁中文：${lockedCnt} / ${items.length}</span>
          <span class="trans-metric-pill ${list.length ? 'warn' : 'ok'}">待译英文：${list.length} 段</span>
          <span class="trans-metric-pill">已对齐：${items.length - list.length} 段</span>
        </div>
      `;
      $('zh-sync-body').innerHTML = summaryHtml + (list.length ? list.map((it) => {
        const st = getRevItemState(it.id);
        const integ = checkLatexIntegrity(it.orig_en, st.rev_en);
        const d = renderDiffViews(getEffectiveOrigZh(it), st.rev_zh, false);
        return `
          <div class="zh-sync-item">
            <div class="zh-sync-item-head">
              <span>${escHtml(it.code)} · ${escHtml(it.title)}</span>
              <span class="zh-sync-item-actions">
                ${st.zhLocked ? `<span class="locked-state-pill">${ICON_LOCK_CLOSED} 已锁中文</span>` : ''}
                ${!integ.ok ? `<span class="integrity-pill warn" title="${escHtml(integ.summary)}">缺 ${integ.issueCount} 锚点</span>` : ''}
                <button type="button" class="btn btn-sm btn-subtle" data-sync-copy="${escHtml(it.id)}">复制翻译指令</button>
                <button type="button" class="btn btn-sm btn-primary" data-jump-sync="${escHtml(it.id)}">去翻译</button>
              </span>
            </div>
            <div class="zh-sync-diff-preview">${d.inlineHtml}</div>
          </div>
        `;
      }).join('') : `<div class="unchanged-banner">当前全部章节的中文修改均已对齐英文 LaTeX。</div>`);
      $('zh-sync-dialog').showModal();
    });
    $('zh-sync-body').addEventListener('click', (e) => {
      const cp = e.target.closest('[data-sync-copy]');
      if (cp) { copyComposedSkillPrompt('translation', { itemId: cp.dataset.syncCopy }); return; }
      const b = e.target.closest('[data-jump-sync]'); if (!b) return;
      $('zh-sync-dialog').close();
      app.fpTransFilter = 'all';
      setFullPaperMode(true, b.dataset.jumpSync, 'translate');
    });
    $('btn-copy-sync-prompt').addEventListener('click', copyBatchTranslationPrompt);

    $('btn-more').addEventListener('click', (e) => { e.stopPropagation(); $('project-popover').hidden = true; $('more-menu').hidden = !$('more-menu').hidden; });
    $('reb-btn-backup').addEventListener('click', (e) => { e.stopPropagation(); $('project-popover').hidden = true; $('reb-backup-menu').hidden = !$('reb-backup-menu').hidden; });
    document.addEventListener('click', () => {
      $('more-menu').hidden = true;
      $('reb-backup-menu').hidden = true;
      $('project-popover').hidden = true;
      $('btn-topbar-project').setAttribute('aria-expanded', 'false');
    });

    $('act-history').addEventListener('click', () => {
      $('history-body').innerHTML = app.pushHistory.length ? app.pushHistory.map((h) => `
        <div class="history-item"><div class="history-top"><span>${escHtml(h.localTime || h.pushedAt)} · ${escHtml(h.backend || '')}</span><span class="status-pill ${h.compileStatus === 'success' ? 'status-approved' : 'status-needs_work'}">${escHtml(h.compileStatus || '-')}</span></div><div class="history-sub">推送段落：<b>${escHtml((h.appliedCodes || []).join('、') || '无')}</b> · 快照：${escHtml(h.versionComment || '-')}</div></div>
      `).join('') : `<div class="unchanged-banner">暂无推送记录。</div>`;
      $('history-dialog').showModal();
    });
    $('act-compile-only').addEventListener('click', () => compileOnlyAndPreview(false));
    $('act-export-md').addEventListener('click', () => {
      const lines = [`# ${app.manuscript.projectTitle} — Revision Report`, ''];
      for (const it of app.manuscript.items) {
        if (!it.hasProposal && !hasEffectiveChange(it)) continue;
        const st = getRevItemState(it.id);
        lines.push(`## ${it.code} · ${it.title} [${(REV_STATUS_META[st.status] || {}).label || st.status}]`, '', '### 中文最终定稿', st.rev_zh, '', '### English LaTeX', '```latex', st.rev_en, '```', '');
        if (st.ownerNote.trim()) lines.push(`> 批注：${st.ownerNote.trim()}`, '');
      }
      downloadFile(`Revision_Report_${fileStamp()}.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
      showToast('已导出 Markdown 修订报告 ✓');
    });
    $('act-export-json').addEventListener('click', () => { window.location.href = '/api/revision/export/backup'; });
    $('act-import-json').addEventListener('click', () => $('import-file').click());
    $('import-file').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      try {
        const res = await fetch('/api/revision/import/backup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: await f.text() });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '导入失败');
        await loadBootstrap(); showToast('修订备份已恢复 ✓');
      } catch (err) { showToast(`恢复失败：${err.message}`, 3600); }
    });
    $('act-reload-ms').addEventListener('click', async () => {
      const res = await fetch('/api/revision/reload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (res.ok) { await loadBootstrap(); showToast('已重载稿件目录 ✓'); }
    });

    // Rebuttal Events
    $('reb-reviewer-nav').addEventListener('click', (e) => {
      const b = e.target.closest('[data-reb-reviewer]'); if (!b) return;
      app.rebState.activeReviewer = b.dataset.rebReviewer;
      app.rebState.summaryReviewer = b.dataset.rebReviewer;
      app.rebState.activeId = rebPoints().find((p) => p.reviewer === b.dataset.rebReviewer)?.id || '';
      renderRebuttalAll(); queueRebSave();
    });
    $('reb-search-input').addEventListener('input', (e) => { app.rebSearch = e.target.value; renderRebLeft(); });
    $('reb-search-clear').addEventListener('click', () => { app.rebSearch = ''; $('reb-search-input').value = ''; renderRebLeft(); });
    $('reb-filter-control').addEventListener('click', (e) => { const b = e.target.closest('[data-reb-filter]'); if (!b) return; app.rebState.filter = b.dataset.rebFilter; renderRebLeft(); queueRebSave(); });
    $('reb-lang-control').addEventListener('click', (e) => { const b = e.target.closest('[data-reb-lang]'); if (!b) return; app.rebState.language = b.dataset.rebLang; renderRebLeft(); queueRebSave(); });
    $('reb-review-list').addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('[data-jump-rev]'); if (jumpBtn) { jumpToRevisionItem(jumpBtn.dataset.jumpRev); return; }
      const linkBtn = e.target.closest('[data-link-point]'); if (linkBtn) { openLinkRevisionDialog(linkBtn.dataset.linkPoint); return; }
      const cpBtn = e.target.closest('[data-copy-pt]');
      if (cpBtn) {
        const p = rebPoints().find((x) => x.id === cpBtn.dataset.copyPt); if (!p) return;
        const l = cpBtn.dataset.copyLang;
        copyToClipboard(l === 'en' ? p.original_en : (l === 'zh' ? p.original_zh : [p.original_en, p.original_zh].filter(Boolean).join('\n\n')), '已复制审稿意见 ✓');
        return;
      }
      const sel = window.getSelection(); if (sel && !sel.isCollapsed && sel.toString()) return;
      const card = e.target.closest('.review-card');
      if (card) { app.rebState.activeId = card.dataset.pointId; renderRebLeft(); queueRebSave(); }
    });
    $('reb-linked-summary-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-jump-rev]'); if (b) jumpToRevisionItem(b.dataset.jumpRev); });
    $('btn-save-rev-links').addEventListener('click', async () => {
      const ids = [...$('link-rev-checklist').querySelectorAll('input[type="checkbox"]:checked')].map((x) => x.value);
      try {
        const res = await fetch('/api/rebuttal/link-revision', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pointId: app.linkingPointId, revisionIds: ids, mode: 'set' }) });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '关联失败');
        app.rebData = data.data; app.rebState = data.state; if (data.bridge) app.bridge = data.bridge;
        $('link-rev-dialog').close(); renderRebuttalAll(); showToast(`已更新 ${app.linkingPointId} 的论文段落关联（${ids.length} 处）✓`);
      } catch (err) { showToast(err.message, 3600); }
    });
    $('reb-copy-all').addEventListener('click', () => {
      const pts = rebPoints().filter((p) => p.reviewer === app.rebState.activeReviewer);
      const lang = app.rebState.language || 'both';
      copyToClipboard(pts.map((p) => `${p.id} · ${p.title}\n\n${[lang !== 'zh' ? p.original_en : '', lang !== 'en' ? p.original_zh : ''].filter(Boolean).join('\n\n')}`).join('\n\n────────────────\n\n'), '已复制此审稿人全部意见 ✓');
    });
    $('reb-jump-selected').addEventListener('click', () => $('reb-review-list').querySelector(`[data-point-id="${CSS.escape(app.rebState.activeId || '')}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    $('reb-editor-mode-control').addEventListener('click', (e) => { const b = e.target.closest('[data-reb-mode]'); if (!b) return; app.rebState.editorMode = b.dataset.rebMode; renderRebEditor(); queueRebSave(); });
    $('reb-open-translation').addEventListener('click', () => { app.rebState.editorMode = 'summary'; renderRebEditor(); queueRebSave(); });
    $('btn-reb-skill-prompt').addEventListener('click', () => copyComposedSkillPrompt('rebuttal'));

    const updateRebDraftField = (field, val) => {
      const who = app.rebState.activeReviewer; if (!who) return;
      const d = { ...rebDraftFor(who), [field]: val, updatedAt: nowIso() };
      if (field !== 'status' && d.status === 'todo' && val.trim()) d.status = 'writing';
      app.rebState.reviewerDrafts[who] = d;
      $('reb-status-select').value = d.status;
      $('reb-zh-count').textContent = `${charCount(d.zh)} 字符`;
      $('reb-ws-count').textContent = `${charCount(d.workspace)} 字符`;
      renderRebNav(); queueRebSave();
    };
    $('reb-reply-zh').addEventListener('input', (e) => updateRebDraftField('zh', e.target.value));
    $('reb-reply-ws').addEventListener('input', (e) => updateRebDraftField('workspace', e.target.value));
    $('reb-status-select').addEventListener('change', (e) => updateRebDraftField('status', e.target.value));
    $('reb-copy-zh').addEventListener('click', () => copyToClipboard($('reb-reply-zh').value, '已复制最终版'));
    $('reb-copy-ws').addEventListener('click', () => copyToClipboard($('reb-reply-ws').value, '已复制工作区'));

    $('reb-summary-reviewer-nav').addEventListener('click', (e) => {
      const b = e.target.closest('[data-reb-sum-rev]'); if (!b) return;
      app.rebState.activeReviewer = b.dataset.rebSumRev; app.rebState.summaryReviewer = b.dataset.rebSumRev;
      renderRebuttalAll(); queueRebSave();
    });
    const updateRebSummaryField = (field, val) => {
      const who = app.rebState.summaryReviewer || app.rebState.activeReviewer;
      app.rebState.summaries[who] = { ...rebSummaryFor(who), [field]: val, updatedAt: nowIso() };
      renderRebSummaryCounts(); queueRebSave();
    };
    $('reb-summary-en').addEventListener('input', (e) => updateRebSummaryField('en', e.target.value));
    $('reb-summary-zh').addEventListener('input', (e) => updateRebSummaryField('zh', e.target.value));
    $('reb-copy-summary-en').addEventListener('click', () => { if (charCount($('reb-summary-en').value) <= rebLimit()) copyToClipboard($('reb-summary-en').value, '已复制英文提交稿 ✓'); });
    $('reb-copy-summary-zh').addEventListener('click', () => copyToClipboard($('reb-summary-zh').value, '已复制中文对照 ✓'));
    $('reb-generate-summary').addEventListener('click', startCodexConsolidation);
    $('reb-export-summary').addEventListener('click', () => {
      const who = app.rebState.summaryReviewer || app.rebState.activeReviewer;
      const s = rebSummaryFor(who);
      if (charCount(s.en) > rebLimit()) return showToast('英文超出字符上限，无法导出');
      downloadFile(`Rebuttal_${who}_${fileStamp()}.md`, `# Response to ${who}\n\n${charCount(s.en)} / ${rebLimit()} chars\n\n## English\n\n${s.en}\n\n## 中文对照\n\n${s.zh}\n`, 'text/markdown;charset=utf-8');
      showToast(`已导出 ${who} 的整合回复 ✓`);
    });
    $('reb-summary-history-list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-restore-sum]'); if (!b) return;
      const who = app.rebState.summaryReviewer || app.rebState.activeReviewer;
      const old = rebSummaryFor(who);
      const cand = old.history?.[Number(b.dataset.restoreSum)]; if (!cand) return;
      const nextHist = [{ en: old.en, zh: old.zh, updatedAt: old.updatedAt, sourceSignature: old.sourceSignature, label: '恢复历史版前的稿件' }, ...old.history].slice(0, 20);
      app.rebState.summaries[who] = { ...old, en: cand.en, zh: cand.zh, sourceSignature: cand.sourceSignature, updatedAt: nowIso(), history: nextHist };
      renderRebSummary(); queueRebSave(); showToast('已恢复该历史版本 ✓');
    });

    $('reb-btn-materials').addEventListener('click', openRebMaterialsDialog);
    $('reb-empty-add').addEventListener('click', openRebMaterialsDialog);
    $('reb-mat-reviewer').addEventListener('change', fillRebMaterialOptions);
    $('reb-mat-point').addEventListener('change', fillRebMaterialPoint);
    $('reb-save-settings').addEventListener('click', async () => {
      try {
        const proj = structuredClone(app.rebData.project);
        proj.title = $('reb-project-title').value.trim() || 'Paper Workbench · Rebuttal';
        proj.characterLimit = Number($('reb-project-limit').value) || 1500;
        await saveRebProjectToServer(proj); showToast('项目设置已保存 ✓');
      } catch (err) { $('reb-project-message').textContent = err.message; }
    });
    $('reb-save-material').addEventListener('click', async () => {
      try {
        const proj = structuredClone(app.rebData.project);
        proj.title = $('reb-project-title').value.trim() || proj.title;
        proj.characterLimit = Number($('reb-project-limit').value) || 1500;
        let who = $('reb-mat-reviewer').value;
        if (who === '__new__') {
          who = $('reb-new-rev-id').value.trim();
          if (!who || proj.reviewers.some((r) => r.id === who)) throw new Error('审稿人编号无效或已存在。');
          proj.reviewers.push({ id: who, label: $('reb-new-rev-label').value.trim() || who, score: null, confidence: null });
        }
        const sec = $('reb-mat-section').value;
        const old = proj.points.find((p) => p.id === $('reb-mat-point').value);
        let n = 1;
        while (proj.points.some((p) => p.id === `${who}-${sec}${String(n).padStart(2, '0')}`)) n++;
        const item = {
          ...(old || {}),
          id: old?.id || `${who}-${sec}${String(n).padStart(2, '0')}`,
          reviewer: who, section: sec, title: $('reb-mat-title').value.trim() || `意见 ${n}`,
          original_en: $('reb-mat-en').value, original_zh: $('reb-mat-zh').value,
          linkedRevisions: old?.linkedRevisions || [],
        };
        if (!item.original_en.trim() && !item.original_zh.trim()) throw new Error('请至少填写英文或中文审稿意见。');
        if (old) proj.points[proj.points.indexOf(old)] = item; else proj.points.push(item);
        const nextSt = { ...app.rebState, activeReviewer: who, activeId: item.id, summaryReviewer: who };
        await saveRebProjectToServer(proj, nextSt);
        $('reb-project-dialog').close(); showToast(`已保存意见 ${item.id} ✓`);
      } catch (err) { $('reb-project-message').textContent = err.message; }
    });
    $('reb-export-materials').addEventListener('click', () => { downloadFile(`rebuttal_materials_${fileStamp()}.json`, JSON.stringify(app.rebData.project, null, 2), 'application/json;charset=utf-8'); showToast('已导出审稿材料 JSON ✓'); });
    $('reb-import-materials-trigger').addEventListener('click', () => $('reb-import-materials').click());
    $('reb-import-materials').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      try { await saveRebProjectToServer(JSON.parse(await f.text())); $('reb-project-dialog').close(); showToast('审稿材料导入成功 ✓'); }
      catch (err) { $('reb-project-message').textContent = err.message; }
    });
    $('reb-export-backup').addEventListener('click', () => { downloadFile(`rebuttal_backup_${fileStamp()}.json`, JSON.stringify({ ...app.rebState, project: app.rebData.project, exportedAt: nowIso() }, null, 2), 'application/json;charset=utf-8'); showToast('已下载 Rebuttal 写作备份 ✓'); });
    $('reb-import-trigger').addEventListener('click', () => $('reb-import-backup').click());
    $('reb-import-backup').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      try {
        const raw = JSON.parse(await f.text());
        if (raw.project) await saveRebProjectToServer(raw.project, raw);
        else { app.rebState = raw; await flushRebSave(); renderRebuttalAll(); }
        showToast('Rebuttal 备份已恢复 ✓');
      } catch (err) { showToast(`恢复失败：${err.message}`, 3600); }
    });
    $('reb-download-html').addEventListener('click', () => { window.location.href = '/api/rebuttal/export/html'; showToast('正在下载离线单文件 HTML 网页 ✓'); });
    $('reb-btn-export').addEventListener('click', () => { $('reb-export-reviewer-name').textContent = app.rebState.activeReviewer || ''; $('reb-export-dialog').showModal(); });
    $('reb-confirm-export').addEventListener('click', () => {
      const scope = document.querySelector('[name="reb-export-scope"]:checked').value;
      const targets = rebReviewers().filter((r) => scope === 'all' || r.id === app.rebState.activeReviewer);
      const over = targets.find((r) => charCount(rebSummaryFor(r.id).en) > rebLimit());
      if (over) return showToast(`${over.id} 英文超过 ${rebLimit()} 字符，请精简后再导出`, 3600);
      const incZh = $('reb-export-include-zh').checked;
      const incComments = $('reb-export-include-comments').checked;
      const out = ['# Rebuttal Responses', ''];
      for (const r of targets) {
        const d = rebDraftFor(r.id); const s = rebSummaryFor(r.id);
        out.push(`## ${r.label} (${r.id}) [${REB_STATUS_LABEL[d.status] || d.status}]`, '');
        if (incComments) {
          for (const p of rebPoints().filter((x) => x.reviewer === r.id)) {
            const lk = (p.linkedRevisions || []).length ? ` _(Linked: ${p.linkedRevisions.join(', ')})_` : '';
            out.push(`### ${p.id} · ${p.title}${lk}`, '', p.original_en, '');
            if (incZh && p.original_zh) out.push(p.original_zh, '');
          }
        }
        out.push('### English Submission', '', s.en || '(empty)', '');
        if (incZh) out.push('### 中文最终版', '', d.zh || '(empty)', '', '### 工作区', '', d.workspace || '', '', '### 英文回复中文对照', '', s.zh || '', '');
      }
      downloadFile(`Rebuttal_${scope === 'current' ? app.rebState.activeReviewer : 'All'}_${fileStamp()}.md`, out.join('\n'), 'text/markdown;charset=utf-8');
      $('reb-export-dialog').close(); showToast('已导出 Rebuttal Markdown ✓');
    });

    // Dialog close buttons, Mobile toggles, Sync Scroll, Peer Hover, Keyboard shortcuts
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-close]'); if (b) $(b.dataset.close)?.close(); });
    $('mob-list').addEventListener('click', () => { $('app-shell').dataset.mobile = 'list'; });
    $('mob-detail').addEventListener('click', () => { $('app-shell').dataset.mobile = 'detail'; });
    $('reb-mob-reviews').addEventListener('click', () => { $('app-shell').dataset.mobile = 'list'; });
    $('reb-mob-editor').addEventListener('click', () => { $('app-shell').dataset.mobile = 'detail'; });

    wireSyncScroll('zh');
    wireSyncScroll('en');
    wirePeerHover('zh-tri-stage');
    wirePeerHover('en-tri-stage');

    // =========================================================================
    // V4.0 FLUID INTERACTIONS: THEME, SCROLL PROGRESS, SPOTLIGHT, SELECTION PILL
    // =========================================================================
    $('toast-undo-btn').addEventListener('click', () => {
      const fn = toastUndoHandler;
      toastUndoHandler = null;
      $('toast').hidden = true;
      clearTimeout(toastTimer);
      if (fn) fn();
    });

    $('theme-switcher-seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-theme-choice]');
      if (!b) return;
      applyTheme(b.dataset.themeChoice, true);
    });

    // Live Reading Progress Hairline + Scroll-Edge Shadow
    const fpReaderEl = $('fullpaper-reader');
    const progBarEl = $('read-progress-bar');
    let scrollRaf = 0;
    const syncScrollMetrics = () => {
      scrollRaf = 0;
      if (!fpReaderEl) return;
      const top = fpReaderEl.scrollTop;
      const maxScroll = fpReaderEl.scrollHeight - fpReaderEl.clientHeight;
      fpReaderEl.classList.toggle('is-scrolled', top > 12);
      if (progBarEl) {
        const ratio = maxScroll > 20 ? Math.min(1, Math.max(0, top / maxScroll)) : 0;
        progBarEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
        progBarEl.classList.toggle('is-active', maxScroll > 20 && top > 6);
      }
    };
    fpReaderEl.addEventListener('scroll', () => {
      hideSelectionPopover();
      if (!scrollRaf) scrollRaf = requestAnimationFrame(syncScrollMetrics);
    }, { passive: true });
    window.addEventListener('resize', () => {
      syncAllSlidingThumbs(true);
      syncScrollMetrics();
    }, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      const segRo = new ResizeObserver(() => {
        syncAllSlidingThumbs(true);
        syncOvGutter();
      });
      for (const id of ['topbar-paper-tabs', 'top-read-seg', 'ov-lang-seg', 'ov-pdf-mode-seg', 'ov-pdf-scope-seg', 'fp-col-seg', 'fp-lang-seg', 'theme-switcher-seg', 'ov-b-editor']) {
        const el = $(id);
        if (el) segRo.observe(el);
      }
    }

    // ---- Floating Direct-Manipulation Selection Action Pill ----
    const selPop = $('selection-popover');
    const selActionsRow = $('sel-popover-actions');
    const selComposeRow = $('sel-popover-compose');
    const selComposeInput = $('sel-compose-input');

    function hideSelectionPopover() {
      if (!selPop || selPop.hidden) return;
      selPop.hidden = true;
      selActionsRow.hidden = false;
      selComposeRow.hidden = true;
      selComposeInput.value = '';
      app.selCtx = null;
    }

    function maybeShowSelectionPopover() {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        if (selComposeRow.hidden) hideSelectionPopover();
        return;
      }
      const text = sel.toString().replace(/\s+/g, ' ').trim();
      if (text.length < 2) { hideSelectionPopover(); return; }
      const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      if (!anchorEl || anchorEl.closest('input, textarea, .sel-popover, .cmd-dialog, dialog')) return;
      const inFp = anchorEl.closest('.fp-sec-block');
      const inOv = anchorEl.closest('.ov-paper-sec, #ov-a-body');
      const inStudio = anchorEl.closest('#diff-canvas');
      if (!inFp && !inOv && !inStudio) { hideSelectionPopover(); return; }

      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;
      const editCell = anchorEl.closest('[data-fp-edit-cell]');
      const secBlock = anchorEl.closest('.fp-sec-block');
      const ovSec = anchorEl.closest('[data-ov-jump-id]');
      const itemId = editCell?.dataset.fpEditCell || ovSec?.dataset.ovJumpId || (secBlock ? secBlock.id.replace(/^fp-sec-/, '') : app.activeId);
      const lang = editCell?.dataset.fpEditLang || (inOv ? app.ovLang : (anchorEl.closest('.is-en, .en-prose, #en-studio') ? 'en' : (app.fpLang || 'zh')));
      app.selCtx = { text: text.slice(0, 600), itemId: itemId || app.activeId, lang };

      const cx = Math.min(Math.max(rect.left + rect.width / 2, 150), window.innerWidth - 150);
      const topY = rect.top > 110 ? rect.top - 10 : rect.bottom + 48;
      selPop.style.left = `${Math.round(cx)}px`;
      selPop.style.top = `${Math.round(topY)}px`;
      selActionsRow.hidden = false;
      selComposeRow.hidden = true;
      selPop.hidden = false;
    }

    document.addEventListener('mouseup', (e) => {
      if (e.target.closest('.sel-popover')) return;
      setTimeout(maybeShowSelectionPopover, 16);
    });
    document.addEventListener('mousedown', (e) => {
      if (!e.target.closest('.sel-popover')) hideSelectionPopover();
    });
    $('sel-act-copy').addEventListener('click', async () => {
      if (!app.selCtx?.text) return;
      await copyToClipboard(app.selCtx.text, '已复制选中片段');
      hideSelectionPopover();
    });
    $('sel-act-note').addEventListener('click', () => {
      if (!app.selCtx?.itemId || !app.selCtx?.text) return;
      const iid = app.selCtx.itemId;
      const it = getRevItem(iid);
      const curNote = getRevItemState(iid).ownerNote || '';
      const snippet = app.selCtx.text.slice(0, 120);
      const nextNote = curNote.trim() ? `${curNote.trim()}\n- 「${snippet}」` : `- 「${snippet}」`;
      queueRevSave(iid, { ownerNote: nextNote });
      if (app.activeId === iid && $('owner-note')) $('owner-note').value = nextNote;
      hideSelectionPopover();
      showToast(`已将摘录记入 ${it?.code || iid} 审阅批注`);
    });
    $('sel-act-finetune').addEventListener('click', () => {
      if (!app.selCtx) return;
      selActionsRow.hidden = true;
      selComposeRow.hidden = false;
      selComposeInput.focus();
    });
    $('sel-compose-cancel').addEventListener('click', hideSelectionPopover);

    async function submitSelectionFineTune() {
      const ctx = app.selCtx;
      const inst = selComposeInput.value.trim();
      if (!ctx || !inst) { selComposeInput.focus(); return; }
      try {
        const res = await fetch('/api/revision/local-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            itemId: ctx.itemId,
            lang: ctx.lang === 'en' ? 'en' : 'zh',
            selectedText: ctx.text,
            instruction: inst,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '创建失败');
        app.revState.localRequests = data.localRequests;
        renderWorkflowStage();
        hideSelectionPopover();
        await copyComposedSkillPrompt('local_finetune', { itemId: ctx.itemId, requestId: data.request.id });
        showToast(`已创建局部微调 ${data.request.id} 并复制 AI 指令 ✓`, 3400);
      } catch (err) {
        showToast(`微调指令创建失败：${err.message}`, 3600);
      }
    }
    $('sel-compose-submit').addEventListener('click', submitSelectionFineTune);
    selComposeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submitSelectionFineTune(); }
      else if (e.key === 'Escape') { e.preventDefault(); hideSelectionPopover(); }
    });

    // ---- Instant Spotlight Command Palette (Ctrl+K / Cmd+K) ----
    const cmdBackdrop = $('cmd-palette-backdrop');
    const cmdInput = $('cmd-palette-input');
    const cmdList = $('cmd-palette-list');

    function buildCommandItems(query) {
      const q = (query || '').trim().toLowerCase();
      const out = [];
      const add = (group, code, title, meta, keywords, run) => {
        const hay = `${group} ${code} ${title} ${meta} ${keywords}`.toLowerCase();
        if (q && !hay.includes(q)) return;
        out.push({ group, code, title, meta, run });
      };

      // 1. Papers
      const wsItems = (app.workspaces?.items || []).filter((w) => w.id !== 'demo-workspace' || (app.workspaces?.items || []).length === 1);
      for (const w of wsItems) {
        const shortName = (w.name || w.id).split('·')[0].trim();
        add('论文工作区', w.active ? '当前' : '切换', shortName, w.venue || 'LaTeX', `${w.name} ${w.venue} paper 论文`, () => {
          if (!w.active) switchWorkspaceById(w.id);
        });
      }

      // 2. Quick Actions & Views
      add('视图与外观', '编辑', 'Overleaf 双版编辑器（工作区 A/B + PDF）', '默认工作视图', 'editor overleaf a b pdf 编辑', () => setFullPaperMode(true, '', 'editor'));
      add('视图与外观', '视图', '中英翻译与锚点校验', '左中文锁稿 · 右英文译稿', 'translate translation 翻译 中英', () => setFullPaperMode(true, '', 'translate'));
      add('视图与外观', '视图', '仅查看待译英文段落', '筛选待译队列', 'pending sync 待译 英文', () => { app.fpTransFilter = 'pending'; setFullPaperMode(true, '', 'translate'); });
      add('视图与外观', '视图', '审稿意见与回复工作台', 'Rebuttal Studio', 'rebuttal 审稿 回复', () => setAppMode('rebuttal'));
      add('视图与外观', '外观', '切换外观：精瓷白（Apple Porcelain）', app.theme === 'light' ? '当前' : '', 'theme light white 浅色 精瓷白', () => applyTheme('light', true));
      add('视图与外观', '外观', '切换外观：暖宣纸（护眼长文阅读）', app.theme === 'warm' ? '当前' : '', 'theme warm paper 护眼 暖宣纸', () => applyTheme('warm', true));
      add('视图与外观', '外观', '切换外观：深空暗（夜间专注）', app.theme === 'dark' ? '当前' : '', 'theme dark night 深色 暗色', () => applyTheme('dark', true));

      add('快捷操作', '基准A', '将当前工作区 B 定格存为基准版本 A', 'Snapshot B → A', 'snapshot save version a 存为 基准', () => saveCurrentBAsVersionA(''));
      add('快捷操作', '分栏', app.ovShowPaneA ? '收起工作区 A（专注 B + PDF）' : '展开工作区 A（显示 A + B + PDF）', 'A/B 分栏开关', 'pane a 分栏 隐藏 显示', () => $('ov-tog-pane-a').click());
      add('快捷操作', 'PDF', app.ovPdfMode === 'live' ? '右侧切换为：编译原版 PDF' : '右侧切换为：实时排版 PDF', 'PDF 预览切换', 'pdf live compiled 实时 编译', () => {
        app.ovPdfMode = app.ovPdfMode === 'live' ? 'compiled' : 'live';
        savePref('pw:ovPdfMode', app.ovPdfMode);
        applyShellState();
        renderOvPdfPreview(false);
      });
      add('快捷操作', '编译', '重新编译 LaTeX 并刷新右侧 PDF', 'Recompile PDF', 'compile recompile 编译 刷新', () => compileAndRefreshRightPdf());
      add('快捷操作', '目录', app.railCollapsed ? '展开左侧论文目录树' : '收起左侧论文目录树', '快捷键 \\', 'sidebar rail 目录', () => $('btn-topbar-rail').click());
      add('快捷操作', '阶段', app.stageBarOpen ? '收起三阶段工作流栏' : '展开三阶段工作流栏', '大调整 / 微调 / 翻译', 'stage 阶段', () => $('btn-toggle-stage-bar').click());
      add('快捷操作', '同步', '从 LaTeX 后端拉取同步与校验锚点', 'Sync', 'sync texlite overleaf 同步', () => syncFromLatex());
      if (app.activeId) {
        const curIt = getRevItem(app.activeId);
        const curLocked = getRevItemState(app.activeId).zhLocked;
        add('快捷操作', curLocked ? '解锁' : '加锁', `${curLocked ? '解锁' : '锁定'}当前章节中文定稿 (${curIt?.code || ''})`, curLocked ? '当前已锁' : '加锁防误改', 'lock unlock 锁定 解锁 中文', () => toggleSectionZhLock(app.activeId, !curLocked));
      }

      // 3. Manuscript Sections
      for (const it of (app.manuscript?.items || [])) {
        const st = getRevItemState(it.id);
        const shortTitle = (it.title || '').includes(' · ') ? it.title.split(' · ')[0] : (it.title || '');
        const tags = [];
        if (st.zhLocked) tags.push('已锁中文');
        if (st.zhNeedsEnSync) tags.push('待译');
        add('章节跳转', it.code, shortTitle, tags.join(' · ') || it.section, `${it.code} ${it.title} ${it.section}`, () => {
          app.activeId = it.id;
          if (app.mode !== 'revision') setAppMode('revision');
          if (app.revisionView === 'translate') {
            if (app.activeSection !== 'all') { app.activeSection = 'all'; renderRevisionAll(); }
            setTimeout(() => $(`fp-sec-${it.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 25);
          } else {
            if (app.activeSection !== 'all') { app.activeSection = 'all'; renderRevisionAll(); }
            selectOvSection(it.id, true);
            $('ov-b-editor')?.focus();
          }
        });
      }
      return out.slice(0, 60);
    }

    function renderCommandPalette() {
      app.cmdItems = buildCommandItems(cmdInput.value);
      if (app.cmdIndex >= app.cmdItems.length) app.cmdIndex = 0;
      if (!app.cmdItems.length) {
        cmdList.innerHTML = `<div class="cmd-empty">未找到匹配的论文、章节或命令</div>`;
        return;
      }
      let lastGroup = '';
      cmdList.innerHTML = app.cmdItems.map((item, idx) => {
        const grp = item.group !== lastGroup ? `<div class="cmd-group-label">${escHtml(item.group)}</div>` : '';
        lastGroup = item.group;
        return `${grp}<button type="button" class="cmd-item ${idx === app.cmdIndex ? 'is-active' : ''}" role="option" aria-selected="${String(idx === app.cmdIndex)}" data-cmd-idx="${idx}"><span class="cmd-item-main"><span class="cmd-item-code">${escHtml(item.code)}</span><span class="cmd-item-title">${escHtml(item.title)}</span></span>${item.meta ? `<span class="cmd-item-meta">${escHtml(item.meta)}</span>` : ''}</button>`;
      }).join('');
      const actEl = cmdList.querySelector('.cmd-item.is-active');
      if (actEl) actEl.scrollIntoView({ block: 'nearest' });
    }

    function openCommandPalette() {
      hideSelectionPopover();
      app.cmdOpen = true;
      app.cmdIndex = 0;
      cmdInput.value = '';
      cmdBackdrop.hidden = false;
      renderCommandPalette();
      cmdInput.focus();
    }

    function closeCommandPalette() {
      if (!app.cmdOpen) return;
      app.cmdOpen = false;
      cmdBackdrop.hidden = true;
    }

    function executeCommandItem(idx) {
      const item = app.cmdItems[idx];
      closeCommandPalette();
      if (item && typeof item.run === 'function') item.run();
    }

    $('btn-cmd-palette').addEventListener('click', openCommandPalette);
    cmdBackdrop.addEventListener('click', (e) => {
      if (e.target === cmdBackdrop) closeCommandPalette();
    });
    cmdInput.addEventListener('input', () => {
      app.cmdIndex = 0;
      renderCommandPalette();
    });
    cmdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeCommandPalette(); return; }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (app.cmdItems.length) { app.cmdIndex = (app.cmdIndex + 1) % app.cmdItems.length; renderCommandPalette(); }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (app.cmdItems.length) { app.cmdIndex = (app.cmdIndex - 1 + app.cmdItems.length) % app.cmdItems.length; renderCommandPalette(); }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (app.cmdItems.length) executeCommandItem(app.cmdIndex);
      }
    });
    cmdList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmd-idx]');
      if (btn) executeCommandItem(Number(btn.dataset.cmdIdx));
    });
    cmdList.addEventListener('mousemove', (e) => {
      const btn = e.target.closest('[data-cmd-idx]');
      if (!btn) return;
      const idx = Number(btn.dataset.cmdIdx);
      if (idx !== app.cmdIndex) {
        app.cmdIndex = idx;
        cmdList.querySelectorAll('.cmd-item').forEach((el, i) => {
          el.classList.toggle('is-active', i === idx);
          el.setAttribute('aria-selected', String(i === idx));
        });
      }
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (app.cmdOpen) closeCommandPalette();
        else openCommandPalette();
        return;
      }
      if (e.key === 'Escape') {
        if (app.cmdOpen) { closeCommandPalette(); return; }
        hideSelectionPopover();
        document.querySelectorAll('.tex-lightbox').forEach((el) => el.remove());
        document.querySelectorAll('.tex-table-wrap.is-expanded').forEach((el) => {
          el.classList.remove('is-expanded');
          const b = el.querySelector('[data-expand-table]');
          if (b) b.textContent = '放大查看表格';
        });
      }
      if (e.altKey && e.key === '1') { e.preventDefault(); setAppMode('revision'); return; }
      if (e.altKey && e.key === '2') { e.preventDefault(); setAppMode('rebuttal'); return; }
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (app.mode === 'revision') {
        if (e.key === '1' || e.key === '2' || e.key === '3') {
          const list = (app.workspaces?.items || []).filter((w) => w.id !== 'demo-workspace');
          const target = list[Number(e.key) - 1];
          if (target && target.id !== app.workspaces?.activeId) { e.preventDefault(); switchWorkspaceById(target.id); }
        }
        else if (e.key === '\\') { e.preventDefault(); $('btn-topbar-rail').click(); }
        else if (e.key === '[') { e.preventDefault(); $('btn-toggle-sidebar').click(); }
        else if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); stepRev(1); }
        else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); stepRev(-1); }
        else if (e.key === 'a' || e.key === 'A') { e.preventDefault(); setRevStatus('approved'); }
        else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); setRevStatus('needs_work'); $('owner-note').focus(); }
      }
    });
  }

  async function loadBootstrap() {
    setSaveStatus('busy', '正在加载工作台…');
    try {
      const res = await fetch('/api/bootstrap', { cache: 'no-store' });
      const data = await res.json();
      applyBootstrapPayload(data);
      const savedMode = readPref('pw:lastMode', 'revision');
      setAppMode(savedMode === 'rebuttal' ? 'rebuttal' : 'revision');
      setSaveStatus('ok', '已自动保存');
      for (const [who, job] of Object.entries(app.rebState?.generationJobs || {})) {
        if (job?.id) pollCodexJob(who, job.id);
      }
      refreshTexLiteCatalog(true);
    } catch (err) {
      setSaveStatus('error', '连接失败');
      showToast(`加载失败：${err.message}`, 4500);
    }
  }

  applyTheme(app.theme, true);
  wireEvents();
  loadBootstrap();
})();
