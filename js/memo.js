// 메인 화면: 목록 · 편집기 · 단축키 · 화면 상태 복원
(() => {
  const $ = id => document.getElementById(id);
  const t = (k, v) => I18n.t(k, v);
  const UI_KEY = 'memo.v1.ui';
  const TASK_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\])/gm;
  const VIEWS = ['home', 'templates', 'search', 'settings'];
  const narrow = matchMedia('(max-width: 720px)');

  const readJson = key => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
  const ui = { currentId: null, mode: 'edit', view: 'home', lang: null, theme: 'system', fontScale: 1, ...readJson(UI_KEY) };
  const saveUi = () => localStorage.setItem(UI_KEY, JSON.stringify(ui));
  const current = () => (ui.currentId && Api.get(ui.currentId)) || null;
  const filters = { query: '', tag: null, from: '', to: '', source: '' };
  let saveTimer = null, dirty = false, toastTimer = null;

  DOMPurify.addHook('afterSanitizeAttributes', n => {
    if (n.tagName === 'A' && !n.getAttribute('href')?.startsWith('#memo:')) { n.target = '_blank'; n.rel = 'noopener noreferrer'; }
  });

  // ---------- 잠금 ----------
  // 잠긴 메모는 풀기 전까지 제목만 노출 (본문·태그는 목록·검색·추천에서 가림)
  const isHidden = m => m.locked && !Lock.isUnlocked();
  const visible = () => Api.list().map(m => (isHidden(m) ? { ...m, content: m.title, tags: [] } : m));
  const lockedCount = () => Api.list().filter(m => m.locked).length;

  // ---------- 표시용 ----------
  const displayTitle = m => m.title || t('untitled');
  function snippet(m) {
    const rest = m.content.split('\n').filter(l => l.trim()).slice(1).join('\n');
    return Search.plain(rest).replace(/\s+/g, ' ').slice(0, 120);
  }
  const fmtTime = iso => new Intl.DateTimeFormat(I18n.lang, { timeStyle: 'short' }).format(new Date(iso));
  const fmtDate = iso => new Intl.DateTimeFormat(I18n.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  const lineStart = (v, s) => (s ? v.lastIndexOf('\n', s - 1) + 1 : 0);

  function toast(msg, action) {
    const el = $('toast'), btn = $('toast-action');
    $('toast-msg').textContent = msg;
    btn.hidden = !action;
    if (action) {
      btn.textContent = action.label;
      btn.onclick = () => { el.classList.remove('show'); action.run(); };
    }
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), action ? 6000 : 2500);
  }

  function applyPrefs() {
    document.documentElement.dataset.theme = ui.theme;
    document.documentElement.style.setProperty('--font-scale', ui.fontScale);
    const seg = (id, val) => $(id).querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === String(val))));
    seg('seg-theme', ui.theme); seg('seg-font', ui.fontScale); seg('seg-lang', I18n.lang);
  }

  // 화면 전환: 홈 · 템플릿 · 검색 · 설정 (라우터 없이 body 클래스로)
  function showView(v) {
    if (!VIEWS.includes(v)) v = 'home';
    ui.view = v;
    saveUi();
    document.body.classList.remove(...VIEWS.map(x => 'view-' + x));
    document.body.classList.add('view-' + v);
    document.querySelectorAll('[data-view]').forEach(b => (b.dataset.view === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    if (v === 'templates') renderTemplates();
    $('login-strip').hidden = !!Auth.user();
    $('auth-row-label').textContent = Auth.user()?.email || t('authMenu');
  }
  // 폰에서 편집 화면을 닫고 목록 쪽 화면으로
  function leaveEditor(v) {
    if (narrow.matches && current()) goBack();
    document.body.classList.remove('show-editor');
    showView(v);
  }
  const renderTemplates = () => Templates.renderCards($('tpl-cards'), useTemplate);

  // ---------- 렌더링 ----------
  // 연속 기록(streak) 대신 "이번 주 기록 N개" — 끊겨도 부담 없게
  function renderWeek() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // 월요일 시작
    const n = Api.list().filter(m => m.content.trim() && new Date(m.created_at) >= start).length;
    $('week-count').textContent = n ? t('weekCount', { n }) : t('weekZero');
  }

  function renderTags() {
    const bar = $('tag-bar');
    const tags = Search.allTags(visible());
    bar.replaceChildren();
    bar.hidden = !tags.length;
    if (filters.tag && !tags.some(([g]) => g === filters.tag)) filters.tag = null;
    const chip = (label, value) => {
      const b = document.createElement('button');
      b.className = 'chip' + (filters.tag === value ? ' active' : '');
      b.textContent = label;
      b.setAttribute('aria-pressed', filters.tag === value);
      b.onclick = () => { filters.tag = filters.tag === value ? null : value; renderTags(); renderList(); };
      bar.append(b);
    };
    chip(t('allTags'), null);
    for (const [g, n] of tags) chip(`#${g} ${n}`, g);
  }

  // 찾은 글자를 <mark>로 (텍스트 노드로만 만들어 사용자 내용이 HTML로 해석되지 않게)
  function highlight(el, text, query) {
    const words = (query || '').toLowerCase().split(/\s+/).filter(w => w && !w.startsWith('#'));
    const low = text.toLowerCase();
    let i = 0;
    while (words.length) {
      let at = -1, len = 0;
      for (const w of words) { const p = low.indexOf(w, i); if (p >= 0 && (at < 0 || p < at)) { at = p; len = w.length; } }
      if (at < 0) break;
      el.append(text.slice(i, at));
      const mk = document.createElement('mark'); mk.textContent = text.slice(at, at + len); el.append(mk);
      i = at + len;
    }
    el.append(text.slice(i));
    return el;
  }

  function memoCard(m, query) {
    const b = document.createElement('button');
    b.className = 'memo-item';
    b.dataset.id = m.id;
    if (m.id === ui.currentId) b.setAttribute('aria-current', 'true');
    const span = (cls, text) => { const s = document.createElement('span'); s.className = cls; return highlight(s, text, query); };
    b.append(span('title', (m.locked ? '🔒 ' : '') + displayTitle(m)));
    b.append(m.pinned ? span('badge', '📌 ' + t('pinnedBadge')) : document.createElement('span'));
    b.append(span('snippet', isHidden(m) ? t('lockedSnippet') : snippet(m)));
    const tags = document.createElement('span');
    tags.className = 'tags';
    tags.append(...m.tags.slice(0, 4).map(g => span('tag', '#' + g)));
    b.append(tags, span('date', fmtTime(m.updated_at)));
    b.onclick = () => openMemo(m.id);
    return b;
  }

  // 날짜별 묶음: 오늘 / 어제 / 12월 3일 (목)
  const dayKey = iso => new Date(iso).toDateString();
  function dayLabel(iso) {
    const d = new Date(iso), today = new Date();
    if (d.toDateString() === today.toDateString()) return t('today');
    today.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return t('yesterday');
    return new Intl.DateTimeFormat(I18n.lang, { month: 'long', day: 'numeric', weekday: 'short' }).format(d);
  }

  function renderList() {
    const all = visible();
    // 홈: 최근 수정 순, 같은 날 안에서는 고정 먼저
    const home = [...all].sort((a, b) => (dayKey(a.updated_at) === dayKey(b.updated_at) && a.pinned !== b.pinned)
      ? (a.pinned ? -1 : 1) : b.updated_at.localeCompare(a.updated_at));
    const out = [];
    let last = null;
    for (const m of home) {
      if (dayKey(m.updated_at) !== last) {
        last = dayKey(m.updated_at);
        const h = document.createElement('h3'); h.className = 'day'; h.textContent = dayLabel(m.updated_at); out.push(h);
      }
      out.push(memoCard(m));
    }
    $('memo-list').replaceChildren(...out);
    $('empty-list').hidden = all.length > 0;
    $('empty-list').textContent = t('emptyList');
    // 검색 화면
    const found = Search.filter(all, filters);
    $('search-list').replaceChildren(...found.map(m => memoCard(m, filters.query)));
    $('search-count').textContent = found.length ? t('searchCount', { n: found.length }) : t(all.length ? 'emptySearch' : 'emptyList');
    renderWeek();
  }

  function renderEditor() {
    const m = current();
    const hidden = !!m && isHidden(m);
    $('no-memo').hidden = !!m;
    $('locked-pane').hidden = !hidden;
    $('memo-pane').hidden = !m || hidden;
    if (!m) { document.body.classList.remove('show-editor'); return; }
    if (hidden) return;
    $('content').value = m.content;
    $('save-state').textContent = '✓ ' + t('saved');
    setMode(ui.mode, false);
    renderMeta();
  }

  function renderMeta() {
    const m = current();
    if (!m) return;
    $('meta-tags').replaceChildren(...m.tags.map(g => { const s = document.createElement('span'); s.className = 'tag'; s.textContent = '#' + g; return s; }));
    // 템플릿 배지: "No.NN 이름" (템플릿이 지워졌으면 숨김)
    const tpl = m.template_id && Api.getTemplate(m.template_id);
    $('tpl-badge').hidden = !tpl;
    if (tpl) $('tpl-badge').textContent = `No.${Templates.pad(Templates.number(tpl.id))} ${tpl.name}`;
    $('meta-time').textContent = t('updated', { date: fmtDate(m.updated_at) });
    const label = (b, k) => { b.title = t(k); b.setAttribute('aria-label', t(k)); };
    label($('btn-pin'), m.pinned ? 'unpin' : 'pin');
    $('btn-pin').setAttribute('aria-pressed', m.pinned);
    label($('btn-lock'), m.locked ? 'lockOff' : 'lockOn');
    $('btn-lock').setAttribute('aria-pressed', !!m.locked);
    renderRelated(m);
  }

  // 작성 중 비슷한 메모 + 이 메모를 링크한 메모(백링크)
  function renderRelated(m) {
    const all = visible();
    const fill = (box, list, memos) => {
      $(box).hidden = !memos.length;
      $(list).replaceChildren(...memos.map(x => {
        const b = document.createElement('button');
        b.className = 'chip';
        b.textContent = displayTitle(x);
        b.onclick = () => openMemo(x.id);
        return b;
      }));
      return memos.length;
    };
    const shown = fill('similar-box', 'similar-list', Search.similar(m, all))
      + fill('backlink-box', 'backlink-list', Search.backlinks(m, all));
    $('related').hidden = !shown;
  }

  function setMode(mode, focus = true) {
    ui.mode = mode;
    saveUi();
    const edit = mode === 'edit';
    $('content').hidden = !edit;
    $('toolbar').hidden = !edit;
    $('preview').hidden = edit;
    $('btn-mode').textContent = edit ? t('view') : t('edit');
    if (!edit) renderPreview();
    else if (focus) $('content').focus();
  }

  function renderPreview() {
    const p = $('preview');
    const md = $('content').value;
    if (!md.trim()) { p.replaceChildren(); const e = document.createElement('p'); e.className = 'empty'; e.textContent = t('emptyMemo'); p.append(e); return; }
    // [[제목]] → 메모 링크
    const linked = md.replace(/\[\[([^\]\n]+)\]\]/g, (_, x) => `[${x}](#memo:${encodeURIComponent(x.trim())})`);
    p.innerHTML = DOMPurify.sanitize(marked.parse(linked, { gfm: true, breaks: true }));
    // ponytail: n번째 체크박스 = 본문의 n번째 "- [ ]" 가정, 코드블록 안의 "- [ ]"가 있으면 순서가 어긋남
    p.querySelectorAll('input[type=checkbox]').forEach((cb, i) => { cb.disabled = false; cb.dataset.idx = i; });
  }

  // ---------- 동작 ----------
  function scheduleSave() {
    dirty = true;
    $('save-state').textContent = t('saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 400);
  }

  function flushSave() {
    clearTimeout(saveTimer);
    if (!dirty) return;
    if (!current()) { dirty = false; return; }
    const content = $('content').value;
    try {
      Api.update(ui.currentId, { content, title: Search.titleOf(content), tags: Search.extractTags(content) });
      dirty = false;
      $('save-state').textContent = '✓ ' + t('saved');
    } catch {
      toast(t('storageFull')); // dirty 유지 → 다음 입력 때 다시 저장 시도
      return;
    }
    renderMeta(); renderList(); renderTags();
    Auth.nudge(Api.list().filter(m => m.content.trim()).length, toast);
  }

  function dropIfEmpty(id) {
    const m = id && Api.get(id);
    if (m && !m.content.trim()) Api.destroy(id);
  }

  async function openMemo(id) {
    const target = Api.get(id);
    if (target && isHidden(target) && !(await Lock.requestUnlock())) return;
    flushSave();
    if (ui.currentId !== id) dropIfEmpty(ui.currentId);
    ui.currentId = id;
    saveUi();
    renderEditor(); renderList(); renderTags();
    document.body.classList.add('show-editor');
  }

  function newMemo(content = '', extra = {}) {
    flushSave();
    dropIfEmpty(ui.currentId);
    let m;
    try { m = Api.create({ content, title: Search.titleOf(content), tags: Search.extractTags(content), ...extra }); }
    catch { toast(t('storageFull')); return; }
    ui.currentId = m.id;
    ui.mode = 'edit';
    saveUi();
    renderTags(); renderList(); renderEditor();
    document.body.classList.add('show-editor');
    const ta = $('content');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  function goBack() {
    flushSave();
    dropIfEmpty(ui.currentId);
    ui.currentId = null;
    saveUi();
    renderEditor(); renderList(); renderTags();
  }

  function deleteMemo() {
    const id = ui.currentId;
    if (!current()) return;
    clearTimeout(saveTimer);
    dirty = false;
    Api.remove(id); // 소프트 삭제 → 되돌리기 가능, 30일 뒤 실제 삭제
    ui.currentId = null;
    saveUi();
    renderEditor(); renderList(); renderTags();
    toast(t('deleted'), { label: t('undo'), run: () => { Api.restore(id); openMemo(id); } });
  }

  function applyFormat(kind) {
    const ta = $('content');
    const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e);
    const wrap = (a, b, ph) => {
      const inner = sel || ph;
      ta.setRangeText(a + inner + b, s, e);
      ta.setSelectionRange(s + a.length, s + a.length + inner.length);
    };
    const prefix = p => {
      const ls = lineStart(ta.value, s);
      ta.setRangeText(p, ls, ls);
      ta.setSelectionRange(s + p.length, e + p.length);
    };
    ({
      h: () => prefix('## '),
      bold: () => wrap('**', '**', t('fmtBold')),
      ul: () => prefix('- '),
      task: () => prefix('- [ ] '),
      link: () => wrap('[', '](https://)', t('fmtLink')),
      memoLink: () => wrap('[[', ']]', t('fmtMemoLinkPh')),
    })[kind]();
    ta.focus();
    scheduleSave();
  }

  // 템플릿 적용: 지금 메모가 비어 있으면 채우고, 아니면 새 메모로
  function useTemplate(x) {
    const m = current();
    if (m && !isHidden(m) && !$('content').value.trim()) {
      Api.update(m.id, { template_id: x.id });
      $('content').value = x.content;
      dirty = true;
      flushSave();
      setMode('edit', false);
      document.body.classList.add('show-editor');
    } else newMemo(x.content, { template_id: x.id });
    const ta = $('content'), p = Templates.cursorPos(ta.value);
    ta.focus();
    ta.setSelectionRange(p, p);
  }

  // 목록에서 Enter → 다음 항목 자동, 빈 항목에서 Enter → 목록 끝
  function continueList(e) {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const ta = e.target, s = ta.selectionStart;
    if (s !== ta.selectionEnd) return;
    const ls = lineStart(ta.value, s);
    const line = ta.value.slice(ls, s);
    const m = line.match(/^(\s*)([-*+]|\d+\.)\s(\[[ xX]\]\s)?/);
    if (!m) return;
    e.preventDefault();
    if (line.trim() === m[0].trim()) {
      ta.setRangeText('', ls, s, 'end');
    } else {
      const marker = /^\d+\.$/.test(m[2]) ? `${parseInt(m[2], 10) + 1}.` : m[2];
      ta.setRangeText(`\n${m[1]}${marker} ${m[3] ? '[ ] ' : ''}`, s, s, 'end');
    }
    scheduleSave();
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function importFiles(files) {
    flushSave();
    try { toast(t('importDone', await Importer.importFiles([...files]))); }
    catch { toast(t('storageFull')); }
    renderTags(); renderList();
  }

  // ---------- 이벤트 ----------
  function bind() {
    $('side-new').onclick = () => newMemo();
    $('btn-back').onclick = () => { goBack(); showView(ui.view); };
    document.querySelectorAll('[data-view]').forEach(b => { b.onclick = () => leaveEditor(b.dataset.view); });

    // 홈 새 메모 카드: 첫 글자를 치면 새 메모로 넘어가 이어서 입력
    $('quick').addEventListener('input', e => {
      if (e.isComposing) return;
      const v = $('quick').value;
      if (!v.trim()) return;
      $('quick').value = '';
      newMemo(v);
    });
    $('quick').addEventListener('compositionend', () => $('quick').dispatchEvent(new Event('input')));
    $('btn-quick-save').onclick = () => {
      flushSave();
      if (!$('quick').value.trim()) $('quick').focus();
    };
    const toTemplates = () => leaveEditor('templates');
    $('btn-tpl').onclick = toTemplates;
    $('side-tpl').onclick = toTemplates;
    $('btn-tpl-manage').onclick = () => Templates.manage(renderTemplates);
    $('btn-tpl-new').onclick = () => Templates.manage(renderTemplates, true);
    $('btn-strip-login').onclick = () => Auth.open();
    Auth.onChange(() => showView(ui.view));
    $('search').oninput = e => { filters.query = e.target.value; renderList(); };
    $('search').onkeydown = e => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const first = $('memo-list').querySelector('.memo-item');
      if (first) openMemo(first.dataset.id);
    };

    // 필터: 날짜 범위, 출처
    const readFilters = () => {
      filters.from = $('f-from').value;
      filters.to = $('f-to').value;
      filters.source = $('f-source').value;
      renderList();
    };
    for (const id of ['f-from', 'f-to', 'f-source']) $(id).onchange = readFilters;
    $('f-reset').onclick = () => { $('f-from').value = ''; $('f-to').value = ''; $('f-source').value = ''; readFilters(); };

    $('content').oninput = scheduleSave;
    $('content').addEventListener('keydown', continueList);
    const fmt = e => {
      const b = e.target.closest('[data-fmt]');
      if (b) b.dataset.fmt === 'template' ? toTemplates() : applyFormat(b.dataset.fmt);
    };
    $('toolbar').onclick = fmt;
    $('more-panel').addEventListener('click', e => { fmt(e); $('more').open = false; });

    $('btn-mode').onclick = () => { flushSave(); setMode(ui.mode === 'edit' ? 'view' : 'edit'); };
    $('btn-pin').onclick = () => {
      const m = current(); if (!m) return;
      flushSave();
      Api.update(m.id, { pinned: !m.pinned });
      renderMeta(); renderList();
    };
    $('btn-delete').onclick = deleteMemo;

    // 잠금: 처음 잠글 때 잠금 방법이 없으면 설정부터
    $('btn-lock').onclick = async () => {
      const m = current(); if (!m) return;
      flushSave();
      if (m.locked) {
        Api.update(m.id, { locked: false });
        toast(t('lockRemoved'));
      } else {
        if (!Lock.hasMethod() && !(await Lock.openSettings({ lockedCount, intro: t('lockNeedMethod') }))) return;
        Api.update(m.id, { locked: true });
        toast(t('lockDone'));
      }
      renderMeta(); renderList(); renderTags();
    };
    $('btn-unlock').onclick = async () => {
      if (await Lock.requestUnlock()) { renderEditor(); renderList(); renderTags(); }
    };
    $('btn-lock-settings').onclick = async () => {
      await Lock.openSettings({ lockedCount });
      renderEditor(); renderList(); renderTags();
    };
    $('btn-export').onclick = () => {
      flushSave();
      const m = current(); if (!m) return;
      download(new Blob([Importer.toMarkdown(m)], { type: 'text/markdown' }), Importer.fileName(displayTitle(m)) + '.md');
    };

    // 보기 모드: 체크박스 토글, [[메모 링크]] 이동(없으면 새로 만듦)
    $('preview').addEventListener('change', e => {
      if (e.target.type !== 'checkbox') return;
      const idx = +e.target.dataset.idx;
      let n = -1;
      $('content').value = $('content').value.replace(TASK_RE, (all, pre, mark, post) =>
        (++n === idx ? pre + (mark === ' ' ? 'x' : ' ') + post : all));
      dirty = true;
      flushSave();
      renderPreview();
    });
    $('preview').addEventListener('click', e => {
      const a = e.target.closest('a[href^="#memo:"]');
      if (!a) return;
      e.preventDefault();
      const title = decodeURIComponent(a.getAttribute('href').slice(6));
      const target = Api.list().find(m => m.title === title);
      if (target) openMemo(target.id);
      else newMemo(`# ${title}\n\n`);
    });

    // ⋯ 더보기: 바깥을 누르면 닫힘
    document.addEventListener('click', e => { if (!$('more').contains(e.target)) $('more').open = false; });
    $('btn-import').onclick = () => $('file-input').click();
    $('file-input').onchange = async e => { await importFiles(e.target.files); e.target.value = ''; };
    $('btn-export-all').onclick = async () => {
      flushSave();
      // 잠긴 메모 원문도 들어가므로 먼저 본인 확인
      if (Api.list().some(isHidden) && !(await Lock.requestUnlock())) return;
      const memos = Api.list().filter(m => m.content.trim());
      if (!memos.length) return toast(t('nothingToExport'));
      const files = memos.map(m => ({ name: Importer.fileName(displayTitle(m)) + '.md', text: Importer.toMarkdown(m) }));
      download(Importer.makeZip(files), `memos-${new Date().toISOString().slice(0, 10)}.zip`);
    };
    // 설정: 테마 · 글자 크기 · 언어
    $('seg-theme').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { ui.theme = b.dataset.v; saveUi(); applyPrefs(); } };
    $('seg-font').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { ui.fontScale = +b.dataset.v; saveUi(); applyPrefs(); } };
    $('seg-lang').onclick = async e => {
      const b = e.target.closest('[data-v]');
      if (!b || b.dataset.v === I18n.lang) return;
      ui.lang = b.dataset.v;
      saveUi();
      await I18n.load(ui.lang);
      applyPrefs(); showView(ui.view); renderTags(); renderList(); renderEditor();
    };

    // 파일 끌어다 놓기로 가져오기
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) importFiles(e.dataTransfer.files); });

    // 단축키 (e.code 사용 → 한글 자판 상태에서도 동작)
    document.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (e.altKey && e.code === 'KeyN') { e.preventDefault(); newMemo(); }
      else if ((mod && e.code === 'KeyK') || (e.key === '/' && !typing)) { e.preventDefault(); leaveEditor('search'); $('search').focus(); $('search').select(); }
      else if (mod && e.code === 'KeyE' && current() && !isHidden(current())) { e.preventDefault(); flushSave(); setMode(ui.mode === 'edit' ? 'view' : 'edit'); }
      else if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { // 대화상자 닫기용 Esc는 대화상자만 닫음
        if (document.activeElement === $('search') && $('search').value) { $('search').value = ''; filters.query = ''; renderList(); }
        else if (narrow.matches && current()) { goBack(); showView(ui.view); }
      }
    });

    // 창 닫기/숨김 직전 저장 + 앱을 벗어나면 다시 잠금
    addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      flushSave();
      if (!Lock.isUnlocked()) return;
      Lock.relock();
      renderList(); renderTags();
      if (current()?.locked) renderEditor(); // 잠기지 않은 메모는 커서 위치 유지
    });

    // 다른 탭에서 변경 → 반영 (입력 중인 칸은 덮어쓰지 않음)
    Api.onChange(() => {
      if (current() && document.activeElement === $('content')) renderMeta(); else renderEditor();
      renderList(); renderTags();
    });
  }

  async function init() {
    document.documentElement.dataset.theme = ui.theme;
    const lang = ui.lang || (navigator.language.startsWith('ko') ? 'ko' : 'en');
    try { await I18n.load(lang); }
    catch {
      $('banner').textContent = 'start.bat 으로 실행해 주세요 (index.html 을 직접 열면 동작하지 않아요). / Please run start.bat.';
      $('banner').hidden = false;
      return;
    }
    Api.purge();
    applyPrefs();
    bind();
    Sync.init(); // 로그인 상태 알림을 받기 위해 Auth.init보다 먼저
    Auth.init().catch(console.error); // 기다리지 않음 → 로그인 확인이 메모 입력을 막지 않게
    showView(ui.view);
    renderTags(); renderList(); renderEditor();
    // 마지막 작성 중 메모 복원, 없거나 잠긴 메모면 홈의 새 메모 칸에 바로 커서
    if (!current() || current().locked) { ui.currentId = null; renderEditor(); if (ui.view !== 'home') showView('home'); return $('quick').focus(); }
    document.body.classList.add('show-editor');
    if (ui.mode === 'edit') $('content').focus();
  }

  init();
})();
