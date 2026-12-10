(function (root, factory) {
  const api = factory(root && root.ATACore ? root.ATACore : (typeof require === 'function' ? require('./core.js') : null), root && root.ATAChatConstraints ? root.ATAChatConstraints : (typeof require === 'function' ? require('./chat-constraints.js') : null), root && root.ATAHelpRetrieval ? root.ATAHelpRetrieval : (typeof require === 'function' ? require('./help-retrieval.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATAChatCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C, Policy, Help) {
  'use strict';
  // Local rules for the chat bar. The model never sees the schedule and nothing here writes it:
  // every function takes plain data and returns a proposal that the caller shows as a card.

  const STEP = 15;
  const copy = Object.freeze({
    version: 'chat-copy-v1',
    unsupportedPriority: '都可以，依你的心情呀～',
    unsupported: '这个我暂时帮不上。想记一件事、问问安排或改个时间，直接告诉我就行。',
    // By the model's reason (form action unsupported): writing for the user, or doing something outside ATA.
    unsupportedWriting: '写东西、查资料我帮不上。要把它记成一件待办，说「记一下：……」就行。',
    unsupportedExternal: '订票、付款这类事我做不了，可以帮你记一件待办提醒自己。',
    greetings: Object.freeze({
      morning: '早上好！',
      noon: '中午好！',
      afternoon: '下午好～',
      evening: '晚上好～'
    })
  });
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  function number(text) {
    if (/^\d+$/.test(text)) return Number(text);
    if (text.includes('十')) {
      const [tens, ones] = text.split('十');
      return (tens ? digits[tens] : 1) * 10 + (ones ? digits[ones] : 0);
    }
    return digits[text];
  }
  const NUM = '\\d+|[零〇一二两三四五六七八九十]+';

  // Minutes in a phrase such as “半小时”, “40 分钟”, “一个半小时”, “一刻钟”; null when none.
  function minutesIn(text) {
    const half = text.match(new RegExp(`(${NUM})个半(?:小时|钟头)`));
    if (half) return number(half[1]) * 60 + 30;
    if (/半个?(?:小时|钟头)/.test(text)) return 30;
    if (/一刻钟/.test(text)) return 15;
    const hours = text.match(new RegExp(`(${NUM})\\s*个?(?:小时|钟头)`));
    const mins = text.match(new RegExp(`(${NUM})\\s*分钟?`));
    if (hours || mins) return (hours ? number(hours[1]) * 60 : 0) + (mins ? number(mins[1]) : 0);
    return null;
  }

  const periods = [
    ['凌晨', 0, 360], ['清晨', 300, 480], ['早上', 360, 540], ['早晨', 360, 540], ['上午', 480, 720],
    ['中午', 660, 840], ['下午', 780, 1080], ['傍晚', 1020, 1140], ['晚上', 1080, 1380], ['晚间', 1080, 1380], ['今晚', 1080, 1380], ['明晚', 1080, 1380]
  ];
  // The part of the day a phrase points at, as [from, to] minutes; null when it names none.
  function periodOf(text) {
    const hit = periods.find(([name]) => text.includes(name));
    return hit ? [hit[1], hit[2]] : null;
  }

  const snap = (minutes, step = STEP, mode = 'round') => Math[mode](minutes / step) * step;

  // A reminder (a start or an end with no length) takes no time, but 10 minutes either side of it stay clear.
  const POINT_MARGIN = 10;
  // Busy spans of one date from timed tasks (finished ones still occupy their time).
  function busy(tasks, date) {
    const spans = tasks
      .filter(t => t.date === date && Number.isFinite(t.start) && t.duration > 0 && t.status !== 'cancelled')
      .map(t => (C.isPoint(t) ? [Math.max(0, t.start - POINT_MARGIN), Math.min(1440, t.start + POINT_MARGIN)] : [t.start, Math.min(1440, t.start + t.duration)]))
      .sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const span of spans) {
      const last = merged[merged.length - 1];
      if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
      else merged.push([...span]);
    }
    return merged;
  }
  // Free spans inside [from, to], at least minLength minutes, as { start, end }.
  function freeSlots(tasks, date, from = 0, to = 1440, minLength = STEP) {
    const result = [];
    let cursor = from;
    for (const [s, e] of busy(tasks, date)) {
      if (e <= cursor) continue;
      if (s >= to) break;
      if (s - cursor >= minLength) result.push({ start: cursor, end: Math.min(s, to) });
      cursor = Math.max(cursor, e);
    }
    if (to - cursor >= minLength) result.push({ start: cursor, end: to });
    return result;
  }

  // Query criteria are data, never write targets. Both clients read fresh local records.
  function queryCriteria(text, now = new Date()) {
    const criteria = {};
    if (/(?:未完成|没完成|没做完|没做|尚未完成|未结束)/.test(text)) criteria.status = 'open';
    else if (/(?:完成了|已完成|做完了|完成的)/.test(text)) criteria.status = 'completed';
    else if (/(?:规划中|待开始|待办|规划的)/.test(text)) criteria.status = 'planned';
    else if (/(?:进行中|正在做)/.test(text)) criteria.status = 'in_progress';
    else if (/(?:已延后|已推迟)/.test(text)) criteria.status = 'postponed';
    else if (/(?:已过期|已超时|错过|逾期)/.test(text)) criteria.status = 'missed';
    else if (/(?:全部|所有|不分状态)/.test(text)) criteria.status = 'all';
    const category = C.categories.find(c => new RegExp(`${c.label}(?:类|类别|分类|的事项|的事情|的事|事项|事情)`).test(text));
    if (category) criteria.category = category.id;
    const range = rangeIn(String(text).replace(/(?=有什么|有哪些|有啥|安排|日程)/, '的'), C.dateKey(now), now);
    const period = range ? [range.from, range.to] : periodOf(text);
    if (period) criteria.period = period;
    return criteria;
  }

  function queryRows(tasks, it, now = new Date()) {
    return tasks.filter(task => {
      if (it.ids && !it.ids.includes(task.id)) return false;
      if (it.status && it.status !== 'all' && (it.status === 'open' ? task.status === 'completed' :
          ['near', 'missed', 'in_progress'].includes(it.status) ? C.taskState(task, now).key !== it.status : (task.status || 'planned') !== it.status)) return false;
      if (it.category && task.category !== it.category) return false;
      if (it.keywords?.length && !it.keywords.every(word => String(task.title).includes(word))) return false;
      if (it.kind === 'range') {
        if (!(task.date <= it.to && (task.endDate || task.date) >= it.from)) return false;
      } else if (it.date && !(task.date === it.date || task.endDate && task.date <= it.date && it.date <= task.endDate)) return false;
      if (!it.period) return true;
      if (task.endDate && task.endDate !== task.date) return true;
      if (!Number.isFinite(task.start)) return false;
      const end = task.start + (task.point || task.durationEstimated ? 0 : task.duration || 0);
      return task.start < it.period[1] && (end > it.period[0] || task.start >= it.period[0]);
    }).sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? 2000) - (b.start ?? 2000));
  }

  function queryLabel(it) {
    const status = { open: '未完成', planned: '规划中', completed: '已完成', in_progress: '进行中', postponed: '已延后', near: '快到时间', missed: '计划时间已过' }[it.status] || '';
    const category = C.categories.find(c => c.id === it.category)?.label || '';
    return [category, status, it.period ? `${clock(it.period[0])}–${clock(it.period[1])}` : '', it.keywords?.join('、') || ''].filter(Boolean).join(' · ');
  }

  function nextQueryRows(tasks, it, now = new Date()) {
    const today = C.dateKey(now), minute = now.getHours() * 60 + now.getMinutes();
    if (it.date && it.date !== today) return { date: it.date, rows: queryRows(tasks, it, now), current: null };
    const pool = queryRows(tasks, { ...it, date: undefined }, now), undone = t => t.status !== 'completed';
    const current = pool.find(t => t.date === today && undone(t) && hasTime(t) && !isMulti(t) && !C.isPoint(t) &&
      t.start <= minute && minute < t.start + t.duration) || null;
    const left = remainingToday(pool, now).tasks.filter(t => t !== current);
    if (left.length) return { date: today, rows: left, current };
    const date = pool.filter(t => undone(t) && t.date > today).map(t => t.date).sort()[0];
    return { date, rows: date ? pool.filter(t => undone(t) && t.date <= date && (t.endDate || t.date) >= date) : [], current };
  }

  function helpReply(it) {
    if (it.answer) return `${it.answer}\n来源：${(it.sources || []).map(source => source.title).join('、')}`;
    if (it.help?.length) return `${it.needsModel ? '我找到几篇相关说明：' : ''}${it.help.slice(0, 3).map(doc => `「${doc.title}」${doc.content}`).join('\n')}`;
    if (it.noMatch) return '暂时没有找到相关说明。可以换个 ATA 功能或操作方式问我。';
    return `${it.unknown ? '这个我答不上来。' : ''}我能帮你处理日程里的事：\n· 记一件事：「明天下午三点和老陈散步，一小时」\n· 问安排和空档：「下午还有空吗？」\n· 改时间、延长、顺延、补充子事项、标为完成、取消\n新建的事先成草稿，语音说的和取消都会先让你确认。`;
  }

  function rangeQuery(text, now) {
    const matches = [...String(text || '').matchAll(/(本周|这周|下周)(?![一二三四五六日天1-7])|本月|这个月/g)];
    const match = matches[0];
    if (!match) return null;
    // Do not silently shorten a mixed range to its first week/month.
    if (matches.length !== 1 || /今天|明天|后天|昨天|前天|周[一二三四五六日天1-7]|星期|\d\s*(?:月|号|日)|\d{4}-\d{2}-\d{2}/.test(text)) return { ambiguous: true };
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (match[0] === '本月' || match[0] === '这个月') {
      const from = C.dateKey(new Date(base.getFullYear(), base.getMonth(), 1));
      const to = C.dateKey(new Date(base.getFullYear(), base.getMonth() + 1, 0));
      return { from, to };
    }
    const mondayOffset = base.getDay() === 0 ? -6 : 1 - base.getDay();
    const fromDate = new Date(base); fromDate.setDate(base.getDate() + mondayOffset + (match[0] === '下周' ? 7 : 0));
    const toDate = new Date(fromDate); toDate.setDate(fromDate.getDate() + 6);
    return { from: C.dateKey(fromDate), to: C.dateKey(toDate) };
  }

  // The window the time slider shows: the free span of the named part of the day that fits
  // the duration (largest first), else the whole named part of the day, else 08:00–22:00.
  function suggestWindow(tasks, date, text, duration = 60) {
    const period = periodOf(text) || [480, 1320];
    const free = freeSlots(tasks, date, period[0], period[1], STEP);
    const fitting = free.filter(s => s.end - s.start >= duration);
    const pool = fitting.length ? fitting : free;
    if (!pool.length) return { start: snap(period[0], 60, 'floor'), end: snap(period[1], 60, 'ceil'), free: false };
    const best = pool.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
    return { start: snap(best.start, 60, 'floor'), end: snap(best.end, 60, 'ceil'), free: true };
  }

  // Slider geometry: the track covers [window.start, window.end]; positions snap to 15 minutes.
  function sliderPick(window, startMinutes, durationMinutes) {
    const span = window.end - window.start;
    const duration = Math.max(STEP, Math.min(span, snap(durationMinutes)));
    const start = Math.max(window.start, Math.min(window.end - duration, snap(startMinutes)));
    return { start, end: start + duration, duration };
  }
  function dragSlider(window, pick, edge, minutes) {
    const at = Math.max(window.start, Math.min(window.end, snap(minutes)));
    if (edge === 'start') { const start = Math.min(at, pick.end - STEP); return { start, end: pick.end, duration: pick.end - start }; }
    if (edge === 'end') { const end = Math.max(at, pick.start + STEP); return { start: pick.start, end, duration: end - pick.start }; }
    return sliderPick(window, at, pick.duration);
  }
  function durationText(minutes) {
    if (!Number.isFinite(minutes)) return '待确认';
    if (minutes % 60 === 0) return `${minutes / 60} 小时`;
    if (minutes > 60) return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
    return `${minutes} 分钟`;
  }

  // Words that are about the command, the clock or the length, never about which event is meant.
  const NOISE = new RegExp([
    `(?:${NUM})\\s*(?:个半)?(?:小时|钟头|分钟?|点半?|点钟|刻钟|个钟)`, '半个?(?:小时|钟头)', '一刻钟',
    '延长|缩短|顺延|推迟|延后|往后|向后|后面的?|之后的?|接下来的?|改到|改成|改为|改在|调到|推到|换到|挪到|挪在|挪|取消|删掉|删除|不去了|不做了|不开了',
    '做完了|完成了|写完了|搞定了|弄完了|标为完成|提醒我?|提前结束|提前|多要|再要|再加|多加|少要|早点结束'
  ].join('|'), 'g');
  const FILLER = /把|将|给|帮我?|请|我|你|它|这个|那个|这件事?|那件事?|的|了|吧|呢|啊|呀|吗|嘛|一下|下午|上午|晚上|中午|早上|明天|今天|后天|点|半|整|再|多|少|都|也|就|还|要|想|得|能|可以|麻烦|先/g;
  // Does the phrase name something (a title), or only say what to do with “it”?
  const namesSomething = text => String(text).replace(NOISE, '').replace(FILLER, '').replace(new RegExp(`[0-9]|(?:${NUM})|[，。！？、,.!?\\s]`, 'g'), '').length >= 2;

  // Which tasks a phrase points at: titles sharing a two-character run with it, best match first.
  function findTasks(tasks, text, date) {
    const grams = new Set();
    for (const part of String(text).replace(NOISE, '|').split(/[，。！？、,.!?\s|]+/)) for (let i = 0; i + 2 <= part.length; i++) grams.add(part.slice(i, i + 2));
    const stop = new Set(['哪天', '什么', '时候', '几点', '那个', '这个', '有没', '没有', '是哪', '一下', '明天', '今天', '后天', '下午', '上午', '晚上', '安排', '日程']);
    return tasks
      .map(task => {
        const title = task.title.replace(/\s/g, '');
        let score = 0;
        for (const gram of grams) if (!stop.has(gram) && title.includes(gram)) score += 1;
        return { task, score: score + (date && task.date === date ? 0.5 : 0) };
      })
      .filter(item => item.score >= 1)
      .sort((a, b) => b.score - a.score || (a.task.date + String(a.task.start)).localeCompare(b.task.date + String(b.task.start)))
      .map(item => item.task);
  }

  // Reads the first clock time of a phrase as minutes, guessing the afternoon for bare 1–6 o'clock.
  function clockIn(text, now = new Date()) {
    const parsed = C.parseInput(text, 'text', now);
    if (parsed.start === null) return null;
    const stated = /凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间|今早|明早|今晚|明晚|\d{1,2}[:：]\d{2}/.test(text);
    let start = parsed.start;
    if (!stated && start >= 60 && start < 420) start += 720;
    return { start, date: /今天|今早|今晚|明天|明早|明晚|后天|周|星期|\d月|\d{4}/.test(text) ? parsed.date : null, duration: parsed.durationEstimated ? null : parsed.duration };
  }

  // “十点的会” names a task by its start time: tasks of that date starting at the clock before the verb.
  function findByClock(tasks, text, date, now) {
    const head = text.split(/改到|挪到|调到|改成|推到|换到|改在|挪在|顺延|往后|向后|推迟|延后|延长|缩短|不去了|取消|删掉/)[0];
    const clock = head && clockIn(head, now);
    if (!clock) return [];
    return tasks.filter(t => t.date === (clock.date || date) && Number.isFinite(t.start) && t.start % 720 === clock.start % 720);
  }

  // “下午2点到5点的” names every timed event starting inside that span. Only the words before the verb
  // count, so “改到3点到4点” stays a new time; a bare later end (“11点到2点”) is read in the afternoon.
  const SPAN = new RegExp(`((?:凌晨|早上|上午|中午|下午|傍晚|晚上)?\\s*(?:${NUM})(?:[:：]\\d{2}|点半?|点钟?)?)\\s*(?:到|至|-|~|—|－)\\s*((?:凌晨|早上|上午|中午|下午|傍晚|晚上)?\\s*(?:${NUM})(?:[:：]\\d{2}|点半?|点钟?))\\s*(?:之间|这段时间|这段)?(?:的|里的|内的|中的)`);
  function rangeIn(text, date, now) {
    const head = String(text).split(/改到|挪到|调到|改成|推到|换到|改在|挪在|顺延|往后|向后|推迟|延后|延长|缩短|提前|不去了|取消|删掉|删除|标为完成/)[0];
    const m = head.match(SPAN);
    if (!m) return null;
    const from = clockIn(m[1], now), to = clockIn(/凌晨|早上|上午|中午|下午|傍晚|晚上/.test(m[2]) || !/凌晨|早上|上午|中午|下午|傍晚|晚上/.test(m[1]) ? m[2] : m[1].match(/凌晨|早上|上午|中午|下午|傍晚|晚上/)[0] + m[2], now);
    if (!from || !to) return null;
    let end = to.start;
    if (end <= from.start && end < 720) end += 720;
    if (end <= from.start) return null;
    const day = /今天|明天|后天|周|星期|\d月/.test(head) ? C.parseInput(head, 'text', now).date : null;
    return { date: day || date, from: from.start, to: Math.min(1440, end) };
  }
  function tasksInRange(tasks, range) {
    return tasks.filter(t => t.date === range.date && hasTime(t) && !isMulti(t) && t.status !== 'completed' && t.start >= range.from && t.start < range.to)
      .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  }


  // ---- Display text. Dates are local calendar keys; nothing here goes through UTC.
  const pad2 = n => String(n).padStart(2, '0');
  const WEEK = '日一二三四五六';
  function localDate(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null;
  }
  const weekday = key => { const d = localDate(key); return d ? `周${WEEK[d.getDay()]}` : ''; };
  const monthDay = key => { const d = localDate(key); return d ? `${d.getMonth() + 1}月${d.getDate()}日` : ''; };
  const clock = minutes => (Number.isFinite(minutes) ? `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}` : '未定');
  // “15:00–16:00” (en dash); an untimed task reads 待安排.
  const span = (start, duration) => (Number.isFinite(start) ? `${clock(start)}–${clock(Math.min(1440, start + duration))}` : '待安排');
  function relativeDay(key, today) {
    const a = localDate(key), b = localDate(today);
    if (!a || !b) return '';
    const diff = Math.round((a - b) / 86400000);
    return { 0: '今天', 1: '明天', 2: '后天', '-1': '昨天' }[diff] || '';
  }
  // “明天 · 10月2日 周五”; a date with no common name reads “10月8日 周四”.
  function dayLabel(key, today) {
    const rel = relativeDay(key, today);
    return `${rel ? `${rel} · ` : ''}${monthDay(key)} ${weekday(key)}`;
  }
  const shortDay = key => `${monthDay(key)} ${weekday(key)}`;
  const DIVIDER_GAP = 10 * 60000;
  // Time divider text for a message sent at ts: 今天 / 昨天 / M月D日 (+ year when it differs) with HH:mm.
  function dividerLabel(ts, nowTs = Date.now()) {
    const d = new Date(ts), now = new Date(nowTs), key = C.dateKey(d);
    const rel = relativeDay(key, C.dateKey(now));
    const day = rel === '今天' || rel === '昨天' ? rel : `${d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}年`}${monthDay(key)}`;
    return `${day} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  const needsDivider = (prevTs, ts) => prevTs === null || prevTs === undefined || ts - prevTs >= DIVIDER_GAP;

  // Shortens “明天下午三点和老陈散步，一小时” to “和老陈散步” for display only; the stored title is never
  // changed, and a sentence with a negation is shown whole so “不要开会” never turns into “开会”.
  const NUMBER = '[零〇一二两三四五六七八九十\\d]+';
  const TIME_WORDS = [
    /\d{4}[-/年]\d{1,2}[-/月]\d{1,2}[日号]?/g, /\d{1,2}月\d{1,2}[日号]?/g,
    /大后天|后天|明天|明早|明晚|今天|今日|今晚|今早|昨天/g,
    /(?:下下|下|本|这)?(?:周|星期)[一二三四五六日天]/g,
    /凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间/g,
    new RegExp(`${NUMBER}(?:[:：]\\d{1,2}|[点时]钟?(?:半|一刻|三刻|${NUMBER}分?)?)(?:\\s*(?:到|至|—|–|-)\\s*${NUMBER}(?:[:：]\\d{1,2}|[点时]钟?(?:半|一刻|三刻|${NUMBER}分?)?))?`, 'g'),
    new RegExp(`${NUMBER}\\s*个半(?:小时|钟头)|半个?(?:小时|钟头)|一刻钟|${NUMBER}\\s*个?(?:小时|钟头)(?:${NUMBER}\\s*分钟?)?|${NUMBER}\\s*分钟`, 'g')
  ];
  // For the native time-answer classifier only. Unlike a display title, an empty
  // remainder stays empty and command verbs are never removed or replaced by the original.
  function timeRemainder(text) {
    let rest = String(text ?? '');
    for (const pattern of TIME_WORDS) rest = rest.replace(pattern, ' ');
    return rest.trim();
  }
  function shortTitle(text) {
    return C.draftText(text).title;
  }

  // The custom-time box: “19:30 到 20:30”, “七点半到八点半”, “8点”. Bare 1–6 o'clock read as afternoon.
  // `window` ({start,end} minutes) settles a bare hour: “7点半到8点半” in an evening window is 19:30.
  function parseRangeText(text, now = new Date(), window = null) {
    const raw = String(text || '').trim();
    if (!raw) return null;
    const parsed = C.parseInput(raw, 'text', now);
    if (parsed.start === null || parsed.start >= 1440 || parsed.needsReview) return null;
    const stated = /凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间|今早|明早|今晚|明晚|\d{1,2}[:：]\d{2}/.test(raw);
    const duration = parsed.durationEstimated ? null : parsed.duration;
    const fits = start => window && start >= window.start && start + (duration ?? C.pointDuration(start)) <= window.end;
    let start = parsed.start;
    if (!stated) {
      if (!fits(start) && start < 720 && fits(start + 720)) start += 720;
      else if (!window && start >= 60 && start < 420) start += 720;
    }
    if (duration !== null && start + duration > 1440) return null;
    return { start, duration, end: duration ? start + duration : null };
  }

  // ---- Schedule rules for batch changes. Pure: they return rows to show and patches to apply.
  const hasTime = t => Number.isFinite(t.start) && t.duration > 0;
  const isMulti = t => !!t.endDate && t.endDate !== t.date;
  // Finished and already-started events stay where they are.
  function isFixed(task, now = new Date()) {
    if (task.status === 'completed' || task.status === 'in_progress') return true;
    return task.date === C.dateKey(now) && Number.isFinite(task.start) && task.start <= now.getHours() * 60 + now.getMinutes();
  }
  const segmentOf = t => ({ date: t.date, start: t.start, duration: t.duration, ...(C.isPoint(t) ? { point: t.point } : {}) });
  const rowOf = (t, to, blocked) => ({ id: t.id, title: t.title, category: t.category, from: segmentOf(t), to: to ? segmentOf(to) : null, ...(blocked ? { blocked } : {}) });
  const planOf = (rows, patches, extra = {}) => ({ rows, patches, moved: rows.filter(r => r.to).length, blocked: rows.filter(r => r.blocked), ...extra });
  function addContinuations(list, source, date, duration) {
    while (duration > 0) {
      const length = Math.min(duration, 1440);
      list.push({ sourceId: source.id, title: source.title, category: source.category, date, start: 0, duration: length,
        ...(source.durationEstimated === true ? { durationEstimated: true } : {}) });
      duration -= length;
      date = C.addDays(date, 1);
    }
  }

  // Lengthens anchor by `minutes` and pushes the events after it only as far as needed. Events that
  // touched stay touching; events with a gap keep at least min(gap, buffer) minutes. Cross-midnight
  // portions are represented by next-day continuations.
  function planExtend(tasks, anchor, minutes, opts = {}) {
    const now = opts.now || new Date(), buffer = opts.buffer === undefined ? 10 : opts.buffer;
    if (!hasTime(anchor) || isMulti(anchor)) return planOf([], [], { error: '这件事没有具体时间，没法延长。' });
    const duration = anchor.duration + minutes;
    if (duration < STEP) return planOf([], [], { error: '时长不能再短了。' });
    const rows = [rowOf(anchor, { date: anchor.date, start: anchor.start, duration: Math.min(duration, 1440 - anchor.start) })];
    const patches = [{ id: anchor.id, patch: { duration: Math.min(duration, 1440 - anchor.start) } }], continuations = [];
    if (duration > 1440 - anchor.start) addContinuations(continuations, anchor, C.addDays(anchor.date, 1), duration - (1440 - anchor.start));
    if (minutes > 0) {
      let cursor = anchor.start + duration, previousEnd = anchor.start + anchor.duration;
      const rest = tasks
        .filter(t => t.id !== anchor.id && t.date === anchor.date && hasTime(t) && !isMulti(t) && t.start >= anchor.start + anchor.duration && !isFixed(t, now))
        .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
      for (const t of rest) {
        const keep = Math.min(Math.max(0, t.start - previousEnd), buffer);
        const wanted = Math.max(t.start, cursor + keep);
        previousEnd = t.start + t.duration;
        if (wanted === t.start) { cursor = Math.max(cursor, t.start + t.duration); continue; }
        const dayOffset = Math.floor(wanted / 1440), date = C.addDays(t.date, dayOffset), start = wanted % 1440;
        if (C.isPoint(t)) {
          rows.push(rowOf(t, { date, start, duration: C.pointDuration(start), point: t.point }));
          patches.push({ id: t.id, patch: { ...(date !== t.date ? { date } : {}), start } });
          cursor = wanted + t.duration;
          continue;
        }
        const firstDuration = Math.min(t.duration, 1440 - start), remaining = t.duration - firstDuration;
        rows.push(rowOf(t, { date, start, duration: firstDuration }));
        patches.push({ id: t.id, patch: { ...(date !== t.date ? { date } : {}), start, ...(remaining > 0 ? { duration: firstDuration } : {}) } });
        if (remaining > 0) addContinuations(continuations, t, C.addDays(date, 1), remaining);
        cursor = wanted + t.duration;
      }
    }
    return planOf(rows, patches, { affected: rows.length - 1, continuations });
  }

  // Moves targets by an absolute number of minutes. A segment past midnight is represented by
  // a continuation on the next local date because saved tasks cannot cross a day boundary.
  function planShift(targets, minutes, opts = {}) {
    const rows = [], patches = [], continuations = [];
    for (const t of targets) {
      if (isMulti(t)) { rows.push(rowOf(t, null, '跨天事项不顺延')); continue; }
      if (!hasTime(t)) { rows.push(rowOf(t, null, '还没有具体时间，不能顺延')); continue; }
      const absolute = t.start + minutes;
      if (absolute < 0) { rows.push(rowOf(t, null, '会早于 00:00，不能提前')); continue; }
      const dayOffset = Math.floor(absolute / 1440), date = C.addDays(t.date, dayOffset), start = absolute % 1440;
      if (C.isPoint(t)) {
        rows.push(rowOf(t, { date, start, duration: C.pointDuration(start), point: t.point }));
        patches.push({ id: t.id, patch: { date, start } });
        continue;
      }
      const firstDuration = Math.min(t.duration, 1440 - start), remaining = t.duration - firstDuration;
      const to = { date, start, duration: firstDuration };
      rows.push(rowOf(t, to));
      patches.push({ id: t.id, patch: { date, start, duration: firstDuration } });
      if (remaining > 0) addContinuations(continuations, t, C.addDays(date, 1), remaining);
    }
    return planOf(rows, patches, { affected: rows.length, continuations });
  }

  // “一起改到明天”: same clock time on `toDate`; a multi-day span keeps its length.
  const dayDiff = (from, to) => Math.round((localDate(to) - localDate(from)) / 86400000);
  function planDays(targets, toDate) {
    const rows = [], patches = [];
    for (const t of targets) {
      if (t.date === toDate) { rows.push(rowOf(t, null, '本来就在这一天')); continue; }
      const patch = { date: toDate };
      if (isMulti(t)) patch.endDate = C.addDays(t.endDate, dayDiff(t.date, toDate));
      rows.push(rowOf(t, { date: toDate, start: t.start, duration: t.duration }));
      patches.push({ id: t.id, patch });
    }
    return planOf(rows, patches, { affected: patches.length });
  }

  // What is left of today: unfinished timed events that have not started yet.
  function remainingToday(tasks, now = new Date()) {
    const minute = now.getHours() * 60 + now.getMinutes(), today = C.dateKey(now);
    const left = tasks.filter(t => t.date === today && t.status !== 'completed' && hasTime(t) && !isMulti(t) && t.start >= minute).sort((a, b) => a.start - b.start);
    return { count: left.length, first: left[0] || null, tasks: left };
  }

  // “下午 14:00 以后空着：15:30–17:00、18:00 以后”: free spans of one day, from now on for today.
  function freeReply(tasks, date, opts = {}) {
    const now = opts.now || new Date(), today = C.dateKey(now), period = opts.period || null;
    const nowMinute = now.getHours() * 60 + now.getMinutes();
    let from = period ? period[0] : 0, to = period ? period[1] : 1440;
    if (!period) { from = date === today ? snap(nowMinute, STEP, 'ceil') : 480; to = 1320; }
    else if (date === today) from = Math.max(from, snap(nowMinute, STEP, 'ceil'));
    const need = Math.max(opts.minutes || 0, 30);
    const slots = from < to ? freeSlots(tasks.filter(t => !isMulti(t)), date, from, to, need) : [];
    const day = relativeDay(date, today) || shortDay(date);
    const head = period ? `${day}${opts.periodName || ''}` : `${day} ${clock(from)} 以后`;
    const text = slots.length
      ? `${head}空着：${slots.map(s => (!period && s.end >= to ? `${clock(s.start)} 以后` : `${clock(s.start)}–${clock(s.end)}`)).join('、')}。点时间段可以直接放事情。`
      : `${head}没有${need > 30 ? `连续 ${durationText(need)} 的` : ''}空档了。`;
    return { text, slots, from, to };
  }

  // Candidate gaps for something of `duration` minutes, earliest first. Next to an event it keeps
  // `buffer` minutes of air; it never splits the item or crosses midnight.
  function placeSlots(tasks, date, opts = {}) {
    const now = opts.now || new Date(), buffer = opts.buffer === undefined ? 10 : opts.buffer, duration = opts.duration || 60;
    const period = opts.period || [480, 1320], today = C.dateKey(now);
    const timed = tasks.filter(t => hasTime(t) && !isMulti(t) && t.date === date && t.status !== 'cancelled');
    let from = period[0];
    if (date === today) from = Math.max(from, snap(now.getHours() * 60 + now.getMinutes(), STEP, 'ceil'));
    const result = [];
    for (const slot of freeSlots(tasks.filter(t => !isMulti(t)), date, from, period[1], STEP)) {
      const before = timed.filter(t => t.start + t.duration === slot.start).sort((a, b) => b.start - a.start)[0] || null;
      const after = timed.some(t => t.start === slot.end);
      const start = slot.start + (before ? buffer : 0), end = start + duration;
      if (end > slot.end - (after ? buffer : 0) || end > 1440) continue;
      result.push({ start, end, duration, why: before ? `「${shortTitle(before.title)}」之后${after ? '，前后各留 10 分钟' : '，留 10 分钟'}` : (date === today && slot.start === from ? '现在就有空' : '这段时间是空的') });
      if (result.length === 3) break;
    }
    return result;
  }

  // “下午加一个一小时的评审，放哪？”: the thing, how long, and the part of the day.
  function parsePlace(text) {
    const m = text.match(/(?:加|添加|新增|插入|安排|排|放)\s*(?:一个|个|一场|一次|一下)?\s*(.+?)\s*[，,]?\s*(?:放哪|放在哪|放到哪|排哪|排在哪|放什么时候|什么时候放|怎么排|放哪里|放哪儿)/);
    if (!m) return null;
    const duration = minutesIn(m[1]) ?? minutesIn(text) ?? 60;
    const title = m[1].replace(new RegExp(`${NUMBER}\\s*个半(?:小时|钟头)|半个?(?:小时|钟头)|一刻钟|${NUMBER}\\s*个?(?:小时|钟头)(?:${NUMBER}\\s*分钟?)?|${NUMBER}\\s*分钟`, 'g'), '')
      .replace(/凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间|今天|明天|后天/g, '').replace(/^[\s的]+|[\s的]+$/g, '').trim();
    return title ? { title, duration, period: periodOf(text) } : null;
  }

  // “给周会加个子事项：准备数据，再挂上 Q3 数据表”. Links are only taken from a URL in the text;
  // a named link without one is reported back so the caller can ask for it instead of inventing one.
  function parseSupplement(text) {
    let lookup = '', kind = '', body = '';
    let m = text.match(/(?:给|在|往|为)\s*(.+?)\s*(?:里|中)?\s*(?:再)?(?:加|添加|补充|增加|加上|新增)\s*(?:一个|个|一条)?\s*(子事项|子事件|子任务|待办|小项|资料|链接)\s*[:：，,]?\s*(.+)$/);
    if (m) [, lookup, kind, body] = m;
    else {
      m = text.match(/^(?:再)?(?:加|添加|补充|增加|新增)\s*(?:一个|个|一条)?\s*(子事项|子事件|子任务|待办|小项)\s*[:：，,]?\s*(.+)$/);
      if (!m) return null;
      [, kind, body] = m;
    }
    const subtasks = [], links = [], missing = [];
    const urls = body.match(/(?:https?:\/\/|www\.)[^\s，,；;]+/gi) || [];
    const parts = body.replace(/(?:https?:\/\/|www\.)[^\s，,；;]+/gi, ' ＵＲＬ ').split(/[，,；;。]/).map(s => s.trim().replace(/^(?:再|并|还|然后|另外|同时)\s*/, '')).filter(Boolean);
    let nextUrl = 0;
    for (const part of parts) {
      const isLink = /^(?:挂上?|附上?|贴上?|链接|资料)/.test(part) || /ＵＲＬ/.test(part) || kind === '资料' || kind === '链接';
      if (!isLink) { subtasks.push(part); continue; }
      const name = part.replace(/ＵＲＬ/g, '').replace(/^(?:挂上?|附上?|贴上?)\s*/, '').trim();
      if (/ＵＲＬ/.test(part) && urls[nextUrl]) links.push({ url: urls[nextUrl++], name });
      else missing.push(name || '资料');
    }
    return subtasks.length || links.length || missing.length ? { lookup, subtasks, links, missing } : null;
  }


  // What the account controller reports, in words. Only facts it gave us: no devices are invented.
  function syncFacts(sync, native) {
    const device = native ? '这台 Mac' : '这台设备';
    if (!sync || !sync.configured) return { head: '仅在本机保存', rows: [[device, '记录保存在本机'], ['云端', '未配置，不会上传']], note: '此应用还没有配置账号与同步服务，日程只在这台设备上。' };
    if (!sync.user) return { head: '仅在本机保存', rows: [[device, '记录保存在本机'], ['云端', '未登录，不会上传']], note: '登录账号后，日程才会同步到你的其他设备。' };
    const labels = {
      synced: '云端已同步', syncing: '正在同步…', pending: `待同步${sync.pending ? ` · ${sync.pending} 项` : ''}`, error: '同步失败',
      conflict: `修改冲突 · ${(sync.conflicts || []).length} 项待处理`, expired: '登录已过期，需要重新登录'
    };
    const state = sync.recoveryPending ? '密码重置待完成，同步暂停' : labels[sync.status] || '本机记录 · 等待同步';
    const head = sync.status === 'synced' && !sync.recoveryPending ? '已同步到你的账号' : '同步状态';
    return { head, rows: [[device, '记录保存在本机'], ['云端账号', state]], note: '对话记录不会同步：关掉对话就结束。日程和记事包的改动才会随账号同步。' };
  }

  // Intent of one message. ctx: { now, date (viewed date), selected (task or null), tasks }.
  // Returns { type, ... }; type is one of create, query, unsupported, delay, extend, shorten, move,
  // complete, cancel, chitchat. Nothing is executed here.
  // Ask only for information required by this operation, never optional event time/duration.
  function preflight(raw, it) {
    const text = String(raw || '').trim();
    const editParts = text.split(/[，,；;。]|(?:并且|同时|然后|再把)/).map(part => part.trim()).filter(Boolean);
    const editWords = /改到|挪到|调到|改成|改为|修改|重命名|归到|归为|分到|标为|标成|设为|恢复|删除|取消|延长|缩短|推迟|顺延|新增|再加/;
    if (editParts.filter(part => editWords.test(part)).length > 1)
      return { type: 'clarify', question: '人类，这句话包含多项操作，请分开告诉我，避免漏改。', options: [], preflight: true };
    const fieldCommands = [...text.matchAll(/改到|挪到|调到|改成|改为|重命名为|归到|归为|分到|标为|标成|设为|恢复为/g)];
    if (fieldCommands.length > 1 && it.type !== 'create')
      return { type: 'clarify', question: '人类，这句话包含多项修改，请分开告诉我，避免漏改。', options: [], preflight: true };
    const clocks = [...text.matchAll(new RegExp(`(${NUM})\\s*(?:[:：]\\s*(\\d{1,2})|点(?:\\s*(\\d{1,2})分?)?)`, 'g'))];
    for (const [index, match] of clocks.entries()) {
      const hour = number(match[1]), minute = Number(match[2] || match[3] || 0);
      const rangeEnd = index > 0 && /(?:到|至|—|–|-)\s*$/.test(text.slice(0, match.index));
      if (hour > 24 || (hour === 24 && (!rangeEnd || minute !== 0)) || minute > 59)
        return { type: 'clarify', question: '人类，这个时间超出有效范围，请告诉我正确的时间。', options: [], preflight: true, invalidClock: match[0] };
    }
    for (const match of text.matchAll(/(\d{4})[-年](\d{1,2})[-月](\d{1,2})日?/g)) {
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      if (date.getFullYear() !== Number(match[1]) || date.getMonth() + 1 !== Number(match[2]) || date.getDate() !== Number(match[3]))
        return { type: 'clarify', question: '人类，这个日期不存在，请告诉我正确的日期。', options: [], preflight: true };
    }
    if (/^(?:帮我)?(?:记一件事|记个事|记一下|新增事件|添加事件)[。！!\s]*$/.test(text))
      return { type: 'clarify', question: '人类，您想记录什么事？', options: [], preflight: true };
    if (['delay', 'move', 'moveDay', 'cancel', 'complete'].includes(it.type) && /(?:这个|那个|这段|那段)(?:时间段|时段|时间)/.test(text) && !it.task && !it.tasks?.length && !it.range)
      return { type: 'clarify', question: '人类，是指哪天、几点到几点的事项？', options: [], preflight: true };
    if (/(?:改到|挪到|调到|改成|改为|延长到)\s*$/.test(text))
      return { type: 'clarify', question: '人类，您想改成什么时间或内容？', options: [], preflight: true, append: true };
    if (/^(?:帮我)?(?:改一下|修改一下|调整一下)[。！!\s]*$/.test(text))
      return { type: 'clarify', question: '人类，您想修改哪件事的什么内容？', options: [], preflight: true, edit: true };
    if (['delay', 'shorten'].includes(it.type) && minutesIn(text) === null)
      return { type: 'clarify', question: it.type === 'delay' ? '人类，您想推迟多久？如果只调整状态，请说标为已延后。' : '人类，您想缩短多久？', options: [], preflight: true, append: true };
    if (['extend', 'shorten'].includes(it.type) && it.task && (it.task.duration === null || it.task.durationEstimated))
      return { type: 'clarify', question: '人类，这件事还没有明确时长，请告诉我要设为多久。', options: [], preflight: true };
    return null;
  }

  function intent(raw, ctx = {}) {
    const text = String(raw || '').trim();
    const now = ctx.now || new Date();
    if (!text) return { type: 'empty' };
    const tasks = ctx.tasks || [];
    const date = ctx.date || C.dateKey(now);
    // `explicit`: lookup is a clean title fragment cut out of the sentence (rename, supplement ...);
    // naming another event then wins over the selection, otherwise the selection is the subject.
    const target = (lookup = text, explicit = false) => {
      const open = [...tasks, ...(ctx.drafts || [])];
      const range = rangeIn(lookup, date, now);
      if (range) {
        const list = tasksInRange(open, range);
        return { task: list.length === 1 ? list[0] : null, tasks: list.length > 1 ? list : undefined, matches: list, by: 'range', range };
      }
      const named = () => {
        if (!String(lookup).trim()) return [];
        const byClock = findByClock(open, lookup, date, now);
        return byClock.length ? byClock : findTasks(open, lookup, date);
      };
      if (ctx.selected) {
        if (String(lookup).trim() && (explicit || namesSomething(lookup))) {
          const matches = named();
          if (!matches.some(t => t.id === ctx.selected.id)) return { task: matches.length === 1 ? matches[0] : null, matches, by: 'text' };
        }
        return { task: ctx.selected, matches: [ctx.selected], by: 'selected' };
      }
      const matches = named();
      // Nothing named: the thing just talked about (a reminder, a card) is the subject.
      if (!matches.length && ctx.focus && !namesSomething(lookup)) return { task: ctx.focus, matches: [ctx.focus], by: 'focus' };
      return { task: matches.length === 1 ? matches[0] : null, matches, by: 'text' };
    };

    const helpRequest = /(?:怎么|如何|能不能|可以.{0,6}吗|在哪里|在哪儿|使用说明|帮助|^help$|会不会|为什么)/i.test(text);
    const productTopic = /(?:完成|删除|取消|修改|ATA|日程|事项|事件库|卡包|草稿|卡片|语音|提醒|重复|周期|颜色|分类|账号|登录|同步|撤销|桌面|附件|文件|图片|输入条|本机|云端|功能|应用|记录|确认|加入日程|安排)/i.test(text);
    const helpQuestion = helpRequest && productTopic;
    const helpHit = helpQuestion ? (Help?.search(text) || []) : [];
    const genericHelp = /(?:你会(?:做|干)什么|你能(?:做|干)什么|能干啥|使用帮助|^帮助$|^help$)/i.test(text) || /^怎么用[？?！!。\s]*$/i.test(text);
    const howTo = /(?:怎么|如何|在哪里|在哪儿|为什么|使用说明|帮助|^help$)/i.test(text);
    if (genericHelp || (howTo && helpQuestion)) {
      return { type: 'help', help: helpHit, noMatch: !genericHelp && !helpHit.length, needsModel: helpHit.length > 1 };
    }
    const place = parsePlace(text);
    if (place) return { type: 'place', ...place };
    if (/(有空|空闲|空档|空着|有没有时间|还有时间|腾得出)/.test(text) && /(吗|嘛|么|\?|？|哪|几点|什么时候)/.test(text)) {
      const day = C.parseInput(text, 'text', now);
      return { type: 'query', kind: 'free', date: /今天|明天|后天|周|星期|\d月/.test(text) ? day.date : date, period: periodOf(text), minutes: minutesIn(text) };
    }
    const readQuestion = !/(?:改到|挪到|调到|改成|改为|修改|取消|删除|标为|标成|设为|恢复|撤销|推迟|顺延|新建|帮我记|如何|怎么)/.test(text);
    const criteria = queryCriteria(text, now);
    const range = rangeQuery(text, now);
    const asking = /(?:哪些|哪件|什么|有啥|查看|查询|列出|看看|是否|有没有|了吗|了没|[?？])/.test(text);
    if (readQuestion && asking && (criteria.status || criteria.category || criteria.period || range || /(?:今天|明天|后天).*?(?:安排|事情|事项|日程|有什么|有哪些|有啥)/.test(text))) {
      if (range?.ambiguous) return { type: 'clarify', question: '你想查看哪个时间范围的安排？请明确开始和结束日期，或选择一个完整范围。', options: ['本周有什么安排', '下周有什么安排', '本月有什么安排'], rangeQuestion: true };
      // A question about “this one” must not expand into every event on screen.
      if (/(?:这件|这个(?!月)|那件|那个)/.test(text)) {
        const subject = ctx.selected || ctx.focus;
        if (!subject || subject.isDraft) return { type: 'clarify', question: '你想查询哪件日程？', options: [] };
        return { type: 'query', kind: 'find', ids: [subject.id], ...criteria, matches: queryRows(tasks, { ids: [subject.id], ...criteria }, now) };
      }
      const named = text.replace(/今天|明天|后天|昨天|前天|本周|这周|下周|本月|这个月|上午|下午|中午|晚上|早上|凌晨|尚未完成|未完成|没完成|没做完|没做|完成了|已完成|做完了|完成的|规划中|待开始|待办|规划的|进行中|正在做|已延后|已推迟|已过期|已超时|逾期|全部|所有|不分状态|(?:工作|生活|健康|社交|学习|其他)(?:类(?:别|型)?|的事项|的事情|的事|事项|事情)|哪些|哪件|有什么|有哪些|什么|有啥|查看|查询|列出|看看|是否|有没有|事情|事项|事件|安排|日程|[，,。？?！!\s]/g, '')
        .replace(/^(?:还|的|有|是|在)+|(?:还|的|有|是|在|呢|了|吗)+$/g, '');
      if (named.length >= 2 && !/\d|点|到|至/.test(named)) criteria.keywords = [named];
      return range ? { type: 'query', kind: 'range', ...range, status: 'all', ...criteria } :
        { type: 'query', kind: 'day', date: /今天|明天|后天|昨天|前天|周|星期|\d月|\d{4}-/.test(text) ? C.parseInput(text, 'text', now).date : date, ...criteria };
    }
    if (!/(?:查看|查询|列出|看看).*(?:今天|本周|下周)/.test(text) && /(?:之前|以前|过去|答应过).{0,8}(?:什么|哪些|安排|事情)/.test(text)) {
      return { type: 'clarify', question: '你想查看哪个时间范围的安排？', options: ['今天有什么安排', '本周有什么安排', '下周有什么安排'], rangeQuestion: true };
    }
    if (/(是哪天|哪一天|什么时候|几点|在哪天|安排在)/.test(text) && /(吗|嘛|么|\?|？|呢|是)/.test(text) && !/(改|挪|调|推|延|提前)/.test(text)) {
      return { type: 'query', kind: 'find', matches: findTasks(tasks, text, date) };
    }
    if (readQuestion && /(今天|明天|后天|这周|本周).{0,6}(有什么|有哪些|有啥|安排|日程)/.test(text) && /(吗|嘛|么|\?|？|什么|哪些|啥)/.test(text)) {
      return { type: 'query', kind: 'day', date: C.parseInput(text, 'text', now).date };
    }
    // "接下来什么安排？" "下一件是什么" "待会儿要做什么": what is still ahead, read from the calendar.
    if (/(?:接下来|下一件|下一个|待会儿?|等会儿?|一会儿?|之后|后面|下面|还剩|剩下)/.test(text) &&
        /(?:什么|啥|哪些|几点|安排|日程|事|要做|干嘛)/.test(text) &&
        !/\d|[零一二两三四五六七八九十]点|今天|明天|后天|周[一二三四五六日天]|星期/.test(text) &&
        !/(?:改|挪|调|推|延|提前|取消|删|记|加|新建|提醒我|先做|优先)/.test(text)) {
      return { type: 'query', kind: 'next' };
    }
    if (/(?:今天|现在|接下来).{0,8}(?:先做什么|优先做什么|先处理什么|先安排什么)|我(?:该|应该)先做什么|(?:哪个|哪件).{0,8}(?:先做|优先)/.test(text)) {
      return { type: 'unsupported', kind: 'priority' };
    }
    if (/(同步|iphone|手机|另一台|云端)/i.test(text) && /(吗|嘛|么|\?|？|了没|没有|状态|没)/.test(text) && !/(提醒|改|挪)/.test(text)) return { type: 'sync' };
    if (/提醒/.test(text) && /(提前|前\s*(?:\d+|[零〇一二两三四五六七八九十]+)\s*分钟?|早\s*(?:\d+|[零〇一二两三四五六七八九十]+)\s*分钟?)/.test(text)) {
      return { type: 'remind', minutes: minutesIn(text), ...target(text.split(/提醒/)[0], true) };
    }
    const supplement = parseSupplement(text);
    if (supplement) return { type: 'supplement', ...supplement, ...target(supplement.lookup, true) };
    if (/(?:不要|别|不必|无需|不用)(?:把[^，,。；;]{0,30})?(?:撤销|取消)完成/.test(text)) return { type: 'keep' };
    if (/(?:不要|别|不必|无需|不用)(?:把[^，,。；;]{0,30})?(?:标为|标成|设为)?完成/.test(text)) return { type: 'keep' };
    if (/(?:不要|别|不必|无需|不用)(?:把[^，,。；;]{0,30})?(?:恢复(?:为|成|到)?|标为|标成|设为|设置为|改为|改成)\s*(?:规划|待开始|未完成|进行中|已延后|已完成)/.test(text)) return { type: 'keep' };
    const statusChange = text.match(/(?:恢复(?:为|成|到)?|改为|改成|标为|标成|设为|设置为)\s*(规划|待开始|未完成|进行中|已延后|已完成)/);
    if (statusChange || /(?:撤销|取消)完成/.test(text)) {
      const status = { 规划: 'planned', 待开始: 'planned', 未完成: 'planned', 进行中: 'in_progress', 已延后: 'postponed', 已完成: 'completed' }[statusChange?.[1]] || 'planned';
      const lookup = text.replace(/(?:其实)?没完成[，,]?|(?:撤销|取消)完成|(?:恢复(?:为|成|到)?|改为|改成|标为|标成|设为|设置为)\s*(?:规划|待开始|未完成|进行中|已延后|已完成)(?:事件|事项)?/g, '');
      return { type: status === 'completed' ? 'complete' : 'setStatus', status, ...target(lookup) };
    }
    if (/(做完了|完成了|写完了|搞定了|弄完了|标为完成|已经做完)/.test(text) && !/(?:没|未|不).{0,3}(?:完成|做完)/.test(text)) return { type: 'complete', ...target(text.replace(/已经|完成了|做完了|写完了|搞定了|弄完了|标为完成|做完/g, '')) };
    const negatedDeletion = /(?:不要|别|不用|无需|不必|不想|不再|不是要|不)\s*(?:把[^，,。；;]{0,30}?)?(?:取消|删掉|删除|删去|移除)/.test(text);
    if (negatedDeletion && !/(?:改到|挪到|调到|改成|改为|推到|换到|改在|挪在|顺延|推迟|延后)/.test(text)) return { type: 'keep' };
    if (!negatedDeletion && /(不去了|不做了|取消|删掉|删除|不用做了|不开了)/.test(text)) return { type: 'cancel', ...target() };
    if (/(顺延|往后(?:挪|推|延|移)|向后(?:挪|推|延|移)|推迟|延后|晚一点|晚点)/.test(text)) {
      const minutes = minutesIn(text) ?? 30;
      return { type: 'delay', minutes, all: /(后面的|之后的|接下来的|后面所有|都往后|全部)/.test(text), ...target() };
    }
    if (/(延长|多要|再要|再加|多加)/.test(text) && minutesIn(text) !== null) return { type: 'extend', minutes: minutesIn(text), ...target() };
    if (/(缩短|少要|提前结束|早点结束)/.test(text)) return { type: 'shorten', minutes: minutesIn(text) ?? 15, ...target() };
    const move = text.match(/(?:改到|挪到|调到|改成|改为|推到|换到|改在|挪在)(.+)$/);
    if (move) {
      const clock = clockIn(move[1], now);
      if (clock) return { type: 'move', clock, ...target() };
    }
    const toDay = text.match(/(?:改到|挪到|推到|移到|顺延到|延到|调到|换到)\s*(明天|明日|后天|大后天)/);
    if (toDay) return { type: 'moveDay', days: { 明天: 1, 明日: 1, 后天: 2, 大后天: 3 }[toDay[1]], ...target() };
    const length = text.match(/^(.*?)(?:的?时长|的?持续时间)\s*(?:改成|改为|改到|调整为|设为|设置为)?\s*(.+)$/);
    if (length && minutesIn(length[2]) !== null) return { type: 'setDuration', duration: minutesIn(length[2]), ...target(length[1], true) };
    const rename = text.match(/^(.*?)(?:的?标题|的?名字|的?分类|的?类别)?\s*(?:改成|改为|换成|改叫|重命名为|归到|归为|分到)\s*(.+)$/);
    if (rename && rename[2].trim() && !/^[\d:：]+$/.test(rename[2].trim())) {
      const right = rename[2].trim().replace(/(?:这个)?(?:分类|类别|类)$/, '');
      const category = C.categories.find(c => c.label === right);
      if (category) return { type: 'recategorize', category: category.id, categoryLabel: category.label, ...target(rename[1], true) };
      return { type: 'retitle', title: rename[2].trim(), from: rename[1].trim(), ...target(rename[1], true) };
    }
    if (/^(?:撤销|撤回|undo|撤销刚才的?修改?)$/i.test(text)) return { type: 'undo' };
    if (helpHit.length) return { type: 'help', help: helpHit, needsModel: helpHit.length > 1 };
    const capabilityQuestion = /(?:能|可以|会).{0,12}(?:帮我|替我|为我|做|处理|订|预订|购买|搜索|查找).{0,12}(?:吗|么|不|？)/.test(text);
    if (helpQuestion || capabilityQuestion) return { type: 'help', noMatch: true, help: [] };
    if (/[？?]\s*$/.test(text) && !/\d|[零一二两三四五六七八九十]点|今天|明天|后天|周[一二三四五六日天]|星期/.test(text) && !findTasks(tasks, text, date).length) return { type: 'help', unknown: true, help: [] };
    if (text.length <= 24 && !/\d|[零一二两三四五六七八九十]点/.test(text) && /(你好|您好|嗨|哈喽|hello|在吗|谢谢|多谢|辛苦|好累|累死|累了|讲个笑话|讲笑话|无聊|晚安|早安|早上好|中午好|下午好|晚上好)/i.test(text)) return { type: 'chitchat', text };
    return { type: 'create', text };
  }

  // Turns a checked chat-intent operation into the same action object intent() returns, so every
  // change still goes through local target finding, planning and confirmation. The model only names
  // the request; null means “let the local rules answer” (queries, unsupported, anything unexpected).
  // ---- the checked form (chat-constraints validateForm) as an action of the app ----------------------------------------
  // The one place a form becomes something the app does, one reading per slot. ctx: { text, now, date (viewed day), tasks,
  // drafts (task-shaped, isDraft), selected (selected tasks), focus, refs (after a read: ref → target, chat-flow.js) }.
  // Finding the events stays here, never with the model.
  // Several fields at once, or several events taking a time, a length or a category, come back as type 'change' with the
  // fields (changes in minutes), which the edit planner carries out.
  function fromForm(form, ctx = {}) {
    if (!form || typeof form !== 'object' || !form.action) return null;
    const text = String(ctx.text || ''), now = ctx.now || new Date(), date = ctx.date || C.dateKey(now);
    const tasks = [...(ctx.tasks || []), ...(ctx.drafts || [])], selected = (ctx.selected || []).filter(Boolean);
    // The model's closing question when the sentence could mean more than one thing (it did the likeliest).
    const base = { viaModel: true, understanding: form.understanding, ...(form.ask ? { ask: form.ask } : {}), ...(form.availability ? { availability: form.availability } : {}) };
    // A ref the device did not send, or a 苹果日历 event (read-only), names nothing.
    const byRefs = refs => (refs || []).map(ref => ctx.refs?.[ref]).filter(target => target?.kind === 'task')
      .map(target => (ctx.tasks || []).find(task => task.id === target.id)).filter(Boolean);
    switch (form.action) {
      // The reason to check a new event is said in the reply above its card (as the model's notes were), never on the card.
      case 'create': return { type: 'create', text, drafts: form.drafts.map(({ reviewReason, ...draft }) => ({ ...JSON.parse(JSON.stringify(draft)), notes: reviewReason || '' })), ...base };
      case 'help': return { type: 'help', answer: form.answer, sources: form.sources || [], ...base };
      case 'unsupported': return { type: 'unsupported', kind: form.reason === 'priority' ? 'priority' : 'model', reason: form.reason, ...base };
      case 'chitchat': return { type: 'chitchat', text, reply: form.reply, ...base };
      case 'clarify': return { type: 'clarify', question: form.question, options: form.options || [], ...(form.date ? { date: form.date } : {}), ...base };
      // A read is answered by the flow (chat-flow.js) with a second request; on its own it does nothing.
      case 'read': return null;
      case 'undo': return { type: 'undo', ...base };
      case 'availability': return { type: 'availability', mode: form.mode, ...base };
      case 'sync_status': return { type: 'sync', ...base };
      case 'reminder_lead': return { type: 'remind', minutes: form.minutes ?? null, ...base };
      case 'find_slot': return { type: 'place', title: form.slot.title, duration: form.slot.duration, date: form.slot.date || date, period: [form.slot.from, form.slot.to], ...base };
      case 'query': {
        const q = form.query, it = { type: 'query', ...q, ...base };
        if (q.kind === 'day' || (q.kind === 'free' && !q.from)) it.date = q.date || date;
        if (q.kind === 'free') { it.period = q.period || null; it.minutes = null; }
        if (q.kind === 'find') it.matches = q.refs && ctx.refs ? byRefs(q.refs) : queryRows(ctx.tasks || [], it, now);
        if (q.refs && ctx.refs) it.viaSchedule = true;
        if (q.kind === 'next') it.date = q.date || null;
        return it;
      }
    }
    if (['restore','purge_deleted'].includes(form.action)) {
      const restoreType=form.action==='restore'?'restore':'purge';
      const undo = {entries: C.recoveryEntries(ctx.snap || {deletionUndo: ctx.deletionUndo}, now)};
      const deleted = recoveryTasks(ctx.snap || {deletionUndo: ctx.deletionUndo}, now, restoreType==='purge');
      const token = deletionToken(ctx.snap || {deletionUndo: ctx.deletionUndo});
      if (!deleted.length) return {type: 'clarify', question: '目前没有可恢复的事件原记录，不能按原安排恢复。', options: [], ...base};
      if (['deleted','history','ref'].includes(form.target.by)) {
        const recentIds = new Set(C.deletedEntries(ctx.snap?.deletionUndo ?? ctx.deletionUndo).map(entry => entry.card?.id));
        const batch = deleted.filter(task => form.target.by==='history' || form.target.by==='ref' ? form.target.by==='history' || form.target.refs.some(ref=>ctx.recoveryRefs?.[ref]===task.id) : recentIds.has(task.cardId));
        if (!batch.length) return {type: 'clarify', question: '最近这批已经恢复；要恢复更早的哪件事？', options: [], ...base};
        return {type: restoreType, task: batch.length === 1 ? batch[0] : null, tasks: batch.length > 1 ? batch : undefined, matches: batch, by: 'deleted', deletionToken: token, ...base};
      }
      let target = form.target;
      if (target.by === 'range' && !target.date) {
        const days = [...new Set(deleted.map(task => task.date))];
        if (days.length !== 1) return {type: 'clarify', question: '这些可恢复事项在不同日期，你指哪一天的时间段？', options: [], ...base};
        target = {...target, date: days[0]};
      }
      const found = fromForm({...form, target, action: 'delete'}, {...ctx, restoring: true, tasks: deleted, drafts: [], selected: [], focus: null});
      if (found.type === 'clarify') return found;
      if (!found.matches.length) return {type: 'clarify', question: '可恢复记录里没有找到这件事，请核对名称或原日期。', options: [], ...base};
      return {...found, type: restoreType, deletionToken: token};
    }
    const t = form.target;
    let list = [], by = 'text', range;
    if (t.by === 'current') {
      list = selected.length === 1 ? selected : ctx.focus ? [ctx.focus] : [];
      by = selected.length === 1 ? 'selected' : 'focus';
    } else if (t.by === 'selection') { list = selected; by = 'selected'; }
    else if (t.by === 'ref') { list = byRefs(t.refs); by = 'refs'; }
    else if (t.by === 'range') { range = { date: t.date || date, from: t.from, to: t.to }; list = tasksInRange(tasks, range); by = 'range'; }
    else {
      const day = t.date || date;
      let pool = t.date ? tasks.filter(x => x.date === t.date) : tasks;
      if (t.start !== undefined) pool = pool.filter(x => x.date === day && x.start === t.start);
      const seen = new Set();
      // Each named target must resolve independently. Several explicit names are a
      // group, not permission to include every ambiguous match or omit a missing one.
      for (const name of t.names) {
        let found = findTasks(pool, name, day);
        if (!ctx.restoring && t.all && found.length > 1 && found.some(x => x.date === day)) found = found.filter(x => x.date === day);
        if (t.names.length > 1 && (!found.length || (!t.all && found.length > 1))) {
          return { type: 'clarify', question: !found.length ? `没找到「${name}」，你指的是哪件事？` : `「${name}」对上了好几件，你指的是哪一天、几点的那件？`, options: [], ...base };
        }
        for (const task of found) if (!seen.has(task.id)) { seen.add(task.id); list.push(task); }
      }
    }
    // The selection or the event in view went away while the model was answering.
    if (!list.length && by === 'refs') return { type: 'clarify', question: '没找到可以修改的那件事，是哪一件？', options: [], ...base };
    if (!list.length && by !== 'text' && by !== 'range') return { type: 'clarify', question: '是哪一件？先在日程里点一下那一件，再告诉我。', options: [], ...base };
    const many = list.length > 1 && (t.all === true || t.names?.length > 1 || by !== 'text');
    const where = { task: list.length === 1 ? list[0] : null, tasks: many ? list : undefined, matches: list, by, range, ...base };
    switch (form.action) {
      case 'delete': return { type: 'cancel', ...where };
      case 'complete': return { type: 'complete', ...where };
      case 'supplement': return { type: 'supplement', subtasks: form.subtasks, links: form.materials.filter(m => m.url).map(m => ({ url: m.url, name: m.name })),
        missing: form.materials.filter(m => !m.url).map(m => m.name), ...where };
      case 'adjust': {
        const a = form.adjust;
        if (a.field === 'start') return { type: 'delay', minutes: a.minutes, all: a.followers, ...where };
        return a.minutes > 0 ? { type: 'extend', minutes: a.minutes, followers: a.followers, ...where } : { type: 'shorten', minutes: -a.minutes, followers: a.followers, ...where };
      }
      case 'update': return { ...changeAction(form.changes, many), ...where };
    }
    return null;
  }
  // One field, or a new time with its day and length, keeps the app's single edits; anything more is one 'change'.
  function changeAction(c, many) {
    const keys = Object.keys(c), only = (...allowed) => keys.every(key => allowed.includes(key));
    if (only('date')) return { type: 'moveDay', date: c.date };
    if (only('status')) return { type: 'setStatus', status: c.status };
    if (!many && keys.includes('start') && only('start', 'date', 'duration')) return { type: 'move', clock: { start: c.start, date: c.date || null, duration: c.duration ?? null } };
    if (!many && only('duration')) return { type: 'setDuration', duration: c.duration };
    if (!many && only('title')) return { type: 'retitle', title: c.title };
    if (!many && only('category')) return { type: 'recategorize', category: c.category };
    return { type: 'change', changes: { ...c } };
  }


  // What to say to a request ATA will not do: by the model's reason, else the local rules' kind (desktop and phone).
  const unsupportedReply = it => it?.kind === 'priority' ? copy.unsupportedPriority : it?.reason === 'writing' ? copy.unsupportedWriting
    : it?.reason === 'external' ? copy.unsupportedExternal : copy.unsupported;

  // ---- what an understood edit would do, without doing it or drawing anything ---------------------------------------
  // The desktop chat renders these plans; the iPhone and the evaluation are to read the same ones. A plan is plain data:
  // { say } a reply only · { pick } ask which event (the caller decides what picking one does) · { change } a proposal: the
  // rows shown and the field patches written on confirm, or at once when direct · { supplement } the caller adds sub-items.
  // o: { method, text } of the sentence. Texts here are the chat's own words, unchanged from when they lived in chat.js.
  const MAX_GROUP = 10;
  const dayWord = (date, today) => relativeDay(date, today) || shortDay(date);
  const shortOf = task => shortTitle(task.title);
  const rowFor = (task, to) => ({ id: task.id, title: task.title, category: task.category, from: { date: task.date, start: task.start, duration: task.duration, point: task.point }, to });
  const catLabel = id => id === null || id === undefined ? '未分类' : (C.categories.find(c => c.id === id) || { label: '其他' }).label;
  const confirmText = (o, text) => (o.method === 'voice' ? '语音说的改动要先确认：' : text);

  // The event(s) an edit is about, or why there is none yet.
  function planTargets(it, cx, o = {}) {
    if (it.tasks?.length > MAX_GROUP) return { say: `这样会一次改到 ${it.tasks.length} 件，超过了一次最多 ${MAX_GROUP} 件。可以把时间段说小一点，分几次改。` };
    if (it.tasks?.length > 1) return { tasks: it.tasks };
    if (it.task) return { tasks: [it.task] };
    const matches = it.matches || [];
    if (it.by === 'range' && !matches.length) return { say: `${clock(it.range.from)}–${clock(it.range.to)} 之间没有可以改的事。` };
    if (!matches.length && /这个时间段|这段时间|这几件|这些事|这几个/.test(o.text || '')) return { say: '是指几点到几点的？可以说「下午2点到5点的」，或者先在日程里选中那几件。' };
    if (matches.length > 1) return { pick: { text: '对上了好几件，是哪一件？', list: matches, head: '你说的是哪一件？', note: '点一行就选这一件', refDate: cx.date } };
    const today = cx.tasks.filter(t => t.date === cx.date && t.status !== 'completed').sort((a, b) => (a.start ?? 2000) - (b.start ?? 2000));
    const miss = '没找到你说的是哪件事。说得具体一点，或者先在日程里点一下那一件，再告诉我要怎么改。';
    return today.length ? { pick: { text: miss, list: today, head: `${dayWord(cx.date, cx.today)}的安排，选一件？`, note: '点一行就选这一件', refDate: cx.date } } : { say: miss };
  }

  // Dictionary key order can change crossing the native bridge; only content invalidates recovery.
  function recoveryTasks(snap, now, purge=false) {
    return C.recoveryEntries(snap,now).filter(e=>purge || e.task && e.card.formalWriteStatus==='written').map(e=>e.task ||
      {...e.card.fields,id:e.card.id,cardId:e.card.id,title:e.card.fields?.title || e.card.processedContent || e.card.rawInput || '记事',
        date:e.card.fields?.date || C.dateKey(now),start:e.card.fields?.start ?? null,duration:e.card.fields?.duration ?? null,category:e.card.fields?.category ?? null,status:'planned'});
  }
  const deletionToken = snap => JSON.stringify({entries: C.recoveryEntries(snap || {})}, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  function planRestore(it, cx) {
    if (it.deletionToken !== deletionToken(cx.snap)) return {say: '可恢复记录已经变化，请重新说明要恢复哪些事项。'};
    const found = planTargets(it, {...cx, tasks: []});
    if (!found.tasks) return found;
    const entries = C.recoveryEntries(cx.snap, cx.now);
    const chosen = found.tasks.map(task => entries.find(entry => entry.card.id === task.cardId));
    if (chosen.some(entry => !entry || cx.tasks.some(task => task.id === entry.task?.id) || cx.snap.cards.some(card => card.id === entry.card.id))) return {say: '其中有记录已恢复或发生冲突，没有恢复任何事项。'};
    return {change: {variant: it.type==='purge'?'purge':'restore', revisions: chosen.map(e=>e.serverRevision || e.revision || null), rows: found.tasks.map(task => rowFor(task, null)), patches: [],
      cardIds: chosen.map(entry => entry.card.id), deletionToken: it.deletionToken, direct: false,
      text: it.type==='purge'?`彻底清除这 ${chosen.length} 件已删除事件的原记录？确认后不能恢复。`:`按原日期和时间恢复这 ${chosen.length} 件事吗？`, textDone: '已按原安排恢复：'}};
  }

  // What an edit of these events would change. cx: { tasks, date, today, now }.
  function planEdit(it, tasks, cx, o = {}) {
    const voice = o.method === 'voice', first = tasks[0];
    // A guess (the model ends with a question) is shown for a press, never written at once.
    const direct = !it.ask && o.method !== 'voice' && tasks.length === 1 && ['selected', 'text', 'pick', 'focus'].includes(it.by);
    const timed = tasks.find(t => isMulti(t));
    if (timed && ['move', 'extend', 'shorten', 'delay'].includes(it.type) && tasks.length === 1) return { say: `「${shortOf(timed)}」是跨天事项，按全天安排，没有具体时间可以改。` };
    switch (it.type) {
      case 'move': {
        const at = it.clock, date = at.date || first.date;
        const point = at.duration === null && first.durationEstimated && (C.isPoint(first) || first.start === null) ? first.point || 'start' : null;
        const duration = point ? C.pointDuration(at.start) : at.duration ?? first.duration;
        if (at.start + duration > 1440) return { say: `改到 ${clock(at.start)} 会跨过 24:00，跨日的事请分成两条记录。` };
        const to = { date, start: at.start, duration, ...(point ? { point } : {}) };
        if (date === first.date && to.start === first.start && duration === first.duration) return { say: `「${shortOf(first)}」本来就在 ${span(first.start, first.duration)}。` };
        const patch = { start: to.start };
        if (date !== first.date) patch.date = date;
        if (at.duration !== null) { patch.duration = duration; patch.durationEstimated = false; }
        return { change: { variant: date !== first.date ? 'day' : 'time', rows: [rowFor(first, to)], patches: [{ id: first.id, patch }], voice, direct, text: confirmText(o, '要这样改吗：'), textDone: `已挪到 ${clock(to.start)}：` } };
      }
      case 'moveDay': {
        const date = it.date || C.addDays(cx.today, it.days || 1);
        const plan = planDays(tasks, date);
        if (!plan.patches.length) return { say: `${tasks.length > 1 ? '这几件' : `「${shortOf(first)}」`}本来就在${dayWord(date, cx.today)}。` };
        return { change: { variant: 'day', rows: plan.rows, patches: plan.patches, voice, direct: direct && plan.patches.length === 1, text: confirmText(o, `改到${dayWord(date, cx.today)}，同一时间，要这样吗？`), textDone: `已改到${dayWord(date, cx.today)}：` } };
      }
      case 'delay': return planDelay(it, tasks, cx, o, { voice, direct });
      case 'change': return planChange(it.changes, tasks, cx, o, { voice, direct });
      case 'extend':
        if (tasks.length > 1) return planResize(tasks, it.minutes, cx);
        return planExtendChange(first, it.minutes, cx, o, { voice, direct, followers: it.followers });
      case 'shorten': {
        if (tasks.length > 1) return planResize(tasks, -it.minutes, cx);
        if (first.durationEstimated) return { say: '这件事还没有明确时长，请直接告诉我要设为多久。' };
        const duration = first.duration - it.minutes;
        if (duration < STEP) return { say: '已经很短了，不能再缩了。' };
        const to = { date: first.date, start: first.start, duration };
        return { change: { variant: 'time', rows: [rowFor(first, to)], patches: [{ id: first.id, patch: { duration } }], voice, direct, text: confirmText(o, '要这样缩短吗：'), textDone: `已缩短 ${it.minutes} 分钟：` } };
      }
      case 'setDuration': {
        if (first.durationEstimated) {
          const patch = { duration: it.duration, durationEstimated: false };
          return { change: { variant: 'time', rows: [rowFor(first, { date: first.date, start: first.start, duration: it.duration })], patches: [{ id: first.id, patch }], voice, direct, text: confirmText(o, '要这样改时长吗：'), textDone: `已改成 ${durationText(it.duration)}：` } };
        }
        if (it.duration === first.duration) return { say: `「${shortOf(first)}」本来就是 ${durationText(first.duration)}。` };
        if (it.duration > first.duration) return planExtendChange(first, it.duration - first.duration, cx, o, { voice, direct });
        if (it.duration < STEP) return { say: '已经很短了，不能再缩了。' };
        const to = { date: first.date, start: first.start, duration: it.duration };
        return { change: { variant: 'time', rows: [rowFor(first, to)], patches: [{ id: first.id, patch: { duration: it.duration } }], voice, direct, text: confirmText(o, '要这样改时长吗：'), textDone: `已改成 ${durationText(it.duration)}：` } };
      }
      case 'setStatus': {
        const labels = { planned: '规划', in_progress: '进行中', postponed: '已延后' };
        if (!labels[it.status]) return { say: '这个状态暂不支持，请换个说法。' };
        const changes = tasks.filter(t => t.status !== it.status);
        if (!changes.length) return { say: `已经是${labels[it.status]}状态了。` };
        return { change: { variant: 'edit', rows: changes.map(t => rowFor(t, null)),
          diff: [{ label: '状态', from: tasks.length === 1 ? C.taskState(first, cx.now).label : '原状态', to: labels[it.status] }],
          patches: changes.map(t => ({ id: t.id, patch: { status: it.status } })), voice, direct: false,
          text: `要改为${labels[it.status]}吗？确认后更新原事项：`, textDone: `已改为${labels[it.status]}：` } };
      }
      case 'complete': {
        const open = tasks.filter(t => t.status !== 'completed');
        if (!open.length) return { say: '这件事已经标成完成了。' };
        return { change: { variant: 'complete', rows: open.map(t => rowFor(t, null)), patches: open.map(t => ({ id: t.id, patch: { status: 'completed' } })), voice: false, text: open.length > 1 ? `这 ${open.length} 件都标为完成吗？点一下才算：` : '是这件吗？点一下才算完成：' } };
      }
      case 'cancel':
        if (tasks.length > 1) return { change: { variant: 'cancel', rows: tasks.map(t => rowFor(t, null)), patches: [], voice, text: `这 ${tasks.length} 件都取消吗？确认后才会拿掉：` } };
        return { change: { variant: 'cancel', rows: [rowFor(first, null)], patches: [], voice, text: voice ? '语音说的取消要你点一下确认：' : '要取消这件事吗？确认后才会拿掉：' } };
      case 'retitle': {
        let title = it.title;
        if (it.from && it.from !== first.title && first.title.includes(it.from)) title = first.title.replace(it.from, it.title);
        if (title === first.title) return { say: '已经是这个名字了。' };
        // Once the new title is written, its category may be offered too (the caller does that only when the change went through).
        const guess = C.parseInput(title, 'text', cx.now).category;
        return { change: { variant: 'edit', rows: [rowFor(first, null)], diff: [{ label: '标题', from: first.title, to: title }], patches: [{ id: first.id, patch: { title } }], voice, direct, text: confirmText(o, '要这样改标题吗：'), textDone: '改好了：' },
          followCategory: guess !== first.category ? { category: guess, label: catLabel(guess) } : null };
      }
      case 'recategorize': {
        if (it.category === first.category) return { say: `「${shortOf(first)}」本来就是${catLabel(first.category)}。` };
        return { change: { variant: 'edit', rows: [rowFor(first, null)], diff: [{ label: '分类', from: catLabel(first.category), to: catLabel(it.category) }], patches: [{ id: first.id, patch: { category: it.category } }], voice, direct, text: confirmText(o, '要这样改分类吗：'), textDone: '改好了：' } };
      }
      case 'supplement': return { supplement: true };
      default: return { say: '这句话我还不会处理，可以在输入框里换个说法。' };
    }
  }

  // 顺延: one event moves by itself; with “后面的” the events after it move too, and an
  // extension pushes the later ones only as far as needed. Several or rescheduling = confirm first.
  function planDelay(it, tasks, cx, o, { voice, direct }) {
    const minutes = it.minutes || 30, way = minutes < 0 ? `提前 ${-minutes} 分钟` : `往后挪 ${minutes} 分钟`;
    if (tasks.length > 1) {
      const which = it.by === 'range' ? `${clock(it.range.from)}–${clock(it.range.to)} 的 ${tasks.length} 件` : it.by === 'selected' ? `选中的 ${tasks.length} 件` : `这 ${tasks.length} 件`;
      return planShiftChange(tasks, minutes, { text: `${which}都${way}，要这样吗？`, lead: `${which}都${way}，时长不变`, redo: o.text || '' });
    }
    const anchor = tasks[0];
    if (!it.viaModel && it.all && it.by !== 'range' && minutes > 0 && /延长|加长|多了|超时|拖了|拖长/.test(o.text || '')) return planExtendChange(anchor, minutes, cx, o, { voice, direct: false });
    if (it.all && it.by !== 'range' && minutes > 0) {
      const rest = cx.tasks.filter(t => t.date === anchor.date && hasTime(t) && !isMulti(t) && !isFixed(t, cx.now) && t.start >= anchor.start).sort((a, b) => a.start - b.start);
      return planShiftChange(rest.length ? rest : [anchor], minutes, { text: `「${shortOf(anchor)}」和后面的都往后挪 ${minutes} 分钟：`, lead: `「${shortOf(anchor)}」和后面的 ${Math.max(0, rest.length - 1)} 件都往后挪 ${minutes} 分钟，时长不变`, redo: o.text || '' });
    }
    const plan = planShift([anchor], minutes);
    if (!plan.patches.length) return { say: `「${shortOf(anchor)}」${plan.rows[0].blocked}。` };
    return { change: { variant: 'time', rows: plan.rows, patches: plan.patches, continuations: plan.continuations, voice, direct, text: confirmText(o, minutes < 0 ? '要这样提前吗：' : '要这样顺延吗：'), textDone: `已${way}：` } };
  }
  // 一句话改几项: every field the form names, for one event or several, written at once and undone at once. An end becomes a
  // length from the start (the new one, or the event's own); a reminder that is given a length becomes an event.
  const STATUS_LABEL = { planned: '规划', in_progress: '进行中', postponed: '已延后' };
  function planChange(c, tasks, cx, o, { voice, direct }) {
    const timed = ['date', 'start', 'duration', 'end'].some(key => c[key] !== undefined);
    const rows = [], patches = [];
    for (const t of tasks) {
      if (timed && isMulti(t)) return { say: `「${shortOf(t)}」是跨天事项，按全天安排，没有具体时间可以改。` };
      const start = c.start ?? t.start, patch = {};
      let duration = c.duration ?? null;
      if (c.end !== undefined) {
        if (!Number.isFinite(start)) return { say: `「${shortOf(t)}」还没有开始时间，先告诉我几点开始。` };
        if (c.end <= start) return { say: `结束要晚于开始（${clock(start)}）。` };
        duration = c.end - start;
      }
      const point = C.isPoint(t) && duration === null;
      if (c.date !== undefined && c.date !== t.date) patch.date = c.date;
      if (c.start !== undefined && c.start !== t.start) patch.start = c.start;
      if (point && patch.start !== undefined) patch.duration = C.pointDuration(c.start);
      if (duration !== null && (duration !== t.duration || t.durationEstimated)) Object.assign(patch, { duration, durationEstimated: false, ...(C.isPoint(t) ? { point: null } : {}) });
      const length = patch.duration ?? t.duration;
      if (timed && Number.isFinite(start) && Number.isFinite(length) && start + length > 1440) return { say: `改到 ${clock(start)} 会跨过 24:00，跨日的事请分成两条记录。` };
      for (const key of ['title', 'category', 'status']) if (c[key] !== undefined && c[key] !== t[key]) patch[key] = c[key];
      if (!Object.keys(patch).length) continue;
      rows.push(rowFor(t, timed ? { date: patch.date ?? t.date, start, duration: length, ...(point ? { point: t.point } : {}) } : null));
      patches.push({ id: t.id, patch });
    }
    if (!patches.length) return { say: tasks.length > 1 ? '这几件本来就是这样。' : `「${shortOf(tasks[0])}」本来就是这样。` };
    const others = [c.title !== undefined && `标题改成「${c.title}」`, c.category !== undefined && `分类改成${catLabel(c.category)}`,
      c.status !== undefined && `状态改成${STATUS_LABEL[c.status]}`].filter(Boolean);
    const one = patches.length === 1, base = { voice, direct: direct && one, text: confirmText(o, '要这样改吗：'), textDone: '改好了：' };
    if (timed) return { change: { variant: patches.some(p => p.patch.date) ? 'day' : 'time', rows, patches, ...(others.length ? { lead: `同时${others.join('，')}` } : {}), ...base } };
    const first = tasks.find(t => t.id === patches[0].id);
    const diff = [c.title !== undefined && { label: '标题', from: one ? first.title : '原标题', to: c.title },
      c.category !== undefined && { label: '分类', from: one ? catLabel(first.category) : '原分类', to: catLabel(c.category) },
      c.status !== undefined && { label: '状态', from: one ? C.taskState(first, cx.now).label : '原状态', to: STATUS_LABEL[c.status] }].filter(Boolean);
    return { change: { variant: 'edit', rows, diff, patches, ...base } };
  }
  // Several events made longer or shorter by the same minutes, each on its own (the events after them stay).
  function planResize(tasks, minutes, cx) {
    const rows = [], patches = [];
    for (const t of tasks) {
      if (!hasTime(t) || isMulti(t) || t.durationEstimated || C.isPoint(t)) continue;
      const duration = t.duration + minutes;
      if (duration < STEP || t.start + duration > 1440) continue;
      rows.push(rowFor(t, { date: t.date, start: t.start, duration }));
      patches.push({ id: t.id, patch: { duration } });
    }
    if (!patches.length) return { say: '这几件都没有能这样改的时长：没有明确时长、太短，或会跨过 24:00。' };
    const way = minutes > 0 ? `延长 ${minutes} 分钟` : `缩短 ${-minutes} 分钟`;
    return { change: { variant: 'time', rows, patches, voice: false, direct: false, text: `这 ${patches.length} 件都${way}，要这样吗？`, textDone: `已${way}：` } };
  }
  // Several events moved together, durations kept.
  function planShiftChange(list, minutes, { text, lead, redo }) {
    const plan = planShift(list, minutes);
    if (!plan.patches.length) return { say: `没有能往后挪的：${plan.rows[0]?.blocked || '这些事都不在可以顺延的状态'}。` };
    return { change: { variant: 'replan', rows: plan.rows, patches: plan.patches, continuations: plan.continuations, affected: plan.patches.length, lead, redo, text } };
  }
  // A longer event, and the later events of that day pushed only as far as needed.
  function planExtendChange(anchor, minutes, cx, o, { voice, direct, followers }) {
    if (anchor.durationEstimated) return { say: '这件事还没有明确时长，请直接告诉我要设为多久。' };
    const plan = planExtend(followers === false ? [] : cx.tasks, anchor, minutes, { now: cx.now });
    if (plan.error) return { say: plan.error };
    if (!plan.affected) {
      const to = plan.rows[0].to;
      return { change: { variant: 'time', rows: plan.rows, patches: plan.patches, continuations: plan.continuations, voice, direct, text: confirmText(o, `「${shortOf(anchor)}」延长 ${minutes} 分钟，要这样吗：`), textDone: `已延长到 ${clock(to.start + to.duration)}：` } };
    }
    return { change: {
      variant: 'replan', rows: plan.rows, patches: plan.patches, continuations: plan.continuations, affected: plan.affected,
      lead: `「${shortOf(anchor)}」延长 ${minutes} 分钟，后面的依次往后挪，时长不变`,
      only: { label: `只延长${shortOf(anchor)}` }, redo: o.text || '', text: `按时间往后顺，影响 ${plan.affected} 件：`
    } };
  }

  // A draft is not an event yet: it is edited in place, so the answer is the fields to write, or why not.
  // { edit: patch } · { refuse: text } (shown as the draft card's warning) · { cancel: true }.
  function planDraftEdit(it, card, today) {
    const f = card.fields, length = Number.isInteger(f.duration) && f.durationEstimated !== true ? f.duration : null;
    switch (it.type) {
      case 'move': {
        const at = it.clock, patch = { start: at.start };
        if (at.date) patch.date = at.date;
        if (Number.isInteger(at.duration)) Object.assign(patch, { duration: at.duration, durationEstimated: false });
        return { edit: patch };
      }
      case 'moveDay': {
        // A multi-day draft keeps its span, as planDays does for events.
        const date = it.date || C.addDays(today, it.days || 1);
        return { edit: isMulti(f) ? { date, endDate: C.addDays(f.endDate, dayDiff(f.date, date)) } : { date } };
      }
      case 'delay': return f.start === null ? { refuse: '这张草稿还没有开始时间，先告诉我几点。' } : { edit: { start: f.start + (it.minutes || 30) } };
      case 'extend': return length === null ? { refuse: '这张草稿还没有定时长，先告诉我大概做多久。' } : { edit: { duration: length + it.minutes, durationEstimated: false } };
      case 'shorten':
        if (length === null) return { refuse: '这张草稿还没有定时长，先告诉我大概做多久。' };
        return length - it.minutes < STEP ? { refuse: '已经很短了，不能再缩了。' } : { edit: { duration: length - it.minutes, durationEstimated: false } };
      case 'setDuration': return { edit: { duration: it.duration, durationEstimated: false } };
      case 'change': {
        const c = it.changes, patch = {};
        if (c.status !== undefined) return { refuse: '这还是草稿，加入日程以后才能调整状态。' };
        for (const key of ['date', 'start', 'title', 'category']) if (c[key] !== undefined) patch[key] = c[key];
        const start = c.start ?? f.start;
        if (c.end !== undefined) {
          if (start === null) return { refuse: '这张草稿还没有开始时间，先告诉我几点。' };
          if (c.end <= start) return { refuse: `结束要晚于开始（${clock(start)}）。` };
        }
        const duration = c.end !== undefined ? c.end - start : c.duration;
        if (duration !== undefined) Object.assign(patch, { duration, durationEstimated: false });
        return { edit: patch };
      }
      case 'retitle': return { edit: { title: it.from && it.from !== f.title && f.title.includes(it.from) ? f.title.replace(it.from, it.title) : it.title } };
      case 'recategorize': return { edit: { category: it.category } };
      case 'setStatus': return { refuse: '这还是草稿，加入日程以后才能调整状态。' };
      case 'complete': return { refuse: '这还是草稿，点「确认加入日程」才进日程。' };
      // Cancelling a draft keeps it in the card pack (as 「不加了」 does); it is no event, so nothing waits for a confirm.
      case 'cancel': return { cancel: true };
      case 'supplement': return { refuse: '草稿还不能加子事项，确认加入日程以后再补。' };
      default: return { refuse: '这句话我还不会用在草稿上，可以换个说法。' };
    }
  }

  return {
    copy, queryCriteria, queryRows, nextQueryRows, queryLabel, helpReply, preflight, policy: Policy, rangeIn, STEP, minutesIn, periodOf, snap, busy, freeSlots, suggestWindow, sliderPick, dragSlider, durationText, findTasks, findByClock, clockIn, intent,
    clock, span, weekday, monthDay, relativeDay, dayLabel, shortDay, dividerLabel, needsDivider, DIVIDER_GAP, shortTitle, timeRemainder, parseRangeText,
    isFixed, hasTime, isMulti, dayDiff, planExtend, planShift, planDays, remainingToday, freeReply, placeSlots, parsePlace, parseSupplement, syncFacts,
    fromForm, recoveryTasks, planRestore, deletionToken, unsupportedReply, MAX_GROUP, dayWord, rowFor, catLabel, planTargets, planEdit, planDelay, planShiftChange, planExtendChange, planDraftEdit
  };
});
