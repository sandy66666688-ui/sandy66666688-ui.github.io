(() => {
  'use strict';
  // Chat module: a persistent input bar that turns into a side panel once you talk to it.
  // It reads and writes the notebook only through window.ATAHost and decides what you meant with
  // the local rules in chat-core.js and the shared flow in chat-flow.js (also the iPhone app's). Services and storage are
  // accessed through ATAHost; the conversation lives in memory for one account and is dropped when the account changes.
  const Host = window.ATAHost, Core = window.ATACore, Chat = window.ATAChatCore, Flow = window.ATAChatFlow;
  const root = document.getElementById('chatRoot');
  if (!Host || !Core || !Chat || !Flow || !root) return;

  // ---------------------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------------------
  const NEUTRAL_COLOR = '#A4A4A4';
  const colorOf = task => `var(--category-${window.ATAEventCard.categoryOf(task?.category)})`;
  const asset = name => `assets/chat/${name}.svg`;
  const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const fmtSecs = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const fmtSize = bytes => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${bytes} B`);
  const MAX_FILE = 10 * 1024 * 1024, MAX_ATTACHMENTS = 4;
  const U = n => `calc(${n} * var(--u))`;
  const short = task => Chat.shortTitle(task.title);

  // Every piece of user or model text goes through textContent; attributes are fixed strings.
  function h(tag, cls = '', text = null, attrs = null) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== null && text !== undefined) el.textContent = text;
    if (attrs) for (const [key, value] of Object.entries(attrs)) if (value !== null && value !== undefined && value !== false) el.setAttribute(key, value === true ? '' : String(value));
    return el;
  }
  const icon = (name, size, cls = '') => h('img', cls, null, { src: asset(name), alt: '', width: size, height: size, draggable: 'false' });
  const button = (cls, label, child = null) => {
    const el = h('button', cls, null, { type: 'button', 'aria-label': label });
    if (child) el.append(child);
    return el;
  };
  const button2 = (style, label, onClick, extra = {}) => {
    const el = h('button', `ch-btn ch-btn--${style}`, label, { type: 'button', 'data-ch-act': extra.act || label });
    if (extra.disabled) { el.disabled = true; el.setAttribute('aria-disabled', 'true'); }
    if (extra.pressed !== undefined) el.setAttribute('aria-pressed', String(extra.pressed));
    if (onClick) el.addEventListener('click', onClick);
    return el;
  };

  // ---------------------------------------------------------------------------------------
  // state
  // ---------------------------------------------------------------------------------------
  const S = {
    built: false, scope: null, open: false, snap: null,
    msgs: [], seq: 0, lastTs: null, focusTaskId: null, focusDraftId: null, lastText: '',
    // What the rules made of the last sentence (the Mac bar's internal-test feedback reads it): the intent, and which messages it made.
    trace: null, entry: '',
    attachments: [], urls: new Set(),
    voice: null, voiceUsed: false, voiceSeconds: 0, voiceBase: '',
    menuOpen: false, composing: false, busy: false,
    // The draft the desktop bar has up while its sentence is answered (ATAChatEntry.run): what the sentence is about unless it names another.
    draftId: '',
    // The pending question, the model's quota segment, and the user's sentences so far with the kind of answer each got
    // (the model's view of this conversation, requestContext): chat-flow.js's session.
    flow: Flow.session(),
    selKey: '', selectionIdsKey: '', selectionEl: null, dueTimer: 0, seenDue: new Set(), nearBottom: true, stick: false, previewTask: '',
    // Week / month: the reply tray above the bar shows the ATA messages from S.msgs[round] on (one round); trayAsk is the
    // pending draft's time question it shows ({ msg, m }), so a typed answer goes to that draft.
    round: -1, trayOn: false, trayAsk: null, trayQueued: false, trayKey: '', marksKey: ''
  };
  const ui = {};
  const DEFAULT_PLACEHOLDER = '新建todo、记事、改时间、问安排…';
  const WAVE = [4, 7, 10, 14, 9, 6, 12, 16, 11, 7, 5, 9, 13, 15, 10, 6, 8, 12, 9, 5, 4, 7, 10, 6, 4, 3];
  const ONE_ACTIONS = [['time', '改时间'], ['delay', '顺延 30 分钟'], ['done', '标为完成'], ['sub', '补充子事项'], ['cancel', '取消这件事']];
  const MANY_ACTIONS = [['delay', '全部顺延 30 分钟'], ['tomorrow', '一起改到明天'], ['done', '全部标为完成']];

  function quickActionsFor(sel) {
    if (sel.length !== 1) return MANY_ACTIONS;
    const task = sel[0], point = Core.isPoint(task), completed = task.status === 'completed';
    if (completed) return ONE_ACTIONS;
    if (point) return [
      ['time', task.point === 'end' ? '改截止时间' : '改提醒时间'],
      ['delay', task.point === 'end' ? '延后截止 30 分钟' : '推迟提醒 30 分钟'],
      ['done', '标为完成'], ['toEvent', '转成事件'], ['cancel', '取消提醒']
    ];
    const actions = [...ONE_ACTIONS];
    if (task.start !== null && Number.isInteger(task.duration) && !task.endDate) actions.splice(4, 0, ['toReminder', '转成提醒']);
    return actions;
  }

  // ---------------------------------------------------------------------------------------
  // building the DOM (lazily: nothing exists until the wide workspace is shown)
  // ---------------------------------------------------------------------------------------
  // The panel icon is drawn inline (a CSS mask of a file:// SVG is blocked as cross-origin).
  function panelGlyph() {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    for (const [key, value] of Object.entries({ viewBox: '0 0 14 14', width: 14, height: 14, fill: 'none', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(key, value);
    for (const d of ['M8.75 13.2708H5.25C2.0825 13.2708 0.729167 11.9175 0.729167 8.75V5.25C0.729167 2.0825 2.0825 0.729167 5.25 0.729167H8.75C11.9175 0.729167 13.2708 2.0825 13.2708 5.25V8.75C13.2708 11.9175 11.9175 13.2708 8.75 13.2708M5.25 1.60417C2.56083 1.60417 1.60417 2.56083 1.60417 5.25V8.75C1.60417 11.4392 2.56083 12.3958 5.25 12.3958H8.75C11.4392 12.3958 12.3958 11.4392 12.3958 8.75V5.25C12.3958 2.56083 11.4392 1.60417 8.75 1.60417H5.25',
      'M5.25 13.2708C5.01083 13.2708 4.8125 13.0725 4.8125 12.8333V1.16667C4.8125 0.9275 5.01083 0.729167 5.25 0.729167C5.48917 0.729167 5.6875 0.9275 5.6875 1.16667V12.8333C5.6875 13.0725 5.48917 13.2708 5.25 13.2708']) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', 'currentColor');
      svg.append(path);
    }
    return svg;
  }
  function buildBar() {
    const bar = h('div', 'ch-bar');
    Object.assign(bar.dataset, { state: 'default', armed: 'false', sel: '' });
    ui.quick = h('div', 'ch-bar__quick', null, { role: 'group', 'aria-label': '快捷操作' });
    const shell = h('div', 'ch-bar__shell'), line = h('div', 'ch-bar__line'), field = h('div', 'ch-bar__field');
    ui.attach = h('div', 'ch-bar__attach', null, { role: 'group', 'aria-label': '待发送的附件' });
    ui.ctx = h('div', 'ch-bar__ctx');
    const row = h('div', 'ch-bar__row');
    ui.cancel = button('ch-bar__cancel', '取消录音', icon('icon-close', 16));
    ui.plus = button('ch-bar__plus', '添加附件', icon('icon-plus', 16));
    ui.plus.title = '添加图片或文件';
    ui.plus.setAttribute('aria-haspopup', 'menu');
    ui.plus.setAttribute('aria-expanded', 'false');
    ui.input = h('input', 'ch-bar__input', null, { type: 'text', id: 'chInput', 'aria-label': '对 ATA 说', placeholder: DEFAULT_PLACEHOLDER, maxlength: 5000, autocomplete: 'off', enterkeyhint: 'send', spellcheck: 'false' });
    const listen = h('div', 'ch-bar__listen'), wave = h('div', 'ch-bar__wave', null, { 'aria-hidden': 'true' });
    for (const height of WAVE) { const bar2 = h('i'); bar2.style.setProperty('--h', height); wave.append(bar2); }
    ui.hint = h('span', 'ch-bar__hint', '正在听… 说完点 ✓', { role: 'status' });
    ui.timer = h('span', 'ch-bar__timer', '0:00', { 'aria-hidden': 'true' });
    listen.append(wave, ui.hint, ui.timer);
    ui.mic = button('ch-bar__mic', '语音输入', icon('icon-mic', 16));
    ui.send = button('ch-bar__send', '发送', icon('icon-send-active', 21));
    ui.send.title = '发送';
    ui.send.setAttribute('aria-disabled', 'true');
    ui.done = button('ch-bar__done', '说完了', icon('icon-check', 16));
    row.append(ui.cancel, ui.plus, ui.input, listen, ui.mic, ui.send, ui.done);
    field.append(ui.attach, ui.ctx, row);
    ui.toggle = button('ch-bar__toggle', '展开/收起对话面板', panelGlyph());
    ui.toggle.setAttribute('aria-expanded', 'false');
    ui.toggle.setAttribute('aria-controls', 'chPanel');
    line.append(field, ui.toggle);
    // The reply grows inside the gray base, above the input; its follow-up options sit outside the base, right-aligned.
    ui.tray = h('div', 'ch-tray', null, { role: 'status', 'aria-live': 'polite', 'aria-label': 'ATA 的回复' });
    ui.tray.hidden = true;
    ui.chips = h('div', 'ch-bar__chips', null, { role: 'group', 'aria-label': '回复里的选项' });
    ui.chips.hidden = true;
    shell.append(ui.tray, line);
    bar.append(ui.quick, ui.chips, shell);
    return bar;
  }

  function build() {
    if (S.built) return;
    S.built = true;
    ui.barHost = h('div', 'ch-barhost', null, { id: 'chBarHost' });
    ui.dock = h('div', 'ch-dock', null, { id: 'chDock' });
    ui.panel = h('aside', 'ch-panel', null, { id: 'chPanel', 'aria-label': '对话面板' });
    const head = h('header', 'ch-panel__head');
    head.append(h('h2', 'ch-panel__title', 'CHAT'));
    ui.close = button('ch-panel__close', '关闭对话面板', h('img', '', null, { src: asset('icon-close-panel'), alt: '', width: 14, height: 14 }));
    head.append(ui.close);
    const body = h('div', 'ch-panel__body');
    ui.msgs = h('div', 'ch-panel__msgs', null, { id: 'chMsgs', role: 'log', 'aria-live': 'polite', 'aria-label': '对话记录', tabindex: '0' });
    ui.jump = button('ch-panel__jump', '回到最新消息');
    ui.jump.textContent = '↓ 新消息';
    ui.jump.hidden = true;
    body.append(ui.msgs, ui.jump);
    ui.foot = h('div', 'ch-panel__foot');
    ui.panel.append(head, h('hr', 'ch-panel__rule'), body, ui.foot);
    ui.dock.append(ui.panel);
    ui.bar = buildBar();
    ui.barHost.append(ui.bar);
    root.append(ui.barHost, ui.dock);
    wire();
    S.snap = Host.snapshot();
    S.scope = S.snap.scope;
    syncSelection(S.snap);
    syncBar();
    startDueTimer();
  }

  // ---------------------------------------------------------------------------------------
  // bar state
  // ---------------------------------------------------------------------------------------
  const armed = () => !!ui.input.value.trim() || S.attachments.length > 0;
  function syncBar() {
    if (!S.built) return;
    const sel = selectedTasks(S.snap);
    const plusMode = sel.length ? 'edit' : 'add';
    if (plusMode === 'edit' && S.menuOpen) closeMenu({ restore: false });
    const plusIcon = asset(plusMode === 'edit' ? 'icon-pencil' : 'icon-plus');
    if (ui.plus.firstElementChild.getAttribute('src') !== plusIcon) ui.plus.firstElementChild.src = plusIcon;
    const plusLabel = sel.length > 1 ? '修改所选事项' : sel.length ? '修改所选事件' : '添加附件';
    ui.plus.setAttribute('aria-label', plusLabel);
    ui.plus.title = plusLabel;
    if (sel.length) {
      ui.plus.removeAttribute('aria-haspopup');
      ui.plus.removeAttribute('aria-expanded');
    } else {
      ui.plus.setAttribute('aria-haspopup', 'menu');
      ui.plus.setAttribute('aria-expanded', String(S.menuOpen));
    }
    let state = 'default';
    if (S.voice) state = 'voice';
    else if (S.attachments.length) state = 'attach';
    else if (ui.input.value.trim()) state = 'typing';
    else if (sel.length > 1) state = 'multi';
    else if (sel.length === 1) state = 'selected';
    ui.bar.dataset.state = state;
    ui.bar.dataset.sel = sel.length > 1 ? 'multi' : sel.length ? 'one' : '';
    ui.bar.dataset.armed = String(armed());
    ui.send.setAttribute('aria-disabled', String(!armed()));
    ui.input.placeholder = sel.length > 1 ? `对这 ${sel.length} 件事说点什么，例如：都往后挪半小时` : sel.length === 1 ? '对这件事说点什么，例如：延长半小时' : DEFAULT_PLACEHOLDER;
  }

  function selectedTasks(snap) {
    if (!snap) return [];
    return snap.selection.map(id => snap.tasks.find(task => task.id === id)).filter(Boolean);
  }

  // Quick actions and the context chip follow the selection; rebuilt only when something shown changed.
  function syncSelection(snap) {
    const sel = selectedTasks(snap);
    const idsKey = JSON.stringify(snap.selection);
    const picked = idsKey !== S.selectionIdsKey && sel.length > 0;
    S.selectionIdsKey = idsKey;
    // The time card's preview belongs to the event it was made for: picking another one (or none) puts the event back.
    if (S.previewTask && !sel.some(t => t.id === S.previewTask)) clearTimePreview();
    const key = JSON.stringify(sel.map(t => [t.id, t.title, t.date, t.endDate, t.start, t.duration, t.durationEstimated, t.point, t.status, t.category]));
    if (key !== S.selKey) {
      S.selKey = key;
      S.selectionEl?.remove();
      S.selectionEl = null;
      ui.quick.replaceChildren();
      ui.ctx.replaceChildren();
      if (sel.length) {
        for (const [id, label] of quickActionsFor(sel)) {
          const chip = h('button', 'ch-btn--option', label, { type: 'button', 'data-ch-quick': id });
          chip.addEventListener('click', () => runQuick(id, label));
          ui.quick.append(chip);
        }
        const chip = h('div', 'ch-sel');
        if (sel.length === 1) {
          const task = sel[0];
          chip.style.setProperty('--evc-color', colorOf(task));
          const bar = h('span', 'ch-sel__bar');
          chip.append(bar, h('span', 'ch-sel__title', short(task)), h('span', 'ch-sel__time', Chat.span(task.start, task.duration)));
          const x = button('ch-sel__x', '取消选中', icon('icon-close-sm', 12));
          x.addEventListener('click', () => Host.select([]));
          chip.append(x);
          ui.ctx.append(chip, h('span', 'ch-bar__ctx-hint', '已选中，直接说要怎么改'));
        } else {
          const bars = h('span', 'ch-sel__bars');
          for (const task of sel.slice(0, 3)) { const bar = h('span', 'ch-sel__bar'); bar.style.setProperty('--evc-color', colorOf(task)); bars.append(bar); }
          const x = button('ch-sel__x', '清除选择', icon('icon-close-sm', 12));
          x.addEventListener('click', () => Host.select([]));
          chip.append(bars, h('span', 'ch-sel__title', `已选 ${sel.length} 件`), x);
          ui.ctx.append(chip, h('span', 'ch-bar__ctx-hint', '按住 ⌘ 继续点选'));
        }
        S.selectionEl = renderSelectionMessage(sel);
        // Picking an event is the user asking to see it: take the panel to the end once.
        if (picked) S.stick = true;
        appendEl(S.selectionEl);
      }
    }
    syncBar();
    // The bar is taller with the quick actions: take the end into view again once it has its final size.
    if (picked && S.stick) scrollToEnd(false);
  }

  function renderSelectionMessage(tasks) {
    const message = h('div', 'ch-msg ch-msg--selection', null, { 'aria-label': '所选事项详情' });
    const body = h('div', 'ch-msg__body');
    const card = cardShell('selection');
    cardHead(card, 'card-icon-edit', tasks.length === 1 ? '所选事项详情' : `已选 ${tasks.length} 件事项`);
    for (const task of tasks.slice(0, 8)) {
      const row = h('div', 'ch-card__selection-item');
      const title = h('div', 'ch-card__title-row');
      title.style.setProperty('--evc-color', colorOf(task));
      title.append(h('i', 'ch-card__title-bar'), h('span', 'ch-card__title', task.title));
      const fields = h('div', 'ch-card__fields');
      const field = (label, value, cls = '') => {
        const line = h('div', 'ch-field');
        line.append(h('span', 'ch-field__label', label), h('span', `ch-field__value${cls}`, value));
        fields.append(line);
      };
      const multi = Chat.isMulti(task), point = Core.isPoint(task);
      const time = multi ? '全天' : task.start === null ? '未定' : point ? Core.pointLabel(task) : task.duration === null ? `${Chat.clock(task.start)} · 未录入时长` : Chat.span(task.start, task.duration);
      field('日期', multi ? `${Chat.shortDay(task.date)} – ${Chat.shortDay(task.endDate)}` : Chat.dayLabel(task.date, S.snap.today));
      field('时间', time, ' ch-field__value--time');
      if (!multi && !point) field('时长', task.duration === null ? '未录入时间' : Chat.durationText(task.duration));
      field('分类', catLabel(task.category));
      field('状态', Core.taskState(task, new Date(S.snap.now)).label);
      row.append(title, fields);
      card.append(row);
    }
    addNote(card, tasks.length === 1 ? '可以直接在下方告诉我怎么修改。' : `${tasks.length > 8 ? `另有 ${tasks.length - 8} 件未展开。` : ''}可以使用下方快捷操作修改所选事项。`);
    body.append(card);
    message.append(body);
    return message;
  }

  // ---------------------------------------------------------------------------------------
  // placement: bottom bar <-> panel foot, one chat input at a time
  // ---------------------------------------------------------------------------------------
  function mountBar(inPanel) {
    const active = document.activeElement, keep = ui.bar.contains(active) ? active : null;
    const [from, to] = keep === ui.input ? [ui.input.selectionStart, ui.input.selectionEnd] : [null, null];
    (inPanel ? ui.foot : ui.barHost).append(ui.bar);
    ui.bar.classList.toggle('ch-bar--in-panel', inPanel);
    if (keep && keep.isConnected) {
      keep.focus({ preventScroll: true });
      if (from !== null) try { ui.input.setSelectionRange(from, to); } catch { /* not a text input */ }
    }
  }
  // Day view: talking opens the panel as before. Week / month (Figma 周月 chat 对话 UX, rules 1–4): a reply starts a round in the
  // tray above the bar instead (one round only); only the panel button (history) opens the panel there.
  function openPanel({ focus = false, history = false } = {}) {
    if (S.built && !S.open && !history && !dayMode()) { startRound(); if (focus) ui.input.focus({ preventScroll: true }); return; }
    if (!S.built || S.open) { if (focus && S.open) ui.input.focus(); return; }
    S.open = true;
    root.dataset.open = 'true';
    ui.dock.classList.add('is-open');
    mountBar(true);
    ui.toggle.setAttribute('aria-expanded', 'true');
    ui.toggle.dataset.unread = 'false';
    Host.setPanelOpen(true);
    for (const msg of S.msgs) msg.slider?.mount();
    scrollToEnd(true);
    if (focus) ui.input.focus({ preventScroll: true });
  }
  function closePanel({ focus = 'toggle' } = {}) {
    if (!S.built || !S.open) return;
    S.open = false;
    delete root.dataset.open;
    ui.dock.classList.remove('is-open');
    mountBar(false);
    ui.toggle.setAttribute('aria-expanded', 'false');
    clearTimePreview();
    Host.setPanelOpen(false);
    if (focus === 'toggle') ui.toggle.focus({ preventScroll: true });
    else if (focus === 'input') ui.input.focus({ preventScroll: true });
  }
  const togglePanel = () => (S.open ? closePanel() : openPanel({ focus: true, history: true }));

  const dayMode = () => (S.snap?.rangeMode || 'day') === 'day';
  // The messages from here on are this round's: the next sentence or option replaces them in the tray.
  function startRound() {
    S.round = S.msgs.length;
    S.trayOn = true;
    queueTray();
  }
  function closeTray() {
    if (!S.trayOn && S.round < 0) return;
    S.trayOn = false;
    S.round = -1;
    S.trayAsk = null;
    renderTray();
  }

  // ---------------------------------------------------------------------------------------
  // "+" menu
  // ---------------------------------------------------------------------------------------
  const MENU_ITEMS = [
    ['image', 'icon-menu-image', '图片', '截图、照片里的时间会被读出来'],
    ['file', 'icon-menu-file', '文件', 'PDF、文档、会议纪要']
  ];
  function openMenu() {
    if (S.menuOpen) return;
    S.menuOpen = true;
    ui.menu = h('div', 'ch-menu ch-menu--above', null, { id: 'chMenu', role: 'menu', 'aria-label': '添加' });
    for (const [id, img, name, desc] of MENU_ITEMS) {
      const item = h('button', 'ch-menu__item', null, { type: 'button', role: 'menuitem', tabindex: '-1', 'data-ch-menu': id });
      const text = h('span', 'ch-menu__text');
      text.append(h('span', 'ch-menu__name', name), h('span', 'ch-menu__desc', desc));
      const iconBox = h('span', 'ch-menu__icon');
      iconBox.append(icon(img, 16));
      item.append(iconBox, text);
      item.addEventListener('click', () => pickMenu(id));
      ui.menu.append(item);
    }
    ui.menu.append(h('p', 'ch-menu__hint', '也可以把图片、文件直接拖到输入条'));
    ui.menu.addEventListener('keydown', menuKeys);
    ui.bar.append(ui.menu);
    ui.plus.setAttribute('aria-expanded', 'true');
    ui.plus.setAttribute('aria-controls', 'chMenu');
    ui.menu.querySelector('[role="menuitem"]').focus({ preventScroll: true });
  }
  function closeMenu({ restore = true } = {}) {
    if (!S.menuOpen) return;
    S.menuOpen = false;
    ui.menu.remove();
    ui.menu = null;
    ui.plus.setAttribute('aria-expanded', 'false');
    ui.plus.removeAttribute('aria-controls');
    if (restore) ui.plus.focus({ preventScroll: true });
  }
  function menuKeys(event) {
    const items = [...ui.menu.querySelectorAll('[role="menuitem"]')], at = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    } else if (event.key === 'Home') { event.preventDefault(); items[0].focus(); }
    else if (event.key === 'End') { event.preventDefault(); items.at(-1).focus(); }
    else if (event.key === 'Tab') closeMenu({ restore: false });
  }
  function pickMenu(id) {
    closeMenu();
    const scope = S.scope;
    const picker = h('input', '', null, { type: 'file', 'data-ch-file': id, tabindex: '-1', 'aria-hidden': 'true' });
    if (id === 'image') picker.accept = 'image/*';
    else picker.accept = '.pdf,.docx,.txt,.md,.csv,.tsv,.json,.ics';
    picker.multiple = true;
    picker.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
    ui.bar.append(picker);
    picker.addEventListener('change', () => {
      if (S.scope === scope) {
        addFiles([...picker.files], id);
        ui.input.focus({ preventScroll: true });
      }
      picker.remove();
    });
    picker.addEventListener('cancel', () => picker.remove());
    picker.click();
  }

  // ---------------------------------------------------------------------------------------
  // Original File objects stay in this account's conversation for reading and retrying.
  // ---------------------------------------------------------------------------------------
  function addFiles(files, hint) {
    for (const file of files) {
      if (S.attachments.length >= MAX_ATTACHMENTS) { Host.toast(`一次最多带 ${MAX_ATTACHMENTS} 个附件。`); break; }
      if (file.size > MAX_FILE) { Host.toast(`「${file.name}」超过 10 MB，换个小一点的文件吧。`); continue; }
      try { window.ATAAttachmentReader.validate(file); } catch (error) { Host.toast(error.message); continue; }
      const image = window.ATAAttachmentReader.isImage(file);
      if (hint === 'image' && !image) { Host.toast(`「${file.name}」不是图片。`); continue; }
      const att = { id: uid(), kind: image ? 'image' : 'file', name: file.name || (image ? '图片' : '文件'), size: file.size, type: file.type, file };
      if (image) { att.url = URL.createObjectURL(file); S.urls.add(att.url); }
      S.attachments.push(att);
    }
    renderAttachments();
  }
  function removeAttachment(id) {
    const at = S.attachments.findIndex(a => a.id === id);
    if (at < 0) return;
    const [att] = S.attachments.splice(at, 1);
    if (att.url && !S.msgs.some(m => (m.attachments || []).some(a => a.url === att.url))) { URL.revokeObjectURL(att.url); S.urls.delete(att.url); }
    renderAttachments();
    ui.input.focus({ preventScroll: true });
  }
  function fileMeta(att) {
    const ext = (att.name.match(/\.([A-Za-z0-9]{1,5})$/) || [])[1];
    return `${ext ? ext.toUpperCase() : (att.type.split('/')[1] || '文件').toUpperCase().slice(0, 6)} · ${fmtSize(att.size)}`;
  }
  function renderAttachments() {
    ui.attach.replaceChildren();
    for (const att of S.attachments) {
      if (att.kind === 'image') {
        const thumb = h('div', 'ch-thumb');
        if (att.url) thumb.append(h('img', 'ch-thumb__pic', null, { src: att.url, alt: att.name }));
        else thumb.append(icon('icon-image-thumb', 16, 'ch-thumb__icon'));
        const x = button('ch-thumb__remove', `移除图片：${att.name}`, icon('icon-close-xs-white', 10));
        x.addEventListener('click', () => removeAttachment(att.id));
        thumb.append(x);
        ui.attach.append(thumb);
      } else {
        const chip = h('div', 'ch-file');
        const iconBox = h('span', 'ch-file__icon');
        iconBox.append(icon('icon-file-white', 16));
        const meta = h('span', 'ch-file__meta');
        meta.append(h('span', 'ch-file__name', att.name), h('span', 'ch-file__size', fileMeta(att)));
        const x = button('ch-file__remove', `移除文件：${att.name}`, icon('icon-close-sm', 12));
        x.addEventListener('click', () => removeAttachment(att.id));
        chip.append(iconBox, meta, x);
        ui.attach.append(chip);
      }
    }
    syncBar();
  }
  function wireDrop() {
    ui.input.addEventListener('paste', event => {
      const files = [...(event.clipboardData?.files || [])];
      if (files.length) { event.preventDefault(); addFiles(files, 'any'); }
    });
    const types = event => [...(event.dataTransfer?.types || [])].includes('Files');
    ui.bar.addEventListener('dragenter', event => { if (types(event)) { event.preventDefault(); ui.bar.dataset.drop = 'over'; } });
    ui.bar.addEventListener('dragover', event => { if (types(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; ui.bar.dataset.drop = 'over'; } });
    ui.bar.addEventListener('dragleave', event => { if (!ui.bar.contains(event.relatedTarget)) delete ui.bar.dataset.drop; });
    ui.bar.addEventListener('drop', event => {
      delete ui.bar.dataset.drop;
      if (!types(event)) return;
      event.preventDefault();
      const files = [...event.dataTransfer.files];
      if (files.length) addFiles(files, 'any'); else Host.toast('只能拖入图片或文件。');
    });
  }

  // ---------------------------------------------------------------------------------------
  // voice: the transcript only ever lands in the input box; sending it is a separate step
  // ---------------------------------------------------------------------------------------
  function startVoice() {
    if (S.voice) return;
    if (!Host.speech.supported()) { Host.toast('当前浏览器不支持语音识别，可先输入文字。'); return; }
    S.voiceBase = ui.input.value ? `${ui.input.value.trim()} ` : '';
    const voice = S.voice = { startedAt: Date.now(), timeout: 0, cancelled: false };
    ui.timer.textContent = '0:00';
    const tick = () => {
      if (S.voice !== voice || voice.stopping) return;
      ui.timer.textContent = fmtSecs(Math.max(0, Math.floor((Date.now() - voice.startedAt) / 1000)));
      voice.timeout = setTimeout(tick, 1000);
    };
    voice.timeout = setTimeout(tick, 1000);
    syncBar();
    const started = Host.speech.start({
      onText(text) { if (S.voice === voice) { ui.input.value = S.voiceBase + text; S.voiceUsed = true; } },
      onError(message) { Host.toast(message); },
      onEnd() { finishVoice(voice); }
    });
    if (started === false && S.voice === voice) finishVoice(voice);
  }
  function finishVoice(voice) {
    if (S.voice !== voice) return;
    clearTimeout(voice.timeout);
    clearTimeout(voice.guard);
    S.voiceSeconds = Math.max(1, Math.floor((Date.now() - voice.startedAt) / 1000));
    S.voice = null;
    if (voice.cancelled) { ui.input.value = S.voiceBase.trim(); S.voiceUsed = false; }
    else if (!ui.input.value.trim()) S.voiceUsed = false;
    syncBar();
    ui.input.focus({ preventScroll: true });
  }
  function stopVoice(cancelled) {
    const voice = S.voice;
    if (!voice) return;
    voice.cancelled = cancelled;
    if (cancelled) { Host.speech.cancel(); finishVoice(voice); return; }
    // “说完了”: the recogniser may still deliver its last words; onEnd closes the state, and a host that
    // stays quiet is cut off after a moment.
    voice.stopping = true;
    clearTimeout(voice.timeout);
    Host.speech.stop();
    if (S.voice === voice) voice.guard = setTimeout(() => finishVoice(voice), 1500);
  }

  // ---------------------------------------------------------------------------------------
  // wiring
  // ---------------------------------------------------------------------------------------
  function wire() {
    ui.input.addEventListener('input', () => { if (!ui.input.value.trim()) S.voiceUsed = false; syncBar(); });
    ui.input.addEventListener('compositionstart', () => { S.composing = true; });
    ui.input.addEventListener('compositionend', () => { S.composing = false; });
    ui.input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !S.composing && event.keyCode !== 229) { event.preventDefault(); send(); }
    });
    ui.send.addEventListener('click', () => { if (armed()) send(); else ui.input.focus(); });
    ui.mic.addEventListener('click', startVoice);
    ui.cancel.addEventListener('click', () => stopVoice(true));
    ui.done.addEventListener('click', () => stopVoice(false));
    ui.plus.addEventListener('click', () => {
      if (selectedTasks(S.snap).length) ui.input.focus({ preventScroll: true });
      else if (S.menuOpen) closeMenu();
      else openMenu();
    });
    ui.toggle.addEventListener('click', togglePanel);
    ui.close.addEventListener('click', () => closePanel());
    ui.jump.addEventListener('click', () => scrollToEnd(true));
    for (const type of ['wheel', 'touchmove', 'pointerdown']) ui.msgs.addEventListener(type, () => { S.stick = false; }, { passive: true });
    ui.msgs.addEventListener('keydown', event => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) S.stick = false; });
    ui.msgs.addEventListener('scroll', () => {
      S.nearBottom = nearEnd();
      if (S.nearBottom) ui.jump.hidden = true;
    }, { passive: true });
    // Escape is handled here so the page's own Escape handler (deselect, close) does not also run.
    root.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (S.menuOpen) closeMenu();
      else if (S.voice) stopVoice(true);
      else if (S.trayOn && !S.open) closeTray();
      else if (selectedTasks(S.snap).length) Host.select([]);
      else if (S.open) closePanel({ focus: ui.bar.contains(document.activeElement) ? 'input' : 'toggle' });
    });
    // Esc anywhere on the page puts the tray away before the page's own Escape deselects.
    document.addEventListener('keydown', event => {
      // An open dialog or popover (date calendar, view menu, repeat menu) takes its own Esc first.
      if (event.key !== 'Escape' || !S.trayOn || S.open || root.contains(event.target) || document.querySelector('.modal-backdrop.is-open, #dateCalendar:not([hidden]), #sideViewMenu:not([hidden]), #repeatMenu')) return;
      event.stopPropagation();
      closeTray();
    }, true);
    ui.tray.addEventListener('click', event => { if (event.target.closest('.ch-tray__x')) closeTray(); });
    document.addEventListener('pointerdown', event => {
      if (S.menuOpen && !ui.menu.contains(event.target) && !ui.plus.contains(event.target)) closeMenu({ restore: false });
    }, true);
    wireDrop();
  }

  // ---------------------------------------------------------------------------------------
  // messages
  // ---------------------------------------------------------------------------------------
  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function scrollToEnd(force) {
    if (!ui.msgs) return;
    const top = ui.msgs.scrollHeight;
    if (force && !reduceMotion() && S.open) ui.msgs.scrollTo({ top, behavior: 'smooth' });
    else ui.msgs.scrollTop = top;
    S.nearBottom = true;
    ui.jump.hidden = true;
  }
  const nearEnd = () => ui.msgs.scrollHeight - ui.msgs.scrollTop - ui.msgs.clientHeight < 24;
  // Stay at the bottom while the reader is there; a reader who scrolled up keeps their place. The user's own trigger (a sent
  // sentence, a picked event) takes the panel to the end once and leaves S.stick up, so the answer that comes a moment later
  // follows too; the first thing the user does in the panel by hand (scroll, click, drag) lowers it, and the next trigger raises it.
  function appendEl(el) {
    const follow = nearEnd() || S.stick;
    ui.msgs.append(el);
    if (follow) scrollToEnd(false);
    else { S.nearBottom = false; if (S.open) ui.jump.hidden = false; }
  }
  function addDivider(ts) {
    const el = h('div', 'ch-divider', null, { role: 'separator' });
    el.append(h('span', 'ch-divider__text', Chat.dividerLabel(ts, ts)));
    appendEl(el);
  }
  async function copyMessage(msg, control) {
    const text = [msg.text, ...(msg.attachments || []).map(att => att.name)].filter(Boolean).join('\n');
    if (!text) { Host.toast('这条消息没有可复制的文字。'); return; }
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const input = h('textarea', 'ch-sr', text, { 'aria-hidden': 'true', tabindex: '-1' });
        try {
          document.body.append(input);
          input.select();
          if (!document.execCommand('copy')) throw new Error('clipboard unavailable');
        } finally { input.remove(); }
      }
      control.dataset.state = 'copied';
      control.setAttribute('aria-label', '已复制消息');
      control.title = '已复制';
      const image = control.querySelector('img');
      if (image) image.src = asset('icon-check-done');
      Host.toast('已复制消息');
      clearTimeout(control._copyTimer);
      control._copyTimer = setTimeout(() => {
        delete control.dataset.state;
        control.setAttribute('aria-label', '复制消息');
        control.title = '复制消息';
        if (image) image.src = asset('icon-copy');
      }, 1400);
    } catch {
      Host.toast('复制失败，请重试。');
    }
  }
  function pushMsg(msg) {
    const ts = Date.now();
    if (Chat.needsDivider(S.lastTs, ts)) addDivider(ts);
    S.lastTs = ts;
    msg.id = ++S.seq;
    msg.ts = ts;
    if (msg.role === 'user') S.stick = true;
    // A sentence from the desktop bar (ATAChatEntry.run) answers there; the page's tray leaves it to the history.
    if (S.entry) msg.fromBar = true;
    S.msgs.push(msg);
    msg.el = renderMsg(msg);
    if (S.open && !reduceMotion()) msg.el.classList.add('ch-msg--enter');
    appendEl(msg.el);
    msg.slider?.mount();
    if (msg.role === 'ata' && msg.proactive && !S.open) ui.toggle.dataset.unread = 'true';
    if (S.trayOn) queueTray();
    return msg;
  }
  const pushUser = fields => pushMsg({ role: 'user', ...fields });
  const say = (text, extra = {}) => pushMsg({ role: 'ata', text, ...extra });

  function renderMsg(msg) {
    if (msg.role === 'user') {
      const el = h('div', `ch-msg ch-msg--user${msg.source ? ' ch-msg--voice' : ''}${msg.attachments?.length ? ' ch-msg--attach' : ''}`);
      const bubble = h('div', 'ch-msg__bubble');
      if (msg.source) {
        const src = h('div', 'ch-msg__src');
        src.append(icon(msg.source.kind === 'voice' ? 'icon-mic-source' : 'icon-phone', 12), h('span', '', msg.source.label));
        bubble.append(src);
      }
      if (msg.attachments?.length) {
        const atts = h('div', 'ch-msg__atts');
        for (const att of msg.attachments) {
          if (att.kind === 'image') {
            const thumb = h('div', 'ch-msg__thumb');
            thumb.append(att.url ? h('img', 'ch-msg__thumb-img', null, { src: att.url, alt: att.name }) : icon('icon-image-thumb', 16));
            atts.append(thumb);
          } else {
            const file = h('div', 'ch-msg__file');
            file.append(h('b', '', att.name), h('span', '', fileMeta(att)));
            atts.append(file);
          }
        }
        bubble.append(atts);
      }
      if (msg.text) bubble.append(h('p', 'ch-msg__text', msg.text));
      const copy = button('ch-msg__copy', '复制消息', icon('icon-copy', 15));
      copy.title = '复制消息';
      copy.addEventListener('click', event => { event.stopPropagation(); copyMessage(msg, copy); });
      el.append(bubble, copy);
      return el;
    }
    const el = h('div', 'ch-msg ch-msg--ata'), body = h('div', 'ch-msg__body');
    if (msg.text) body.append(h('p', 'ch-msg__text', msg.text));
    if (msg.extraction) body.append(renderExtraction(msg));
    if (msg.quick?.length) body.append(renderQuick(msg));
    if (msg.card) body.append(renderCard(msg));
    el.append(body);
    return el;
  }
  function renderQuick(msg) {
    const box = h('div', 'ch-msg__quick');
    msg.quick.forEach((q, i) => {
      const chip = h('button', 'ch-btn--option', q.label, { type: 'button', 'data-ch-act': q.label });
      if (!q.keep && msg.quickUsed !== undefined) { chip.disabled = true; chip.setAttribute('aria-pressed', String(msg.quickUsed === i)); }
      chip.addEventListener('click', () => runQuickReply(msg, q, i));
      box.append(chip);
    });
    return box;
  }
  async function runQuickReply(msg, q, i) {
    if (!q.keep) { if (msg.quickUsed !== undefined) return; msg.quickUsed = i; refreshMsg(msg); }
    await q.run();
  }
  function refreshMsg(msg) {
    if (S.trayOn) queueTray();
    if (!msg.el || !msg.el.isConnected) return;
    const active = document.activeElement, had = msg.el.contains(active), act = had ? active.dataset?.chAct : null;
    const follow = nearEnd();
    const next = renderMsg(msg);
    msg.el.replaceWith(next);
    msg.el = next;
    msg.slider?.mount();
    // A card that grows or shrinks at the end of the history (the time card opening up) keeps the end in view.
    if (follow) scrollToEnd(false);
    if (had) {
      const again = act && [...next.querySelectorAll('[data-ch-act]')].find(el => el.dataset.chAct === act && !el.disabled);
      (again || next.querySelector('.ch-card') || next).focus?.({ preventScroll: true });
    }
  }

  // ---------------------------------------------------------------------------------------
  // Scrollable day ruler: browse the surrounding days; adjust the event in 15-minute steps.
  // ---------------------------------------------------------------------------------------
  function createSlider(opts) {
    // Browsing is independent of the editable day's bounds: scrolling never writes a time.
    let win = { start: 0, end: Math.max(1440, opts.pick.end) }, pick = { ...opts.pick }, drag = null, focused = null;
    const date = opts.date, today = opts.today;
    const selectedDays = Array.from({ length: Math.ceil(win.end / 1440) }, (_, offset) => Core.addDays(date, offset));
    const days = [...new Set([-1, 0, 1].map(offset => Core.addDays(today, offset)).concat(selectedDays))].sort();
    const origin = days.indexOf(date) * 1440;
    const hourWidth = Math.max(24, Math.min(80, 240 / ((opts.win.end - opts.win.start) / 60)));
    const railWidth = 30 + days.length * 24 * hourWidth;
    const clock = minutes => Chat.clock(((minutes % 1440) + 1440) % 1440);
    const timeText = minutes => minutes === 1440 ? '24:00' : minutes > 1440 ? `次日 ${clock(minutes)}` : clock(minutes);
    const el = h('div', 'ch-slider', null, { 'data-ch-slider': '' });
    el.dataset.state = 'idle';
    const nav = h('div', 'ch-slider__days', null, { role: 'group', 'aria-label': '浏览时间刻度的日期' });
    const viewport = h('div', 'ch-slider__viewport', null, { tabindex: '0', role: 'group', 'aria-label': '时间刻度，左右滑动或用方向键浏览全天；拖动事件条和手柄调整时间' });
    const dayText = h('span', 'ch-slider__day', Chat.dayLabel(date, today));
    const rail = h('div', 'ch-slider__rail');
    rail.style.width = U(railWidth);
    const scale = () => viewport.getBoundingClientRect().width / 270 || 1;
    const xOf = minutes => 15 + (origin + minutes) / 60 * hourWidth;
    const buttons = [];
    function updateView() {
      const center = (viewport.scrollLeft + viewport.clientWidth / 2) / scale();
      const index = Math.max(0, Math.min(days.length - 1, Math.floor((center - 15) / (24 * hourWidth))));
      dayText.textContent = Chat.dayLabel(days[index], today);
      el.dataset.viewDate = days[index];
      buttons.forEach(({ button, day }) => button.setAttribute('aria-pressed', String(day === days[index])));
      opts.onBrowse?.(viewport.scrollLeft / scale());
    }
    function scrollToX(x) {
      viewport.scrollLeft = Math.max(0, x * scale());
      updateView();
    }
    function reveal(edge = null) {
      const left = viewport.scrollLeft / scale(), width = 270;
      const start = xOf(pick.start) - 14, end = xOf(pick.end) + 14;
      if (edge) {
        const x = xOf(edge === 'start' ? pick.start : pick.end);
        if (x < left + 28 || x > left + width - 28) scrollToX(x - width / 2);
      } else if (start < left || end > left + width) scrollToX((start + end - width) / 2);
    }
    for (const offset of [-1, 0, 1]) {
      const day = Core.addDays(today, offset);
      const btn = button('ch-slider__day-btn', `查看${Chat.relativeDay(day, today)}全天时间`);
      btn.textContent = Chat.relativeDay(day, today);
      btn.addEventListener('click', () => scrollToX(15 + days.indexOf(day) * 24 * hourWidth - 10));
      buttons.push({ button: btn, day });
      nav.append(btn);
    }
    const selected = button('ch-slider__day-btn', '回到所选时间');
    selected.textContent = '所选时间';
    selected.addEventListener('click', () => scrollToX((xOf(pick.start) + xOf(pick.end) - 270) / 2));
    nav.append(selected);
    const track = h('div', 'ch-slider__track');
    const bar = h('div', 'ch-slider__bar');
    bar.style.setProperty('--evc-color', opts.color || NEUTRAL_COLOR);
    bar.append(h('span', '', opts.title || ''));
    const handles = {};
    for (const edge of ['start', 'end']) {
      const handle = h('div', `ch-slider__handle ch-slider__handle--${edge}`, null, { role: 'slider', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-label': edge === 'start' ? '开始时间' : '结束时间' });
      handle.dataset.chEdge = edge;
      handle.dataset.chAct = `slider-${edge}`;
      handles[edge] = handle;
    }
    const tip = h('div', 'ch-slider__tip', '', { 'aria-hidden': 'true' });
    tip.hidden = true;
    const live = h('span', 'ch-sr', '', { role: 'status', 'aria-live': 'polite' });
    let ticks = [];
    const minuteAt = clientX => {
      const rect = rail.getBoundingClientRect();
      return Math.round(((clientX - rect.left) / scale() - 15) / hourWidth * 4) * Chat.STEP - origin;
    };
    function buildTicks() {
      for (const node of ticks) node.remove();
      ticks = [];
      track.style.width = U(days.length * 24 * hourWidth);
      for (let dayIndex = 0; dayIndex < days.length; dayIndex++) {
        for (let minute = 0; minute < 1440; minute += Chat.STEP) {
          const hour = minute % 60 === 0, x = 15 + (dayIndex * 24 + minute / 60) * hourWidth;
          const tick = h('i', `ch-slider__tick${hour ? ' ch-slider__tick--hour' : ''}${minute === 0 ? ' ch-slider__tick--day' : ''}`);
          tick.style.left = U(x - 0.5);
          ticks.push(tick);
          if (hour && minute % 120 === 0) {
            const label = h('span', 'ch-slider__tick-label', clock(minute), { 'aria-hidden': 'true', 'data-ch-date': days[dayIndex] });
            label.style.left = U(x);
            ticks.push(label);
          }
        }
      }
      const last = h('span', 'ch-slider__tick-label', '24:00', { 'aria-hidden': 'true', 'data-ch-date': days.at(-1) });
      last.style.left = U(railWidth - 15);
      ticks.push(last);
      track.after(...ticks);
    }
    function render() {
      const xs = xOf(pick.start), xe = xOf(pick.end), active = drag && drag.edge !== 'pan' ? drag.edge : focused;
      bar.style.left = U(xs);
      bar.style.width = U(xe - xs);
      for (const edge of ['start', 'end']) {
        const on = active === edge, x = edge === 'start' ? xs : xe;
        handles[edge].classList.toggle('ch-slider__handle--active', on);
        handles[edge].style.left = U(x - (on ? 12 : 10));
        handles[edge].setAttribute('aria-valuemin', edge === 'start' ? win.start : pick.start + Chat.STEP);
        handles[edge].setAttribute('aria-valuemax', edge === 'start' ? pick.end - Chat.STEP : win.end);
        handles[edge].setAttribute('aria-valuenow', edge === 'start' ? pick.start : pick.end);
        handles[edge].setAttribute('aria-valuetext', `${edge === 'start' ? '开始' : '结束'} ${timeText(edge === 'start' ? pick.start : pick.end)}`);
      }
      tip.hidden = !active;
      if (active) {
        const text = active === 'move' ? `${timeText(pick.start)}–${timeText(pick.end)}` : timeText(active === 'start' ? pick.start : pick.end);
        const x = active === 'start' ? xs : xe, width = text.length * 6 + 12;
        tip.textContent = text;
        tip.style.left = U(x + 15 + width > viewport.scrollLeft / scale() + 270 ? x - 15 - width : x + 15);
      }
      live.textContent = `${Chat.dayLabel(date, today)} ${timeText(pick.start)} 到 ${timeText(pick.end)}，${Chat.durationText(pick.duration)}`;
      el.dataset.start = pick.start;
      el.dataset.end = pick.end;
      el.dataset.winStart = win.start;
      el.dataset.winEnd = win.end;
      el.dataset.origin = origin;
      el.dataset.hourWidth = hourWidth;
      el.dataset.railWidth = railWidth;
    }
    function move(edge, minutes) {
      const next = Chat.dragSlider(win, pick, edge, minutes);
      if (next.start === pick.start && next.end === pick.end) return false;
      pick = next;
      render();
      opts.onInput?.({ ...pick });
      return true;
    }
    rail.addEventListener('pointerdown', event => {
      if (opts.disabled || event.button !== 0) return;
      const target = event.target.closest('.ch-slider__handle, .ch-slider__bar'), minutes = minuteAt(event.clientX);
      let edge, grab = 0;
      if (target?.dataset.chEdge) edge = target.dataset.chEdge;
      else if (target) { edge = 'move'; grab = minutes - pick.start; }
      else edge = 'pan';
      event.preventDefault();
      try { rail.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
      drag = { edge, grab, id: event.pointerId, x: event.clientX, scroll: viewport.scrollLeft };
      el.dataset.state = 'drag';
      render();
    });
    rail.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      if (drag.edge === 'pan') {
        viewport.scrollLeft = drag.scroll + drag.x - event.clientX;
        updateView();
      } else {
        move(drag.edge, minuteAt(event.clientX) - (drag.edge === 'move' ? drag.grab : 0));
      }
    });
    const finish = event => {
      if (!drag || event.pointerId !== drag.id) return;
      try { rail.releasePointerCapture(drag.id); } catch { /* already released */ }
      const panned = drag.edge === 'pan';
      drag = null;
      el.dataset.state = 'idle';
      render();
      if (!panned) opts.onCommit?.({ ...pick });
    };
    rail.addEventListener('pointerup', finish);
    rail.addEventListener('pointercancel', finish);
    for (const edge of ['start', 'end']) {
      const handle = handles[edge];
      handle.addEventListener('focus', () => { if (handle.matches(':focus-visible')) { focused = edge; render(); } });
      handle.addEventListener('blur', () => { if (focused === edge) { focused = null; render(); } });
      handle.addEventListener('keydown', event => {
        if (opts.disabled) return;
        const step = { ArrowLeft: -15, ArrowDown: -15, ArrowRight: 15, ArrowUp: 15, PageDown: -60, PageUp: 60 }[event.key];
        const current = edge === 'start' ? pick.start : pick.end;
        let changed = false;
        if (step !== undefined) {
          changed = event.shiftKey ? move('move', pick.start + step) : move(edge, current + step);
        } else if (event.key === 'Home') changed = move(edge, edge === 'start' ? win.start : pick.start + Chat.STEP);
        else if (event.key === 'End') changed = move(edge, edge === 'start' ? pick.end - Chat.STEP : win.end);
        else return;
        event.preventDefault();
        focused = edge;
        render();
        reveal(edge);
        if (changed) opts.onCommit?.({ ...pick });
      });
    }
    rail.append(track, bar, handles.start, handles.end, tip);
    viewport.append(rail);
    el.append(nav, dayText, viewport, live);
    viewport.addEventListener('scroll', updateView);
    viewport.addEventListener('wheel', event => {
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY) || event.ctrlKey) return;
      const before = viewport.scrollLeft;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientWidth : 1);
      viewport.scrollLeft += delta;
      if (viewport.scrollLeft !== before) event.preventDefault();
    }, { passive: false });
    viewport.addEventListener('keydown', event => {
      if (event.target !== viewport) return;
      const delta = { ArrowLeft: -60, ArrowRight: 60, PageUp: -240, PageDown: 240 }[event.key];
      if (delta !== undefined) scrollToX(viewport.scrollLeft / scale() + delta / 60 * hourWidth);
      else if (event.key === 'Home') scrollToX(0);
      else if (event.key === 'End') scrollToX(railWidth);
      else return;
      event.preventDefault();
    });
    buildTicks();
    render();
    let mounted = false;
    return {
      el,
      // Restore after insertion/opening, when WebKit can measure and scroll the viewport.
      mount() {
        if (mounted || !el.isConnected || !viewport.clientWidth) return;
        mounted = true;
        scrollToX(opts.viewLeft ?? (xOf(pick.start) + xOf(pick.end) - 270) / 2);
      },
      get dragging() { return !!drag && drag.edge !== 'pan'; },
      pick: () => ({ ...pick }),
      window: () => ({ ...win }),
      set(next) {
        if (drag && drag.edge !== 'pan') return;
        pick = { ...next };
        render();
        if (!drag) reveal();
      },
      setWindow(next) { win.end = Math.max(1440, next.end); buildTicks(); render(); }
    };
  }

  // ---------------------------------------------------------------------------------------
  // reply cards. Each message keeps a plain model in msg.card; render* turns it into DOM and
  // buttons change the model, then refreshMsg draws it again.
  // ---------------------------------------------------------------------------------------
  const hostCard = id => S.snap?.cards.find(card => card.id === id) || null;
  const hostTask = id => S.snap?.tasks.find(task => task.id === id) || null;
  const catLabel = Chat.catLabel;
  const baseOf = t => ({ date: t.date, start: t.start, duration: t.duration, durationEstimated: t.durationEstimated, point: t.point, status: t.status, title: t.title, category: t.category, endDate: t.endDate });
  // “10月4日 周日 15:00–16:00” when the day differs from the one being compared against.
  function whenText(x, refDate) {
    const span = Core.isPoint(x) ? Core.pointLabel(x) : Chat.span(x.start, x.duration);
    if (!x.date || !refDate || x.date === refDate) return span;
    return `${Chat.relativeDay(x.date, S.snap.today) || Chat.monthDay(x.date)} ${span}`;
  }

  function cardShell(kind, cls = '', attrs = {}) {
    const el = h('article', `ch-card${cls ? ` ${cls}` : ''}`, null, { tabindex: '-1', 'data-ch-kind': kind });
    for (const [key, value] of Object.entries(attrs)) if (value) el.dataset[key] = value;
    return el;
  }
  function cardHead(card, name, text) {
    const head = h('div', 'ch-card__head');
    head.append(icon(name, 14, 'ch-card__icon'), h('span', 'ch-card__head-text', text));
    card.append(head);
  }
  const addNote = (card, text, cls = 'ch-card__note') => { if (text) card.append(h('p', cls, text)); };
  function addActions(card, buttons) {
    const list = buttons.filter(Boolean);
    if (!list.length) return;
    const row = h('div', 'ch-card__actions');
    row.append(...list);
    card.append(row);
  }

  // One event row. state: normal | changed | done | cancelled | blocked
  function evRow(o) {
    const el = h(o.onClick ? 'button' : 'div', `ch-ev${o.state && o.state !== 'normal' ? ` ch-ev--${o.state}` : ''}`);
    if (o.onClick) { el.type = 'button'; el.setAttribute('aria-label', o.label || o.title); el.addEventListener('click', o.onClick); el.dataset.chAct = o.title; }
    if (o.taskId) el.dataset.chTaskId = o.taskId;
    el.style.setProperty('--evc-color', o.color || NEUTRAL_COLOR);
    const title = h('span', 'ch-ev__title', o.title);
    const time = (text, cls) => h('span', cls, text);
    switch (o.state) {
      case 'done': el.append(icon('icon-check-done', 14, 'ch-ev__icon'), title, h('span', 'ch-ev__status', o.status || '已完成该日程')); break;
      case 'cancelled': el.append(h('span', 'ch-ev__bar'), title, h('span', 'ch-ev__status', o.status || '已取消该日程')); break;
      case 'blocked': el.append(h('span', 'ch-ev__bar'), title, h('span', 'ch-ev__status', o.status)); break;
      case 'changed': el.append(h('span', 'ch-ev__bar'), title, time(o.from, `ch-ev__time ch-ev__time--old${o.fromText ? ' ch-ev__time--text' : ''}`), h('span', 'ch-ev__arrow', '→', { 'aria-hidden': 'true' }), time(o.to, 'ch-ev__time ch-ev__time--new')); break;
      default: el.append(h('span', 'ch-ev__bar'), title, o.time ? time(o.time, 'ch-ev__time') : '');
    }
    return el;
  }
  // Rows of a change plan, drawn for the phase the card is in.
  function planRows(m, phase) {
    const box = h('div', 'ch-card__rows');
    const view = m.variant;
    for (const r of m.rows) {
      const color = colorOf({ category: r.category }), title = Chat.shortTitle(r.title), ref = r.from.date;
      let o;
      if (r.blocked) o = { state: 'blocked', status: r.blocked };
      else if (view === 'complete') o = phase === 'done' ? { state: 'done', status: '已完成该日程' } : { state: 'normal', time: whenText(r.from, ref) };
      else if (view === 'restore' || view === 'purge') o = { state: 'normal', time: `${Chat.shortDay(r.from.date)} · ${whenText(r.from, r.from.date)}` };
      else if (view === 'cancel') o = phase === 'done' ? { state: 'cancelled' } : { state: 'normal', time: whenText(r.from, ref) };
      else if ((phase === 'confirm' || phase === 'done') && r.to) o = { state: 'changed', from: whenText(r.from, r.to.date), to: whenText(r.to, r.from.date) };
      else o = { state: 'normal', time: whenText(r.from, ref) };
      box.append(evRow({ ...o, color, title, taskId: r.id }));
    }
    return box;
  }
  function continuationNote(m) {
    if (!m.continuations?.length) return '';
    return `次日续段：${m.continuations.map(item => `${Chat.shortTitle(item.title)} · ${Chat.dayLabel(item.date, S.snap.today)} ${Chat.clock(item.start)}–${Chat.clock(item.start + item.duration)}`).join('、')}`;
  }
  function diffEl(diff) {
    const box = h('div', 'ch-diff');
    for (const d of diff) {
      const row = h('div', 'ch-diff__row');
      row.append(h('span', 'ch-field__label', d.label), h('s', 'ch-diff__old', d.from), h('span', 'ch-diff__arrow', '→', { 'aria-hidden': 'true' }), h('b', 'ch-diff__new', d.to));
      box.append(row);
    }
    return box;
  }

  function renderCard(msg) {
    const m = msg.card;
    switch (m.kind) {
      case 'draft': return cardDraft(msg, m);
      case 'notice': return cardNotice(msg, m);
      case 'ask': return m.outcome ? cardAskOutcome(msg, m) : cardAsk(msg, m);
      case 'result': return cardResult(msg, m);
      case 'pick': return cardPick(msg, m);
      case 'change': return cardChange(msg, m);
      case 'conversion': return cardConversion(msg, m);
      case 'supplement': return cardSupplement(msg, m);
      case 'slots': return cardSlots(msg, m);
      case 'reminder': return cardReminder(msg, m);
      case 'due': return cardDue(msg, m);
      case 'sync': return cardSync(msg, m);
      default: return h('div');
    }
  }

  // ---- draft -----------------------------------------------------------------------------
  function draftInfo(c) {
    const f = c.fields, today = S.snap.today;
    const multi = f.endDate && f.endDate !== f.date;
    return {
      title: Chat.shortTitle(f.title), full: f.title, color: colorOf({ category: f.category }),
      date: multi ? `${Chat.shortDay(f.date)} – ${Chat.shortDay(f.endDate)}` : Chat.dayLabel(f.date, today),
      time: multi ? '全天' : f.start === null ? '未定' : Core.isPoint(f) ? Core.pointLabel(f) : f.duration === null ? `${Chat.clock(f.start)} · 未录入时间` : Chat.span(f.start, f.duration),
      point: Core.isPoint(f) && !multi,
      missing: !multi && (f.start === null || f.duration === null),
      length: f.duration === null || f.durationEstimated ? '未指定' : Chat.durationText(f.duration),
      category: catLabel(f.category)
    };
  }
  function cardDraft(msg, m) {
    const c = hostCard(m.cardId), status = c ? c.formalWriteStatus : 'gone';
    const card = cardShell('draft', '', { chCardId: m.cardId });
    cardHead(card, status === 'written' ? 'card-icon-done' : 'card-icon-new-event', status === 'pending_confirmation' ? '草稿 · 确认后才进日程' : status === 'written' ? '已加入日程' : status === 'cancelled' ? '草稿已放弃，只留在记事包' : '这条草稿已经不在了');
    if (!c) return card;
    const info = draftInfo(c);
    const row = h('div', 'ch-card__title-row');
    row.style.setProperty('--evc-color', info.color);
    row.append(h('i', 'ch-card__title-bar'), h('span', 'ch-card__title', info.title, { title: info.full }));
    const fields = h('div', 'ch-card__fields');
    const field = (label, value, cls = '') => {
      const line = h('div', 'ch-field');
      line.append(h('span', 'ch-field__label', label), h('span', `ch-field__value${cls}`, value));
      fields.append(line);
    };
    field('日期', info.date);
    field('时间', info.time, ` ch-field__value--time${info.missing ? ' ch-field__value--missing' : ''}`);
    // A reminder has one time point and no length to show.
    if (!info.point) field('时长', info.length);
    field('分类', info.category);
    card.append(row, fields);
    // A new draft's notes were said in the reply above it; needsReview stays a stored flag, not a label.
    if (!m.said && status === 'pending_confirmation') {
      if (c.aiNotes && (!c.aiStatus || c.aiStatus === 'ready')) addNote(card, c.aiNotes);
      else if (c.fields.needsReview && !info.missing) addNote(card, '日期或时间是按字面猜的，请核对。');
    }
    if (m.error) addNote(card, m.error, 'ch-card__warn');
    if (status === 'pending_confirmation' && m.offer) {
      const stale = m.offerSig !== draftSig(c);
      if (m.deferred) addNote(card, '草稿已保留，可以继续在对话里修改。');
      else if (stale) addNote(card, '草稿已经更新，请使用最新的确认按钮。');
      else addActions(card, [
        button2('primary', '要，加入日程', () => confirmDraftCard(msg, m)),
        button2('secondary', '稍等一下', () => { m.deferred = true; S.focusDraftId = c.id; refreshMsg(msg); prefill(''); })
      ]);
    } else if (status === 'pending_confirmation') {
      addActions(card, [
        button2('primary', '确认加入日程', () => confirmDraftCard(msg, m)),
        button2('secondary', '改一下', () => askTimeForDraft(c, { text: '要改成几点？拖一下滑条，或者在下面输入时间：' })),
        button2('secondary', '不加了', () => { Host.cancelDraft(m.cardId); })
      ]);
    } else if (status === 'written') {
      addActions(card, [button2('secondary', '在日程中查看', () => Host.locate(c.taskId))]);
    }
    return card;
  }
  // The only way a draft becomes a task: the user presses this button.
  function confirmDraftCard(msg, m) {
    const card = hostCard(m.cardId);
    if (m.offer && m.offerSig !== draftSig(card)) { m.error = '草稿已经更新，请核对最新内容后再确认。'; refreshMsg(msg); return; }
    const task = Host.confirmDraft(m.cardId);
    if (!task) { m.error = '这条草稿已经不在待确认里。'; Host.toast(m.error); }
    else { m.error = ''; S.focusTaskId = task.id; S.focusDraftId = null; }
    refreshMsg(msg);
  }
  function offerDraft(card, warning = '') {
    S.focusDraftId = card.id; S.focusTaskId = null;
    Host.select?.([], { render: false });
    const msg = say('改好了，需要加入日程吗？', { card: { kind: 'draft', cardId: card.id, sig: draftSig(card), offer: true, offerSig: draftSig(card) } });
    if (warning) addWarning(msg, warning);
    return msg;
  }

  // ---- ask: time ---------------------------------------------------------------------------
  const PERIOD_NAME = /凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间|今晚|明晚/;
  const periodName = text => { const hit = (String(text).match(PERIOD_NAME) || [''])[0]; return /今晚|明晚|晚间/.test(hit) ? '晚上' : hit; };

  // Opens the time question for a pending draft: the window is the free span of the day part named in it.
  function askTimeForDraft(c, { text = '时间可以留空，也可以现在设置：' } = {}) {
    const f = c.fields, tasks = S.snap.tasks.filter(t => t.id !== c.taskId);
    const duration = f.durationEstimated || f.duration === null ? 60 : f.duration;
    const win = Chat.suggestWindow(tasks, f.date, c.rawInput || f.title, duration);
    const name = periodName(c.rawInput || f.title), day = Chat.relativeDay(f.date, S.snap.today) || Chat.shortDay(f.date);
    const start = f.start !== null ? f.start : firstFree(tasks, f.date, win, duration);
    const model = {
      kind: 'ask', mode: 'draft', cardId: c.id, sig: draftSig(c), title: Chat.shortTitle(f.title), color: colorOf({ category: f.category }),
      question: name ? `打算${name}几点开始？` : '打算几点开始？',
      hint: `${win.free ? `帮你看过${day}${name}的安排了，你在 ${Chat.clock(win.start)}–${Chat.clock(win.end)} 有空。` : `${day}${name}已经排得很满了，下面是整段时间，可能会和别的安排重叠。`}\n拖动滑条，选择开始和结束时间。`,
      date: f.date, window: win, pick: Chat.sliderPick({ start: 0, end: Math.max(1440, start + duration) }, start, duration), before: { start: f.start, duration: f.duration, durationEstimated: f.durationEstimated }
    };
    if (f.start !== null) widenFor(model, model.pick);
    return say(text, { card: model });
  }
  // A task that already exists: the slider changes it only when the user presses 选好了.
  function askTimeForTask(task, cx) {
    if (Core.isPoint(task)) {
      return say('要改成几点？', { card: { kind: 'conversion', mode: 'edit-point', taskId: task.id, value: timeText(task.start) } });
    }
    const others = cx.tasks.filter(t => t.id !== task.id);
    const win = Chat.suggestWindow(others, task.date, '', task.duration);
    const model = {
      kind: 'ask', mode: 'task', taskId: task.id, title: short(task), color: colorOf(task),
      question: '想改到几点？',
      hint: `拖动滑条，选择「${short(task)}」新的开始和结束时间。`,
      date: task.date, window: win, pick: Chat.sliderPick({ start: 0, end: Math.max(1440, (task.start ?? win.start) + task.duration) }, task.start ?? win.start, task.duration), before: baseOf(task)
    };
    if (Number.isFinite(task.start)) widenFor(model, model.pick);
    return say('要改成几点？拖一下滑条，或者在下面输入时间：', { card: model });
  }
  function firstFree(tasks, date, win, duration) {
    const slot = Chat.freeSlots(tasks, date, win.start, win.end, duration)[0];
    return slot ? Chat.snap(slot.start, Chat.STEP, 'ceil') : win.start;
  }
  // The slider track must contain the pick; widen it to whole hours when a time lies outside.
  function widenFor(model, pick) {
    const win = model.window;
    const next = { start: Math.min(win.start, Math.floor(pick.start / 60) * 60), end: Math.max(win.end, Math.ceil(pick.end / 60) * 60) };
    if (next.start !== win.start || next.end !== win.end) { model.window = next; model.viewLeft = undefined; return true; }
    return false;
  }

  // Reuse the established question-card shell for actionable errors and missing fields.
  function cardNotice(msg, m) {
    const card = cardShell('notice', 'ch-card--ask');
    const head = h('header', 'ch-ask__head');
    head.append(icon('card-icon-clock-ask', 14, 'ch-card__icon'), h('h3', 'ch-ask__title', m.question));
    card.append(head);
    return card;
  }
  function askNotice(question) { return say('', { card: { kind: 'notice', question } }); }

  function cardAsk(msg, m) {
    const card = cardShell('ask', 'ch-card--ask', { chCardId: m.cardId, chTaskId: m.taskId });
    card.dataset.collapsed = String(!!m.folded);
    const head = h('header', 'ch-ask__head');
    const fold = button('ch-ask__collapse', m.folded ? '展开' : '收起', icon('card-icon-chevron-down', 13));
    fold.setAttribute('aria-expanded', String(!m.folded));
    fold.addEventListener('click', () => { m.folded = !m.folded; refreshMsg(msg); });
    const close = button('ch-ask__close', '先不选了', icon('card-icon-close-xs', 12));
    close.addEventListener('click', () => { m.outcome = 'skipped'; if (m.mode === 'task') clearTimePreview(); refreshMsg(msg); });
    head.append(icon('card-icon-clock-ask', 14, 'ch-card__icon'), h('h3', 'ch-ask__title', m.question), fold, close);
    card.append(head, h('hr', 'ch-ask__rule'));
    const options = h('div', 'ch-ask__options');
    const range = h('section', 'ch-ask__opt ch-ask__opt--range');
    range.append(h('p', 'ch-ask__opt-name', '区间选择'), h('p', 'ch-ask__opt-desc', m.hint));
    const slider = msg.slider = createSlider({
      win: m.window, pick: m.pick, title: m.title, color: m.color, date: m.date, today: S.snap.today,
      viewLeft: m.viewLeft, onBrowse: left => { m.viewLeft = left; },
      // Each step is saved: updateDraft(commit:false) followed by an identical commit:true is a no-op
      // in the host, so a release-time commit would leave the last position unsaved.
      onInput: pick => { m.pick = pick; if (m.mode === 'draft') writeDraftTime(msg, m, pick); else if (!m.outcome) previewTime(m.taskId, pick); },
      onCommit: pick => {
        m.pick = pick;
        if (m.mode === 'draft' && m.errShown !== m.error) { m.errShown = m.error; refreshMsg(msg); }
      }
    });
    range.append(slider.el);
    const custom = h('section', 'ch-ask__opt');
    const input = h('input', 'ch-ask__input', null, { type: 'text', 'aria-label': '其他时间', placeholder: '输入你自己的时间，例如 19:30 到 20:30', enterkeyhint: 'done', autocomplete: 'off', maxlength: 60 });
    const error = h('p', 'ch-ask__error', '', { role: 'alert' });
    error.hidden = true;
    custom.append(h('p', 'ch-ask__opt-name', '其他时间'), input, error);
    options.append(range, h('hr', 'ch-ask__sep'), custom);
    const apply = () => submitAskTime(msg, m, input, error, slider);
    input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); apply(); } });
    input.addEventListener('input', () => {
      error.hidden = true; input.removeAttribute('aria-invalid');
      if (m.mode !== 'task' || m.outcome) return;
      const parsed = Chat.parseRangeText(input.value.trim(), new Date(S.snap.now), m.window);
      if (!parsed) return;
      const duration = parsed.duration || slider.pick().duration;
      if (parsed.start + duration <= 1440) previewTime(m.taskId, { start: parsed.start, duration });
    });
    if (m.mode === 'draft') {
      const flex = h('button', 'ch-ask__opt', null, { type: 'button', 'data-ch-act': '机动安排' });
      flex.append(h('span', 'ch-ask__opt-name', '机动安排'), h('span', 'ch-ask__opt-desc', '先加入日程，放进「待安排」，之后再补时间'));
      flex.addEventListener('click', () => chooseFlexible(msg, m));
      options.append(h('hr', 'ch-ask__sep'), flex);
    }
    card.append(options);
    if (m.error) options.append(h('p', 'ch-ask__error', m.error, { role: 'alert' }));
    const actions = h('footer', 'ch-ask__actions');
    actions.append(button2('lime', '选好了', apply, { act: '选好了' }));
    card.append(actions);
    return card;
  }
  // An existing event's time card shows its move as it is made: the event on the day grid follows the slider (and a time typed
  // into the box) without being saved; 选好了 saves it, anything else puts the event back.
  function previewTime(taskId, pick) {
    if (!pick || !Number.isFinite(pick.start) || !(pick.duration > 0)) return;
    S.previewTask = taskId;
    Host.previewTimes([{ id: taskId, start: pick.start, duration: pick.duration }]);
  }
  function clearTimePreview() {
    if (!S.previewTask) return;
    S.previewTask = '';
    Host.previewTimes([]);
  }
  // A slider move repaints the dashed draft on the timeline and saves the new slot.
  function writeDraftTime(msg, m, pick) {
    const res = Host.updateDraft(m.cardId, { start: pick.start, duration: pick.duration, durationEstimated: false }, { commit: true });
    if (res.error) { m.error = res.error; refreshMsg(msg); return; }
    m.error = res.saved === false ? '这个时间暂时没能保存到本机，请先点日程栏的「重试保存」。' : '';
    // The dashed draft only shows on its own day: show that day once, when the user starts moving it.
    if (!m.shown) {
      m.shown = true;
      const day = hostCard(m.cardId)?.fields.date;
      if (day && Host.snapshot().date !== day) Host.showDate(day);
    }
  }
  // 选好了 / Enter in the custom box: the typed time wins when there is one.
  function submitAskTime(msg, m, input, error, slider) {
    let pick = slider.pick();
    const typed = input.value.trim();
    if (typed) {
      const parsed = Chat.parseRangeText(typed, new Date(S.snap.now), m.window);
      if (!parsed) { error.textContent = '没看懂这个时间，试试 “19:30 到 20:30”。'; error.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
      const duration = parsed.duration || pick.duration;
      pick = { start: parsed.start, end: parsed.start + duration, duration };
      if (pick.end > 1440) { error.textContent = '结束时间不能超过当天 24:00。'; error.hidden = false; input.focus(); return; }
      if (widenFor(m, pick)) slider.setWindow(m.window);
      slider.set(pick);
    }
    m.pick = pick;
    if (m.mode === 'draft') {
      const res = Host.updateDraft(m.cardId, { start: pick.start, duration: pick.duration, durationEstimated: false }, { commit: true });
      if (res.error) { m.error = res.error; refreshMsg(msg); return; }
      m.outcome = 'time';
      refreshMsg(msg);
      if (!m.followed) {
        m.followed = true;
        offerDraft(hostCard(m.cardId), res.saved === false ? '暂未保存到本机，请先重试保存。' : '');
      }
    } else {
      const task = hostTask(m.taskId);
      if (!task) { m.error = '这件事已经不在日程里了。'; refreshMsg(msg); return; }
      m.outcome = 'applied';
      clearTimePreview();
      refreshMsg(msg);
      const to = { date: task.date, start: pick.start, duration: pick.duration };
      proposeChange({ variant: 'time', rows: [rowFor(task, to)], patches: [{ id: task.id, patch: { start: pick.start, duration: pick.duration } }], direct: true, textDone: `已改到 ${Chat.clock(pick.start)}：` });
    }
  }
  // 机动安排: the user explicitly puts it in the schedule with no time (待安排).
  function chooseFlexible(msg, m) {
    const res = Host.updateDraft(m.cardId, { start: null }, { commit: true });
    if (res.error && !/不在待确认/.test(res.error)) { m.error = res.error; refreshMsg(msg); return; }
    const task = Host.confirmDraft(m.cardId);
    if (!task) { m.error = '这条草稿已经不在待确认里。'; refreshMsg(msg); return; }
    S.focusTaskId = task.id;
    m.outcome = 'flex';
    m.taskId = task.id;
    refreshMsg(msg);
  }
  // After the question is answered the card collapses to a summary.
  function cardAskOutcome(msg, m) {
    if (m.outcome === 'time') return cardTimeChanged(msg, m);
    const card = cardShell('ask', '', { chCardId: m.cardId, chTaskId: m.taskId });
    if (m.outcome === 'flex') {
      cardHead(card, 'card-icon-done', '已放进「待安排」· 之后再补时间');
      card.append(evRow({ state: 'normal', color: m.color, title: m.title, time: '待安排', taskId: m.taskId }));
      addActions(card, [button2('secondary', '在日程中查看', () => Host.locate(m.taskId))]);
    } else if (m.outcome === 'applied') {
      cardHead(card, 'card-icon-done', '时间已选好，改动见下面的卡片');
    } else {
      cardHead(card, 'card-icon-clock-ask', '先不选时间 · 草稿还没有时间，也还没进日程');
      addActions(card, [button2('secondary', '重新选时间', () => { m.outcome = null; refreshMsg(msg); })]);
    }
    return card;
  }
  // Time picked: the question turns into this card; the draft is still a draft until 确认加入日程.
  function cardTimeChanged(msg, m) {
    const c = hostCard(m.cardId), status = c ? c.formalWriteStatus : 'gone';
    const card = cardShell('ask', '', { chCardId: m.cardId });
    const to = Chat.span(m.pick.start, m.pick.duration), from = m.before.start === null ? '未定' : m.before.duration === null ? `${Chat.clock(m.before.start)} · 时长待确认` : Chat.span(m.before.start, m.before.duration);
    cardHead(card, 'card-icon-done', status === 'pending_confirmation' ? '时间已修改 · 草稿已同步到日程表' : status === 'written' ? '已加入日程' : '这条草稿已经不在待确认里');
    card.append(evRow({ state: 'changed', color: m.color, title: m.title, from, to, fromText: from === '未定' }));
    if (status === 'pending_confirmation') {
      addNote(card, `日程表里的草稿卡已挪到 ${to}，拖它也能改时间`);
      if (m.error) addNote(card, m.error, 'ch-card__warn');
      addActions(card, [
        button2('primary', '确认加入日程', () => confirmDraftCard(msg, m)),
        button2('secondary', '改时间', () => { m.outcome = null; m.folded = false; refreshMsg(msg); }),
        button2('secondary', '撤销', () => {
          const res = Host.updateDraft(m.cardId, { start: m.before.start, duration: m.before.duration, durationEstimated: !!m.before.durationEstimated }, { commit: true });
          if (res.error) { m.error = res.error; refreshMsg(msg); return; }
          m.outcome = null;
          m.pick = m.before.start === null ? m.pick : Chat.sliderPick(m.window, m.before.start, m.before.duration);
          refreshMsg(msg);
        })
      ]);
    } else if (status === 'written') {
      addActions(card, [button2('secondary', '在日程中查看', () => Host.locate(c.taskId))]);
    }
    return card;
  }

  // ---- result / candidates ---------------------------------------------------------------
  function cardResult(msg, m) {
    const card = cardShell('result');
    cardHead(card, 'card-icon-search', m.head);
    const box = h('div', 'ch-card__rows');
    for (const r of m.rows) {
      const done = r.status === 'completed';
      box.append(evRow({
        state: done ? 'done' : 'normal', color: r.color, title: `${r.title} · ${r.day}`, time: r.time, taskId: r.id,
        label: `${r.title}，${r.day}${r.time ? ` ${r.time}` : ''}，在日程里定位`, onClick: () => Host.locate(r.id)
      }));
    }
    card.append(box);
    addNote(card, m.note);
    return card;
  }
  // Zero or several matches: list candidates and let the user choose (C-11).
  function cardPick(msg, m) {
    const card = cardShell('pick');
    cardHead(card, 'card-icon-search', m.head);
    const box = h('div', 'ch-card__rows');
    for (const t of m.tasks) {
      const chosen = m.picked === t.id;
      box.append(evRow({
        state: 'normal', color: colorOf(t), title: `${short(t)}${t.date !== m.refDate ? ` · ${Chat.shortDay(t.date)}` : ''}`, time: Chat.span(t.start, t.duration), taskId: t.id,
        label: `选择：${short(t)}，${Chat.span(t.start, t.duration)}`, onClick: m.picked ? null : () => { m.picked = t.id; refreshMsg(msg); m.onPick(t); }
      }));
      if (chosen) box.lastChild.setAttribute('aria-current', 'true');
    }
    card.append(box);
    addNote(card, m.note);
    return card;
  }

  // ---- change cards: time / day / edit / complete / cancel / replan --------------------------
  const VARIANT = {
    purge: { icon: 'card-icon-close', confirm: '彻底清除这些原记录？', done: '已彻底清除原记录', declined: '已保留原记录', yes: '确认永久清除', no: '保留原记录' },
    restore: { icon: 'card-icon-done', confirm: '按原安排恢复这些事项吗？', done: '已按原安排恢复', declined: '暂不恢复', yes: '确认恢复', no: '暂不恢复' },
    time: { icon: 'card-icon-clock', confirm: '要这样改时间吗？', done: '已改时间 · 可撤销', undone: '已撤销，时间改回去了', declined: '没有改，保留原时间', yes: '确认改时间', no: '保留原时间' },
    conversion: { icon: 'card-icon-clock', confirm: '确认转换吗？', done: '已转换 · 可撤销', undone: '已撤销，恢复原安排', declined: '没有转换，保留原安排', yes: '确认转换', no: '保留原安排' },
    day: { icon: 'card-icon-clock', confirm: '要改到这一天吗？', done: '已改日期 · 可撤销', undone: '已撤销，日期改回去了', declined: '没有改，保留原日期', yes: '确认改日期', no: '保留原日期' },
    edit: { icon: 'card-icon-edit', confirm: '要这样修改吗？', done: '已修改 · 可撤销', undone: '已撤销，改回原来的了', declined: '没有改', yes: '确认修改', no: '先不改' },
    complete: { icon: 'card-icon-done', confirm: '要标为完成吗？', done: '已标为完成 · 可撤销', undone: '已撤销，还没有完成', declined: '好，还没有完成', yes: '标为完成', no: '还没有' },
    cancel: { icon: 'card-icon-close', confirm: '要取消这件事吗？', done: '已取消 · 可撤销', undone: '已撤销，这件事回来了', declined: '好，已保留', yes: '取消这件事', no: '保留' },
    replan: { icon: 'card-icon-clock', confirm: '顺延方案', done: '已调整 · 可整组撤销', undone: '已撤销，整组改回去了', declined: '好，保留原计划', yes: '确认调整', no: '保留原计划' }
  };
  const CONFIRM_NOTE = {
    purge: '永久清除后不能恢复，日程中已有事件不会被删除。',
    restore: '恢复原事件及关联记事卡，沿用原日期、时间和内容。',
    conversion: '确认后会改变这件事的类型；可以撤销恢复原安排。',
    complete: '你点一下才算完成，ATA 不替你判断有没有做完。',
    cancel: '取消后，这件事和它的记事卡会一起从日程里拿掉，可以撤销。',
    replan: '已完成、已开始的不动；原本相邻的仍相邻，原本有空隙的至少留 10 分钟。跨过 24:00 的部分会拆到次日 00:00。确认后一次写入，整组可撤销。'
  };

  // Builds the plan rows (with the values they were computed from) and posts the card.
  // direct: apply at once (typed command, one clear target); otherwise wait for the button.
  function proposeChange(spec) {
    const ids = new Map(S.snap.tasks.map(t => [t.id, t]));
    const rows = spec.rows.map(r => ({ ...r, base: baseOf(ids.get(r.id) || { ...r.from, title: r.title, category: r.category }),
      revision: Core.entityRevision(S.snap, 'task', r.id) }));
    const m = { kind: 'change', phase: 'confirm', ...spec, rows, scope: S.scope };
    const msg = say(spec.direct ? '' : spec.text || '', { card: m });
    if (spec.direct) {
      const ok = applyChange(msg, m);
      msg.text = ok ? spec.textDone || '' : '没改成：';
      if (!ok) m.phase = 'failed';
      refreshMsg(msg);
    }
    return msg;
  }
  const timeValue = value => {
    const text = String(value || '').trim().replace(/：/g, ':');
    const match = /^(\d{1,2}):(\d{2})$/.exec(text) || /^(\d{2})(\d{2})$/.exec(text);
    if (!match) return null;
    const hour = Number(match[1]), minute = Number(match[2]);
    if (hour > 23 || minute > 59) return null;
    return hour * 60 + minute;
  };
  const timeText = value => Chat.clock(value);
  function proposeReminderConversion(task, point) {
    S.snap = Host.snapshot();
    const current = S.snap.tasks.find(item => item.id === task.id);
    if (!current || current.status === 'completed' || Core.isPoint(current) || current.start === null || !Number.isInteger(current.duration) || current.endDate) {
      say('这件事现在不能转成提醒，请重新选择一条未完成的单日事件。'); return;
    }
    const start = point === 'end' ? current.start + current.duration : current.start;
    if (start >= 1440) { say('结束时间超过当天 24:00，不能转成单点提醒。'); return; }
    const to = { date: current.date, start, duration: Core.pointDuration(start), durationEstimated: true, point };
    return proposeChange({
      variant: 'conversion', rows: [rowFor(current, to)],
      patches: [{ id: current.id, patch: { start, duration: Core.pointDuration(start), point, durationEstimated: true } }],
      lead: `将保留${point === 'start' ? '开始' : '结束'}时刻 ${timeText(start)}；原来的时长会移除。`,
      text: '请核对转换结果：'
    });
  }
  function proposeEventConversion(task, missingTime, onError = null, range = null, expectedRevision = null) {
    S.snap = Host.snapshot();
    const current = S.snap.tasks.find(item => item.id === task.id);
    if (!current || current.status === 'completed' || !Core.isPoint(current) || (expectedRevision != null && Core.entityRevision(S.snap, 'task', current.id) !== expectedRevision)) {
      const error = '这条提醒已被修改，请重新选择后再转换。';
      if (onError) onError(error); else say(error);
      return null;
    }
    const start = range ? range.start : (current.point === 'start' ? current.start : missingTime);
    const end = range ? range.end : (current.point === 'start' ? missingTime : current.start);
    if (start >= end) {
      const error = current.point === 'start' ? '结束时间要晚于提醒时间。' : '开始时间要早于截止时间。';
      if (onError) onError(error); else say(error);
      return null;
    }
    if (end > 1440) {
      const error = '结束时间不能超过当天 24:00，跨日事项请分成两条记录。';
      if (onError) onError(error); else say(error);
      return null;
    }
    const duration = end - start, to = { date: current.date, start, duration, durationEstimated: false };
    return proposeChange({
      variant: 'conversion', rows: [rowFor(current, to)],
      patches: [{ id: current.id, patch: { start, duration, durationEstimated: false, point: null } }],
      lead: range
        ? `将时间调整为 ${Chat.span(start, duration)}，转成事件。`
        : `补上${current.point === 'start' ? '结束' : '开始'}时间 ${timeText(missingTime)}，转成 ${Chat.span(start, duration)} 的日程。`
    });
  }
  function cardConversion(msg, m) {
    const card = cardShell('conversion', '', { chTaskId: m.taskId });
    const task = hostTask(m.taskId);
    if (m.mode === 'submitted') {
      cardHead(card, 'card-icon-clock', '已提交转换确认');
      addNote(card, '请在下面的确认卡中核对并完成操作。');
      return card;
    }
    if (m.stale) {
      cardHead(card, 'card-icon-clock', '事项已被修改');
      addNote(card, '这条提醒在选择时间后发生了变化。为避免覆盖新内容，请重新选择时间。', 'ch-card__warn');
      addActions(card, [button2('primary', '重新选择时间', () => {
        S.snap = Host.snapshot();
        const current = S.snap.tasks.find(item => item.id === m.taskId);
        if (!current || current.status === 'completed' || !Core.isPoint(current)) {
          m.mode = 'declined';
          m.error = '这条提醒已不再是可转换的未完成提醒。';
        } else {
          m.baseRevision = Core.entityRevision(S.snap, 'task', current.id);
          m.window = null; m.pick = null; m.touched = false; m.stale = false; m.error = '';
        }
        refreshMsg(msg);
      })]);
      return card;
    }
    if (m.mode === 'choose-reminder') {
      cardHead(card, 'card-icon-clock', '转成提醒');
      addNote(card, '选择保留哪个时刻。转换后原时长会移除。');
      if (task) addActions(card, [
        button2('secondary', `开始时间 ${timeText(task.start)}`, () => proposeReminderConversion(task, 'start')),
        button2('secondary', `结束时间 ${timeText(task.start + task.duration)}`, () => proposeReminderConversion(task, 'end'))
      ]);
      return card;
    }
    const missingLabel = task?.point === 'end' ? '开始时间' : '结束时间';
    cardHead(card, 'card-icon-clock', m.mode === 'edit-point' ? (task?.point === 'end' ? '改截止时间' : '改提醒时间') : '转成事件');
    if (!task) { addNote(card, '这件事已经不在日程里了。'); return card; }
    if (m.mode === 'to-event') {
      const anchor = task.start;
      if (m.baseRevision == null) m.baseRevision = Core.entityRevision(S.snap, 'task', task.id);
      const initialMissing = task.point === 'end' ? Math.max(0, anchor - 60) : Math.min(1440, anchor + 60);
      if (!m.window || !m.pick) {
        m.window = Chat.suggestWindow([], task.date, '', 60);
        m.pick = task.point === 'start'
          ? { start: anchor, end: initialMissing, duration: initialMissing - anchor }
          : { start: initialMissing, end: anchor, duration: anchor - initialMissing };
        const lo = Math.min(m.pick.start, m.pick.end), hi = Math.max(m.pick.start, m.pick.end);
        m.window = { start: Math.min(m.window.start, Math.floor(lo / 60) * 60), end: Math.max(m.window.end, Math.ceil(hi / 60) * 60), free: m.window.free };
      }
      addNote(card, `当前${task.point === 'end' ? '截止' : '提醒'}时间：${timeText(anchor)}。`);
      const range = h('section', 'ch-ask__opt ch-ask__opt--range');
      range.append(h('p', 'ch-ask__opt-desc', '你想修改到什么时间段？'), h('p', 'ch-ask__opt-name', '拖动开始和结束手柄，调整完整时间段'));
      let apply;
      const slider = msg.slider = createSlider({
        win: m.window, pick: m.pick, title: short(task), color: colorOf(task), date: task.date, today: S.snap.today,
        viewLeft: m.viewLeft, onBrowse: left => { m.viewLeft = left; },
        onInput: pick => { m.pick = pick; m.touched = true; if (apply) { apply.disabled = false; apply.removeAttribute('aria-disabled'); } },
        onCommit: pick => { m.pick = pick; }
      });
      range.append(slider.el);
      card.append(range);
      addActions(card, [
        apply = button2('primary', '继续核对', () => {
          if (!m.touched) return;
          const proposal = proposeEventConversion(task, null, error => { m.error = error; m.stale = true; refreshMsg(msg); }, m.pick, m.baseRevision);
          if (proposal) { m.mode = 'submitted'; refreshMsg(msg); }
        }),
        button2('secondary', '先不改', () => { m.mode = 'declined'; refreshMsg(msg); })
      ]);
      apply.disabled = !m.touched;
      if (m.error) addNote(card, m.error, 'ch-card__warn');
      return card;
    }
    const input = h('input', 'ch-ask__input', null, { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: 5, placeholder: '例如 16:30', value: m.value || '', 'aria-label': m.mode === 'edit-point' ? (task.point === 'end' ? '新的截止时间' : '新的提醒时间') : missingLabel });
    input.addEventListener('input', () => { m.value = input.value; });
    card.append(input);
    addNote(card, m.mode === 'edit-point'
      ? `当前${task.point === 'end' ? '截止' : '提醒'}时间：${timeText(task.start)}。`
      : `当前${task.point === 'end' ? '截止时间' : '提醒时间'}：${timeText(task.start)}。请填写${missingLabel}；不会自动猜时长。`);
    addActions(card, [button2('primary', m.mode === 'edit-point' ? '确认新时间' : '继续核对', () => {
      const value = timeValue(input.value);
      if (value === null) { m.error = '请选择一个有效时间。'; refreshMsg(msg); return; }
      if (m.mode === 'edit-point') {
        S.snap = Host.snapshot();
        const current = S.snap.tasks.find(item => item.id === m.taskId);
        if (!current || !Core.isPoint(current) || current.status === 'completed') { m.error = '这条提醒已改变或不在日程里，请重新选择。'; refreshMsg(msg); return; }
        const to = { date: current.date, start: value, duration: Core.pointDuration(value), durationEstimated: true, point: current.point };
        m.mode = 'submitted';
        refreshMsg(msg);
        proposeChange({ variant: 'time', rows: [rowFor(current, to)], patches: [{ id: current.id, patch: { start: value } }], lead: `将${current.point === 'end' ? '截止' : '提醒'}时间改为 ${timeText(value)}。` });
      } else {
        const proposal = proposeEventConversion(task, value, error => { m.error = error; refreshMsg(msg); });
        if (proposal) { m.mode = 'submitted'; refreshMsg(msg); }
      }
    }), button2('secondary', '先不改', () => { m.mode = 'declined'; refreshMsg(msg); })]);
    if (m.error) addNote(card, m.error, 'ch-card__warn');
    return card;
  }
  function applyChange(msg, m) {
    m.error = ''; m.warn = '';
    const snap = S.snap = Host.snapshot();
    if (snap.scope !== m.scope) { m.error = '账号已切换，没有修改日程。'; return false; }
    if (m.variant === 'restore' || m.variant === 'purge') {
      if(m.busy)return false;
      const operation=m.variant==='purge'?Host.purgeRecovery:Host.restoreEvents;
      const result = operation(m.cardIds, {scope: m.scope, expectedDeletion: m.deletionToken});
      if (result?.then) {
        m.busy=true;
        result.then(res=>{if(res.error)m.error=res.error;else {m.phase='done';if(res.saved===false)m.warn='尚未保存，请重试保存。';}})
          .catch(error=>{m.error=error.message;}).finally(()=>{m.busy=false;S.snap=Host.snapshot();refreshMsg(msg);});
        return false;
      }
      if (result.error) { m.error = result.error; return false; }
      m.phase = 'done';
      if (result.saved === false) m.warn = '恢复暂未保存到本机，请先重试保存。';
      S.snap = Host.snapshot();
      return true;
    }
    const ids = m.variant === 'cancel'  || m.variant === 'complete' || m.variant === 'edit' ? m.rows.map(r => r.id) : m.patches.map(p => p.id);
    for (const id of ids) {
      const row = m.rows.find(r => r.id === id), task = snap.tasks.find(t => t.id === id);
      if (!task) { m.error = '这件事已经不在日程里了，没有改动。'; return false; }
      if (Object.keys(row.base).some(key => task[key] !== row.base[key])) { m.error = '这件事在你确认之前被改过了，为了不盖掉新内容，没有改动。可以重新说一次。'; return false; }
    }
    const expectedRevisions = Object.fromEntries(m.rows.map(row => [row.id, row.revision]));
    if (m.variant === 'cancel') {
      const res = m.rows.length > 1 ? Host.deleteTasks(m.rows.map(r => r.id), { scope: m.scope, expectedRevisions })
        : Host.deleteTask(m.rows[0].id, { scope: m.scope, expectedRevision: m.rows[0].revision });
      if (res.error) { m.error = res.error; return false; }
      m.undo = { cardId: res.cardId };
    } else {
      const res = Host.applyPatches(m.patches, { scope: m.scope, expectedRevisions, continuations: m.continuations || [] });
      if (res.error) { m.error = res.error; return false; }
      if (!res.changed) { m.error = '已经是这样了，没有需要改的。'; return false; }
      m.undo = { token: res.undo };
      if (res.saved === false) m.warn = '改动暂时没能保存到本机，请先点日程栏的「重试保存」。';
    }
    m.phase = 'done';
    S.focusTaskId = ids.length === 1 ? ids[0] : null;
    S.focusDraftId = null;
    if (m.variant !== 'cancel' && ids.length === 1) Host.select?.(ids, { render: false });
    return true;
  }
  function undoChange(msg, m) {
    const ok = m.undo?.cardId ? Host.restoreDeleted(m.undo.cardId) : m.undo?.token ? Host.undo(m.undo.token) : false;
    if (ok) { m.phase = 'undone'; m.error = ''; m.warn = ''; }
    else {
      const was = m.rows.map(r => `「${Chat.shortTitle(r.title)}」${whenText(r.from, r.from.date)}`).join('、');
      m.error = m.variant === 'cancel'
        ? '之后你又改动过别的内容，一键撤销已经用不了了。可以在记事包或日程里重新添加这件事。'
        : `这次修改之后你又改动过别的内容，一键撤销已经用不了了，以免盖掉新改动。原来是：${was}，可以在日程里手动改回去。`;
    }
    refreshMsg(msg);
  }
  function cardChange(msg, m) {
    const v = VARIANT[m.variant], phase = m.phase;
    const card = cardShell('change', m.variant === 'replan' ? 'ch-card--soft' : '', { chVariant: m.variant, chPhase: phase });
    let head = v[phase];
    if (phase === 'confirm') head = m.variant === 'replan' ? `顺延方案 · 影响 ${m.affected} 件` : m.voice ? '需要你确认 · 语音说的要先确认' : v.confirm;
    else if (phase === 'done' && m.variant === 'replan') head = `已调整 ${m.rows.filter(r => r.to).length} 件 · 可整组撤销`;
    else if (phase === 'failed') head = '没改成';
    cardHead(card, v.icon, head);
    if (m.lead) card.append(h('p', 'ch-card__lead', m.lead));
    if (!m.diff) card.append(planRows(m, phase));
    else if (phase === 'confirm' || phase === 'done' || phase === 'failed') card.append(diffEl(m.diff));
    if ((phase === 'confirm' || phase === 'done') && m.variant !== 'cancel') addNote(card, continuationNote(m), 'ch-card__note ch-card__continuation');
    if (phase === 'confirm') addNote(card, CONFIRM_NOTE[m.variant]);
    if (m.error) addNote(card, m.error, 'ch-card__warn');
    if (m.warn) addNote(card, m.warn, 'ch-card__warn');
    if (phase === 'confirm') {
      addActions(card, [
        button2('primary', v.yes, () => { applyChange(msg, m); refreshMsg(msg); }),
        m.only && button2('secondary', m.only.label, () => applyOnly(msg, m)),
        m.redo && button2('secondary', '改一下', () => prefill(m.redo)),
        button2('secondary', v.no, () => { m.phase = 'declined'; refreshMsg(msg); })
      ]);
    } else if (phase === 'done') {
      addActions(card, [
        !['restore','purge'].includes(m.variant) && button2('secondary', m.variant === 'replan' ? '撤销整组' : '撤销', () => undoChange(msg, m)),
        !['cancel','purge'].includes(m.variant) && button2('secondary', '在日程中查看', () => Host.locate(m.rows[0].id))
      ]);
    }
    return card;
  }
  // 只延长这一件: the plan shrinks to its first row and is applied.
  function applyOnly(msg, m) {
    const id = m.rows[0]?.id;
    m.rows = [m.rows[0]]; m.patches = [m.patches[0]]; m.continuations = (m.continuations || []).filter(item => item.sourceId === id); m.affected = 0; m.lead = ''; m.only = null;
    applyChange(msg, m); refreshMsg(msg);
  }

  // ---- supplement ------------------------------------------------------------------------
  function cardSupplement(msg, m) {
    const card = cardShell('supplement', '', { chTaskId: m.taskId });
    cardHead(card, 'card-icon-edit', m.phase === 'undone' ? '已撤销，补充的内容拿掉了' : `已补充到「${m.name}」· 可撤销`);
    const list = h('div', 'ch-add-list');
    for (const item of m.items) {
      const row = h('div', 'ch-add-row');
      row.append(icon('card-icon-plus-sm', 12), h('span', 'ch-add-row__label', item.kind === 'subtask' ? '子事项' : '资料'), h('span', 'ch-add-row__value', item.text));
      list.append(row);
    }
    card.append(list);
    if (m.missing?.length) addNote(card, `「${m.missing.join('」「')}」还差一个网址：把链接（以 http 开头）发给我，我再挂上。`);
    if (m.error) addNote(card, m.error, 'ch-card__warn');
    if (m.phase === 'done') {
      addActions(card, [
        button2('secondary', '撤销', () => undoSupplement(msg, m))
      ]);
    }
    return card;
  }
  function undoSupplement(msg, m) {
    let failed = false;
    for (const item of m.items) if (Host.removeDetail(item.kind, m.taskId, item.itemId).error) failed = true;
    if (failed) m.error = '有的内容已经不在了，其余的已拿掉。';
    m.phase = 'undone';
    refreshMsg(msg);
  }

  // ---- slots (S07) -------------------------------------------------------------------------
  function cardSlots(msg, m) {
    const card = cardShell('slots');
    cardHead(card, 'card-icon-clock', m.phase === 'placed' ? `已记成草稿 · ${m.placed}` : m.phase === 'declined' ? '好，没有放' : m.head);
    const list = h('div', 'ch-gap-list', null, { role: 'radiogroup', 'aria-label': '可选的空档' });
    m.slots.forEach((slot, i) => {
      const on = m.sel === i, row = h('button', 'ch-gap', null, { type: 'button', role: 'radio', 'aria-checked': String(on), 'data-ch-act': `slot-${i}` });
      row.append(icon(on ? 'card-radio-on' : 'card-radio-off', 12), h('span', 'ch-gap__time', Chat.span(slot.start, slot.duration)), h('span', 'ch-gap__why', slot.why));
      if (m.phase === 'open') row.addEventListener('click', () => { m.sel = i; refreshMsg(msg); }); else row.disabled = true;
      list.append(row);
    });
    card.append(list);
    if (m.phase === 'open') {
      addNote(card, '只按时间找空档：不动已有安排，从现在往后排，不拆分、不跨天。');
      const slot = m.slots[m.sel];
      addActions(card, [
        button2('primary', `放到 ${Chat.clock(slot.start)}`, () => placeSlot(msg, m, slot)),
        button2('secondary', '都不合适', () => declineSlots(msg, m))
      ]);
    }
    return card;
  }
  function declineSlots(msg, m) { m.phase = 'declined'; refreshMsg(msg); say('好的，没有放。想换个时段，可以再告诉我。'); }

  // ---- reminders ---------------------------------------------------------------------------
  function cardReminder(msg, m) {
    const card = cardShell('reminder');
    cardHead(card, 'card-icon-bell', m.phase === 'undone' ? `已改回提前 ${m.lead} 分钟` : '提醒已设置');
    if (m.phase !== 'undone' && m.task) {
      card.append(evRow({ state: 'normal', color: colorOf(m.task), title: `${short(m.task)} · 提前 ${m.lead} 分钟`, time: Number.isFinite(m.task.start) ? Chat.clock(m.task.start - m.lead) : '', taskId: m.task.id }));
    }
    if (m.phase !== 'undone') addNote(card, `提醒时间改为提前 ${m.lead} 分钟，对所有事项生效`, 'ch-card__lead');
    if (!m.enabled) addNote(card, '开始与结束提醒目前是关闭的：到「设置 › 临近事项提示」里打开后才会提示。', 'ch-card__warn');
    if (m.choosing) {
      const chips = h('div', 'ch-due__chips', null, { role: 'group', 'aria-label': '提前多久提醒' });
      for (const n of [5, 10, 15]) {
        chips.append(button2('chip', `${n} 分钟`, () => pickLead(msg, m, n), { pressed: m.lead === n, act: `lead-${n}` }));
      }
      card.append(chips);
    }
    if (m.phase === 'done') {
      addActions(card, [
        button2('secondary', '改提醒时间', () => { m.choosing = !m.choosing; refreshMsg(msg); }),
        button2('secondary', '撤销', () => undoLead(msg, m))
      ]);
    }
    return card;
  }
  function pickLead(msg, m, n) {
    if (Host.setReminderLead(n)) { m.prev = m.lead === n ? m.prev : m.lead; m.lead = n; m.choosing = false; m.phase = 'done'; }
    refreshMsg(msg);
  }
  function undoLead(msg, m) {
    if (Host.setReminderLead(m.prev)) { m.lead = m.prev; m.phase = 'undone'; m.choosing = false; }
    refreshMsg(msg);
  }
  function cardDue(msg, m) {
    const card = cardShell('due');
    cardHead(card, 'card-icon-bell', `${m.title} · 还有 ${m.minutes} 分钟结束`);
    card.append(h('p', 'ch-due__q', m.ask));
    const chips = h('div', 'ch-due__chips', null, { role: 'group', 'aria-label': '快捷回答' });
    m.options.forEach((o, i) => {
      const chip = button2('chip', o.label, async () => {
        if (m.chosen !== undefined) return;
        m.chosen = i;
        refreshMsg(msg);
        openPanel();
        pushUser({ text: o.label });
        await o.run();
      }, { act: o.label });
      if (m.chosen !== undefined) { chip.disabled = true; chip.setAttribute('aria-pressed', String(m.chosen === i)); }
      chips.append(chip);
    });
    card.append(chips);
    addNote(card, '也可以直接回「再要 20 分钟」；挤到下一件时会给顺延方案，确认后才挪。');
    return card;
  }

  // ---- sync: real facts from the account controller, nothing invented -------------------------
  function cardSync(msg, m) {
    const facts = Chat.syncFacts(m.sync, m.native);
    const card = cardShell('sync');
    cardHead(card, 'card-icon-sync', facts.head);
    for (const [name, state] of facts.rows) {
      const row = h('div', 'ch-device-row');
      row.append(icon(name.startsWith('云端') ? 'card-icon-sync' : 'card-icon-mac-14', 14), h('span', 'ch-device-row__name', name), h('span', 'ch-device-row__time', state));
      card.append(row);
    }
    addNote(card, facts.note);
    return card;
  }

  // ---------------------------------------------------------------------------------------
  // understanding a message and answering it. Reads go straight to a card; writes are either
  // applied with an undo (typed, one clear target) or wait for a button (voice, several, deletes).
  // ---------------------------------------------------------------------------------------
  function context(snap) {
    const byId = id => snap.tasks.find(task => task.id === id) || null;
    // A pending draft is not a task, so the rules are given it as a task-shaped stand-in (`isDraft`) in the place of `focus`: an event the
    // sentence names wins over it, and anything the sentence does not name is about it.
    const asDraft = card => ({ ...card.fields, id: card.id, isDraft: true, cardId: card.id, status: 'draft', aiNotes: card.aiStatus === 'ready' ? card.aiNotes : '' });
    const drafts = snap.cards.filter(item => item.formalWriteStatus === 'pending_confirmation').map(asDraft);
    const draft = drafts.find(item => item.id === (S.draftId || S.focusDraftId)) || null;
    return { snap, now: new Date(snap.now), date: snap.date, today: snap.today, tasks: snap.tasks, calendar: snap.calendar || [], drafts, sel: selectedTasks(snap), focus: draft || (S.focusTaskId ? byId(S.focusTaskId) : null) };
  }
  const rowFor = Chat.rowFor;
  const prefill = text => {
    ui.input.value = text;
    syncBar();
    ui.input.focus({ preventScroll: true });
    ui.input.setSelectionRange(text.length, text.length);
  };
  const dayWord = Chat.dayWord;
  const partOfDay = start => (start < 720 ? '上午' : start < 1080 ? '下午' : '晚上');

  async function send() {
    const text = ui.input.value.trim(), attachments = S.attachments.slice();
    if ((!text && !attachments.length) || S.busy) return;
    if (S.voice) stopVoice(false);
    const method = S.voiceUsed ? 'voice' : 'text';
    const source = method === 'voice' ? { kind: 'voice', label: `语音 · ${fmtSecs(S.voiceSeconds || 1)}` } : null;
    ui.input.value = '';
    S.attachments = [];
    S.voiceUsed = false;
    renderAttachments();
    S.lastText = text;
    // While the tray asks for a pending draft's time, the sentence goes to the understanding layer with that draft as its subject
    // (as the desktop bar's sentences do); what the sentence means is the understanding layer's to decide, not the tray's.
    const ask = S.trayOn && !S.open && !attachments.length ? S.trayAsk : null;
    const draft = ask ? ask.m.cardId : '';
    // An attachment's read-out text is edited in its card, so it opens the panel in every view.
    openPanel({ history: attachments.length > 0 });
    pushUser({ text, source, attachments });
    S.draftId = draft;
    try { await respond(text, method, attachments); } finally { S.draftId = ''; if (S.trayOn) queueTray(); }
  }

  const modelChangeText = (it, current) => {
    const name = `「${short(current)}」`;
    const present = Number.isInteger(current.start) ? `${Chat.shortDay(current.date)} ${Chat.clock(current.start)}` : `${Chat.shortDay(current.date)} 未安排时间`;
    if (it.type === 'move') return `${name}现在是 ${present}；AI 根据先前的指令建议改到 ${it.clock.date ? Chat.shortDay(it.clock.date) + ' ' : ''}${Chat.clock(it.clock.start)}。`;
    if (it.type === 'setDuration') return `${name}已有新修改；AI 根据先前的指令建议把时长设为 ${Chat.durationText(it.duration)}。`;
    if (it.type === 'delay') return `${name}已有新修改；AI 根据先前的指令建议在当前安排上${it.minutes < 0 ? '提前' : '顺延'} ${Math.abs(it.minutes)} 分钟。`;
    if (it.type === 'cancel') return `${name}已有新修改；AI 根据先前的指令建议取消这件事。`;
    if (it.type === 'complete') return `${name}已有新修改；AI 根据先前的指令建议标为完成。`;
    return `${name}已有新修改；AI 根据先前的指令建议继续调整这件事。`;
  };
  function offerModelConflict(it, targets, cx, original) {
    if (targets.some(target => !Flow.currentTarget(cx, target))) return say('AI 处理期间，目标事项已不存在；没有应用这次修改。');
    const detail = targets.length === 1 ? modelChangeText(it, Flow.currentTarget(cx, targets[0])) : `这 ${targets.length} 件事已有新修改；AI 根据先前的指令建议继续调整。`;
    const pending = targets.map(target => ({ ...target, revision: Core.entityRevision(cx.snap, target.kind, target.id) }));
    const msg = say(`${detail}\n是否还需要本次 AI 修改？`, { quick: [
      { label: '应用 AI 修改', run: async () => {
        if (S.scope !== original.scope) return;
        if (S.busy) { delete msg.quickUsed; refreshMsg(msg); return; }
        const prepared = Host.prepareWrite?.();
        if (prepared?.error) { say(prepared.error); delete msg.quickUsed; refreshMsg(msg); return; }
        const latest = context(S.snap = prepared?.snapshot || Host.snapshot());
        if (pending.some(target => Core.entityRevision(latest.snap, target.kind, target.id) !== target.revision)) {
          offerModelConflict(it, targets, latest, original);
          return;
        }
        const current = Flow.retarget(it, latest, targets);
        if (!current) { say('目标事项已经不在了，没有应用修改。'); return; }
        S.busy = true;
        try { await dispatch({ ...current, by: 'pick' }, latest, { ...original, method: 'text' }); }
        finally { if (S.scope === original.scope) S.busy = false; }
      } },
      { label: '保留当前修改', run: () => { if (S.scope === original.scope) say('已保留当前修改，没有应用这次 AI 结果。'); } }
    ] });
    return msg;
  }

  // Runs one answer; anything that goes wrong is said in the chat, never thrown at the page.
  // What the sentence means (a pending question, the model or the local rules, a failed request, which events) is
  // chat-flow.js's, shared with the iPhone app; this draws the answer. An option picked under a question is the user's next
  // sentence, sent to the model with that question (owner's rule, 2026-10-25); a copy or move of the event in view runs at once.
  const modelDiagnostics = []; // Bounded, in-memory timing/intent metadata; never uploaded.
  async function respond(text, method, attachments = [], { said = text, preset, question } = {}) {
    const scope = S.scope;
    S.busy = true;
    const trace = { at: new Date().toISOString(), text, method, entry: S.entry || 'page', from: S.msgs.length, to: S.msgs.length, intent: null };
    try {
      let cx = context(S.snap = Host.snapshot());
      if (attachments.length) { trace.intent = { type: 'attachment', kinds: attachments.map(a => a.kind) }; await replyAttachment(text, attachments); return; }
      const step = await Flow.understand(text, S.flow, { cx, askModel: Host.askModel, method, entry: S.entry || 'bar',
        pendingQuestion: question ?? (S.trayAsk?.m?.question || ''), preset, current: () => S.scope === scope });
      if (step.failure) trace.failure = { code: step.failure.code, kind: step.failure.kind, ...(step.failure.attempts ? { attempts: step.failure.attempts } : {}) };
      if (step.notice) askNotice(step.notice);
      if (step.stop) return;
      if (step.say) return say(step.say);
      if (step.ask) return askNotice(step.ask.question);
      if (step.asked) {
        // The events the answer is about, read again after the wait (an open editor is saved first).
        const prepared = step.targets.length && Host.prepareWrite?.();
        if (prepared?.error) return say(prepared.error);
        cx = context(S.snap = prepared?.snapshot || Host.snapshot());
      }
      const { it, gone, conflict, diagnostic } = Flow.settle(step, cx);
      if (diagnostic) {
        // The model's chain (understanding, the form as written, a refill, a read) goes to the bad-case record only;
        // the in-memory diagnostics keep the counts and times.
        const { chain, ...counts } = diagnostic;
        modelDiagnostics.push(counts);
        if (modelDiagnostics.length > 100) modelDiagnostics.shift();
        trace.shadow = counts;
        if (chain) trace.model = chain;
      }
      if (gone) return say('AI 处理期间，目标事项已不存在；没有应用这次修改。');
      trace.intent = traceIntent(it);
      if (conflict) {
        return step.modelIt ? offerModelConflict(step.modelIt, step.targets, cx, { method, text: step.text, scope })
          : say('处理期间这件事已有新的修改；当前内容已保留，请按最新内容重新输入指令。');
      }
      await dispatch(it, cx, { method, text: step.text });
      // An unclear sentence: the model did the likeliest reading (shown above, a change still waiting for its press), and its
      // question comes last (owner's rule, 2026-10-25).
      if (it.ask && it.type !== 'clarify') askAbout(it.ask.question, it.ask.options, it.type === 'query' && it.kind === 'day' ? it.date : null, cx);
    } catch (error) {
      trace.error = String(error?.message || error).slice(0, 200);
      trace.failure = { code: error.code || 'program_error', kind: 'program' };
      if (S.scope === scope) askNotice('解析失败');
    } finally {
      if (S.scope === scope) {
        S.busy = false;
        trace.to = S.msgs.length;
        S.trace = trace;
        // An attachment's read-out text never reaches the model, so its round is not a turn.
        if (!attachments.length) Flow.remember(S.flow, { ts: Date.parse(trace.at), text: said, did: trace.intent?.type });
      }
    }
  }
  // A question with the answers that can be picked, both the model's; a question with none is a notice. A picked answer is the
  // user's next sentence, sent to the model with the question. With one event in view and one day, an answer worded exactly
  // as ATA would word that event's copy on the day or its move there runs as that at once, found again by id.
  function askAbout(question, labels, date, cx) {
    const base = date && (cx.sel.length === 1 ? cx.sel[0] : cx.focus);
    const known = base && dayPresets(base, date, cx);
    const options = labels.map(label => {
      const preset = known && (label === known.moveLabel ? known.move : label === known.copyLabel ? known.copy : null);
      return preset === false ? null : { label, preset };
    }).filter(Boolean);
    if (!options.length) return askNotice(question);
    return say(question, { quick: options.map(({ label, preset }) => ({ label, run: async () => { if (S.busy) return; openPanel(); pushUser({ text: label }); await respond(label, 'text', [], { preset, question }); } })) });
  }

  // The intent the rules read, without the tasks (named by their fields only): what the bad-case feedback records of the page's understanding.
  function traceIntent(it) {
    const brief = t => (t ? { id: t.id, title: t.title, date: t.date, start: t.start, duration: t.duration, category: t.category, draft: t.isDraft === true } : null);
    const { task, tasks, matches, deletionToken, ...rest } = it || {};
    return { ...rest, task: brief(task), ...(tasks ? { tasks: tasks.map(brief) } : {}), ...(matches ? { matches: matches.length } : {}) };
  }

  async function dispatch(it, cx, o) {
    switch (it.type) {
      case 'empty': return;
      case 'keep': return say('好的，这件事保留不动。');
      case 'create': return doCreate(it.text, cx, { ...o, drafts: it.drafts, localFallback: it.localFallback });
      case 'query': return doQuery(it, cx, o);
      case 'unsupported': return say(Chat.unsupportedReply(it));
      case 'chitchat': return doChitchat(it, cx);
      case 'help': return doHelp(it);
      case 'sync': return say('同步的实际情况是这样：', { card: { kind: 'sync', sync: cx.snap.sync, native: cx.snap.native } });
      case 'remind': return doRemind(it, cx);
      case 'place': return doPlace(it, cx, o);
      case 'undo': return doUndoLast();
      case 'restore': case 'purge': return doRestore(it, cx);
      case 'clarify': {
        // A question about one day (“那后天呢” after a new event) first shows that day, read locally; the model never sees the notebook.
        if (it.date) doQuery({ kind: 'day', date: it.date }, cx, o);
        return askAbout(it.question, it.options, it.date, cx);
      }
      case 'multi-limit': return say('现在选了好几件，这句话我不知道该对哪一件说。先只留一件再说，或者用输入条上方的快捷操作（顺延 / 改到明天 / 标为完成）。');
      default: return doTargeted(it, cx, o);
    }
  }

  // Extracted content is only editable source text. Never dispatch document instructions as chat commands.
  async function replyAttachment(text, attachments) {
    const scope = S.scope;
    for (const att of attachments) {
      if (S.scope !== scope) return;
      const msg = say(`正在读取「${att.name}」…`);
      try {
        const words = await window.ATAAttachmentReader.read(att.file);
        if (S.scope !== scope) return;
        msg.text = `「${att.name}」`;
        msg.extraction = {text: words, original: words, scope, used: false};
      } catch (error) {
        if (S.scope !== scope) return;
        msg.text = `「${att.name}」读取失败：${error.message || '请重试。'}\n原附件已保留，还没有生成日程。`;
        msg.quick = [{label: '重试读取', keep: true, run: async () => {
          if (S.busy || S.scope !== scope) return;
          S.busy = true;
          try { await replyAttachment(text, [att]); } finally { if (S.scope === scope) S.busy = false; }
        }}];
      }
      refreshMsg(msg);
    }
  }
  function renderExtraction(msg) {
    const data = msg.extraction, box = h('div', 'ch-extraction');
    const field = h('textarea', 'ch-extraction__text', null, { 'aria-label': '附件识别文字', maxlength: 5000, rows: 6 });
    field.value = data.text;
    field.disabled = data.used;
    field.addEventListener('input', () => { data.text = field.value; });
    const action = button2('primary', data.used ? '已生成草稿' : '生成待确认草稿', async () => {
      if (S.busy || data.used || S.scope !== data.scope) return;
      let words;
      try { words = window.ATAAttachmentReader.checked(data.text); } catch (error) { Host.toast(error.message); return; }
      S.busy = true; action.disabled = true;
      try {
        const id = await doCreate(words, context(S.snap = Host.snapshot()), {method: 'text', text: words});
        if (S.scope === data.scope && id) { data.used = true; refreshMsg(msg); }
      } finally { if (S.scope === data.scope) S.busy = false; action.disabled = data.used; }
    }, {disabled: data.used});
    const original = h('details', 'ch-extraction__original');
    original.append(h('summary', '', '识别原文'), h('p', 'ch-msg__text', data.original));
    box.append(field, original, action);
    return box;
  }

  // ---- new event: always a draft first ---------------------------------------------------------
  async function doCreate(text, cx, o) {
    const scope = S.scope;
    const res = await Host.submitDraft(text, { method: o.method, requestId: uid(), drafts: o.drafts, localFallback: o.localFallback });
    if (S.scope !== scope) return;
    S.snap = Host.snapshot();
    if (!res.card) { say(res.error || '这句话暂时没能记下，可以再说一次。'); return; }
    const cards = (res.cards || [res.card]).map(c => S.snap.cards.find(card => card.id === c.id) || c);
    S.focusTaskId = null;
    S.focusDraftId = cards.length === 1 ? cards[0].id : null;
    Host.select?.([], { render: false });
    for (const [index, c] of cards.entries()) {
      const lead = cards.length > 1 ? `第 ${index + 1}/${cards.length} 件，确认后就进日程：` : c.fields.start === null ? '帮你记成草稿啦：' : '记下了，确认后就进日程：';
      // What the draft leaves open (such as "按看日落理解为下午5点") is said here, outside the card.
      const note = c.aiNotes && (!c.aiStatus || c.aiStatus === 'ready') ? c.aiNotes.trim().replace(/[^。！？.!?]$/, '$&。') : '';
      const msg = say(note ? `${note}\n${lead}` : lead, { card: { kind: 'draft', cardId: c.id, sig: draftSig(c), said: true } });
      if (res.error) addWarning(msg, res.error);
    }
    // Each card has its own time editor. Do not cover a group with several auto-opened sliders.
    const c = cards[0];
    if (cards.length === 1 && !Core.isPoint(c.fields) && (c.fields.start === null || c.fields.duration === null)) askTimeForDraft(S.snap.cards.find(card => card.id === c.id) || c);
    return c.id;
  }
  function addWarning(msg, text) { msg.card.error = text; refreshMsg(msg); }

  // The copy of one event on a day and its move there (answers to “那后天呢”), each found again by id when picked (gone: the
  // option has expired). A new draft cannot carry an end date, so a multi-day event has no one-day copy (false: not offered).
  function dayPresets(base, date, cx) {
    const find = c => (base.isDraft ? c.drafts : c.tasks).find(t => t.id === base.id);
    const day = dayWord(date, cx.today), title = short(base);
    return {
      copyLabel: `${day}也${title}`, moveLabel: `把${title}改到${day}`,
      copy: !Chat.isMulti(base) && (c => { const t = find(c); return t && { type: 'create', text: `${day}也${short(t)}`, drafts: [{ ...Flow.modelDraft(t), date }] }; }),
      move: c => { const t = find(c); return t && { type: 'moveDay', date, task: t, matches: [t], by: 'focus' }; }
    };
  }

  // ---- read-only questions -----------------------------------------------------------------------
  function doQuery(it, cx, o) {
    const { today } = cx;
    if (it.kind === 'range') {
      const list = Chat.queryRows(cx.tasks, it, cx.now);
      const head = `${dayWord(it.from, today)}至${dayWord(it.to, today)}${Chat.queryLabel(it) ? ` · ${Chat.queryLabel(it)}` : ''}`;
      if (!list.length) return say(`${head}没有符合条件的事项。`);
      const rows = list.slice(0, 12).map(task => ({ id: task.id, title: short(task), day: Chat.shortDay(task.date),
        time: task.endDate && task.endDate !== task.date ? '全天' : Chat.span(task.start, task.duration), color: colorOf(task), status: task.status }));
      return say(`${head}有 ${list.length} 件：`, { card: { kind: 'result', head: `${head} · ${list.length} 件`, rows,
        note: `点一行，日程表跳到那一天并定位这件事${list.length > 12 ? '（只列了前 12 件）' : ''}` } });
    }
    if (it.kind === 'next') {
      // Another day named: that day's list. Today: what has not started yet, with the event under way, else the next day that has one.
      if (it.date && it.date !== today) return doQuery({ ...it, type: 'query', kind: 'day', date: it.date }, cx, o);
      const { date: nextDay, rows: first, current } = Chat.nextQueryRows(cx.tasks, it, cx.now);
      const timeOf = t => Chat.isMulti(t) ? '全天' : t.start === null ? '未定' : Core.isPoint(t) ? Core.pointLabel(t) : Chat.span(t.start, t.duration);
      const rowsOf = list => list.slice(0, 8).map(t => ({ id: t.id, title: short(t), day: Chat.shortDay(t.date), time: timeOf(t), color: colorOf(t), status: t.status }));
      const note = n => `点一行，日程表跳到那一天并定位这件事${n > 8 ? '（只列了前 8 件）' : ''}`;
      const lead = current ? `现在在做「${short(current)}」，${Chat.clock(current.start + current.duration)} 结束。` : '';
      if (nextDay === today && first.length) return say(`${lead}今天接下来还有 ${first.length} 件：`, { card: { kind: 'result', head: `今天接下来 ${first.length} 件`, rows: rowsOf(first), note: note(first.length) } });
      if (!nextDay) return say(`${lead}今天接下来没有安排了，之后也还没有安排。`);
      const day = dayWord(nextDay, today);
      return say(`${lead}今天接下来没有安排了。下一件在${day}：`, { card: { kind: 'result', head: `${day}有 ${first.length} 件`, rows: rowsOf(first), note: note(first.length) } });
    }
    if (it.kind === 'find') {
      // After the model read the days (chat-flow.js), as on the phone: its one sentence answers, and the rows are only the
      // notebook's events it picked by ref. A 苹果日历 event it picked is in the sentence; it is not an event of this notebook.
      const read = it.viaSchedule === true;
      const pick = read ? { ...it, keywords: undefined, ids: (it.matches || []).map(t => t.id) } : it.ids || it.keywords || !it.matches ? it : { ...it, ids: it.matches.map(t => t.id) };
      const list = (read && !pick.ids.length ? [] : Chat.queryRows(cx.tasks, pick, cx.now)).slice().sort((a, b) => {
        const rank = t => (t.date >= today && t.status !== 'completed' ? 0 : 1);
        return rank(a) - rank(b) || (rank(a) ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date) || (a.start ?? 0) - (b.start ?? 0));
      });
      const rows = list.slice(0, 8).map(t => ({ id: t.id, title: short(t), day: Chat.shortDay(t.date), time: t.status === 'completed' ? '' : Chat.span(t.start, t.duration), color: colorOf(t), status: t.status }));
      const card = { kind: 'result', head: `找到 ${list.length} 件`, rows, note: `点一行，日程表跳到那一天并定位这件事${list.length > 8 ? '（只列了前 8 件）' : ''}` };
      if (read && it.answer) return say(it.answer, list.length ? { card } : {});
      if (!list.length) return say(read ? '这几天没有找到相关的事。' : '没找到叫这个名字的事。换个说法试试，或者告诉我大概的日子。');
      const next = list.find(t => t.date >= today && t.status !== 'completed');
      return say(`找到 ${list.length} 件${next ? `，最近的在${dayWord(next.date, today)}${Number.isFinite(next.start) ? partOfDay(next.start) : ''}` : ''}：`, { card });
    }
    if (it.kind === 'free') {
      const reply = Chat.freeReply(cx.tasks, it.date, { now: cx.now, period: it.period, periodName: periodName(o.text), minutes: it.minutes });
      const prefix = Chat.relativeDay(it.date, today) || Chat.monthDay(it.date);
      return say(reply.text, {
        quick: reply.slots.slice(0, 6).map(s => ({ label: `${Chat.clock(s.start)}–${Chat.clock(s.end)}`, keep: true, run: () => prefill(`${prefix}${Chat.clock(s.start)}到${Chat.clock(s.end)} `) })),
        // The slots as data, for the desktop bar (desktop-chat-bridge.js), which draws them on the strip.
        data: { free: { date: it.date, slots: reply.slots } }
      });
    }
    const date = it.date, day = `${dayWord(date, today)}${Chat.queryLabel(it) ? ` · ${Chat.queryLabel(it)}` : ''}`;
    const list = Chat.queryRows(cx.tasks, it, cx.now);
    if (!list.length) return say(Chat.queryLabel(it) ? `${day}没有符合条件的事项。` : `${day}还没有安排。`);
    const rows = list.slice(0, 12).map(t => ({ id: t.id, title: short(t), day: Chat.shortDay(t.date), time: t.endDate && t.endDate !== t.date ? '全天' : Chat.span(t.start, t.duration), color: colorOf(t), status: t.status }));
    return say(`${day}有 ${list.length} 件：`, { card: { kind: 'result', head: `${day}有 ${list.length} 件`, rows, note: '点一行，日程表跳到那一天并定位这件事' } });
  }

  // ---- small talk: short fixed replies, nothing is written -----------------------------------------
  function doChitchat(it, cx) {
    const t = it.text, left = Chat.remainingToday(cx.tasks, cx.now);
    const reply = (text, quick) => say(text, quick ? { quick } : {});
    // The model's own words for a sentence the local list does not know; the local lines below stay for the greetings it does.
    if (it.reply) return reply(it.reply);
    const chip = (label, fn) => ({ label, run: () => { pushUser({ text: label }); return fn(); } });
    if (/好累|累死|累了|辛苦|难受/.test(t)) {
      return reply(`辛苦了，先歇一会儿。${left.count ? `今天还剩 ${left.count} 件事，最早的在 ${Chat.clock(left.first.start)}。` : '今天已经没有别的安排了。'}`, left.count ? [
        chip('往后挪 30 分钟', () => runPlan(Chat.planShiftChange(left.tasks, 30, { text: `今天还没开始的 ${left.count} 件事，都往后挪 30 分钟：`, lead: `把今天还没开始的 ${left.count} 件事都往后挪 30 分钟，时长不变`, redo: '往后挪 30 分钟' }))),
        chip('不用了', () => say('好的。'))
      ] : null);
    }
    if (/笑话/.test(t)) return reply('日程表对闹钟说：别催了，我心里有数。');
    if (/谢谢|多谢/.test(t)) return reply('不客气。');
    if (/晚安/.test(t)) return reply('晚安，明天的安排我替你记着。');
    if (/早安|早上好/.test(t)) return reply(Chat.copy.greetings.morning);
    if (/中午好/.test(t)) return reply(Chat.copy.greetings.noon);
    if (/下午好/.test(t)) return reply(Chat.copy.greetings.afternoon);
    if (/晚上好/.test(t)) return reply(Chat.copy.greetings.evening);
    if (/无聊/.test(t)) return reply('要不要看看今天还剩什么？直接问我「今天有什么安排」就行。');
    if (/^(?:好的?|嗯+|哦+|行|ok|收到|知道了|可以|好吧|没事|算了)[。！!~\s]*$/i.test(t)) return reply('好的。');
    return reply('我在这儿。想记点什么，或者问问今天的安排？');
  }
  function doHelp(it) {
    return say(Chat.helpReply(it));
  }

  // ---- changes to existing events ------------------------------------------------------------------
  function pickCard(text, list, head, note, refDate, onPick) {
    return say(text, { card: { kind: 'pick', head, tasks: list.slice(0, 8), note, refDate, onPick } });
  }
  // Tasks the message points at, or null after asking which one (C-11).
  // What an edit changes is worked out in chat-core (Chat.planTargets / planEdit / planDraftEdit), the same for the iPhone;
  // this part only shows the answer and does what a press asks.
  const runPlan = plan => (plan.say !== undefined ? say(plan.say) : proposeChange(plan.change));
  function targetsOf(it, cx, o) {
    const found = Chat.planTargets(it, cx, o);
    if (found.tasks) return found.tasks;
    if (found.say !== undefined) { say(found.say); return null; }
    const rerun = async task => {
      openPanel();
      pushUser({ text: `${short(task)} · ${Chat.shortDay(task.date)}` });
      S.busy = true;
      try { const fresh = context(S.snap = Host.snapshot()); const current = [...fresh.tasks, ...fresh.drafts].find(t => t.id === task.id); if (!current) { say('这件事已经不在了，请重新选择。'); return; } await dispatch({ ...it, task: current, tasks: undefined, matches: [current], by: 'pick' }, fresh, o); }
      finally { S.busy = false; }
    };
    const pick = found.pick;
    pickCard(pick.text, pick.list, pick.head, pick.note, pick.refDate, rerun);
    return null;
  }

  function doRestore(it, cx) {
    const plan = Chat.planRestore(it, cx);
    if (plan.say !== undefined) return say(plan.say);
    if (plan.pick) {
      const p = plan.pick;
      return pickCard('可恢复记录里有几个同名事项，选哪一件？', p.list, '选择要恢复的事件', p.note, p.refDate, task => {
        const fresh = context(S.snap = Host.snapshot());
        doRestore({...it, task, tasks: undefined, matches: [task], by: 'pick'}, fresh);
      });
    }
    return runPlan(plan);
  }

  async function doTargeted(it, cx, o) {
    if (it.task?.isDraft) return doDraftTargeted(it, cx);
    if (it.tasks?.some(task => task.isDraft)) return say('草稿请逐张修改，先告诉我要改哪一张。');
    const tasks = targetsOf(it, cx, o);
    if (!tasks) return;
    const plan = Chat.planEdit(it, tasks, cx, o), first = tasks[0];
    // A guessed supplement (the model's question follows) waits for the answer, like any guessed change.
    if (plan.supplement) return it.ask ? null : doSupplement(it, first);
    const msg = runPlan(plan), guess = plan.followCategory;
    // A new title may bring a new category: offered once the title went through.
    if (guess && msg.card.phase === 'done') {
      msg.quick = [{ label: `分类也改成${guess.label}`, run: async () => { pushUser({ text: `分类也改成${guess.label}` }); await doTargeted({ type: 'recategorize', category: guess.category, categoryLabel: guess.label, task: S.snap.tasks.find(t => t.id === first.id) || first, by: 'pick' }, context(S.snap = Host.snapshot()), { method: 'text', text: '' }); } }];
      refreshMsg(msg);
    }
    return msg;
  }

  // ---- changes to the draft the desktop bar has up ------------------------------------------------------
  // A draft is not an event yet: it is edited in place, and nothing here confirms it, so even a spoken change needs no press. Every answer
  // brings the draft's card back (the bar draws what a sentence made), and a refusal is the card's warning. What is still lacking is asked.
  function doDraftTargeted(it, cx) {
    const card = cx.snap.cards.find(item => item.id === it.task.cardId);
    if (!card || card.formalWriteStatus !== 'pending_confirmation') return say('这条草稿已经不在待确认里。');
    const show = (text, warning = '') => {
      S.snap = Host.snapshot();
      const c = S.snap.cards.find(item => item.id === card.id) || card;
      const msg = say(text, { card: { kind: 'draft', cardId: c.id, sig: draftSig(c) } });
      if (warning) addWarning(msg, warning);
      return msg;
    };
    const refuse = text => show(text, text);
    const edit = patch => {
      const res = Host.updateDraft(card.id, patch, { commit: true, scope: S.scope,
        expectedRevision: Core.entityRevision(cx.snap, 'draft', card.id) });
      if (res.error) return refuse(res.error);
      if (!res.changed) return refuse('这张草稿本来就是这样。');
      S.snap = Host.snapshot();
      return offerDraft(hostCard(card.id), res.saved === false ? '暂未保存到本机，请先重试保存。' : '');
    };
    const plan = Chat.planDraftEdit(it, card, cx.today);
    if (plan.refuse) return refuse(plan.refuse);
    if (plan.cancel) { if (Host.cancelDraft(card.id)) { S.focusDraftId = null; return say('已取消这张草稿。'); } return say('这条草稿已经不在待确认里。'); }
    return edit(plan.edit);
  }

  // 子事项 / 资料: added at once and removable; a link needs a real URL, so a bare name is asked back.
  function doSupplement(it, task) {
    const items = [], errors = [];
    for (const title of it.subtasks) {
      const res = Host.addSubtask(task.id, title);
      if (res.itemId) items.push({ kind: 'subtask', text: title, itemId: res.itemId }); else errors.push(res.error || '子事项没能加上。');
    }
    for (const link of it.links) {
      const res = Host.addMaterial(task.id, link.url);
      let host = link.name;
      try { host = host || new URL(/^[a-z]+:\/\//i.test(link.url) ? link.url : `https://${link.url}`).hostname.replace(/^www\./, ''); } catch { host = host || '网页链接'; }
      if (res.itemId) items.push({ kind: 'material', text: host, itemId: res.itemId }); else errors.push(res.error || '链接没能挂上。');
    }
    if (!items.length) return say(errors[0] || (it.missing.length ? '挂资料需要一个网址（以 http 开头），把链接发给我就行。' : '没有找到要补充的内容。'));
    S.focusTaskId = task.id;
    const msg = say('加好了：', { card: { kind: 'supplement', phase: 'done', taskId: task.id, name: short(task), items, missing: it.missing, error: errors[0] || '' } });
    return msg;
  }

  // ---- reminders: one global lead time, so say that instead of promising a per-event reminder ------
  function doRemind(it, cx) {
    const lead = it.minutes;
    const prev = cx.snap.reminders.lead;
    const choose = (extra = {}) => ({ kind: 'reminder', phase: 'choose', lead: prev, prev, task: it.task || null, enabled: cx.snap.reminders.enabled, choosing: true, ...extra });
    if (lead === null || ![5, 10, 15].includes(lead)) {
      const msg = say(lead === null ? '提前几分钟提醒你？' : `提醒目前只有提前 5、10、15 分钟三档，没有 ${lead} 分钟。选一个吧：`, { card: choose() });
      return msg;
    }
    if (!Host.setReminderLead(lead)) return say('这个提醒时间没能设置，请稍后再试。');
    return say(`好，提前 ${lead} 分钟提醒：`, { card: { kind: 'reminder', phase: 'done', lead, prev, task: it.task && Chat.hasTime(it.task) ? it.task : null, enabled: cx.snap.reminders.enabled, choosing: false } });
  }

  // ---- S07: where does something of N minutes fit -----------------------------------------------------
  function doPlace(it, cx, o, dateOverride) {
    const parsed = Core.parseInput(o.text || '', 'text', cx.now);
    const dated = /今天|明天|后天|周|星期|\d月/.test(o.text || '');
    // The model names the day (find_slot); the local reading takes it from the words.
    const date = dateOverride || it.date || (dated ? parsed.date : cx.today);
    const name = periodName(o.text || '') || '', day = dayWord(date, cx.today), length = Chat.durationText(it.duration);
    const slots = Chat.placeSlots(cx.tasks, date, { now: cx.now, duration: it.duration, period: it.period || [480, 1320] });
    if (!slots.length) {
      const next = Core.addDays(date, 1);
      const later = `看${dayWord(next, cx.today)}同一时段`;
      return say(`${day}${name}放不下「${it.title}」${length}。`, { quick: [
        { label: '放未定时间', run: async () => { pushUser({ text: '放未定时间' }); S.busy = true; try { await doCreate(it.title, context(S.snap = Host.snapshot()), { method: 'text', text: it.title }); } finally { S.busy = false; } } },
        { label: later, run: () => { pushUser({ text: later }); return doPlace(it, context(S.snap = Host.snapshot()), o, next); } }
      ] });
    }
    return say(`${day}${name}这几个空档放得下：`, { card: { kind: 'slots', phase: 'open', head: `${name || day}放得下「${it.title} · ${length}」的空档`, title: it.title, date, slots, sel: 0 } });
  }
  // Placing goes through a draft like everything new; the user still confirms it.
  async function placeSlot(msg, m, slot) {
    if (m.busy) return;
    m.busy = true;
    const scope = S.scope;
    try {
      const res = await Host.submitDraft(m.title, { method: 'text', requestId: uid() });
      if (S.scope !== scope) return;
      if (!res.card) { say(res.error || '没能放进去，可以再试一次。'); return; }
      const upd = Host.updateDraft(res.card.id, { date: m.date, start: slot.start, duration: slot.duration, durationEstimated: false }, { commit: true });
      if (upd.error) { say(upd.error); return; }
      m.phase = 'placed';
      m.placed = `${Chat.dayLabel(m.date, S.snap.today)} ${Chat.span(slot.start, slot.duration)}`;
      refreshMsg(msg);
      S.snap = Host.snapshot();
      say('记成草稿了，确认后才进日程：', { card: { kind: 'draft', cardId: res.card.id } });
    } finally { m.busy = false; }
  }

  function doUndoLast() {
    for (let i = S.msgs.length - 1; i >= 0; i--) {
      const m = S.msgs[i].card;
      if (m?.kind === 'change' && m.phase === 'done' && !['restore','purge'].includes(m.variant)) {
        undoChange(S.msgs[i], m);
        say(m.phase === 'undone' ? '已撤销上一次修改。' : '没能一键撤销，原因写在那张卡片上。');
        return;
      }
    }
    say('现在没有可以撤销的修改。');
  }

  // Quick actions above the input for the selected event(s).
  async function runQuick(id, label) {
    if (S.busy) return;
    const cx = context(S.snap = Host.snapshot());
    if (!cx.sel.length) return;
    if (id === 'sub') { prefill('补充子事项：'); return; }
    openPanel();
    pushUser({ text: label });
    S.busy = true;
    try {
      const one = cx.sel.length === 1;
      const base = { by: 'selected', task: one ? cx.sel[0] : null, tasks: one ? undefined : cx.sel, matches: cx.sel };
      const o = { method: 'text', text: label };
      if (id === 'time') askTimeForTask(cx.sel[0], cx);
      else if (id === 'toReminder') say('', { card: { kind: 'conversion', mode: 'choose-reminder', taskId: cx.sel[0].id } });
      else if (id === 'toEvent') say('', { card: { kind: 'conversion', mode: 'to-event', taskId: cx.sel[0].id, baseRevision: Core.entityRevision(S.snap, 'task', cx.sel[0].id), value: '' } });
      else if (id === 'delay') await dispatch({ type: 'delay', minutes: 30, all: false, ...base }, cx, o);
      else if (id === 'tomorrow') await dispatch({ type: 'moveDay', days: 1, ...base }, cx, o);
      else if (id === 'done') {
        // The chip is the person's own press: it marks the selected events done at once, 撤销 on the card, instead of asking again.
        // A typed or spoken "done" still goes through dispatch, which asks first (ATA does not guess that something is finished).
        const open = cx.sel.filter(t => t.status !== 'completed');
        if (!open.length) say(one ? '这件事已经标成完成了。' : '这几件都已经标成完成了。');
        else proposeChange({ variant: 'complete', rows: open.map(t => rowFor(t, null)), patches: open.map(t => ({ id: t.id, patch: { status: 'completed' } })), voice: false, direct: true, textDone: open.length > 1 ? `这 ${open.length} 件标为完成了：` : '标为完成了：' });
      }
      else if (id === 'cancel') await dispatch({ type: 'cancel', ...base }, cx, o);
    } catch { say('这一步没处理好，可以再点一次。'); }
    finally { S.busy = false; }
  }

  // ---------------------------------------------------------------------------------------
  // week / month: the reply tray. One round (the ATA messages since the user last spoke) is told as one sentence with its
  // buttons beside it and its follow-up options above the bar, and what it points at is drawn on the week / month panels
  // (Host.setMarks). Every button runs the same code as the card's; the whole card stays in the panel's history.
  // ---------------------------------------------------------------------------------------
  function queueTray() {
    if (S.trayQueued) return;
    S.trayQueued = true;
    queueMicrotask(() => { S.trayQueued = false; renderTray(); });
  }
  const daysApart = (a, b) => Math.round((new Date(`${a}T12:00:00`) - new Date(`${b}T12:00:00`)) / 86400000);
  // 今天 / 明天 / 周四 within a week of today, otherwise “10月14日 周三”.
  const nearDay = date => Chat.relativeDay(date, S.snap.today) || (Math.abs(daysApart(date, S.snap.today)) <= 6 ? Chat.weekday(date) : Chat.shortDay(date));
  const names = rows => {
    const list = rows.slice(0, 3).map(r => `「${Chat.shortTitle(r.title)}」`).join('、');
    return rows.length > 3 ? `${list}等 ${rows.length} 件` : list;
  };
  const plain = text => String(text || '').replace(/[：:]\s*$/, '').trim();
  // “从周三 10:00 改到周四 15:00”: the same day reads the times only; a day moved at the same time says 时间不变 (Figma 行 3 / 17).
  function changeText(r) {
    const cross = r.to.date !== r.from.date, sameStart = r.to.start === r.from.start;
    if (cross && sameStart && r.to.duration === r.from.duration) return `从${nearDay(r.from.date)}改到${nearDay(r.to.date)}，时间不变`;
    const at = x => `${cross ? `${nearDay(x.date)} ` : ''}${sameStart && !cross ? Chat.span(x.start, x.duration) : Chat.clock(x.start)}`;
    const sp = text => (/^\d/.test(text) ? ` ${text}` : text);
    return `从${sp(at(r.from))} 改到${sp(at(r.to))}`;
  }
  // The note on the panel says which time changed: “start 10:00→10:30”, “end …”, or the days when only the day moved.
  function changeNote(r) {
    if (!r.to) return '';
    if (r.to.start !== r.from.start && Number.isFinite(r.to.start)) return `start ${Chat.clock(r.from.start)}→${Chat.clock(r.to.start)}`;
    if (r.to.date !== r.from.date) return `${Chat.weekday(r.from.date)}→${Chat.weekday(r.to.date)}`;
    const end = x => x.start + x.duration;
    return end(r.to) !== end(r.from) ? `end ${Chat.clock(end(r.from))}→${Chat.clock(end(r.to))}` : '';
  }
  function changeAsk(m, msg, who, one) {
    const pre = m.voice ? '语音说的改动要先确认：' : '';
    if (m.variant === 'purge') return `永久清除${who}的原记录？此后不能恢复。`;
    if (m.variant === 'restore') return `按原日期和时间恢复${who}吗？`;
    if (m.variant === 'complete') return `${pre}要把${who}标为完成吗？`;
    if (m.variant === 'cancel') return `${pre}要取消${who}吗？`;
    if (m.variant === 'replan') return `${m.lead || plain(msg.text)}，要这样改吗？`;
    if (m.variant === 'edit' && m.diff?.length) return `${pre}要把${who}的${m.diff[0].label}从「${m.diff[0].from}」改成「${m.diff[0].to}」吗？`;
    if (one?.to) { const text = changeText(one); return `${pre}要把${who}${text}${/\d$/.test(text) ? ' ' : ''}吗？`; }
    return `${pre}${plain(msg.text)}`;
  }
  function changeDone(m, who, one) {
    if (m.variant === 'purge') return `已永久清除${who}的原记录`;
    if (m.variant === 'restore') return `已按原安排恢复${who}`;
    if (m.variant === 'complete') return `已把${who}标为完成`;
    if (m.variant === 'cancel') return `已取消${who}，原话留在记事`;
    if (m.variant === 'replan') return `已调整 ${m.rows.filter(r => r.to).length} 件，可整组撤销`;
    if (m.variant === 'edit' && m.diff?.length) return `已把${who}的${m.diff[0].label}改成「${m.diff[0].to}」`;
    return one?.to ? `已把${who}${changeText(one)}` : `已改好${who}`;
  }

  // One message as the tray tells it: { text, warn, actions (beside the sentence), chips (follow-ups above the bar) }.
  function trayLine(msg) {
    const m = msg.card, lead = plain(msg.text);
    const out = { text: lead, warn: '', actions: [], chips: [] };
    const act = (label, run, style = 'secondary') => out.actions.push({ label, run, style });
    if (msg.extraction) { out.text = `${lead}的文字读出来了，在对话面板里核对后再生成草稿`; act('打开对话面板', () => openPanel({ history: true, focus: true }), 'primary'); return out; }
    if (!m) {
      // The free-time answer gives no time options in the week / month (Figma 行 7).
      if (!msg.data?.free) out.chips = quickChips(msg);
      else out.text = out.text.replace(/点时间段[^。]*。?$/, '').trim();
      return out;
    }
    out.warn = m.error || m.warn || '';
    switch (m.kind) {
      case 'notice': out.text = m.question; break;
      case 'draft': {
        const c = hostCard(m.cardId), status = c ? c.formalWriteStatus : 'gone';
        if (!c) { out.text = '这条草稿已经不在了。'; break; }
        const info = draftInfo(c), when = `${c.fields.endDate && c.fields.endDate !== c.fields.date ? info.date : nearDay(c.fields.date)} ${info.time}`;
        if (status === 'pending_confirmation') {
          // The draft's card shows on the panel, so the sentence stays short (Figma 行 1).
          out.text = m.offer ? m.deferred ? '草稿已保留，可以继续修改。' : '改好了，需要加入日程吗？' : '记下了，确认后才会进日程：';
          if (m.offer && (m.deferred || m.offerSig !== draftSig(c))) break;
          act(m.offer ? '要，加入日程' : '确认加入日程', () => confirmDraftCard(msg, m), 'primary');
          if (m.offer) act('稍等一下', () => { m.deferred = true; refreshMsg(msg); });
          else act('改一下', () => askTimeForDraft(c, { text: '要改成几点？' }));
        } else out.text = status === 'written' ? `已加入日程：「${info.title}」${when}` : '草稿已放弃，只留在记事包。';
        break;
      }
      case 'ask': {
        if (m.mode === 'task') { out.text = m.outcome ? '时间已选好。' : `${m.question}直接告诉我，例如「改到 11 点」。`; break; }
        const c = hostCard(m.cardId), pending = c?.formalWriteStatus === 'pending_confirmation';
        if (m.outcome === 'flex') out.text = `已放进「待安排」：「${m.title}」，之后再补时间`;
        else if (!pending) out.text = c?.formalWriteStatus === 'written' ? `已加入日程：「${m.title}」${nearDay(c.fields.date)} ${draftInfo(c).time}` : '这条草稿已经不在待确认里。';
        else if (m.outcome === 'time') {
          out.text = `时间改好了：「${m.title}」${Chat.span(m.pick.start, m.pick.duration)}，确认后才进日程`;
          act('确认加入日程', () => confirmDraftCard(msg, m), 'primary');
        } else if (m.outcome === 'skipped') out.text = '先不选时间，草稿还没进日程。';
        else {
          // 缺时间: only the question; typing the time answers it (Figma 行 2).
          out.text = m.question;
          act('确认加入日程', () => confirmDraftCard(msg, m), 'primary');
          act('先放进待安排', () => chooseFlexible(msg, m));
        }
        break;
      }
      case 'conversion': {
        if (m.mode === 'choose-reminder') {
          out.text = '要把这件普通事件转成提醒吗？请选择保留开始时间还是结束时间。';
          const task = hostTask(m.taskId);
          if (task) out.chips = [
            { label: `开始 ${timeText(task.start)}`, run: () => proposeReminderConversion(task, 'start') },
            { label: `结束 ${timeText(task.start + task.duration)}`, run: () => proposeReminderConversion(task, 'end') }
          ];
        } else if (m.mode === 'submitted') out.text = '已提交转换确认，请核对下面的卡片。';
        else if (m.mode === 'declined') out.text = '已保留原安排。';
        else {
          out.text = m.mode === 'edit-point' ? '请填写新的提醒或截止时间。' : '请补上缺少的时间，把提醒转成事件。';
          act('打开对话面板填写时间', () => openPanel({ history: true, focus: true }), 'primary');
        }
        break;
      }
      case 'result': {
        const rows = m.rows, list = (f) => rows.slice(0, 5).map(f).join('、') + (rows.length > 5 ? ` 等 ${rows.length} 件` : '');
        if (m.head.startsWith('找到')) out.text = new Set(rows.map(r => r.title)).size === 1 ? `找到 ${rows.length} 处「${rows[0].title}」：${list(r => r.day)}` : `找到 ${rows.length} 件：${list(r => `「${r.title}」${r.day}`)}`;
        else out.text = `${m.head}：${list(r => `${r.title}${r.time ? ` ${r.time}` : ''}`)}`;
        break;
      }
      case 'pick': {
        const same = new Set(m.tasks.map(t => short(t))).size === 1;
        out.text = same && m.tasks.length > 1 ? `有 ${m.tasks.length} 件事叫「${short(m.tasks[0])}」，是哪一件？` : lead || m.head;
        out.chips = m.tasks.map(t => ({ label: `${nearDay(t.date)} · ${short(t)}`, pressed: m.picked ? m.picked === t.id : undefined, disabled: !!m.picked, run: () => { if (m.picked) return; m.picked = t.id; refreshMsg(msg); m.onPick(t); } }));
        break;
      }
      case 'change': {
        const v = VARIANT[m.variant], one = m.rows.length === 1 ? m.rows[0] : null, who = names(m.rows);
        if (m.phase === 'confirm') {
          out.text = changeAsk(m, msg, who, one);
          act(v.yes, () => { applyChange(msg, m); refreshMsg(msg); }, 'primary');
          if (m.only) act(m.only.label, () => applyOnly(msg, m));
          act(v.no, () => { m.phase = 'declined'; refreshMsg(msg); });
        } else if (m.phase === 'done') {
          out.text = changeDone(m, who, one);
          if (!['restore','purge'].includes(m.variant)) act(m.variant === 'replan' ? '撤销整组' : '撤销', () => undoChange(msg, m));
        } else out.text = m.phase === 'failed' ? '没改成。' : v[m.phase];
        break;
      }
      case 'supplement':
        if (m.phase === 'undone') { out.text = '已撤销，补充的内容拿掉了'; break; }
        out.text = `已给「${m.name}」加了${m.items.map(i => `${i.kind === 'subtask' ? '子事项' : '资料'}「${i.text}」`).join('、')}`;
        if (m.missing?.length) out.warn ||= `「${m.missing.join('」「')}」还差一个网址，把链接发给我再挂上。`;
        act('撤销', () => undoSupplement(msg, m));
        break;
      case 'slots':
        if (m.phase === 'placed') { out.text = `已记成草稿 · ${m.placed}`; break; }
        if (m.phase === 'declined') { out.text = '好，没有放。'; break; }
        out.text = `${lead}：${m.slots.map(s => Chat.span(s.start, s.duration)).join('、')}`;
        out.chips = [...m.slots.map(s => ({ label: `放到 ${Chat.clock(s.start)}`, run: () => placeSlot(msg, m, s) })), { label: '都不合适', run: () => declineSlots(msg, m) }];
        break;
      case 'reminder':
        out.text = m.phase === 'undone' ? `已改回提前 ${m.lead} 分钟` : m.phase === 'done' ? `提醒时间改为提前 ${m.lead} 分钟，对所有事项生效` : lead;
        if (m.choosing) out.chips = [5, 10, 15].map(n => ({ label: `${n} 分钟`, pressed: m.lead === n, run: () => pickLead(msg, m, n) }));
        if (m.phase === 'done') act('撤销', () => undoLead(msg, m));
        if (!m.enabled) out.warn ||= '开始与结束提醒目前是关闭的。';
        break;
      case 'sync': out.text = Chat.syncFacts(m.sync, m.native).head; break;
      default: break;
    }
    // A follow-up offered under a card (改了标题之后「分类也改成…」).
    out.chips.push(...quickChips(msg));
    return out;
  }
  const quickChips = msg => (msg.quick || []).map((q, i) => ({ label: q.label, pressed: msg.quickUsed === undefined ? undefined : msg.quickUsed === i, disabled: !q.keep && msg.quickUsed !== undefined, run: () => runQuickReply(msg, q, i) }));

  // What the round points at, for the week / month panels: tasks with a state (selected / adjusting / settle / preselected /
  // cancel / complete), a note and the new tag; drafts made in the chat; whole days; the faint old place of a moved event; and
  // the day to bring into view.
  function trayMarks(msgs) {
    // card / draftCard: the one event or draft whose card the panel brings up (Figma 行 1, 5, 6, 10); preview and cardNew mark it.
    const marks = { tasks: {}, drafts: {}, days: {}, ghosts: [], focus: '', card: '', preview: '', cardNew: [], draftCard: '' };
    const set = (id, state, extra = {}) => { if (id) marks.tasks[id] = { state, ...extra }; };
    const focus = date => { if (date && !marks.focus) marks.focus = date; };
    for (const msg of msgs) {
      const m = msg.card;
      if (msg.data?.free) { marks.days[msg.data.free.date] = 'preselected'; focus(msg.data.free.date); }
      if (!m) continue;
      switch (m.kind) {
        case 'draft': case 'ask': {
          if (m.kind === 'ask' && m.mode === 'task') { set(m.taskId, 'selected'); focus(hostTask(m.taskId)?.date); break; }
          const c = hostCard(m.cardId);
          // A noted draft brings up its card; the time question that follows it does not (行 2: 不展开事件卡).
          if (c?.formalWriteStatus === 'pending_confirmation') { marks.drafts[c.id] = 'adjusting'; marks.draftCard = m.kind === 'draft' ? c.id : ''; focus(c.fields.date); }
          else if (c?.formalWriteStatus === 'written' && c.taskId) { set(c.taskId, 'settle', { isNew: true }); focus(c.fields.date); }
          break;
        }
        case 'change': {
          // 撤销: the events are back where they were; that day comes into view again (it may be in another week or month).
          if (m.phase === 'undone') { for (const r of m.rows) if (!r.blocked) set(r.id, 'settle'); focus(m.rows[0]?.from.date); break; }
          if (m.phase !== 'confirm' && m.phase !== 'done') break;
          for (const r of m.rows) {
            if (r.blocked) continue;
            if (m.phase === 'confirm') set(r.id, m.variant === 'cancel' ? 'cancel' : m.variant === 'complete' ? 'complete' : 'adjusting', { note: changeNote(r) });
            else if (m.variant !== 'cancel') {
              const moved = !!r.to && r.to.date !== r.from.date;
              set(r.id, m.variant === 'complete' ? 'selected' : 'settle', { note: changeNote(r), isNew: moved });
              if (moved) marks.ghosts.push({ date: r.from.date, title: r.title, category: r.category ?? null });
            }
          }
          const first = m.rows[0];
          if (m.phase === 'confirm' && m.rows.length === 1 && (m.variant === 'complete' || m.variant === 'cancel')) { marks.card = first.id; marks.preview = m.variant; }
          focus(m.phase === 'done' && first?.to ? first.to.date : first?.from.date);
          break;
        }
        case 'result': case 'pick': {
          const ids = m.kind === 'result' ? m.rows.map(r => r.id) : m.tasks.map(t => t.id);
          for (const id of ids) if (!m.picked || m.picked === id) set(id, m.picked === id ? 'selected' : 'preselected');
          focus(hostTask(m.picked || ids[0])?.date);
          break;
        }
        case 'supplement':
          if (m.phase === 'done') {
            const subs = m.items.filter(i => i.kind === 'subtask').length;
            set(m.taskId, 'selected', { note: subs ? `＋子事项 ${subs}` : `＋资料 ${m.items.length}` });
            marks.card = m.taskId;
            marks.cardNew = m.items.filter(i => i.kind === 'subtask').map(i => i.itemId);
            focus(hostTask(m.taskId)?.date);
          }
          break;
        case 'slots': if (m.phase === 'open') { marks.days[m.date] = 'preselected'; focus(m.date); } break;
        case 'reminder': if (m.task?.id && m.phase !== 'undone') set(m.task.id, 'selected'); break;
        default: break;
      }
    }
    return marks;
  }
  function pushMarks(msgs) {
    const marks = S.trayOn && !dayMode() ? trayMarks(msgs) : null, key = JSON.stringify(marks);
    if (key === S.marksKey) return;
    S.marksKey = key;
    Host.setMarks?.(marks);
  }

  function renderTray() {
    if (!S.built) return;
    const msgs = S.trayOn ? S.msgs.slice(S.round).filter(msg => msg.role === 'ata' && !msg.proactive && !msg.fromBar) : [];
    const busy = S.trayOn && S.busy && !msgs.length;
    pushMarks(msgs);
    S.trayAsk = null;
    let view = null;
    // While the answer is on its way the tray shows only the dots.
    if (busy) view = { text: '…', warn: '', actions: [], chips: [] };
    else if (msgs.length) {
      const drafts = msgs.filter(msg => msg.card?.kind === 'draft' && hostCard(msg.card.cardId)?.formalWriteStatus === 'pending_confirmation');
      if (drafts.length > 1) {
        // 全部确认 confirms all of them or none: a draft still missing its length would be refused (and open its editor) while the
        // others went in, so then the drafts are finished one by one in the panel first.
        const titles = drafts.map(msg => `「${draftInfo(hostCard(msg.card.cardId)).title}」`).join('、');
        const unfinished = drafts.filter(msg => !Number.isFinite(hostCard(msg.card.cardId)?.fields.duration));
        const panel = { label: '打开对话面板', style: unfinished.length ? 'primary' : 'secondary', run: () => openPanel({ history: true }) };
        view = unfinished.length
          ? { text: `记下了 ${drafts.length} 件：${titles}`, warn: `其中 ${unfinished.length} 件还没有时长，先在对话面板里补上，再确认加入日程。`, chips: [], actions: [panel] }
          : { text: `记下了 ${drafts.length} 件，确认后才会进日程：${titles}`, warn: '', chips: [], actions: [{ label: '全部确认加入日程', style: 'primary', run: () => drafts.forEach(msg => confirmDraftCard(msg, msg.card)) }, panel] };
      } else {
        const main = [...msgs].reverse().find(msg => msg.card || msg.extraction) || msgs.at(-1);
        view = trayLine(main);
        if (main.card?.kind === 'ask' && main.card.mode === 'draft' && !main.card.outcome) S.trayAsk = { msg: main, m: main.card };
      }
    }
    // Rebuilt only when what it shows changed, so a page re-render does not pull the pointer or focus off a button.
    const key = view && JSON.stringify([busy, view.text, view.warn, view.actions.map(a => [a.label, a.style]), view.chips.map(c => [c.label, c.pressed, c.disabled])]);
    if (key === S.trayKey) return;
    S.trayKey = key;
    const focused = ui.tray.contains(document.activeElement) || ui.chips.contains(document.activeElement) ? document.activeElement.dataset?.chAct || '' : null;
    ui.tray.replaceChildren();
    ui.chips.replaceChildren();
    ui.tray.hidden = !view;
    ui.chips.hidden = !view?.chips.length;
    if (!view) return;
    if (busy) ui.tray.dataset.busy = 'true'; else delete ui.tray.dataset.busy;
    const text = h('p', 'ch-tray__text', view.text);
    if (view.warn) text.append(h('span', 'ch-tray__warn', view.warn));
    ui.tray.append(text);
    if (view.actions.length) {
      const acts = h('div', 'ch-tray__acts');
      for (const a of view.actions) acts.append(button2(a.style, a.label, () => a.run()));
      ui.tray.append(acts);
    }
    ui.tray.append(button('ch-tray__x', '收起这条回复', icon('icon-close-sm', 12)));
    if (view.chips.length) {
      for (const c of view.chips) {
        const chip = h('button', 'ch-btn--option', c.label, { type: 'button', 'data-ch-act': c.label });
        if (c.disabled) chip.disabled = true;
        if (c.pressed !== undefined) chip.setAttribute('aria-pressed', String(!!c.pressed));
        chip.addEventListener('click', () => c.run());
        ui.chips.append(chip);
      }
    }
    if (focused !== null) ([...ui.tray.querySelectorAll('[data-ch-act]'), ...ui.chips.querySelectorAll('[data-ch-act]')].find(el => el.dataset.chAct === focused && !el.disabled) || ui.input).focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------------------------------
  // following the notebook: selection, drafts moved on the timeline, account switches, reminders
  // ---------------------------------------------------------------------------------------
  const draftSig = c => (c ? [c.formalWriteStatus, c.taskId, c.fields.title, c.fields.date, c.fields.endDate, c.fields.start, c.fields.duration, c.fields.durationEstimated, c.fields.point, c.fields.category, c.fields.needsReview].join('|') : 'gone');
  function syncDrafts(snap) {
    for (const msg of S.msgs) {
      const m = msg.card;
      if (!m || !(m.kind === 'draft' || (m.kind === 'ask' && m.mode === 'draft'))) continue;
      const c = snap.cards.find(card => card.id === m.cardId), sig = draftSig(c);
      if (sig === m.sig) continue;
      m.sig = sig;
      if (m.kind === 'draft') { refreshMsg(msg); continue; }
      const live = c && c.formalWriteStatus === 'pending_confirmation';
      if (!live) { if (!m.outcome) m.outcome = 'time'; refreshMsg(msg); continue; }
      if (m.date !== c.fields.date) {
        m.date = c.fields.date;
        m.viewLeft = undefined;
        if (c.fields.start !== null) m.pick = { start: c.fields.start, end: c.fields.start + c.fields.duration, duration: c.fields.duration };
        refreshMsg(msg);
        continue;
      }
      if (c.fields.start === null) continue;
      const pick = { start: c.fields.start, end: c.fields.start + c.fields.duration, duration: c.fields.duration };
      if (m.pick && pick.start === m.pick.start && pick.end === m.pick.end) continue;
      if (msg.slider?.dragging) continue;
      m.pick = pick;
      if (widenFor(m, pick) || m.outcome || !msg.slider) { refreshMsg(msg); continue; }
      msg.slider.set(pick);
    }
  }

  function resetConversation(snap) {
    stopVoice(true);
    closeMenu({ restore: false });
    if (S.open) closePanel({ focus: null });
    closeTray();
    S.msgs.length = 0;
    // What the rules made of the last sentence belongs to the conversation that is gone, not to the next account's.
    S.trace = null;
    modelDiagnostics.length = 0;
    S.flow = Flow.session();
    ui.msgs.replaceChildren();
    S.selectionEl = null;
    S.selectionIdsKey = '';
    S.stick = false;
    clearTimePreview();
    S.lastTs = null;
    S.focusTaskId = null;
    S.focusDraftId = null;
    S.draftId = '';
    S.lastText = '';
    S.seenDue.clear();
    S.busy = false;
    S.voiceUsed = false;
    ui.input.value = '';
    for (const url of S.urls) URL.revokeObjectURL(url);
    S.urls.clear();
    S.attachments = [];
    renderAttachments();
    ui.toggle.dataset.unread = 'false';
    S.scope = snap.scope;
    S.selKey = '';
    startDueTimer();
  }

  function onHostChange() {
    if (!Host.wide()) {
      if (!S.built) return;
      const snap = Host.snapshot();
      S.snap = snap;
      if (snap.scope !== S.scope) resetConversation(snap);
      stopVoice(true);
      if (S.open) closePanel({ focus: null });
      closeTray();
      return;
    }
    if (!S.built) { build(); return; }
    const snap = Host.snapshot();
    if (snap.scope !== S.scope) resetConversation(snap);
    S.snap = snap;
    syncSelection(snap);
    syncDrafts(snap);
    // Going to the day view puts the tray away (the day view answers in the panel); otherwise it follows the notebook.
    if (S.trayOn) { if (dayMode()) closeTray(); else queueTray(); }
  }

  // One 60 s timer, cleared on account switch: a card when an event is about to end.
  function startDueTimer() {
    clearInterval(S.dueTimer);
    S.dueTimer = setInterval(checkDue, 60000);
  }
  function checkDue() {
    if (!S.built || !Host.wide()) return;
    const snap = S.snap = Host.snapshot();
    if (snap.scope !== S.scope) { resetConversation(snap); return; }
    if (!snap.reminders.enabled || !window.ATAReminders) return;
    const now = new Date(snap.now);
    for (const item of window.ATAReminders.upcoming(snap.tasks, now, 5)) {
      if (item.kind !== 'end' || S.seenDue.has(item.key)) continue;
      S.seenDue.add(item.key);
      const task = snap.tasks.find(t => t.id === item.id);
      if (task) announceDue(task, item, snap, now);
    }
  }
  function announceDue(task, item, snap, now) {
    const end = task.start + task.duration;
    const next = snap.tasks.filter(t => t.date === task.date && Chat.hasTime(t) && !Chat.isMulti(t) && t.start >= end && t.status !== 'completed').sort((a, b) => a.start - b.start)[0];
    const extend = minutes => async () => {
      S.busy = true;
      try { const cx = context(S.snap = Host.snapshot()); const t = cx.tasks.find(x => x.id === task.id); if (!t) { say('这件事已经不在日程里了。'); return; } runPlan(Chat.planExtendChange(t, minutes, cx, { method: 'text', text: `延长 ${minutes} 分钟` }, { voice: false, direct: true })); }
      finally { S.busy = false; }
    };
    S.focusTaskId = task.id;
    say(`${Chat.clock(now.getHours() * 60 + now.getMinutes())} · ${short(task)}快结束了：`, {
      proactive: true,
      card: {
        kind: 'due', title: short(task), minutes: item.minutes, ask: `要延长吗？${next ? `${Chat.clock(next.start)} 还有「${short(next)}」。` : ''}`,
        options: [{ label: '延长 15 分钟', run: extend(15) }, { label: '延长 30 分钟', run: extend(30) }, { label: '按时结束', run: () => say('好，按时结束。到点不会自动标成完成，需要的话在日程里点一下。') }]
      }
    });
  }

  // ---------------------------------------------------------------------------------------
  // start
  // ---------------------------------------------------------------------------------------
  Host.onChange(onHostChange);
  let wasWide = document.documentElement.classList.contains('workspace-wide');
  new MutationObserver(() => {
    const wide = document.documentElement.classList.contains('workspace-wide');
    if (wide !== wasWide) { wasWide = wide; onHostChange(); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  onHostChange();

  // ---------------------------------------------------------------------------------------
  // the desktop bar's way in (desktop-chat-bridge.js)
  // ---------------------------------------------------------------------------------------
  // The Mac app's bar has no input in this page. It hands over one sentence at a time and takes the messages it made: the sentence is
  // answered like a typed one (the same intent rules, the same cards, the same history) without opening the panel. Nothing above
  // changes how `send` works; whatever `respond` comes to ask of a model is behind this entry too.
  window.ATAChatEntry = Object.freeze({
    // `entry` (bar | task | reminder) says which door the sentence came through: the local rules do not need it, an engine behind
    // `respond` may.
    //  `draft` is the card id of the pending draft the bar has up: what the sentence is about unless it names another event.
    async run(text, { method = 'text', entry = 'bar', draft = '' } = {}) {
      const words = String(text ?? '').trim();
      if (!words || S.busy) return null;
      if (!S.built) build();
      S.lastText = words;
      pushUser({ text: words, source: method === 'voice' ? { kind: 'voice', label: '语音' } : null, attachments: [] });
      const before = S.msgs.length;
      S.entry = entry;
      S.draftId = typeof draft === 'string' ? draft : '';
      try { await respond(words, method); } finally { S.entry = ''; S.draftId = ''; }
      return S.msgs.slice(before);
    },
    // What the rules made of the last sentence (the intent they read, the target they found), for the bar's bad-case feedback.
    trace() { return S.trace ? JSON.parse(JSON.stringify(S.trace)) : null; },
    shadow() { return JSON.parse(JSON.stringify(modelDiagnostics)); }
  });

})();
