// 메인 화면: 목록 · 편집기 · 단축키 · 화면 상태 복원
(() => {
  const $ = id => document.getElementById(id);
  const t = (k, v) => I18n.t(k, v);
  const UI_KEY = 'memo.v1.ui';
  const TASK_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\])/gm;
  const THEMES = ['system', 'light', 'dark'];
  const narrow = matchMedia('(max-width: 720px)');

  const readJson = key => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
  const ui = { currentId: null, mode: 'edit', lang: null, theme: 'system', fontScale: 1, ...readJson(UI_KEY) };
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
    $('btn-theme').textContent = `${t('theme')}: ${t('theme_' + ui.theme)}`;
  }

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

  function renderList() {
    const all = visible();
    const memos = Search.filter(all, filters);
    $('memo-list').replaceChildren(...memos.map(m => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'memo-item';
      b.dataset.id = m.id;
      if (m.id === ui.currentId) b.setAttribute('aria-current', 'true');
      const span = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
      b.append(
        span('title', (m.pinned ? '📌 ' : '') + (m.locked ? '🔒 ' : '') + displayTitle(m)),
        span('snippet', isHidden(m) ? t('lockedSnippet') : snippet(m)),
        span('date', fmtDate(m.updated_at)));
      b.onclick = () => openMemo(m.id);
      li.append(b);
      return li;
    }));
    $('empty-list').hidden = memos.length > 0;
    $('empty-list').textContent = all.length ? t('emptySearch') : t('emptyList');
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
    setMode(ui.mode, false);
    renderMeta();
  }

  function renderMeta() {
    const m = current();
    if (!m) return;
    $('meta-tags').textContent = m.tags.map(g => '#' + g).join(' ');
    $('meta-time').textContent = t('updated', { date: fmtDate(m.updated_at) });
    $('btn-pin').textContent = m.pinned ? t('unpin') : t('pin');
    $('btn-pin').setAttribute('aria-pressed', m.pinned);
    $('btn-lock').textContent = m.locked ? t('lockOff') : t('lockOn');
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
      $('save-state').textContent = t('saved');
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

  function newMemo(content = '') {
    flushSave();
    dropIfEmpty(ui.currentId);
    Object.assign(filters, { query: '', tag: null });
    $('search').value = '';
    let m;
    try { m = Api.create({ content, title: Search.titleOf(content), tags: Search.extractTags(content) }); }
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
  function useTemplate(content) {
    const m = current();
    if (m && !isHidden(m) && !$('content').value.trim()) {
      $('content').value = content;
      dirty = true;
      flushSave();
      setMode('edit', false);
      document.body.classList.add('show-editor');
    } else newMemo(content);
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
    $('btn-new').onclick = () => newMemo();
    $('btn-back').onclick = goBack;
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
    $('toolbar').onclick = e => {
      const b = e.target.closest('[data-fmt]');
      if (b) b.dataset.fmt === 'template' ? Templates.open(useTemplate) : applyFormat(b.dataset.fmt);
    };
    $('btn-tpl').onclick = () => Templates.open(useTemplate);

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

    // 메뉴
    const menu = $('menu');
    document.addEventListener('click', e => { if (!menu.contains(e.target)) menu.open = false; });
    menu.querySelector('.menu-panel').addEventListener('click', e => { if (e.target.closest('button:not(#btn-font-down):not(#btn-font-up)')) menu.open = false; });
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
    $('btn-theme').onclick = () => { ui.theme = THEMES[(THEMES.indexOf(ui.theme) + 1) % THEMES.length]; saveUi(); applyPrefs(); };
    const font = d => { ui.fontScale = Math.min(1.6, Math.max(0.8, Math.round((ui.fontScale + d) * 10) / 10)); saveUi(); applyPrefs(); };
    $('btn-font-down').onclick = () => font(-0.1);
    $('btn-font-up').onclick = () => font(0.1);
    $('btn-lang').onclick = async () => {
      ui.lang = I18n.lang === 'ko' ? 'en' : 'ko';
      saveUi();
      await I18n.load(ui.lang);
      applyPrefs(); renderTags(); renderList(); renderEditor();
    };

    // 파일 끌어다 놓기로 가져오기
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) importFiles(e.dataTransfer.files); });

    // 단축키 (e.code 사용 → 한글 자판 상태에서도 동작)
    document.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (e.altKey && e.code === 'KeyN') { e.preventDefault(); newMemo(); }
      else if ((mod && e.code === 'KeyK') || (e.key === '/' && !typing)) { e.preventDefault(); $('search').focus(); $('search').select(); }
      else if (mod && e.code === 'KeyE' && current() && !isHidden(current())) { e.preventDefault(); flushSave(); setMode(ui.mode === 'edit' ? 'view' : 'edit'); }
      else if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { // 대화상자 닫기용 Esc는 대화상자만 닫음
        if (document.activeElement === $('search') && $('search').value) { $('search').value = ''; filters.query = ''; renderList(); }
        else if (narrow.matches && current()) goBack();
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
    renderTags(); renderList(); renderEditor();
    // 마지막 작성 중 메모 복원, 없거나 잠긴 메모면 바로 빈 메모 커서
    if (!current() || current().locked) return newMemo();
    document.body.classList.add('show-editor');
    if (ui.mode === 'edit') $('content').focus();
  }

  init();
})();
