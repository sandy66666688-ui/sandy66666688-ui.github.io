// The Mac app's chat bar, seen from the page. The bar has no page input: it hands over one sentence at a time, the page's chat
// answers it exactly as it would a typed one (chat.js with chat-core.js, and whatever it asks a model), and this file sends back what
// that made in a form the bar can draw: drafts, a question about a time, free time, a failure.
// It decides nothing about what a sentence means, but for one thing: a sentence that is only a time or a length (“十一点半”,
// “半个小时”) is the answer to the question the bar asks about a draft, and is read as the slider's time box reads it. Any other
// sentence goes to the chat, with the draft the bar has up as what it is about unless it names another event. A new engine behind
// the chat changes nothing here as long as its messages keep their cards (`draft`, `ask`, `change`) and `data.free`.
// Only the bundled macOS WebView installs window.ATADesktop.
(() => {
  'use strict';
  const desktop = window.ATADesktop;
  if (!desktop) return;
  const ACTIONS = new Set(['chatSubmit', 'chatConfirm']);
  const TEXT_LIMIT = 2000;
  // What the page's time box takes (its maxlength).
  const TIME_LIMIT = 60;
  // Only a time or a length (on a day, perhaps) is said when the page's own readers find one in the words and nothing else is left once the
  // date and time words are taken out. The page's `timeRemainder` takes them out (every form it reads: 明早, 下周三, 2026年10月6日, 十点半到十一点…),
  // so this list holds only the words that stand round a time (做到, 大概, 开始…); a date on its own is an answer the time box cannot read, and
  // is told so rather than made into an event.
  const AROUND_TIME = /做完|做到|做|大概|大约|差不多|左右|预计|估计|约|需要|用|花|要|从|在|开始|结束|完成|前|后|到|至|吧|呀|啊|嗯|的|[，,。\s]/g;
  const DATE_ONLY = /^(?:今天|今日|明天|后天|大后天|(?:下下|下|本|这)?(?:周|星期)[一二三四五六日天]|\d{4}[-/年]\d{1,2}[-/月]\d{1,2}[日号]?|\d{1,2}月\d{1,2}[日号]?)$/;
  function onlyTime(text, now) {
    if (!text || text.length > TIME_LIMIT || /不|别|没|勿|取消/.test(text)) return false;
    const Chat = window.ATAChatCore;
    if (DATE_ONLY.test(text)) return true;
    if (Chat.clockIn(text, now) === null && Chat.minutesIn(text) === null) return false;
    // Display title cleanup must not make “改成四点半” look like a bare clock answer.
    const rest = Chat.timeRemainder(text);
    return !rest.replace(AROUND_TIME, '');
  }

  const draftOf = card => ({
    cardId: card.id,
    title: card.fields.title,
    date: card.fields.date,
    start: Number.isInteger(card.fields.start) ? card.fields.start : null,
    duration: Number.isInteger(card.fields.duration) ? card.fields.duration : null,
    durationEstimated: card.fields.durationEstimated !== false,
    // A reminder (one time point, its length only for drawing): 'start' or 'end'; null for a span or no time.
    point: card.fields.point === 'start' || card.fields.point === 'end' ? card.fields.point : null,
    category: card.fields.category ?? null
  });
  const sameIds = (a, b) => a.length === b.length && a.every(id => b.includes(id));
  // What each request id was answered with: a request sent again with the same id (the bar's 重试) is answered the same way, not done
  // twice. A sentence that was slow, not lost, must not make its draft a second time. (A failure that can be tried again is not kept.)
  const answered = new Map();
  let seenScope = null;
  // Confirmed in the notebook but not yet known to be on disk (cardId → taskId): the press, made again, saves again instead of confirming again.
  const unsaved = new Map();
  // What the bar was last told about each draft: the 确认 it presses is on that, so a draft changed in the diary window since is shown
  // to it again before it is confirmed.
  const told = new Map();
  const signature = fields => JSON.stringify([fields.title, fields.date, fields.start ?? null, fields.duration ?? null, fields.durationEstimated !== false, fields.category ?? null]);
  function report(card) {
    if (told.size >= 100 && !told.has(card.id)) told.delete(told.keys().next().value);
    told.set(card.id, signature(card.fields));
    return draftOf(card);
  }

  // What the sentence made, from the chat's own messages.
  function describe(messages, snap) {
    const out = { reply: '', drafts: [], ask: false, free: null, changed: [], needsConfirm: false, warning: '' };
    for (const msg of messages) {
      if (msg.role !== 'ata') continue;
      if (msg.text) out.reply = msg.text;
      const card = msg.card;
      if (card?.kind === 'draft') {
        const stored = snap.cards.find(item => item.id === card.cardId);
        if (stored) out.drafts.push(report(stored));
        if (stored?.aiNotes && (!stored.aiStatus || stored.aiStatus === 'ready')) out.warning = [out.warning, `${stored.fields.title}：${stored.aiNotes}`].filter(Boolean).join('\n');
        if (card.error) out.warning = [out.warning, card.error].filter(Boolean).join('\n');
      } else if (card?.kind === 'notice') {
        out.reply = card.question;
        out.warning = [out.warning, card.question].filter(Boolean).join('\n');
      } else if (card?.kind === 'ask' && card.mode === 'draft') {
        out.ask = true;
      } else if (card?.kind === 'change') {
        if (card.phase === 'done') out.changed.push(...(card.patches || []).map(patch => patch.id));
        else if (card.phase === 'failed') out.warning = card.error || msg.text || '没改成。';
        else out.needsConfirm = true;
      }
      const free = msg.data?.free;
      if (free && Array.isArray(free.slots)) out.free = { date: free.date, slots: free.slots.slice(0, 12).map(slot => ({ start: slot.start, end: slot.end })) };
    }
    return out;
  }

  async function submit(m, reply, fail) {
    const Host = window.ATAHost, Entry = window.ATAChatEntry;
    const text = typeof m.text === 'string' ? m.text.trim() : '';
    if (!text) return fail('先说点什么吧。', 'unread');
    if (text.length > TEXT_LIMIT) return fail('这句话太长了，分几次说吧。', 'unread');
    if (!Entry) return fail('对话暂时不能用，内容还在。');
    // The draft the bar has up (`cardId`): a bare time or length answers its question, any other sentence is about it unless it names another.
    const draftId = typeof m.cardId === 'string' && !m.taskId ? m.cardId : '';
    if (draftId && onlyTime(text, new Date(Host.snapshot().now))) return await draftTime({ ...m, text }, reply, fail);
    // The event the bar has selected is the one the sentence is about, as a selection in the page's own bar would be.
    const before = Host.snapshot(), prior = before.selection;
    const target = typeof m.taskId === 'string' ? m.taskId : '';
    if (target && !before.tasks.some(task => task.id === target)) return fail('这件事已经不在了。', 'gone');
    // Which door the sentence came through, for an engine that cares: the bar, a selected event, or the question about an ending one.
    const entry = ['bar', 'task', 'reminder'].includes(m.entry) ? m.entry : m.taskId ? 'task' : 'bar';
    // The page's selection is lent to the sentence and given back after, unless the person chose for themselves in the meantime (or the
    // account changed). Their choices are noticed as they happen: they may come back to the selection that was lent.
    const draft = before.cards.some(card => card.id === draftId && card.formalWriteStatus === 'pending_confirmation') ? draftId : '';
    let lent = [], mine = true, chosen = false;
    const stop = Host.onChange(() => { if (!mine && !sameIds(Host.snapshot().selection, lent)) chosen = true; });
    let messages;
    try {
      Host.select(target ? [target] : [], { render: false });
      lent = Host.snapshot().selection;
      mine = false;
      messages = await Entry.run(text, { method: m.method === 'voice' ? 'voice' : 'text', entry, draft });
    } finally {
      stop();
      mine = true;
      if (!chosen && Host.snapshot().scope === before.scope && sameIds(Host.snapshot().selection, lent)) Host.select(prior, { render: false });
    }
    if (messages === null) return fail('上一句还在处理，请稍等一下。');
    const after = Host.snapshot();
    // The draft the bar had up may be gone by the sentence (cancelled): the bar is told so, and takes its card away.
    const dropped = draft && !after.cards.some(card => card.id === draft && card.formalWriteStatus === 'pending_confirmation') ? [draft] : [];
    // What the page's rules read of the sentence rides along, for the bar's bad-case feedback (internal tests).
    return reply({ ok: true, ...describe(messages, after), ...(dropped.length ? { dropped } : {}), trace: Entry.trace?.() ?? null });
  }

  // The answer to the question about a draft's time, typed in the bar: read as the slider's custom box reads it.
  async function draftTime(m, reply, fail) {
    const Host = window.ATAHost, Chat = window.ATAChatCore;
    const text = typeof m.text === 'string' ? m.text.trim() : '';
    const snap = Host.snapshot();
    const card = snap.cards.find(item => item.id === m.cardId && item.formalWriteStatus === 'pending_confirmation');
    if (!card) return fail('这条草稿已经不在待确认里。', 'gone');
    const fields = card.fields, others = snap.tasks.filter(task => task.id !== card.taskId);
    const duration = fields.durationEstimated || !Number.isInteger(fields.duration) ? 60 : fields.duration;
    const now = new Date(snap.now);
    // A day said with the time (“明天十点”, “下周三上午十点”) is the day the time is read on, against that day's free time and not the day the
    // draft was on (“后天三点” is the afternoon when that afternoon is free, whatever today looks like).
    const day = text ? Chat.clockIn(text, now)?.date || null : null;
    const date = day || fields.date, sameDay = date === fields.date;
    const free = Chat.suggestWindow(others, date, card.rawInput || fields.title, duration);
    const parsed = text ? Chat.parseRangeText(text, now, free) : null;
    // A length on its own (“半个小时”) answers a draft that already has its start.
    const lengthOnly = !parsed && text && Number.isInteger(fields.start) ? Chat.minutesIn(text) : null;
    if (!parsed && !lengthOnly) return fail('没看懂这个时间，试试 “19:30 到 20:30”。', 'unread');
    let start = parsed ? parsed.start : fields.start;
    let length = parsed ? parsed.duration : lengthOnly;
    // The draft has its start, so a later time on its own (“十一点”) is where it ends, not a new start; “十一点开始” is still a start, and a
    // time on another day is a start there.
    if (parsed && !length && sameDay && Number.isInteger(fields.start) && parsed.start > fields.start && !/开始|从/.test(text)) { length = parsed.start - fields.start; start = fields.start; }
    // A window suggestion is not a stated duration. A bare clock for an untimed
    // draft remains a one-point reminder, just like the main chat's move action.
    length = length ?? (fields.durationEstimated === false ? fields.duration : null);
    if (length !== null && start + length > 1440) return fail('结束时间不能超过当天 24:00。', 'unread');
    const res = Host.updateDraft(card.id, { start, duration: length, durationEstimated: length === null, ...(sameDay ? {} : { date }) }, { commit: true });
    if (res.error) return fail(res.error);
    return reply({ ok: true, drafts: [report(res.card)], ask: false, warning: res.saved === false ? '这个时间暂时没能保存到本机，请先重试保存。' : '',
                   trace: { entry: 'bar', text, method: 'text', intent: { type: 'draftTime', start, duration: length, ...(sameDay ? {} : { date }) } } });
  }

  // The draft is in the schedule when it is on disk: until then the bar is not told so, and keeps its 重试.
  async function saved(cardId, taskId, retry, reply, fail) {
    if (!(await desktop.flush({ retry }))) return fail('已加入日程，但暂时没能保存到本机，请点「重试」再存一次。');
    unsaved.delete(cardId);
    return reply({ ok: true, confirmed: { cardId, taskId } });
  }

  // 确认加入日程: only the person's press makes a draft a formal event, and this is that press.
  async function confirm(m, reply, fail) {
    // Untimed notes and one-point reminders are valid; the explicit press is still required.
    const card = window.ATAHost.snapshot().cards.find(item => item.id === m.cardId && item.formalWriteStatus === 'pending_confirmation');
    // A press that confirmed the draft but could not save it, made again, saves again.
    if (!card && unsaved.has(m.cardId)) return saved(m.cardId, unsaved.get(m.cardId), true, reply, fail);
    // The press is on the draft as the bar showed it. One that was changed in the diary window since is shown again first (as it is now),
    // and the press is the person's to make again.
    if (card && told.has(card.id) && told.get(card.id) !== signature(card.fields)) {
      return reply({ ok: false, error: { kind: 'stale', message: '这条草稿在日程窗口里改过了，看一眼再确认。' }, drafts: [report(card)] });
    }
    const task = window.ATAHost.confirmDraft(m.cardId);
    if (!task) return fail('这条草稿已经不在待确认里。', 'gone');
    told.delete(m.cardId);
    if (unsaved.size >= 50) unsaved.delete(unsaved.keys().next().value);
    unsaved.set(m.cardId, task.id);
    return saved(m.cardId, task.id, false, reply, fail);
  }

  // `kind` says what the bar does with a failure: `failed` can be tried again as it was, `unread` is for the person to fix,
  // `gone` is a draft (or event) that is no longer there, `stale` a draft that changed since the bar showed it (it comes with the draft).
  const failure = (message, kind = 'failed') => ({ ok: false, error: { kind, message } });

  // What a request comes to, as the body to send back.
  async function work(m) {
    const reply = body => body;
    try {
      // The diary window must not be in the middle of an edit of its own: an editor still open would write what it shows over what the
      // bar changes. It is flushed and closed first, and when it cannot be (what it holds is not valid yet) nothing is written.
      if (!window.ATAHost.settleEditor()) return failure('日程窗口里正在编辑，先完成或关掉它再试。');
      if (m.action === 'chatSubmit') return await submit(m, reply, failure);
      return await confirm(m, reply, failure);
    } catch {
      return failure('这句话没处理好，内容还在。');
    }
  }

  async function handle(m) {
    const base = { requestId: typeof m.requestId === 'string' ? m.requestId.slice(0, 128) : '', scope: m.scope };
    if (!base.requestId) return;
    const send = body => desktop.send({ action: 'chatResult', ...base, ...body }).catch(() => {});
    const Host = window.ATAHost;
    if (!Host || !window.ATAChatCore) return send(failure('对话暂时不能用，内容还在。'));
    const snap = Host.snapshot();
    if (!snap.ready || snap.scope !== m.scope) return send(failure('日程页面还没准备好，请稍后再试。'));
    // What was told and answered belongs to the account it was for.
    if (snap.scope !== seenScope) { seenScope = snap.scope; told.clear(); answered.clear(); unsaved.clear(); }
    if (!answered.has(base.requestId)) {
      if (answered.size >= 100) answered.delete(answered.keys().next().value);
      answered.set(base.requestId, work(m).then(body => {
        if (body.ok === false && body.error.kind === 'failed') answered.delete(base.requestId);
        return body;
      }));
    }
    send(await answered.get(base.requestId));
  }

  window.addEventListener('ata-desktop', event => {
    const m = event.detail;
    if (m && typeof m === 'object' && ACTIONS.has(m.action)) handle(m);
  });
})();
