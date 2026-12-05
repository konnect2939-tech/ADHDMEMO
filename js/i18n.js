// 다국어: locales/{lang}.json 로드, data-i18n / data-i18n-ph / data-i18n-title 속성에 적용
const I18n = (() => {
  let dict = {}, lang = 'ko';

  async function load(l) {
    const res = await fetch(`locales/${l}.json`);
    if (!res.ok) throw new Error(res.status);
    dict = await res.json();
    lang = l;
    document.documentElement.lang = l;
    apply();
  }

  const t = (key, vars = {}) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

  function apply(root = document) {
    root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
    root.querySelectorAll('[data-i18n-title]').forEach(el => {
      el.title = t(el.dataset.i18nTitle);
      el.setAttribute('aria-label', el.title);
    });
    document.title = t('appName');
  }

  return { load, t, get lang() { return lang; } };
})();
