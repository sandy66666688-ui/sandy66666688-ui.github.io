(() => {
  'use strict';

  const Core = window.ATACore;
  const Chat = window.ATAChatCore;
  const Flow = window.ATAChatFlow;
  const clock = new Date(2026, 9, 13, 15, 15);
  const today = Core.dateKey(clock);
  const session = Flow.session();
  const frame = document.getElementById('desktop-app');
  const viewport = document.getElementById('desktop-viewport');
  const devices = document.getElementById('devices');
  const zoom = document.getElementById('device-zoom');
  const phone = document.getElementById('phone-app');
  const messages = [];
  const outsideDemo = [
    document.querySelector('.ata-nav'),
    document.querySelector('.ata-footer'),
    ...[...document.querySelector('.artboard').children].filter(node => node !== devices),
    devices.querySelector('.device-controls'),
  ].filter(Boolean);
  const icons = '../../ios/ATA/Assets.xcassets/';
  const minute = clock.getHours() * 60 + clock.getMinutes();
  let host;
  let screen = 'home';
  let scheduleLevel = 0;
  let scheduleMode = 'timeline';
  let selected = null;
  let slotVisit = null;
  let scheduleOffset = 0;
  let libraryOrigin = 'schedule';
  let displayName = 'O7';
  let textScale = 'standard';
  let round = 0;
  let taskUndo = null;
  let day = today;
  let focusedTask = null;
  let focusedDraft = null;
  let voice = false;
  let sending = false;

  // The mobile progress fixture mirrors ios/ATA/Rules/DebugFixture.swift. The desktop
  // app owns this notebook for both screens and saves it to the iframe's memory.
  function sampleNotebook() {
    let state = Core.createState();
    for (const [text, title, category, status] of [
      ['今天9点晨会，半小时', '晨会', 'work', 'completed'],
      ['今天15点到17点写方案', '写方案', 'life', 'in_progress'],
      ['今天18点去健身，一小时', '去健身', 'health', 'planned'],
      ['明天上午9点晨会，半小时', '晨会', 'work', 'planned']
    ]) {
      const result = Core.capture(state, text, 'text', clock);
      state = Core.updateTask(result.state, result.card.taskId, { title, category, status }, result.state.tasks).state;
    }
    return { ...state, timelineUndo: null, timelineUndoCards: null, timelineUndoCreated: null };
  }

  function bootDemo(state, timestamp) {
    const values = new Map([['ata.notebook.v1', JSON.stringify(state)]]);
    const memory = {
      getItem: key => values.get(String(key)) ?? null,
      setItem: (key, value) => values.set(String(key), String(value)),
      removeItem: key => values.delete(String(key))
    };
    Object.defineProperty(window, 'localStorage', { value: memory });
    window.ATA_ONBOARDING = 'off';
    const RealDate = window.Date;
    window.Date = class PreviewDate extends RealDate {
      constructor(...args) { super(...(args.length ? args : [timestamp])); }
      static now() { return timestamp; }
    };
  }

  async function mountDesktop() {
    const appRoot = new URL('../../', document.baseURI);
    const response = await fetch(new URL('index.html', appRoot));
    if (!response.ok) throw new Error('无法加载 ATA 本地前端。');
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const disabled = new Set([
      'desktop-bridge.js', 'desktop-chat-bridge.js', 'cloud-config.js', 'cloud.js',
      'cloud-ui.js', 'auth-gate.js', 'opening-demo.js', 'onboarding-launch.js'
    ]);
    for (const script of doc.querySelectorAll('script[src]')) {
      if (disabled.has(script.getAttribute('src'))) script.remove();
    }
    const base = doc.createElement('base');
    base.href = appRoot.href;
    const policy = doc.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; form-action 'none';";
    const bootstrap = doc.createElement('script');
    const fixture = JSON.stringify(sampleNotebook()).replaceAll('<', '\\u003c');
    bootstrap.textContent = `(${bootDemo.toString()})(${fixture}, ${clock.getTime()});`;
    const style = doc.createElement('style');
    style.textContent = `
      .local-note { visibility: hidden; }
      html.workspace-wide .timeline-content {
        --minute: calc(.66 * var(--u) * var(--zoom, 1));
      }
      html.workspace-wide #timelineTasks .timeline-task.evc {
        container: ata-event / size;
      }
      @container ata-event (height < 64px) {
        html[data-shell] #timelineTasks .timeline-task.evc .evc__dur { display: none; }
      }
      @container ata-event (height < 48px) {
        html[data-shell] #timelineTasks .timeline-task.evc .evc__time { display: none; }
      }
    `;
    doc.head.prepend(policy, base, bootstrap);
    doc.head.append(style);

    await new Promise((resolve, reject) => {
      frame.onload = () => {
        frame.onload = null;
        host = frame.contentWindow.ATAHost;
        if (host) resolve();
        else reject(new Error('日程界面未能启动。'));
      };
      frame.srcdoc = '<!doctype html>' + doc.documentElement.outerHTML;
    });
    // Prepare both panels before the visitor can switch to them.
    const calendar = frame.contentDocument;
    calendar.getElementById('locateTime')?.click();
    const timeline = calendar.getElementById('timelineScroll');
    const dayGrid = calendar.getElementById('dayGrid');
    if (timeline && dayGrid) timeline.scrollTop = dayGrid.offsetHeight / 3;
    host.onChange(() => {
      if (screen !== 'chat' && document.getElementById('phone-editor-overlay')?.hidden) renderPhone();
    });
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function button(label, onClick, className = 'phone-button') {
    const element = node('button', className, label);
    element.type = 'button';
    element.addEventListener('click', onClick);
    return element;
  }

  function iconImage(icon) {
    const image = node('img');
    image.src = icons + 'icon-' + icon + '.imageset/icon-' + icon + '.svg';
    image.alt = '';
    return image;
  }

  function iconButton(label, icon, onClick, style = '') {
    const element = button('', onClick, 'phone-icon ' + style);
    element.setAttribute('aria-label', label);
    element.append(iconImage(icon));
    return element;
  }

  function switchScreen(next) {
    if (screen === 'schedule' && next !== 'schedule') scheduleOffset = content().scrollTop;
    screen = next;
    renderPhone();
    content().scrollTop = next === 'chat' ? content().scrollHeight : next === 'schedule' ? scheduleOffset : 0;
  }

  const content = () => document.getElementById('phone-content');
  const input = () => document.getElementById('phone-input');
  const span = task => task.start === null ? '待安排' : Core.isPoint(task) ? Core.pointLabel(task) : Chat.span(task.start, task.duration);
  const taskColor = task => ({ life: '#fa914d', health: '#a4dc42', work: '#766be1', learn: '#438ee2', social: '#cc7dba' })[task.category] || '#5ba8a6';
  const revisionOf = (task, snap = host.snapshot()) => snap.entityRevisions.task[task.id];
  const dateText = date => Chat.monthDay(date) + ' ' + Chat.weekday(date);
  const relative = date => Chat.relativeDay(date, today) || Chat.monthDay(date);
  const tasksOn = (tasks, date) => tasks.filter(task => task.date <= date && (task.endDate || task.date) >= date);
  const sorted = tasks => tasks.toSorted((a, b) => (a.start ?? 1440) - (b.start ?? 1440) || a.id.localeCompare(b.id));
  const endOf = task => task.start + (Core.isPoint(task) ? 0 : task.duration);
  const displayStatus = task => task.status === 'completed' ? '✓ 已完成'
    : task.date === today && task.start !== null && task.start <= minute && endOf(task) > minute ? '进行中' : '待开始';
  const openTimed = tasks => sorted(tasks.filter(task => task.status !== 'completed' && task.start !== null && !task.endDate));
  const runningTasks = tasks => openTimed(tasksOn(tasks, today)).filter(task => task.start <= minute && minute < endOf(task));

  function settingsAvatar(className) {
    const avatar = button('', () => switchScreen('settings'), className);
    avatar.setAttribute('aria-label', '设置');
    return avatar;
  }

  function eventDot(category) {
    const dot = node('span', 'phone-dot');
    dot.style.setProperty('--event-color', taskColor({ category }));
    return dot;
  }

  function feedback(text, undo) {
    const line = document.getElementById('phone-feedback');
    line.textContent = text || '';
    clearTimeout(feedback.timer);
    if (text) feedback.timer = setTimeout(() => { line.textContent = ''; }, 4000);
    if (undo) {
      line.append(' ', button('撤销', () => feedback((typeof undo === 'function' ? undo() : host.undo(undo)) ? '已撤销。' : '上一次操作已有变化。')));
    }
  }

  function taskCard(task, kind = 'next', nextTag = '待开始') {
    const card = node('article', 'phone-card phone-' + kind);
    const row = node('div', 'phone-card-head');
    row.append(eventDot(task.category), node('strong', '', task.title),
      node('small', 'phone-tag', kind === 'next' ? nextTag : displayStatus(task)));
    const current = kind === 'progress' || kind === 'pinned';
    const remaining = current ? Math.max(0, endOf(task) - minute) : null;
    if (kind === 'pinned') row.append(node('span', 'phone-duration', '◷ 剩余 ' + Chat.durationText(remaining)));
    else {
      const actions = node('div', 'phone-card-actions');
      actions.append(iconButton('编辑' + task.title, 'edit', () => openEditor(task)));
      if (kind === 'progress') actions.append(iconButton('完成' + task.title, 'done', () => {
        const change = host.applyPatches([{ id: task.id, patch: { status: 'completed' } }], {
          expectedRevisions: { [task.id]: revisionOf(task) }
        });
        feedback(change.error || '完成一件小事，真好。');
      }));
      row.append(actions);
    }
    card.append(row);
    if (kind === 'progress') card.append(node('span', 'phone-duration', '◷ 剩余 ' + Chat.durationText(remaining)));
    if (current) {
      const timeline = node('div', 'phone-time-line');
      const track = node('span', 'phone-track');
      track.style.setProperty('--progress', Math.min(100, Math.max(0, (minute - task.start) / task.duration * 100)) + '%');
      track.append(node('i'));
      const start = node('span', '', Chat.clock(task.start));
      const end = node('span', '', Chat.clock(endOf(task)));
      if (kind === 'progress') {
        start.append(node('small', '', '开始'));
        end.append(node('small', '', '结束'));
      }
      timeline.append(start, track, end);
      card.append(timeline);
    }
    return card;
  }

  // HomeState.swift drives the copy, cards, and shortcut visibility.
  function homeState(tasks) {
    const timed = openTimed(tasksOn(tasks, today));
    const running = runningTasks(tasks);
    const upcoming = timed.find(task => task.start > minute);
    const call = displayName ? displayName + '，' : '';
    if (running.length > 1) return {
      running, lines: [[call, running.length + ' 件事', '同时在进行'], ['辛苦了']], replies: []
    };
    if (running.length) {
      const [task] = running;
      const left = endOf(task) - minute;
      if (left <= 10) return {
        running, next: upcoming, lines: [[task.title + '只剩 ', Chat.durationText(left), '了'], ['要收个尾吗？']],
        replies: ['完成了', '再给我 15 分钟', '明天接着做'], subject: task.id
      };
      return { running, next: upcoming, lines: [[call + task.title + '还有 ', Chat.durationText(left)], ['别着急，慢慢来']], replies: ['…今天还有空吗？', '…还有多久下班？'] };
    }
    if (upcoming) {
      const wait = upcoming.start - minute;
      const hint = wait + ' 分钟后';
      if (wait <= 5) return {
        running, next: upcoming, nextTag: hint,
        lines: [['离' + upcoming.title + '还有 ', wait + ' 分钟'], ['可以准备出发了']], replies: ['…推迟 10 分钟']
      };
      if (wait <= 15) return {
        running, next: upcoming, nextTag: hint,
        lines: [['下午好' + (displayName ? '，' + displayName : '')], ['', hint, '要' + upcoming.title + '了']], replies: ['…推迟 10 分钟']
      };
      return {
        running, next: upcoming, nextTag: Chat.clock(upcoming.start) + ' 开始',
        lines: [['接下来有 ', Chat.durationText(wait).replace(/分$/, '分钟'), '空闲'], ['想做点什么？']], replies: ['…明天下午三点开会']
      };
    }
    const next = openTimed(tasks.filter(task => task.date > today)).sort((a, b) => a.date.localeCompare(b.date))[0];
    const dayTasks = tasksOn(tasks, today);
    const done = dayTasks.length && dayTasks.every(task => task.status === 'completed');
    return {
      running, next, nextTag: next && relative(next.date) + ' ' + Chat.clock(next.start),
      lines: done ? [['今天的事', '都做完啦'], ['辛苦了' + (displayName ? '，' + displayName : '')]]
        : [['今天后面没有安排了'], ['好好歇一会儿']],
      replies: ['…明天下午三点开会']
    };
  }

  function sentence(lines) {
    const greeting = node('p', 'phone-greeting');
    lines.forEach(([before, highlight, after], index) => {
      if (index) greeting.append(node('br'));
      greeting.append(before);
      if (highlight) greeting.append(node('em', '', highlight));
      if (after) greeting.append(after);
    });
    return greeting;
  }

  function renderHome(tasks) {
    const home = node('div', 'phone-home');
    const state = homeState(tasks);
    home.append(settingsAvatar('phone-avatar'), node('span', 'phone-day', dateText(today)), sentence(state.lines));
    if (state.running.length > 1) {
      for (const task of state.running.slice(0, state.running.length > 4 ? 3 : 4)) {
        const card = taskCard(task, selected === task.id ? 'progress' : 'pinned');
        if (selected !== task.id) {
          const expand = button('展开' + task.title, () => { selected = task.id; renderPhone(); }, 'phone-card-hit');
          card.append(expand);
        }
        home.append(card);
      }
      if (state.running.length > 4) home.append(button('还有 ' + (state.running.length - 3) + ' 件进行中', () => {
        day = today;
        scheduleMode = 'list';
        switchScreen('schedule');
      }));
    } else if (state.running[0]) home.append(taskCard(state.running[0], 'progress'));
    if (state.next) home.append(taskCard(state.next, 'next', state.nextTag));
    return home;
  }

  function heading(title) {
    const header = node('div', 'phone-page-title');
    header.append(button('‹ 返回', () => {
      input().blur();
      switchScreen(screen === 'library' ? libraryOrigin : 'home');
    }, 'phone-back'));
    if (title) header.append(node('h2', '', title));
    return header;
  }

  function gesture(element, drag, preview) {
    let origin;
    element.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      origin = { x: event.clientX, y: event.clientY };
      if (preview) element.setPointerCapture(event.pointerId);
    });
    element.addEventListener('pointermove', event => {
      if (origin && preview) preview(event.clientY - origin.y);
    });
    element.addEventListener('pointerup', event => {
      if (!origin) return;
      const dx = event.clientX - origin.x;
      const dy = event.clientY - origin.y;
      origin = null;
      preview?.(0);
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
      drag(dx, dy);
      element.addEventListener('click', click => click.stopImmediatePropagation(), { capture: true, once: true });
    });
    element.addEventListener('pointercancel', () => { origin = null; preview?.(0); });
  }

  function turnDate(direction) {
    if (scheduleLevel === 1) day = Core.addDays(day, direction * 7);
    else {
      const date = new Date(day + 'T12:00');
      const last = new Date(date.getFullYear(), date.getMonth() + direction + 1, 0).getDate();
      date.setMonth(date.getMonth() + direction, Math.min(last, date.getDate()));
      day = Core.dateKey(date);
    }
    selected = null;
    renderPhone();
  }

  function calendarStrip(tasks) {
    const calendar = node('div', 'phone-calendar');
    const [year, month] = day.split('-').map(Number);
    const header = node('div', 'phone-calendar-head');
    header.append(button('‹', () => turnDate(-1), 'phone-back'), node('strong', '', year + '年' + month + '月'),
      button('›', () => turnDate(1), 'phone-back'));
    const grid = node('div', 'phone-calendar-grid');
    for (const weekday of ['一','二','三','四','五','六','日']) grid.append(node('span', 'phone-weekday', weekday));
    const first = day.slice(0, 7) + '-01';
    const start = scheduleLevel === 1 ? day : first;
    const offset = (new Date(start + 'T12:00').getDay() + 6) % 7;
    const cells = scheduleLevel === 1 ? 7 : Math.ceil((new Date(year, month, 0).getDate() + offset) / 7) * 7;
    for (let index = 0; index < cells; index++) {
      const key = Core.addDays(start, index - offset);
      const cell = button('', () => {
        day = key;
        selected = null;
        if (scheduleLevel === 2) scheduleLevel = 1;
        renderPhone();
      }, 'phone-calendar-day');
      cell.setAttribute('aria-label', dateText(key));
      cell.setAttribute('aria-pressed', String(key === day));
      const dots = node('span', 'phone-calendar-dots');
      for (const task of tasksOn(tasks, key).slice(0, 4)) dots.append(eventDot(task.category));
      cell.append(dots, node('span', '', String(Number(key.slice(-2)))));
      grid.append(cell);
    }
    calendar.append(header, grid);
    gesture(calendar, (dx, dy) => {
      if (Math.abs(dx) > Math.abs(dy)) turnDate(dx < 0 ? 1 : -1);
      else changeScheduleLevel(dy > 0 ? 1 : -1);
    });
    return calendar;
  }

  function changeScheduleLevel(delta) {
    scheduleLevel = Math.min(2, Math.max(0, scheduleLevel + delta));
    renderPhone();
  }

  function renderSchedule(tasks) {
    const schedule = node('div', 'phone-schedule');
    schedule.append(scheduleLevel ? calendarStrip(tasks) : settingsAvatar('phone-avatar phone-schedule-avatar'));
    const panel = node('section', 'phone-schedule-panel');
    const handle = button('', () => changeScheduleLevel(scheduleLevel === 2 ? -2 : 1), 'phone-calendar-handle');
    handle.setAttribute('aria-label', ['下拉看本周','下拉看整月，上推收起','上推收起'][scheduleLevel]);
    handle.addEventListener('keydown', event => {
      if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      changeScheduleLevel(event.key === 'ArrowDown' ? 1 : -1);
      document.querySelector('.phone-calendar-handle')?.focus({ preventScroll: true });
    });
    gesture(handle, (_dx, dy) => changeScheduleLevel(dy > 0 ? 1 : -1), dy => {
      const drag = scheduleLevel === 0 && dy < 0 || scheduleLevel === 2 && dy > 0 ? dy * .25 : dy;
      panel.style.translate = drag ? '0 ' + drag + 'px' : '';
    });
    const header = node('div', 'phone-schedule-head');
    const title = node('div');
    title.append(node('span', 'phone-day', dateText(day)), node('h2', '', relative(day)));
    const modes = node('div', 'phone-schedule-modes');
    for (const [mode, label] of [['list','列表'], ['timeline','安排']]) {
      const control = button(label, () => { scheduleMode = mode; renderPhone(); }, 'phone-mode');
      control.setAttribute('aria-pressed', String(scheduleMode === mode));
      modes.append(control);
    }
    header.append(title, modes);
    panel.append(handle, header, scheduleMode === 'timeline' ? timeline(tasksOn(tasks, day)) : dayList(tasks));
    schedule.append(panel);
    if (slotVisit) schedule.append(button('回到原位', returnFromSlot, 'phone-pill phone-slot-return'));
    return schedule;
  }

  function timeline(tasks) {
    const root = node('div', 'phone-timeline');
    const timed = sorted(tasks.filter(task => task.start !== null && !task.endDate));
    const slot = slotVisit?.slot.date === day ? slotVisit.slot : null;
    if (!timed.length && !slot) {
      root.append(node('p', 'phone-empty', day === today ? '今天还没有安排，跟 ATA 说一件事吧。' : '这天还没有安排。'));
      return root;
    }
    const points = timed.flatMap(task => [task.start, endOf(task)]);
    if (day === today) points.push(minute);
    if (slot) points.push(slot.start, slot.end);
    const from = Math.floor(Math.min(...points) / 60) * 60;
    const to = Math.min(1440, Math.ceil(Math.max(...points) / 60) * 60);
    function offset(time) { return (22 + (time - from) * .9) / 4.09 + 'cqw'; }
    root.style.height = 'calc(' + offset(to) + ' + 34cqw)';
    for (let time = from; time <= to; time += 60) {
      const label = node('time', '', Chat.clock(time));
      label.style.top = offset(time);
      root.append(label);
    }
    if (day === today) {
      const nowLine = node('div', 'phone-now-line');
      nowLine.style.top = offset(minute);
      root.append(nowLine);
    }
    if (slot) {
      const mark = node('div', 'phone-slot-highlight');
      mark.style.top = offset(slot.start);
      mark.style.height = (slot.end - slot.start) * .9 / 4.09 + 'cqw';
      mark.setAttribute('aria-label', '空档 ' + Chat.span(slot.start, slot.end - slot.start));
      root.append(mark);
      requestAnimationFrame(() => {
        if (!mark.isConnected) return;
        const scroller = content();
        const delta = mark.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        scroller.scrollTop += delta - Math.max(0, (scroller.clientHeight - mark.clientHeight) / 2);
      });
    }
    const ends = [];
    const lanes = timed.map(task => {
      const free = ends.findIndex(end => end <= task.start);
      const lane = free === -1 ? ends.length : free;
      ends[lane] = endOf(task);
      return { task, lane };
    });
    for (const { task, lane } of lanes) {
      const segment = button('', () => { selected = selected === task.id ? null : task.id; renderPhone(); }, 'phone-segment');
      segment.style.top = offset(task.start);
      segment.style.left = 27.5 + lane * Math.min(16, 53 / ends.length) + 'cqw';
      segment.style.height = Math.max(10, (endOf(task) - task.start) * .9) / 4.09 + 'cqw';
      segment.style.setProperty('--event-color', taskColor(task));
      segment.setAttribute('aria-label', task.title + ' ' + span(task));
      segment.setAttribute('aria-pressed', String(selected === task.id));
      root.append(segment);
      if (selected === task.id) {
        const card = taskCard(task, 'selected');
        card.style.top = 'calc(' + offset(task.start) + ' + 4cqw)';
        const time = node('div', 'phone-task-span', span(task));
        card.append(time);
        root.append(card);
      }
    }
    return root;
  }

  function listRow(task, trailing, action) {
    const row = button('', action, 'phone-list-row');
    row.append(eventDot(task.category), node('span', '', task.title), node('small', '', trailing));
    return row;
  }

  function dayList(tasks) {
    const list = node('div', 'phone-day-list');
    const open = tasks.filter(task => task.status !== 'completed');
    const waiting = open.filter(task => task.start === null && !task.endDate);
    const overdue = open.filter(task => Core.isPoint(task) && (task.date < today || task.date === today && task.start <= minute));
    const scheduled = tasksOn(open, day).filter(task => !waiting.includes(task) && !overdue.includes(task));
    const done = tasksOn(tasks, day).filter(task => task.status === 'completed');
    for (const [title, group] of [['待安排',waiting],['已逾期',overdue],['已安排',scheduled],['已完成',done]]) {
      if (!group.length) continue;
      const head = node('div', 'phone-list-group-head', title + ' · ' + group.length);
      if (title === '待安排') head.append(button('全部', () => { libraryOrigin = 'schedule'; switchScreen('library'); }, 'phone-back'));
      list.append(head);
      const rows = node('div', 'phone-list-group');
      for (const task of sorted(group)) rows.append(listRow(task, task.start === null ? '未定时间' : span(task), () => openEditor(task)));
      list.append(rows);
    }
    return list;
  }

  function visitSlot(slot) {
    slotVisit = {
      slot, day, level: scheduleLevel, mode: scheduleMode, selected,
      scroll: screen === 'schedule' ? content().scrollTop : scheduleOffset
    };
    day = slot.date;
    scheduleLevel = 0;
    scheduleMode = 'timeline';
    selected = null;
    switchScreen('schedule');
  }

  function returnFromSlot() {
    const previous = slotVisit;
    slotVisit = null;
    day = previous.day;
    scheduleLevel = previous.level;
    scheduleMode = previous.mode;
    selected = previous.selected;
    switchScreen('schedule');
    content().scrollTop = previous.scroll;
  }

  function sidePage(tasks) {
    const page = node('div', 'phone-secondary-page');
    page.append(heading(screen === 'settings' ? '设置' : '事件库'));
    if (screen === 'library') {
      const list = node('div', 'phone-list-group');
      for (const task of sorted(tasks)) list.append(listRow(task, dateText(task.date) + ' ' + span(task), () => openEditor(task)));
      page.append(list);
    } else {
      const fields = node('div', 'phone-list-group phone-settings-fields');
      const label = node('label', '', '称呼');
      const name = node('input');
      name.value = displayName;
      name.maxLength = 24;
      name.addEventListener('input', () => { displayName = name.value; });
      label.append(name);
      const scale = node('label', '', '字号');
      const picker = node('select');
      for (const [value, title] of [['standard','标准'],['large','大字'],['extraLarge','超大']]) picker.add(new Option(title, value));
      picker.value = textScale;
      picker.addEventListener('change', () => { textScale = picker.value; phone.dataset.scale = textScale; });
      scale.append(picker);
      fields.append(label, scale, button('事件库', () => { libraryOrigin = 'settings'; switchScreen('library'); }, 'phone-back'));
      page.append(fields);
    }
    return page;
  }

  function renderChat(tasks) {
    const chat = node('div', 'phone-chat');
    if (messages.length) chat.append(heading(''));
    for (const task of runningTasks(tasks).slice(0, 3)) chat.append(taskCard(task, 'pinned'));
    if (!messages.length) {
      const task = runningTasks(tasks)[0];
      const lead = displayName ? displayName + '，' : '';
      const lines = task ? [[lead + task.title, '还剩' + Chat.durationText(endOf(task) - minute).replaceAll(' ', '')], ['', '接下来想做什么？']]
        : [[lead + '想记点什么，'], ['', '还是问问今天的安排？']];
      const intro = sentence(lines);
      intro.classList.add('phone-intro');
      intro.addEventListener('click', () => input().blur());
      chat.append(intro);
    }
    for (const message of messages) {
      const group = node('div', 'phone-reply');
      if (message.text) group.append(node('div', 'phone-message' + (message.user ? ' user' : ''), message.text));
      if (message.card) {
        if (message.round < round && !message.expanded) {
          group.append(button(message.summary || '查看这轮的卡片', () => {
            message.expanded = true;
            renderPhone();
          }, 'phone-folded'));
        } else group.append(message.card());
      }
      if (message.actions?.length && message.round === round) {
        const actions = node('div', 'phone-message-actions');
        for (const { label, run, dark } of message.actions) actions.append(button(label, run, 'phone-button' + (dark ? ' primary' : '')));
        group.append(actions);
      }
      chat.append(group);
    }
    return chat;
  }

  function renderPhone() {
    if (!host) return;
    const { tasks } = host.snapshot();
    const previous = content().scrollTop;
    content().classList.toggle('schedule', screen === 'schedule');
    content().replaceChildren(screen === 'home' ? renderHome(tasks)
      : screen === 'schedule' ? renderSchedule(tasks) : screen === 'chat' ? renderChat(tasks) : sidePage(tasks));
    content().scrollTop = previous;
    const state = homeState(tasks);
    const prompts = document.getElementById('phone-prompts');
    const pick = tasks.find(task => task.id === selected);
    prompts.replaceChildren();
    if (pick) prompts.append(button(pick.title + '　×', () => { selected = null; renderPhone(); }, 'phone-pill'));
    else if (screen === 'home' || screen === 'chat' && !messages.length && document.activeElement === input()) {
      const replies = document.activeElement === input() ? ['…接下来什么安排？'] : state.replies;
      for (const label of replies) {
        prompts.append(button(label, () => {
          if (label.startsWith('…')) prefill(label.slice(1));
          else {
            selected = state.subject;
            void submit(({ '再给我 15 分钟':'延长15分钟', '明天接着做':'挪到明天' })[label] || label, 'text', label);
          }
        }, 'phone-pill'));
      }
    }
    const actions = document.getElementById('phone-selection-actions');
    actions.replaceChildren();
    if (pick) {
      const quick = Core.isPoint(pick) && pick.status !== 'completed'
        ? [[pick.point === 'end' ? '延后截止 30 分钟' : '推迟提醒 30 分钟','顺延 30 分钟'], ['标为完成'], ['取消提醒']]
        : [['顺延 30 分钟'],['标为完成'],['取消这件事']];
      for (const [label, meaning] of quick) actions.append(button(label, () => submit(meaning || label, 'text', label), 'phone-pill'));
    }
    actions.hidden = !pick;
    const calendar = document.getElementById('phone-calendar');
    const toChat = screen === 'schedule';
    calendar.replaceChildren(iconImage(toChat ? 'ata' : 'calendar'), document.createTextNode(toChat ? '对话' : '日程'));
    calendar.dataset.toChat = String(toChat);
    calendar.hidden = document.activeElement === input() || phone.dataset.listening === 'true';
    document.querySelector('.phone-bottom').hidden = ['library','settings'].includes(screen);
    document.querySelector('.phone-shortcuts').classList.toggle('is-listening', phone.dataset.listening === 'true');
    input().placeholder = pick ? '对这件事说点什么，例如：延长半小时' : '新建todo、改时间、问安排…';
  }

  function prefill(text) {
    input().value = text;
    setVoiceMode(false);
    input().focus({ preventScroll: true });
    document.getElementById('phone-send').disabled = !text.trim();
  }

  function setVoiceMode(enabled) {
    voice = enabled;
    document.getElementById('phone-entry').hidden = enabled;
    document.getElementById('phone-voice').hidden = !enabled;
    if (enabled) input().blur();
  }

  function mountVoice() {
    const bar = document.getElementById('phone-voice');
    const hold = document.getElementById('phone-hold');
    const label = hold.querySelector('span');
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    let current = null;
    function visual(listening, cancel = false) {
      phone.dataset.listening = String(listening);
      label.textContent = !listening ? '按住 说话' : cancel ? '松开 取消' : '松开 发送';
      renderPhone();
    }
    function start(event) {
      if (current) return;
      if (!Speech) { feedback('当前浏览器不支持语音识别，可以切换键盘输入。'); return; }
      const recognition = new Speech();
      recognition.lang = 'zh-CN';
      recognition.interimResults = true;
      recognition.continuous = true;
      const attempt = { recognition, y: event.clientY, text: '', released: false, cancelled: false };
      current = attempt;
      recognition.onresult = result => {
        attempt.text = Array.from(result.results).map(item => item[0].transcript).join('');
      };
      recognition.onerror = result => {
        if (current !== attempt) return;
        current = null;
        visual(false);
        if (!attempt.cancelled && result.error !== 'aborted') feedback('语音识别暂时不可用，可以切换键盘输入。');
      };
      recognition.onend = () => {
        if (current !== attempt) return;
        current = null;
        visual(false);
        if (attempt.released && !attempt.cancelled && attempt.text.trim()) void submit(attempt.text, 'voice');
      };
      try { recognition.start(); visual(true); }
      catch { current = null; visual(false); feedback('暂时无法启动语音识别。'); }
    }
    function finish(event) {
      if (!current) return;
      current.released = true;
      current.cancelled = event.type === 'pointercancel' || event.clientY - current.y < -60;
      if (current.cancelled) current.recognition.abort();
      else current.recognition.stop();
      visual(false);
    }
    hold.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      hold.setPointerCapture(event.pointerId);
      start(event);
    });
    hold.addEventListener('pointermove', event => {
      if (current && !current.released) visual(true, event.clientY - current.y < -60);
    });
    hold.addEventListener('pointerup', finish);
    hold.addEventListener('pointercancel', finish);
    hold.addEventListener('keydown', event => {
      if (event.code === 'Space' && !event.repeat) { event.preventDefault(); start({ clientY: 0 }); }
    });
    hold.addEventListener('keyup', event => {
      if (event.code === 'Space') { event.preventDefault(); finish({ clientY: 0 }); }
    });
    bar.append(iconButton('换成键盘', 'keyboard', () => {
      if (current) finish({ type: 'pointercancel' });
      setVoiceMode(false);
      input().focus({ preventScroll: true });
    }));
  }

  function mountPhone() {
    phone.innerHTML = `
      <div class="phone-status" aria-hidden="true"><span>09:41</span><i></i><img src="assets/phone-status.webp" alt=""></div>
      <div class="phone-content" id="phone-content"></div>
      <div class="phone-bottom">
        <div class="phone-shortcuts">
          <div class="phone-suggestions" id="phone-prompts"></div>
          <button type="button" class="phone-button primary" id="phone-calendar">日程</button>
        </div>
        <div class="phone-selection-actions" id="phone-selection-actions"></div>
        <form class="phone-entry" id="phone-entry">
          <textarea id="phone-input" rows="1" maxlength="500" aria-label="输入日程指令" placeholder="新建todo、改时间、问安排…" autocomplete="off"></textarea>
        </form>
        <div class="phone-entry phone-voice" id="phone-voice" hidden>
          <button type="button" id="phone-hold"><span>按住 说话</span></button>
        </div>
      </div>
      <div class="phone-home-indicator" aria-hidden="true"></div>
      <p class="phone-feedback" id="phone-feedback" aria-live="polite"></p>
      <div id="phone-editor-overlay" class="phone-editor-overlay" hidden>
        <form class="phone-sheet" id="phone-editor" aria-label="编辑事件"></form>
      </div>`;
    const entry = document.getElementById('phone-entry');
    entry.prepend(iconButton('添加图片或文件', 'plus', () => {}));
    entry.append(iconButton('语音输入', 'mic', () => setVoiceMode(true)));
    const send = iconButton('发送', 'send', () => {});
    send.id = 'phone-send';
    send.type = 'submit';
    send.disabled = true;
    entry.append(send);
    entry.addEventListener('submit', event => { event.preventDefault(); void submit(input().value); });
    input().addEventListener('input', () => {
      send.disabled = !input().value.trim();
      input().rows = Math.min(4, Math.max(1, input().value.split('\n').length));
    });
    input().addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      void submit(input().value);
    });
    input().addEventListener('focus', () => {
      if (screen === 'home') switchScreen('chat');
      else renderPhone();
    });
    input().addEventListener('blur', () => {
      requestAnimationFrame(() => {
        if (screen === 'chat' && !messages.length && document.activeElement !== input()) switchScreen('home');
        else renderPhone();
      });
    });
    document.getElementById('phone-calendar').addEventListener('click', () => {
      const toChat = screen === 'schedule';
      selected = null;
      if (!toChat) day = today;
      switchScreen(toChat ? (messages.length ? 'chat' : 'home') : 'schedule');
    });
    mountVoice();
    phone.removeAttribute('aria-busy');
    renderPhone();
  }

  function datePopover(chosen, select) {
    const popover = node('div', 'phone-picker phone-date-picker');
    popover.setAttribute('aria-label', '选择日期');
    const header = node('div', 'phone-picker-head');
    const grid = node('div', 'phone-picker-grid');
    popover.append(header, grid);
    let [year, month] = chosen.split('-').map(Number);

    function move(direction) {
      const next = new Date(year, month - 1 + direction, 1, 12);
      year = next.getFullYear();
      month = next.getMonth() + 1;
      render();
    }

    function render() {
      const previous = button('‹', () => move(-1), 'phone-picker-arrow');
      previous.setAttribute('aria-label', '上个月');
      const next = button('›', () => move(1), 'phone-picker-arrow');
      next.setAttribute('aria-label', '下个月');
      header.replaceChildren(node('strong', '', year + '年' + month + '月'), previous, next);
      grid.replaceChildren(...['一','二','三','四','五','六','日'].map(day => node('span','phone-weekday',day)));
      const first = Core.dateKey(new Date(year, month - 1, 1, 12));
      const offset = (new Date(year, month - 1, 1, 12).getDay() + 6) % 7;
      const count = Math.ceil((offset + new Date(year, month, 0).getDate()) / 7) * 7;
      const tasks = host.snapshot().tasks;
      for (let index = 0; index < count; index++) {
        const key = Core.addDays(first, index - offset);
        const cell = button('', () => select(key), 'phone-picker-cell');
        const busy = tasksOn(tasks, key).length > 0 && key.slice(0, 7) === first.slice(0, 7);
        cell.setAttribute('aria-label', dateText(key) + (busy ? '，有安排' : ''));
        cell.setAttribute('aria-pressed', String(chosen === key));
        cell.classList.toggle('outside-month', key.slice(0, 7) !== first.slice(0, 7));
        cell.append(node('span', '', key.slice(-2)), node('i', busy ? 'busy' : ''));
        grid.append(cell);
      }
    }
    render();
    return popover;
  }

  function timePopover(initialStart, initialEnd, update, clear) {
    const popover = node('div', 'phone-picker phone-time-picker');
    popover.setAttribute('aria-label', '选择开始和结束时间');
    const header = node('div', 'phone-time-sides');
    const wheels = node('div', 'phone-time-wheels');
    let start = Math.min(1420, initialStart ?? 540);
    let end = Math.min(1435, initialEnd ?? start + 60);
    let side = 'start';
    popover.append(header, wheels, button('不定时间', clear, 'phone-back phone-clear-time'));
    update(start, end);

    function selectTime(value) {
      if (side === 'start') {
        const length = Math.max(15, end - start);
        start = Math.min(1420, value);
        end = Math.min(1435, start + length);
      } else end = Math.min(1435, Math.max(start + 15, value));
      update(start, end);
      updateHeader();
    }

    function updateHeader() {
      header.replaceChildren(...[['start','开始',start],['end','结束',end]].map(([which, name, minute]) => {
        const control = button('', () => { side = which; draw(); }, 'phone-time-side');
        control.setAttribute('aria-pressed', String(side === which));
        control.append(node('span','',name), node('strong','',Chat.clock(minute)));
        return control;
      }));
    }

    function wheel(label, values, chosen, select) {
      const column = node('div', 'phone-wheel');
      column.tabIndex = 0;
      column.setAttribute('role', 'spinbutton');
      column.setAttribute('aria-label', label);
      column.setAttribute('aria-valuemin', String(values[0]));
      column.setAttribute('aria-valuemax', String(values.at(-1)));
      let index = values.indexOf(chosen);
      if (index < 0) index = 0;
      const rows = values.map(value => node('div', 'phone-wheel-value', String(value).padStart(2, '0')));
      column.append(...rows);
      function paint(index) {
        rows.forEach((row, position) => { row.dataset.distance = String(Math.min(2, Math.abs(position - index))); });
        column.setAttribute('aria-valuenow', String(values[index]));
      }
      const rowHeight = () => rows[0].getBoundingClientRect().height;
      function set(next) {
        const target = Math.min(values.length - 1, Math.max(0, next));
        if (target === index) return;
        index = target;
        paint(index);
        select(values[index]);
      }
      paint(index);
      requestAnimationFrame(() => { if (column.isConnected) column.scrollTop = index * rowHeight(); });
      column.addEventListener('scroll', () => { const height = rowHeight(); if (height) set(Math.round(column.scrollTop / height)); });
      column.addEventListener('keydown', event => {
        if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        set(index + (event.key === 'ArrowDown' ? 1 : -1));
        column.scrollTop = index * rowHeight();
      });
      rows.forEach((row, position) => row.addEventListener('click', () => {
        set(position);
        column.scrollTop = index * rowHeight();
      }));
      return column;
    }

    function draw() {
      const value = side === 'start' ? start : end;
      updateHeader();
      wheels.replaceChildren(
        wheel('小时', Array.from({length: 24}, (_, hour) => hour), Math.floor(value / 60),
          hour => selectTime(hour * 60 + (side === 'start' ? start : end) % 60)),
        node('span', '', ':'),
        wheel('分钟', Array.from({length: 12}, (_, i) => i * 5), Math.floor(value % 60 / 5) * 5,
          minutes => selectTime(Math.floor((side === 'start' ? start : end) / 60) * 60 + minutes))
      );
    }

    draw();
    return popover;
  }

  function openEditor(task, draft) {
    const overlay = document.getElementById('phone-editor-overlay');
    const editor = document.getElementById('phone-editor');
    const fields = task || draft.fields;
    const title = node('input');
    title.setAttribute('aria-label', '事项名称');
    title.maxLength = 120;
    title.value = fields.title;
    let editorDate = fields.date || today;
    let editorStart = fields.start ?? null;
    let editorEnd = Number.isFinite(fields.start) && fields.duration ? Math.min(fields.start + fields.duration, 1440) : null;
    let picker;
    const category = node('select');
    category.setAttribute('aria-label', '选择分类');
    for (const { id, label } of Core.categories) category.add(new Option(label, id));
    category.value = fields.category || 'other';
    const header = node('div', 'phone-editor-title');
    const dot = eventDot(category.value);
    header.append(dot, title, node('small', 'phone-tag', task ? displayStatus(task) : '草稿'));
    function colorCategory() {
      const color = taskColor({ category: category.value });
      dot.style.setProperty('--event-color', color);
      category.style.backgroundColor = color;
    }
    colorCategory();
    category.addEventListener('change', colorCategory);
    const dateLabel = node('div', 'phone-editor-field', '日期：');
    const timeLabel = node('div', 'phone-editor-field', '时刻：');
    const categoryLabel = node('div', 'phone-editor-field', '分类：');
    categoryLabel.append(category);
    function closePicker() {
      picker?.remove();
      picker = null;
    }
    function attachPicker(field, element) {
      const overlayRect = overlay.getBoundingClientRect();
      const fieldRect = field.getBoundingClientRect();
      picker = element;
      element.style.top = Math.max(0, fieldRect.bottom - overlayRect.top + 10) + 'px';
      overlay.append(element);
    }
    const dateButton = button(dateText(editorDate), () => {
      if (picker?.matches('.phone-date-picker')) { closePicker(); return; }
      closePicker();
      attachPicker(dateLabel, datePopover(editorDate, value => {
        editorDate = value;
        dateButton.textContent = dateText(value);
        closePicker();
        dateButton.focus({ preventScroll: true });
      }));
    }, 'phone-editor-value');
    dateButton.setAttribute('aria-label', '选日期');
    dateLabel.append(dateButton);
    const editorTime = () => editorStart === null ? '未定' : Chat.clock(editorStart) + (editorEnd === null ? ''
      : ' - ' + Chat.clock(editorEnd) + '　' + Chat.durationText(Math.max(0, editorEnd - editorStart)));
    const timeButton = button(editorTime(), () => {
      if (picker?.matches('.phone-time-picker')) { closePicker(); return; }
      closePicker();
      attachPicker(timeLabel, timePopover(editorStart, editorEnd, (start, end) => {
        editorStart = start;
        editorEnd = end;
        timeButton.textContent = editorTime();
      }, () => {
        editorStart = null;
        editorEnd = null;
        timeButton.textContent = '未定';
        closePicker();
      }));
    }, 'phone-editor-value');
    timeButton.setAttribute('aria-label', '选开始和结束时间');
    timeLabel.append(timeButton);

    const detailList = node('div', 'phone-details');
    const details = (task?.subtasks || []).map(item => ({ ...item }));
    const addDetailRow = detail => {
      const field = node('input');
      field.maxLength = 180;
      field.setAttribute('aria-label', '要点');
      field.placeholder = '要点';
      field.value = detail.title || '';
      field.addEventListener('input', () => { detail.title = field.value; });
      const row = node('div', 'phone-editor-detail', '•');
      row.append(field);
      detailList.append(row);
      return field;
    };
    for (const detail of details) addDetailRow(detail);
    const footer = node('div', 'phone-sheet-actions');
    const error = node('p', 'phone-editor-error');
    error.setAttribute('role', 'status');
    const close = () => { closePicker(); overlay.hidden = true; renderPhone(); };
    const del = iconButton(task ? '删除' : '删除草稿', 'delete', () => {
      if (!task) { host.cancelDraft(draft.id); close(); return; }
      const result = host.deleteTask(task.id, { expectedRevision });
      if (result.error) { error.textContent = result.error; return; }
      close();
      feedback('已删除「' + task.title + '」', () => host.restoreDeleted(result.cardId));
    }, 'ghost');
    const save = iconButton('完成编辑', 'done', () => {}, 'dark');
    save.type = 'submit';
    footer.append(del, save);
    editor.replaceChildren(header, dateLabel, timeLabel, categoryLabel, node('div', 'phone-editor-field', '详情：'), detailList);
    if (task) editor.append(button('+ 添加要点', () => {
      if (details.length >= 20) return;
      const detail = { title: '' };
      details.push(detail);
      addDetailRow(detail).focus({ preventScroll: true });
    }, 'phone-back phone-add-detail'));
    editor.append(error, footer);
    overlay.hidden = false;

    const expectedRevision = task ? revisionOf(task) : host.snapshot().entityRevisions.draft[draft.id];
    const saveChanges = () => {
      const a = editorStart, b = editorEnd;
      if (a !== null && b !== null && b <= a) { error.textContent = '结束要晚于开始。'; return; }
      const patch = {};
      if (title.value.trim() && title.value.trim() !== fields.title) patch.title = title.value.trim();
      if (editorDate !== fields.date) patch.date = editorDate;
      if (a !== fields.start) patch.start = a;
      const duration = a !== null && b !== null ? Math.max(15,b-a) : null;
      if (duration !== null && duration !== fields.duration) {
        patch.duration = duration;
        patch.durationEstimated = false;
      }
      if (category.value !== fields.category) patch.category = category.value;

      if (Object.keys(patch).length) {
        const result = task ? host.applyPatches([{ id: task.id, patch }], { expectedRevisions: { [task.id]: expectedRevision } })
          : host.updateDraft(draft.id, patch, { expectedRevision });
        if (result.error) { error.textContent = result.error; return; }
      }
      if (task) {
        for (const detail of details) {
          const value = detail.title.trim();
          const old = task.subtasks?.find(item => item.id === detail.id);
          if (old?.title === value || !old && !value) continue;
          if (value) {
            const result = host.addSubtask(task.id, value);
            if (result.error) { error.textContent = result.error; return; }
          }
          if (old) host.removeDetail('subtask', task.id, old.id);
        }
      }
      close();
    };
    editor.onsubmit = event => { event.preventDefault(); saveChanges(); };
    overlay.onclick = event => {
      if (picker && !event.composedPath().includes(picker) && event.target !== dateButton && event.target !== timeButton) {
        closePicker();
        return;
      }
      if (event.target === overlay) saveChanges();
    };
  }

  function reply(text, actions, card, summary) {
    messages.push({ text, actions, card, summary, round });
    switchScreen('chat');
  }

  function draftCard(id, original) {
    const draft = host.snapshot().cards.find(item => item.id === id);
    const fields = draft?.fields || original;
    const added = draft?.formalWriteStatus === 'written';
    const discarded = !draft || draft.formalWriteStatus === 'cancelled';
    const card = node('article', 'phone-card phone-draft' + (discarded ? ' discarded' : ''));
    const head = node('div', 'phone-card-head');
    head.append(eventDot(fields.category), node('strong', '', fields.title),
      node('small', 'phone-category', Chat.catLabel(fields.category)),
      node('small', 'phone-tag', added ? '✓ 已加入' : discarded ? '不要了' : '草稿'));
    if (!discarded && !added) {
      const del = iconButton('删除草稿', 'delete', () => { host.cancelDraft(id); renderPhone(); }, 'ghost');
      del.classList.add('trailing');
      head.append(del);
    }
    card.append(head, node('div', 'phone-draft-value', '日期： ' + dateText(fields.date || today)),
      node('div', 'phone-draft-value', '时刻： ' + (fields.start === null ? '未定' : Chat.span(fields.start, fields.duration)) +
        (fields.duration ? '　' + Chat.durationText(fields.duration) : '')));
    if (!discarded) {
      const controls = node('div', 'phone-draft-actions');
      if (added) controls.append(button('在日程中查看', () => { day = fields.date; switchScreen('schedule'); }, 'phone-pill'));
      else controls.append(iconButton('编辑草稿', 'edit', () => openEditor(null, draft)),
        iconButton('加入日程', 'add-schedule', () => {
          const task = host.confirmDraft(id);
          if (!task) return;
          focusedTask = task.id;
          renderPhone();
        }, 'dark'));
      card.append(controls);
    }
    return card;
  }

  function showDrafts(cards) {
    const first = cards[0];
    focusedTask = null;
    focusedDraft = cards.length === 1 ? first.id : null;
    const label = cards.length > 1 ? '帮你记下了 ' + cards.length + ' 件事，看看对不对，确认后就放进日程。'
      : first.fields.start === null ? '先记下来了，想安排在几点？' : '日程生成好啦，看看有没有要调整的？';
    const actions = cards.length > 1 ? [{ label: '全部确认加入日程', dark: true, run: () => {
      for (const card of cards) host.confirmDraft(card.id);
      renderPhone();
    } }] : undefined;
    reply(label, actions, () => {
      const wrapper = node('div', 'phone-draft-group');
      for (const card of cards) wrapper.append(draftCard(card.id, card.fields));
      return wrapper;
    }, cards.map(card => card.fields.title).join('、') + '　草稿');
  }

  function showTimePlan(plan) {
    const actions = plan.showSlot ? [{ label: '显示时段', run: () => visitSlot(plan.showSlot) }] : [];
    const options = (plan.recommendations || []).slice(0, 6);
    reply(plan.say, actions, options.length ? () => {
      const card = node('article', 'phone-card phone-results');
      for (const item of options) {
        const entry = button('', async () => {
          const cx = context();
          const available = Flow.timePlan({
            type: 'place', title: plan.title, date: item.date, duration: item.duration,
            period: [item.start, item.end]
          }, cx);
          if (!available?.recommendations?.length) { reply('这个时段的安排刚刚发生了变化，请重新查看空档后再选择。'); return; }
          const result = await host.submitDraft(plan.title, { drafts: [{
            title: plan.title, date: item.date, start: item.start, duration: item.duration,
            category: null, needsReview: false, notes: ''
          }] });
          if (result.cards?.length) showDrafts(result.cards);
          else reply(result.error || '暂时无法生成草稿。');
        }, 'phone-list-row');
        entry.append(node('span', '', Chat.span(item.start, item.end - item.start)), node('small', '', Chat.durationText(item.end - item.start) + '　›'));
        card.append(entry);
      }
      return card;
    } : undefined, '可用时段');
  }

  function query(intent, cx) {
    const rows = intent.kind === 'next'
      ? Chat.nextQueryRows(cx.tasks, intent, clock).rows
      : Chat.queryRows(cx.tasks, intent, clock);
    if (!rows.length) { reply('没有符合条件的安排。'); return; }
    reply('有 ' + rows.length + ' 件：', [], () => {
      const card = node('article', 'phone-card phone-results');
      for (const task of rows.slice(0, 12)) card.append(listRow(task, dateText(task.date) + ' ' + span(task), () => {
        day = task.date;
        selected = task.id;
        switchScreen('schedule');
      }));
      return card;
    }, rows.map(task => task.title).join('、'));
  }

  function applyChange(change, cx) {
    const ids = change.rows.map(row => row.id);
    const expectedRevisions = Object.fromEntries(ids.map(id => [id, cx.snap.entityRevisions.task[id]]));
    const cancelled = change.variant === 'cancel';
    const result = cancelled ? host.deleteTasks(ids, { expectedRevisions })
      : host.applyPatches(change.patches, { expectedRevisions, continuations: change.continuations });
    if (result.error) { reply(result.error); return false; }
    if (!cancelled && !result.changed) { reply('没有需要改的。'); return false; }
    const restoreId = result.cardId;
    taskUndo = cancelled ? () => host.restoreDeleted(restoreId) : () => host.undo(result.undo);
    const undoCurrent = taskUndo;
    let undone = false;
    reply(change.textDone?.replace(/[：:]$/, '') || (cancelled ? '已取消。' : '已调整。'), [], () => {
      const card = node('article', 'phone-card phone-draft');
      for (const row of change.rows) {
        const title = node('div', 'phone-card-head');
        title.append(eventDot(row.category), node('strong', '', row.title), node('small','phone-tag', undone ? '已撤销' : cancelled ? '已取消' : '已调整'));
        card.append(title);
        if (!undone && row.to && (row.from.start !== row.to.start || row.from.duration !== row.to.duration)) {
          card.append(node('div', 'phone-draft-value', '时刻： ' + Chat.span(row.from.start, row.from.duration) + ' → ' + Chat.span(row.to.start, row.to.duration)));
        }
      }
      if (!undone && taskUndo === undoCurrent && (result.undo || restoreId)) {
        const actions = node('div', 'phone-draft-actions');
        actions.append(iconButton('撤销', 'undo', () => {
          undone = Boolean(undoCurrent());
          if (undone) taskUndo = null;
          else feedback('上一次操作已有变化。');
          renderPhone();
        }));
        card.append(actions);
      }
      return card;
    }, change.rows.map(row => row.title).join('、'));
    return true;
  }

  function propose(it, cx, text, method) {
    const target = Chat.planTargets(it, cx, { text, method });
    if (target.pick) {
      let picked = null;
      reply(target.pick.text, [], () => {
        const list = node('div', 'phone-list-group');
        for (const task of target.pick.list) {
          const row = listRow(task, dateText(task.date) + ' ' + span(task), () => {
            const fresh = context();
            const current = [...fresh.tasks, ...fresh.drafts].find(item => item.id === task.id);
            if (!current) { reply('这件事已经不在日程里。'); return; }
            picked = current.id;
            propose({ ...it, task: current, tasks: undefined, matches: [current], by: 'pick' }, fresh, text, method);
          });
          row.disabled = !!picked;
          list.append(row);
        }
        return list;
      }, target.pick.head);
      return;
    }
    if (!target.tasks?.length) { reply(target.say || '请说清楚要改哪一件事。'); return; }
    const [first] = target.tasks;
    if (first.isDraft) {
      const draft = cx.snap.cards.find(card => card.id === first.id);
      if (!draft) { reply('这张草稿已处理。'); return; }
      const plan = Chat.planDraftEdit(it, draft, today);
      if (plan.refuse) reply(plan.refuse);
      else if (plan.cancel) { host.cancelDraft(draft.id); reply('这张草稿不要了。'); }
      else if (plan.edit) {
        const result = host.updateDraft(draft.id, plan.edit);
        if (result.error) reply(result.error);
        else showDrafts([result.card || draft]);
      }
      return;
    }
    focusedDraft = null;
    focusedTask = first.id;
    const plan = Chat.planEdit(it, target.tasks, cx, { text, method });
    if (plan.supplement) {
      const supplement = Chat.parseSupplement(text);
      if (!supplement) { reply('想给这件事加一条什么要点？'); return; }
      for (const item of supplement.subtasks) {
        const result = host.addSubtask(first.id, item);
        if (result.error) { reply(result.error); return; }
      }
      for (const { url } of supplement.links) {
        const result = host.addMaterial(first.id, url);
        if (result.error) { reply(result.error); return; }
      }
      reply(supplement.missing.length ? '请把资料链接发给我。' : '已经补上了。');
      return;
    }
    if (plan.change) applyChange(plan.change, cx);
    else reply(plan.say || '这句话我还不会处理，换个说法试试？');
  }

  function showAvailability(plan, cx) {
    if (!plan.change) {
      showTimePlan(plan);
      return;
    }
    const change = plan.change;
    const id = change.availabilityId;
    if (!id) { applyChange(change, cx); return; }
    reply(change.text, [
      { label: '确认改期', dark: true, run: () => {
        const fresh = context();
        const checked = Flow.availabilityChange(session, id, fresh);
        if (checked.error) { reply(checked.error); return; }
        if (applyChange(checked.change, fresh)) Flow.endAvailability(session, id);
      } },
      { label: '保留原时间', run: () => {
        Flow.endAvailability(session, id);
        reply('好的，保留原时间。');
      } }
    ], change.availabilityRows?.length ? () => {
      const card = node('div','phone-list-group');
      for (const row of change.availabilityRows) card.append(node('div','phone-list-row', row.title + '　' + Chat.clock(row.start)));
      return card;
    } : undefined, change.rows[0].title);
  }

  async function dispatch(it, cx, text, method) {
    const timePlan = Flow.timePlan(it, cx);
    if (timePlan) { showTimePlan(timePlan); return; }
    const availability = Flow.planAvailability(it, cx, { text, method }, session);
    if (availability) { showAvailability(availability, cx); return; }
    if (it.type === 'create') {
      const result = await host.submitDraft(text, { method, localFallback: true, drafts: it.drafts });
      if (result.cards?.length) showDrafts(result.cards);
      else reply(result.error || '暂时无法生成草稿。');
    } else if (it.type === 'query') query(it, cx);
    else if (it.type === 'clarify') reply(it.question, (it.options || []).map(label => ({ label, run: () => submit(label) })));
    else if (it.type === 'keep') reply('好的，这件事保留不动。');
    else if (it.type === 'unsupported') reply(it.kind === 'priority' ? '先做哪件你来定，我帮你看时间就好。' : Chat.unsupportedReply(it));
    else if (it.type === 'help') reply(Chat.helpReply(it));
    else if (it.type === 'chitchat') reply(it.reply || '我在这儿。想记点什么，或者问问今天的安排？');
    else if (it.type === 'undo') {
      reply(taskUndo?.() ? '已撤销。' : '没有可以撤销的上一步。');
      taskUndo = null;
    } else if (it.type === 'empty') return;
    else propose(it, cx, text, method);
  }

  function context() {
    const snap = host.snapshot();
    const task = snap.tasks.find(item => item.id === focusedTask);
    const drafts = snap.cards.filter(card => card.formalWriteStatus === 'pending_confirmation')
      .map(card => ({ ...card.fields, id: card.id, cardId: card.id, isDraft: true }));
    const selection = snap.tasks.find(item => item.id === selected);
    const draft = drafts.find(item => item.id === focusedDraft);
    return { snap, tasks: snap.tasks, drafts, calendar: snap.calendar, now: clock,
      date: selection?.date || today, today, sel: selection ? [selection] : [], focus: draft || task || null };
  }

  async function submit(value, method = 'text', label) {
    const text = value.trim();
    if (!host || !text || sending) return;
    sending = true;
    const cx = context();
    selected = null;
    input().value = '';
    input().rows = 1;
    document.getElementById('phone-send').disabled = true;
    input().blur();
    feedback('');
    round++;
    messages.push({ text: label || text, user: true, round });
    switchScreen('chat');
    try {
      const step = await Flow.understand(text, session, { cx, method, localOnly: true });
      if (step.ask) { reply(step.ask.question); return; }
      if (!step.it) { reply(step.say || step.notice || '请换个说法。'); return; }
      const fresh = { ...context(), sel: cx.sel, date: cx.date };
      const { it } = Flow.settle(step, fresh);
      await dispatch(it, fresh, step.text, method);
      for (const response of it.responses || []) await dispatch(response, context(), step.text, method);
    } catch (error) {
      reply(error.message || '这次操作暂时无法处理。');
    } finally {
      sending = false;
    }
  }

  function resizeDesktop() {
    if (viewport.clientWidth) viewport.style.setProperty('--desktop-scale', viewport.clientWidth / 1197);
  }

  function setZoom(expanded) {
    devices.classList.toggle('is-expanded', expanded);
    document.body.classList.toggle('ata-device-expanded', expanded);
    zoom.textContent = expanded ? '退出放大' : '放大原型';
    zoom.setAttribute('aria-expanded', String(expanded));
    for (const element of outsideDemo) element.inert = expanded;
  }

  new ResizeObserver(resizeDesktop).observe(viewport);
  zoom.addEventListener('click', () => setZoom(!devices.classList.contains('is-expanded')));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && devices.classList.contains('is-expanded')) setZoom(false);
  });
  mountDesktop().then(() => {
    mountPhone();
    window.dispatchEvent(new Event('ata-prototypes-ready'));
    frame.contentDocument.addEventListener('keydown', event => {
      if (event.key === 'Escape' && devices.classList.contains('is-expanded') && !event.defaultPrevented) setZoom(false);
    });
  }).catch(error => {
    const message = document.getElementById('device-load-error');
    message.textContent = error.message || '交互演示未能加载，请刷新页面。';
    message.hidden = false;
  });
})();
