(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATADaySummary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Pure rules of the 往日总结卡 (Figma 日程卡/日总结): the card shown above the first event
  // when a past day is open. It only reads the day's tasks; nothing here writes anything.

  // Minutes may arrive fractional (“1.33小时” is stored as 79.8): everything shown is whole minutes, as core.formatTime does.
  const pad = value => String(value).padStart(2, '0');
  const clock = minutes => { const whole = Math.round(minutes); return `${pad(Math.floor(whole / 60))}:${pad(whole % 60)}`; };
  const isTimed = task => Number.isFinite(task.start) && Number.isFinite(task.duration) && task.duration > 0 && task.start + task.duration <= 1440;

  // “上午8点”, “下午3点半”, “晚上8点15分”: the day is split the way it is spoken.
  function spokenTime(total) {
    const minutes = Math.round(total);
    const hour = Math.floor(minutes / 60), minute = minutes % 60;
    const period = minutes < 300 ? '凌晨' : minutes < 720 ? '上午' : minutes < 780 ? '中午' : minutes < 1080 ? '下午' : '晚上';
    const shown = hour > 12 ? hour - 12 : hour;
    return `${period}${shown}点${minute === 0 ? '' : minute === 30 ? '半' : `${minute}分`}`;
  }

  // “45分钟”, “2小时”, “6小时20分”.
  function spanText(total) {
    const minutes = Math.round(total);
    if (minutes < 60) return `${minutes}分钟`;
    const hours = Math.floor(minutes / 60), rest = minutes % 60;
    return rest ? `${hours}小时${rest}分` : `${hours}小时`;
  }

  // “9月28日”; another year than today's gets the year in front.
  function dateWords(dateKey, todayKey) {
    const [year, month, day] = dateKey.split('-').map(Number);
    const sameYear = !todayKey || dateKey.slice(0, 4) === todayKey.slice(0, 4);
    return `${sameYear ? '' : `${year}年`}${month}月${day}日`;
  }

  // Everything the card shows for one day, or null when the day has no timed event to anchor it.
  // `isMissed(task)` tells which unfinished events are past their time (and so can be re-added).
  function summarize(tasks, { dateKey, todayKey, isMissed = () => false } = {}) {
    const whole = task => (Number.isFinite(task.start) && Number.isFinite(task.duration) && task.duration > 0 ? { ...task, start: Math.round(task.start), duration: Math.max(1, Math.round(task.duration)) } : task);
    const live = tasks.filter(task => task.status !== 'cancelled').map(whole);
    const timed = live.filter(isTimed);
    if (!timed.length) return null;
    const firstStart = Math.min(...timed.map(task => task.start));
    const lastEnd = Math.max(...timed.map(task => task.start + task.duration));
    const done = live.filter(task => task.status === 'completed');
    const unfinished = live.filter(task => task.status !== 'completed');
    // A placeholder length (durationEstimated) is nobody's measurement, so it never makes “the longest”.
    const longest = done.filter(task => isTimed(task) && task.durationEstimated !== true).reduce((best, task) => (!best || task.duration > best.duration ? task : best), null);
    const span = Math.max(lastEnd - firstStart, 1);
    // Parts alternate prose / user text (odd indexes), so the caller can isolate the title when it draws it.
    const summaryParts = !done.length
      ? [`这一天安排了 ${live.length} 件事，还没有一件点过确认完成。`]
      : longest
        ? [`这一天你办成了 ${done.length} 件事，最长的一段是「`, longest.title, `」，${spanText(longest.duration)}。`]
        : [`这一天你办成了 ${done.length} 件事。`];
    const retry = unfinished.filter(isMissed).sort((a, b) => (a.start ?? 2000) - (b.start ?? 2000))[0];
    return {
      dateKey,
      opening: `人类，${dateWords(dateKey, todayKey)}的${spokenTime(firstStart)}，你来了。`,
      summary: summaryParts.join(''), summaryParts,
      firstStart, lastEnd,
      startLabel: clock(firstStart), endLabel: clock(lastEnd),
      done: done.length, total: live.length, unfinished: unfinished.length,
      retryId: retry ? retry.id : null,
      segments: timed.map(task => ({
        id: task.id, title: task.title, category: task.category,
        start: task.start, end: task.start + task.duration, duration: task.duration, done: task.status === 'completed', estimated: task.durationEstimated === true,
        left: (task.start - firstStart) / span * 100, width: task.duration / span * 100
      }))
    };
  }

  // The events running at one minute of the day, for the hover on the strip; they overlap freely.
  const runningAt = (segments, minute) => segments.filter(segment => segment.start <= minute && minute < segment.end);

  return { clock, spokenTime, spanText, dateWords, summarize, runningAt };
});
