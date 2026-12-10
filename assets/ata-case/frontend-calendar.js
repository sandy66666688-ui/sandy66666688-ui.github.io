(function (root, factory) {
  const core = typeof module === 'object' && module.exports ? require('./core.js') : root && root.ATACore;
  const api = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATACalendar = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';

  const modes = ['day', 'week', 'month'];
  const pad = value => String(value).padStart(2, '0');
  const keyOf = date => `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

  function dateOf(key) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
    if (!match) throw new TypeError('日期无效');
    // Calendar arithmetic at local noon avoids UTC date shifts and DST midnight gaps.
    const date = new Date(2000, Number(match[2]) - 1, Number(match[3]), 12);
    date.setFullYear(Number(match[1]));
    if (keyOf(date) !== key) throw new TypeError('日期无效');
    return date;
  }

  function validateMode(mode) {
    if (!modes.includes(mode)) throw new TypeError('查看范围无效');
  }

  function chineseDate(date, year = true) {
    return `${year ? `${date.getFullYear()}年` : ''}${date.getMonth() + 1}月${date.getDate()}日`;
  }

  function range(dateKey, mode) {
    validateMode(mode);
    const start = dateOf(dateKey);
    const end = dateOf(dateKey);
    if (mode === 'week') {
      start.setDate(start.getDate() - (start.getDay() + 6) % 7);
      end.setTime(start.getTime());
      end.setDate(end.getDate() + 6);
    } else if (mode === 'month') {
      start.setDate(1);
      end.setMonth(end.getMonth() + 1, 0);
    }
    const dates = [];
    const cursor = new Date(start.getTime());
    while (cursor <= end) {
      dates.push(keyOf(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return {
      start: keyOf(start),
      end: keyOf(end),
      dates,
      title: mode === 'day' ? chineseDate(start) : mode === 'month' ? `${start.getFullYear()}年${start.getMonth() + 1}月` : `${chineseDate(start)}–${chineseDate(end, start.getFullYear() !== end.getFullYear())}`
    };
  }

  function shift(dateKey, mode, delta) {
    validateMode(mode);
    if (!Number.isInteger(delta)) throw new TypeError('翻页数量无效');
    const date = dateOf(dateKey);
    if (delta === 0) return dateKey;
    if (mode === 'month') {
      // Keep the day of month where it exists; 31 January moves to the last day of February.
      const day = date.getDate();
      date.setDate(1);
      date.setMonth(date.getMonth() + delta);
      const last = new Date(date.getTime());
      last.setMonth(last.getMonth() + 1, 0);
      date.setDate(Math.min(day, last.getDate()));
    } else date.setDate(date.getDate() + delta * (mode === 'week' ? 7 : 1));
    return keyOf(date);
  }

  // Monday-first rows covering the whole month; neighbouring days fill the first and last rows.
  function monthGrid(dateKey) {
    const first = dateOf(dateKey);
    first.setDate(1);
    const month = first.getMonth();
    const cursor = new Date(first.getTime());
    cursor.setDate(cursor.getDate() - (cursor.getDay() + 6) % 7);
    const weeks = [];
    do {
      const week = [];
      for (let i = 0; i < 7; i += 1) {
        week.push({ date: keyOf(cursor), inMonth: cursor.getMonth() === month });
        cursor.setDate(cursor.getDate() + 1);
      }
      weeks.push(week);
    } while (cursor.getMonth() === month);
    return { month: keyOf(first).slice(0, 7), weeks };
  }

  // Mainland China public holidays and weekend workdays, from the State Council notice of
  // 2025-11-04 (《关于2026年部分节假日安排的通知》). Years without a notice fall back to weekends.
  const holidayPeriods = {
    2026: [
      ['元旦', '2026-01-01', '2026-01-03'], ['春节', '2026-02-15', '2026-02-23'], ['清明', '2026-04-04', '2026-04-06'],
      ['劳动节', '2026-05-01', '2026-05-05'], ['端午', '2026-06-19', '2026-06-21'], ['中秋', '2026-09-25', '2026-09-27'],
      ['国庆', '2026-10-01', '2026-10-07']
    ]
  };
  const makeupWorkdays = { 2026: ['2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10'] };

  function dayKind(dateKey) {
    const date = dateOf(dateKey);
    const year = date.getFullYear();
    for (const [name, start, end] of holidayPeriods[year] || []) {
      if (dateKey >= start && dateKey <= end) return { kind: 'holiday', name, label: dateKey === start ? name : '' };
    }
    if ((makeupWorkdays[year] || []).includes(dateKey)) return { kind: 'makeup', name: '调休上班', label: '班' };
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    return { kind: weekend ? 'weekend' : 'workday', name: '', label: '' };
  }

  // Keep the reader aligned with core.js: only untimed spans under 60 days are multi-day items.
  // Malformed or foreign values are read as single-day items instead of rejecting the notebook.
  const maxSpanDays = 60;
  function spanEnd(task) {
    const start = task?.date, end = task?.endDate;
    if (typeof start !== 'string' || typeof end !== 'string' || end <= start) return start;
    if (task.start !== null && task.start !== undefined) return start;
    try {
      const startDate = dateOf(start), endDate = dateOf(end);
      const days = Math.round((endDate.getTime() - startDate.getTime()) / 86400000);
      if (days <= 0 || days >= maxSpanDays) return start;
    } catch { return start; }
    return end;
  }
  const isMultiDay = task => spanEnd(task) !== task.date;
  const covers = (task, dateKey) => task.date <= dateKey && dateKey <= spanEnd(task);

  // Midnight reminders belong to the next calendar date, but the previous day's
  // night needs a visible boundary marker too. The returned clone is display-only:
  // it keeps the original id and fields while carrying the same reminder at 24:00.
  function midnightMirrors(tasks, dateKey) {
    const next = shift(dateKey, 'day', 1);
    return (Array.isArray(tasks) ? tasks : []).filter(task =>
      task && task.status !== 'cancelled' && task.date === next && !isMultiDay(task) &&
      core && typeof core.isPoint === 'function' && core.isPoint(task) && task.start === 0
    ).map(task => ({ ...task, date: dateKey, start: 1440, midnightMirror: true, sourceDate: task.date }));
  }

  // Lays multi-day items over one row of consecutive dates. Items sharing dates take separate
  // lanes; segments cut at the row edge remember that the item continues before or after it.
  function spanSegments(tasks, dates) {
    const first = dates[0];
    const last = dates[dates.length - 1];
    const lanes = [];
    return tasks
      .filter(task => task.status !== 'cancelled' && isMultiDay(task) && task.date <= last && spanEnd(task) >= first)
      .sort((a, b) => a.date.localeCompare(b.date) || spanEnd(b).localeCompare(spanEnd(a)) || String(a.id).localeCompare(String(b.id)))
      .map(task => {
        const end = spanEnd(task);
        const start = task.date < first ? 0 : dates.indexOf(task.date);
        const stop = end > last ? dates.length - 1 : dates.indexOf(end);
        let lane = lanes.findIndex(taken => taken < start);
        if (lane < 0) lane = lanes.length;
        lanes[lane] = stop;
        return { task, start, end: stop, lane, continuesBefore: task.date < first, continuesAfter: end > last };
      });
  }

  // One day of the week timetable (Figma 周视图优化 1363:10), in design pixels. Items that overlap, directly or through others,
  // form a group and share its lanes; an item nothing overlaps takes the whole column. Two lanes share the 160 column; from three
  // lanes on a lane stays 74 wide and the day's column grows instead of squeezing the cards. `column` is the item's lane from
  // core.layoutTasks (inner column filled first); a group renumbers the lanes it uses. Touching ends do not overlap.
  const weekColumn = 160, weekLane = 74, weekGap = 4, weekPad = 4;
  function weekDayLayout(items) {
    const groups = [];
    let group = null, reach = -Infinity;
    for (const item of items.slice().sort((a, b) => a.start - b.start || b.duration - a.duration)) {
      if (!group || item.start >= reach) { group = []; groups.push(group); reach = -Infinity; }
      group.push(item);
      reach = Math.max(reach, item.start + item.duration);
    }
    const lanesOf = members => [...new Set(members.map(item => item.column))].sort((a, b) => a - b);
    const most = groups.reduce((count, members) => Math.max(count, lanesOf(members).length), 1);
    const width = most <= 2 ? weekColumn : weekPad * 2 + most * weekLane + (most - 1) * weekGap;
    const placed = new Map();
    for (const members of groups) {
      const lanes = lanesOf(members), lane = (width - weekPad * 2 - (lanes.length - 1) * weekGap) / lanes.length;
      for (const item of members) placed.set(item.id, { x: weekPad + lanes.indexOf(item.column) * (lane + weekGap), w: lane });
    }
    return { width, placed };
  }

  function stateOf(task, now) {
    if (core && typeof core.taskState === 'function') return core.taskState(task, now).key;
    if (['completed', 'postponed', 'in_progress'].includes(task.status)) return task.status;
    if (!Number.isFinite(task.start)) return 'planned';
    const start = dateOf(task.date);
    start.setHours(0, task.start, 0, 0);
    const elapsed = (now.getTime() - start.getTime()) / 60000;
    if (elapsed < 0) return elapsed >= -15 ? 'near' : 'planned';
    if (task.durationEstimated !== true && Number.isFinite(task.duration) && task.duration > 0 && elapsed >= task.duration) return 'missed';
    return 'in_progress';
  }

  function summarize(tasks, dateKey, now = new Date()) {
    dateOf(dateKey);
    const daily = tasks.filter(task => covers(task, dateKey) && task.status !== 'cancelled');
    const result = { total: daily.length, completed: 0, inProgress: 0, postponed: 0, untimed: 0, occupiedMinutes: 0, freeMinutes: 1440, estimated: false };
    const intervals = [];
    for (const task of daily) {
      const state = stateOf(task, now);
      if (state === 'completed') result.completed += 1;
      if (state === 'in_progress') result.inProgress += 1;
      if (state === 'postponed') result.postponed += 1;
      if (!Number.isFinite(task.start) || !Number.isFinite(task.duration) || task.duration <= 0) {
        result.untimed += 1;
        continue;
      }
      const start = Math.max(0, Math.min(1440, task.start));
      const end = Math.max(0, Math.min(1440, task.start + task.duration));
      if (end > start) {
        intervals.push([start, end]);
        if (task.durationEstimated === true) result.estimated = true;
      }
    }
    // A task that runs past midnight still occupies time here; count that spillover in this
    // day's occupancy instead of silently dropping it. It stays counted in total/state on its
    // own task.date — only the occupied-minutes accounting follows the clock past 24:00.
    const priorKey = shift(dateKey, 'day', -1);
    for (const task of tasks) {
      if (task.date !== priorKey || task.status === 'cancelled') continue;
      if (!Number.isFinite(task.start) || !Number.isFinite(task.duration) || task.duration <= 0) continue;
      const end = Math.min(1440, task.start + task.duration - 1440);
      if (end > 0) {
        intervals.push([0, end]);
        if (task.durationEstimated === true) result.estimated = true;
      }
    }
    intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let coveredEnd = 0;
    for (const [start, end] of intervals) {
      result.occupiedMinutes += Math.max(0, end - Math.max(start, coveredEnd));
      coveredEnd = Math.max(coveredEnd, end);
    }
    result.freeMinutes = 1440 - result.occupiedMinutes;
    return result;
  }

  return { range, shift, summarize, monthGrid, dayKind, spanEnd, isMultiDay, covers, midnightMirrors, spanSegments, weekDayLayout, holidayYears: Object.keys(holidayPeriods).map(Number) };
});
