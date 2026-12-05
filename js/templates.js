// 사용자 템플릿: 화면 카드로 고르기 · 대화상자에서 관리(만들기/고치기/지우기)
// 템플릿을 누르면 그 양식이 채워진 메모가 열림 → 내용만 채우면 되고 항목을 빠뜨리지 않음
const Templates = (() => {
  const t = (k, v) => I18n.t(k, v);
  const $ = id => document.getElementById(id);
  let view = null, watching = false, onListChange = null;

  // 커서 = 둘째 줄 끝 (첫 줄은 제목, 그 아래 첫 항목부터 바로 채우게)
  function cursorPos(content) {
    const first = content.indexOf('\n');
    if (first < 0) return content.length;
    const second = content.indexOf('\n', first + 1);
    return second < 0 ? content.length : second;
  }

  // 카드에 보일 항목 칩: 첫 줄(제목) 아래의 제목(##)·체크박스·"- 이름:" 줄
  function fields(content) {
    const out = [];
    content.split('\n').slice(1).forEach(line => {
      const m = line.match(/^\s*#{1,6}\s+(.+)$/) || line.match(/^\s*[-*+]\s+\[[ xX]\]\s+(.+)$/) || line.match(/^\s*[-*+]\s+([^:\n]+):/);
      const name = m && m[1].replace(/[:：]\s*$/, '').trim();
      if (name && !out.includes(name)) out.push(name);
    });
    return out;
  }

  // 번호 = 만든 순서 (listTemplates가 created_at 순)
  const number = id => Api.listTemplates().findIndex(x => x.id === id) + 1;
  const pad = n => String(n).padStart(2, '0');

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

  // 예시 템플릿은 처음 한 번만
  function seed() {
    try { Api.seedTemplate({ name: t('tplExampleName'), content: t('template') }); } catch { /* 저장 공간 부족이면 예시 없이 */ }
  }

  // 템플릿 화면의 번호 카드 (색 띠: 파랑·코랄·노랑·하늘 반복)
  function renderCards(box, onPick) {
    seed();
    const list = Api.listTemplates();
    box.replaceChildren(...(list.length ? list.map((x, i) => {
      const f = fields(x.content);
      const no = el('span', { className: 'tpl-no' }, 'No.', el('b', { textContent: pad(i + 1) }));
      return el('article', { className: `card tpl-card tpl-c${i % 4}` },
        el('div', { className: 'tpl-card-head' }, el('h3', { textContent: x.name }), no),
        el('div', { className: 'tpl-card-body' },
          f.length ? el('div', { className: 'fields' }, ...f.map(n => el('span', { className: 'field', textContent: n }))) : '',
          el('div', { className: 'tpl-card-foot' },
            el('span', { className: 'muted', textContent: t('tplFieldCount', { n: f.length }) }),
            btn(t('tplUse') + ' →', () => onPick(x), 'btn primary'))));
    }) : [emptyMsg()]));
  }

  function showManage() {
    const list = Api.listTemplates();
    show(showManage, t('tplManage'),
      list.length ? el('ul', { className: 'tpl-list' }, ...list.map(x => el('li', { className: 'tpl-row' },
        el('span', { className: 'tpl-name', textContent: x.name }),
        btn(t('edit'), () => showEdit(x)),
        btn(t('delete'), () => showDelete(x), 'danger')))) : emptyMsg(),
      actions(btn(t('close'), () => $('tpl-dialog').close()), btn(t('tplNew'), () => showEdit(null), 'primary')));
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
      onListChange?.();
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
      actions(btn(t('cancel'), showManage), btn(t('delete'), () => { Api.removeTemplate(x.id); onListChange?.(); showManage(); }, 'danger')));
  }

  // 관리 대화상자 열기. creating = 바로 "새 템플릿" 폼. changed = 목록이 바뀌면 부를 함수(카드 다시 그리기)
  function manage(changed, creating = false) {
    onListChange = changed;
    seed();
    if (!watching) {
      watching = true;
      // 다른 탭에서 바뀌면 목록 화면만 새로 그림 (작성 중인 폼은 건드리지 않음)
      Api.onTemplatesChange(() => { if ($('tpl-dialog').open && view === showManage) view(); });
    }
    creating ? showEdit(null) : showManage();
    if (!$('tpl-dialog').open) $('tpl-dialog').showModal();
  }

  return { renderCards, manage, cursorPos, fields, number, pad };
})();
