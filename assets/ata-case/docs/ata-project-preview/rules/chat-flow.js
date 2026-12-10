(function (root, factory) {
  const load = (name, file) => root && root[name] ? root[name] : (typeof require === 'function' ? require(file) : null);
  const api = factory(load('ATACore', './core.js'), load('ATAChatCore', './chat-core.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATAChatFlow = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C, Chat) {
  'use strict';
  // What happens to one sentence before anything is done with it: a pending question it may answer, whether the
  // model (chat-intent) is asked, how a failed request falls back to the local rules, and which events the answer is
  // about. The desktop chat (chat.js) and the iPhone app (ios/, in JavaScriptCore) both call this file, so a change to
  // the model or this flow reaches both. Nothing here draws or writes: callers pass the notebook in and act on the result.
  const Policy = Chat.policy;
  const uuid = () => globalThis.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, value => {
    const random = Math.random() * 16 | 0;
    return (value === 'x' ? random : random & 3 | 8).toString(16);
  });

  // This round the local precheck is off: with a model available it reads every ordinary sentence, and the local rules only
  // answer an option that is already decided, an entry without a model, or a call that failed. The earlier gate (which sentences
  // skipped the model: LOCAL_ONLY, RESOLVED_EDITS) is in the git history of this file at siera 9d992b1.
  // Failures after which the local rules still answer (the request never reached a working model).
  const FALLBACK_KINDS = ['network', 'service', 'auth', 'rate', 'quota'];
  // Model validation errors do not invalidate a complete local create.
  const DRAFT_VALIDATION_CODES = ['invalid_start', 'invalid_duration', 'invalid_date', 'invalid_title', 'crosses_midnight',
    'invalid_drafts', 'invalid_draft_meta', 'needs_review', 'invalid_filled', 'filled_without_value'];

  // One conversation's memory: the question waiting for an answer, the model's quota segment, and the user's sentences.
  const session = () => ({ pendingInput: null, conversationId: null, conversationTurns: 0, turns: [], queryContext: null, availability: null });

  // The server accepts five model attempts per conversation UUID. Continue
  // with a new quota segment after five; daily and weekly caps still apply.
  function conversationId(s) {
    if (!s.conversationId || s.conversationTurns >= 5) {
      s.conversationId = uuid();
      s.conversationTurns = 0;
    }
    s.conversationTurns++;
    return s.conversationId;
  }

  // What the user said, not the sentence rebuilt from a pending question or an option: only their words go to the model.
  // Keep more than a request carries, so it can say how many earlier sentences it left out (ponytail: count stops growing past 100).
  function remember(s, turn) {
    s.turns.push(turn);
    if (s.turns.length > 100) s.turns.shift();
  }

  // Only approved fields of the current draft or event cross the LLM boundary, in the shape of the model's own drafts:
  // a drawing-only length (durationEstimated, such as a reminder's 15 minutes) is no length, and needsReview and notes
  // are always there (a draft's notes are what its AI organizing wrote). Full chat history, entity IDs and the task list stay local.
  function modelDraft(task) {
    if (!task) return undefined;
    const draft = Object.fromEntries(['title', 'date', 'start', 'duration', 'point', 'category', 'filled']
      .filter(key => Object.prototype.hasOwnProperty.call(task, key)).map(key => [key, task[key]]));
    if (task.durationEstimated) draft.duration = null;
    draft.needsReview = task.needsReview === true;
    draft.notes = String((task.isDraft ? task.aiNotes : typeof task.notes === 'string' ? task.notes : '') || '').slice(0, 300);
    return draft;
  }

  // cx: { snap (the notebook: tasks, cards), now, date (viewed day), tasks, drafts (task-shaped, isDraft), sel (selected tasks), focus }.
  const localIntent = (text, cx) => {
    const it = Chat.intent(text, { now: cx.now, date: cx.date, tasks: cx.tasks, drafts: cx.drafts, selected: cx.sel.length ? cx.sel.at(-1) : null, focus: cx.focus });
    if (it.type === 'place' && !it.date) it.date = C.parseInput(text, 'text', cx.now).date;
    return it;
  };

  // Keep query scope separate from edit focus. Only short, unambiguous query follow-ups
  // inherit it; a new action/topic or 30 minutes of inactivity discards it. No diary rows uploaded.
  function queryFollowup(text, s, cx) {
    const previous = s.queryContext;
    if (!previous || cx.now.getTime() - previous.at > 30 * 60000 || cx.now.getTime() < previous.at) return null;
    if (/^(?:请|帮我)?(?:查看|查询|列出|看看)/.test(text) ||
        !/^(?:那|那么|其中|这些|它们)/.test(text) && /(?:今天|明天|后天|昨天|前天).*(?:有哪些|有什么|有啥|安排|事情|事项|日程)/.test(text)) return null;
    const remainder = text.replace(/^(?:那么|那|其中|这些|它们)/, '')
      .replace(/今天|明天|后天|昨天|前天|上午|下午|晚上|中午|早上|凌晨|哪些|哪件|什么|事情|事项|事件|安排|日程|完成了|已完成|未完成|没完成|没做完|没做|规划中|待开始|进行中|已延后|全部|所有|不分状态|工作类|生活类|健康类|社交类|学习类|其他类|还|的|有|是|在|呢|了|吗|[，,。？?！!\s]/g, '');
    if (remainder || !/(?:那|那么|其中|哪些|哪件|呢|[?？])/.test(text)) return null;
    if (!['day', 'range', 'find'].includes(previous.it.kind)) return null;
    const it = { ...previous.it, ...Chat.queryCriteria(text, cx.now) };
    delete it.matches;
    if (/今天|明天|后天|昨天|前天/.test(text)) {
      it.kind = 'day'; it.date = C.parseInput(text, 'text', cx.now).date;
      delete it.from; delete it.to; delete it.ids;
    }
    if (it.kind === 'find') it.matches = Chat.queryRows(cx.tasks, it, cx.now);
    return it;
  }
  function rememberQuery(s, it, cx) {
    s.queryContext = it.type === 'query' ? { at: cx.now.getTime(), it: Object.fromEntries(
      ['type', 'kind', 'date', 'from', 'to', 'status', 'category', 'keywords', 'period', 'ids'].filter(key => it[key] !== undefined).map(key => [key, it[key]])) } : null;
  }

  function modelTargets(it, cx) {
    if (['restore','purge'].includes(it.type)) return [];
    const targets = it.tasks?.length ? it.tasks : it.task ? [it.task] : [];
    return targets.map(task => {
      const kind = task.isDraft ? 'draft' : 'task', id = task.isDraft ? task.cardId || task.id : task.id;
      return { kind, id, revision: C.entityRevision(cx.snap, kind, id) };
    });
  }
  const currentTarget = (cx, target) => target.kind === 'draft'
    ? cx.drafts.find(task => task.cardId === target.id)
    : cx.tasks.find(task => task.id === target.id);
  // The same intent about the events as they are now; null when one of them is gone.
  function retarget(it, cx, targets) {
    if (!targets.length) return it;
    const items = targets.map(target => currentTarget(cx, target));
    if (items.some(item => !item)) return null;
    const byId = new Map(items.map(item => [item.id, item]));
    return { ...it, task: it.task ? byId.get(it.task.id) : null,
      tasks: it.tasks?.map(task => byId.get(task.id)),
      matches: it.matches?.map(task => byId.get(task.id)).filter(Boolean) };
  }

  const availabilityStale = '刚才的时间方案已经失效，请按最新安排重新提出改期；没有修改日程。';

  // All occupancy stays local, including read-only calendar rows. Use half-open intervals: an event ending at 10:30
  // does not overlap one starting then. Multi-day/all-day rows fill the day; midnight overflow is clipped per local date.
  function availabilityBusy(cx, date, exclude) {
    const rows = [], seen = new Set();
    for (const [source, events] of [['ata', cx.tasks], ['apple', cx.calendar || []]]) for (const [index, event] of events.entries()) {
      if (!event || source === 'ata' && event.id === exclude || event.status === 'cancelled') continue;
      let start, end;
      // calendarDays (desktop and phone) represents an all-day Apple event by null start and duration.
      if (event.endDate && event.endDate !== event.date || event.allDay === true || source === 'apple' && event.start === null && event.duration === null) {
        if (event.date > date || (event.endDate || event.date) < date) continue;
        start = 0; end = 1440;
      } else {
        if (!Number.isFinite(event.start)) continue;
        const offset = event.date === date ? 0 : event.date === C.addDays(date, -1) ? -1440 : null;
        if (offset === null) continue;
        const point = C.isPoint(event);
        start = Math.max(0, event.start + offset - (point ? 10 : 0));
        end = Math.min(1440, point ? event.start + offset + 10 : event.durationEstimated ? 1440 + offset : event.start + offset + event.duration);
        if (!(end > start)) continue;
      }
      const key = `${source}:${event.id || index}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ id: key, title: String(event.title || '未命名'), category: event.category || null, date, start, duration: end - start,
        source, point: C.isPoint(event) ? event.point : null, pointStart: C.isPoint(event) ? event.start : null, durationEstimated: event.durationEstimated === true && !C.isPoint(event) });
    }
    return rows.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  }
  const overlapping = (rows, to) => rows.filter(row => row.start < to.start + to.duration && row.start + row.duration > to.start);
  const occupancySignature = rows => JSON.stringify(rows);
  const availabilityLive = (s, id, cx) => Boolean(s.availability && id && s.availability.id === id && cx.now.getTime() >= s.availability.at && cx.now.getTime() - s.availability.at < 30 * 60000);
  const availabilityRange = to => `${Chat.clock(to.start)}–${Chat.clock(to.start + to.duration)}`;

  // A proposed change plus a time question is one pending round. These functions only return render/write plans; choosing
  // a requirement never writes, and a later confirmation must pass validateAvailability against a fresh notebook.
  function planAvailability(it, cx, o, s) {
    if (it.type === 'availability') return chooseAvailability(s, it.token, it.mode, cx);
    if (!it.availability || it.type === 'clarify') return null;
    const found = Chat.planTargets(it, cx, o);
    if (!found.tasks) return found.say ? { say: found.say } : { say: '先确认要改哪一件事，再检查新时段；请说出日期、时间或先选中它。' };
    const tasks = found.tasks, task = tasks[0];
    if (tasks.length !== 1 || task.isDraft || task.endDate && task.endDate !== task.date || C.isPoint(task) || task.durationEstimated || !Number.isInteger(task.start) || !(task.duration > 0))
      return { say: '请先选定一件有明确开始时间和时长的单日事项，再检查改期后的时间。' };
    const previous = it.availabilityContinuation && availabilityLive(s, it.availabilityContinuation, cx) ? s.availability : null;
    if (it.availabilityContinuation && (!previous || previous.target.id !== task.id || C.entityRevision(cx.snap, 'task', task.id) !== previous.target.revision)) return { say: availabilityStale };
    const baseline = previous ? { ...task, ...(previous.proposed || previous.to) } : task;
    const plan = Chat.planEdit({ ...it, all: false, followers: false }, [baseline], { ...cx, tasks: [], today: cx.today || C.dateKey(cx.now) }, { ...o, method: 'voice' });
    if (!plan.change) return plan;
    const change = plan.change, to = change.rows[0]?.to;
    if (change.patches.length !== 1 || change.continuations?.length || !to || to.start < 0 || to.start + to.duration > 1440)
      return { say: '这次改期会跨过午夜，请先拆成两条记录，再检查各自的时间。' };
    if (previous) {
      change.rows = [Chat.rowFor(task, to)];
      change.patches = [{ id: task.id, patch: { ...previous.change.patches[0].patch, ...change.patches[0].patch, date: to.date, start: to.start, duration: to.duration } }];
    }
    const pending = s.availability = { id: uuid(), at: cx.now.getTime(), stage: 'choice', target: modelTargets({ task }, cx)[0],
      change: { ...change, direct: false, voice: previous?.change.voice || o.method === 'voice' }, to: { ...to }, mode: it.availability };
    return chooseAvailability(s, pending.id, it.availability, cx);
  }

  function chooseAvailability(s, id, mode, cx) {
    if (!availabilityLive(s, id, cx)) return { say: availabilityStale };
    const pending = s.availability;
    if (mode === 'cancel') { s.availability = null; return { say: '好的，保留原时间。' }; }
    if (!['ask', 'exclusive', 'parallel'].includes(mode)) return { say: '请说明希望调整到什么时间。' };
    pending.mode = mode;
    if (!currentTarget(cx, pending.target) || C.entityRevision(cx.snap, pending.target.kind, pending.target.id) !== pending.target.revision) {
      s.availability = null; return { say: '这件事已有新的修改或已被删除，请按最新内容重新提出改期；没有修改日程。' };
    }
    const original = pending.to, busy = availabilityBusy(cx, original.date, pending.target.id);
    let to = { ...original }, rows = overlapping(busy, to);
    const name = pending.change.rows[0].title, day = Chat.dayWord(to.date, C.dateKey(cx.now));
    const uncertain = busy.some(row => row.durationEstimated) ? '\n有事项的时长待补充，暂按当天剩余时间检查。' : '';
    if (mode === 'exclusive') {
      const from = Math.max(to.start, to.date === C.dateKey(cx.now) ? Math.ceil((cx.now.getHours() * 60 + cx.now.getMinutes()) / 5) * 5 : 0);
      const slot = Chat.freeSlots(busy.map(row => ({ ...row, point: null })), to.date, from, 1440, to.duration)[0];
      if (!slot) {
        pending.stage = 'choice';
        pending.question = `「${Chat.shortTitle(name)}」需要${Chat.durationText(to.duration)}单独时间，${day} ${Chat.clock(from)}之后没有连续空档。要改到哪天或哪个时段？`;
        return timePlan({ type: 'place', title: name, duration: to.duration, date: to.date, period: [from, 1440], exclude: pending.target.id }, cx);
      }
      to.start = slot.start;
      rows = overlapping(busy, to);
    }
    // Every preview gets a fresh token: an earlier choice/preview must not confirm different patches after a new answer.
    pending.id = uuid();
    pending.stage = 'preview'; pending.mode = mode; pending.proposed = to;
    pending.question = `「${Chat.shortTitle(name)}」拟改到${day} ${availabilityRange(to)}，${rows.length ? '有其他事项重叠，可以继续讨论换时间' : '没有其他已定时事项'}；尚未确认保存。`;
    pending.signature = occupancySignature(rows);
    const row = pending.change.rows[0], patch = { ...pending.change.patches[0].patch, start: to.start };
    const spans = overlapSpans(rows, to), crowded = rows.length >= 2;
    const summary = crowded ? `加上「${name}」后，这段时间会比较拥挤，要不要考虑换个时间呀？`
      : spans.length ? `加上「${name}」后，${spans.map(span => availabilityRange({ start: span.start, duration: span.end - span.start })).join('、')}会有两件事同时进行哦。`
      : `这段时间没有其他已定时的事项，可以容纳「${name}」。`;
    const text = `改期后是 ${day} ${availabilityRange(to)}。\n${summary}`;
    const change = { ...pending.change, variant: 'time', direct: false, text: text + uncertain, availabilityId: pending.id,
      availabilityRows: rows, rows: [{ ...row, to }], patches: [{ id: pending.target.id, patch }], continuations: [],
      textDone: `已将「${name}」改到 ${availabilityRange(to)}。` };
    pending.preview = change;
    return { change };
  }

  function overlapSpans(rows, to) {
    const cuts = [...new Set([to.start, to.start + to.duration, ...rows.flatMap(row => [Math.max(to.start, row.start), Math.min(to.start + to.duration, row.start + row.duration)])])].sort((a, b) => a - b);
    const spans = [];
    for (let i = 1; i < cuts.length; i++) {
      const start = cuts[i - 1], end = cuts[i], count = rows.filter(row => row.start < end && row.start + row.duration > start).length;
      if (!count || start === end) continue;
      const last = spans.at(-1);
      if (last && last.end === start && last.count === count) last.end = end;
      else spans.push({ start, end, count });
    }
    return spans;
  }

  // A single source of time arithmetic and factual copy; callers only render it and offer navigation/selection.
  function timePlan(it, cx) {
    if (!(it.type === 'place' || it.type === 'query' && it.kind === 'free')) return null;
    const dates = [], first = it.from || it.date || cx.date, last = it.to || first;
    if (!Policy.queryDays({ kind: 'range', from: first, to: last }, C.dateKey(cx.now), cx.date)) return { say: '请确认要查看哪一天或哪个日期范围。' };
    // queryDays already bounds the accepted range to 31 local days; inspect all of it.
    for (let date = first; date <= last; date = C.addDays(date, 1)) dates.push(date);
    const period = it.period || [480, 1320], slots = [], recommendations = [];
    const today = C.dateKey(cx.now); let uncertain = false;
    for (const date of dates) {
      if (date < today) continue;
      const from = Math.max(period[0], date === today ? Math.ceil((cx.now.getHours() * 60 + cx.now.getMinutes()) / 5) * 5 : 0);
      const busy = availabilityBusy(cx, date, it.exclude); uncertain ||= busy.some(row => row.durationEstimated);
      const gaps = from < period[1] ? Chat.freeSlots(busy.map(row => ({ ...row, point: null })), date, from, period[1], 1) : [];
      for (const gap of gaps) {
        slots.push({ ...gap, date });
        if (it.duration && gap.end - gap.start >= it.duration && recommendations.length < 3)
          recommendations.push({ date, start: gap.start, end: gap.start + it.duration, duration: it.duration, why: '这段时间没有其他已定时事项' });
      }
    }
    const longest = slots.slice().sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.date.localeCompare(b.date) || a.start - b.start)[0];
    const periodNames = { '0,360': '凌晨', '300,480': '清晨', '360,540': '早上', '480,720': '上午', '660,840': '中午', '780,1080': '下午', '1020,1140': '傍晚', '1080,1380': '晚上' };
    const day = date => {
      const word = Chat.dayWord(date, today), part = periodNames[period.join(',')];
      if (part === '晚上' && ['今天', '明天'].includes(word)) return word === '今天' ? '今晚' : '明晚';
      return part ? word + part : `${word} ${Chat.clock(period[0])}–${Chat.clock(period[1])}内`;
    };
    const supplement = longest ? `你已有的时间安排里，${day(longest.date)}最长的连续空档是 ${Chat.clock(longest.start)}–${Chat.clock(longest.end)}，共 ${Chat.durationText(longest.end - longest.start)}。`
      : '你已有的时间安排里，这个范围内暂时没有连续空档。';
    const lead = it.type !== 'place' ? '' : recommendations.length ? `可以安排「${it.title}」${Chat.durationText(it.duration)}，下面这些时段放得下。`
      : `这个时段暂时没有连续${Chat.durationText(it.duration)}的空档哦。`;
    return { say: [lead, supplement, uncertain ? '部分事项的时长待补充，空档按保守范围计算。' : ''].filter(Boolean).join('\n'),
      ...(longest ? { showSlot: longest } : {}), slots, recommendations, title: it.title, date: first };
  }

  function validateAvailability(s, id, cx) {
    if (!availabilityLive(s, id, cx) || s.availability.stage !== 'preview') return { error: availabilityStale };
    const pending = s.availability;
    if (!currentTarget(cx, pending.target) || C.entityRevision(cx.snap, pending.target.kind, pending.target.id) !== pending.target.revision)
      return { error: '这件事已有新的修改或已被删除，请重新提出改期；没有修改日程。' };
    const rows = overlapping(availabilityBusy(cx, pending.proposed.date, pending.target.id), pending.proposed);
    if (occupancySignature(rows) !== pending.signature)
      return { error: '这个时段的安排刚刚发生了变化，请重新检查时间后再确认；没有修改日程。' };
    return { ok: true };
  }
  function endAvailability(s, id) { if (s.availability?.id === id) s.availability = null; }
  function availabilityChange(s, id, cx) {
    const checked = validateAvailability(s, id, cx);
    return checked.error ? checked : { change: s.availability.preview };
  }


  // A bare time answers the pending time question; an explicit new command starts fresh.
  function resume(pending, text, now) {
    if (/(?:改|挪|调|删|取消|查询|记|买|开会)/.test(text) || !(Chat.clockIn(text, now) || /^(?:今天|明天|后天|大后天|下周[一二三四五六日天])$/.test(text))) return text;
    if (pending.invalidClock) return pending.text.replace(pending.invalidClock, text);
    if (pending.append) return pending.text + text;
    if (pending.edit) return `改到${text}`;
    return text;
  }

  function interpretForm(form, cx) {
    const it = Chat.fromForm(form, cx);
    if (it && form.responses) it.responses = form.responses.map(part => interpretForm(part, cx)).filter(Boolean);
    return it;
  }

  // The first half of an answer, up to the model's reply. o: { cx, askModel, method, entry, pendingQuestion, localOnly,
  // preset (cx → an intent already decided), current (false once the conversation changed while waiting) }.
  // The model (chat-intent) only names the request; finding the events, planning and confirming stay with the caller,
  // and when it is off, unreachable, over quota or unsure, the local rules answer as before.
  // Returns one of { stop } (say nothing), { say }, { ask } (a preflight question; the next sentence may answer it),
  // { notice, stop }, or { it, targets, asked, modelIt, notice } to settle against the notebook as it is after the wait.
  async function understand(text, s, { cx, askModel, method = 'text', entry = 'bar', pendingQuestion = '', localOnly = false, preset, current = () => true }) {
    if (!pendingQuestion && s.question && cx.now.getTime() - s.question.at < 30 * 60000 && cx.now.getTime() >= s.question.at) pendingQuestion = s.question.text;
    const pending = s.availability;
    if (pending) {
      if (!availabilityLive(s, pending.id, cx)) s.availability = null;
      else {
        pendingQuestion = pending.question || `「${Chat.shortTitle(pending.change.rows[0].title)}」拟改到 ${availabilityRange(pending.proposed || pending.to)}，尚未确认保存。`;
        cx = { ...cx, sel: [], focus: currentTarget(cx, pending.target) || null };

      }
    }
    if (s.pendingInput) {
      const pending = s.pendingInput;
      s.pendingInput = null;
      text = resume(pending, text, cx.now);
    }
    // An option built from a known event arrives already decided (`preset`), read against the latest notebook.
    const decided = preset?.(cx);
    // Its event was confirmed or cancelled after the question: the option no longer applies, and its label is not a new command.
    if (preset && !decided) return { text, say: '刚才那件事已经确认或取消了，这个选项不再适用；需要的话再说一次。' };
    const modelFirst = !decided && !localOnly && Boolean(askModel);
    // The local reading is still made: it answers when no model can, and says what the sentence looked like to the rules.
    let it = decided || queryFollowup(text, s, cx) || localIntent(text, cx);
    if (it.type !== 'query') s.queryContext = null;
    const missing = !decided && !modelFirst && Chat.preflight(text, it);
    if (missing) {
      s.pendingInput = { text, invalidClock: missing.invalidClock, append: missing.append, edit: missing.edit };
      return { text, ask: missing };
    }
    const localType = it?.type || null;
    if (!modelFirst) {
      if (s.availability && !decided) return { text, say: '这次改期仍待确认。可以确认预览、保留原时间，或在 AI 可用时继续讨论其他时间。' };
      if (entry === 'bar' && (it.type === 'query' || it.type === 'help') && askModel) {
        try {
          await askModel(text, { entry, method, conversationId: conversationId(s), admitOnly: true });
        } catch (error) {
          if (!current() || error.code === 'account_changed') return { text, stop: true };
          const failure = Policy.failure(error);
          return { text, notice: failure.message, stop: true, failure };
        }
      }
      if (!current()) return { text, stop: true };
      rememberQuery(s, it, cx);
      return { text, it, targets: [] };
    }
    const clock = globalThis.performance || Date, started = clock.now();
    // The model's answer is a checked form (chat-constraints validateForm, run again in createAsk). Help documents the local
    // search found go with the sentence as material; whether it is a how-to question is still the model's call.
    let op, failure = null, notice = '', error = null;
    const ask = async extra => {
      try {
        return { op: await askModel(text, {
          method, entry, conversationId: conversationId(s), selectedCount: cx.sel.length > 1 ? cx.sel.length : 0,
          draft: modelDraft(cx.sel.length === 1 ? cx.sel[0] : cx.focus), pendingQuestion, turns: s.turns,
          ...(it.type === 'help' && it.help?.length ? { help: it.help } : {}), ...extra
        }), error: null };
      } catch (caught) { return { op: null, error: caught }; }
    };
    ({ op, error } = await ask({}));
    // 读取日程: the model asked for the days only the events can answer for, or answered a question about the schedule, whose
    // days go back with it so its closing question is about what is there (owner's rule, 2026-10-25). The account must have
    // agreed; the second request carries those days (chat-constraints.js scheduleContext), and its answer may name events
    // by ref only. A query keeps its first answer's conditions and takes only the closing question from the second; a second
    // answer that fails, or is not a query, leaves the first as it was.
    let refs = null, shared = 0, read = null;
    if (!error && (op?.action === 'read' || op?.action === 'query')) {
      const first = op.action === 'query' ? op : null;
      const range = first ? Policy.queryDays(op.query, C.dateKey(cx.now), cx.date) : op.range;
      read = range && { range, asked: op.understanding };
      const slice = range && askModel.scheduleAllowed?.() && current() ? Policy.scheduleContext(range, { tasks: cx.tasks, calendar: cx.calendar || [] }) : null;
      if (!first) op = null;
      if (slice) {
        ({ op, error } = await ask({ schedule: slice.schedule }));
        if (!error) { refs = slice.refs; shared = slice.schedule.events.length; read.shown = shared; }
        if (op?.action === 'read') op = null;
        // A question stays the question it was: what it looks at is the first answer's (another day or filter never replaces
        // it), and a second answer that is no longer a query never turns a look into a change.
        if (first && !error && op?.action === 'query') op = { ...first, ...(op.ask ? { ask: op.ask } : {}), ...(op.responses ? { responses: op.responses } : {}), received: op.received };
        else if (first && current() && error?.code !== 'account_changed') { op = first; error = null; refs = null; shared = 0; read.failed = true; }
      } else if (first) read = null;
    }
    if (error) {
      if (!current() || error.code === 'account_changed') return { text, stop: true };
      failure = Policy.failure(error);
      // A refused form: the model's attempts and why each was refused go with the failure, for the local bad-case record.
      if (error.attempts) failure.attempts = error.attempts;
      // A read-only answer (the local rules read it as a question about the schedule or the help) still needs the service's
      // admission, as before: when the call fails nothing is answered, and the notice says why.
      if (entry === 'bar' && (it.type === 'query' || it.type === 'help')) return { text, notice: failure.message, stop: true, failure };
      // Only when the model was making a new event too: a refused query or edit ("那后天呢", "算了，还是三点")
      // must not turn the sentence itself into a draft; keep a complete local create pending instead of discarding it.
      const creating = it?.type === 'create' && (!error.intent || error.intent === 'create');
      if (creating && (failure.kind === 'format' || failure.form || DRAFT_VALIDATION_CODES.includes(failure.code))) it = { ...it, localFallback: true };
      else {
        notice = failure.message;
        if (!FALLBACK_KINDS.includes(failure.kind) || (!creating && error.intent)) return { text, notice, stop: true, failure };
        // Preserve a pending local draft without triggering another cloud enrichment.
        if (creating) it = { ...it, localFallback: true };
      }
      op = null;
    }
    // No answer from a model (signed out, switched off, not deployed, or the call failed): the local reading answers, as it does
    // offline. A read-only answer still needs the service's admission, and the local rules ask what is missing before they act.
    if (!op && modelFirst) {
      if (entry === 'bar' && (it.type === 'query' || it.type === 'help')) {
        try {
          await askModel(text, { entry, method, conversationId: conversationId(s), admitOnly: true });
        } catch (error) {
          if (!current() || error.code === 'account_changed') return { text, stop: true };
          const refused = Policy.failure(error);
          return { text, notice: refused.message, stop: true, failure: refused };
        }
      }
      if (!current()) return { text, stop: true };
      const missing = Chat.preflight(text, it);
      if (missing) {
        s.pendingInput = { text, invalidClock: missing.invalidClock, append: missing.append, edit: missing.edit };
        return { text, ask: missing };
      }
    }
    let recoveryRefs = null;
    if (!error && ['restore','purge_deleted'].includes(op?.action) && askModel.loadRecovery) {
      try {
        const loaded = await askModel.loadRecovery();
        if (!current())return {text,stop:true};
        if (loaded)cx={...cx,snap:loaded,tasks:loaded.tasks};
        const entries=Chat.recoveryTasks(cx.snap,cx.now,op.action==='purge_deleted').filter(t=>!op.target?.date || t.date===op.target.date);
        if (entries.length && askModel.scheduleAllowed?.()) {
          const events=[], refs={};
          for (const entry of entries) {
            const t=entry, line={ref:events.length+1,title:String(t.title).slice(0,200),date:t.date,start:t.start ?? null,duration:t.durationEstimated?null:t.duration,
              category:t.category || null,done:t.status==='completed',source:'ata',deletedAt:C.recoveryEntries(cx.snap,cx.now).find(e=>e.card.id===t.cardId)?.deletedAt || cx.now.toISOString()};
            if(events.length>=100 || JSON.stringify(events).length+JSON.stringify(line).length>15000)break;
            events.push(line);refs[line.ref]=t.id;
          }
          const before=op, recovery={events,...(events.length<entries.length?{omitted:entries.length-events.length}:{})};
          const next=await ask({recovery});
          if(next.error)throw next.error;
          if(!['restore','purge_deleted','clarify','unsupported'].includes(next.op?.action) || next.op?.action!==before.action && ['restore','purge_deleted'].includes(next.op?.action))throw Error('恢复范围未确认，原记录没有改动。');
          op=next.op;recoveryRefs=refs;
        }
      } catch(e) {return {text,stop:true,notice:e.message || '读取删除历史失败，没有恢复或新建任何事项。'};}
    }
    const elapsedMs = Math.max(0, Math.round(clock.now() - started));
    if (!current()) return { text, stop: true };
    const modelIt = op && interpretForm(op, { text, now: cx.now, date: cx.date, tasks: cx.tasks, drafts: cx.drafts, selected: cx.sel, focus: cx.focus, refs, recoveryRefs, snap: cx.snap });
    // The local bad-case record of this answer (docs/LLM_ACTION_FORM.md §9): what the model understood and wrote, what the
    // checks made of it, and whether it read the schedule. Kept on the device; the app adds what it then did.
    const chain = { understanding: op?.understanding ?? null, form: op?.received?.form ?? null, refill: op?.received?.refill ?? null,
      ...(read ? { read } : {}), ...(error?.attempts ? { refused: error.attempts } : {}) };
    let interpreted = modelIt || it;
    if (pending && s.availability?.id === pending.id) {
      if (modelIt?.type === 'availability') interpreted = { ...modelIt, token: pending.id };
      else if (!modelIt) return { text, say: '这次改期还没有保存，可以继续说明想调整到什么时间。', notice, failure };
      else if (['clarify', 'unsupported', 'chitchat'].includes(modelIt.type)) interpreted = modelIt;
      else {
        const targets = modelTargets(modelIt, cx);
        const timed = ['move', 'moveDay', 'delay', 'extend', 'shorten', 'setDuration'].includes(modelIt.type) || modelIt.type === 'change' && Object.keys(modelIt.changes).every(key => ['date', 'start', 'end', 'duration'].includes(key));
        if (timed && targets.length === 1 && targets[0].id === pending.target.id)
          interpreted = { ...modelIt, availability: modelIt.availability || pending.mode, availabilityContinuation: pending.id };
        else s.availability = null;
      }
    }
    if (interpreted.type === 'availability' && !interpreted.token) return { text, say: availabilityStale };
    const questions = [interpreted, ...(interpreted.responses || [])].flatMap(part => part.type === 'clarify' ? [part.question] : part.ask ? [part.ask.question] : []);
    s.question = questions.length ? { text: questions.join('；'), at: cx.now.getTime() } : null;
    rememberQuery(s, interpreted, cx);
    // `shared`: how many events this answer was given, so the reply can say so.
    return { text, it: interpreted, modelIt: modelIt || null, asked: true, targets: modelTargets(interpreted, cx), notice, failure, shared: modelIt ? shared : 0,
      diagnostic: { entry, method, localType, modelIntent: op?.action || null, outcome: op ? 'model' : 'fallback', elapsedMs, chain } };
  }

  // The second half: the understood intent against the notebook as it is now (cx read again after the model's wait).
  // Returns { it, diagnostic }, or { gone } when a target was deleted meanwhile, or { conflict, it } when one was changed.
  function settle(step, cx) {
    if (['restore','purge'].includes(step.it?.type) && step.it.deletionToken !== Chat.deletionToken(cx.snap)) {
      return {it: {type: 'clarify', question: '可恢复记录已经变化，请重新说明要恢复哪些事项。', options: []}};
    }
    let it = step.asked ? retarget(step.it, cx, step.targets) : step.it, diagnostic;
    if (step.asked) {
      const { outcome, elapsedMs, ...head } = step.diagnostic;
      diagnostic = { ...head, finalType: it?.type || null, diverged: !!(head.localType && it?.type && head.localType !== it.type), outcome, elapsedMs };
    }
    if (it === null) return { gone: true, diagnostic };
    if (step.targets.some(target => C.entityRevision(cx.snap, target.kind, target.id) !== target.revision)) return { conflict: true, it, diagnostic };
    if (it.task?.isDraft && it.type === 'remind') it = { ...it, task: null };
    if (cx.sel.length > 1 && !it.viaModel && it.by !== 'range') {
      if (['delay', 'complete', 'setStatus', 'moveDay'].includes(it.type)) it = { ...it, task: null, tasks: cx.sel, matches: cx.sel, by: 'selected' };
      else if (['move', 'extend', 'shorten', 'retitle', 'recategorize', 'supplement', 'cancel'].includes(it.type)) it = { type: 'multi-limit' };
    }
    return { it, diagnostic };
  }

  // The chat-intent request itself, for the chat and for capture. controller(): cloud.js's account controller, or null.
  // Signed out, switched off, not deployed or failing: null, and the chat's local rules answer. "Off" or "not there"
  // is remembered for ten minutes so typing stays quick.
  function createAsk(controller) {
    let pausedUntil = 0;
    const askModel = async function askModel(text, { method = 'text', entry = 'bar', conversationId, draft, pendingQuestion = '', turns, schedule, recovery, help = [], selectedCount = 0, admitOnly = false, capturedAt, timeZone: requestedTimeZone } = {}) {
      const account = controller();
      const countedRead = admitOnly;
      if (!Policy || !account) {
        if (countedRead) throw Object.assign(Error('chat_unavailable'), { status: 503, code: 'chat_unavailable' });
        if (entry === 'capture') throw Error('AI 整理服务尚未初始化，原文已保留；请稍后重试或手动核对。');
        return null;
      }
      if (!countedRead && entry !== 'capture' && Date.now() < pausedUntil) return null;
      const status = account.getStatus();
      // Capture has always attempted its cloud enrichment and lets the controller
      // return the local fallback when it is signed out or not configured. Chat
      // turns still skip that attempt early so ordinary local actions stay fast.
      if (countedRead && !status.user) throw Object.assign(Error('signed_out'), { status: 401, code: 'signed_out' });
      if (countedRead && !status.configured) throw Object.assign(Error('chat_unavailable'), { status: 503, code: 'chat_unavailable' });
      if (entry !== 'capture' && (!status.configured || !status.user)) return null;
      const source = method === 'voice' ? 'voice' : 'text', body = String(text || '').trim().slice(0, 5000);
      if (!body) return null;
      let timeZone = requestedTimeZone || 'Asia/Shanghai';
      if (!requestedTimeZone) { try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone; } catch {} }
      try {
        const allowedEntries = ['bar', 'task', 'reminder', 'draft', 'capture'];
        const modelEntry = allowedEntries.includes(entry) ? entry : 'bar';
        const payload = { schemaVersion: Policy.VERSION, promptVersion: Policy.PROMPT_VERSION, entry: modelEntry, source,
          text: body, capturedAt: capturedAt || new Date().toISOString(), timeZone, conversationId: conversationId || uuid(), requestId: uuid() };
        if (admitOnly) payload.admitOnly = true;
        // Only the shared request projection may cross the LLM boundary: earlier
        // sentences only as its bounded `recent`, never ATA's replies, entity IDs,
        // the task list, or arbitrary card fields.
        if ((schedule || recovery) && status.aiConsent !== Policy.SCHEDULE_CONSENT_VERSION) throw Object.assign(Error('schedule_consent_required'), { status: 403, code: 'schedule_consent_required' });
        if (!admitOnly) {
          const projected = Policy.requestContext({ draft, pendingQuestion, turns, schedule: modelEntry === 'bar' ? schedule : undefined, recovery: modelEntry === 'bar' ? recovery : undefined });
          if (projected.draft) payload.draft = projected.draft;
          if (modelEntry !== 'capture') payload.context = projected.context;
          // Several selected events: only how many.
          if (modelEntry === 'bar' && selectedCount > 1) payload.selectedCount = selectedCount;
        }
        if (modelEntry === 'bar' && !admitOnly && Array.isArray(help) && help.length) payload.helpSources = help.slice(0, 3).map(item => item.id);
        // What the device checks the chat bar's form against: the clock it said (for “X分钟后”), what it carried.
        const events = payload.context?.schedule?.events || [];
        const formContext = { entry: 'bar', text: body, localTime: Policy.roundedClock(payload.capturedAt, timeZone).localTime, current: payload.draft ?? null,
          selectedCount: payload.selectedCount || 0, recoveryShown: payload.context?.recovery?.events?.length || 0, shown: events.length, readOnly: events.filter(event => event.source === 'apple').map(event => event.ref) };
        const accountId = status.user?.id || '';
        const result = await Policy.requestOnceWithRetry(
          async () => {
            const response = await account.chatIntent(payload);
            if (response?.enabled === false) return response;
            if (response?.admitted === true && admitOnly) return response;
            // The chat bar gets the form as the model wrote it and runs the same check and arithmetic; capture keeps its shape.
            if (modelEntry === 'capture') {
              const checked = Policy.validateOperation(response?.operation, { entry: modelEntry, source, text: body });
              if (!checked.ok) throw Object.assign(Error(checked.error || 'invalid_result'), { status: 502, code: checked.error || 'invalid_result' });
              return { ...response, operation: checked.value };
            }
            const checked = Policy.validateForm(response?.form, formContext);
            if (!checked.ok) throw Object.assign(Error(checked.error), { status: 502, code: checked.error, form: true, attempts: [{ error: checked.error, form: response?.form ?? null }] });
            if ([checked.value, ...(checked.value.responses || [])].some(part => part.action === 'help' && part.sources.some(source => !payload.helpSources?.includes(source.id))))
              throw Object.assign(Error('invalid_help_source'), { status: 502, code: 'invalid_help_source', form: true });
            // What came over the wire stays beside the checked form: the form as written, and a refill the server asked for.
            return { ...response, operation: { ...checked.value, received: { form: response.form, refill: response.refill || null } } };
          },
          { current: () => {
            const now = controller()?.getStatus?.();
            return !!now && (now.user?.id || '') === accountId;
          } }
        );
        if (result?.enabled === false) {
          if (countedRead) throw Object.assign(Error('chat_unavailable'), { status: 503, code: 'chat_unavailable' });
          if (entry !== 'capture') { pausedUntil = Date.now() + 600000; return null; }
          throw Error('AI 整理服务尚未启用，原文已保留；请联系开发者检查 ATA_CHAT_ENABLED。');
        }
        // The request callback already checked the answer, and nothing from the
        // model may steer a write without passing that shared policy.
        return result.operation;
      } catch (error) {
        if (entry !== 'capture' && [0, 404, 503].includes(error.status)) pausedUntil = Date.now() + 600000;
        // Capture and chat both need the same typed error at their boundary: capture
        // preserves the raw input, while chat maps this error to safe local copy.
        // Swallowing configured-service failures here would silently hide the reason
        // and make the UI fall back without telling the user what happened.
        throw error;
      }
    };
    // Whether this account agreed to let the model read the days it asks for (设置 › 隐私与协议 › AI 理解).
    askModel.loadRecovery = async () => controller()?.getStatus?.().user ? controller().readRecovery() : null;
    askModel.scheduleAllowed = () => controller()?.getStatus?.().aiConsent === Policy.SCHEDULE_CONSENT_VERSION;
    return askModel;
  }

  return Object.freeze({ session, conversationId, remember, modelDraft, localIntent, modelTargets, currentTarget, retarget, resume, understand, settle, createAsk, planAvailability, chooseAvailability, validateAvailability, endAvailability, availabilityChange, availabilityBusy, timePlan, overlapSpans });
});
