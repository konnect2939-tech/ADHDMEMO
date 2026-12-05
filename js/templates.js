// 사용자 템플릿: 고르기 · 관리(만들기/고치기/지우기)
// 템플릿을 누르면 그 양식이 채워진 메모가 열림 → 내용만 채우면 되고 항목을 빠뜨리지 않음
const Templates = (() => {
  const t = (k, v) => I18n.t(k, v);
  const $ = id => document.getElementById(id);
  let onPick = null, view = null, watching = false;

  // 커서 = 둘째 줄 끝 (첫 줄은 제목, 그 아래 첫 항목부터 바로 채우게)
  function cursorPos(content) {
    const first = content.indexOf('\n');
    if (first < 0) return content.length;
    const second = content.indexOf('\n', first + 1);
    return second < 0 ? content.length : second;
  }

  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    e.append(...kids);
    return e;
  }
  const btn = (label, onclick, className = '') => el('button', { type: 'button', textContent: label, onclick, className });
  const actions = (...kids) => el('div', { className: 'tpl-actions' }, ...kids);
  function show(fn, title, ...kids) {
    view = fn;
    $('tpl-title').textContent = title;
    $('tpl-body').replaceChildren(...kids);
  }
  const emptyMsg = () => el('p', { className: 'tpl-empty', textContent: t('tplEmpty') });

  function showPicker() {
    const list = Api.listTemplates();
    show(showPicker, t('tplPickTitle'),
      list.length ? el('div', { className: 'tpl-list' }, ...list.map(x => btn(x.name, () => {
        $('tpl-dialog').close();
        onPick?.(x.content);
      }, 'tpl-item'))) : emptyMsg(),
      actions(btn(t('tplManage'), showManage)));
  }

  function showManage() {
    const list = Api.listTemplates();
    show(showManage, t('tplManage'),
      list.length ? el('ul', { className: 'tpl-list' }, ...list.map(x => el('li', { className: 'tpl-row' },
        el('span', { className: 'tpl-name', textContent: x.name }),
        btn(t('edit'), () => showEdit(x)),
        btn(t('delete'), () => showDelete(x), 'danger')))) : emptyMsg(),
      actions(btn(t('tplBack'), showPicker), btn(t('tplNew'), () => showEdit(null), 'primary')));
  }

  function showEdit(x) {
    const name = el('input', { type: 'text', className: 'tpl-input', value: x?.name ?? '', maxLength: 60, placeholder: t('tplNamePh') });
    const content = el('textarea', { className: 'tpl-input tpl-content', value: x?.content ?? '', rows: 10, spellcheck: false, placeholder: t('tplContentPh') });
    const msg = el('p', { className: 'tpl-msg' });
    msg.setAttribute('aria-live', 'polite');
    const save = () => {
      const c = content.value;
      const n = name.value.trim() || Search.titleOf(c);
      if (!n && !c.trim()) return showManage();
      try { x ? Api.updateTemplate(x.id, { name: n, content: c }) : Api.createTemplate({ name: n, content: c }); }
      catch { msg.textContent = t('storageFull'); return; }
      showManage();
    };
    show(showEdit, x ? t('tplEditTitle') : t('tplNew'),
      el('label', { className: 'tpl-field' }, el('span', { textContent: t('tplName') }), name),
      el('label', { className: 'tpl-field' }, el('span', { textContent: t('tplContent') }), content),
      el('p', { className: 'muted', textContent: t('tplContentHint') }),
      msg,
      actions(btn(t('cancel'), showManage), btn(t('tplSave'), save, 'primary')));
    name.focus();
  }

  // window.confirm 대신 대화상자 안에서 한 번 더 확인
  function showDelete(x) {
    show(showDelete, t('tplDeleteTitle'),
      el('p', { textContent: t('tplDeleteAsk', { name: x.name }) }),
      actions(btn(t('cancel'), showManage), btn(t('delete'), () => { Api.removeTemplate(x.id); showManage(); }, 'danger')));
  }

  // cb(content): 고른 템플릿 본문을 받아 메모에 채움
  function open(cb) {
    onPick = cb;
    try { Api.seedTemplate({ name: t('tplExampleName'), content: t('template') }); } catch { /* 저장 공간 부족이면 예시 없이 */ }
    if (!watching) {
      watching = true;
      // 다른 탭에서 바뀌면 목록 화면만 새로 그림 (작성 중인 폼은 건드리지 않음)
      Api.onTemplatesChange(() => { if ($('tpl-dialog').open && (view === showPicker || view === showManage)) view(); });
    }
    showPicker();
    if (!$('tpl-dialog').open) $('tpl-dialog').showModal();
  }

  return { open, cursorPos };
})();
