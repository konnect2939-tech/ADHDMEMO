// PWA: 서비스 워커 등록 + "홈 화면에 추가" 안내 (폰 첫 방문 때 한 번만, 메모 입력은 막지 않음)
// - 안드로이드(크롬 등): 브라우저가 설치 가능하다고 알려 주면 [설치] 버튼
// - 아이폰·아이패드(사파리): 설치 버튼이 없으므로 "공유 → 홈 화면에 추가" 글로 안내
const Pwa = (() => {
  const DONE_KEY = 'memo.v1.pwaHint'; // 한 번 보여 줬으면 다시 안 보여 줌
  const $ = id => document.getElementById(id);
  let deferred = null, hideTimer = null;

  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isPhone = () => matchMedia('(pointer: coarse)').matches && matchMedia('(max-width: 900px)').matches;
  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS는 맥처럼 보임
  const done = () => localStorage.getItem(DONE_KEY) === '1';

  function show(textKey, withButton) {
    if (done() || standalone() || !isPhone()) return;
    localStorage.setItem(DONE_KEY, '1'); // "첫 방문 때 한 번" — 보여 준 순간 기록
    $('install-text').textContent = I18n.t(textKey);
    $('install-btn').hidden = !withButton;
    $('install-hint').hidden = false;
    hideTimer = setTimeout(hide, 15000); // 그냥 두면 15초 뒤 저절로 사라짐
  }
  function hide() { clearTimeout(hideTimer); $('install-hint').hidden = true; }

  function init() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(() => { /* 등록 실패해도 앱은 그대로 동작 */ });
    }
    $('install-close').onclick = hide;
    $('install-btn').onclick = async () => {
      hide();
      if (!deferred) return;
      deferred.prompt();
      await deferred.userChoice.catch(() => {});
      deferred = null;
    };
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; show('installHint', true); });
    addEventListener('appinstalled', () => { localStorage.setItem(DONE_KEY, '1'); hide(); });
    if (isIos()) setTimeout(() => show('installHintIos', false), 3000); // 앱을 쓰기 시작한 뒤 살짝
  }

  return { init };
})();
