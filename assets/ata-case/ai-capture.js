(function(root, factory) {
  const api = factory(root.ATACore || (typeof require === 'function' ? require('./core.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ATAAICapture = api;
})(globalThis, function(C) {
  'use strict';
  const copy = value => JSON.parse(JSON.stringify(value));
  const hasMultipleClockMentions = text => {
    const pattern = /(?:凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间|今晚|明晚|今早|明早)?\s*(?:\d{1,2}[:：]\d{1,2}|[零〇一二两三四五六七八九十\d]{1,3}\s*[点时](?:半|一刻|三刻|\d{1,2}分?)?)/g;
    const matches=[...String(text).matchAll(pattern)];
    if(matches.length===2 && /^\s*(?:到|至|—|–|-)\s*$/.test(String(text).slice(matches[0].index+matches[0][0].length,matches[1].index)))return false;
    return matches.length > 1;
  };
  // Compare persisted content, not object identity: sync may replace a notebook during a request.
  const fingerprint = card => JSON.stringify(card);
  const groupFingerprint = (state, id) => JSON.stringify(state.cards.filter(card => card.id === id || card.aiGroup === id));
  function validateResult(value) {
    if (!value || !Array.isArray(value.drafts) || value.drafts.length < 1 || value.drafts.length > 8) throw Error('AI 整理结果无效，请重试或手动核对。');
    const invalid = () => { throw Error('AI 返回的日期或事项格式无效，原文已保留。'); };
    return value.drafts.map(d => {
      if (!d || typeof d.title !== 'string' || !d.title.trim() || d.title.length > 500 ||
          (d.category !== null && !C.categories.some(c => c.id === d.category)) || typeof d.notes !== 'string' || d.notes.length > 300 ||
          typeof d.needsReview !== 'boolean') return invalid();
      if (d.date !== null && (typeof d.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ||
          C.dateKey(new Date(d.date + 'T12:00:00')) !== d.date)) return invalid();
      if (d.start !== null && (!Number.isInteger(d.start) || d.start < 0 || d.start >= 1440)) return invalid();
      if (d.duration !== null && (!Number.isInteger(d.duration) || d.duration < 1 || d.duration > 1440)) return invalid();
      if (d.start !== null && d.duration !== null && d.start + d.duration > 1440) return invalid();
      // `point` (a reminder with one time point) only makes sense with a start and no length; anything else is dropped,
      // and a start without a length is a start reminder even when the model forgot to say so (语句拆解规则六).
      const point=d.start!==null && d.duration===null?(d.point==='end'?'end':'start'):null;
      return {title:d.title.trim(),date:d.date,start:d.start,duration:d.duration,category:d.category ?? C.categoryFor(d.title),needsReview:d.needsReview,notes:d.notes,...(point?{point}:{})};
    });
  }
  function applyResult(state, id, expected, response, {expectedGroup} = {}) {
    const source = state.cards.find(c => c.id === id);
    if (!source || source.formalWriteStatus !== 'pending_confirmation' || fingerprint(source) !== expected) return state;
    if (expectedGroup !== undefined && groupFingerprint(state, id) !== expectedGroup) return state;
    const oldSiblings = expectedGroup === undefined ? [] : state.cards.filter(card => card.aiGroup === id && card.id !== id);
    if (oldSiblings.some(card => card.formalWriteStatus !== 'pending_confirmation')) return state;
    const drafts = validateResult(response);
    if (state.cards.length - oldSiblings.length + drafts.length - 1 > 10000) throw Error('卡包容量不足，原文已保留，请先整理卡包。');
    let next = copy(state);
    const oldIds = new Set(oldSiblings.map(card => card.id));
    next.cards = next.cards.filter(card => !oldIds.has(card.id));
    const capturedAt = new Date(source.createdAt);
    if(!Number.isFinite(capturedAt.getTime()))throw Error('原始记录时间无效，请手动核对草稿。');
    const parts=new Intl.DateTimeFormat('en',{timeZone:source.aiTimezone || undefined,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(capturedAt);
    const part=type=>parts.find(p=>p.type===type).value;
    const capturedDate=`${part('year')}-${part('month')}-${part('day')}`;
    for (const [index, draft] of drafts.entries()) {
      let card;
      if (index === 0) card = next.cards.find(c => c.id === id);
      else {
        const result = C.captureDraft(next, source.rawInput, source.inputMethod, capturedAt);
        next = result.state; card = result.card;
      }
      // Model IDs, statuses, links and actions are deliberately never copied.
      card.processedContent = draft.title;
      card.fields = {...card.fields, title:draft.title, processedContent:draft.title,
        date:draft.date || capturedDate, dateEstimated:draft.date === null, start:draft.start,
        duration:draft.point ? C.pointDuration(draft.start) : draft.duration, durationEstimated:draft.duration === null,
        category:draft.category, lane:'single', needsReview:true};
      if(draft.point)card.fields.point=draft.point; else delete card.fields.point;
      if(source.aiTimezone)card.aiTimezone=source.aiTimezone;
      card.aiStatus = 'ready'; card.aiGroup = id;
      card.aiNotes = [draft.date === null ? '日期待确认，暂放在记录当天。' : '', draft.duration === null && !draft.point ? '时长待确认。' : '', draft.category === null ? '分类未指定。' : '', draft.notes].filter(Boolean).join(' ');
      delete card.aiError;
    }
    return next;
  }
  // Build the whole group off-state before the host saves anything. Retrying the same
  // request returns the existing group, including edits/confirmations made since capture.
  function captureDrafts(state, raw, method, now, requestId, modelDrafts) {
    const existing = requestId && state.cards.find(c => c.idempotencyKey === requestId);
    if (existing) return {state, card:existing, cards:state.cards.filter(c => c.id === existing.id || c.aiGroup === existing.id)};
    const drafts = modelDrafts === undefined ? C.parseDrafts(raw, method, now) : validateResult({drafts:modelDrafts});
    const captured = C.captureDraft(state, raw, method, now, requestId, {strict:true});
    if (!drafts) {
      if (hasMultipleClockMentions(raw)) {
        const title = String(raw).trim();
        captured.card.fields = {...captured.card.fields, title, processedContent:title, start:null, duration:null,
          durationEstimated:true, category:null, needsReview:true};
        delete captured.card.fields.point;
        captured.card.processedContent = title;
        captured.card.aiNotes = '包含多个时间点，尚不能可靠拆分，先保留原文，不猜测事件时间和分类。';
      } else captured.card.aiNotes = C.draftText(raw).notes;
      return {...captured, cards:[captured.card]};
    }
    const next = applyResult(captured.state, captured.card.id, fingerprint(captured.card), {drafts});
    const cards = next.cards.filter(c => c.aiGroup === captured.card.id);
    if (modelDrafts === undefined) for (const [i, card] of cards.entries()) {
      delete card.aiStatus;
      card.aiNotes = drafts[i].notes;
    }
    return {state:next, card:cards[0], cards};
  }
  return {validateResult, fingerprint, groupFingerprint, applyResult, captureDrafts};
});
