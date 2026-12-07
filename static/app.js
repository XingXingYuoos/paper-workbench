/* Paper Workbench · 学术论文精修与审稿回复工作台 — Unified Dual-Mode Controller */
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

  const app = {
    mode: 'revision', // revision | rebuttal
    // Revision Studio state
    manuscript: null,
    revState: null,
    pushHistory: [],
    latex: { activeBackend: 'local', configured: true, current: {}, backends: {}, hasCachedPdf: false },
    activeSection: 'all',
    activeId: '',
    revFilter: 'all',
    revLang: 'both',
    revView: 'stacked',
    showStrike: false,
    showTint: true,
    cleanTex: true,
    origZhOpen: false,
    enEditOpen: false,
    isComposingZh: false,
    editorFirstForId: null,
    editorFirstFlag: false,
    revSearch: '',
    revSaveTimer: null,
    revPendingPatch: {},

    // Rebuttal Studio state
    rebData: null,
    rebState: null,
    rebCaps: { codex: false, limit: 1500, message: '' },
    rebSearch: '',
    rebSaveTimer: null,
    rebPollingJobs: new Set(),

    // Bridge, Skills, Issues, Backend picker temp state
    bridge: { revisionStatus: {}, byRevision: {} },
    skills: [],
    activeSkills: [],
    issues: [],
    pickerBackend: 'local',
    linkingPointId: '',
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
  function showToast(msg, ms = 2700) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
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

  function autoResize(ta, minH = 108, maxH = 680) {
    if (!ta || ta.offsetParent === null) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(maxH, Math.max(minH, ta.scrollHeight + 4))}px`;
  }

  function updateSegment(container, attr, value) {
    if (!container) return;
    for (const btn of container.querySelectorAll('button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset[attr] === value));
    }
  }

  // =========================================================================
  // DUAL-MODE SWITCHER & GLOBAL TOPBAR
  // =========================================================================
  function setAppMode(mode) {
    if (mode !== 'revision' && mode !== 'rebuttal') return;
    app.mode = mode;
    $('app-shell').dataset.mode = mode;
    $('view-revision').hidden = mode !== 'revision';
    $('view-rebuttal').hidden = mode !== 'rebuttal';
    $('rev-top-actions').hidden = mode !== 'revision';
    $('reb-top-actions').hidden = mode !== 'rebuttal';
    for (const btn of $('mode-switcher').querySelectorAll('.mode-tab')) {
      btn.setAttribute('aria-selected', String(btn.dataset.appMode === mode));
    }
    if (mode === 'revision') {
      renderRevisionAll();
    } else {
      renderRebuttalAll();
    }
    try { localStorage.setItem('pw:lastMode', mode); } catch (_) {}
  }

  function renderTopbarMeta() {
    const ms = app.manuscript || {};
    const brand = ms.brandName || 'Paper Workbench';
    const venue = ms.targetVenue || 'LaTeX Manuscript';
    const mark = ms.brandMark || brand.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'PW';
    document.title = `${brand} · Paper Workbench`;
    $('brand-mark').textContent = mark;
    $('brand-name').textContent = brand;
    $('brand-venue').textContent = venue;

    const cur = app.latex?.current || {};
    const bName = cur.name || app.latex?.activeBackend || 'Local TeX';
    const projName = cur.activeProjectName || cur.mainFile || '';
    $('backend-label').textContent = projName ? `${bName} · ${projName}` : bName;
    $('backend-dot').classList.toggle('warn', !app.latex?.configured);

    const extLink = $('backend-open-link');
    if (cur.projectUrl) {
      extLink.href = cur.projectUrl;
      extLink.hidden = false;
    } else {
      extLink.hidden = true;
    }

    $('skills-count-badge').textContent = String(app.activeSkills.length);
    const openIssues = app.issues.filter((i) => i.status !== 'resolved').length;
    const issBadge = $('issues-count-badge');
    issBadge.hidden = openIssues === 0;
    issBadge.textContent = String(openIssues);
  }

  // =========================================================================
  // TOKEN DIFF ENGINE (REVISION STUDIO)
  // =========================================================================
  function tokenize(text, isEn) {
    if (!text) return [];
    if (isEn) {
      const re = /\\(?:citep|cite|ref|emph|textbf|texttt)\{[^}]*\}|\\item\b|\\[A-Za-z]+|---|--|\s+|[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]/g;
      return text.match(re) || [];
    }
    const re = /[A-Za-z0-9]+(?:[.,\-–—/][A-Za-z0-9]+)*|\s+|[\u4e00-\u9fff]|[^\s\u4e00-\u9fffA-Za-z0-9]/g;
    return text.match(re) || [];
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
        k > 0 && k < ops.length - 1 && ops[k - 1].type !== 'eq' && ops[k + 1].type !== 'eq' &&
        ops[k - 1].type === 'del'
      ) {
        polished[polished.length - 1].text += cur.text;
        continue;
      }
      const prev = polished[polished.length - 1];
      if (prev && prev.type === cur.type) prev.text += cur.text;
      else polished.push({ type: cur.type, text: cur.text });
    }
    return polished;
  }

  function formatFragment(text, isEn) {
    if (!isEn || !app.cleanTex) return escHtml(text);
    const parts = [];
    const re = /\\(?:citep|cite)\{([^}]*)\}|\\ref\{([^}]*)\}|\\item\b|---|--|~/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) parts.push(escHtml(text.slice(last, m.index)));
      if (m[1] !== undefined) {
        const keys = m[1].split(',').map((s) => s.trim()).filter(Boolean);
        const label = keys.length === 1 ? keys[0].replace(/\d{4}.*$/, '') : `${keys.length} refs`;
        parts.push(`<span class="cite-pill" title="${escHtml('\\cite{' + m[1] + '}')}">[${escHtml(label)}]</span>`);
      } else if (m[2] !== undefined) {
        parts.push(`<span class="cite-pill" title="${escHtml('\\ref{' + m[2] + '}')}">§${escHtml(m[2])}</span>`);
      } else if (m[0] === '\\item') parts.push('•');
      else if (m[0] === '---') parts.push('—');
      else if (m[0] === '--') parts.push('–');
      else if (m[0] === '~') parts.push(' ');
      last = re.lastIndex;
    }
    if (last < text.length) parts.push(escHtml(text.slice(last)));
    return parts.join('');
  }

  function renderDiffViews(orig, rev, isEn) {
    const ops = diffTokens(tokenize(orig, isEn), tokenize(rev, isEn));
    let origHtml = '';
    let revHtml = '';
    let inlineHtml = '';
    let delChars = 0;
    let addChars = 0;
    for (const op of ops) {
      const f = formatFragment(op.text, isEn);
      if (op.type === 'eq') {
        origHtml += f; revHtml += f; inlineHtml += f;
      } else if (op.type === 'del') {
        delChars += op.text.trim().length;
        const w = `<span class="diff-del">${f}</span>`;
        origHtml += w; inlineHtml += w;
      } else if (op.type === 'add') {
        addChars += op.text.trim().length;
        const w = `<strong class="diff-add">${f}</strong>`;
        revHtml += w; inlineHtml += w;
      }
    }
    return { origHtml, revHtml, inlineHtml, delChars, addChars, identical: delChars === 0 && addChars === 0 };
  }

  // =========================================================================
  // REVISION STUDIO DATA & RENDERING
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
      zhNeedsEnSync: Boolean(rec.zhNeedsEnSync),
      zhEditedAt: rec.zhEditedAt || '',
      enSyncedAt: rec.enSyncedAt || '',
      ownerNote: rec.ownerNote || '',
      pushedEn: rec.pushedEn || '',
      pushedAt: rec.pushedAt || '',
    };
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

  function queueRevSave(id, patch) {
    const cur = app.revState.items[id] || (app.revState.items[id] = getRevItemState(id));
    Object.assign(cur, patch);
    app.revPendingPatch[id] = Object.assign(app.revPendingPatch[id] || {}, patch);
    setSaveStatus('busy', '正在保存…');
    clearTimeout(app.revSaveTimer);
    app.revSaveTimer = setTimeout(flushRevSave, 450);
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
    const pushed = items.filter((it) => getRevItemState(it.id).status === 'pushed');
    const readyToPush = items.filter(isPushCandidate);
    const needSync = items.filter((it) => getRevItemState(it.id).zhNeedsEnSync);

    $('stat-approved').textContent = String(approvedOrPushed.length);
    $('stat-proposed').textContent = String(proposed.length);
    $('stat-pushed').textContent = String(pushed.length);
    $('progress-fill').style.width = `${proposed.length ? Math.round((approvedOrPushed.length / proposed.length) * 100) : 0}%`;

    $('btn-zh-sync-list').hidden = needSync.length === 0;
    $('zh-sync-badge').textContent = String(needSync.length);
    $('push-count-badge').textContent = String(readyToPush.length);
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
      list.innerHTML = `<div class="unchanged-banner">当前筛选条件下暂无段落。</div>`;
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
      if (st.zhNeedsEnSync) flags.push(`<span class="oi-sync-flag">译 · 待同步英文</span>`);
      if (linkedRebs.length) flags.push(`<span class="oi-link-flag">🔗 ${linkedRebs.length} 条审稿关联</span>`);
      const noteFlag = st.ownerNote.trim() ? `<div class="oi-note-flag">✎ ${escHtml(st.ownerNote.trim().slice(0, 42))}</div>` : '';
      return `
        <button class="outline-item ${it.id === app.activeId ? 'is-selected' : ''}" data-id="${escHtml(it.id)}">
          <div class="oi-top">
            <span class="oi-code-group">
              <span class="oi-code">${escHtml(it.code)}</span>
              <span class="oi-line">${escHtml(it.lineRange || '')}</span>
            </span>
            <span class="status-pill ${pillCls}">${escHtml(pillLabel)}</span>
          </div>
          <div class="oi-title">${escHtml(it.title)}</div>
          <div class="oi-preview">${escHtml(preview.replace(/\s+/g, ' ').slice(0, 110))}</div>
          ${flags.length ? `<div class="oi-flags">${flags.join('')}</div>` : ''}
          ${noteFlag}
        </button>
      `;
    }).join('');
  }

  function buildDiffCardsHtml(orig, rev, isEn) {
    const d = renderDiffViews(orig, rev, isEn);
    const proseCls = `diff-prose ${isEn ? 'en-prose' : ''} ${isEn && !app.cleanTex ? 'raw-tex' : ''}`;
    const copyOrig = `<button class="btn btn-sm btn-quiet btn-copy" data-copy-text="${escHtml(orig)}">复制原稿</button>`;
    const copyRev = `<button class="btn btn-sm btn-quiet btn-copy" data-copy-text="${escHtml(rev)}">复制新稿</button>`;

    if (d.identical) {
      if (!isEn) {
        return {
          statsHtml: `<span>与中文原稿一致</span>`,
          bodyHtml: `<div class="unchanged-banner">当前与中文原稿一致。直接在下方中文编辑框改写，将实时生成「标红原稿 + 加粗新文」对照。</div>`,
          identical: true,
        };
      }
      return {
        statsHtml: `<span>与 LaTeX 原稿一致</span>`,
        bodyHtml: `<div class="diff-card"><div class="diff-card-head"><span class="diff-label"><span class="label-dot dot-inline"></span>LaTeX 原稿（未修改）</span>${copyOrig}</div><div class="${proseCls}">${formatFragment(orig, true)}</div></div>`,
        identical: true,
      };
    }

    const statsHtml = `<span class="stat-red">标红删改 ${d.delChars}</span><span>·</span><span class="stat-bold">加粗新写 ${d.addChars}</span>`;
    if (app.revView === 'inline') {
      return {
        statsHtml,
        bodyHtml: `<div class="diff-card"><div class="diff-card-head"><span class="diff-label"><span class="label-dot dot-inline"></span>行内修订视图（红字为原稿，加粗为新文）</span>${copyRev}</div><div class="${proseCls}">${d.inlineHtml}</div></div>`,
        identical: false,
      };
    }
    const pairCls = app.revView === 'side' ? 'diff-pair layout-side' : 'diff-pair';
    return {
      statsHtml,
      bodyHtml: `
        <div class="${pairCls}">
          <div class="diff-card"><div class="diff-card-head"><span class="diff-label"><span class="label-dot dot-red"></span>原稿（修改处标红）</span>${copyOrig}</div><div class="${proseCls}">${d.origHtml}</div></div>
          <div class="diff-card"><div class="diff-card-head"><span class="diff-label"><span class="label-dot dot-bold"></span>修改后（改动处加粗）</span>${copyRev}</div><div class="${proseCls}">${d.revHtml}</div></div>
        </div>
      `,
      identical: false,
    };
  }

  function renderZhDiffOnly(it) {
    const st = getRevItemState(it.id);
    const zhRes = buildDiffCardsHtml(getEffectiveOrigZh(it), st.rev_zh, false);
    $('zh-diff-stats').innerHTML = zhRes.statsHtml;
    $('zh-diff-host').innerHTML = zhRes.bodyHtml;
    $('zh-sync-pill').hidden = !st.zhNeedsEnSync;
    $('btn-mark-en-synced').hidden = !st.zhNeedsEnSync;
  }

  function renderEnDiffOnly(it) {
    const st = getRevItemState(it.id);
    const enRes = buildDiffCardsHtml(it.orig_en, st.rev_en, true);
    $('en-diff-stats').innerHTML = enRes.statsHtml;
    $('en-diff-host').innerHTML = enRes.bodyHtml;
    $('btn-reset-en').hidden = !it.hasProposal || st.rev_en.trim() === it.rev_en.trim();
  }

  function renderRevInspector() {
    const it = getRevItem(app.activeId);
    if (!it) return;
    const st = getRevItemState(it.id);
    const origZh = getEffectiveOrigZh(it);
    const secObj = (app.manuscript.sections || []).find((s) => s.id === it.section);

    if (app.editorFirstForId !== it.id) {
      app.editorFirstForId = it.id;
      app.editorFirstFlag = st.rev_zh.trim() === origZh.trim();
    }
    $('zh-studio').classList.toggle('editor-first', app.editorFirstFlag);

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

    // Reverse Rebuttal <-> Revision Bridge chips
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

    $('btn-load-ai-zh').hidden = !it.hasProposal;
    $('orig-zh-editor-wrap').hidden = !app.origZhOpen;
    $('btn-toggle-orig-zh').setAttribute('aria-pressed', String(app.origZhOpen));
    const origTa = $('orig-zh-editor');
    if (document.activeElement !== origTa && origTa.value !== origZh) origTa.value = origZh;
    if (app.origZhOpen) autoResize(origTa);

    const zhTa = $('zh-inline-editor');
    if (document.activeElement !== zhTa && zhTa.value !== st.rev_zh) zhTa.value = st.rev_zh;
    if (showZh) { renderZhDiffOnly(it); autoResize(zhTa); }

    $('en-direct-card').hidden = !app.enEditOpen;
    $('btn-toggle-en-edit').setAttribute('aria-pressed', String(app.enEditOpen));
    const enTa = $('en-inline-editor');
    if (document.activeElement !== enTa && enTa.value !== st.rev_en) enTa.value = st.rev_en;
    if (showEn) { renderEnDiffOnly(it); if (app.enEditOpen) autoResize(enTa, 145); }

    const changes = it.changes || [];
    $('change-list').innerHTML = changes.length
      ? changes.map((c) => {
          const m = CHG_LABEL[c.type] || CHG_LABEL.keep;
          return `<li><span class="chg-tag ${m.cls}">${m.text}</span><span>${escHtml(c.text)}</span></li>`;
        }).join('')
      : `<li><span class="chg-tag chg-keep">原稿</span><span>直接在上方中文框中修改即可实时生成标红原稿与加粗新文，并自动加入待同步英文队列。</span></li>`;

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

  function renderRevisionAll() {
    renderRevStats();
    renderRevSections();
    renderRevOutline();
    renderRevInspector();
  }

  function jumpToRevisionItem(itemId) {
    if (!getRevItem(itemId)) {
      showToast(`未找到论文段落：${itemId}`);
      return;
    }
    app.activeSection = 'all';
    app.revFilter = 'all';
    app.revSearch = '';
    $('search-input').value = '';
    $('search-clear').hidden = true;
    updateSegment($('filter-segment'), 'filter', 'all');
    app.activeId = itemId;
    app.origZhOpen = false;
    app.editorFirstForId = null;
    setAppMode('revision');
    $('inspector-scroll').scrollTop = 0;
    showToast(`已跳转至论文段落 ${getRevItem(itemId).code}`);
  }

  // =========================================================================
  // REBUTTAL STUDIO DATA & RENDERING
  // =========================================================================
  function rebLimit() {
    return app.rebData?.project?.characterLimit || 1500;
  }

  function rebReviewers() {
    return app.rebData?.reviewers || [];
  }

  function rebPoints() {
    return app.rebData?.points || [];
  }

  function rebDraftFor(who) {
    return app.rebState?.reviewerDrafts?.[who] || { zh: '', workspace: '', status: 'todo', updatedAt: '' };
  }

  function rebSummaryFor(who) {
    return app.rebState?.summaries?.[who] || { en: '', zh: '', updatedAt: '', generatedAt: '', sourceSignature: '', lastJobId: '', history: [] };
  }

  function rebMaterialsFor(who) {
    const draft = rebDraftFor(who);
    return rebPoints()
      .filter((p) => p.reviewer === who)
      .map((p, idx) => ({
        id: p.id,
        title: p.title,
        section: p.section,
        comment_en: p.original_en,
        comment_zh: p.original_zh,
        chinese_full: idx === 0 ? draft.zh : '',
        revision: '',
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
    app.rebSaveTimer = setTimeout(flushRebSave, 450);
  }

  async function flushRebSave() {
    if (!app.rebState) return;
    try {
      const res = await fetch('/api/rebuttal/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(app.rebState),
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
      const links = p.linkedRevisions || [];
      const chipsHtml = links.map(renderBridgeChipHtml).join('');
      return heading + `
        <article class="review-card${p.section === 'W' ? ' weakness' : ''}" data-point-id="${escHtml(p.id)}" aria-current="${p.id === app.rebState.activeId}" tabindex="0">
          <div class="rc-top">
            <span class="rc-id">${escHtml(p.id)}${p.section === 'W' ? ' · 不足 Weakness' : ''}</span>
          </div>
          <h3 class="rc-title">${escHtml(p.title)}</h3>
          <div class="rc-copy-row">
            ${p.original_en ? `<button type="button" class="btn btn-sm btn-subtle" data-copy-pt="${escHtml(p.id)}" data-copy-lang="en">复制英文</button>` : ''}
            ${p.original_zh ? `<button type="button" class="btn btn-sm btn-subtle" data-copy-pt="${escHtml(p.id)}" data-copy-lang="zh">复制中文</button>` : ''}
            ${p.original_en && p.original_zh ? `<button type="button" class="btn btn-sm btn-subtle" data-copy-pt="${escHtml(p.id)}" data-copy-lang="both">中英一起复制</button>` : ''}
          </div>
          ${lang !== 'zh' && p.original_en ? `<p class="rc-en" lang="en">${escHtml(p.original_en)}</p>` : ''}
          ${lang !== 'en' && p.original_zh ? `<p class="rc-zh">${escHtml(p.original_zh)}</p>` : ''}
          <div class="rc-bridge-row">
            ${chipsHtml}
            <button type="button" class="bridge-chip bridge-chip-add" data-link-point="${escHtml(p.id)}">＋ 关联论文段落</button>
          </div>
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

    // Unique linked revision paragraphs across this reviewer's comments
    const uniqueLinks = [...new Set(pts.flatMap((p) => p.linkedRevisions || []))];
    const sumBox = $('reb-linked-summary');
    if (uniqueLinks.length) {
      sumBox.hidden = false;
      $('reb-linked-summary-chips').innerHTML = uniqueLinks.map(renderBridgeChipHtml).join('');
    } else {
      sumBox.hidden = true;
    }

    // Legacy per-item reference
    $('reb-legacy-drafts').innerHTML = pts.map((p) => {
      const e = app.rebState.edits?.[p.id] || {};
      const lines = [
        e.zh ? `原中文最终版：\n${e.zh}` : '',
        e.en ? `原英文草稿：\n${e.en}` : '',
        p.route ? `回复思路：\n${p.route}` : '',
        p.action ? `待核实：\n${p.action}` : '',
      ].filter(Boolean).join('\n\n');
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
    fb.textContent = over
      ? `超出 ${count - limit} 个字符，请精简后再复制或导出（绝不自动截断原文）。`
      : `还可输入 ${limit - count} 个字符 · 空格、标点和换行全部计入。`;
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
    $('reb-gen-status').textContent = job
      ? (job.message || '正在后台运行 Codex 整理…')
      : (app.rebCaps.codex ? '可一键调用本机 Codex 自动翻译并在超限时自动二次压缩。' : app.rebCaps.message);

    const hist = summ.history || [];
    $('reb-summary-history-list').innerHTML = hist.length
      ? hist.map((h, i) => `
          <details class="history-entry">
            <summary>${escHtml(h.label || '历史稿')} · ${charCount(h.en)} 字符</summary>
            <p lang="en">${escHtml(h.en)}</p>
            <p>${escHtml(h.zh)}</p>
            <button class="btn btn-sm btn-subtle" data-restore-sum="${i}">恢复采用这一版</button>
          </details>
        `).join('')
      : `<div class="unchanged-banner">每次重新整理或覆盖前，旧版本会自动归档在这里（保留最近 20 版）。</div>`;

    renderRebSummaryCounts();
  }

  function renderRebuttalAll() {
    if (!app.rebData || !app.rebState) return;
    if (!app.rebState.activeReviewer && rebReviewers().length) {
      app.rebState.activeReviewer = rebReviewers()[0].id;
    }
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
    const card = $('reb-review-list').querySelector(`[data-point-id="${CSS.escape(pointId)}"]`);
    card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // =========================================================================
  // LATEX BACKEND / TEXLITE / COMMENTS / PUSH / PDF
  // =========================================================================
  async function openBackendDialog() {
    app.pickerBackend = app.latex.activeBackend || 'local';
    renderBackendCards();
    $('backend-dialog').showModal();
    if (app.pickerBackend === 'texlite' && app.latex.backends?.texlite?.configured) {
      await loadTexLiteProjects();
    }
  }

  function renderBackendCards() {
    const bs = app.latex.backends || {};
    const order = [
      { key: 'texlite', title: 'TexLite', sub: '原生直连 · 实时 Yjs 刷新、在线编译、行内评论' },
      { key: 'overleaf', title: 'Overleaf MCP', sub: '云端版本快照、Track Changes 与在线编译' },
      { key: 'local', title: 'Local TeX', sub: '100% 离线读写本地 .tex、自动快照与本地编译' },
    ];
    $('backend-cards').innerHTML = order.map((item) => {
      const info = bs[item.key] || {};
      const sel = app.pickerBackend === item.key;
      const pill = info.configured
        ? `<span class="status-pill status-approved">可用</span>`
        : `<span class="status-pill status-unchanged">未配置</span>`;
      return `
        <button type="button" class="backend-card ${sel ? 'is-selected' : ''}" data-pick-backend="${item.key}">
          <div class="bc-title"><span>${item.title}</span>${pill}</div>
          <div class="bc-sub">${item.sub}</div>
        </button>
      `;
    }).join('');

    $('backend-project-picker').hidden = app.pickerBackend !== 'texlite';
    $('backend-local-picker').hidden = app.pickerBackend !== 'local';
    if (app.pickerBackend === 'local') {
      $('backend-local-path').value = bs.local?.mainFile || 'main.tex';
    }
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
      if (!projs.length) {
        sel.innerHTML = `<option value="">（当前账号下无项目）</option>`;
        return;
      }
      sel.innerHTML = projs.map((p) =>
        `<option value="${escHtml(p.id)}" ${p.id === curId ? 'selected' : ''}>${escHtml(p.name)} (${escHtml(p.mainFile || 'main.tex')})</option>`
      ).join('');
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
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backend: app.pickerBackend, projectRef: projectRef || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '切换失败');
      app.latex = data.status;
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
      showToast(
        drifted === 0
          ? `已从 ${data.backend} 同步 ${data.texFile}（${data.lineCount} 行），全部锚点对齐 ✓`
          : `同步完成，但有 ${drifted} 处段落锚点在远端已变动，请核对`,
        3600
      );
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
      if (!list.length) {
        $('comments-body').innerHTML = `<div class="unchanged-banner">当前项目中暂无行内审阅评论。</div>`;
        return;
      }
      $('comments-body').innerHTML = list.map((c) => {
        const cid = c.id || c.commentId || '';
        const replies = (c.replies || []).map((r) =>
          `<div><strong>${escHtml(r.author || r.username || 'Reply')}</strong>: ${escHtml(r.content || r.text || '')}</div>`
        ).join('');
        return `
          <div class="comment-card" data-cid="${escHtml(cid)}">
            <div class="comment-meta">
              <span><strong>${escHtml(c.author || c.username || 'Reviewer')}</strong> · <code>${escHtml(c.filePath || 'main.tex')}</code>${c.line ? ` L${c.line}` : ''}</span>
              <span>${escHtml(c.createdAt || '')}</span>
            </div>
            <div class="comment-text">${escHtml(c.content || c.text || '')}</div>
            ${replies ? `<div class="comment-replies">${replies}</div>` : ''}
            <div class="comment-reply-row">
              <input type="text" placeholder="输入回复内容…" data-reply-input="${escHtml(cid)}">
              <button class="btn btn-sm btn-primary" data-reply-send="${escHtml(cid)}">回复</button>
            </div>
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
        return `
          <label class="push-check-row">
            <input type="checkbox" value="${escHtml(it.id)}" ${st.zhNeedsEnSync ? '' : 'checked'}>
            <span class="push-check-code">${escHtml(it.code)}</span>
            <span class="push-check-title">${escHtml(it.title)}</span>
            ${warn}
            <span class="push-check-line">${escHtml(it.lineRange)}</span>
          </label>
        `;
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
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemIds: ids,
          trackChanges: $('opt-track-changes').checked,
          compile: $('opt-do-compile').checked,
          versionComment: $('opt-version-comment').value.trim(),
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
      $('push-step-result').innerHTML = `
        <div class="result-banner err"><strong>推送中止</strong><br>${escHtml(err.message)}</div>
        <div class="result-actions"><button class="btn btn-primary" data-close="push-dialog">关闭</button></div>
      `;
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
    if (!app.latex.hasCachedPdf) {
      compileOnlyAndPreview(true);
      return;
    }
    const c = app.revState.lastCompile;
    $('pdf-dialog-title').textContent = c?.pages ? `最新编译预览（${c.pages} 页 · ${c.errorCount || 0} 报错）` : '最新编译结果预览';
    $('pdf-frame').src = `/api/latex/pdf?t=${Date.now()}`;
    const ext = $('pdf-ext-link');
    if (app.latex.current?.projectUrl) { ext.href = app.latex.current.projectUrl; ext.hidden = false; }
    else ext.hidden = true;
    $('pdf-dialog').showModal();
  }

  // =========================================================================
  // SKILLS REGISTRY, USAGE ISSUES, MCP GUIDE, LINK DIALOG
  // =========================================================================
  function renderSkillsDialog() {
    const list = $('skills-list');
    if (!app.skills.length) {
      list.innerHTML = `<div class="unchanged-banner">未发现 Skill。可在下方添加自定义 Skill。</div>`;
      return;
    }
    list.innerHTML = app.skills.map((sk) => {
      const checked = app.activeSkills.includes(sk.name);
      const srcLabel = sk.source === 'custom' ? '自定义' : (sk.source === 'bundled' ? '内置' : '自动发现');
      const rulesHtml = (sk.rulesPreview || []).length
        ? `<ul class="skill-rules">${sk.rulesPreview.map((r) => `<li>${escHtml(r)}</li>`).join('')}</ul>`
        : '';
      const delBtn = sk.editable
        ? `<button type="button" class="btn btn-sm btn-quiet" data-del-skill="${escHtml(sk.name)}" style="color:var(--al-red)">删除</button>`
        : '';
      return `
        <label class="skill-card ${checked ? 'is-active' : ''}">
          <input type="checkbox" value="${escHtml(sk.name)}" ${checked ? 'checked' : ''}>
          <div class="skill-card-body">
            <div class="skill-card-top">
              <span class="skill-name">${escHtml(sk.name)}</span>
              <span class="skill-badge ${sk.source === 'custom' ? 'custom' : ''}">${srcLabel}</span>
              <span class="skill-badge">${escHtml(sk.scope || 'both')}</span>
              ${delBtn}
            </div>
            <div class="skill-desc">${escHtml(sk.description)}</div>
            ${rulesHtml}
          </div>
        </label>
      `;
    }).join('');
  }

  async function saveActiveSkills() {
    const selected = [...$('skills-list').querySelectorAll('input[type="checkbox"]:checked')].map((x) => x.value);
    const res = await fetch('/api/skills/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skills: selected }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || '保存失败');
    app.skills = data.items || app.skills;
    app.activeSkills = data.active || [];
    renderTopbarMeta();
    if (app.mode === 'rebuttal') renderRebEditor();
    $('skills-dialog').close();
    showToast(`已启用 ${app.activeSkills.length} 个 Skill（MCP 与 Codex 实时生效）✓`);
  }

  async function copyComposedSkillPrompt(taskType) {
    const body = { taskType };
    if (taskType === 'revision') body.itemId = app.activeId;
    else if (taskType === 'rebuttal') body.reviewerId = app.rebState.activeReviewer;
    try {
      const res = await fetch('/api/skills/compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '生成失败');
      await copyToClipboard(data.prompt, `已复制提示词（含 ${data.activeSkills.length} 个 Active Skills，${data.charCount} 字符）✓`);
    } catch (err) {
      showToast(`生成提示词失败：${err.message}`, 3500);
    }
  }

  function renderIssuesDialog() {
    $('iss-mode').value = app.mode;
    const ctx = app.mode === 'revision'
      ? `Revision · ${app.activeId} (${getRevItem(app.activeId)?.code || ''})`
      : `Rebuttal · ${app.rebState?.activeReviewer || ''} / ${app.rebState?.activeId || ''}`;
    $('iss-context').value = ctx;
    const list = $('issues-list');
    if (!app.issues.length) {
      list.innerHTML = `<div class="unchanged-banner">尚未记录使用问题。遇到任何交互或工作流不便时，随时花 5 秒记在这里。</div>`;
      return;
    }
    list.innerHTML = app.issues.map((iss) => `
      <div class="issue-card ${iss.status === 'resolved' ? 'resolved' : ''}">
        <div class="issue-meta">
          <span><strong>${escHtml(iss.id)}</strong> · ${escHtml(iss.title)}</span>
          <span>
            <span class="sev-pill sev-${escHtml(iss.severity)}">${escHtml(iss.severity)}</span>
            <span class="skill-badge">${escHtml(iss.mode)}</span>
            <button type="button" class="btn btn-sm btn-quiet" data-toggle-issue="${escHtml(iss.id)}" data-next-st="${iss.status === 'resolved' ? 'open' : 'resolved'}">${iss.status === 'resolved' ? '重开' : '标为已解决'}</button>
          </span>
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
      $('mcp-http-snippet').textContent = JSON.stringify({
        mcpServers: {
          'paper-workbench': { url },
        },
      }, null, 2);
      $('mcp-stdio-snippet').textContent = JSON.stringify({
        mcpServers: {
          'paper-workbench': {
            command: 'python',
            args: ['mcp_stdio.py', '--url', url],
          },
        },
      }, null, 2);
      const tools = data.tools || [];
      $('mcp-tools-count').textContent = `共 ${tools.length} 个工具`;
      $('mcp-tools-grid').innerHTML = tools.map((t) => `
        <div class="mcp-tool-item">
          <div class="mcp-tool-name">${escHtml(t.name)}</div>
          <div class="mcp-tool-desc">${escHtml(t.description)}</div>
        </div>
      `).join('');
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
      return `
        <label class="push-check-row">
          <input type="checkbox" value="${escHtml(it.id)}" ${curLinks.has(it.id) ? 'checked' : ''}>
          <span class="push-check-code">${escHtml(it.code)}</span>
          <span class="push-check-title">${escHtml(it.title)}</span>
          <span class="status-pill ${meta.cls}">${escHtml(meta.label)}</span>
        </label>
      `;
    }).join('');
    $('link-rev-dialog').showModal();
  }

  // =========================================================================
  // REBUTTAL MATERIALS & CODEX JOBS
  // =========================================================================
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
    const isNew = who === '__new__';
    $('reb-new-reviewer-fields').hidden = !isNew;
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
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    if (!materials.some((m) => m.chinese_full.trim())) {
      showToast('请先在「最终版」中填写这位审稿人的中文回应。');
      return;
    }
    const id = crypto.randomUUID().replace(/-/g, '');
    const sig = rebSourceSignature(who);
    app.rebState.generationJobs = app.rebState.generationJobs || {};
    app.rebState.generationJobs[who] = { id, startedAt: nowIso(), baseUpdatedAt: rebSummaryFor(who).updatedAt || '' };
    renderRebSummary();
    try {
      const res = await fetch('/api/rebuttal/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: id, sourceSha256: app.rebData.source_sha256, reviewer: who, limit: rebLimit(), sourceSignature: sig, materials }),
      });
      const data = await res.json();
      if (!res.ok) {
        delete app.rebState.generationJobs[who];
        renderRebSummary();
        showToast(data.message || data.error || '无法启动 Codex 整理', 3800);
        return;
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
            en: job.result.english,
            zh: job.result.chinese,
            updatedAt: stamp,
            generatedAt: stamp,
            sourceSignature: job.sourceSignature || '',
            lastJobId: id,
            history: history.slice(0, 20),
          };
          delete app.rebState.generationJobs[who];
          queueRebSave();
          renderRebSummary();
          showToast(`${who} 整合完成：${charCount(job.result.english)} / ${rebLimit()} 字符 ✓`, 3400);
          return;
        }
        if (job.status === 'failed') {
          delete app.rebState.generationJobs[who];
          renderRebSummary();
          showToast(job.message || 'Codex 整理失败', 4000);
          return;
        }
        app.rebState.generationJobs[who].message = job.message;
        renderRebSummary();
        await new Promise((r) => setTimeout(r, 1800));
      }
    } finally {
      app.rebPollingJobs.delete(id);
    }
  }

  // =========================================================================
  // EVENT WIRING
  // =========================================================================
  function wireEvents() {
    // Topbar Mode Switcher
    $('mode-switcher').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-app-mode]');
      if (btn) setAppMode(btn.dataset.appMode);
    });

    // Global Topbar Modals
    $('btn-backend-pill').addEventListener('click', openBackendDialog);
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
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: $('cs-name').value.trim(),
            scope: $('cs-scope').value,
            description: $('cs-desc').value.trim(),
            content: $('cs-body').value,
            activate: true,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '保存失败');
        app.skills = data.items; app.activeSkills = data.active;
        $('cs-name').value = ''; $('cs-desc').value = ''; $('cs-body').value = '';
        $('custom-skill-details').open = false;
        renderSkillsDialog(); renderTopbarMeta();
        showToast(`已创建并启用自定义 Skill：${data.skill.name} ✓`);
      } catch (err) {
        showToast(err.message, 3600);
      }
    });
    $('skills-list').addEventListener('click', async (e) => {
      const del = e.target.closest('[data-del-skill]');
      if (!del) return;
      e.preventDefault();
      e.stopPropagation();
      const name = del.dataset.delSkill;
      const res = await fetch('/api/skills/custom/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (data.ok) { app.skills = data.items; app.activeSkills = data.active; renderSkillsDialog(); renderTopbarMeta(); showToast(`已删除自定义 Skill：${name}`); }
    });

    // Issues Dialog
    $('btn-issues').addEventListener('click', () => { renderIssuesDialog(); $('issues-dialog').showModal(); });
    $('btn-submit-issue').addEventListener('click', async () => {
      try {
        const res = await fetch('/api/issues', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: $('iss-title').value,
            mode: $('iss-mode').value,
            severity: $('iss-sev').value,
            context: $('iss-context').value,
            notes: $('iss-notes').value,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '记录失败');
        app.issues = data.issues;
        $('iss-title').value = ''; $('iss-notes').value = '';
        renderIssuesDialog(); renderTopbarMeta();
        showToast(`已记录 ${data.issue.id} 到 usage_issues.md ✓`);
      } catch (err) {
        showToast(err.message, 3400);
      }
    });
    $('issues-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-toggle-issue]');
      if (!btn) return;
      const res = await fetch('/api/issues/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: btn.dataset.toggleIssue, status: btn.dataset.nextSt }),
      });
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
        const res = await fetch('/api/latex/comments/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ commentId: cid, content: text }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '回复失败');
        showToast('评论回复已提交 ✓');
        await loadComments();
      } catch (err) {
        showToast(`回复失败：${err.message}`, 3600);
      } finally {
        btn.disabled = false;
      }
    });

    // Revision Studio Events
    $('section-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.sec-tab');
      if (!btn) return;
      app.activeSection = btn.dataset.sec;
      renderRevisionAll();
    });
    $('outline-list').addEventListener('click', (e) => {
      const btn = e.target.closest('.outline-item');
      if (!btn) return;
      app.activeId = btn.dataset.id;
      app.origZhOpen = false;
      app.editorFirstForId = null;
      renderRevOutline();
      renderRevInspector();
      $('inspector-scroll').scrollTop = 0;
      $('app-shell').dataset.mobile = 'detail';
    });
    $('search-input').addEventListener('input', (e) => {
      app.revSearch = e.target.value;
      $('search-clear').hidden = !app.revSearch;
      renderRevOutline();
      renderRevInspector();
    });
    $('search-clear').addEventListener('click', () => {
      app.revSearch = ''; $('search-input').value = ''; $('search-clear').hidden = true;
      renderRevOutline(); renderRevInspector();
    });
    $('filter-segment').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-filter]'); if (!b) return;
      app.revFilter = b.dataset.filter; updateSegment($('filter-segment'), 'filter', app.revFilter);
      renderRevOutline(); renderRevInspector();
    });
    $('lang-segment').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-lang]'); if (!b) return;
      app.revLang = b.dataset.lang; updateSegment($('lang-segment'), 'lang', app.revLang);
      renderRevOutline(); renderRevInspector();
    });
    $('view-segment').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-view]'); if (!b) return;
      app.revView = b.dataset.view; updateSegment($('view-segment'), 'view', app.revView);
      renderRevInspector();
    });
    $('tog-strike').addEventListener('click', () => { app.showStrike = !app.showStrike; $('tog-strike').setAttribute('aria-pressed', String(app.showStrike)); renderRevInspector(); });
    $('tog-tint').addEventListener('click', () => { app.showTint = !app.showTint; $('tog-tint').setAttribute('aria-pressed', String(app.showTint)); renderRevInspector(); });
    $('tog-clean-tex').addEventListener('click', () => { app.cleanTex = !app.cleanTex; $('tog-clean-tex').setAttribute('aria-pressed', String(app.cleanTex)); renderRevInspector(); });

    const commitZhEdit = () => {
      const it = getRevItem(app.activeId); if (!it) return;
      const val = $('zh-inline-editor').value;
      const origZh = getEffectiveOrigZh(it);
      const st = getRevItemState(it.id);
      const changed = val.trim() !== origZh.trim();
      const differs = val.trim() !== (it.rev_zh || '').trim();
      const zhNeedsEnSync = changed && (differs || !it.hasProposal);
      const nextStatus = changed ? (st.status === 'unchanged' ? 'pending' : st.status) : (st.rev_en.trim() === it.orig_en.trim() ? 'unchanged' : st.status);
      queueRevSave(it.id, { rev_zh: val, zhNeedsEnSync, zhEditedAt: nowIso(), status: nextStatus });
      autoResize($('zh-inline-editor'));
      renderZhDiffOnly(it);
      renderRevStats();
      renderRevOutline();
    };
    $('zh-inline-editor').addEventListener('compositionstart', () => { app.isComposingZh = true; });
    $('zh-inline-editor').addEventListener('compositionend', () => { app.isComposingZh = false; commitZhEdit(); });
    $('zh-inline-editor').addEventListener('input', () => { autoResize($('zh-inline-editor')); if (!app.isComposingZh) commitZhEdit(); });

    $('btn-load-orig-zh').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      const origZh = getEffectiveOrigZh(it);
      $('zh-inline-editor').value = origZh;
      queueRevSave(it.id, { rev_zh: origZh, zhNeedsEnSync: false });
      renderZhDiffOnly(it); renderRevStats(); renderRevOutline();
      showToast('已载入中文原文');
    });
    $('btn-load-ai-zh').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      $('zh-inline-editor').value = it.rev_zh;
      queueRevSave(it.id, { rev_zh: it.rev_zh, zhNeedsEnSync: getRevItemState(it.id).rev_en.trim() !== it.rev_en.trim() });
      renderZhDiffOnly(it); renderRevStats(); renderRevOutline();
      showToast('已恢复拟改中文初稿');
    });
    $('btn-toggle-orig-zh').addEventListener('click', () => { app.origZhOpen = !app.origZhOpen; renderRevInspector(); if (app.origZhOpen) $('orig-zh-editor').focus(); });
    $('orig-zh-editor').addEventListener('input', (e) => {
      const it = getRevItem(app.activeId); if (!it) return;
      queueRevSave(it.id, { orig_zh: e.target.value });
      renderZhDiffOnly(it);
    });
    $('btn-reset-orig-zh').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      $('orig-zh-editor').value = it.orig_zh; queueRevSave(it.id, { orig_zh: '' }); renderZhDiffOnly(it);
    });
    $('btn-toggle-en-edit').addEventListener('click', () => { app.enEditOpen = !app.enEditOpen; renderRevInspector(); if (app.enEditOpen) $('en-inline-editor').focus(); });
    $('en-inline-editor').addEventListener('input', (e) => {
      const it = getRevItem(app.activeId); if (!it) return;
      const st = getRevItemState(it.id);
      queueRevSave(it.id, { rev_en: e.target.value, zhNeedsEnSync: false, enSyncedAt: nowIso(), status: st.status === 'unchanged' ? 'pending' : st.status });
      autoResize(e.target, 145); renderEnDiffOnly(it); renderZhDiffOnly(it); renderRevStats(); renderRevOutline();
    });
    $('btn-reset-en').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      $('en-inline-editor').value = it.rev_en; queueRevSave(it.id, { rev_en: it.rev_en }); renderEnDiffOnly(it); renderRevStats();
    });
    $('btn-mark-en-synced').addEventListener('click', () => {
      const it = getRevItem(app.activeId); if (!it) return;
      queueRevSave(it.id, { zhNeedsEnSync: false, enSyncedAt: nowIso() }); renderRevisionAll(); showToast('已清除待同步英文标记');
    });
    $('btn-copy-zh').addEventListener('click', () => copyToClipboard($('zh-inline-editor').value, '已复制中文内容'));
    $('btn-copy-en').addEventListener('click', () => copyToClipboard($('en-inline-editor').value, '已复制英文 LaTeX'));
    $('btn-rev-skill-prompt').addEventListener('click', () => copyComposedSkillPrompt('revision'));

    $('owner-note').addEventListener('input', (e) => {
      const it = getRevItem(app.activeId); if (!it) return;
      queueRevSave(it.id, { ownerNote: e.target.value });
      $('note-saved').textContent = e.target.value.trim() ? '已记录' : '';
      renderRevOutline();
    });
    const setRevStatus = (status) => {
      const it = getRevItem(app.activeId); if (!it) return;
      queueRevSave(it.id, { status });
      renderRevisionAll();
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
      renderRevisionAll();
      showToast(`已将 ${targets.length} 处修订标为已确认 ✓`);
    });
    const stepRev = (delta) => {
      const visible = getVisibleRevItems();
      const idx = visible.findIndex((x) => x.id === app.activeId);
      const next = visible[idx + delta];
      if (!next) return;
      app.activeId = next.id; app.origZhOpen = false; app.editorFirstForId = null;
      renderRevOutline(); renderRevInspector(); $('inspector-scroll').scrollTop = 0;
    };
    $('btn-prev').addEventListener('click', () => stepRev(-1));
    $('btn-next').addEventListener('click', () => stepRev(1));
    $('diff-canvas').addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-copy');
      if (btn) copyToClipboard(btn.dataset.copyText || '', '已复制');
    });

    // Reverse Bridge Jump (Revision -> Rebuttal)
    $('ins-linked-rebuttals').addEventListener('click', (e) => {
      const b = e.target.closest('[data-jump-rebuttal-pt]');
      if (b) jumpToRebuttalComment(b.dataset.jumpRebuttalRev, b.dataset.jumpRebuttalPt);
    });

    // Revision Topbar Actions
    $('btn-sync').addEventListener('click', syncFromLatex);
    $('btn-pdf').addEventListener('click', openPdfModal);
    $('btn-push').addEventListener('click', openPushDialog);
    $('btn-confirm-push').addEventListener('click', executePush);
    $('push-checklist').addEventListener('change', updatePushSummary);
    $('btn-pdf-recompile').addEventListener('click', () => compileOnlyAndPreview(true));
    $('btn-zh-sync-list').addEventListener('click', () => {
      const list = (app.manuscript?.items || []).filter((it) => getRevItemState(it.id).zhNeedsEnSync);
      $('zh-sync-body').innerHTML = list.length ? list.map((it) => {
        const d = renderDiffViews(getEffectiveOrigZh(it), getRevItemState(it.id).rev_zh, false);
        return `<div class="zh-sync-item"><div class="zh-sync-item-head"><span>${escHtml(it.code)} · ${escHtml(it.title)}</span><button class="btn btn-sm btn-subtle" data-jump-sync="${escHtml(it.id)}">定位</button></div><div class="zh-sync-diff-preview">${d.inlineHtml}</div></div>`;
      }).join('') : `<div class="unchanged-banner">当前没有待同步英文的中文改动。</div>`;
      $('zh-sync-dialog').showModal();
    });
    $('zh-sync-body').addEventListener('click', (e) => {
      const b = e.target.closest('[data-jump-sync]'); if (!b) return;
      $('zh-sync-dialog').close(); jumpToRevisionItem(b.dataset.jumpSync);
    });
    $('btn-copy-sync-prompt').addEventListener('click', () => {
      const list = (app.manuscript?.items || []).filter((it) => getRevItemState(it.id).zhNeedsEnSync);
      const codes = list.map((it) => `${it.code}(${it.id})`).join('、');
      const sk = app.activeSkills.length ? `，并严格遵守已启用的 Skills（${app.activeSkills.join(', ')}）` : '';
      copyToClipboard(`请通过 Paper Workbench MCP 读取 revision_list_zh_sync_queue 中的中文改动（${codes}）${sk}，精确同步为学术英文 LaTeX 并调用 revision_propose_edit 写回工作台。`, '已复制同步口令 ✓');
    });

    // Popover Menus
    $('btn-more').addEventListener('click', (e) => { e.stopPropagation(); $('more-menu').hidden = !$('more-menu').hidden; });
    $('reb-btn-backup').addEventListener('click', (e) => { e.stopPropagation(); $('reb-backup-menu').hidden = !$('reb-backup-menu').hidden; });
    document.addEventListener('click', () => { $('more-menu').hidden = true; $('reb-backup-menu').hidden = true; });

    $('act-history').addEventListener('click', () => {
      $('history-body').innerHTML = app.pushHistory.length ? app.pushHistory.map((h) => `
        <div class="history-item">
          <div class="history-top"><span>${escHtml(h.localTime || h.pushedAt)} · ${escHtml(h.backend || '')}</span><span class="status-pill ${h.compileStatus === 'success' ? 'status-approved' : 'status-needs_work'}">${escHtml(h.compileStatus || '-')}</span></div>
          <div class="history-sub">推送段落：<b>${escHtml((h.appliedCodes || []).join('、') || '无')}</b> · 快照：${escHtml(h.versionComment || '-')}</div>
        </div>
      `).join('') : `<div class="unchanged-banner">暂无推送记录。</div>`;
      $('history-dialog').showModal();
    });
    $('act-compile-only').addEventListener('click', () => compileOnlyAndPreview(false));
    $('act-export-md').addEventListener('click', () => {
      const lines = [`# ${app.manuscript.projectTitle} — Revision Report`, ''];
      for (const it of app.manuscript.items) {
        if (!it.hasProposal && !hasEffectiveChange(it)) continue;
        const st = getRevItemState(it.id);
        lines.push(`## ${it.code} · ${it.title} [${(REV_STATUS_META[st.status] || {}).label || st.status}]`, '', '### 中文修订', st.rev_zh, '', '### English LaTeX', '```latex', st.rev_en, '```', '');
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

    // Rebuttal Studio Events
    $('reb-reviewer-nav').addEventListener('click', (e) => {
      const b = e.target.closest('[data-reb-reviewer]'); if (!b) return;
      app.rebState.activeReviewer = b.dataset.rebReviewer;
      app.rebState.summaryReviewer = b.dataset.rebReviewer;
      const firstPt = rebPoints().find((p) => p.reviewer === b.dataset.rebReviewer);
      app.rebState.activeId = firstPt?.id || '';
      renderRebuttalAll(); queueRebSave();
    });
    $('reb-search-input').addEventListener('input', (e) => { app.rebSearch = e.target.value; renderRebLeft(); });
    $('reb-search-clear').addEventListener('click', () => { app.rebSearch = ''; $('reb-search-input').value = ''; renderRebLeft(); });
    $('reb-filter-control').addEventListener('click', (e) => {
      const b = e.target.closest('[data-reb-filter]'); if (!b) return;
      app.rebState.filter = b.dataset.rebFilter; renderRebLeft(); queueRebSave();
    });
    $('reb-lang-control').addEventListener('click', (e) => {
      const b = e.target.closest('[data-reb-lang]'); if (!b) return;
      app.rebState.language = b.dataset.rebLang; renderRebLeft(); queueRebSave();
    });
    $('reb-review-list').addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('[data-jump-rev]');
      if (jumpBtn) { jumpToRevisionItem(jumpBtn.dataset.jumpRev); return; }
      const linkBtn = e.target.closest('[data-link-point]');
      if (linkBtn) { openLinkRevisionDialog(linkBtn.dataset.linkPoint); return; }
      const cpBtn = e.target.closest('[data-copy-pt]');
      if (cpBtn) {
        const p = rebPoints().find((x) => x.id === cpBtn.dataset.copyPt); if (!p) return;
        const l = cpBtn.dataset.copyLang;
        const text = l === 'en' ? p.original_en : (l === 'zh' ? p.original_zh : [p.original_en, p.original_zh].filter(Boolean).join('\n\n'));
        copyToClipboard(text, '已复制审稿意见 ✓');
        return;
      }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString()) return;
      const card = e.target.closest('.review-card');
      if (card) {
        app.rebState.activeId = card.dataset.pointId;
        renderRebLeft();
        queueRebSave();
      }
    });
    $('reb-linked-summary-chips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-jump-rev]');
      if (b) jumpToRevisionItem(b.dataset.jumpRev);
    });
    $('btn-save-rev-links').addEventListener('click', async () => {
      const ids = [...$('link-rev-checklist').querySelectorAll('input[type="checkbox"]:checked')].map((x) => x.value);
      try {
        const res = await fetch('/api/rebuttal/link-revision', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pointId: app.linkingPointId, revisionIds: ids, mode: 'set' }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || '关联失败');
        app.rebData = data.data;
        app.rebState = data.state;
        if (data.bridge) app.bridge = data.bridge;
        $('link-rev-dialog').close();
        renderRebuttalAll();
        showToast(`已更新 ${app.linkingPointId} 的论文段落关联（${ids.length} 处）✓`);
      } catch (err) {
        showToast(err.message, 3600);
      }
    });
    $('reb-copy-all').addEventListener('click', () => {
      const pts = rebPoints().filter((p) => p.reviewer === app.rebState.activeReviewer);
      const lang = app.rebState.language || 'both';
      const txt = pts.map((p) => `${p.id} · ${p.title}\n\n${[lang !== 'zh' ? p.original_en : '', lang !== 'en' ? p.original_zh : ''].filter(Boolean).join('\n\n')}`).join('\n\n────────────────\n\n');
      copyToClipboard(txt, '已复制此审稿人全部意见 ✓');
    });
    $('reb-jump-selected').addEventListener('click', () => {
      const card = $('reb-review-list').querySelector(`[data-point-id="${CSS.escape(app.rebState.activeId || '')}"]`);
      card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });

    $('reb-editor-mode-control').addEventListener('click', (e) => {
      const b = e.target.closest('[data-reb-mode]'); if (!b) return;
      app.rebState.editorMode = b.dataset.rebMode;
      renderRebEditor(); queueRebSave();
    });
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
      app.rebState.activeReviewer = b.dataset.rebSumRev;
      app.rebState.summaryReviewer = b.dataset.rebSumRev;
      renderRebuttalAll(); queueRebSave();
    });
    const updateRebSummaryField = (field, val) => {
      const who = app.rebState.summaryReviewer || app.rebState.activeReviewer;
      app.rebState.summaries[who] = { ...rebSummaryFor(who), [field]: val, updatedAt: nowIso() };
      renderRebSummaryCounts(); queueRebSave();
    };
    $('reb-summary-en').addEventListener('input', (e) => updateRebSummaryField('en', e.target.value));
    $('reb-summary-zh').addEventListener('input', (e) => updateRebSummaryField('zh', e.target.value));
    $('reb-copy-summary-en').addEventListener('click', () => {
      if (charCount($('reb-summary-en').value) <= rebLimit()) copyToClipboard($('reb-summary-en').value, '已复制英文提交稿 ✓');
    });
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
      const cand = old.history?.[Number(b.dataset.restoreSum)];
      if (!cand) return;
      const nextHist = [{ en: old.en, zh: old.zh, updatedAt: old.updatedAt, sourceSignature: old.sourceSignature, label: '恢复历史版前的稿件' }, ...old.history].slice(0, 20);
      app.rebState.summaries[who] = { ...old, en: cand.en, zh: cand.zh, sourceSignature: cand.sourceSignature, updatedAt: nowIso(), history: nextHist };
      renderRebSummary(); queueRebSave(); showToast('已恢复该历史版本 ✓');
    });

    // Rebuttal Materials & Backups & Offline HTML Export
    $('reb-btn-materials').addEventListener('click', openRebMaterialsDialog);
    $('reb-empty-add').addEventListener('click', openRebMaterialsDialog);
    $('reb-mat-reviewer').addEventListener('change', fillRebMaterialOptions);
    $('reb-mat-point').addEventListener('change', fillRebMaterialPoint);
    $('reb-save-settings').addEventListener('click', async () => {
      try {
        const proj = structuredClone(app.rebData.project);
        proj.title = $('reb-project-title').value.trim() || 'Paper Workbench · Rebuttal';
        proj.characterLimit = Number($('reb-project-limit').value) || 1500;
        await saveRebProjectToServer(proj);
        showToast('项目设置已保存 ✓');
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
          reviewer: who,
          section: sec,
          title: $('reb-mat-title').value.trim() || `意见 ${n}`,
          original_en: $('reb-mat-en').value,
          original_zh: $('reb-mat-zh').value,
          linkedRevisions: old?.linkedRevisions || [],
        };
        if (!item.original_en.trim() && !item.original_zh.trim()) throw new Error('请至少填写英文或中文审稿意见。');
        if (old) proj.points[proj.points.indexOf(old)] = item;
        else proj.points.push(item);
        const nextSt = { ...app.rebState, activeReviewer: who, activeId: item.id, summaryReviewer: who };
        await saveRebProjectToServer(proj, nextSt);
        $('reb-project-dialog').close();
        showToast(`已保存意见 ${item.id} ✓`);
      } catch (err) { $('reb-project-message').textContent = err.message; }
    });
    $('reb-export-materials').addEventListener('click', () => {
      downloadFile(`rebuttal_materials_${fileStamp()}.json`, JSON.stringify(app.rebData.project, null, 2), 'application/json;charset=utf-8');
      showToast('已导出审稿材料 JSON ✓');
    });
    $('reb-import-materials-trigger').addEventListener('click', () => $('reb-import-materials').click());
    $('reb-import-materials').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      try {
        const raw = JSON.parse(await f.text());
        await saveRebProjectToServer(raw);
        $('reb-project-dialog').close();
        showToast('审稿材料导入成功 ✓');
      } catch (err) { $('reb-project-message').textContent = err.message; }
    });

    $('reb-export-backup').addEventListener('click', () => {
      downloadFile(`rebuttal_backup_${fileStamp()}.json`, JSON.stringify({ ...app.rebState, project: app.rebData.project, exportedAt: nowIso() }, null, 2), 'application/json;charset=utf-8');
      showToast('已下载 Rebuttal 写作备份 ✓');
    });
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
    $('reb-download-html').addEventListener('click', () => {
      window.location.href = '/api/rebuttal/export/html';
      showToast('正在下载离线单文件 HTML 网页 ✓');
    });

    $('reb-btn-export').addEventListener('click', () => {
      $('reb-export-reviewer-name').textContent = app.rebState.activeReviewer || '';
      $('reb-export-dialog').showModal();
    });
    $('reb-confirm-export').addEventListener('click', () => {
      const scope = document.querySelector('[name="reb-export-scope"]:checked').value;
      const targets = rebReviewers().filter((r) => scope === 'all' || r.id === app.rebState.activeReviewer);
      const over = targets.find((r) => charCount(rebSummaryFor(r.id).en) > rebLimit());
      if (over) return showToast(`${over.id} 英文超过 ${rebLimit()} 字符，请精简后再导出`, 3600);
      const incZh = $('reb-export-include-zh').checked;
      const incComments = $('reb-export-include-comments').checked;
      const out = ['# Rebuttal Responses', ''];
      for (const r of targets) {
        const d = rebDraftFor(r.id);
        const s = rebSummaryFor(r.id);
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
      $('reb-export-dialog').close();
      showToast('已导出 Rebuttal Markdown ✓');
    });

    // Dialog close buttons & Mobile toggles
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-close]');
      if (b) $(b.dataset.close)?.close();
    });
    $('mob-list').addEventListener('click', () => { $('app-shell').dataset.mobile = 'list'; });
    $('mob-detail').addEventListener('click', () => { $('app-shell').dataset.mobile = 'detail'; });
    $('reb-mob-reviews').addEventListener('click', () => { $('app-shell').dataset.mobile = 'list'; });
    $('reb-mob-editor').addEventListener('click', () => { $('app-shell').dataset.mobile = 'detail'; });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.altKey && e.key === '1') { e.preventDefault(); setAppMode('revision'); return; }
      if (e.altKey && e.key === '2') { e.preventDefault(); setAppMode('rebuttal'); return; }
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (app.mode === 'revision') {
        if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); stepRev(1); }
        else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); stepRev(-1); }
        else if (e.key === 'a' || e.key === 'A') { e.preventDefault(); setRevStatus('approved'); }
        else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); setRevStatus('needs_work'); $('owner-note').focus(); }
      }
    });
  }

  // =========================================================================
  // BOOTSTRAP
  // =========================================================================
  async function loadBootstrap() {
    setSaveStatus('busy', '正在加载工作台…');
    try {
      const res = await fetch('/api/bootstrap', { cache: 'no-store' });
      const data = await res.json();
      app.manuscript = data.manuscript;
      app.revState = data.revisionState;
      app.pushHistory = data.pushHistory || [];
      app.latex = data.latex || app.latex;
      app.rebData = data.rebuttal?.data;
      app.rebState = data.rebuttal?.state;
      app.rebCaps = data.rebuttal?.capabilities || app.rebCaps;
      app.skills = data.skills?.items || [];
      app.activeSkills = data.skills?.active || [];
      app.issues = data.issues || [];
      app.bridge = data.bridge || { revisionStatus: {}, byRevision: {} };

      const allItems = app.manuscript?.items || [];
      if (!app.activeId || !allItems.some((x) => x.id === app.activeId)) {
        const firstProp = allItems.find((x) => x.hasProposal) || allItems[0];
        app.activeId = firstProp ? firstProp.id : '';
      }

      renderTopbarMeta();
      let savedMode = 'revision';
      try { const m = localStorage.getItem('pw:lastMode'); if (m === 'revision' || m === 'rebuttal') savedMode = m; } catch (_) {}
      setAppMode(savedMode);
      setSaveStatus('ok', '已自动保存');

      // Resume polling any in-flight Codex rebuttal jobs
      for (const [who, job] of Object.entries(app.rebState?.generationJobs || {})) {
        if (job?.id) pollCodexJob(who, job.id);
      }
    } catch (err) {
      setSaveStatus('error', '连接失败');
      showToast(`加载失败：${err.message}`, 4500);
    }
  }

  wireEvents();
  loadBootstrap();
})();
