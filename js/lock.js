// 메모 잠금: 4자리 비밀번호 · 패턴 · 기기 생체인증(WebAuthn: 페이스아이디/지문/Windows Hello)
// ponytail: 웹 시제품은 화면에서 내용을 "가리는" 잠금. localStorage 원문은 암호화 안 됨
//           → Android에서는 Keystore + BiometricPrompt로 실제 암호화 (docs/backlog.md)
const Lock = (() => {
  const KEY = 'memo.v1.lock';
  const MAX_TRIES = 5, COOLDOWN_MS = 30000, ITERATIONS = 200000;
  const t = (k, v) => I18n.t(k, v);
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  let cfg = read(), unlocked = false, fails = 0, blockedUntil = 0;
  const save = () => localStorage.setItem(KEY, JSON.stringify(cfg));
  if (typeof window !== 'undefined') window.addEventListener('storage', e => { if (e.key === KEY) cfg = read(); });

  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  // 비밀번호·패턴은 원문 대신 PBKDF2 해시(+솔트)만 저장
  async function hash(secret, saltB64) {
    const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256);
    return { salt: b64(salt), hash: b64(bits) };
  }
  const verify = async (secret, rec) => !!rec && (await hash(secret, rec.salt)).hash === rec.hash;

  const methods = () => ['pin', 'pattern', 'bio'].filter(k => cfg[k]);

  // 5번 틀리면 30초 대기 (4자리 비밀번호 무차별 대입 완화)
  async function check(kind, secret) {
    const wait = blockedUntil - Date.now();
    if (wait > 0) return { ok: false, wait: Math.ceil(wait / 1000) };
    if (await verify(secret, cfg[kind])) { fails = 0; unlocked = true; return { ok: true }; }
    if (++fails >= MAX_TRIES) { fails = 0; blockedUntil = Date.now() + COOLDOWN_MS; return { ok: false, wait: COOLDOWN_MS / 1000 }; }
    return { ok: false, tries: fails };
  }
  async function setSecret(kind, secret) { cfg[kind] = await hash(secret); save(); unlocked = true; }

  // ---------- 생체인증 (WebAuthn 플랫폼 인증기) ----------
  const bioAvailable = async () => {
    try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); }
    catch { return false; }
  };
  async function registerBio() {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'Memo' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'memo-lock', displayName: 'Memo lock' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000,
    } });
    cfg.bio = { id: b64(cred.rawId) };
    save();
    unlocked = true;
  }
  // ponytail: 서명 검증 없이 "기기가 본인 확인에 성공했다"만 신뢰 — 서버 없는 시제품 한계
  async function checkBio() {
    try {
      await navigator.credentials.get({ publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: unb64(cfg.bio.id) }],
        userVerification: 'required',
        timeout: 60000,
      } });
      unlocked = true;
      return true;
    } catch { return false; }
  }

  // ---------- 화면 ----------
  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    e.append(...kids);
    return e;
  }

  function showDialog(build) {
    const dlg = document.getElementById('lock-dialog');
    return new Promise(resolve => {
      let result = false;
      const ctx = {
        title: s => { dlg.querySelector('#lock-title').textContent = s; },
        msg: s => { dlg.querySelector('#lock-msg').textContent = s || ''; },
        tabs: (...kids) => dlg.querySelector('#lock-tabs').replaceChildren(...kids),
        body: (...kids) => dlg.querySelector('#lock-body').replaceChildren(...kids),
        done: v => { result = v; dlg.close(); },
      };
      dlg.addEventListener('close', () => resolve(result), { once: true });
      dlg.showModal();
      ctx.msg('');
      ctx.tabs();
      build(ctx);
    });
  }

  function pinInput(onFull) {
    const i = el('input', { type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'off', className: 'pin-input' });
    i.setAttribute('aria-label', t('lockMethod_pin'));
    i.addEventListener('input', () => {
      i.value = i.value.replace(/\D/g, '').slice(0, 4);
      if (i.value.length === 4) { const v = i.value; i.value = ''; onFull(v); }
    });
    return i;
  }

  // 3x3 패턴: 포인터로 점을 이어 그림 → onDone(점 개수, "0-1-2-5")
  function patternPad(onDone) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 300 300');
    svg.setAttribute('class', 'pattern');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('lockMethod_pattern'));
    const pts = [...Array(9)].map((_, i) => ({ x: 50 + (i % 3) * 100, y: 50 + Math.floor(i / 3) * 100 }));
    const line = document.createElementNS(NS, 'polyline');
    svg.append(line);
    const dots = pts.map(p => {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', p.x); c.setAttribute('cy', p.y); c.setAttribute('r', 14);
      svg.append(c);
      return c;
    });
    let seq = [], drawing = false;
    const local = e => { const r = svg.getBoundingClientRect(); return { x: (e.clientX - r.left) * 300 / r.width, y: (e.clientY - r.top) * 300 / r.height }; };
    const draw = tail => {
      line.setAttribute('points', [...seq.map(i => `${pts[i].x},${pts[i].y}`), ...(tail ? [`${tail.x},${tail.y}`] : [])].join(' '));
      dots.forEach((d, i) => d.classList.toggle('on', seq.includes(i)));
    };
    const move = e => {
      if (!drawing) return;
      const p = local(e);
      const hit = pts.findIndex((q, i) => !seq.includes(i) && Math.hypot(q.x - p.x, q.y - p.y) < 34);
      if (hit >= 0) seq.push(hit);
      draw(p);
    };
    svg.addEventListener('pointerdown', e => {
      drawing = true;
      seq = [];
      try { svg.setPointerCapture(e.pointerId); } catch { /* 캡처 못 해도 그리기는 계속 */ }
      move(e);
    });
    svg.addEventListener('pointermove', move);
    const end = () => {
      if (!drawing) return;
      drawing = false;
      draw();
      const done = seq.slice();
      setTimeout(() => { seq = []; draw(); }, 250);
      if (done.length) onDone(done.length, done.join('-'));
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    return svg;
  }

  function unlockView(ctx) {
    ctx.title(t('lockUnlockTitle'));
    const avail = methods();
    const report = r => {
      if (r.ok) return ctx.done(true);
      ctx.msg(r.wait ? t('lockBlocked', { s: r.wait }) : t('lockWrong', { n: r.tries, max: MAX_TRIES }));
    };
    const show = kind => {
      cfg.last = kind; // 마지막에 쓴 방법을 다음에 먼저 보여줌
      save();
      ctx.msg('');
      ctx.tabs(...(avail.length > 1 ? avail.map(k => {
        const b = el('button', { type: 'button', className: 'tab', textContent: t('lockMethod_' + k), onclick: () => show(k) });
        b.setAttribute('aria-pressed', k === kind);
        return b;
      }) : []));
      if (kind === 'pin') {
        const i = pinInput(async v => report(await check('pin', v)));
        ctx.body(i);
        i.focus();
      } else if (kind === 'pattern') {
        ctx.body(patternPad(async (n, s) => report(await check('pattern', s))));
      } else {
        const b = el('button', { type: 'button', className: 'primary', textContent: t('lockBioBtn'),
          onclick: async () => { if (await checkBio()) ctx.done(true); else ctx.msg(t('lockBioFail')); } });
        ctx.body(b);
        b.focus();
      }
    };
    show(avail.includes(cfg.last) ? cfg.last : avail[0]);
  }

  // 비밀번호·패턴 설정: 두 번 입력해서 같으면 저장
  function setupView(ctx, kind, back) {
    ctx.title(t('lockMethod_' + kind));
    ctx.tabs();
    let first = null;
    const ask = note => {
      ctx.msg(note || t(first ? (kind === 'pin' ? 'lockPinConfirm' : 'lockPatternConfirm') : (kind === 'pin' ? 'lockPinNew' : 'lockPatternNew')));
      const take = async v => {
        if (!first) { first = v; return ask(); }
        if (v !== first) { first = null; return ask(t('lockMismatch')); }
        await setSecret(kind, v);
        back(t('lockSaved'));
      };
      const input = kind === 'pin'
        ? pinInput(take)
        : patternPad((n, s) => (n < 4 ? ask(t('lockPatternShort')) : take(s)));
      ctx.body(input, el('button', { type: 'button', textContent: t('cancel'), onclick: () => back() }));
      if (kind === 'pin') input.focus();
    };
    ask();
  }

  function settingsView(ctx, render, bioOk, lockedCount, note) {
    ctx.title(t('lockSettings'));
    ctx.tabs();
    ctx.msg(note);
    const row = kind => {
      const on = !!cfg[kind];
      const btns = [];
      if (kind === 'bio' && !bioOk) {
        btns.push(el('span', { className: 'muted', textContent: t('lockBioUnavailable') }));
      } else {
        btns.push(el('button', { type: 'button',
          textContent: on ? t('lockChange') : t(kind === 'bio' ? 'lockRegister' : 'lockSet'),
          onclick: () => (kind === 'bio'
            ? registerBio().then(() => render(t('lockSaved')), () => render(t('lockBioFail')))
            : setupView(ctx, kind, render)) }));
      }
      if (on) {
        btns.push(el('button', { type: 'button', className: 'danger', textContent: t('lockRemove'), onclick: () => {
          if (methods().length === 1 && lockedCount() > 0) return ctx.msg(t('lockLastMethod'));
          delete cfg[kind];
          save();
          render();
        } }));
      }
      return el('div', { className: 'lock-row' },
        el('span', { className: 'lock-row-label', textContent: t('lockMethod_' + kind) }),
        el('span', { className: 'muted', textContent: t(on ? 'lockStatusOn' : 'lockStatusOff') }),
        ...btns);
    };
    ctx.body(row('pin'), row('pattern'), row('bio'),
      el('p', { className: 'hint', textContent: t('lockNote') }),
      el('button', { type: 'button', className: 'primary', textContent: t('close'), onclick: () => ctx.done(true) }));
  }

  // 잠긴 메모를 열 때: 이미 풀렸으면 바로 통과
  async function requestUnlock() {
    if (unlocked || !methods().length) return true;
    return showDialog(unlockView);
  }

  // 잠금 방법 관리 (이미 방법이 있으면 먼저 본인 확인). 끝나면 방법이 하나라도 있는지 반환
  async function openSettings({ lockedCount = () => 0, intro = '' } = {}) {
    if (methods().length && !(await requestUnlock())) return false;
    const bioOk = await bioAvailable();
    await showDialog(ctx => {
      const render = note => settingsView(ctx, render, bioOk, lockedCount, note ?? '');
      render(intro);
    });
    return methods().length > 0;
  }

  return {
    hash, verify, check, setSecret, methods,
    hasMethod: () => methods().length > 0,
    isUnlocked: () => unlocked,
    relock: () => { unlocked = false; },
    requestUnlock, openSettings,
  };
})();
