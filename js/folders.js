// 폴더 (선택 기능, 결정 0006): 만들기 · 이름 바꾸기/지우기 · 메모를 옮길 폴더 고르기
// 쓸 때는 절대 묻지 않음 → 정리하고 싶은 사람만 나중에 옮김
const Folders = (() => {
  const t = (k, v) => I18n.t(k, v);
  const $ = id => document.getElementById(id);
  let resolve = null;

  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    e.append(...kids);
    return e;
  }
  const btn = (label, onclick, className = '') => el('button', { type: 'button', textContent: label, onclick, className });
  const actions = (...kids) => el('div', { className: 'tpl-actions' }, ...kids);

  function show(title, ...kids) {
    $('folder-title').textContent = title;
    $('folder-body').replaceChildren(...kids);
    if (!$('folder-dialog').open) $('folder-dialog').showModal();
  }
  // 결과를 돌려주고 닫기 (✕·Esc로 닫으면 undefined)
  function finish(value) {
    const r = resolve;
    resolve = null;
    $('folder-dialog').close();
    r?.(value);
  }
  const ask = draw => new Promise(r => { resolve?.(undefined); resolve = r; draw(); });

  // 이름 입력 → 이름(문자열) 또는 undefined
  function nameForm(value, onSave, extra = '') {
    const input = el('input', { type: 'text', className: 'tpl-input', value, maxLength: 40, placeholder: t('folderNamePh') });
    const form = el('form', { className: 'auth-view' }, input, extra,
      actions(btn(t('cancel'), () => finish(undefined)), el('button', { type: 'submit', className: 'primary', textContent: t('save') })));
    form.onsubmit = e => { e.preventDefault(); const n = input.value.trim(); if (n) onSave(n); else input.focus(); };
    setTimeout(() => input.focus());
    return form;
  }

  // 새 폴더 → 만든 폴더 또는 undefined
  const create = () => ask(() => show(t('folderNew'), nameForm('', n => finish(Api.createFolder(n)))));

  // 폴더 관리: 이름 바꾸기 · 지우기(안의 메모는 남음)
  const manage = f => ask(() => {
    const confirmDelete = () => show(t('folderDelete'),
      el('p', { textContent: t('folderDeleteAsk', { name: f.name }) }),
      actions(btn(t('cancel'), () => finish(undefined)), btn(t('delete'), () => { Api.removeFolder(f.id); finish('deleted'); }, 'danger')));
    show(t('folderManage'), nameForm(f.name, n => { Api.renameFolder(f.id, n); finish('renamed'); },
      el('p', {}, btn(t('folderDelete'), confirmDelete, 'danger'))));
  });

  // 옮길 폴더 고르기 → 폴더 id, null(폴더 없음), undefined(취소)
  const pick = currentId => ask(() => {
    const item = (label, id) => {
      const b = btn(label, () => finish(id), 'tpl-item');
      if ((currentId ?? null) === id) b.setAttribute('aria-current', 'true');
      return b;
    };
    show(t('folderPickTitle'),
      el('div', { className: 'tpl-list' },
        item(t('folderNone'), null),
        ...Api.listFolders().map(f => item('📁 ' + f.name, f.id))),
      // 같은 창에서 새 폴더를 만들고 바로 그 폴더로 옮김
      actions(btn(t('folderNew'), () => show(t('folderNew'), nameForm('', n => finish(Api.createFolder(n).id))))));
  });

  function init() {
    $('folder-dialog').addEventListener('close', () => { if (resolve) { const r = resolve; resolve = null; r(undefined); } });
  }

  return { init, create, manage, pick };
})();
