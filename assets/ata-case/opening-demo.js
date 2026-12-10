/* Opening demo: the story that plays once after the first sign-in, drawn from the Figma onboarding page
   (frames "MacBook Pro 14" - 1 … 8, 14 … 17, 13"): the cover, the dark + that opens into the input bar, one sentence condensing into a
   card, a click that sends the card into the day, the day filling up, a chat in which one drag stretches the event by 2 hours and then pulls it back to +1,
   the desktop progress bar as a drawer (a line at the screen's edge that opens into event bars, a list, a card you tick off), the typed
   welcome line. The story is four short parts: each ends on a picture (GATES) that is held for 3 s, or until the viewer swipes on; a pager of four dashes shows the part.
   The stage is a full computer screen (1512 × 982). Every number below is a Figma px in that frame; the scene is scaled with the window.
   All motion is the Web Animations API on one shared clock, so the demo can be played, paused, scrubbed and skipped. The date and the
   times shown are today's and the current time. */
(function (root) {
  'use strict';

  const FRAME = { w: 1512, h: 982 };
  const AX_Y0 = 293, AX_PITCH = 56.9, PX_MIN = AX_PITCH / 60;   // the day's hour lines: the first at y 293, one hour 56.9 px apart
  const WEEK = '日一二三四五六';
  const pad = (number) => String(number).padStart(2, '0');
  const wrap = (minutes) => ((minutes % 1440) + 1440) % 1440;
  const clock = (minutes) => `${pad(Math.floor(wrap(minutes) / 60))}:${pad(Math.round(wrap(minutes) % 60))}`;
  const hourText = (minutes) => `${Math.floor(wrap(minutes) / 60)}:${pad(Math.round(wrap(minutes) % 60))}`;

  // ---- what the demo says: today's date and the day the design draws (Figma frame 31) -------------------------------------
  // The times are the design's own, the same on every run: the new event 8:30–9:30 (2 hours after the chat), the day around it, and
  // "now" at 8:05, just under the 8:00 line. Only the date is today's. The day's cards sit where their times put them on the hour lines,
  // so the drawer's bars (which are drawn from the same times) line up with them.
  const NOW_MIN = 8 * 60 + 5, FIRST_HOUR = 8;
  // The app's own lane rule (ProgressView.assignLanes): within each run of overlapping events the longest takes lane 0, every shorter one
  // the lowest lane no longer event it meets holds; events that only touch at an edge do not overlap.
  function assignLanes(list) {
    const lanes = new Map(), ordered = [...list].sort((a, b) => a.s - b.s || (a.id < b.id ? -1 : 1));
    let group = [], groupEnd = -Infinity;
    const finish = () => {
      const held = [], placed = new Map();
      for (const ev of [...group].sort((a, b) => (b.e - b.s) - (a.e - a.s) || a.s - b.s || (a.id < b.id ? -1 : 1))) {
        let lane = held.findIndex((items) => items.every((o) => o.e <= ev.s || o.s >= ev.e));
        if (lane < 0) { lane = held.length; held.push([]); }
        held[lane].push(ev); placed.set(ev.id, lane);
      }
      for (const [id, lane] of placed) lanes.set(id, { lane, count: held.length });
      group = [];
    };
    for (const ev of ordered) { if (ev.s >= groupEnd) finish(); group.push(ev); groupEnd = Math.max(groupEnd, ev.e); }
    finish();
    return lanes;
  }
  function demoData(now = new Date()) {
    const nowMin = NOW_MIN, s = 8 * 60 + 30;
    const nowY = AX_Y0 + (nowMin - FIRST_HOUR * 60) * PX_MIN;
    const rows = Array.from({ length: 6 }, (_, index) => ({ label: `${(FIRST_HOUR + index) % 24}:00`, y: AX_Y0 + index * AX_PITCH }));
    // After the chat the new event is one hour longer: it ends at keptEnd (10:30). The drawer shows it that way.
    const keptEnd = s + 120;
    const list = [
      { id: 'a', name: '打开新的一天', s, e: keptEnd, color: '#6ad0ff' },
      { id: 'd', name: '客户方案沟通', s: 9 * 60 + 30, e: 11 * 60, color: '#6c64e3' },
      { id: 'e', name: '搬家打包', s: 9 * 60 + 40, e: 12 * 60 + 30, color: '#ff9147', note: ['提前约好纸箱，', '记得给阿姨留钥匙。'] },
      { id: 'c', name: '写方案', s: 12 * 60 + 10, e: 13 * 60 + 30, color: '#ff9147' },
      { id: 'b', name: '周会', s: 12 * 60 + 30, e: 13 * 60 + 30, color: '#6c64e3' }
    ];
    const lanes = assignLanes(list);
    const events = list.map((ev) => ({ ...ev, lane: lanes.get(ev.id).lane, laneCount: lanes.get(ev.id).count, e: ev.id === 'a' ? s + 60 : ev.e }));
    return {
      title: '打开新的一天',
      date: `今天 · ${now.getMonth() + 1}月${now.getDate()}日 周${WEEK[now.getDay()]}`,
      start: hourText(s), end: hourText(s + 60), extended: hourText(keptEnd), duration: '1 小时',
      now: clock(nowMin), nowMin, s, winStart: FIRST_HOUR * 60, nowY, rows, events,
      keptEnd
    };
  }

  // ---- where everything is, in Figma px (frame coordinates; the frame is 1512 × 982) ----------------------------------------
  const at = (figmaX, figmaY, dx = 0, dy = 0) => [figmaX - FRAME.w / 2 + dx, figmaY - FRAME.h / 2 + dy];
  const POSE = {
    brand: at(661, 414),
    bar0: at(462, 548), bar1: at(464, 645),
    finale: at(470, 443),
    cover: at(618, 573),          // Figma frame 1 (1412:13236): the line under the logo, Light 36 spaced 12 (6 characters: 276 wide, centred on the screen)
    pending0: at(557, 322), pending1: at(559, 419)
  };
  const PENDING = { w: 364, h: 199 };
  // The input bar (Figma 1406:13216, the app's own ch-bar): 589 × 56, the field 545 × 46 inside it at (5, 5), a 34-wide panel switch beside the field.
  const BAR = { w: 589, h: 56, plus: 28, field: 545, fieldCta: 46, chatField: 337 };   // chatField: the input at the bottom of the chat panel
  // The day. Everything in it is placed for the first layout (frame 5–7: its left edge at x 476) and then slid as a whole.
  const DAY_X = 476;
  const DAY_SHIFT = { chatOpen: -171, drawer: 169 };                   // frame 14 and 16, relative to frame 7
  const CARDS = {
    a: { x: 555, y: 319, w: 256, h: 56 }, b: { x: 555, y: 555, w: 256, h: 62 }, c: { x: 821, y: 535, w: 128, h: 82 },
    d: { x: 688, y: 383, w: 123, h: 82 }, e: { x: 555, y: 383, w: 123, h: 164 }
  };
  const CARD_SMALL = { x: 648, y: 482, w: 186, h: 56 };              // where the confirmed card lands first (frame 6)
  const GROW = 63, GROW_GAP = 2;                                       // one more hour: the card is 63 px taller, the ones under it 65 lower
  // The chat panel (Chat/对话面板, 369 × 493) and the slider in its question card.
  const CHAT = { x: 877, y: 235, w: 369, h: 493, enter: 14 };
  const SLIDER = { x: 10, w: 240, pxHour: 50, lead: 24 };            // the track: 240 px for 4.8 hours; it starts 24 minutes before the event
  // The drawer (desktop progress bar): a line at the screen's edge (x 365 in this frame), 12 → 48 → 250 wide.
  const DR = { x: 365, cy: 455, restW: 12, swellW: 48, openW: 250, swellH: 298, openH: 380, colH: 282, ball: 36 };
  // The input bar below the drawer (the app's quick-add: the black ball at its left end, a white field with a placeholder, the mic and a send arrow, all in a
  // glass capsule 40 high). In the real product it opens together with the drawer; it is as wide as the open drawer (x 369–615), well clear of the day (its
  // labels start at x 641).
  const END = { w: DR.openW - 4, h: 40, pad: 2, gap: 4, field: 34, edge: 3 };      // as wide as the open drawer above it (the capsule is 4 px in from the screen's edge: the ball is 6 in, the capsule hugs it at 2)
  END.fieldX = END.pad + DR.ball + END.gap; END.fieldW = END.w - END.fieldX - END.edge;

  // ---- the story's clock, in ms ----------------------------------------------------------------------------------------
  const D = 25500 + 8150;   // the drawer chapter starts here (4 s later than it once did: the logo comes up slowly, then the cover's own line)
  const T = {
    scrim: 0, mark: 200, markMs: 1800, tag: 900, tagMs: 1500,        // the logo and its tag come up slowly (a long, soft fade with a small rise)
    plus: 6000, plusMs: 2000, unfold: 8000, voice: 9000, voiceMs: 1800, type: 10800, typeMs: 780, brandOut: 11900,
    pending: 12100, glide: 14100, axis: 14200,
    cursor: 15400, click: 16400, morph: 16500,
    fill: 17600, fillMs: 800, others: 18550, othersStep: 200, othersMs: 1300, type2: 20750, type2Ms: 1000, sendCursor: 21850, send: 22650,
    chat: 22850, ask: 24550,
    grab: 25850, press: 26600,
    stretch: 26650, stretchMs: 1900, back: 29650, backMs: 1200, release: 31550,
    close: 32250, line: 32650,
    dr: D, rest: D, cursorIn: D + 700, swell: D + 1900, hover: D + 2900, sweep: D + 3300, sweepEnd: D + 5500,
    pull: D + 5700, open: D + 6300, openMs: 1000, rowClick: D + 8500, card: D + 8600, done: D + 10600,
    mouseOut: D + 11400, shut: D + 11900, shutMs: 1000,
    barOpen: D + 6700, barOpenMs: 900,                                              // the input bar below the drawer opens with it (the ball opens out to the right)
    barShut: D + 11900, barShutMs: 1000,                                            // ... and draws back into the ball as the drawer closes
    out: D + 13900, outMs: 1600,                                                    // the day, the drawer, the pager and the line leave slowly, all together
    finale: D + 16500, finaleType: D + 16500, finaleStep: 420, finaleReveal: 760, total: D + 21900,   // ... a quiet second (nothing on the stage at all), and then the welcome line is typed
    gate1: 6600 + 6600, gate2: 12400 + 8150, gate3: 24050 + 8150,     // where a part ends (see GATES)
    cover: 2700, coverIn: 1600, coverOut: 5300, coverOutMs: 900      // the cover's own line: floats up out of a blur under the logo (all at once), held, then it draws up and away
  };
  // The story is four parts (segments). Each of the first three ends on a picture, a "gate": the clock holds there for GATE_HOLD, and the next part goes
  // on by itself — or earlier, when the viewer swipes, presses → or clicks a dash. A pager of four dashes at the foot of the stage shows the part: the
  // current dash is long and solid, the others short and faint (Figma 1405:11528).
  const GATES = [
    { at: T.gate1 },          // part 1 ends: the card has popped up above the bar and waits
    { at: T.gate2 },          // part 2 ends: the day is filled, the bar is empty and has not been typed in yet
    { at: T.gate3 }           // part 3 ends: the second edit is done, the chat is still open
  ];
  // The line of each part (small grey text above the pager) introduces what that part shows, so it comes in when the part does — as the card slides in —
  // and stays for the part. Part 1's line comes in with the bar and the pager (T.unfold: nothing is said over the cover); part 4's line goes when the day and the drawer leave (T.out).
  const HINTS = ['像说话一样记录日程', '更直观的日程安排', '全新的交互体验', '化繁为简，实时查看'];
  const WAVE = { bars: 44, step: 90 };       // the voice waveform before the first sentence: 44 thin bars, a new picture of them every 90 ms
  const PLUS_PEAK = .78;   // the opening + is never fully white: at its brightest it is 78% opaque
  const GATE_HOLD = 3000, SLIDE = { out: 380, in: 460 };   // the hold on a picture; the slide out to the left (fading as it goes) and in from the right between two parts
  // Figma frame 4 (1281:3330): the four lines are drawn centred at y 863; the line of each picture sits right above them, centred at y 816.5
  const PAGER = { x: 756, y: 863, hintY: 816.5 };
  const END_HOLD = 2400;   // the last picture (the welcome line) stays this long, then the demo ends by itself (play({ endHold }): false keeps it until it is skipped)
  const FINALE_TEXT = '旅行者，欢迎着陆', COVER_TEXT = '旅行者，你好', FINALE_PITCH = 68;   // Noto Sans SC Light 48 + 20 letter spacing
  T.walk = T.axis + 420;   // the day's "now" appears here and never stops walking until the first event is over (T.done)

  const EASE = {
    out: 'cubic-bezier(.2, .8, .2, 1)',        // the app's own ease-out
    rise: 'cubic-bezier(.2, .7, .2, 1)',        // the cover's rise (same as the sign-in page)
    pop: 'cubic-bezier(.28, 1.28, .5, 1)',      // lands with a little overshoot: the drop settling
    stretch: 'cubic-bezier(.3, 1.18, .4, 1)',   // a surface growing, then relaxing
    unfold: 'cubic-bezier(.25, 1.08, .35, 1)',  // the bar opening to the right: a hair of overshoot, then settled
    cursor: 'cubic-bezier(.35, .1, .2, 1)',     // a hand moving the mouse: quick start, soft arrival
    glide: 'cubic-bezier(.45, .05, .15, 1)',    // a long, soft slide
    drag: 'cubic-bezier(.4, 0, .25, 1)',        // a drag: soft start, soft stop
    in: 'cubic-bezier(.4, 0, 1, 1)',
    fadeIn: 'cubic-bezier(.4, 0, .3, 1)',       // a slow appearance: gentle start, gentle end
    swell: 'cubic-bezier(.3, .6, .4, 1)'        // between the stages of a multi-step motion (each step eases on its own)
  };

  // The clock of the story. From the moment the day's "now" shows up it walks at one steady pace and arrives at the end of the first
  // event exactly when that event completes (T.done). The day's pointer, the drawer's line of now and the pale part of every bar all
  // read this one clock, so they always agree. (minutes are the day's own minutes; the story just lets them pass quickly)
  function walkOf(data) {
    const span = T.done - T.walk, total = data.keptEnd - data.nowMin;
    const frac = (ms) => clamp((ms - T.walk) / span, 0, 1);
    return { frac, minute: (ms) => data.nowMin + total * frac(ms), timeOf: (minute) => T.walk + (minute - data.nowMin) / total * span };
  }
  const leftText = (m) => (m >= 60 ? `剩 ${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}` : `剩 ${m} 分`);
  const etaText = (ev, nowMinute) => `${clock(ev.e)} 结束 · ${leftText(Math.max(1, ev.e - Math.floor(nowMinute)))}`;

  const tf = (x, y, sx = 1, sy = sx) => `translate(${x}px, ${y}px) scale(${sx}, ${sy})`;
  const px = (value) => `${Math.round(value * 100) / 100}px`;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const lerp = (from, to, t) => from + (to - from) * t;

  // ---- the scene's DOM (everything is text or a static asset) --------------------------------------------------------------
  function h(tag, className = '', text = null) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function image(src, className = '') {
    const node = h('img', className);
    node.src = src; node.alt = ''; node.draggable = false;
    return node;
  }
  function placeAt(node, pose) { node.style.transform = tf(pose[0], pose[1]); return node; }
  // Where a node sits inside an ancestor, in the ancestor's own px (layout only: animated transforms do not move it).
  function within(node, ancestor) {
    let x = 0, y = 0;
    for (let at = node; at && at !== ancestor; at = at.offsetParent) { x += at.offsetLeft; y += at.offsetTop; }
    return [x, y];
  }
  function box(parent, className, css = {}, text = null) {
    const node = h('div', className, text);
    Object.assign(node.style, css);
    if (parent) parent.append(node);
    return node;
  }

  // The input bar, drawn as the app draws it (Figma 1406:13216): a plain + at the left, the placeholder / the typed sentence, the mic, and a dark round
  // send button; the panel switch sits outside the field. The glass and the white field are "skins" under the content, so the white + (the one that
  // comes up alone at the start) can stand alone first and the bar can then open out of it to the right; it turns into the plain + as it opens.
  function buildBar() {
    const root = h('div', 'od-bar'), shell = h('div', 'od-bar__shell'), skin = h('i', 'od-bar__skin'), row = h('div', 'od-bar__row');
    const field = h('div', 'od-bar__field'), fieldSkin = h('i', 'od-bar__fieldskin');
    const cta = h('span', 'od-bar__cta');
    cta.append(image('assets/demo/icon-plus-white.svg'));
    const plus = image('assets/demo/icon-plus.svg', 'od-bar__plus');
    const text = h('div', 'od-bar__text');
    const placeholder = h('span', 'od-bar__placeholder', '新建todo、记事、改时间、问安排…');
    const typedA = h('span', 'od-bar__typed', '打开新的一天'), typedC = h('span', 'od-bar__typed od-bar__typed--second', '修改“打开新的一天”的时间'), caret = h('i', 'od-bar__caret');
    caret.append(h('b'));                                              // (the visible line, inside: the story moves and fades the caret, the line inside blinks on its own, all the time)
    const wave = h('div', 'od-bar__wave'), waveBars = Array.from({ length: WAVE.bars }, () => wave.appendChild(h('i')));      // (the voice waveform: shown before the first sentence comes in, as it is spoken)
    text.append(wave, placeholder, typedA, typedC, caret);
    const mic = image('assets/demo/icon-mic.svg', 'od-bar__mic'), send = h('span', 'od-bar__send');
    send.append(image('assets/demo/icon-send-active.svg'));
    const toggle = h('span', 'od-bar__toggle');
    toggle.append(h('i'));
    field.append(fieldSkin, plus, text, mic, send);
    row.append(cta, field, toggle);          // (the white + is on the row, not inside the field: the field clips what it holds)
    shell.append(skin, row);
    root.append(shell);
    return { root, skin, field, fieldSkin, cta, plus, text, placeholder, mic, send, toggle, typedA, typedC, caret, wave, waveBars };
  }

  // A macOS-style arrow: black with a white edge. Its tip (the hot spot) is the top-left corner of the drawing.
  function buildCursor() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 20 28'); svg.setAttribute('width', '20'); svg.setAttribute('height', '28'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M2.2 1.6V22.2L7.6 17.3L11.2 25.2L14.4 23.8L10.8 16L18 15.8L2.2 1.6Z');
    path.setAttribute('fill', '#14141a'); path.setAttribute('stroke', '#fff'); path.setAttribute('stroke-width', '1.6'); path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    const root = h('div', 'od-cursor');
    root.append(svg);
    return root;
  }

  function buildPending(data) {
    const root = h('div', 'od-pending'), inner = h('div', 'od-pending__inner');
    const head = h('div', 'od-pending__head');
    head.append(h('i', 'od-pending__bar'), h('span', 'od-pending__title', data.title), h('span', 'od-tag', '待确认'));
    const row = (label, value, extra) => {
      const line = h('div', 'od-pending__row');
      line.append(h('span', '', label));
      if (extra) line.append(extra);
      line.append(h('b', '', value));
      return line;
    };
    const actions = h('div', 'od-pending__actions');
    actions.append(h('span', 'od-btn od-btn--dark', '确认加入日程'), h('span', 'od-btn od-btn--light', '改一下'));
    inner.append(head, row('日期', data.date), row('时间', `${data.start} – ${data.end}`), row('时长', data.duration), row('分类', '生活', h('i', 'od-pending__dot')), actions);
    root.append(inner);
    return { root, inner, confirm: actions.firstChild };
  }

  // ---- the day: hour lines, "now", and the five cards (everything placed for frame 5–7, left edge at DAY_X) -------------------
  function eventCard(ev, geo, kind) {
    const card = box(null, `od-ev od-ev--${ev.id}${kind === 'draft' ? ' od-ev--draft' : ''}`, { left: px(geo.x - DAY_X), top: px(geo.y), width: px(geo.w), height: px(geo.h) });
    card.style.setProperty('--ev', ev.color);
    const main = box(card, 'od-ev__main');
    box(main, 'od-ev__colour');
    const text = box(main, 'od-ev__text');
    const title = box(text, 'od-ev__title');
    title.append(h('b', '', ev.name));
    if (kind === 'draft') title.append(h('span', 'od-ev__tag', '日程'));
    const range = box(text, 'od-ev__time'), span = ev.e - ev.s;
    // (the draft card's time follows the handle in the chat: its text is set from the slider, see composeChat's sync)
    if (kind === 'draft') range.textContent = `${hourText(ev.s)}-${hourText(ev.s + 60)}`; else range.textContent = `${clock(ev.s)}-${clock(ev.e)}`;
    const length = kind === 'draft' ? null : box(text, 'od-ev__length', {}, `${span}min`);
    const note = ev.note ? box(card, 'od-ev__note') : null;
    if (note) { note.append(h('p', '', ev.note[0]), h('p', '', ev.note[1])); }      // (plain text: no coloured patch behind 提前)
    const hl = box(card, 'od-ev__hl'), dim = box(card, 'od-ev__dim');
    return { root: card, title, range, length, note, hl, dim, text, main };
  }

  function buildDay(data) {
    const root = h('div', 'od-day');
    const labels = [], lines = [];
    for (const row of data.rows) {
      const line = box(root, 'od-day__line', { top: px(row.y), left: px(521.76 - DAY_X), width: px(516.24) });
      line.append(image('assets/demo/hour-line.svg'));
      lines.push(line);
      const label = box(root, 'od-day__label', { top: px(row.y - 11), left: px(472 - DAY_X) }, row.label);
      labels.push(label);
    }
    const nowY = data.nowY;
    // The "now" capsule (39 × 13, Figma frame 31) is solid #3d3d3d — fully opaque — and carries the time at its place: the minute it has walked to. It sits
    // over the hour numbers as it passes them and covers them; the numbers themselves do not move and do not fade.
    const pill = box(root, 'od-day__pill', { top: px(nowY - 6), left: '0px' }), pillTime = box(pill, 'od-day__time', {}, hourText(data.nowMin));
    const nowLine = box(root, 'od-day__now', { top: px(nowY), left: px(503.9 - DAY_X), width: px(507.7) });
    const cards = {};
    for (const ev of data.events) {
      const geo = ev.id === 'a' ? { ...CARDS.a } : CARDS[ev.id];
      cards[ev.id] = eventCard(ev, geo, ev.id === 'a' ? 'draft' : 'plain');
      root.append(cards[ev.id].root);
    }
    return { root, labels, lines, pill, pillTime, nowLine, cards };
  }

  // ---- the chat panel: CHAT, a question card with a time slider, and the input at the bottom ----------------------------------
  function buildChat(data) {
    const root = box(null, 'od-chat', { left: px(CHAT.x), top: px(CHAT.y), width: px(CHAT.w), height: px(CHAT.h) });
    const head = box(root, 'od-chat__head'); head.append(h('span', '', 'CHAT'), image('assets/demo/icon-close-panel.svg'));
    const rule = box(root, 'od-chat__rule');
    const messages = box(root, 'od-chat__messages');
    const bubbleRow = box(messages, 'od-chat__mine'), bubble = box(bubbleRow, 'od-chat__bubble', {}, '修改“打开新的一天”的时间');
    const reply = box(messages, 'od-chat__reply');
    const said = box(reply, 'od-chat__said', {}, '你打算改到几点？持续多久？');
    const card = box(reply, 'od-chat__card');
    const cardHead = box(card, 'od-chat__cardhead');
    cardHead.append(image('assets/demo/icon-clock.svg'), h('b', '', '打算几点开始？'), image('assets/demo/icon-arrow-down.svg'), image('assets/demo/icon-close-small.svg'));
    const rule1 = box(card, 'od-chat__line');
    const optionA = box(card, 'od-chat__option');
    optionA.append(h('b', '', '区间选择'));
    const note = box(optionA, 'od-chat__note');
    note.append(h('p', '', `帮你看过今天的安排了，现在是 ${data.start}–${data.end}。`), h('p', '', '拖动滑条，选择开始和结束时间。'));
    // the slider: 15-minute ticks, an hour tick with its label every hour, the event as a bar with two handles
    const slider = box(optionA, 'od-slider');
    box(slider, 'od-slider__track', { left: px(SLIDER.x), width: px(SLIDER.w) });
    const w0 = Math.floor((data.s - SLIDER.lead) / 15) * 15, xOf = (minute) => SLIDER.x + (minute - w0) * SLIDER.pxHour / 60;
    for (let minute = w0; xOf(minute) <= SLIDER.x + SLIDER.w + .01; minute += 15) {
      if (xOf(minute) < SLIDER.x - .01) continue;
      const hour = minute % 60 === 0;
      box(slider, `od-slider__tick${hour ? ' od-slider__tick--hour' : ''}`, { left: px(xOf(minute) - .5) });
      if (hour) box(slider, 'od-slider__label', { left: px(xOf(minute) - 10) }, `${Math.floor(wrap(minute) / 60)}:00`);
    }
    const startX = xOf(data.s);
    const span = box(slider, 'od-slider__event', { left: px(startX), width: px(SLIDER.pxHour) });
    const spanLabel = box(span, '', {}, '打开新的一天');
    const grip0 = box(slider, 'od-slider__grip', { left: px(startX - 7) }), grip1 = box(slider, 'od-slider__grip od-slider__grip--end', { left: px(startX + SLIDER.pxHour - 7) });
    grip0.append(image('assets/demo/slider-handle.svg')); grip1.append(image('assets/demo/slider-handle.svg'));
    // the end time beside the handle while it is dragged (it follows the handle, see the sync in compose)
    const tag = box(grip1, 'od-slider__tag', {}, hourText(data.s + 60));
    const rule2 = box(card, 'od-chat__line');
    const optionB = box(card, 'od-chat__option od-chat__option--other');
    optionB.append(h('b', '', '其他时间'));
    box(optionB, 'od-chat__input', {}, '输入你自己的时间，例如 19:30 到 20:30');
    const rule3 = box(card, 'od-chat__line');
    const optionC = box(card, 'od-chat__option od-chat__option--flex');
    optionC.append(h('b', '', '机动安排'), h('p', '', '先加入日程，放进「待安排」，之后再补时间'));
    // the input the bar turns into (Chat/输入条/展开后)
    const input = box(root, 'od-chat__bar');
    input.append(image('assets/demo/icon-plus.svg', 'od-chat__plus'));
    box(input, 'od-chat__hint', {}, '新建todo、记事、改时间、问安排…');
    const send = box(input, 'od-chat__send'); send.append(image('assets/demo/icon-send-active.svg'));
    input.insertBefore(image('assets/demo/icon-mic.svg', 'od-chat__mic'), send);
    return { root, head, rule, messages, bubble, bubbleRow, said, card, cardParts: [optionA, optionB, optionC], note, slider, span, spanLabel, grip0, grip1, tag, input, xOf, w0 };
  }

  // ---- the drawer: a line at the screen's edge that opens into event bars, a list, and a card you tick off ---------------------
  // The outline of the resting strip is ported from the app (ProgressDrawerGeometry: profile / skin), so that it is the same shape.
  const laneWidth = (lanes) => (lanes <= 0 ? 0 : 13 + (lanes - 1) * 7.5);
  // The line of now reaches 3 past the outermost bar under it (the app's nowLineEnd): here a lane-2 bar is under it, so 28 at rest and 41 swollen.
  const NOW_LINE = { rest: 28, swollen: 41 };
  const restLaneX = (lane) => 5 + lane * 8;
  const swellLaneX = (lane) => 8 + lane * 12;
  function profile(bars, low, high) {
    const edges = new Set([low, high]);
    for (const bar of bars) { edges.add(Math.max(low, bar.top - 4)); edges.add(Math.min(high, bar.bottom + 4)); }
    const ordered = [...edges].sort((a, b) => a - b), steps = [];
    for (let index = 0; index < ordered.length - 1; index++) {
      const y0 = ordered[index], y1 = ordered[index + 1];
      if (y1 <= y0) continue;
      const middle = (y0 + y1) / 2;
      const lanes = Math.max(0, ...bars.filter((bar) => bar.top - 4 <= middle && bar.bottom + 4 >= middle).map((bar) => bar.lanes));
      const width = Math.max(12, laneWidth(lanes)), last = steps[steps.length - 1];
      if (last && last.width === width) last.bottom = y1; else steps.push({ top: y0, bottom: y1, width });
    }
    return steps;
  }
  function skinPath(stepsIn, dx) {
    const steps = stepsIn.map((step) => ({ ...step }));
    const join = (index) => { steps[index] = { top: steps[index].top, bottom: steps[index + 1].bottom, width: Math.max(steps[index].width, steps[index + 1].width) }; steps.splice(index + 1, 1); };
    for (let index = steps.length - 2; index >= 0; index--) if (Math.abs(steps[index].width - steps[index + 1].width) <= 1) join(index);
    const head = steps[0], tail = steps[steps.length - 1];
    const top = head.top - 7, bottom = tail.bottom + 7, earEnd = top + 19.25;
    const change = (index) => {
      const a = steps[index], b = steps[index + 1];
      const slope = Math.min(Math.abs(b.width - a.width) * 2.2, a.bottom - a.top, b.bottom - b.top);
      return { from: a.bottom - slope * (b.width > a.width ? 0.6 : 0.4), slope };
    };
    const footStart = () => bottom - 15 * steps[steps.length - 1].width / 12;
    while (steps.length > 1 && change(0).from < earEnd + 4) join(0);
    while (steps.length > 1 && change(steps.length - 2).from + change(steps.length - 2).slope > footStart() - 4) join(steps.length - 2);
    const first = steps[0], last = steps[steps.length - 1], foot = footStart();
    const X = (x) => +(x + dx).toFixed(2), Y = (y) => +y.toFixed(2);
    let d = `M${X(0)} ${Y(top)} C${X(0)} ${Y((top + earEnd) / 2)} ${X(first.width)} ${Y((top + earEnd) / 2)} ${X(first.width)} ${Y(earEnd)}`;
    const corners = [{ x: first.width, y: earEnd }];
    for (let index = 0; index < steps.length - 1; index++) {
      const { from, slope } = change(index);
      corners.push({ x: steps[index].width, y: from }); corners.push({ x: steps[index + 1].width, y: from + slope });
    }
    corners.push({ x: last.width, y: foot });
    for (let index = 1; index < corners.length - 1; index++) {
      const before = corners[index - 1], corner = corners[index], after = corners[index + 1];
      const back = Math.hypot(before.x - corner.x, before.y - corner.y), forward = Math.hypot(after.x - corner.x, after.y - corner.y), reach = Math.min(10, .45 * back, .45 * forward);
      if (reach <= .5) { d += ` L${X(corner.x)} ${Y(corner.y)}`; continue; }
      const start = { x: corner.x + (before.x - corner.x) / back * reach, y: corner.y + (before.y - corner.y) / back * reach };
      const end = { x: corner.x + (after.x - corner.x) / forward * reach, y: corner.y + (after.y - corner.y) / forward * reach };
      d += ` L${X(start.x)} ${Y(start.y)} C${X(start.x + (corner.x - start.x) * 2 / 3)} ${Y(start.y + (corner.y - start.y) * 2 / 3)} ${X(end.x + (corner.x - end.x) * 2 / 3)} ${Y(end.y + (corner.y - end.y) * 2 / 3)} ${X(end.x)} ${Y(end.y)}`;
    }
    d += ` L${X(corners[corners.length - 1].x)} ${Y(corners[corners.length - 1].y)} C${X(last.width)} ${Y((foot + bottom) / 2)} ${X(0)} ${Y((foot + bottom) / 2)} ${X(0)} ${Y(bottom)} Z`;
    return d;
  }

  // Where a list element sits in each phase of the open drawer (y from the panel's top): the plain list, the first running event opened as a
  // card (the ones under it move down), and that event completed (it moves to 已完成, the others close up). `active` rows are 44 high with a
  // second line, `pending` rows 27.
  const ROW = { active: 44, gap: 8, pending: 27, pendingStep: 30, card: 152 };
  function listLayout(nActive, nPending) {
    const phase = (actives, expandFirst, withDone) => {
      const active = Array.from({ length: actives }, (_, index) => 62 + index * (ROW.active + ROW.gap) + (expandFirst && index > 0 ? ROW.card - ROW.active : 0));
      const last = actives ? (expandFirst && actives > 1 ? active[actives - 1] + ROW.active : expandFirst ? 62 + ROW.card : active[actives - 1] + ROW.active) : 40;
      const ghPend = last + 4, pending = Array.from({ length: nPending }, (_, index) => ghPend + 22 + index * ROW.pendingStep);
      const ghDone = (pending.length ? pending[pending.length - 1] + ROW.pending : ghPend + 18) + 4;
      return { ghActive: 40, active, ghPend, pending, ghDone, rowDone: ghDone + 22, card: 62 };
    };
    return { open: phase(nActive, false), card: phase(nActive, true), done: phase(nActive - 1, false) };
  }

  function buildDrawer(data) {
    const evs = data.events.map((ev) => (ev.id === 'a' ? { ...ev, e: data.keptEnd } : ev));
    const root = h('div', 'od-dr');
    const colTop = DR.cy - DR.colH / 2, pxMin = DR.colH / 300, yOf = (minute) => colTop + (minute - data.winStart) * pxMin;
    const winEnd = data.winStart + 300;
    const inWindow = evs.filter((ev) => ev.e > data.winStart && ev.s < winEnd);
    const geo = inWindow.map((ev) => ({ ev, top: yOf(Math.max(data.winStart, ev.s)), bottom: yOf(Math.min(winEnd, ev.e)), lanes: ev.lane + 1 }));   // the strip's width follows each bar's own lane (the app's rule)
    // the line (frame 16/17), the resting strip (with its frame), the glass panel and its edge
    const hair = box(root, 'od-dr__hair', { left: px(DR.x - 1), top: '265px', height: '417px' });
    const steps = profile(geo, colTop - 20.5, colTop + DR.colH + 17.25), outline = skinPath(steps, DR.x);
    const strip = box(root, 'od-dr__strip');
    strip.innerHTML = `<svg width="1512" height="982" viewBox="0 0 1512 982" aria-hidden="true"><defs><clipPath id="od-skin"><path d="${outline}"/></clipPath><filter id="od-skin-blur" x="-50%" y="-10%" width="200%" height="120%"><feGaussianBlur stdDeviation="1.8"/></filter><filter id="od-skin-shadow" x="-100%" y="-10%" width="300%" height="120%"><feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#22003a" flood-opacity=".2"/></filter></defs><path d="${outline}" fill="rgba(70,70,86,.10)" filter="url(#od-skin-shadow)"/><path d="${outline}" fill="rgba(255,255,255,.035)"/><path d="${outline}" fill="none" stroke="#fff" stroke-width="6" opacity=".3" filter="url(#od-skin-blur)" clip-path="url(#od-skin)"/><path d="${outline}" fill="none" stroke="#fff" stroke-width="2.4" opacity=".16" clip-path="url(#od-skin)"/><path d="${outline}" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="1"/></svg>`;
    const swellTop = DR.cy - DR.swellH / 2;
    const panel = box(root, 'od-dr__panel', { left: px(DR.x), top: px(swellTop), width: px(DR.swellW), height: px(DR.swellH), borderRadius: '0px 14px 14px 0px' });
    const edge = box(root, 'od-dr__edge', { left: px(DR.x - 1), top: px(swellTop - 6), height: px(DR.swellH + 12) });
    const inner = box(root, 'od-dr__inner', { left: px(DR.x), top: px(swellTop), width: px(DR.swellW), height: px(DR.swellH) });
    // the bars: thin at rest, 8 wide swollen, a dot on their card when open
    const bars = geo.map((g) => {
      const bar = box(root, 'od-dbar', { left: px(DR.x + restLaneX(g.ev.lane)), top: px(g.top), width: '4px', height: px(g.bottom - g.top) });
      bar.style.setProperty('--ev', g.ev.color);
      const pale = box(bar, 'od-dbar__pale'), ring = box(root, 'od-dbar__ring', { left: px(DR.x + swellLaneX(g.ev.lane) - 2), top: px(g.top - 2), width: '12px', height: px(g.bottom - g.top + 4) });
      return { ...g, bar, pale, ring };
    });
    const nowLine = box(root, 'od-dr__now', { left: px(DR.x), top: px(yOf(data.nowMin)), width: px(NOW_LINE.rest) }), diamond = box(root, 'od-dr__diamond', { left: px(DR.x + NOW_LINE.rest - 3), top: px(yOf(data.nowMin) - 2.5) });
    const ticks = [1, 2, 3, 4].map((k) => box(root, 'od-dr__tick', { left: px(DR.x + 37), top: px(yOf(data.winStart + 60 * k) - 4) }, String(((Math.floor(data.winStart / 60) + k) % 24))));
    const grip = box(root, 'od-dr__grip', { left: px(DR.x + 54), top: px(DR.cy - 17) });
    const ballTop = DR.cy - DR.swellH / 2 + DR.swellH + 4;
    const end = box(root, 'od-dr__end', { left: px(DR.x + 6 - END.pad), top: px(ballTop - END.pad), width: px(END.w), height: px(END.h) });
    const endSkin = box(end, 'od-dr__endskin'), endField = box(end, 'od-dr__endfield', { left: px(END.fieldX), top: px((END.h - END.field) / 2), height: px(END.field) });
    const endIn = box(endField, 'od-dr__endin', { width: px(END.fieldW), height: px(END.field) });
    const endText = box(endIn, 'od-dr__endtext'), endCaret = box(endText, 'od-dr__endcaret');
    endText.append(h('span', '', '新建 todo…'));
    const endMic = image('assets/demo/icon-mic.svg', 'od-dr__endmic'), endSend = h('span', 'od-dr__endsend');
    endSend.append(image('assets/demo/icon-send.svg'));
    endIn.append(endMic, endSend);
    const ball = box(root, 'od-dr__ball', { left: px(DR.x + 6), top: px(ballTop) }); ball.append(h('i'));
    // tags that follow the pointer along the bars
    const tips = bars.map((b) => box(root, 'od-dr__tip', { left: px(DR.x + 62), top: px((b.top + b.bottom) / 2 - 13) }, `${b.ev.name}`));
    tips.forEach((tip, index) => { const ev = bars[index].ev, show = ev.id === 'a' ? hourText : clock; tip.append(h('em', '', `${show(ev.s)}–${show(ev.e)}`)); });   // (written as on the day's cards: the new event 8:30, the others 09:30)
    // the list (inside the panel): header, three groups, the rows, the first event as a card, and that event done. Who is running and who is
    // still to come is read off the clock when the list opens (the line of now has walked to 10:09 by then).
    const openedAt = Math.floor(walkOf(data).minute(T.open));
    const running = evs.filter((ev) => ev.s <= openedAt && ev.e > openedAt).sort((a, b) => a.e - b.e || a.s - b.s);
    const coming = evs.filter((ev) => ev.s > openedAt).sort((a, b) => a.s - b.s);
    const L = listLayout(running.length, coming.length);
    const head = box(inner, 'od-dl__head', { top: '18px' }, data.date), back = box(inner, 'od-dl__back', { top: '16px' }, '‹');
    const group = (name, count, y) => { const node = box(inner, 'od-dl__group', { top: px(y + 5) }); node.innerHTML = `<span>⌄</span>${name}<i>· ${count}</i>`; return node; };
    const ghActive = group('正在进行', running.length, L.open.ghActive), ghPend = group('待开始', coming.length, L.open.ghPend), ghDone = group('已完成', 1, L.done.ghDone);
    const dot = (color) => box(null, 'od-dl__dot', { background: color });
    const duration = (ev) => { const m = ev.e - ev.s; return m === 90 ? '1.5 小时' : m % 60 === 0 ? `${m / 60} 小时` : m > 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${m} 分`; };
    const first = running[0];
    // the running ones: a white row with a second line (when it ends and how long is left; the minutes count down)
    const runRows = running.map((ev, index) => {
      const node = box(inner, 'od-dl__row od-dl__row--active', { top: px(L.open.active[index]) });
      node.append(dot(ev.color));
      const words = box(node, 'od-dl__words'); words.innerHTML = `<b>${ev.name}</b><span>${etaText(ev, openedAt)}</span>`;
      return { ev, node, words, eta: words.querySelector('span'), active: true };
    });
    const comingRows = coming.map((ev, index) => {
      const node = box(inner, 'od-dl__row', { top: px(L.open.pending[index]) });
      node.append(dot(ev.color));
      const words = box(node, 'od-dl__words');
      words.innerHTML = `<b>${ev.name}</b><u>${duration(ev)}</u><em>${hourText(ev.s)}<s>开始</s></em>`;
      return { ev, node, words, active: false };
    });
    const rowsAll = [...runRows, ...comingRows], rowA = runRows[0].node, wordsA = runRows[0].words;
    const rowDone = box(inner, 'od-dl__row od-dl__row--done', { top: px(L.done.rowDone) });
    rowDone.append(dot('#9a9aa2'));
    const wordsDone = box(rowDone, 'od-dl__words'); wordsDone.innerHTML = `<b>${first.name}</b><u>✓ 已完成</u>`;
    const cardA = box(inner, 'od-dl__card', { top: px(L.card.card) });
    cardA.innerHTML = `<div class="od-dl__cardhead"><i style="background:${first.color}"></i><b>${first.name}</b><span>⌃</span></div><p>${etaText(first, openedAt)}</p><hr><div class="od-dl__time">${hourText(first.s)}–${hourText(first.e)}</div><div class="od-dl__kv"><span>时长</span>${duration(first)}</div><div class="od-dl__kv"><span>分类</span>生活</div>`;
    const buttons = box(cardA, 'od-dl__btns'); const tickButton = box(buttons, 'od-dl__btn od-dl__btn--dark', {}, '标为完成'); box(buttons, 'od-dl__btn', {}, '顺延 30 分钟');
    const etas = [...runRows.map((r) => r.eta), cardA.querySelector('p')];
    const group2 = [head, back, ghActive, ghPend, ghDone, rowDone, cardA, ...rowsAll.map((r) => r.node)];
    return { root, hair, strip, panel, edge, inner, bars, nowLine, diamond, ticks, grip, ball, end: { root: end, skin: endSkin, field: endField, text: endText, caret: endCaret, mic: endMic, send: endSend }, tips, yOf, colTop, L, head, back, ghActive, ghPend, ghDone, rowA, wordsA, rows: rowsAll, runRows, comingRows, running, coming, rowDone, wordsDone, cardA, tickButton, etas, group2, geo, steps };
  }

  // The welcome line that is typed at the end (Figma frame 32): Noto Sans SC Light 48, letter-spacing 20, white at 85%; lit like the cover's ATA
  // (a white glow, a violet under-glow) and a violet haze behind it. Each character condenses out of a blur; the underscore is the caret.
  function buildLine(string, glow = false) {
    const root = h('div', 'od-finale'), text = h('div', 'od-finale__text'), haze = glow ? h('i', 'od-finale__glow') : null;
    const chars = [...string].map((character) => h('span', 'od-finale__char', character));
    text.append(...chars);
    const caret = h('span', 'od-finale__caret'), blink = h('b', '', '_');
    caret.append(blink);
    if (haze) root.append(haze);
    root.append(text, caret);
    return { root, glow: haze, text, chars, caret, blink };
  }
  const buildFinale = () => buildLine(FINALE_TEXT, true);
  // The line under the logo at the very start (Figma frame 1): the same type as the ending, without the haze.
  const buildCover = () => { const line = buildLine(COVER_TEXT); line.root.classList.add('od-finale--cover'); return line; };

  function buildScene(data) {
    const overlay = h('div', 'od');
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', '欢迎使用 ATA');
    const scrim = h('div', 'od-scrim'), scene = h('div', 'od-scene');

    const brand = placeAt(h('div', 'od-brand'), POSE.brand), mark = image('assets/brand/ata-wordmark-white.png', 'od-brand__mark'), tag = h('p', 'od-brand__tag', '日程与记录');
    brand.append(mark, tag);

    // everything that lives in Figma's frame coordinates (the day, the chat, the drawer) sits on one layer
    const fx = h('div', 'od-fx');
    const day = buildDay(data), chat = buildChat(data), dr = buildDrawer(data);
    fx.append(day.root, chat.root, dr.root);

    const bar = buildBar(); placeAt(bar.root, POSE.bar0);
    const pending = buildPending(data); placeAt(pending.root, POSE.pending0);

    const finale = buildFinale(); placeAt(finale.root, POSE.finale);
    const cover = buildCover(); placeAt(cover.root, POSE.cover);
    // the line under each picture, and the pager (four dashes) at the foot of the stage
    const hint = h('p', 'od-hint');
    const pager = h('div', 'od-pager'); pager.setAttribute('role', 'group'); pager.setAttribute('aria-label', '演示进度');
    const dashes = [0, 1, 2, 3].map((index) => { const dash = h('button', 'od-pager__dash'); dash.type = 'button'; dash.setAttribute('aria-label', `第 ${index + 1} 段`); pager.append(dash); return dash; });
    placeAt(pager, at(PAGER.x, PAGER.y));

    const skip = h('button', 'od-skip', '跳过'); skip.type = 'button';
    const clockNode = h('i'); clockNode.hidden = true;
    const cursor = buildCursor(), ripple = h('i', 'od-ripple');
    scene.append(brand, fx, bar.root, pending.root, ripple, cursor, cover.root, finale.root, hint, pager);
    overlay.append(scrim, scene, skip, clockNode);
    return { overlay, scrim, scene, fx, brand, mark, tag, bar, pending, day, chat, dr, skip, cursor, ripple, clockNode, finale, cover, hint, pager, dashes };
  }

  // ---- the storyboard: who moves when -----------------------------------------------------------------------------------------
  function compose(scene, data) {
    const anims = [], used = new Map(), syncs = [];
    // Every animation is kept "unfinished" (a long end delay changes nothing visible: the fill still holds the last frame), so
    // pausing, resuming and scrubbing never makes the browser rewind a finished one to 0. Only the clock really ends.
    const KEEP = 600000;
    // The first animation of a property holds its starting state before it begins (fill: both); later ones only apply from
    // their own start, so a chain of moves on one element never overrides the move before it.
    function A(node, frames, delay, duration, easing = EASE.out, endDelay = KEEP) {
      const props = Object.keys(frames[0]).filter((key) => key !== 'offset' && key !== 'easing');
      const seen = used.get(node) || new Set();
      const fresh = props.every((prop) => !seen.has(prop));
      props.forEach((prop) => seen.add(prop));
      used.set(node, seen);
      const anim = node.animate(frames, { delay, duration, easing, endDelay, fill: fresh ? 'both' : 'forwards' });
      // Browsers drop a finished animation once later ones cover it; keeping them all is what lets the story be scrubbed backwards.
      anim.persist?.();
      anims.push(anim);
    }
    const fade = (from, to) => [{ opacity: from }, { opacity: to }];
    // A motion through waypoints on the shared clock: [time, value, easing?] points; each leg eases on its own.
    function track(node, prop, points, easing = EASE.cursor) {
      const first = points[0][0], last = points[points.length - 1][0], span = Math.max(1, last - first);
      let before = 0;
      const frames = points.map((point, index) => {
        const offset = index === 0 ? 0 : index === points.length - 1 ? 1 : Math.max(before, Math.min(1, (point[0] - first) / span));
        before = offset;
        const frame = { [prop]: point[1], offset };
        if (index < points.length - 1) frame.easing = point[2] || easing;
        return frame;
      });
      A(node, frames, first, span, 'linear');
    }
    // A drop arriving: it lands with a little overshoot (transform) while it condenses out of a blur (opacity, filter).
    function arrive(node, pose, delay, rise, duration = 720, scale = .94) {
      A(node, [{ transform: tf(pose[0] + (rise[0] || 0), pose[1] + (rise[1] || 0), scale) }, { transform: tf(pose[0], pose[1], 1) }], delay, duration, EASE.pop);
      A(node, [{ opacity: 0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)' }], delay, Math.min(duration, 520), EASE.out);
    }
    const move = (node, from, to, delay, duration, easing = EASE.glide) => A(node, [{ transform: tf(from[0], from[1]) }, { transform: tf(to[0], to[1]) }], delay, duration, easing);
    const rise = (node, delay, dy = 14, duration = 560) => A(node, [{ opacity: 0, transform: `translateY(${dy}px)` }, { opacity: 1, transform: 'translateY(0px)' }], delay, duration, EASE.out);
    const frameAt = (x, y) => at(x, y);

    const { bar, pending, day, chat, dr, cursor, ripple } = scene;
    const cards = day.cards, cardH = pending.root.offsetHeight || PENDING.h;

    // (the ripple is only there while it spreads: without this its first run would hold its first picture, a grey dot, from the very start)
    A(ripple, fade(0, 0), 0, 1, 'linear');
    // A line typed character by character: each character condenses out of a blur; the underscore is the caret — it waits at the start, steps along
    // with the typing, then blinks (it never ends: a blink that keeps going on the story's clock).
    function typeLine(line, appear, start, step, keepCaret = true, reveal = 320) {
      A(line.root, fade(0, 1), appear, 1, 'linear');
      line.chars.forEach((character, index) => A(character, [{ opacity: 0, filter: 'blur(7px)', transform: 'translateY(6px)' }, { opacity: 1, filter: 'blur(0px)', transform: 'translateY(0px)' }], start + index * step, reveal, EASE.out));
      const end = start + line.chars.length * step;
      A(line.caret, fade(0, 1), appear + 200, 300, 'linear');
      A(line.caret, [{ transform: 'translateX(0px)' }, { transform: `translateX(${line.chars.length * FINALE_PITCH}px)` }], start, line.chars.length * step, `steps(${line.chars.length}, start)`);
      if (!keepCaret) { A(line.caret, fade(1, 0), end + 350, 300, 'linear'); return end; }              // (the cover's line is left without it, as the design draws it)
      const blink = line.blink.animate([{ opacity: 1 }, { opacity: 1, offset: .55 }, { opacity: 0, offset: .56 }, { opacity: 0 }], { delay: end, duration: 1100, iterations: Infinity, fill: 'backwards' });
      blink.persist?.(); blink.endless = true; anims.push(blink);
      return end;
    }
    // 1 · cover (no pager yet: it comes in when the bar opens). The logo comes up; then the line under it surfaces slowly, the whole line at once (not
    //     character by character, and with no caret), is held for a moment, and draws slowly up and away — only then does the ball drop from above.
    A(scene.cover.root, fade(0, 1), T.cover - 200, 1, 'linear');
    scene.cover.chars.forEach((character) => A(character, [{ opacity: 0, filter: 'blur(10px)', transform: 'translateY(6px)' }, { opacity: 1, filter: 'blur(0px)', transform: 'translateY(0px)' }], T.cover, T.coverIn, 'cubic-bezier(.3, .1, .3, 1)'));
    A(scene.cover.root, [{ opacity: 1, transform: tf(POSE.cover[0], POSE.cover[1]) }, { opacity: 0, transform: tf(POSE.cover[0], POSE.cover[1] - 36) }], T.coverOut, T.coverOutMs, 'cubic-bezier(.45, .05, .5, .95)');
    A(scene.scrim, fade(0, 1), T.scrim, 600, 'ease-out');
    // (the logo comes up slowly: its fade is a long soft S-curve of its own — the rise, which settles early, would make it pop in — and the tag follows)
    A(scene.mark, fade(0, 1), T.mark, T.markMs, EASE.fadeIn);
    A(scene.mark, [{ transform: 'translateY(12px)' }, { transform: 'translateY(0px)' }], T.mark, T.markMs, EASE.rise);
    A(scene.tag, fade(0, 1), T.tag, T.tagMs, EASE.fadeIn);
    A(scene.tag, [{ transform: 'translateY(12px)' }, { transform: 'translateY(0px)' }], T.tag, T.tagMs, EASE.rise);
    // 2 · a + shows and hides ONCE, slowly, alone, under the logo, in the middle of the screen (no ball; a soft, not-quite-white + — peak opacity PLUS_PEAK —
    //     that fades in over 0.9 s, holds a beat, and fades out over 0.9 s); then the bar opens out of the spot it was in
    const plusAt = [-BAR.plus, POSE.bar0[1]];
    A(bar.root, fade(0, 1), T.plus, 1, 'linear');
    A(bar.cta, [
      { opacity: 0, offset: 0, easing: EASE.fadeIn }, { opacity: PLUS_PEAK, offset: .45, easing: 'linear' }, { opacity: PLUS_PEAK, offset: .55, easing: EASE.fadeIn },
      { opacity: 0, offset: 1 }
    ], T.plus, T.plusMs, 'linear');
    // 3 · then the bar opens to the right out of the +, and drifts left so the finished bar sits in the middle; the four dashes of the pager appear with it
    A(scene.pager, fade(0, 1), T.unfold, 700, 'ease-out');
    A(bar.root, [{ transform: tf(plusAt[0], plusAt[1]) }, { transform: tf(POSE.bar0[0], POSE.bar0[1]) }], T.unfold, 900, EASE.unfold);   // same ease as the glass: the right edge only moves right
    A(bar.skin, [{ width: px(BAR.h) }, { width: px(BAR.w) }], T.unfold, 900, EASE.unfold);
    A(bar.skin, fade(0, 1), T.unfold, 280, EASE.out);
    A(bar.fieldSkin, [{ width: px(BAR.fieldCta) }, { width: px(BAR.field) }], T.unfold + 70, 860, EASE.unfold);
    A(bar.fieldSkin, fade(0, 1), T.unfold + 70, 300, EASE.out);
    // (the white + is already gone when the bar opens: the bar's plain dark + fades in where it was)
    A(bar.plus, fade(0, .6), T.unfold + 420, 420, EASE.out);          // (the + is drawn at 60%)
    // what lives in the bar shows as the opening edge passes it
    A(bar.text, fade(0, 1), T.unfold + 300, 360, EASE.out);
    [bar.mic, bar.send, bar.toggle].forEach((node, index) => A(node, [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'translateX(0px)' }], T.unfold + 480 + index * 80, 460, EASE.out));
    // 3b · the first sentence is SPOKEN: before it is written, the field shows a voice waveform (thin bars that rise and fall like a voice, strongest in the
    //      middle of the picture, quiet at the start and at the end), the mic pulses, and the caret is away; the waveform sinks flat and then the text comes in
    const bump = (k, K) => Math.pow(Math.sin(Math.PI * (k + .5) / (K + 1)), .7);
    const waveSteps = Math.round(T.voiceMs / WAVE.step);
    A(bar.placeholder, fade(1, 0), T.voice - 40, 160, 'linear');
    A(bar.caret, fade(1, 0), T.voice - 40, 120, 'linear');
    A(bar.wave, fade(0, 1), T.voice, 220, 'linear');
    A(bar.wave, fade(1, 0), T.type - 180, 180, 'linear');
    // The waveform GROWS, from short to long: it starts as nothing at the left end and a new bar comes in on its right every few milliseconds (each one rises out of
    // flat as it arrives), so the line of bars lengthens across the field while the voice goes on; once it is full length it carries on, then sinks flat.
    const growMs = Math.round(T.voiceMs * .6);
    bar.waveBars.forEach((node, index) => {
      const arrives = Math.round(120 + index / (WAVE.bars - 1) * growMs), born = Math.ceil(arrives / WAVE.step);
      const envelope = .3 + .7 * Math.pow(Math.sin(Math.PI * (index + .5) / WAVE.bars), 1.4);
      A(node, [{ opacity: 0 }, { opacity: .72 }], T.voice + arrives, 160, 'ease-out');
      const frames = Array.from({ length: waveSteps + 1 }, (_, k) => {
        const wobble = .3 + .7 * Math.abs(Math.sin(1.9 * k + .83 * index) * Math.cos(.7 * k - .41 * index + 1));
        const level = k <= born || k === waveSteps ? .12 : Math.max(.12, Math.min(1, .12 + .88 * envelope * bump(k - 1, waveSteps - 1) * wobble * 1.15));
        return { transform: `scaleY(${level.toFixed(3)})`, offset: +(k / waveSteps).toFixed(4), easing: 'ease-in-out' };
      });
      A(node, frames, T.voice, T.voiceMs, 'linear');
    });
    A(bar.mic, [{ transform: 'scale(1)', offset: 0, easing: 'ease-in-out' }, { transform: 'scale(1.22)', offset: .25, easing: 'ease-in-out' }, { transform: 'scale(1)', offset: .5, easing: 'ease-in-out' }, { transform: 'scale(1.22)', offset: .75, easing: 'ease-in-out' }, { transform: 'scale(1)', offset: 1 }], T.voice, T.voiceMs, 'linear');
    A(bar.caret, fade(0, 1), T.type - 20, 120, 'linear');
    // 4 · the sentence is typed (one step per character)
    A(bar.typedA, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], T.type, T.typeMs, 'steps(6, end)');
    A(bar.typedC, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 100% 0 0)' }], 0, 1, 'linear');
    A(bar.caret, [{ transform: 'translateX(0px)' }, { transform: 'translateX(73px)' }], T.type, T.typeMs, 'steps(6, end)');
    // 5 · the logo steps aside, the pending card pops up above the bar
    A(scene.brand, [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(6px)' }], T.brandOut, 460, EASE.in);
    A(scene.brand, [{ transform: tf(POSE.brand[0], POSE.brand[1]) }, { transform: tf(POSE.brand[0], POSE.brand[1] - 12) }], T.brandOut, 460, EASE.in);
    arrive(pending.root, POSE.pending0, T.pending, [0, 26], 760, .92);
    // 6 · the bar and the card glide down; the day's hour lines draw themselves in
    move(bar.root, POSE.bar0, POSE.bar1, T.glide, 760);
    move(pending.root, POSE.pending0, POSE.pending1, T.glide, 760);
    day.labels.forEach((label, index) => A(label, [{ opacity: 0, transform: 'translateY(-25px)' }, { opacity: 1, transform: 'translateY(0px)' }], T.axis + index * 70, 760, EASE.rise));
    day.lines.forEach((line, index) => A(line, [{ opacity: 0, transform: 'scaleX(0)' }, { opacity: 1, transform: 'scaleX(1)' }], T.axis + 120 + index * 70, 900, EASE.out));
    A(day.nowLine, [{ opacity: 0, transform: 'scaleX(0)' }, { opacity: 1, transform: 'scaleX(1)' }], T.axis + 300, 800, EASE.out);
    A(day.pill, [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, transform: 'scale(1)' }], T.axis + 420, 600, EASE.pop);
    // ... and from the moment it shows, the pointer behind the day never stops walking down: it arrives at the end of the first event
    //     (the bottom of its card once the chat has made it 2 hours) exactly when that event completes. The time on the capsule is the minute it has
    //     walked to (8:05 → 10:30).
    const walk = walkOf(data), nowEnd = CARDS.a.y + CARDS.a.h + GROW;
    track(day.pill, 'top', [[T.walk, px(data.nowY - 6)], [T.done, px(nowEnd - 6)]], 'linear');
    track(day.nowLine, 'top', [[T.walk, px(data.nowY)], [T.done, px(nowEnd)]], 'linear');
    syncs.push((ms) => { const text = hourText(Math.floor(walk.minute(ms))); if (day.pillTime.textContent !== text) day.pillTime.textContent = text; });
    // 7 · a mouse arrives, travels to 「确认加入日程」 along a soft arc and clicks it (the button dips, a ring spreads from the tip)
    const press = pending.confirm, [pressX, pressY] = within(press, pending.root);
    const tip = [POSE.pending1[0] + pressX + press.offsetWidth / 2, POSE.pending1[1] + pressY + press.offsetHeight / 2];
    const ctrl = [tip[0] + 190, tip[1] + 20], begin = [tip[0] + 250, tip[1] + 190];
    const path = Array.from({ length: 9 }, (_, index) => {
      const u = index / 8, a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;   // a quadratic curve begin → ctrl → tip
      return { transform: tf(a * begin[0] + b * ctrl[0] + c * tip[0], a * begin[1] + b * ctrl[1] + c * tip[1]), offset: u };
    });
    A(cursor, path, T.cursor, T.click - T.cursor, EASE.cursor);
    A(cursor, [{ opacity: 0 }, { opacity: 1 }], T.cursor, 240, 'linear');
    A(cursor, [{ transform: tf(tip[0], tip[1], 1), easing: EASE.swell }, { transform: tf(tip[0], tip[1], .8), offset: .4, easing: EASE.swell }, { transform: tf(tip[0], tip[1], 1) }], T.click, 260, 'linear');
    A(cursor, [{ transform: tf(tip[0], tip[1]) }, { transform: tf(tip[0] + 30, tip[1] + 40) }], T.click + 360, 620, EASE.out);
    A(cursor, fade(1, 0), T.click + 420, 520, 'ease-in');
    A(press, [{ transform: 'scale(1)', easing: EASE.swell }, { transform: 'scale(.93)', offset: .4, easing: EASE.swell }, { transform: 'scale(1)' }], T.click, 240, 'linear');
    A(ripple, [{ transform: tf(tip[0], tip[1], .3), opacity: .9 }, { transform: tf(tip[0], tip[1], 2.6), opacity: 0 }], T.click, 560, EASE.out);
    // 8 · the pending card folds into the day: it shrinks onto the day's first small card (frame 6) while that card appears there
    const slot = frameAt(CARD_SMALL.x, CARD_SMALL.y);
    A(pending.root, [{ transform: tf(POSE.pending1[0], POSE.pending1[1], 1, 1), opacity: 1 }, { transform: tf(slot[0], slot[1], CARD_SMALL.w / PENDING.w, CARD_SMALL.h / cardH), opacity: 0 }], T.morph, 700, EASE.glide);
    A(pending.inner, fade(1, 0), T.morph, 260, 'linear');
    const cardA = cards.a.root;
    A(cardA, [{ left: px(CARD_SMALL.x - DAY_X), top: px(CARD_SMALL.y), width: px(CARD_SMALL.w) }, { left: px(CARDS.a.x - DAY_X), top: px(CARDS.a.y), width: px(CARDS.a.w) }], T.fill, T.fillMs, EASE.glide);
    A(cardA, [{ opacity: 0, transform: 'translate(0px, -8px) scale(.6, .4)' }, { opacity: 1, transform: 'translate(0px, 0px) scale(1, 1)' }], T.morph + 260, 720, EASE.pop);
    // 9 · the day fills: first the card flows to its time and lands (T.fill, T.fillMs), and only then do the other four fade in slowly, one after the other (T.others);
    //     the sentence clears from the bar (frame 7)
    ['e', 'd', 'b', 'c'].forEach((id, index) => A(cards[id].root, fade(0, 1), T.others + index * T.othersStep, T.othersMs, EASE.fadeIn));      // (slowly, one after the other: a plain fade-in)
    A(bar.typedA, fade(1, 0), T.fill, 300, EASE.out);
    A(bar.placeholder, fade(0, 1), T.fill + 120, 320, EASE.out);          // the bar is empty again: the placeholder is back
    A(bar.caret, [{ transform: 'translateX(73px)' }, { transform: 'translateX(0px)' }], T.fill, 260, EASE.out);
    // 10 · the new sentence is typed where the bar is (frame 7); the mouse comes to the send arrow and clicks it
    const sentence = bar.typedC.offsetWidth || 150;
    A(bar.placeholder, fade(1, 0), T.type2 - 40, 160, 'linear');
    A(bar.typedC, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], T.type2, T.type2Ms, 'steps(13, end)');
    A(bar.caret, [{ transform: 'translateX(0px)' }, { transform: `translateX(${sentence}px)` }], T.type2, T.type2Ms, 'steps(13, end)');
    const sendLocal = within(bar.send, bar.root);
    const sendTip = [POSE.bar1[0] + sendLocal[0] + bar.send.offsetWidth / 2, POSE.bar1[1] + sendLocal[1] + bar.send.offsetHeight / 2];
    A(cursor, fade(0, 1), T.sendCursor, 240, 'linear');
    A(cursor, fade(1, 0), T.chat + 250, 400, 'ease-in');
    track(cursor, 'transform', [
      [T.sendCursor, tf(sendTip[0] + 170, sendTip[1] + 130)], [T.send - 90, tf(sendTip[0], sendTip[1])], [T.send, tf(sendTip[0], sendTip[1], .8)], [T.send + 140, tf(sendTip[0], sendTip[1])],
      [T.chat + 650, tf(sendTip[0] + 60, sendTip[1] + 90)]
    ], EASE.cursor);
    A(ripple, [{ transform: tf(sendTip[0], sendTip[1], .3), opacity: .9 }, { transform: tf(sendTip[0], sendTip[1], 2.6), opacity: 0 }], T.send, 560, EASE.out);
    A(bar.send, [{ transform: 'scale(1)', easing: EASE.swell }, { transform: 'scale(.82)', offset: .4, easing: EASE.swell }, { transform: 'scale(1)' }], T.send, 240, 'linear');

    // 11 · after the click it is ONE motion (frames 7 → 14): the bar shortens and settles at the foot of the chat panel while the (transparent)
    //      panel is pulled up out of that spot, and the day slides left with them; the sentence becomes a bubble, the question condenses
    const chatInput = [CHAT.x + 14.5 - 5 - FRAME.w / 2, CHAT.y + 434.5 - 5 - FRAME.h / 2];    // where the bar's root must sit so that its white field is the panel's input
    const rising = 1000, foot = 72, lift = 'cubic-bezier(.35, .15, .2, 1)';   // one ease for all of it, so the bar and the panel keep step                                                                   // the panel starts as just the strip round its input
    A(chat.root, [{ top: px(CHAT.y + CHAT.h - foot), height: px(foot) }, { top: px(CHAT.y), height: px(CHAT.h) }], T.chat, rising, lift);
    A(chat.root, fade(0, 1), T.chat, 260, 'linear');
    A(day.root, [{ transform: 'translateX(0px)' }, { transform: `translateX(${DAY_SHIFT.chatOpen}px)` }], T.chat, rising, EASE.glide);
    A(bar.root, [{ transform: tf(POSE.bar1[0], POSE.bar1[1]) }, { transform: tf(chatInput[0], chatInput[1]) }], T.chat, rising, lift);
    A(bar.root, [{ width: px(BAR.w) }, { width: px(BAR.chatField + 44) }], T.chat, rising, lift);
    A(bar.skin, [{ width: px(BAR.w) }, { width: px(BAR.chatField + 44) }], T.chat, rising, lift);
    A(bar.skin, fade(1, 0), T.chat + 150, 450, 'linear');
    A(bar.toggle, fade(1, 0), T.chat, 300, 'linear');
    A(bar.fieldSkin, [{ width: px(BAR.field) }, { width: px(BAR.chatField) }], T.chat, rising, lift);
    A(bar.typedC, fade(1, 0), T.chat + 80, 320, 'linear');
    A(bar.caret, fade(1, 0), T.chat + 80, 200, 'linear');
    A(bar.root, fade(1, 0), T.chat + rising - 150, 300, 'linear');
    A(chat.input, fade(0, 1), T.chat + rising - 200, 350, 'linear');
    A(chat.head, fade(0, 1), T.chat + 450, 400, EASE.out);
    A(chat.rule, fade(0, 1), T.chat + 450, 400, EASE.out);
    A(chat.bubbleRow, [{ opacity: 0, transform: 'translate(-12px, 260px) scale(.7, .7)' }, { opacity: 1, transform: 'translate(0px, 0px) scale(1, 1)' }], T.chat + 650, 850, EASE.pop);
    rise(chat.said, T.chat + 1300);
    A(chat.card, [{ opacity: 0, transform: 'translateY(26px) scale(.96, .96)' }, { opacity: 1, transform: 'translateY(0px) scale(1, 1)' }], T.ask, 800, EASE.pop);
    chat.cardParts.forEach((part, index) => rise(part, T.ask + 380 + index * 110));

    // 12 · the slider (frames 14 → 15): the mouse takes the end handle and drags it ONCE, out to +2 hours (no stops on the way), holds, and pulls it
    //     back to +1. The card in the day grows with the handle and the cards under it move down. The end time on the tag and on the card is read
    //     off the slider's own width (snapped to 15 minutes), so it always says where the handle is.
    const grip = chat.grip1, gripAt = within(grip, scene.fx), handle0 = frameAt(gripAt[0] + 7, gripAt[1] + 7);
    const hx = (len) => handle0[0] + (len - 1) * SLIDER.pxHour;
    const outEnd = T.stretch + T.stretchMs, backEnd = T.back + T.backMs, OUT = 2, KEPT = 1;                   // hours added at the far end and after the pull back
    const grown = (hours) => ({ width: SLIDER.pxHour * (1 + hours), shift: SLIDER.pxHour * hours, card: CARDS.a.h + GROW * hours, push: GROW * hours + GROW_GAP });
    const far = grown(OUT), kept = grown(KEPT);
    track(chat.span, 'width', [[T.stretch, `${SLIDER.pxHour}px`], [outEnd, `${far.width}px`], [T.back, `${far.width}px`], [backEnd, `${kept.width}px`]], EASE.drag);
    track(grip, 'transform', [[T.stretch, 0], [outEnd, far.shift], [T.back, far.shift], [backEnd, kept.shift]].map(([t, x]) => [t, `translateX(${x}px)`]), EASE.drag);
    track(cardA, 'height', [[T.stretch, `${CARDS.a.h}px`], [outEnd, `${far.card}px`], [T.back, `${far.card}px`], [backEnd, `${kept.card}px`]], EASE.drag);
    ['b', 'c', 'd', 'e'].forEach((id) => track(cards[id].root, 'transform', [[T.stretch, 0], [outEnd, far.push], [T.back, far.push], [backEnd, kept.push]].map(([t, y]) => [t, `translate(0px, ${y}px) scale(1, 1)`]), EASE.drag));
    syncs.push(() => {
      const end = data.s + Math.round(chat.span.offsetWidth / SLIDER.pxHour * 60 / 15) * 15, text = hourText(end);
      if (chat.tag.textContent !== text) chat.tag.textContent = text;
      const range = `${hourText(data.s)}-${text}`;
      if (cards.a.range.textContent !== range) cards.a.range.textContent = range;
    });
    // the end time next to the handle: from the moment it is held until just after it is let go
    track(chat.tag, 'opacity', [[T.press, 0], [T.press + 220, 1], [T.release + 200, 1], [T.release + 500, 0]], 'linear');
    // the mouse: arrives at the handle, presses, drags along, lets go and leaves
    const hy = handle0[1];
    const press0 = tf(hx(1), hy, .84), carry = (l, y = hy) => tf(hx(l), y, .88);
    A(cursor, [{ opacity: 0 }, { opacity: 1 }], T.grab, 260, 'linear');
    A(cursor, fade(1, 0), T.release + 250, 380, 'ease-in');
    track(cursor, 'transform', [
      [T.grab, tf(hx(1) + 150, hy + 120)], [T.press - 150, tf(hx(1), hy)], [T.press + 80, press0],
      [outEnd, carry(1 + OUT, hy + 1)], [T.back, carry(1 + OUT, hy)], [backEnd, carry(1 + KEPT, hy - 1)],
      [T.release, tf(hx(1 + KEPT), hy, 1)], [T.release + 900, tf(hx(1 + KEPT) + 60, hy + 80, 1)]
    ], EASE.drag);
    A(ripple, [{ transform: tf(hx(1), hy, .3), opacity: .9 }, { transform: tf(hx(1), hy, 2.6), opacity: 0 }], T.press, 560, EASE.out);

    // 13 · the chat closes (frame 16): the panel leaves, the day slides to the right
    A(chat.root, [{ opacity: 1, transform: 'translate(0px, 0px) scale(1, 1)' }, { opacity: 0, transform: `translate(${CHAT.enter + 10}px, 0px) scale(.97, .97)` }], T.close, 700, EASE.in);
    A(day.root, [{ transform: `translateX(${DAY_SHIFT.chatOpen}px)` }, { transform: `translateX(${DAY_SHIFT.drawer}px)` }], T.close, 1000, EASE.glide);
    // the line at the screen's edge draws itself in
    A(dr.hair, [{ opacity: 0, transform: 'scaleY(0)' }, { opacity: 1, transform: 'scaleY(1)' }], T.line, 900, EASE.out);

    composeDrawer(scene, data, { A, track, fade, rise, arrive, frameAt, anims, syncs });

    // 14 · everything leaves; the welcome line is typed where the bar used to come back (Figma frame 32)
    const finale = scene.finale;
    // (opacity only: a filter on these would cut the glass inside them off from what is behind)
    // (slowly, all together: the day, the drawer and the four dashes of the pager; the part's line goes with them, see showHint. The dashes do not come
    //  back for the welcome line.)
    const leave = 'cubic-bezier(.4, 0, .25, 1)';
    A(day.root, fade(1, 0), T.out, T.outMs, leave);
    A(dr.root, fade(1, 0), T.out, T.outMs, leave);
    A(scene.pager, fade(1, 0), T.out, T.outMs, leave);
    A(finale.glow, fade(0, 1), T.finale, 1400, 'ease-out');
    typeLine(finale, T.finale, T.finaleType, T.finaleStep, true, T.finaleReveal);
    // the shared clock (the story ends when the line is typed)
    A(scene.clockNode, fade(0, 0), 0, T.total, 'linear', 0);
    anims.clock = anims[anims.length - 1];
    // the few texts that count with the clock (the minutes left in the list)
    anims.sync = (ms) => syncs.forEach((sync) => sync(ms));
    return anims;
  }

  // ---- the drawer chapter: the line opens into the strip, event bars (the day lights up as the mouse crosses them), the list ------------
  function composeDrawer(scene, data, kit) {
    const { A, track, fade, rise, frameAt, syncs } = kit;
    const { dr, day, cursor, ripple } = scene, cards = day.cards, L = dr.L;
    const X = DR.x, cy = DR.cy, evs = dr.bars;                       // the bars of the events in the window, in the order of their start
    const swellTop = cy - DR.swellH / 2, openTop = cy - DR.openH / 2;
    const colTop = dr.colTop, yOf = dr.yOf;
    const walk = walkOf(data);
    // The pale (past) part of a bar: down to the line of now, with a soft front. The front's fade is pushed past the bar's end as the bar
    // runs out, so a finished event is pale all over.
    const FRONT = 17;
    const pale = (minute, g) => { const size = g.bottom - g.top, passed = clamp(yOf(minute) - g.top, 0, size); return passed > 0 ? passed + 3 + FRONT * passed / size : 0; };
    const barMid = (g) => [X + swellLaneX(g.ev.lane) + 4, (g.top + g.bottom) / 2];   // where the mouse rests on a bar
    // where a bar's dot lands: on its row in the list (the running ones come first, then the ones to come)
    const rowFor = (g) => dr.rows.find((r) => r.ev.id === g.ev.id), rowTop = (g) => { const r = rowFor(g); return r.active ? L.open.active[dr.runRows.indexOf(r)] + 14.5 : L.open.pending[dr.comingRows.indexOf(r)] + 13.5; };
    const dotAt = (index) => [X + 20, openTop + rowTop(evs[index])];
    const t = T;
    const curve = 'cubic-bezier(.65, 0, .35, 1)';

    // 1 · the line becomes the strip, with its frame; the bars and the line of "now" appear
    A(dr.hair, fade(1, 0), t.rest, 500, 'linear');
    A(dr.strip, [{ opacity: 0, transform: 'scaleX(.6)' }, { opacity: 1, transform: 'scaleX(1)' }], t.rest, 700, EASE.out);
    dr.strip.style.transformOrigin = `${X}px 50%`;
    evs.forEach((g, index) => {
      A(g.bar, fade(0, 1), t.rest + 200 + index * 90, 500, EASE.out);
    });
    A(dr.nowLine, fade(0, 1), t.rest + 350, 400, EASE.out); A(dr.diamond, fade(0, 1), t.rest + 350, 400, EASE.out);
    // the line of now and the pale part of every bar walk on, on the story's clock, until the first event is over
    track(dr.nowLine, 'top', [[t.rest, px(yOf(walk.minute(t.rest)))], [t.done, px(yOf(data.keptEnd))]], 'linear');
    track(dr.diamond, 'top', [[t.rest, px(yOf(walk.minute(t.rest)) - 2.5)], [t.done, px(yOf(data.keptEnd) - 2.5)]], 'linear');
    evs.forEach((g) => {
      const points = [[t.rest, pale(walk.minute(t.rest), g)]], reached = walk.timeOf(g.ev.s);
      if (reached > t.rest && reached < t.done) points.push([reached, 0]);
      points.push([t.done, pale(walk.minute(t.done), g)]);
      track(g.pale, 'height', points.map(([when, value]) => [when, px(value)]), 'linear');
    });
    // the mouse comes in from the lower right
    const rest = frameAt(X + 24, 470);
    A(cursor, [{ opacity: 0 }, { opacity: 1 }], t.cursorIn, 300, 'linear');
    track(cursor, 'transform', [[t.cursorIn, tf(...frameAt(X + 260, 590))], [t.swell - 100, tf(...rest)]], EASE.cursor);

    // 2 · the strip swells: the glass panel, bars 8 wide, hour ticks, the grip, the + ball; the line of now gets longer
    A(dr.strip, fade(1, 0), t.swell, 450, 'linear');
    A(dr.panel, [{ opacity: 0, width: '14px' }, { opacity: 1, width: px(DR.swellW) }], t.swell, 900, EASE.unfold);
    A(dr.edge, fade(0, 1), t.swell, 500, 'linear');
    evs.forEach((g, index) => {
      A(g.bar, [{ left: px(X + restLaneX(g.ev.lane)), width: '4px' }, { left: px(X + swellLaneX(g.ev.lane)), width: '8px' }], t.swell, 900, EASE.unfold);
      A(g.ring, fade(0, 0), 0, 1, 'linear');
    });
    A(dr.nowLine, [{ width: px(NOW_LINE.rest) }, { width: px(NOW_LINE.swollen) }], t.swell, 900, EASE.unfold);
    A(dr.diamond, [{ left: px(X + NOW_LINE.rest - 3) }, { left: px(X + NOW_LINE.swollen - 3) }], t.swell, 900, EASE.unfold);
    dr.ticks.forEach((tick, index) => A(tick, fade(0, 1), t.swell + 400 + index * 60, 400, EASE.out));
    A(dr.grip, [{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'translateX(0px)' }], t.swell + 450, 450, EASE.out);
    A(dr.ball, [
      { opacity: 0, transform: 'translateY(-30px) scale(.5, .7)', offset: 0, easing: 'cubic-bezier(.5, 0, .9, .6)' },
      { opacity: 1, transform: 'translateY(2px) scale(1.12, .9)', offset: .5, easing: EASE.swell },
      { opacity: 1, transform: 'translateY(0px) scale(.97, 1.04)', offset: .76, easing: EASE.swell },
      { opacity: 1, transform: 'translateY(0px) scale(1, 1)', offset: 1 }
    ], t.swell + 400, 840, 'linear');
    // the mouse rests on the first bar: its tag shows and the first event lights up in the day
    const mids = evs.map(barMid);
    const first = frameAt(X + swellLaneX(0) + 4, (evs[0].top + Math.min(evs[0].bottom, evs[0].top + 90)) / 2);
    track(cursor, 'transform', [[t.swell + 300, tf(...rest)], [t.hover - 100, tf(...first)]], EASE.cursor);

    // 4 · the mouse comes down the first three bars once, slowly: each bar's tag shows and its event lights up in the day (the others step back)
    //     while the mouse is on it, then the mouse moves on to the next. The first bar is lit from the moment the mouse rests on it, and not again.
    const HOVERED = 3, dwell = 800, step = 900;
    const sweepAt = evs.slice(0, HOVERED).map((g, index) => t.sweep + index * step);       // the moment the mouse is in the middle of bar i
    const lastHovered = mids[HOVERED - 1], away = frameAt(X + 60, lastHovered[1] + 70);
    track(cursor, 'transform', [[t.hover, tf(...first)], ...mids.slice(0, HOVERED).map((m, index) => [sweepAt[index], tf(...frameAt(m[0], m[1]))]), [t.sweepEnd + 200, tf(...away)]], EASE.drag);
    // light-ups: [bar index, start, end]
    const periods = sweepAt.map((at, index) => [index, index === 0 ? t.hover : at - dwell / 2, at + dwell / 2]);
    const ids = evs.map((g) => g.ev.id);
    const hover = (index) => periods.filter((p) => p[0] === index);
    evs.forEach((g, index) => {
      const mine = hover(index), tip = dr.tips[index], pts = [];
      for (const p of mine) pts.push([p[1] - 90, 0], [p[1] + 60, 1], [p[2] - 60, 1], [p[2] + 90, 0]);
      const dedupe = (list) => { const out = []; for (const point of list) { if (out.length && point[0] <= out[out.length - 1][0]) point[0] = out[out.length - 1][0] + 1; out.push(point); } return out; };
      if (pts.length) { track(tip, 'opacity', dedupe(pts), 'linear'); track(g.ring, 'opacity', dedupe(pts.map((point) => [point[0], point[1]])), 'linear'); }
      else { A(tip, fade(0, 0), 0, 1, 'linear'); A(g.ring, fade(0, 0), 0, 1, 'linear'); }
    });
    // the day: a ring round the lit event, the others dimmed (the ticked event stays lit while the list is used)
    const lit = [...periods, [0, t.card, t.done + 700]];
    const cuts = [...new Set(lit.flatMap((p) => [p[1], p[2]]))].sort((x, y) => x - y);
    const clean = (list) => { const out = []; for (const point of list) { if (out.length && point[0] <= out[out.length - 1][0]) point[0] = out[out.length - 1][0] + 1; out.push(point); } return out; };
    // (every card of the day takes part, also one that has no bar)
    const allIds = [...ids, ...Object.keys(cards).filter((id) => !ids.includes(id))];
    allIds.forEach((id, index) => {
      const card = cards[id], ringPts = [], dimPts = [[cuts[0] - 60, 0]];
      for (const p of lit.filter((q2) => q2[0] === index)) ringPts.push([p[1] - 90, 0], [p[1] + 60, 1], [p[2] - 60, 1], [p[2] + 90, 0]);
      // dim: .5 while another event is lit, 0 while this one is
      for (let k = 0; k < cuts.length - 1; k++) {
        const middle = (cuts[k] + cuts[k + 1]) / 2, here = lit.filter((p) => middle >= p[1] && middle <= p[2]);
        const value = here.length && !here.some((p) => p[0] === index) ? .5 : 0;
        dimPts.push([cuts[k] + 60, value], [cuts[k + 1] - 60, value]);
      }
      dimPts.push([cuts[cuts.length - 1] + 60, 0]);
      if (ringPts.length) track(card.hl, 'opacity', clean(ringPts), 'linear'); else A(card.hl, fade(0, 0), 0, 1, 'linear');
      track(card.dim, 'opacity', clean(dimPts), 'linear');
    });

    // 5 · the mouse takes the grip and pulls the drawer open: the panel grows to 250 × 380, the bars shrink into dots on their cards, the cards rise
    //     (the bottom ones first), the words come last; the ball and the grip follow the edge
    const grip = frameAt(X + 56, cy);
    track(cursor, 'transform', [[t.sweepEnd + 200, tf(...away)], [t.pull + 450, tf(...grip)], [t.pull + 560, tf(grip[0], grip[1], .84)], [t.open, tf(grip[0], grip[1], .84)], [t.open + t.openMs, tf(grip[0] + 202, grip[1], .84)], [t.open + t.openMs + 160, tf(grip[0] + 202, grip[1], 1)]], EASE.drag);
    A(ripple, [{ transform: tf(...grip, .3), opacity: .9 }, { transform: tf(...grip, 2.6), opacity: 0 }], t.pull + 560, 560, EASE.out);
    const geometry = [{ width: px(DR.swellW), top: px(swellTop), height: px(DR.swellH), borderRadius: '0px 14px 14px 0px' }, { width: px(DR.openW), top: px(openTop), height: px(DR.openH), borderRadius: '0px 16px 16px 0px' }];
    A(dr.panel, geometry, t.open, t.openMs, curve);
    A(dr.inner, [{ left: px(X), width: px(DR.swellW), top: px(swellTop), height: px(DR.swellH) }, { left: px(X), width: px(DR.openW), top: px(openTop), height: px(DR.openH) }], t.open, t.openMs, curve);
    A(dr.edge, [{ top: px(swellTop - 6), height: px(DR.swellH + 12) }, { top: px(openTop - 6), height: px(DR.openH + 12) }], t.open, t.openMs, curve);
    A(dr.grip, [{ left: px(X + 54) }, { left: px(X + 256) }], t.open, t.openMs, curve);
    A(dr.ball, [{ top: px(swellTop + DR.swellH + 4) }, { top: px(openTop + DR.openH + 4) }], t.open, t.openMs, curve);
    A(dr.end.root, [{ top: px(swellTop + DR.swellH + 4 - END.pad) }, { top: px(openTop + DR.openH + 4 - END.pad) }], t.open, t.openMs, curve);      // (the input bar goes down with the ball, under the open drawer)
    dr.ticks.forEach((tick) => A(tick, fade(1, 0), t.open, 260, 'linear'));
    A(dr.nowLine, fade(1, 0), t.open, 260, 'linear'); A(dr.diamond, fade(1, 0), t.open, 260, 'linear');
    evs.forEach((g, index) => {
      const dot = dotAt(index);
      A(g.bar, [{ left: px(X + swellLaneX(g.ev.lane)), top: px(g.top), width: '8px', height: px(g.bottom - g.top) }, { left: px(dot[0] - 3), top: px(dot[1] - 3), width: '6px', height: '6px' }], t.open + 60, t.openMs - 100, curve);
      A(g.bar, fade(1, 0), t.open + t.openMs - 160, 160, 'linear');
    });
    // list: the cards (bottom first) rise; the words at the end
    dr.rows.map((r) => r.node).forEach((node, index, all) => {
      const share = index / (all.length - 1), start = .1 + .35 * (1 - share);
      A(node, [{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'translateY(0px)' }], t.open + start * t.openMs, .45 * t.openMs, EASE.out);
    });
    [dr.head, dr.back, dr.ghActive, dr.ghPend].forEach((node) => A(node, fade(0, 1), t.open + .8 * t.openMs, .2 * t.openMs, 'linear'));
    dr.rows.map((r) => r.words).forEach((node) => A(node, fade(0, 1), t.open + .85 * t.openMs, .15 * t.openMs, 'linear'));
    // the hidden parts of the list (the card, the done row and its group) are hidden until their time
    A(dr.cardA, [{ opacity: 0, height: '44px' }, { opacity: 0, height: '44px' }], 0, 1, 'linear');
    A(dr.rowDone, fade(0, 0), 0, 1, 'linear'); A(dr.ghDone, fade(0, 0), 0, 1, 'linear');

    // 6 · the mouse opens the first event: its row becomes a card, the rest slide down. The event is still running: the minutes left count down
    const rowLocal = [8, L.open.active[0]];
    const rowPoint = frameAt(X + rowLocal[0] + 70, openTop + rowLocal[1] + 18);
    track(cursor, 'transform', [[t.open + t.openMs + 160, tf(grip[0] + 202, grip[1])], [t.rowClick - 80, tf(...rowPoint)], [t.rowClick, tf(rowPoint[0], rowPoint[1], .84)], [t.rowClick + 140, tf(...rowPoint)]], EASE.cursor);
    A(ripple, [{ transform: tf(...rowPoint, .3), opacity: .9 }, { transform: tf(...rowPoint, 2.6), opacity: 0 }], t.rowClick, 560, EASE.out);
    // everything under the first row moves down by what the card adds; each moves by its own distance between the two phases
    const shifting = [[dr.ghPend, L.open.ghPend, L.card.ghPend, L.done.ghPend], ...dr.runRows.slice(1).map((r, k) => [r.node, L.open.active[k + 1], L.card.active[k + 1], L.done.active[k]]),
      ...dr.comingRows.map((r, k) => [r.node, L.open.pending[k], L.card.pending[k], L.done.pending[k]])];
    A(dr.rowA, fade(1, 0), t.card, 200, 'linear');
    A(dr.cardA, [{ opacity: 0, height: `${ROW.active}px` }, { opacity: 1, height: `${ROW.card}px` }], t.card, 480, EASE.out);
    shifting.forEach(([node, open, card]) => A(node, [{ transform: 'translateY(0px)' }, { transform: `translateY(${card - open}px)` }], t.card, 480, EASE.out));
    // (nobody presses 标为完成: the walking line reaches the end of the event and the app completes it by itself)
    syncs.push((ms) => {
      const minute = walk.minute(ms);
      dr.runRows.forEach((r) => { const text = etaText(r.ev, minute); if (r.eta.textContent !== text) r.eta.textContent = text; });
      const card = dr.etas[dr.etas.length - 1], cardText = etaText(dr.running[0], minute);
      if (card.textContent !== cardText) card.textContent = cardText;
      // 正在进行 has one less once the first event is complete
      const count = dr.ghActive.querySelector('i'), shown = `· ${dr.running.length - (ms >= t.done ? 1 : 0)}`;
      if (count.textContent !== shown) count.textContent = shown;
    });

    // 7 · done, when the line of now reaches the end of the event: the card goes, the event moves to 已完成 at the bottom, 正在进行 is empty and leaves, the others close up
    A(dr.cardA, [{ opacity: 1, transform: 'translateY(0px)' }, { opacity: 0, transform: 'translateY(40px)' }], t.done, 380, EASE.in);
    shifting.forEach(([node, open, card, done]) => A(node, [{ transform: `translateY(${card - open}px)` }, { transform: `translateY(${done - open}px)` }], t.done, 700, EASE.glide));
    A(dr.rowDone, [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'translateY(0px)' }], t.done + 420, 460, EASE.out);
    A(dr.ghDone, fade(0, 1), t.done + 420, 360, 'linear');
    A(dr.wordsDone, fade(1, 1), 0, 1, 'linear');

    // 8 · the mouse moves away from the drawer; once it is out, the drawer lets go: the words go first, then the cards, back to the swollen panel (it stays
    //     like that: the strip with its ball). The input bar below it draws back into the ball at the same time.
    const outAt = frameAt(X + DR.openW + 150, openTop + 150);
    track(cursor, 'transform', [[t.rowClick + 140, tf(...rowPoint)], [t.mouseOut, tf(...rowPoint)], [t.mouseOut + 700, tf(...outAt)]], EASE.cursor);
    A(cursor, fade(1, 0), t.mouseOut + 900, 500, 'ease-in');
    const closing = [dr.head, dr.back, dr.ghActive, dr.ghPend, dr.ghDone, dr.rowDone, ...dr.rows.slice(1).map((r) => r.node)];
    closing.forEach((node, index) => A(node, fade(1, 0), t.shut + 40 + index * 25, 360, 'linear'));
    A(dr.panel, [{ width: px(DR.openW), top: px(openTop), height: px(DR.openH), borderRadius: '0px 16px 16px 0px' }, { width: px(DR.swellW), top: px(swellTop), height: px(DR.swellH), borderRadius: '0px 14px 14px 0px' }], t.shut + 200, t.shutMs - 200, curve);
    A(dr.inner, [{ left: px(X), width: px(DR.openW), top: px(openTop), height: px(DR.openH) }, { left: px(X), width: px(DR.swellW), top: px(swellTop), height: px(DR.swellH) }], t.shut + 200, t.shutMs - 200, curve);
    A(dr.edge, [{ top: px(openTop - 6), height: px(DR.openH + 12) }, { top: px(swellTop - 6), height: px(DR.swellH + 12) }], t.shut + 200, t.shutMs - 200, curve);
    A(dr.grip, [{ left: px(X + 256) }, { left: px(X + 54) }], t.shut + 200, t.shutMs - 200, curve);
    A(dr.ball, [{ top: px(openTop + DR.openH + 4) }, { top: px(swellTop + DR.swellH + 4) }], t.shut + 200, t.shutMs - 200, curve);
    A(dr.end.root, [{ top: px(openTop + DR.openH + 4 - END.pad) }, { top: px(swellTop + DR.swellH + 4 - END.pad) }], t.shut + 200, t.shutMs - 200, curve);
    // the bars come back swollen (8 wide, in their lanes), with the line of now and the hour marks
    const closed = t.shut + t.shutMs;
    evs.forEach((g) => {
      A(g.bar, [{ opacity: 0 }, { opacity: 1 }], closed - 300, 300, 'linear');
      A(g.bar, [{ left: px(X + swellLaneX(g.ev.lane)), top: px(g.top), width: '8px', height: px(g.bottom - g.top) }, { left: px(X + swellLaneX(g.ev.lane)), top: px(g.top), width: '8px', height: px(g.bottom - g.top) }], closed - 300, 1, 'linear');
    });
    A(dr.nowLine, fade(0, 1), closed - 300, 300, 'linear'); A(dr.diamond, fade(0, 1), closed - 300, 300, 'linear');
    dr.ticks.forEach((tick, index) => A(tick, fade(0, 1), closed - 200 + index * 50, 300, 'linear'));
    // the input bar below the drawer: when the drawer opens, the ball opens out to the right into it — the glass and the white field grow out from behind the
    // ball (it stays as the left end), then the placeholder (with its caret), the mic and the send arrow come in. It stays while the list is open, and draws
    // back into the ball as the drawer closes.
    const E = dr.end;
    A(E.skin, [{ width: px(END.h) }, { width: px(END.w) }], t.barOpen, t.barOpenMs, EASE.unfold);
    A(E.skin, fade(0, 1), t.barOpen, 260, EASE.out);
    A(E.field, [{ width: '4px' }, { width: px(END.fieldW) }], t.barOpen + 60, t.barOpenMs - 40, EASE.unfold);
    A(E.field, fade(0, 1), t.barOpen + 60, 280, EASE.out);
    A(E.text, fade(0, 1), t.barOpen + 300, 320, EASE.out);
    [E.mic, E.send].forEach((node, index) => A(node, [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'translateX(0px)' }], t.barOpen + 440 + index * 80, 400, EASE.out));
    [E.text, E.mic, E.send].forEach((node) => A(node, fade(1, 0), t.barShut, 220, 'linear'));
    A(E.field, [{ width: px(END.fieldW) }, { width: '4px' }], t.barShut + 60, t.barShutMs - 100, EASE.glide);
    A(E.field, fade(1, 0), t.barShut + t.barShutMs - 340, 260, 'linear');
    A(E.skin, [{ width: px(END.w) }, { width: px(END.h) }], t.barShut + 120, t.barShutMs - 120, EASE.glide);
    A(E.skin, fade(1, 0), t.barShut + t.barShutMs - 260, 260, 'linear');
  }

  // ---- the sound design ------------------------------------------------------------------------------------------------------------
  // What makes sound (2026-10-20: a soundtrack was added to the clicks, then matched to the interactions): a soft music bed under the whole story, a click at every mouse
  // click (the five ripples), and a cue for each interaction that changes what is on the stage — the logo coming up, the + , the bar opening, the mic listening (and having
  // heard), the chat rising and closing, the handle of the slider ticking along its 15-minute steps, the drawer swelling and opening and closing, the event being done, the day
  // leaving, every move from one part to the next (a stage), the closing line coming in (a warm chord under it, five pentatonic notes phrased by the words — not one for each character — and a last chime).
  // Typing and cards coming up stay silent (the user's call: both were tried and taken out).
  // Everything but the click is synthesized with the Web Audio API (no sound files, and every number is a constant right here), by the one engine below; the same
  // engine renders the soundtrack offline for the MP4 export (renderSoundtrack). The click is the file in SOUNDS. A live player is silent until the page has had a click
  // or a key press (browsers do not allow sound before that); a demo that follows a sign-in has had one. play({ sound: false }) turns every sound off, play({ music: false })
  // only the bed, play({ sound: { play(kind, arg) {}, music(on) {} } }) swaps in another player (the tests and the export do).
  const SOUNDS = { click: { src: 'assets/demo/ClickLow.m4a', volume: .8 } };
  // In the macOS app the page is a file:// page, and WebKit will not fetch (or XHR) a file from a file:// page: the click would never load and every click would be silent
  // (2026-10-22, found by loading index.html in a WKWebView the way the app does). A data: address can be fetched, so the same 4.8 KB file is embedded here for file:// pages;
  // the unit test checks that it is byte for byte assets/demo/ClickLow.m4a.
  const CLICK_DATA = 'data:audio/mp4;base64,AAAAHGZ0eXBNNEEgAAAAAE00QSBtcDQyaXNvbQAAA45tb292AAAAbG12aGQAAAAA5vonQ+b6J0MAALuAAABcAAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACIHRyYWsAAABcdGtoZAAAAAfm+idD5vonQwAAAAEAAAAAAABcAAAAAAAAAAAAAAAAAAEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAbxtZGlhAAAAIG1kaGQAAAAA5vonQ+b6J0MAALuAAABcAAAAAAAAAAAiaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAAAAAAABcm1pbmYAAAAQc21oZAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABNnN0YmwAAAB2c3RzZAAAAAAAAAABAAAAZm1wNGEAAAAAAAAAAQAAAAAAAAAAAAIAEAAAAAC7gAAAAAAAM2VzZHMAAAAAA4CAgCIAAAAEgICAFEAUABgAAAAQCAAC7gAFgICAAhGQBoCAgAECAAAAD3NidGQAAAAASTI0AAAAGHN0dHMAAAAAAAAAAQAAABcAAAQAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAXAAAAAQAAAHBzdHN6AAAAAAAAAAAAAAAXAAAABgAAAP8AAACyAAAAOAAAABIAAAANAAAADAAAAAwAAAAMAAAACwAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAABIAAAAUc3RjbwAAAAAAAAABAAAQAAAAAPp1ZHRhAAAA8m1ldGEAAAAAAAAAImhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAAAMRpbHN0AAAAvC0tLS0AAAAcbWVhbgAAAABjb20uYXBwbGUuaVR1bmVzAAAAFG5hbWUAAAAAaVR1blNNUEIAAACEZGF0YQAAAAEAAAAAIDAwMDAwMDAwIDAwMDAwODQwIDAwMDAwMjQ4IDAwMDAwMDAwMDAwMDUxNzggMDAwMDAwMDAgMDAwMDAwMDAgMDAwMDAwMDAgMDAwMDAwMDAgMDAwMDAwMDAgMDAwMDAwMDAgMDAwMDAwMDAgMDAwMDAwMDAAAAxOZnJlZQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALPbWRhdCEgA0BoHCFN6P///5////t4fXxShmbz1iBvPWIF/4/KfPskmn/t7/6uvm8++59fy/9M8714+nm0Ot14DgQ5B8riPtr48kOOlJcYwRKEkjGJBWLZV2ADh0k5/qZz/mCG36qsp0mcP+APJQIWrCGM/8jNC0hgleB3rsx8Yne9vgDJwWJxqwooKCL6x0milmUmqFIhfBJWEOwqeO9HqFgafeUUKMfpnlyXnpQ2dtcs4yOJX9wJTzZ49VCytn4207LhG7+f5OjlGvSzlSvlZYPr4nK+PtOfmuSS3LoUo1qwYE1KG7f8XZLsudE/fapxunRGrMTq/RFxpowcIcPg89B8Hwh1uvAcOCFrj/////AAEDZ2KA0FYhFYnGgQDIgDATEDFOPpRRgyndOrhlLlJMhCIjISYP7Ns6mnU6jyjGNs2zFXT2i2OOMzE7u4GnFf/Vu9+EjAg88xV0pRShhgiADR0qVK0u1owiXy4CaeYK08nk444wAAC3V/ff9cMssjs3/K0UFUgJnLLjc3w3/V//992/0XrXTcbSyyyyAGn/zscVkIQuc4ZIhAB+e6Kwt7Oh8HvAAC5STIQuAhC44AAAAAAA92QJEELo12uVMSCHgIewa/MwnSmFGFGGT8GmAF/2gAAAKgK1iGaqqXKmJBDwEPcCELk/2MPscQWmO/HiiwmA+8cCELlCQEPuDgHmA+8cAhC5QihD7g+hMB944hC5QihD7g6UwH3jghC5QwhD7gjMB944AhC5QhBD7gKYD7xyELlGh94mA+8cAhC5RwfeJgPvHAIQuUeH3iYD7xwCELlIB94mA+8cAhC5SQfeJgPvHAIQuUiH3iYD7xwCELlJB94mA+8cAhC5SQfeJgPvHAIQuUkH3iYD7xwCELlJB94mA+8cAhC5SQfeJgPvHAIQuUoH3iYD7xwCELlKh965WSKZB/iAeKYD7xwA==';
  const soundFiles = () => (root.location && root.location.protocol === 'file:' ? { click: { ...SOUNDS.click, src: CLICK_DATA } } : SOUNDS);
  const CLICKS = [T.click, T.send, T.press, T.pull + 560, T.rowClick];
  const MUSIC = { volume: .45, bar: 8.4, fadeIn: 3.2, chords: [[110, 164.81, 246.94, 261.63, 329.63], [87.31, 130.81, 196, 220, 261.63], [130.81, 196, 293.66, 329.63, 392], [98, 146.83, 220, 293.66, 392]], drone: [110], droneStrength: .009, thump: .05, arps: [[329.63, 392, 440, 523.25, 392], [261.63, 329.63, 392, 440, 523.25], [293.66, 329.63, 392, 261.63, 440], [293.66, 392, 440, 329.63, 523.25]], pattern: [0, null, 2, null, 4, null, 3, null], arpPeak: .05, breeze: .11 };
  // The bed is mysterious, soft music with a quiet kind of strength (2026-10-20, after "not always up high, too much presence"): low and dark, in A minor (the same five notes
  // as the C major pentatonic the cues use, so they sit inside it). Under it a deep drone and, at each change of chord, a soft low thump like a slow breath of power; over
  // it a sparse, mellow, low melody (nothing above C5) in a felt-piano / kalimba voice, one note every other beat. It stays well in the background. Am9 – F6/9 – Cadd9 – Gsus2.
  // And a breath of wind moves through it (2026-10-20): soft filtered noise that swells and fades in slow gusts and drifts from one side to the other.
  // The closing line 旅行者，欢迎着陆 (characters 0–7) is phrased by its words, not one note for each character (2026-10-20: "不要一字一音"): 旅行者 rises (旅 E5, 者 A5), the comma is
  // a rest, 欢迎 goes up again (欢 C6), and 着陆 comes down and lands (着 D6, 陆 A5 — a longer, softer-edged bell). [character it sounds with, pitch, peak, seconds it rings]
  const FINALE_MELODY = [[0, 659.25, .1, 2.2], [2, 880, .1, 2.2], [4, 1046.5, .1, 2], [6, 1174.66, .09, 1.6], [7, 880, .12, 3.4]];
  const STAGE_PAIRS = { 1: [523.25, 659.25], 2: [659.25, 783.99], 3: [783.99, 1046.5] };            // a stage chime climbs with the story: C–E, E–G, G–C
  // When the slider's handle passes a 15-minute step (the end time next to it changes): the track is eased by EASE.drag, so the time of each step is where the eased
  // progress reaches the middle between two steps. Out: 8 steps (1 h to 3 h); back: 4 steps (3 h to 2 h). `level` is how far above the start the handle is (1…8, then 7…4).
  function easedTime(progress, [x1, y1, x2, y2] = [.4, 0, .25, 1]) {
    const point = (u, a, b) => 3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
    let low = 0, high = 1;
    for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (point(mid, y1, y2) < progress) low = mid; else high = mid; }
    return point((low + high) / 2, x1, x2);
  }
  const TICKS = [
    ...Array.from({ length: 8 }, (_, k) => ({ at: Math.round(T.stretch + T.stretchMs * easedTime((k + .5) / 8)), kind: 'tick', arg: k + 1 })),
    ...Array.from({ length: 4 }, (_, k) => ({ at: Math.round(T.back + T.backMs * easedTime((k + .5) / 4)), kind: 'tick', arg: 7 - k }))
  ];
  // the cues the story's clock triggers (the stage cue is triggered by the move itself: see slideTo and carryOn)
  const CUES = [
    { at: T.mark + 700, kind: 'logo' }, { at: T.plus + 350, kind: 'plus' }, { at: T.unfold, kind: 'open' }, { at: T.voice, kind: 'listen' }, { at: T.type - 20, kind: 'heard' },
    { at: T.chat, kind: 'panel' }, ...TICKS, { at: T.close, kind: 'close' },
    { at: T.swell, kind: 'swell' }, { at: T.open, kind: 'open' }, { at: T.done, kind: 'complete' }, { at: T.shut, kind: 'close' }, { at: T.out, kind: 'fade' },
    { at: T.finale, kind: 'finale' },
    ...FINALE_MELODY.map(([character], index) => ({ at: T.finaleType + 120 + character * T.finaleStep, kind: 'note', arg: index })),
    { at: T.finaleType + FINALE_TEXT.length * T.finaleStep + 350, kind: 'done' }
  ].sort((a, b) => a.at - b.at);
  // a little deterministic noise (no Math.random: the same soundtrack every time)
  function noiseFill(data, seed) { let state = seed; for (let i = 0; i < data.length; i++) { state = (state * 1664525 + 1013904223) >>> 0; data[i] = (state / 4294967296) * 2 - 1; } return data; }
  function createEngine(context, samples = {}) {
    const master = context.createGain(); master.gain.value = .9; master.connect(context.destination);
    const bed = context.createGain(); bed.gain.value = 0; bed.connect(master);
    const verb = context.createConvolver(), tail = context.createBuffer(2, Math.floor(context.sampleRate * 2.8), context.sampleRate);
    for (let channel = 0; channel < 2; channel++) { const data = noiseFill(tail.getChannelData(channel), 12345 + channel * 777); for (let i = 0; i < data.length; i++) data[i] *= Math.pow(1 - i / data.length, 2.4); }
    verb.buffer = tail;
    const wetReturn = context.createGain(); wetReturn.gain.value = .5; verb.connect(wetReturn); wetReturn.connect(master);
    const send = context.createGain(); send.connect(verb);
    const bedSend = context.createGain(); bedSend.gain.value = .7; bed.connect(bedSend); bedSend.connect(send);      // (the bed's reverb is taken after its fader, so fading the bed fades its reverb too)
    const hiss = context.createBuffer(1, Math.floor(context.sampleRate * 2), context.sampleRate); noiseFill(hiss.getChannelData(0), 98765);
    const air = [31337, 4242].map((seed) => { const buffer = context.createBuffer(1, Math.floor(context.sampleRate * 5), context.sampleRate); noiseFill(buffer.getChannelData(0), seed); return buffer; });
    // one voice: an oscillator through its own envelope (a soft attack, then an exponential fall), to the bus and, a little, to the reverb
    function tone(frequency, when, duration, { type = 'sine', peak = .1, attack = .01, wet = .4, detune = 0, to = master, filter = 0, hold = 0 } = {}) {
      const oscillator = context.createOscillator(), envelope = context.createGain();
      oscillator.type = type; oscillator.frequency.value = frequency; oscillator.detune.value = detune;
      envelope.gain.setValueAtTime(0.0001, when);
      envelope.gain.linearRampToValueAtTime(peak, when + attack);
      if (hold) envelope.gain.setValueAtTime(peak, when + attack + hold);
      envelope.gain.exponentialRampToValueAtTime(0.0001, when + duration);
      let source = oscillator;
      if (filter) { const lowpass = context.createBiquadFilter(); lowpass.type = 'lowpass'; lowpass.frequency.value = filter; lowpass.Q.value = .4; oscillator.connect(lowpass); source = lowpass; }
      source.connect(envelope); envelope.connect(to);
      if (wet) { const amount = context.createGain(); amount.gain.value = wet; envelope.connect(amount); amount.connect(send); }
      oscillator.start(when); oscillator.stop(when + duration + .05);
    }
    // a bell: the fundamental and a few softer, quicker-dying partials
    const bell = (frequency, when, { peak = .12, duration = 1.9, wet = .55 } = {}) => [[1, 1, 1], [2.01, .32, .6], [3.02, .12, .4], [4.17, .05, .3]].forEach(([ratio, amount, shorter]) => tone(frequency * ratio, when, duration * shorter, { peak: peak * amount, attack: .006, wet }));
    // a pad: each note is a triangle and a sine through a lowpass, with a slow rise and a slow fall. The two are a hair apart so the note has a little warmth — but only a hair,
    // and less the lower the note (86 / frequency cents, never more than 5): two voices a fixed number of cents apart beat faster the higher the note, and a low note with a fixed spread
    // beats about once a second — the pulsing "hum" the user heard in the low notes of the bed (2026-10-20: "减弱脉动"). Now the beat is about once every ten seconds, a slow shimmer.
    const pad = (frequencies, when, duration, { peak = .05, attack = 1.6, to = master, filter = 1500, wet = .5 } = {}) => frequencies.forEach((frequency) => { const spread = Math.min(5, 86 / frequency); [['triangle', -spread], ['sine', spread]].forEach(([type, detune]) => tone(frequency, when, duration, { type, detune, peak, attack, wet, to, filter, hold: Math.max(0, duration - attack - 2.4) })); });
    // a breath of filtered noise sweeping up (the "whoosh" of a move)
    function whoosh(when, { duration = .55, from = 300, to = 2600, peak = .07 } = {}) {      // (from > to: it sweeps down)
      const source = context.createBufferSource(), band = context.createBiquadFilter(), envelope = context.createGain();
      source.buffer = hiss; source.loop = true; band.type = 'bandpass'; band.Q.value = .9;
      band.frequency.setValueAtTime(from, when); band.frequency.exponentialRampToValueAtTime(to, when + duration);
      envelope.gain.setValueAtTime(0.0001, when); envelope.gain.linearRampToValueAtTime(peak, when + duration * .35); envelope.gain.exponentialRampToValueAtTime(0.0001, when + duration);
      source.connect(band); band.connect(envelope); envelope.connect(master);
      const amount = context.createGain(); amount.gain.value = .35; envelope.connect(amount); amount.connect(send);
      source.start(when); source.stop(when + duration + .05);
    }
    // a breath of wind (2026-10-20, then made less hissy and more like wind: "太嘶，想更像风，再轻一点，更淡"): wind is a low rush, not a hiss — so two decorrelated streams of
    // noise (one for each side) are kept low (highpass 90 Hz, then two lowpasses that leave almost nothing above 1 kHz, the first one with a little resonance and its cutoff
    // wandering between about 350 and 850 Hz: that is the soft "whoo" of a gust), each one's loudness swelling and fading in long, deep gusts (slow oscillators on its gain, ten
    // to twenty seconds each), and the pair drifting from side to side
    function breeze(when, seconds, to) {
      const end = when + seconds + 4, out = context.createGain(); out.gain.value = MUSIC.breeze; out.connect(to);
      const lfo = (frequency, depth, target) => { const oscillator = context.createOscillator(), amount = context.createGain(); oscillator.frequency.value = frequency; amount.gain.value = depth; oscillator.connect(amount); amount.connect(target); oscillator.start(when); oscillator.stop(end); };
      air.forEach((buffer, side) => {
        const source = context.createBufferSource(), high = context.createBiquadFilter(), low = context.createBiquadFilter(), soft = context.createBiquadFilter(), gust = context.createGain(), pan = context.createStereoPanner();
        source.buffer = buffer; source.loop = true;
        high.type = 'highpass'; high.frequency.value = 90; high.Q.value = .5;
        low.type = 'lowpass'; low.frequency.value = 600; low.Q.value = 1.1;
        soft.type = 'lowpass'; soft.frequency.value = 900; soft.Q.value = .5;
        gust.gain.value = .5; pan.pan.value = side ? .25 : -.25;
        source.connect(high); high.connect(low); low.connect(soft); soft.connect(gust); gust.connect(pan); pan.connect(out);
        lfo(side ? .063 : .057, .36, gust.gain); lfo(side ? .17 : .21, .1, gust.gain);            // the gusts
        lfo(side ? .071 : .066, 250, low.frequency);                                               // the "whoo": the cutoff wanders
        lfo(side ? .041 : .047, .6, pan.pan);                                                      // the drift from side to side
        source.start(when); source.stop(end);
      });
    }
    // a soft low thump: a sine that falls from 110 to 52 Hz and dies away (felt more than heard)
    function thump(when, peak) {
      const oscillator = context.createOscillator(), envelope = context.createGain();
      oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(110, when); oscillator.frequency.exponentialRampToValueAtTime(52, when + .35);
      envelope.gain.setValueAtTime(0.0001, when); envelope.gain.linearRampToValueAtTime(peak, when + .03); envelope.gain.exponentialRampToValueAtTime(0.0001, when + 1.3);
      oscillator.connect(envelope); envelope.connect(bed); oscillator.start(when); oscillator.stop(when + 1.4);
    }
    const cues = {
      click: (when) => { if (!samples.click) return; const source = context.createBufferSource(), gain = context.createGain(); source.buffer = samples.click; gain.gain.value = SOUNDS.click.volume; source.connect(gain); gain.connect(master); source.start(when); },
      logo: (when) => { pad([261.63, 392, 587.33, 659.25], when, 4.6, { peak: .035, attack: 1.4 }); bell(783.99, when + .5, { peak: .15, duration: 2.8 }); whoosh(when, { duration: 1.6, from: 600, to: 5200, peak: .03 }); },
      plus: (when) => bell(659.25, when, { peak: .13, duration: 2 }),
      open: (when) => { whoosh(when, { duration: .7, from: 300, to: 2400, peak: .07 }); bell(1046.5, when + .18, { peak: .09, duration: 1.7 }); },
      stage: (when, index = 1) => { const pair = STAGE_PAIRS[index] || STAGE_PAIRS[1]; whoosh(when, { duration: .5, from: 250, to: 2200, peak: .06 }); bell(pair[0], when + .12, { peak: .1, duration: 1.7 }); bell(pair[1], when + .26, { peak: .1, duration: 1.8 }); },
      listen: (when) => { tone(659.25, when, .2, { peak: .1, attack: .005, wet: .3 }); tone(880, when + .09, .32, { peak: .1, attack: .005, wet: .35 }); },      // the mic is on: two quick notes up
      heard: (when) => { tone(880, when, .2, { peak: .08, attack: .005, wet: .3 }); tone(659.25, when + .08, .34, { peak: .08, attack: .005, wet: .35 }); },     // ... and it has heard: two notes down
      panel: (when) => { whoosh(when, { duration: .65, from: 250, to: 2000, peak: .06 }); bell(783.99, when + .2, { peak: .1, duration: 1.8 }); },
      tick: (when, level = 1) => { tone(1500 + level * 70, when, .09, { peak: .12, attack: .002, wet: .2 }); tone((1500 + level * 70) * 2.01, when, .05, { peak: .05, attack: .002, wet: .1 }); },
      close: (when) => { whoosh(when, { duration: .55, from: 2200, to: 260, peak: .055 }); bell(392, when + .3, { peak: .07, duration: 1.5 }); },
      swell: (when) => { whoosh(when, { duration: .5, from: 400, to: 1800, peak: .035 }); bell(783.99, when + .1, { peak: .08, duration: 1.6 }); },
      complete: (when) => { bell(1046.5, when, { peak: .09, duration: 1.5 }); bell(1318.51, when + .11, { peak: .09, duration: 1.7 }); },
      fade: (when) => { whoosh(when, { duration: 1.6, from: 2200, to: 220, peak: .16 }); pad([196, 246.94, 329.63], when, 3.4, { peak: .03, attack: .9 }); },
      note: (when, index = 0) => { const [, pitch, peak, duration] = FINALE_MELODY[index % FINALE_MELODY.length]; bell(pitch, when, { peak, duration }); },
      // a warm chord that swells in (C3 on top of nothing deeper: a C2 at 65 Hz, peak .07, used to swell beneath it — "最后怎么还升了一段低音"). The C3 at its bottom is no longer one of
      // six equal voices swelling for six seconds (2026-10-20: "C3低音弱一点，灵动一点"): it is a light, quick note — .015 against the others' .04, up in .06 s and gone in under 3 s
      // — a soft low touch as the chord blooms above it, not a low swell
      finale: (when) => { pad([196, 261.63, 329.63, 493.88, 587.33], when, 6, { peak: .04, attack: 1.2 }); pad([130.81], when, 2.8, { peak: .015, attack: .06 }); },
      done: (when) => { bell(1046.5, when, { peak: .12, duration: 3.2 }); bell(1567.98, when + .12, { peak: .07, duration: 3.2 }); }
    };
    return {
      cue(kind, when = context.currentTime, arg) { cues[kind]?.(when, arg); },
      // the music bed: the four chords round and round, each one rising out of the one before it
      bed(when, seconds, options) {
        bed.gain.setValueAtTime(0, when); bed.gain.linearRampToValueAtTime(MUSIC.volume, when + MUSIC.fadeIn);
        const beat = MUSIC.bar / MUSIC.pattern.length;
        if (!options || options.breeze !== false) breeze(when, seconds, bed);
        for (let at = 0, index = 0; at < seconds + MUSIC.bar; at += MUSIC.bar, index++) {
          const arp = MUSIC.arps[index % MUSIC.arps.length], start = when + at;
          pad(MUSIC.chords[index % MUSIC.chords.length], start, MUSIC.bar + 3.2, { peak: .03, attack: 2.6, to: bed, filter: 900, wet: 0 });                       // the warm, dark pad
          pad(MUSIC.drone, start, MUSIC.bar + 3.2, { peak: MUSIC.droneStrength, attack: 2.6, to: bed, filter: 380, wet: 0 });                                // the deep drone under it
          thump(start + .05, MUSIC.thump);                                                                                                                     // a soft low breath at each change of chord
          MUSIC.pattern.forEach((step, b) => {                                                                                                                 // the mellow melody
            if (step === null) return;
            const time = start + b * beat;
            tone(arp[step], time, 3.6, { peak: MUSIC.arpPeak, attack: .025, wet: 0, to: bed, filter: 1500 });
            tone(arp[step] * 2.001, time, 1.4, { peak: MUSIC.arpPeak * .1, attack: .025, wet: 0, to: bed, filter: 1500 });
          });
        }
      },
      stop(when, fade = .8) { bed.gain.cancelScheduledValues(when); bed.gain.setValueAtTime(bed.gain.value, when); bed.gain.linearRampToValueAtTime(0.0001, when + fade); },
      // the very end of a render: everything (the reverb tails too) goes quiet so the file does not stop on a sound
      end(when, fade = .25) { master.gain.setValueAtTime(master.gain.value, when); master.gain.linearRampToValueAtTime(0, when + fade); }
    };
  }
  // The live player: it decodes the click, keeps a context, and plays cues as they come. It plays nothing while the context is suspended (a late burst of queued
  // cues would be worse than silence); the bed starts as soon as the context runs.
  function createSounds(files) {
    const Context = root.AudioContext || root.webkitAudioContext;
    if (!Context) return null;
    let context = null, engine = null, gone = false, musicWanted = false, bedOn = false;
    const samples = {}, loading = {};
    const gestures = ['pointerdown', 'keydown'];
    const open = () => { if (!context && !gone) { try { context = new Context(); engine = createEngine(context, samples); context.addEventListener('statechange', startBed); } catch { context = null; gone = true; } } return context; };
    function startBed() { if (musicWanted && !bedOn && context && context.state === 'running') { bedOn = true; engine.bed(context.currentTime + .05, 150); } }
    const wake = () => { if (context && context.state === 'suspended') context.resume().then(startBed).catch(() => {}); };
    gestures.forEach((name) => root.addEventListener(name, wake, true));
    function loadOne(kind) {
      if (loading[kind] || gone || !open()) return;
      loading[kind] = true;
      root.fetch(files[kind].src).then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error('no sound')))).then((data) => new Promise((done, fail) => context.decodeAudioData(data, done, fail)))
        .then((decoded) => { samples[kind] = decoded; }).catch(() => { /* no sound is no reason to stop the story */ });
    }
    return {
      load() { Object.keys(files).forEach(loadOne); open(); startBed(); },
      play(kind, arg) { if (gone || !open() || context.state !== 'running') return; try { engine.cue(kind, context.currentTime, arg); } catch { /* a sound that cannot be played is not worth an error */ } },
      music(on) { musicWanted = on; if (on) { open(); wake(); startBed(); } else if (engine && bedOn) { engine.stop(context.currentTime, .8); bedOn = false; } },
      close() {
        gestures.forEach((name) => root.removeEventListener(name, wake, true));
        if (engine && bedOn) engine.stop(context.currentTime, .6);
        const finished = context; context = null; gone = true;
        if (finished) setTimeout(() => finished.close?.().catch(() => {}), 900);
      }
    };
  }
  // The soundtrack of a recorded run, rendered offline: `events` are { kind, at (seconds), arg } — 'bed' starts the music — and `click` is the click file as an ArrayBuffer.
  async function renderSoundtrack({ events, seconds, click }) {
    const Offline = root.OfflineAudioContext || root.webkitOfflineAudioContext, rate = 48000;
    const context = new Offline(2, Math.ceil(seconds * rate), rate), samples = {};
    if (click) samples.click = await context.decodeAudioData(click.slice(0));
    const engine = createEngine(context, samples);
    for (const event of events) { if (event.kind === 'bed') engine.bed(event.at, seconds - event.at, event); else engine.cue(event.kind, event.at, event.arg); }
    engine.stop(Math.max(0, seconds - 1.8), 1.6);
    engine.end(Math.max(0, seconds - .3), .25);
    return context.startRendering();
  }

  // ---- playing it -----------------------------------------------------------------------------------------------------------------
  function play(options = {}) {
    const data = demoData(options.now || new Date());
    const scene = buildScene(data);
    const { overlay } = scene;
    const reduced = options.reducedMotion != null ? !!options.reducedMotion : !!root.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const parent = options.parent || document.body;
    const held = new Map();
    if (options.holdBackground !== false) for (const node of parent.children) { held.set(node, node.inert); node.inert = true; }
    parent.append(overlay);

    // The stage is a whole screen (1512 × 982), scaled to the window. It never drops under 62% so text stays readable, and
    // never grows past what makes the composition (about 1040 × 700) fit.
    // (When the demo is shown inside a container rather than the page, the container's size is the screen.)
    function fit() {
      const inPage = parent === document.body;
      const width = (inPage ? root.innerWidth : parent.clientWidth) || FRAME.w, height = (inPage ? root.innerHeight : parent.clientHeight) || FRAME.h;
      const scale = Math.min(Math.max(Math.min(width / FRAME.w, height / FRAME.h), .62), Math.min(width / 1040, height / 700));
      scene.scene.style.setProperty('--od-scale', String(Math.round(scale * 1000) / 1000));
    }
    fit();
    root.addEventListener('resize', fit);

    const anims = typeof document.body.animate === 'function' ? compose(scene, data) : [];
    let closed = false, resolve;
    const finished = new Promise((done) => { resolve = done; });
    // Every animation shares one clock. Pausing is playback rate 0 (not Animation.pause()): resuming a paused animation whose
    // end is already behind it would rewind it to 0, and the whole story would start over under the one that is still running.
    let speed = 1, halted = false;
    // The story is four parts. `segment` is the part the pager shows; `waiting` is the gate the clock is parked at (-1: none). A part is played up to
    // its gate, the picture is held for gateHold (its line shows), and then the next part goes on — or earlier, when the viewer swipes on.
    const holds = options.gates !== false, gateHold = options.gateHold === false ? Infinity : (options.gateHold ?? GATE_HOLD);
    let segment = 0, waiting = -1, holdTimer = 0, moving = 0, hintAfter = 0;
    // the sounds (see CLICKS and CUES): played in the frame the story's clock passes them, never after a jump of the clock (a seek, a change of part); the stage cue
    // goes with the move between two parts; the music bed starts with the demo and fades out when it closes
    const sound = options.sound === false ? null : options.sound && typeof options.sound.play === 'function' ? options.sound : createSounds(soundFiles());
    sound?.load?.();
    if (!reduced && options.music !== false) sound?.music?.(true);
    let lastClock = -1;
    const startOf = (index) => (index <= 0 ? 0 : GATES[index - 1].at);
    // (Once the story is over its clock stays where it is: raising the rate of an animation that sits at its end would make the browser play it
    // again from the start. Only the blinking caret, which never ends, keeps going.)
    const apply = () => {
      const over = (anims.clock?.currentTime || 0) >= T.total - .5;
      anims.forEach((anim) => { anim.playbackRate = halted || waiting >= 0 || moving || (over && !anim.endless) ? 0 : speed; });
    };
    // the texts that count with the clock follow it on every frame (and at once after a seek)
    const sync = () => anims.sync?.(anims.clock?.currentTime || 0);
    let hintText = '';
    const hintAt = (index, ms) => (!HINTS[index] || (index === 0 && ms < T.unfold) || (index === HINTS.length - 1 && ms >= T.out) ? '' : HINTS[index]);
    const showHint = (index, ms = anims.clock?.currentTime || 0) => {
      const text = hintAt(index, ms);
      if (!text) {                                                     // (at the very end the line leaves slowly with the rest; any other time it goes at once)
        hintText = ''; scene.hint.classList.toggle('is-final', index === HINTS.length - 1 && ms >= T.out); scene.hint.classList.remove('is-on'); return;
      }
      scene.hint.classList.remove('is-final');
      if (text !== hintText) {                                         // a new line: it fades up slowly, all at once, where it stands
        scene.hint.classList.remove('is-on');
        scene.hint.replaceChildren(...[...text].map((character) => h('span', 'od-hint__char', character)));
        hintText = text;
        void scene.hint.offsetWidth;
      }
      scene.hint.classList.add('is-on');
    };
    const hideHint = () => { hintText = ''; scene.hint.classList.remove('is-on', 'is-final'); };
    { const [hx, hy] = at(PAGER.x, PAGER.hintY); scene.hint.style.setProperty('--hx', `${hx}px`); scene.hint.style.setProperty('--hy', `${hy}px`); }
    const showSegment = () => scene.dashes.forEach((dash, index) => { dash.classList.toggle('is-on', index === segment); if (index === segment) dash.setAttribute('aria-current', 'step'); else dash.removeAttribute('aria-current'); });
    const armHold = () => {
      clearTimeout(holdTimer);
      if (Number.isFinite(gateHold)) holdTimer = setTimeout(() => { if (closed) return; if (halted) armHold(); else advance(); }, gateHold);
    };
    // park the clock on a gate: the picture is held with its line under it, and the next part follows after the hold
    function enter(index) {
      const gate = GATES[index];
      waiting = index; segment = index; lastClock = -1;
      anims.forEach((anim) => { anim.currentTime = gate.at; });      // stop exactly there, not a frame after it
      apply(); sync(); showSegment();
      armHold();
    }
    // go to a time and a part, and play on from there
    function moveTo(ms, index) {
      clearTimeout(holdTimer); cancelEnd(); waiting = -1; lastClock = -1;
      segment = index;
      anims.forEach((anim) => { anim.currentTime = ms; });
      hintAfter = 0;
      apply(); sync(); showSegment(); showHint(index, ms);          // (the part's line comes in with the part)
    }
    // Going to another part by hand or by the hold running out: the picture slides out to the left (to the right when going back), and the next part
    // slides in from the right (from the left), then plays on. (The stage's own pieces slide with the `translate` property, which does not touch
    // the story's transforms; the pager stays where it is.)
    const canSlide = typeof CSS !== 'undefined' && CSS.supports?.('translate', '1px 1px') && !reduced;
    function slideTo(ms, index, direction) {
      if (closed || moving) return;
      if (!canSlide) { moveTo(ms, index); return; }
      const token = ++moving;
      sound?.play('stage', index);                                     // (a move from one part to the next has its own sound)
      clearTimeout(holdTimer); hideHint();
      segment = index; showSegment();                                  // the dash grows as the picture leaves
      const pieces = [...scene.scene.children].filter((node) => node !== scene.pager && node !== scene.hint);   // (the line does not slide: it comes up in place)
      const scale = parseFloat(scene.scene.style.getPropertyValue('--od-scale')) || 1;
      const distance = Math.ceil(overlay.clientWidth / 2 / scale + 540) * direction;
      // (Leaving, a piece also grows more and more transparent. The fade is additive — what the piece is showing now, minus 0 → 1 — so a piece that is
      //  hidden at that moment stays hidden, and one that is shown ends up gone.)
      const canFade = typeof KeyframeEffect !== 'undefined' && 'composite' in KeyframeEffect.prototype;
      const run = (from, to, duration, easing, fading = false) => pieces.flatMap((node) => {
        const slide = node.animate([{ translate: `${from}px 0px` }, { translate: `${to}px 0px` }], { duration, easing, fill: 'forwards' });
        return fading && canFade ? [slide, node.animate([{ opacity: 0 }, { opacity: -1 }], { duration, easing: 'cubic-bezier(.25, 0, .55, 1)', fill: 'forwards', composite: 'add' })] : [slide];
      });
      const finish = (list) => Promise.all(list.map((anim) => anim.finished.catch(() => {})));
      const out = run(0, -distance, SLIDE.out, 'cubic-bezier(.55, 0, .8, .45)', true);
      apply();
      finish(out).then(() => {
        if (closed || moving !== token) { out.forEach((anim) => anim.cancel()); return; }
        moveTo(ms, index);                                             // the next part's first picture, off to the right
        const into = run(distance, 0, SLIDE.in, 'cubic-bezier(.2, .8, .2, 1)');
        out.forEach((anim) => anim.cancel());
        finish(into).then(() => {
          into.forEach((anim) => anim.cancel());
          if (moving === token) { moving = 0; apply(); }                 // ... and the part plays
        });
      });
    }
    // Into the LAST part from its picture nothing slides: that part's own motion goes from the left to the right (the chat closes and the day moves across
    // to the right), and a slide of the whole picture in from the right would fight it. The clock just goes on from the picture; the old line leaves and the
    // new one comes up a moment later.
    function carryOn(index) {
      clearTimeout(holdTimer); waiting = -1; segment = index;
      sound?.play('stage', index);
      hideHint(); hintAfter = performance.now() + 380;
      showSegment(); apply();
    }
    const goTo = (index, direction = index >= segment ? 1 : -1) => {
      if (!closed && !moving && index === GATES.length && segment === GATES.length - 1 && waiting === GATES.length - 1) { carryOn(index); return; }
      slideTo(startOf(index), index, direction);                       // the start of part `index`
    };
    function advance() {                                               // next part (the last part: to its last picture)
      if (closed || moving) return;
      if (segment < GATES.length) goTo(segment + 1, 1);
      else if ((anims.clock?.currentTime || 0) < T.total) slideTo(T.total, segment, 1);
    }
    const retreat = () => { if (!closed && !moving) goTo(Math.max(0, segment - 1), -1); };   // the part before: it plays again
    // When the last picture has been shown for END_HOLD, the demo ends by itself (result 'done'); Esc and 跳过 end it at any time (result 'skip').
    const hold = options.endHold === false ? Infinity : (options.endHold ?? END_HOLD);
    let endTimer = 0, endScheduled = false;
    const endSoon = () => { if (!closed && !endScheduled && Number.isFinite(hold)) { endScheduled = true; endTimer = setTimeout(() => close('done'), hold); } };
    const cancelEnd = () => { clearTimeout(endTimer); endScheduled = false; };
    let frame = 0;
    const follow = () => {
      sync();
      const now = anims.clock?.currentTime || 0;
      if (sound) {
        if (lastClock >= 0 && now > lastClock && now - lastClock < 5000) {
          for (const at of CLICKS) if (lastClock < at && at <= now) sound.play('click');
          for (const cue of CUES) if (lastClock < cue.at && cue.at <= now) sound.play(cue.kind, cue.arg);
        }
        lastClock = now;
      }
      if (!moving && performance.now() >= hintAfter) showHint(segment, now);
      if (holds && !closed && !halted && waiting < 0 && segment < GATES.length && now >= GATES[segment].at) enter(segment);
      else if (!closed && !halted && waiting < 0 && now >= T.total - 1) endSoon();    // the story is over (played to its end, or scrubbed there and resumed)
      frame = root.requestAnimationFrame ? root.requestAnimationFrame(follow) : 0;
    };
    const passedBefore = (ms) => GATES.filter((gate) => gate.at < ms).length;     // a seek exactly on a gate stands before it
    const seek = (ms) => {
      const to = Math.max(0, Math.min(T.total, ms));
      halted = true; clearTimeout(holdTimer); moving = 0;
      moveTo(to, passedBefore(to));
    };
    const jump = (ms) => { moving = 0; moveTo(ms, passedBefore(ms)); };
    function close(result) {
      if (closed) return;
      closed = true;
      clearTimeout(endTimer); clearTimeout(holdTimer);
      if (frame && root.cancelAnimationFrame) root.cancelAnimationFrame(frame);
      root.removeEventListener('resize', fit);
      document.removeEventListener('keydown', onKey, true);
      sound?.music?.(false);
      sound?.close?.();
      const leave = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduced ? 1 : 260, easing: 'ease-out', fill: 'forwards' });
      leave.finished.finally(() => {
        overlay.remove();
        for (const [node, was] of held) node.inert = was;
        resolve(result);
        options.onClose?.(result);
      });
    }
    // Going on by hand: swipe (trackpad / wheel / drag) left or up for the next part, right or down for the one before; → ↓ Space Enter and ← ↑ do the
    // same; a click on a dash goes to that part.
    function onKey(event) {
      if (event.key === 'Escape') { event.preventDefault(); close('skip'); return; }
      const onButton = !!event.target?.closest?.('button');           // (Space and Enter press a focused button: leave them to it)
      if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(event.key) || ((event.key === ' ' || event.key === 'Enter') && !onButton)) { event.preventDefault(); advance(); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) { event.preventDefault(); retreat(); }
    }
    document.addEventListener('keydown', onKey, true);
    scene.skip.addEventListener('click', () => close('skip'));
    scene.dashes.forEach((dash, index) => dash.addEventListener('click', () => { if (index !== segment) goTo(index); }));
    let wheelSum = 0, wheelAt = 0, wheelLock = 0;
    overlay.addEventListener('wheel', (event) => {
      const now = performance.now();
      if (now < wheelLock) return;                                    // a trackpad flick sends events for a second: one flick, one part
      if (now - wheelAt > 250) wheelSum = 0;
      wheelAt = now;
      wheelSum += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(wheelSum) >= 60) { wheelLock = now + 800; (wheelSum > 0 ? advance : retreat)(); wheelSum = 0; }
    }, { passive: true });
    let down = null;
    overlay.addEventListener('pointerdown', (event) => { down = event.target.closest('button') ? null : [event.clientX, event.clientY]; });
    overlay.addEventListener('pointerup', (event) => {
      if (!down) return;
      const dx = event.clientX - down[0], dy = event.clientY - down[1];
      down = null;
      if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? advance : retreat)();
      else if (Math.abs(dy) >= 60 && Math.abs(dy) > Math.abs(dx) * 1.5) (dy < 0 ? advance : retreat)();
    });

    halted = true; apply(); anims.forEach((anim) => { anim.currentTime = 0; });
    showSegment();
    follow();
    if (reduced || !anims.length) { seek(T.total); endSoon(); }
    else { halted = false; apply(); }
    return {
      finished, data, scene, close, seek, jump,
      total: T.total, gates: GATES,
      // park at a gate as if the story had played up to it (for the preview page and the tests)
      gate: (index) => { seek(GATES[index].at); halted = false; enter(index); },
      waiting: () => waiting, segment: () => segment, moving: () => !!moving, next: advance, prev: retreat, goTo: (index) => goTo(index),
      time: () => anims.clock?.currentTime || 0,
      pause: () => { halted = true; apply(); },
      resume: () => { halted = false; apply(); },
      rate: (value) => { speed = value; apply(); }
    };
  }

  const api = { play, demoData, renderSoundtrack, TIMES: T, CLICKS, CUES, FINALE_MELODY, CLICK_DATA, GATES, HINTS, GATE_HOLD, POSE, FRAME, GEO: { CARDS, CARD_SMALL, CHAT, DR, SLIDER, BAR, PAGER, DAY_X, DAY_SHIFT, GROW, GROW_GAP } };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ATAOpeningDemo = api;
})(typeof window !== 'undefined' ? window : globalThis);
