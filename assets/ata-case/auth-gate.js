/* Sign-in gate (Figma 1138:6409, A1–A6): the cover, register / sign in by email or phone, the code
   check, password recovery, and the first-login prompt about records written before signing in.
   With the cloud set up, a signed-out window shows only this; nothing reaches the guest notebook.
   Everything typed or returned by the server is inserted as text. */
(function (root) {
  'use strict';
  const SPLASH_MS = 2000, REDUCED_SPLASH_MS = 600, RESEND_SECONDS = 60, UNDO_MS = 10000;
  // The project's email codes are 8 digits (Supabase allows 6–10): eight boxes, more only if more is typed.
  const CODE_BOXES = 8, CODE_MIN = 6, CODE_MAX = 10;
  // The room's light is a 60 s loop (--gate-day in auth-gate.css). Where it starts follows the clock, then it keeps moving:
  // [hour, share of the loop]. 17:45 is the golden upper-right; 20:00–05:00 sits in the dim stretch at the seam.
  const DAY_SECONDS = 60;
  const DAY_ANCHORS = [[5, 0], [6.5, .12], [9, .3], [12.5, .48], [17.75, .68], [19, .82], [20, .92], [29, 1]];
  function dayPhase(date) {
    let hour = date.getHours() + date.getMinutes() / 60;
    if (hour < 5) hour += 24;
    for (let index = 1; index < DAY_ANCHORS.length; index++) {
      const [to, toPhase] = DAY_ANCHORS[index];
      if (hour <= to) {
        const [from, fromPhase] = DAY_ANCHORS[index - 1];
        return (fromPhase + (toPhase - fromPhase) * (hour - from) / (to - from)) % 1;
      }
    }
    return 0;
  }
  const PHONE_PENDING = '手机号注册和登录正在接入短信服务，暂时请先用邮箱。';
  const OFFLINE = '需要联网才能注册或登录，请检查网络后重试。';
  const text = (value) => value == null ? '' : String(value);
  const ns = 'http://www.w3.org/2000/svg';
  // Static icon markup only; nothing here comes from the user or the server.
  const ICONS = {
    eye: '<path d="M1.3 8s2.3-4.2 6.7-4.2S14.7 8 14.7 8s-2.3 4.2-6.7 4.2S1.3 8 1.3 8Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.2"/>',
    eyeOff: '<path d="M1.3 8s2.3-4.2 6.7-4.2S14.7 8 14.7 8s-2.3 4.2-6.7 4.2S1.3 8 1.3 8Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.2"/><path d="M2.5 2.5l11 11" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
    mail: '<rect x="2.2" y="3.6" width="11.6" height="8.8" rx="1.8" stroke="currentColor" stroke-width="1.2"/><path d="M2.8 4.8 8 8.6l5.2-3.8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>',
    phone: '<rect x="4.4" y="1.8" width="7.2" height="12.4" rx="1.8" stroke="currentColor" stroke-width="1.2"/><path d="M7.1 12h1.8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
    chevronDown: '<path d="M5 6.5 8 9.5l3-3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>',
    chevronLeft: '<path d="M9.5 4 5.5 8l4 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>'
  };
  function icon(name, size = 16) {
    const node = document.createElementNS(ns, 'svg');
    node.setAttribute('viewBox', '0 0 16 16');
    node.setAttribute('width', String(size));
    node.setAttribute('height', String(size));
    node.setAttribute('fill', 'none');
    node.setAttribute('aria-hidden', 'true');
    node.innerHTML = ICONS[name];
    return node;
  }
  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = text(content);
    return node;
  }
  function button(label, action, className) {
    const node = element('button', className, label);
    node.type = 'button';
    if (action) node.addEventListener('click', action);
    return node;
  }
  function wordmark(variant) {
    const image = element('img', 'ata-gate-wordmark');
    image.src = `assets/brand/ata-wordmark-${variant}.png`;
    image.alt = 'Ata';
    image.draggable = false;
    return image;
  }
  // The Keychain's own strong-password generator on the Mac (SecCreateSharedWebCredentialPassword);
  // in a browser, a password in the same xxxxxx-xxxxxx-xxxxxx shape from the system's random source.
  function fallbackPassword() {
    const lower = 'abcdefghijkmnopqrstuvwxyz', upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ', digits = '23456789';
    const random = new Uint32Array(20);
    root.crypto.getRandomValues(random);
    const chars = Array.from({ length: 18 }, (_, index) => lower[random[index] % lower.length]);
    const upperAt = random[18] % 18, digitAt = (upperAt + 1 + random[19] % 17) % 18;
    chars[upperAt] = upper[random[upperAt] % upper.length];
    chars[digitAt] = digits[random[digitAt] % digits.length];
    return [chars.slice(0, 6), chars.slice(6, 12), chars.slice(12)].map((group) => group.join('')).join('-');
  }
  async function strongPassword(desktop) {
    if (desktop?.send) {
      try {
        const reply = await desktop.send({ action: 'generatePassword' });
        if (reply?.ok && typeof reply.password === 'string' && reply.password.length >= 12) return { password: reply.password, keychain: true };
      } catch {}
    }
    return { password: fallbackPassword(), keychain: false };
  }
  function masked(email) {
    const [name, domain] = text(email).split('@');
    if (!domain) return text(email);
    return `${name.slice(0, 2)}***@${domain}`;
  }

  // The tab and the panel are one piece of glass. Its outline is the panel's top edge with a bump (the tab) rising
  // out of it over the active column. The bump is anchored to the sheet's outer side, so the sheet's top corners are
  // never left open: a concave fillet joins the bump's inner side to the edge, and when the bump is gone the sheet's
  // own corner takes over with the same radius. Switching tabs moves the bumps straight up and down, never
  // sideways: the old tab sinks back into the panel while the new one rises out of it like a drop, widening from a
  // small dome and overshooting slightly. SHEET_HEAD is the headroom above the sheet for that overshoot (the same
  // 6px as .ata-gate-glass in the CSS).
  const SHEET_TAB = 44, SHEET_RADIUS = 18, SHEET_NOTCH = 14, SHEET_CHROME = 30, SHEET_HEAD = 6, BUMP_MIN_HEIGHT = .3, DOME_START = .62;
  const SINK_MS = 260, RISE_LAG_MS = 90, RISE_MS = 420, SETTLE_MS = 340, RISE_OVERSHOOT = 1.2, GHOST_MS = 140;
  function sheetPath(width, height, bumps) {
    const num = (value) => Math.round(value * 100) / 100;
    const at = (x, y) => `${num(x)} ${num(y + SHEET_HEAD)}`;
    const line = (x, y) => `L${at(x, y)}`;
    const arc = (radius, x, y, sweep) => radius > .01 ? `A${num(radius)} ${num(radius)} 0 0 ${sweep} ${at(x, y)}` : line(x, y);
    const T = SHEET_TAB, R = SHEET_RADIUS;
    const live = bumps.filter((bump) => bump.h > BUMP_MIN_HEIGHT && bump.r - bump.l > 1).sort((one, two) => one.l - two.l);
    const parts = [];
    if (!live.length) {
      parts.push(`M${at(0, T + R)}`, arc(R, R, T, 1), line(width - R, T), arc(R, width, T + R, 1));
    } else {
      live.forEach((bump, index) => {
        const top = T - bump.h, wide = bump.r - bump.l, last = index === live.length - 1;
        const flushLeft = index === 0 && bump.l < 1, flushRight = last && bump.r > width - 1;
        const before = index ? live[index - 1].r : 0, after = last ? width : live[index + 1].l;
        const room = Math.min(SHEET_NOTCH, bump.h * .4);
        const fillLeft = flushLeft ? 0 : Math.min(room, (bump.l - before) / 2), fillRight = flushRight ? 0 : Math.min(room, (after - bump.r) / 2);
        const inner = Math.min(R, wide / 2, Math.max(0, bump.h - Math.max(fillLeft, fillRight)));
        // A corner on the sheet's own side keeps the sheet's radius whatever the bump's height.
        const cornerLeft = flushLeft ? Math.min(R, wide / 2) : inner, cornerRight = flushRight ? Math.min(R, wide / 2) : inner;
        if (flushLeft) {
          parts.push(`M${at(0, top + cornerLeft)}`);
        } else {
          if (!index) {
            const panelLeft = Math.min(R, Math.max(0, bump.l - fillLeft));
            parts.push(`M${at(0, T + panelLeft)}`, arc(panelLeft, panelLeft, T, 1));
          }
          parts.push(line(bump.l - fillLeft, T), arc(fillLeft, bump.l, T - fillLeft, 0), line(bump.l, top + cornerLeft));
        }
        parts.push(arc(cornerLeft, bump.l + cornerLeft, top, 1), line(bump.r - cornerRight, top), arc(cornerRight, bump.r, top + cornerRight, 1));
        if (!flushRight) {
          parts.push(line(bump.r, T - fillRight), arc(fillRight, bump.r + fillRight, T, 0));
          if (last) {
            const panelRight = Math.min(R, Math.max(0, width - bump.r - fillRight));
            parts.push(line(width - panelRight, T), arc(panelRight, width, T + panelRight, 1));
          }
        }
      });
    }
    parts.push(line(width, height - R), arc(R, width - R, height, 1), line(R, height), arc(R, 0, height - R, 1), 'Z');
    return parts.join('');
  }
  function createSheetGlass(sheet, card, reduced) {
    const svg = (name, attributes = {}) => {
      const node = document.createElementNS(ns, name);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      return node;
    };
    const glass = element('div', 'ata-gate-glass');
    glass.setAttribute('aria-hidden', 'true');
    // The shadow is one filter on the outline: blur, move down 6px, then cut away the outline's own inside, so it
    // never dirties the glass. (A mask around a blurred shape renders as a hard rectangle in WebKit.)
    const blur = svg('filter', { id: 'ataGateSheetShadow', x: '-25%', y: '-25%', width: '150%', height: '160%' });
    blur.append(
      svg('feGaussianBlur', { in: 'SourceAlpha', stdDeviation: '10', result: 'soft' }),
      svg('feOffset', { in: 'soft', dy: '6', result: 'low' }),
      svg('feComposite', { in: 'low', in2: 'SourceAlpha', operator: 'out', result: 'outside' }),
      svg('feFlood', { 'flood-color': 'rgb(61, 51, 102)', 'flood-opacity': '.09', result: 'ink' }),
      svg('feComposite', { in: 'ink', in2: 'outside', operator: 'in' })
    );
    const cast = svg('path', { fill: '#000', filter: 'url(#ataGateSheetShadow)' });
    const defs = svg('defs');
    defs.append(blur);
    const shadow = svg('svg', { class: 'ata-gate-sheet-shadow', 'aria-hidden': 'true' });
    shadow.append(defs, cast);
    const rim = svg('path', { fill: 'none', stroke: 'rgba(255, 255, 255, .6)', 'stroke-width': '1' });
    const edge = svg('svg', { class: 'ata-gate-sheet-edge', 'aria-hidden': 'true' });
    edge.append(rim);

    // A state is the panel's height and, per tab column, how far its bump has risen (h) and how wide it is (s).
    let state = null, columns = [], frame = 0, animating = false, chrome = SHEET_CHROME, observer = null;
    const measure = () => [...sheet.querySelectorAll('.ata-gate-tab')].map((tab) => ({
      key: tab.id.replace('ataGateTab-', ''), l: tab.offsetLeft, r: tab.offsetLeft + tab.offsetWidth, on: tab.getAttribute('aria-selected') === 'true'
    }));
    const natural = () => ({
      h: sheet.offsetHeight,
      lift: Object.fromEntries(columns.map((column) => [column.key, column.on ? { h: SHEET_TAB, s: 1 } : { h: 0, s: DOME_START }]))
    });
    function draw(next) {
      const width = sheet.clientWidth;
      if (!width || !columns.length) return;
      state = next;
      const bumps = columns.map((column, index) => {
        const lift = next.lift[column.key] || { h: 0, s: DOME_START }, wide = (column.r - column.l) * lift.s;
        // Anchored to the outer side: the first column to the left edge, the last one to the right edge.
        return index === 0 ? { l: 0, r: wide, h: lift.h } : { l: width - wide, r: width, h: lift.h };
      });
      const d = sheetPath(width, next.h, bumps);
      glass.style.clipPath = `path('${d}')`;
      glass.style.setProperty('-webkit-clip-path', `path('${d}')`);
      for (const node of [cast, rim]) node.setAttribute('d', d);
      glass.dataset.tab = `${bumps.map((bump) => `${bump.l.toFixed(1)},${bump.r.toFixed(1)},${bump.h.toFixed(1)}`).join(' ')} ${next.h.toFixed(1)}`;
      // While the panel is between two heights the glass box and the card follow it, so nothing is cut off.
      glass.style.height = animating ? `${Math.max(next.h, sheet.offsetHeight) + SHEET_HEAD}px` : '';
      card.style.height = animating ? `${next.h + chrome}px` : '';
    }
    function settle() {
      animating = false;
      draw(natural());
    }
    const clamp = (t) => Math.min(1, Math.max(0, t));
    const mix = (from, to, progress) => from + (to - from) * progress;
    const easeOut = (t) => 1 - Math.pow(1 - clamp(t), 3);
    const easeInOut = (t) => { const x = clamp(t); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
    const easeBack = (t) => { const x = clamp(t) - 1; return 1 + (RISE_OVERSHOOT + 1) * x * x * x + RISE_OVERSHOOT * x * x; };
    function run(from, to) {
      cancelAnimationFrame(frame);
      if (!from || reduced || !sheet.clientWidth) { settle(); return; }
      animating = true;
      const began = performance.now();
      const step = (time) => {
        const elapsed = time - began;
        if (elapsed >= Math.max(SINK_MS, RISE_LAG_MS + RISE_MS)) { settle(); return; }
        const lift = {};
        for (const [key, end] of Object.entries(to.lift)) {
          const start = from.lift[key] || { h: 0, s: DOME_START };
          if (end.h > start.h) {
            // Rises out of the surface: a small dome that widens fast, with a little overshoot in height.
            const progress = (elapsed - RISE_LAG_MS) / RISE_MS;
            lift[key] = { h: mix(start.h, end.h, easeBack(progress)), s: mix(start.s, end.s, easeOut(progress * 1.7)) };
          } else {
            // Sinks back in at full width, so the sheet's corner is never left open.
            lift[key] = { h: mix(start.h, end.h, easeInOut(elapsed / SINK_MS)), s: start.s };
          }
        }
        draw({ h: mix(from.h, to.h, easeOut(elapsed / SETTLE_MS)), lift });
        frame = requestAnimationFrame(step);
      };
      draw(from);
      frame = requestAnimationFrame(step);
    }
    return {
      nodes: [shadow, glass, edge],
      start() {
        chrome = card.offsetHeight - sheet.offsetHeight || SHEET_CHROME;
        columns = measure();
        observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { columns = measure(); if (!animating) draw(natural()); }) : null;
        observer?.observe(sheet);
        settle();
      },
      // The panel changed under the same sheet: carry the outline from where it is to the new tab and height.
      retarget() {
        columns = measure();
        run(state, natural());
      },
      destroy() { cancelAnimationFrame(frame); observer?.disconnect(); animating = false; }
    };
  }

  function mount(controller, options = {}) {
    const first = controller.getStatus();
    // Without a cloud project the app stays a local notebook: no cover and no gate.
    if (!first.configured || typeof document === 'undefined') return { isLocked: () => false, started() {}, destroy() {} };
    const desktop = options.desktop || null;
    const readableError = options.readableError || root.ATACloudUI?.readableError || ((error) => text(error?.message || error));
    const reduced = !!root.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const splashMs = Number.isFinite(options.splashMs) ? options.splashMs : reduced ? REDUCED_SPLASH_MS : SPLASH_MS;
    let snapshot = first, phase = 'splash', screen = 'signup', method = 'email', verifyType = 'signup';
    let email = '', busy = false, ready = false, waited = false, skipped = false, destroyed = false;
    let hadAccount = !!first.user, resetDeferred = false, locked = isLocked(first);
    let resendLeft = 0, resendTimer = null, importFor = null, toastTimer = null, splashTimer = null;
    let feedback = null, primary = null;
    let sheetGlass = null;
    const held = new Map();

    const gate = element('div', 'ata-gate');
    gate.id = 'ataGate';
    gate.dataset.phase = 'splash';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.setAttribute('aria-label', '登录 ATA');
    const background = element('div', 'ata-gate-bg');
    background.setAttribute('aria-hidden', 'true');
    const clock = typeof options.now === 'function' ? options.now : () => new Date();
    background.style.setProperty('--gate-day', `${DAY_SECONDS}s`);
    const startDay = () => background.style.setProperty('--gate-delay', `${(-dayPhase(clock()) * DAY_SECONDS).toFixed(2)}s`);
    startDay();
    const sparks = Array.from({ length: 4 }, () => element('i', 'ata-gate-spark'));
    const stars = Array.from({ length: 5 }, () => element('i', 'ata-gate-star'));
    // Every star rides a moving light and lights up somewhere inside it: two follow the sun along its path, one follows
    // each soft glow (the riders reuse the glow's classes, so they sit and drift exactly like it, minus blur and fill).
    const sunBody = element('i', 'ata-gate-sunbody');
    const riders = ['cool', 'violet', 'rose'].map((name) => element('i', `ata-gate-glow ata-gate-glow--${name} is-rider`));
    [sunBody, sunBody, ...riders].forEach((host, index) => host.append(stars[index]));
    background.append(element('i', 'ata-gate-glow ata-gate-glow--violet'), element('i', 'ata-gate-glow ata-gate-glow--cool'), element('i', 'ata-gate-glow ata-gate-glow--rose'),
      element('i', 'ata-gate-halo'), element('i', 'ata-gate-sun'), element('i', 'ata-gate-sunset'), element('i', 'ata-gate-dim'), ...sparks, sunBody, ...riders);
    const splash = element('div', 'ata-gate-splash');
    splash.append(wordmark('white'), element('p', 'ata-gate-tagline', '日程与笔记'));
    const stage = element('div', 'ata-gate-stage');
    const offline = element('p', 'ata-gate-offline', '现在没有联网。注册和登录需要联网。');
    offline.setAttribute('role', 'status');
    offline.hidden = root.navigator?.onLine !== false;
    // Part of the stage's column (see the CSS), so it never covers the form in a short window.
    const footer = () => {
      const foot = element('footer', 'ata-gate-foot');
      foot.append(wordmark('dark'), element('span', '', '日程与记录'));
      return foot;
    };
    const env = element('span', 'ata-gate-env', '开发测试环境');
    env.hidden = first.environment === 'production';
    gate.append(background, splash, stage, offline, env);

    const importLayer = element('div', 'ata-import');
    importLayer.id = 'ataImportPrompt';
    importLayer.hidden = true;
    const importDialog = element('section', 'ata-import-dialog');
    importDialog.setAttribute('role', 'dialog');
    importDialog.setAttribute('aria-modal', 'true');
    importDialog.setAttribute('aria-labelledby', 'ataImportTitle');
    importLayer.append(importDialog);

    const toast = element('div', 'ata-gate-toast');
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.hidden = true;
    document.body.append(gate, importLayer, toast);

    function isLocked(status) { return !!(status.configured && !status.user && !status.cacheRecovery); }
    // While the gate or the import prompt is up, everything else in the window is out of reach.
    function holdBackground(on) {
      for (const node of document.body.children) {
        if (node === gate || node === importLayer || node === toast) continue;
        if (on && !held.has(node)) { held.set(node, node.inert); node.inert = true; }
        else if (on) node.inert = true;
        else if (!on && held.has(node)) { node.inert = held.get(node); held.delete(node); }
      }
    }
    function setFeedback(message, isError = false) {
      if (!feedback) return;
      feedback.textContent = text(message);
      feedback.hidden = !message;
      feedback.classList.toggle('is-error', !!isError);
      feedback.setAttribute('role', isError ? 'alert' : 'status');
    }
    function setBusy(value) {
      busy = value;
      stage.setAttribute('aria-busy', String(value));
      stage.querySelectorAll('button, input').forEach((node) => { node.disabled = value; });
    }
    function errorText(error) {
      const message = text(error?.message || error);
      if (root.navigator?.onLine === false || /network|failed to fetch|load failed|offline|internetdisconnected/i.test(message)) return OFFLINE;
      return readableError(error);
    }
    // The screen is free again before the follow-up runs, so a success may move to the next screen.
    async function run(action, onSuccess) {
      if (busy) return;
      setFeedback('正在处理…');
      setBusy(true);
      let result, failure = null;
      try { result = await action(); } catch (error) { failure = error || Error('操作未完成，请稍后重试。'); }
      if (destroyed) return;
      setBusy(false);
      stage.querySelector('#ataGateCode')?.dispatchEvent(new Event('input'));
      paintResend();
      if (!failure) { setFeedback(''); onSuccess?.(result); return; }
      if (screen === 'signin' && (failure.code === 'email_not_confirmed' || /email not confirmed/i.test(text(failure.message)))) {
        verifyType = 'signup';
        go('verify');
        setFeedback('邮箱还没有验证，请输入邮件里的验证码。', true);
      } else setFeedback(errorText(failure), true);
    }

    // ---- specks: faint, random, a few at a time ------------------------------------------
    const sparkTimers = new Set();
    function lightSpark(spark) {
      if (destroyed || reduced) return;
      spark.classList.remove('is-lit');
      spark.style.left = `${8 + Math.random() * 84}%`;
      spark.style.top = `${8 + Math.random() * 84}%`;
      spark.style.setProperty('--spark-dur', `${(2.8 + Math.random() * 2.6).toFixed(2)}s`);
      void spark.offsetWidth;
      spark.classList.add('is-lit');
    }
    // Five light dots blink inside the light they ride (the spot is a share of that light's box, so they travel with it).
    // They look and move like the four specks above: warm white, faint, never coloured.
    function lightStar(star) {
      if (destroyed || reduced) return;
      star.classList.remove('is-lit');
      star.style.left = `${12 + Math.random() * 76}%`;
      star.style.top = `${12 + Math.random() * 76}%`;
      star.style.setProperty('--spark-dur', `${(2.8 + Math.random() * 2.6).toFixed(2)}s`);
      void star.offsetWidth;
      star.classList.add('is-lit');
    }
    // Each one rests a random while after it fades, then lights somewhere else.
    function keepLighting(nodes, light, { first, spread, rest, extra }) {
      nodes.forEach((node, index) => {
        node.addEventListener('animationend', () => {
          const timer = setTimeout(() => { sparkTimers.delete(timer); light(node); }, rest + Math.random() * extra);
          sparkTimers.add(timer);
        });
        const start = setTimeout(() => { sparkTimers.delete(start); light(node); }, first + index * spread + Math.random() * spread);
        sparkTimers.add(start);
      });
    }
    keepLighting(sparks, lightSpark, { first: 300, spread: 900, rest: 400, extra: 2600 });
    keepLighting(stars, lightStar, { first: 200, spread: 650, rest: 300, extra: 2200 });

    // ---- fields -------------------------------------------------------------------------
    function inputBox(input, extra) {
      const box = element('div', 'ata-gate-input');
      box.append(input);
      if (extra) box.append(extra);
      return box;
    }
    function textInput(id, type, placeholder, autocomplete) {
      const input = element('input');
      input.id = id; input.type = type; input.placeholder = placeholder; input.autocomplete = autocomplete;
      input.setAttribute('aria-label', placeholder);
      input.spellcheck = false;
      return input;
    }
    function emailField() {
      const input = textInput('ataGateEmail', 'email', '邮箱', screen === 'signin' ? 'username' : 'email');
      input.maxLength = 254; input.autocapitalize = 'none'; input.value = email;
      return inputBox(input);
    }
    function phoneField() {
      const row = element('div', 'ata-gate-phone');
      const code = element('span', 'ata-gate-input ata-gate-cc');
      code.append(element('span', '', '+86'), icon('chevronDown', 12));
      code.setAttribute('aria-label', '国家和地区代码 +86');
      const input = textInput('ataGatePhone', 'tel', '手机号', 'tel-national');
      input.inputMode = 'numeric'; input.maxLength = 11;
      row.append(code, inputBox(input));
      return row;
    }
    function passwordField(id, placeholder, autocomplete) {
      const input = textInput(id, 'password', placeholder, autocomplete);
      input.maxLength = 128;
      if (autocomplete === 'new-password') { input.minLength = 8; input.setAttribute('passwordrules', 'minlength: 8; required: lower; required: upper; required: digit;'); }
      const toggle = button('', null, 'ata-gate-eye');
      const show = (visible) => {
        input.type = visible ? 'text' : 'password';
        toggle.replaceChildren(icon(visible ? 'eyeOff' : 'eye'));
        toggle.setAttribute('aria-label', visible ? `隐藏${placeholder}` : `显示${placeholder}`);
        toggle.setAttribute('aria-pressed', String(visible));
      };
      toggle.addEventListener('click', () => show(input.type === 'password'));
      show(false);
      return { input, box: inputBox(input, toggle), show };
    }
    // A new password offers the Keychain's strong password as soon as the field is touched.
    function keychainHint(password, confirmation) {
      const hint = element('div', 'ata-gate-keychain');
      hint.hidden = true;
      const label = element('span', '', '可用钥匙串生成强密码');
      const generate = button('生成', async () => {
        const { password: value, keychain } = await strongPassword(desktop);
        if (destroyed) return;
        password.input.value = value; password.show(true);
        if (confirmation) { confirmation.input.value = value; confirmation.show(true); }
        label.textContent = keychain ? '已用钥匙串生成强密码并填好，请记下或存进密码管理器。' : '已生成强密码并填好，请记下或存进密码管理器。';
        generate.hidden = true;
      }, 'ata-gate-keychain-action');
      hint.append(label, generate);
      password.input.addEventListener('focus', () => { hint.hidden = false; });
      return hint;
    }
    function legal(lead) {
      const line = element('p', 'ata-gate-legal');
      line.append(document.createTextNode(lead), element('span', 'ata-gate-term', '《用户协议》'), document.createTextNode('和'), element('span', 'ata-gate-term', '《隐私政策》'));
      return line;
    }
    function divider() {
      const line = element('div', 'ata-gate-or');
      line.setAttribute('role', 'separator');
      line.append(element('span', '', '或'));
      return line;
    }
    function feedbackLine() {
      feedback = element('p', 'ata-gate-feedback');
      feedback.id = 'ataGateFeedback';
      feedback.setAttribute('aria-live', 'polite');
      feedback.hidden = true;
      return feedback;
    }
    function primaryButton(label, type = 'submit') {
      primary = element('button', 'ata-gate-primary', label);
      primary.type = type;
      return primary;
    }

    // ---- screens ------------------------------------------------------------------------
    function go(next) {
      if (busy) return;
      const typed = stage.querySelector('#ataGateEmail')?.value.trim();
      if (typed) email = typed;
      const onTabs = (name) => name === 'signup' || name === 'signin';
      // Between 注册 and 登录 (or after 改用手机号 / 邮箱) the card, the tabs and the glass stay; only the form is swapped.
      const staying = !!sheetGlass && onTabs(screen) && onTabs(next);
      screen = next;
      if (next !== 'verify') stopResend();
      render(staying);
      (stage.querySelector('.ata-gate-panel:not(.is-leaving) input:not([disabled])') || stage.querySelector('input:not([disabled])'))?.focus();
    }
    function render(staying = false) {
      feedback = null; primary = null;
      gate.dataset.screen = screen;
      if (screen !== 'signup' && screen !== 'signin') { sheetGlass?.destroy(); sheetGlass = null; }
      if (screen === 'signup' || screen === 'signin') renderAccount(screen, staying);
      else if (screen === 'verify') renderVerify();
      else if (screen === 'recover') renderRecover();
      else renderReset();
      if (snapshot.error && isLocked(snapshot) && (screen === 'signin' || screen === 'signup')) setFeedback(readableError(snapshot.error), true);
    }
    function renderAccount(tab, staying = false) {
      const kept = staying ? stage.querySelector('.ata-gate-sheet') : null;
      const title = kept ? stage.querySelector('.ata-gate-title') : element('h1', 'ata-gate-title');
      title.textContent = tab === 'signup' ? '人类，欢迎你的来到！' : 'Hi，欢迎回来！';
      const card = kept ? kept.parentElement : element('div', 'ata-gate-card');
      const sheet = kept || element('div', 'ata-gate-sheet');
      const tabs = kept ? kept.querySelector('.ata-gate-tabs') : element('div', 'ata-gate-tabs');
      tabs.dataset.active = tab;
      if (!kept) {
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', '注册或登录');
        [['signup', '注册'], ['signin', '登录']].forEach(([value, label]) => {
          const node = button(label, () => { if (screen !== value) go(value); }, 'ata-gate-tab');
          node.id = `ataGateTab-${value}`;
          node.setAttribute('role', 'tab');
          node.setAttribute('aria-controls', 'ataGatePanel');
          node.addEventListener('keydown', (event) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            go(value === 'signup' ? 'signin' : 'signup');
            stage.querySelector('.ata-gate-tab[aria-selected="true"]')?.focus();
          });
          tabs.append(node);
        });
      }
      // The tabs are kept, so their labels change colour on their own while the glass moves.
      tabs.querySelectorAll('.ata-gate-tab').forEach((node) => {
        const on = node.id === `ataGateTab-${tab}`;
        node.setAttribute('aria-selected', String(on));
        node.classList.toggle('is-on', on);
        node.tabIndex = on ? 0 : -1;
      });
      const form = element('form', 'ata-gate-panel');
      form.id = 'ataGatePanel';
      form.noValidate = true;
      form.setAttribute('role', 'tabpanel');
      form.setAttribute('aria-labelledby', `ataGateTab-${tab}`);
      const fields = element('div', 'ata-gate-fields');
      fields.append(method === 'email' ? emailField() : phoneField());
      const password = passwordField('ataGatePassword', tab === 'signup' ? '设置密码' : '密码', tab === 'signup' ? 'new-password' : 'current-password');
      fields.append(password.box);
      let confirmation = null;
      if (tab === 'signup') {
        confirmation = passwordField('ataGateConfirmation', '确认密码', 'new-password');
        fields.append(keychainHint(password, confirmation), confirmation.box);
      } else {
        const forgot = element('div', 'ata-gate-forgot');
        forgot.append(button('忘记密码？', () => go('recover'), 'ata-gate-link'));
        fields.append(forgot);
      }
      const other = method === 'email' ? 'phone' : 'email';
      const switchLabel = `改用${other === 'phone' ? '手机号' : '邮箱'}${tab === 'signup' ? '注册' : '登录'}`;
      const switcher = button('', () => { if (busy) return; method = other; go(tab); }, 'ata-gate-outline');
      switcher.append(icon(other === 'phone' ? 'phone' : 'mail'), element('span', '', switchLabel));
      form.append(fields, feedbackLine(), primaryButton(tab === 'signup' ? '创建账号' : '登录'));
      if (tab === 'signup') form.append(legal('注册即表示你同意'));
      form.append(divider(), switcher);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (busy) return;
        if (method === 'phone') { setFeedback(PHONE_PENDING, true); return; }
        const emailInput = form.querySelector('#ataGateEmail');
        const value = emailInput.value.trim();
        if (!value || !emailInput.checkValidity()) { setFeedback('请填写有效的邮箱。', true); emailInput.focus(); return; }
        const secret = password.input.value;
        if (!secret) { setFeedback('请填写密码。', true); password.input.focus(); return; }
        if (tab === 'signup' && secret.length < 8) { setFeedback('密码至少需要 8 位。', true); password.input.focus(); return; }
        if (confirmation && secret !== confirmation.input.value) { setFeedback('两次输入的密码不一致，请重新输入。', true); confirmation.input.focus(); return; }
        email = value;
        run(() => tab === 'signup' ? controller.signUp(email, secret) : controller.signIn(email, secret), (result) => {
          password.input.value = '';
          if (confirmation) confirmation.input.value = '';
          if (tab === 'signup' && result?.alreadyRegistered) {
            // The server sends no code to an address that already has an account: say so and go to 登录.
            go('signin');
            setFeedback('这个邮箱已经注册过了，不会再发验证码，请直接登录。忘了密码可以点「忘记密码？」找回。');
            stage.querySelector('#ataGatePassword')?.focus();
            return;
          }
          if (tab === 'signup' && !controller.getStatus().user) {
            verifyType = 'signup';
            go('verify');
            startResend();
            setFeedback('注册请求已受理，请查看邮箱里的验证码。');
          }
        });
      });
      if (kept) {
        // The old form stays as a ghost that fades out while the new one fades in, so the card is never empty.
        const old = sheet.querySelector(':scope > .ata-gate-panel:not(.is-leaving)');
        if (old) {
          if (reduced) old.remove();
          else {
            old.removeAttribute('id');
            old.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
            old.setAttribute('aria-hidden', 'true');
            old.inert = true;
            old.classList.add('is-leaving');
            old.addEventListener('animationend', () => old.remove(), { once: true });
            setTimeout(() => old.remove(), GHOST_MS * 2);
          }
        }
        if (!reduced) { form.classList.add('is-entering'); title.classList.remove('is-swapped'); void title.offsetWidth; title.classList.add('is-swapped'); }
        sheet.append(form);
        sheetGlass.retarget();
        return;
      }
      sheetGlass?.destroy();
      sheetGlass = createSheetGlass(sheet, card, reduced);
      sheet.append(...sheetGlass.nodes, tabs, form);
      card.append(sheet);
      stage.replaceChildren(title, card, footer());
      sheetGlass.start();
    }
    function soloCard(title, description, backLabel, onBack) {
      const card = element('div', 'ata-gate-card ata-gate-card--solo');
      const panel = element('form', 'ata-gate-panel ata-gate-panel--solo');
      panel.noValidate = true;
      if (backLabel) {
        const back = button('', onBack, 'ata-gate-back');
        back.append(icon('chevronLeft', 12), element('span', '', backLabel));
        panel.append(back);
      }
      const heading = element('h2', 'ata-gate-solo-title', title);
      heading.id = 'ataGateSoloTitle';
      panel.setAttribute('aria-labelledby', heading.id);
      panel.append(heading);
      if (description) panel.append(element('p', 'ata-gate-solo-text', description));
      card.append(panel);
      stage.replaceChildren(card, footer());
      return panel;
    }
    function renderVerify() {
      const recovery = verifyType === 'recovery';
      const panel = soloCard('输入验证码', `验证码已发送到 ${masked(email) || '你的邮箱'}`, '返回修改', () => go(recovery ? 'recover' : 'signup'));
      // One real field under six boxes: digits fill the boxes; an older mail's verification link can be pasted whole.
      const code = element('label', 'ata-gate-code');
      const input = textInput('ataGateCode', 'text', '验证码', 'one-time-code');
      input.maxLength = 4096; input.autocapitalize = 'none'; input.inputMode = 'numeric';
      const boxes = element('span', 'ata-gate-code-boxes');
      boxes.setAttribute('aria-hidden', 'true');
      const link = element('span', 'ata-gate-code-link', '已粘贴验证链接');
      link.hidden = true;
      const paint = () => {
        const value = input.value.trim(), isLink = /^https?:\/\//i.test(value);
        if (!isLink) { const digits = value.replace(/\D/g, '').slice(0, CODE_MAX); if (digits !== input.value) input.value = digits; }
        const digits = isLink ? '' : input.value;
        const count = Math.max(CODE_BOXES, digits.length);
        boxes.replaceChildren(...Array.from({ length: count }, (_, index) => {
          const box = element('span', 'ata-gate-code-box', digits[index] || '');
          if (index === Math.min(digits.length, count - 1) && document.activeElement === input && !isLink) box.classList.add('is-active');
          return box;
        }));
        boxes.hidden = isLink; link.hidden = !isLink;
        if (primary) primary.disabled = busy || !(isLink || digits.length >= CODE_MIN);
      };
      ['input', 'focus', 'blur'].forEach((type) => input.addEventListener(type, paint));
      code.append(input, boxes, link);
      const resend = element('p', 'ata-gate-resend');
      const again = button('', () => {
        if (resendLeft > 0 || busy) return;
        run(() => recovery ? controller.recover(email) : controller.resendSignup(email), () => { startResend(); setFeedback('已重新发送，请查看最新的一封邮件。'); });
      }, 'ata-gate-resend-action');
      again.id = 'ataGateResend';
      resend.append(element('span', '', '没收到？'), again);
      panel.append(code, resend, feedbackLine(), primaryButton(recovery ? '验证身份' : '验证并进入'), element('p', 'ata-gate-tip', '检查邮箱拼写，或看看垃圾邮件箱。已经注册过的邮箱不会再发验证码，请回去直接登录。'));
      panel.addEventListener('submit', (event) => {
        event.preventDefault();
        const token = input.value.trim();
        if (busy || !token) return;
        input.value = '';
        paint();
        run(() => controller.verify(email, token, recovery ? 'recovery' : 'signup'), () => {
          if (recovery) { resetDeferred = false; snapshot = controller.getStatus(); go('reset'); setFeedback('身份已验证，请设置新密码。'); }
        });
      });
      paintResend();
      paint();
    }
    function renderRecover() {
      const panel = soloCard('找回密码', '人类，请填写注册邮箱，我们会发一封带验证码的邮件给你。', '返回登录', () => go('signin'));
      const fields = element('div', 'ata-gate-fields');
      fields.append(emailField());
      panel.append(fields, feedbackLine(), primaryButton('发送验证码'));
      panel.addEventListener('submit', (event) => {
        event.preventDefault();
        if (busy) return;
        const input = panel.querySelector('#ataGateEmail'), value = input.value.trim();
        if (!value || !input.checkValidity()) { setFeedback('请填写有效的邮箱。', true); input.focus(); return; }
        email = value;
        run(() => controller.recover(email), () => {
          verifyType = 'recovery';
          go('verify');
          startResend();
          setFeedback('如果这个邮箱注册过 ATA，验证码已经在路上了。');
        });
      });
    }
    function renderReset() {
      const panel = soloCard('设置新密码', '验证通过。保存新密码后，同步会继续。');
      const fields = element('div', 'ata-gate-fields');
      const password = passwordField('ataGatePassword', '新密码', 'new-password');
      const confirmation = passwordField('ataGateConfirmation', '确认新密码', 'new-password');
      fields.append(password.box, keychainHint(password, confirmation), confirmation.box);
      const later = button('稍后设置', () => { if (busy) return; resetDeferred = true; evaluate(); }, 'ata-gate-link ata-gate-later');
      panel.append(fields, feedbackLine(), primaryButton('保存新密码'), later);
      panel.addEventListener('submit', (event) => {
        event.preventDefault();
        if (busy) return;
        const secret = password.input.value;
        if (secret.length < 8) { setFeedback('密码至少需要 8 位。', true); password.input.focus(); return; }
        if (secret !== confirmation.input.value) { setFeedback('两次输入的密码不一致，请重新输入。', true); confirmation.input.focus(); return; }
        run(() => controller.updatePassword(secret), () => { password.input.value = ''; confirmation.input.value = ''; });
      });
    }
    function startResend() {
      stopResend();
      resendLeft = RESEND_SECONDS;
      paintResend();
      resendTimer = setInterval(() => {
        resendLeft = Math.max(0, resendLeft - 1);
        paintResend();
        if (!resendLeft) stopResend();
      }, 1000);
    }
    function stopResend() { clearInterval(resendTimer); resendTimer = null; if (screen !== 'verify') resendLeft = 0; }
    function paintResend() {
      const again = stage.querySelector('#ataGateResend');
      if (!again) return;
      again.textContent = resendLeft > 0 ? `重新发送（${resendLeft} 秒）` : '重新发送';
      again.disabled = busy || resendLeft > 0;
    }

    // ---- phases -------------------------------------------------------------------------
    function show() {
      phase = 'auth';
      // Coming back after a sign-out, the light starts from the clock again (the hidden gate has no light to jump).
      if (gate.hidden) startDay();
      gate.hidden = false;
      gate.classList.remove('is-leaving');
      gate.dataset.phase = 'auth';
      holdBackground(true);
      render();
      requestAnimationFrame(() => stage.querySelector('input:not([disabled])')?.focus());
    }
    function hide() {
      phase = 'hidden';
      stopResend();
      gate.dataset.phase = 'hidden';
      gate.classList.add('is-leaving');
      const done = () => { if (phase === 'hidden') { gate.hidden = true; stage.replaceChildren(); } };
      if (reduced) done(); else setTimeout(done, 360);
      if (importLayer.hidden) holdBackground(false);
      maybeImport();
    }
    function finishSplash() {
      if (phase !== 'splash' || !ready || !(waited || skipped)) return;
      gate.removeEventListener('pointerdown', skip);
      document.removeEventListener('keydown', skip, true);
      phase = 'deciding';
      evaluate();
    }
    function skip() { skipped = true; finishSplash(); }
    function evaluate() {
      if (destroyed) return;
      snapshot = controller.getStatus();
      if (snapshot.user) hadAccount = true;
      if (!snapshot.recoveryPending) resetDeferred = false;
      const nowLocked = isLocked(snapshot);
      if (nowLocked !== locked) { locked = nowLocked; options.onLockChange?.(locked); }
      if (phase === 'splash') return;
      const wantsReset = !!(snapshot.user && snapshot.recoveryPending && !resetDeferred);
      if (locked || wantsReset) {
        if (phase !== 'auth') { screen = wantsReset ? 'reset' : hadAccount ? 'signin' : 'signup'; show(); }
        else if (wantsReset && screen !== 'reset') go('reset');
        else if (locked && screen === 'reset') go('signin');
      } else if (phase !== 'hidden') hide();
      else maybeImport();
    }

    // ---- records written before signing in (A6) ------------------------------------------
    function maybeImport() {
      if (phase !== 'hidden' || !snapshot.user || !snapshot.migrationAvailable || !importLayer.hidden || importFor === snapshot.user.id) return;
      importFor = snapshot.user.id;
      openImport();
    }
    function openImport() {
      const count = controller.legacyCount?.() || 0;
      const status = element('p', 'ata-gate-feedback');
      status.hidden = true;
      status.setAttribute('aria-live', 'polite');
      const title = element('h2', 'ata-import-title', '要导入之前的记录吗？');
      title.id = 'ataImportTitle';
      const lead = element('p', 'ata-import-text', `这台 Mac 上有${count ? ` ${count} 条` : '一些'}登录之前写下的记录。导入后，它们会归到当前账号。`);
      const act = (action, done) => async () => {
        if (busy) return;
        busy = true;
        importDialog.querySelectorAll('button').forEach((node) => { node.disabled = true; });
        status.hidden = true;
        try { const result = await action(); if (!destroyed) { closeImport(); done?.(result); } }
        catch (error) { if (!destroyed) { status.textContent = errorText(error); status.hidden = false; status.classList.add('is-error'); } }
        finally { busy = false; importDialog.querySelectorAll('button').forEach((node) => { node.disabled = false; }); }
      };
      const take = element('button', 'ata-gate-primary', '导入');
      take.type = 'button';
      take.addEventListener('click', act(() => controller.migrateLegacy(), () => showToast('旧记录已导入当前账号。')));
      const later = button('', act(() => controller.skipMigration()), 'ata-import-later');
      later.append(element('strong', '', '稍后导入'), element('span', '', '先留着，之后在「账户与云同步」里导入'));
      const drop = button('不需要，删除这批记录（可撤销）', act(() => controller.discardLegacy(), (raw) => {
        if (!raw) return;
        showToast(`已删除${count ? ` ${count} 条` : ''}旧记录。`, '撤销', async () => {
          try { await controller.restoreLegacy(raw); importFor = null; showToast('已恢复旧记录。'); evaluate(); }
          catch (error) { showToast(errorText(error)); }
        });
      }), 'ata-import-drop');
      importDialog.replaceChildren(title, lead, take, later, drop, status);
      importLayer.hidden = false;
      holdBackground(true);
      take.focus();
    }
    function closeImport() {
      importLayer.hidden = true;
      if (phase === 'hidden') holdBackground(false);
    }
    function showToast(message, actionLabel, action) {
      clearTimeout(toastTimer);
      const nodes = [element('span', '', message)];
      if (actionLabel) nodes.push(button(actionLabel, () => { toast.hidden = true; action(); }, 'ata-gate-toast-action'));
      toast.replaceChildren(...nodes);
      toast.hidden = false;
      toastTimer = setTimeout(() => { toast.hidden = true; }, UNDO_MS);
    }

    // ---- wiring -------------------------------------------------------------------------
    const onKeydown = (event) => {
      if (!importLayer.hidden) {
        if (event.key === 'Escape' && !busy) { event.preventDefault(); importDialog.querySelector('.ata-import-later')?.click(); }
        else if (event.key === 'Tab') trap(event, importDialog);
        return;
      }
      if (phase === 'auth' && event.key === 'Tab') trap(event, gate);
    };
    function trap(event, scope) {
      const nodes = [...scope.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter((node) => node.getClientRects().length);
      if (!nodes.length) { event.preventDefault(); return; }
      const firstNode = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === firstNode || !scope.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !scope.contains(document.activeElement))) { event.preventDefault(); firstNode.focus(); }
    }
    const onNetwork = () => { offline.hidden = root.navigator?.onLine !== false; };
    document.addEventListener('keydown', onKeydown, true);
    root.addEventListener?.('online', onNetwork);
    root.addEventListener?.('offline', onNetwork);
    const unsubscribe = controller.subscribe(() => { if (!destroyed && phase !== 'splash') evaluate(); });
    gate.addEventListener('pointerdown', skip);
    document.addEventListener('keydown', skip, true);
    holdBackground(true);
    splashTimer = setTimeout(() => { waited = true; finishSplash(); }, Math.max(0, splashMs));

    return {
      isLocked: () => locked,
      // The account has been restored (or found missing): the cover may end. The app has just
      // released its own startup hold on the window, so the gate takes it again while it is up.
      started() {
        ready = true;
        if (phase !== 'hidden' || !importLayer.hidden) holdBackground(true);
        if (phase === 'splash') evaluate();
        finishSplash();
      },
      destroy() {
        destroyed = true;
        sheetGlass?.destroy();
        clearTimeout(splashTimer); clearTimeout(toastTimer); stopResend();
        sparkTimers.forEach((timer) => clearTimeout(timer)); sparkTimers.clear();
        unsubscribe?.();
        document.removeEventListener('keydown', onKeydown, true);
        document.removeEventListener('keydown', skip, true);
        root.removeEventListener?.('online', onNetwork);
        root.removeEventListener?.('offline', onNetwork);
        holdBackground(false);
        gate.remove(); importLayer.remove(); toast.remove();
      }
    };
  }
  root.ATAAuthGate = { mount, fallbackPassword, dayPhase, sheetPath };
})(typeof window !== 'undefined' ? window : globalThis);
