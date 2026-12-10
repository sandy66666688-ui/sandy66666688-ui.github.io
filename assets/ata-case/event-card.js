(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATAEventCard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Pure rules of the schedule event card (Figma 日程卡/事件). Sizes are in design pixels:
  // one hour is 82.35 of them at the 1069-wide window, so a card's tier depends on its length only.

  const HOUR = 82.35;
  const MINUTE = HOUR / 60;
  // The settings palette is shared by every event surface and the native snapshot.
  const palette = Object.freeze(['#45bfb5', '#6c64e3', '#ee449f', '#ff9147', '#8dbe34', '#1c4c48', '#2b2b2b']);
  const defaultColors = Object.freeze({ work: '#45bfb5', life: '#ff9147', health: '#8dbe34', social: '#ee449f', learn: '#6c64e3', other: '#2b2b2b' });
  const categoryOf = category => Object.hasOwn(defaultColors, category) ? category : 'other';
  const hexOf = (category, overrides) => {
    const id = categoryOf(category), custom = overrides?.[id];
    return palette.includes(custom) ? custom : defaultColors[id];
  };

  // 0 rows: just “...”; 1: title; 2: + time; 3: + length; 4: + notes.
  const tiers = [[16, '15', 0], [32, '30', 0], [48, '60', 1], [64, '90', 2], [99, '120', 3]];
  function tierOf(height) {
    const hit = tiers.find(([limit]) => height < limit);
    return hit ? { tier: hit[1], rows: hit[2] } : { tier: 'long', rows: 4 };
  }

  const remindText = { before15: '15分钟后开始', soon: '即将开始', left15: '剩余15分钟', ending: '即将结束' };
  // upcoming() items already fall inside the 15-minute window; the last 5 minutes read as “即将”.
  function remindOf(kind, minutes) {
    if (kind === 'start') return minutes <= 5 ? 'soon' : 'before15';
    if (kind === 'end') return minutes <= 5 ? 'ending' : 'left15';
    return null;
  }

  const pad = value => String(value).padStart(2, '0');
  const clock = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  // “13:30-14:00”; the end being dragged shows as “···”.
  function timeText(start, end, drag) {
    if (drag === 'top') return `··· -${clock(end)}`;
    if (drag === 'bottom') return `${clock(start)}- ···`;
    return `${clock(start)}-${clock(end)}`;
  }
  // Under an hour “45min”; from an hour up “2h” or “1h30min”.
  const durationText = (minutes, drag) => {
    if (drag) return '···min';
    if (minutes < 60) return `${minutes}min`;
    return `${Math.floor(minutes / 60)}h${minutes % 60 ? `${minutes % 60}min` : ''}`;
  };

  return { HOUR, MINUTE, palette, defaultColors, categoryOf, hexOf, tierOf, remindText, remindOf, clock, timeText, durationText };
});
