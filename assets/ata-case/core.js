(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATACore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const categories = [
    { id: 'work', label: '工作', animal: '猫头鹰', color: '#ddd9ec' },
    { id: 'life', label: '生活', animal: '兔子', color: '#eee1ce' },
    { id: 'health', label: '健康', animal: '柴犬', color: '#dce6d5' },
    { id: 'social', label: '社交', animal: '水豚', color: '#efdbd5' },
    { id: 'learn', label: '学习', animal: '考拉', color: '#d9e4ec' },
    { id: 'other', label: '其他', animal: '小熊', color: '#e5e2dc' }
  ];
  const clone = value => JSON.parse(JSON.stringify(value));
  const pad = value => String(value).padStart(2, '0');

  // 提醒型事件: an event with one time point only — a start (“提醒我两点去吃饭”, “明天下午3点开会”) or an end
  // (“四点前交报告”). `point` says which; `start` holds that one time. The length stays a drawing default
  // (POINT_DURATION, always durationEstimated) and is never taken as real. Adding the missing time point makes a
  // complete span, which is an ordinary event again (completePoint).
  const POINT_DURATION = 15;
  const isPointKind = value => value === 'start' || value === 'end';
  const isPoint = task => !!task && isPointKind(task.point) && Number.isFinite(task.start);
  // The drawing length never crosses midnight: a reminder at 23:55 is drawn 5 minutes long.
  const pointDuration = start => Math.max(1, Math.min(POINT_DURATION, 1440 - start));

  function dateKey(date = new Date()) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function dateFromKey(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
    return dateKey(date) === value ? date : null;
  }

  // Multi-day items (a trip, a leave) are all-day spans from date through endDate inclusive.
  const maxSpanDays = 60;
  function daysBetween(from, to) {
    return Math.round((dateFromKey(to).getTime() - dateFromKey(from).getTime()) / 86400000);
  }
  function validEndDate(fields) {
    return !!fields && typeof fields.endDate === 'string' && !endDateError(fields);
  }

  function endDateError(fields) {
    if (!fields || fields.endDate === undefined || fields.endDate === null) return null;
    if (typeof fields.endDate !== 'string' || !dateFromKey(fields.endDate) || !dateFromKey(fields.date)) return '请选择有效的结束日期';
    if (fields.endDate <= fields.date) return '结束日期不能早于开始日期';
    if (daysBetween(fields.date, fields.endDate) >= maxSpanDays) return `跨天事项最长 ${maxSpanDays} 天，请分成几段记录`;
    if (fields.start !== null) return '跨天事项按全天安排，请把开始时间改为未定';
    return null;
  }

  function addDays(value, amount) {
    const date = dateFromKey(value);
    if (!date || !Number.isInteger(amount)) throw new Error('日期或天数无效');
    date.setDate(date.getDate() + amount);
    return dateKey(date);
  }

  function formatTime(minutes) {
    if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '待安排';
    const whole = Math.round(minutes);
    return `${pad(Math.floor(whole / 60))}:${pad(whole % 60)}`;
  }

  function chineseNumber(value) {
    if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);
    const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    if (value.includes('十')) {
      const parts = value.split('十');
      return (parts[0] ? digits[parts[0]] : 1) * 10 + (parts[1] ? digits[parts[1]] : 0);
    }
    return digits[value];
  }

  function parseDate(text, now) {
    const today = dateKey(now);
    const explicit = text.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/);
    if (explicit) {
      const date = `${explicit[1]}-${pad(Number(explicit[2]))}-${pad(Number(explicit[3]))}`;
      return { date: dateFromKey(date) ? date : today, needsReview: !dateFromKey(date) };
    }
    const monthDay = text.match(/(\d{1,2})月(\d{1,2})[日号]?/);
    if (monthDay) {
      const date = `${now.getFullYear()}-${pad(Number(monthDay[1]))}-${pad(Number(monthDay[2]))}`;
      return { date: dateFromKey(date) ? date : today, needsReview: !dateFromKey(date) };
    }
    if (/大后天/.test(text)) return { date: addDays(today, 3), needsReview: false };
    if (/后天/.test(text)) return { date: addDays(today, 2), needsReview: false };
    if (/明天|明早|明晚/.test(text)) return { date: addDays(today, 1), needsReview: false };
    if (/今天|今日|今晚|今早/.test(text)) return { date: today, needsReview: false };
    const week = text.match(/(下下|下|本|这)?(?:周|星期)([一二三四五六日天])/);
    if (week) {
      const target = '一二三四五六日'.indexOf(week[2] === '天' ? '日' : week[2]);
      const current = (now.getDay() + 6) % 7;
      let offset = target - current;
      if (week[1] === '下') offset += 7;
      else if (week[1] === '下下') offset += 14;
      else if (!week[1] && offset < 0) offset += 7;
      return { date: addDays(today, offset), needsReview: false };
    }
    return { date: today, needsReview: /下周|下月|月底|月末|周末|改天|过几天|有空|以后|下次/.test(text) };
  }

  const numberPattern = '[零〇一二两三四五六七八九十\\d]+';
  const periodPattern = '凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间|今晚|明晚|今早|明早';
  const futurePattern = '一会儿?|待会儿?|等会儿?|过会儿?|稍后|稍晚|接下来';
  const timePattern = new RegExp(`(${periodPattern})?\\s*(${numberPattern})(?:[:：](\\d{1,2})|[点时](半|一刻|三刻|${numberPattern}分?)?)`, 'g');
  const dateSource = '(?:\\d{4}[-/年]\\d{1,2}[-/月]\\d{1,2}[日号]?|\\d{1,2}月\\d{1,2}[日号]?|大后天|后天|明天|今天|今日|(?:下下|下|本|这)?(?:周|星期)[一二三四五六日天])';
  const durationSource = `(?:${numberPattern}(?:\\.\\d+)?)?个?半(?:个)?小时|${numberPattern}(?:\\.\\d+)?个?(?:小时|钟头)(?:${numberPattern}分钟?)?|${numberPattern}分钟|一刻钟`;
  // A bound is not a start: “12点之前” is an end, “3点之后” the earliest start (语句拆解规则六). Its wording is kept as a note.
  function clockBound(text) {
    const clock = Array.from(text.matchAll(timePattern))[0];
    if (!clock || readTime(clock) === null) return null;
    const suffix = text.slice(clock.index + clock[0].length);
    const bound = suffix.match(/^\s*((?:之|以)[前后]|[前后](?=要|得|必须|需要|去|开始|完成|睡|吃|开会|工作|提交|交|离开|到达|回家|出发|读书))/);
    if (!bound || /^\s*的/.test(suffix.slice(bound[0].length))) return null;
    const day = text.slice(0, clock.index).match(new RegExp(`(${dateSource})\\s*$`))?.[0] || '';
    return { clock, suffix: bound[0], notes: `原话是「${day}${clock[0].trim()}${bound[1]}」。` };
  }

  // Extract a name from scheduling speech, not by deleting arbitrary verbs. Remove the
  // whole duration phrase (including a repeated verb), while keeping actions, objects,
  // places and quantities. Protected meanings stay verbatim, and rawInput is never edited.
  function draftText(raw) {
    const original = String(raw ?? '').trim();
    if (!original || /不|别|没|勿|取消|如果|假如|要是|或者?|还是|改成|改为|[《》“”「」"‘’]/.test(original)) return { title: original, notes: '' };
    const clocks = Array.from(original.matchAll(timePattern));
    if (clocks.length > 1 && (clocks.length !== 2 || !/^\s*(?:到|至|—|–|-)\s*$/.test(original.slice(clocks[0].index + clocks[0][0].length, clocks[1].index)))) return { title: original, notes: '' };
    if (clocks.some(clock => readTime(clock) === null) ||
        clocks.length === 2 && readTime(clocks[1], clocks[0][1]) <= readTime(clocks[0])) return { title: original, notes: '' };
    const bound = clockBound(original);
    if (new RegExp(`${timePattern.source}\\s*(?:之前|之后|前|后)?的(?!时候)`).test(original)) return { title: original, notes: '' };
    if (new RegExp(`${dateSource}\\s*的`).test(original)) return { title: original, notes: '' };
    let title = cleanSpokenText(original);
    title = title.replace(/^我(?:打算|计划|想要|准备|要|想)\s*/, '');
    if (bound) title = title.replace(bound.clock[0] + bound.suffix, ' ');
    if (clocks.length === 2) title = title.replace(new RegExp(`${timePattern.source}\\s*(?:到|至|—|–|-)\\s*${timePattern.source}`), ' ');
    title = title.replace(new RegExp(`(?:${dateSource}\\s*)?${timePattern.source}(?:\\s*的时候)?`, 'g'), ' ');
    title = title.replace(new RegExp(`^(?:\\s*(?:${dateSource}|昨天|${periodPattern}))+\\s*`), '');
    title = title.replace(new RegExp(`^\\s*(?:${futurePattern})\\s*`), '');
    const durationPhrase = new RegExp(`(?:大概|大约|预计|估计|差不多|约)?(?:也|还)?(?:需要|用时|耗时|持续|花费|要|会|花|用)?(工作|学习|开会|运动|吃|做|睡|读|看|走|跑|学|练|玩|写|聊|坐|等|待)?\\s*(?:${durationSource})(?=\\s*(?:[，,。；;、！!]|然后|之后|接着|随后|$))`, 'g');
    const timedTitle = title;
    title = title.replace(durationPhrase, (whole, verb, offset) => verb && !timedTitle.slice(0, offset).includes(verb) ? verb : ' ');
    title = title.replace(/[，,\s]*(?:也是|也要|大概要)个?小时[，,。\s]*$/, '');
    title = title.replace(/(?:然后|之后|接着|随后|[，,。；;、\s])+$/g, '').replace(/^[，,。；;、\s]+/, '');
    title = title.replace(/^(?:然后|之后|接着|随后)\s*/, '').replace(/^我\s*(?:打算|计划|想要|准备|要|想)\s*/, '');
    title = title.replace(/^开始(?:做)?(?=工作|学习|开会|吃|睡|读|看|写|整理|运动|跑步|健身|复习|备课)/, '').replace(/^出发(?=去)/, '');
    if (bound) title = title.replace(/^(?:需要|要)\s*/, '');
    title = title.replace(/[\s，,。；;、]+/g, ' ').trim().replace(/^[的在]\s+(?=\S)/, '');
    return { title: title.length >= 2 ? title : original, notes: bound?.notes || '' };
  }

  function isAmbiguousSpokenTime(match) {
    const hour = chineseNumber(match[2]);
    return !match[1] && match[3] === undefined && !/^0\d/.test(match[2]) && hour >= 1 && hour <= 12;
  }

  function readTime(match, inheritedPeriod) {
    let hour = chineseNumber(match[2]);
    let minute = 0;
    const suffix = match[4];
    if (match[3] !== undefined) minute = Number(match[3]);
    else if (suffix === '半') minute = 30;
    else if (suffix === '一刻') minute = 15;
    else if (suffix === '三刻') minute = 45;
    else if (suffix) minute = chineseNumber(suffix.replace(/分$/, ''));
    const period = match[1] || inheritedPeriod || '';
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 24 || minute > 59 || (hour === 24 && minute !== 0)) return null;
    if (/下午|傍晚|晚上|晚间|今晚|明晚/.test(period) && hour < 12) hour += 12;
    if (/中午/.test(period) && hour < 11) hour += 12;
    if (/凌晨|清晨|早上|早晨|上午|今早|明早/.test(period) && hour === 12) hour = 0;
    if (/晚上|晚间|今晚|明晚/.test(period) && hour === 12) hour = 24;
    if (hour === 24 && minute !== 0) return null;
    return hour * 60 + minute;
  }

  function parseDuration(text) {
    const half = text.match(new RegExp(`(${numberPattern})个?半(?:个)?小时`));
    if (half) return chineseNumber(half[1]) * 60 + 30;
    if (/半(?:个)?小时/.test(text)) return 30;
    const hours = text.match(new RegExp(`(${numberPattern}(?:\\.\\d+)?)个?小时`));
    const minutes = text.match(new RegExp(`(${numberPattern})分钟`));
    if (hours || minutes) return (hours ? chineseNumber(hours[1]) * 60 : 0) + (minutes ? chineseNumber(minutes[1]) : 0);
    return null;
  }

  function classify(text) {
    const rules = [
      ['health', /运动|跑步|健身|散步|瑜伽|游泳|骑行|体检|医院|医生|看病|吃药|复诊/],
      ['learn', /学习|读书|阅读|课程|上课|复习|背单词|练琴|英语|考试/],
      ['work', /会议|开会|工作|项目|客户|方案|报告|邮件|设计|评审|周报|合同|面试|汇报|招聘会|招聘|求职/],
      ['social', /朋友|聚会|约会|聚餐|聊天|生日|见面|爸妈|家人/],
      ['life', /买菜|买水果|买牛奶|超市|购物|取快递|拿快递|洗衣|打扫|做饭|浇花|缴费|接孩子|吃饭|晚饭|午饭|早饭|睡觉|出发|火车|航班|飞机|外卖/]
    ];
    return (rules.find(rule => rule[1].test(text)) || ['other'])[0];
  }
  function explicitCategory(text) {
    const match = String(text).match(/(?:分类|类别|归类|归到|记为|算作|放到)\s*(工作|生活|健康|社交|学习|其他|未分类)/);
    if (!match) return undefined;
    return { 工作: 'work', 生活: 'life', 健康: 'health', 社交: 'social', 学习: 'learn', 其他: 'other', 未分类: null }[match[1]];
  }
  function categoryFor(text) {
    const stated = explicitCategory(text);
    return stated === undefined ? classify(text) : stated;
  }

  // A display-only tidy of what was said (查看原始记录 · 整理后): drops spoken fillers, trailing
  // particles and stutters while keeping every word that carries meaning — negations such as
  // 不 / 没 / 别 are never touched. The stored original text is never replaced by this.
  const BREAK = '[，,。.！!？?、；;\\s]';
  const HUM = '哎呀|哎哟|哎呦|嗯|呃|啊|哦|噢|唔|诶|欸|哎|唉';
  const finalParticleKeep = ['酒吧', '网吧', '贴吧', '书吧', '水吧', '氧吧', '干嘛', '毛呢'];
  const spokenTidy = {
    // Interjections that stand on their own (嗯 / 嗯嗯 / 哎呀 …), at the start or between pauses.
    hum: new RegExp(`(^|${BREAK})(?:${HUM}|额)+(?=${BREAK}|$)`, 'g'),
    // A leading hum glued to the next word (嗯明天…); 额 is left alone so 额度 / 额外 survive.
    leadingHum: new RegExp(`^(?:${HUM})+(?=[\\u4e00-\\u9fff\\d])`),
    // Discourse fillers only when followed by a pause, so 那个文件 / 这个周末 keep their meaning.
    filler: new RegExp(`(^|${BREAK})(?:那个|这个|就是说|就是|然后呢|那么|怎么说呢|你知道吧|对吧)+[，,、\\s]+`, 'g'),
    // Trailing particles before a pause or the end (…水果呀 → …水果).
    particle: new RegExp(`([\\u4e00-\\u9fff\\d])(吧|呀|啊|啦|嘛|呢|哈|哦|喔|咯|哟)(?=${BREAK}|$)`, 'g'),
    // Stutters: a character said three times or more (我我我), or a phrase repeated across a pause.
    tripled: /([\u4e00-\u9fff])\1{2,}/g,
    repeated: /([\u4e00-\u9fff]{1,4})[，,、\s]+\1(?=[\u4e00-\u9fff])/g
  };
  function cleanSpokenText(text) {
    const original = String(text ?? '').trim();
    let s = original.replace(spokenTidy.hum, '$1').replace(spokenTidy.leadingHum, '').replace(spokenTidy.filler, '$1');
    // One particle at a time from the end, so a word such as 酒吧 survives 去酒吧呀; laughter (哈哈) stays.
    for (let previous = ''; previous !== s;) {
      previous = s;
      s = s.replace(spokenTidy.particle, (match, before, word) => finalParticleKeep.includes(before + word) || (word === '哈' && before === '哈') ? match : before);
    }
    s = s.replace(spokenTidy.tripled, (match, char) => '哈嘻呵嘿'.includes(char) ? match : char).replace(spokenTidy.repeated, '$1');
    // Tidy the pauses left behind.
    s = s.replace(/[，,、\s]*([，,、])[，,、\s]*/g, '$1').replace(/[，,、\s]+([。.！!？?；;])/g, '$1').replace(/^[，,、。.；;\s]+|[，,、\s]+$/g, '');
    return s || original;
  }

  function parseInput(raw, method = 'text', now = new Date(), options = {}) {
    const strictDraft = options?.strict === true;
    const rawInput = String(raw == null ? '' : raw);
    const trimmed = rawInput.trim();
    // Only independent leading spoken fillers may be removed; written input stays intact.
    const processedContent = method === 'voice' ? trimmed.replace(/^(?:(?:嗯+|呃+)[，,、。\s]+)+/, '') : trimmed;
    const parsedDate = parseDate(processedContent, now);
    const matches = Array.from(processedContent.matchAll(timePattern));
    const timePrefix = matches.length ? processedContent.slice(0, matches[0].index) : '';
    const timeClause = timePrefix.split(/[，,。；;！？!?]/).pop();
    // Also honor a period separated from the clock by a future cue, such as
    // “早上一会七点”, before attempting any inference from the current time.
    const contextPeriod = timeClause.match(new RegExp(`(${periodPattern})\\s*(?:${futurePattern})\\s*$`))?.[1] || '';
    let start = matches.length ? readTime(matches[0], contextPeriod) : null;
    let duration = parseDuration(processedContent);
    let durationEstimated = duration === null;
    let invalidTime = matches.length > 0 && start === null;
    let inferredEvening = false;
    let inferredDays = 0;
    const pinnedDate = /今天|今日|今晚|今早|\d{4}[-/年]\d{1,2}[-/月]\d{1,2}|\d{1,2}月\d{1,2}|(?:周|星期)[一二三四五六日天]/.test(processedContent);
    // A future cue plus a bare clock names the next time that clock comes round.
    // A clock that already passed today moves twelve hours ahead when that
    // reading is still to come, so "下午 3 点说等会 5 点" lands on today 17:00.
    // When that reading has passed too, the same hour is awaited tomorrow, so
    // "晚上 8 点说等会 5 点" lands on tomorrow 05:00 rather than a time that is
    // already gone. An explicit date keeps the stated day and asks for review.
    if (start !== null && !contextPeriod && isAmbiguousSpokenTime(matches[0]) &&
        parsedDate.date === dateKey(now) && !parsedDate.needsReview &&
        new RegExp(futurePattern).test(timeClause) &&
        !/刚才|刚刚|已经|之前|先前|昨天|昨日|昨晚|前天|上周|上星期|去年/.test(timePrefix)) {
      const currentMinute = now.getHours() * 60 + now.getMinutes();
      if (start < currentMinute) {
        if (start + 720 >= currentMinute && !(pinnedDate && start + 720 >= 1440)) { start += 720; inferredEvening = true; }
        else if (pinnedDate) invalidTime = true;
        else inferredDays = 1;
      }
    }
    if (matches.length > 1 && start !== null) {
      const between = processedContent.slice(matches[0].index + matches[0][0].length, matches[1].index);
      // 「下午2点去海淀公园玩耍，到4点」: the end may follow the event words, said as 到/至 right before the second clock.
      // The end closes its clause; an action right after it (「到12:00睡觉」) is another event, and 「7点之前」 is a deadline.
      const trailingEnd = /^[^。；;！？!?]{1,30}(?:到|至)\s*$/.test(between) && !/^\s*(?:前|之前|以前)/.test(between) &&
        /^\s*(?:$|[，,。；;！？!?、]|结束|为止)/.test(processedContent.slice(matches[1].index + matches[1][0].length));
      if (trailingEnd || /^\s*(?:到|至|—|–|-)\s*$/.test(between)) {
        // A bare end clock follows the start into the same half-day: after an
        // inferred evening "7 点", "8 点" is 20:00 rather than the next morning,
        // and a bare "12 点" closes that half-day rather than opening noon.
        const inferredMidnight = inferredEvening && start >= 1440;
        const inheritedPeriod = matches[0][1] || contextPeriod ||
          (inferredEvening && isAmbiguousSpokenTime(matches[1]) ? (inferredMidnight ? '凌晨' : '晚上') : '');
        let end = readTime(matches[1], inheritedPeriod);
        if (end !== null && inferredMidnight) end += 1440;
        if (end !== null && end > start) { duration = end - start; durationEstimated = false; }
        else invalidTime = true;
      }
    }
    let date = parsedDate.date;
    if (inferredDays) date = addDays(date, inferredDays);
    if (start >= 1440) { start -= 1440; date = addDays(date, 1); }
    // A bound (“12点之前”, “3点之后”) is a time point too (语句拆解规则六): 之前 / 以前 / 前 is an end, 之后 / 后 a start.
    const bound = strictDraft ? clockBound(processedContent) : null;
    const endBound = !!bound && /前/.test(bound.suffix);
    let point = null;
    if (duration > 0 && duration <= 1440 && endBound) {
      // An end and a length make a span that ends there (“12点之前工作两个小时” is 10:00–12:00).
      if (start !== null && start - duration >= 0) start -= duration;
      else { start = null; date = parsedDate.date; }
    }
    if (!(duration > 0) || duration > 1440) {
      durationEstimated = true;
      if (start !== null) {
        // A clock without a length is a reminder: a start, or an end when said as “…前 / 截止 / 结束”.
        // The length is only the drawing default, so it never blocks confirming.
        const after = processedContent.slice(matches[0].index + matches[0][0].length);
        const endCue = endBound || /^\s*(?:前|之前|以前|以内|截止|结束|收工)/.test(after) || /(?:截止到?|最晚|不晚于)[^，,。；;！？!?]{0,6}$/.test(timePrefix);
        point = endCue ? 'end' : 'start';
        duration = pointDuration(start);
      } else {
        // A note without a clock is filed in the unscheduled section with the same visible estimate.
        duration = strictDraft ? null : 30;
      }
    }
    const title = strictDraft ? draftText(processedContent).title : processedContent;
    return {
      title,
      rawInput,
      processedContent: title,
      date,
      start,
      duration,
      durationEstimated,
      ...(point ? { point } : {}),
      category: categoryFor(processedContent),
      needsReview: parsedDate.needsReview || start === null || invalidTime || duration === null ||
        (start !== null && duration !== null && start + duration > 1440)
    };
  }

  // Offline fallback for an unambiguous sequence of clock + activity clauses. A time
  // range belongs to one activity; alternatives, corrections and references stay intact
  // for manual review. Each clause supplies its own duration/category, never its neighbour's.
  function parseDrafts(raw, method = 'text', now = new Date()) {
    const text = String(raw ?? '').trim();
    if (!text || text.length > 5000 || /不|没|别|勿|取消|或者?|还是|如果|假如|要是|改为|改成|改到|原定|原来|本来|提到|听说|据说|他说|她说|[《》“”「」"‘’]/.test(text)) return null;
    const clocks = Array.from(text.matchAll(timePattern));
    if (clocks.length < 2 || clocks.some(clock => readTime(clock) === null)) return null;
    const dateTail = new RegExp(`(${dateSource})\\s*$`);
    const hasDate = new RegExp(`${dateSource}|今晚|今早|明晚|明早`);
    const durationPattern = new RegExp(durationSource, 'g');
    const trim = s => s.replace(/^[，,。；;、\s]+|(?:然后|之后|接着|再|随后|[，,。；;、\s])+$/g, '').trim();
    const hasActivity = s => /[\p{L}]{2}/u.test(s.replace(durationPattern, '').replace(/开始|结束|散会|完成|然后|接着|随后|持续|也是|小时|分钟|[，,。；;、\s]/g, ''));
    const boundaries = [0];
    for (let i = 1; i < clocks.length; i++) {
      const previous = clocks[i - 1], clock = clocks[i];
      const between = text.slice(previous.index + previous[0].length, clock.index);
      if (/^\s*(?:到|至|—|–|-)\s*$/.test(between)) {
        if (readTime(clock, previous[1]) <= readTime(previous)) return null;
        continue;
      }
      // “7点准备9点会议资料” references a meeting, not another activity.
      // Without a separator, these verbs still need their object; decline the whole split.
      if (/(?:准备|查看|阅读|整理|修改|讨论|参加)\s*$/.test(between)) return null;
      const nextDate = between.match(dateTail);
      const body = nextDate ? between.slice(0, nextDate.index) : between;
      if (!hasActivity(trim(body))) return null;
      boundaries.push(clock.index - (nextDate ? nextDate[0].length : 0));
    }
    if (boundaries.length < 2 || boundaries.length > 8 || !hasActivity(trim(text.slice(clocks.at(-1).index + clocks.at(-1)[0].length)))) return null;
    boundaries.push(text.length);
    let day = dateKey(now), period = '';
    const drafts = [];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const clause = trim(text.slice(boundaries[i], boundaries[i + 1]));
      const first = Array.from(clause.matchAll(timePattern))[0];
      const dated = hasDate.test(clause);
      if (dated) period = '';
      // A bare 9:00 after “晚上7:00” shares that period; explicit 09:00 stays morning.
      const inherited = !first[1] && !/^0\d/.test(first[2]) ? period : '';
      const timed = inherited ? clause.slice(0, first.index) + inherited + clause.slice(first.index) : clause;
      const input = dated || i === 0 ? timed : `${day} ${timed}`;
      const fields = parseInput(input, method, now, { strict: true });
      if ((fields.start === null && !clockBound(input)) || fields.start + (fields.duration || 0) > 1440 || clause.length > 500 || parseDate(input, now).needsReview) return null;
      const summary = draftText(clause);
      // Drafts take the model's shape: a reminder says no length (null) and names its point.
      drafts.push({ title: summary.title, date: fields.date, start: fields.start, duration: fields.point ? null : fields.duration,
        ...(fields.point ? { point: fields.point } : {}), category: fields.category, needsReview: true, notes: summary.notes });
      day = fields.date;
      period = fields.start === 0 ? '凌晨' : (first[1] || inherited ||
        (fields.start >= 720 && readTime(first) < 720 ? '晚上' : ''));
    }
    return drafts;
  }

  function createState() {
    return { version: 1, tasks: [], cards: [], settings: { font: 'standard' }, timelineUndo: null, timelineUndoCreated: null };
  }

  function nextId(prefix, now, items, reservedIds = []) {
    if (globalThis.crypto?.randomUUID) return `${prefix}-${globalThis.crypto.randomUUID()}`;
    if (globalThis.crypto?.getRandomValues) {
      const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));
      return `${prefix}-${Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')}`;
    }
    const stem = `${prefix}-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2,12)}-`;
    let sequence = items.length;
    while (reservedIds.includes(stem + sequence) || items.some(item => item.id === stem + sequence)) sequence += 1;
    return stem + sequence;
  }

  // Column numbers are preferences; layout compacts and resolves overlapping choices.
  function isValidLane(value) {
    return ['single', 'left', 'right'].includes(value) || (Number.isInteger(value) && value >= 1 && value <= 10000);
  }

  function preferredColumn(value) {
    if (value === 'left') return 1;
    if (value === 'right') return 2;
    return Number.isInteger(value) && isValidLane(value) ? value : null;
  }

  function makeTask(card, state, now) {
    const fields = card.fields;
    const task = {
      id: nextId('task', now, state.tasks, recoveryEntries(state).map(entry => entry && entry.task && entry.task.id)), cardId: card.id, title: fields.title,
      date: fields.date, start: fields.start, duration: fields.duration ?? 30,
      // An untimed storage placeholder never means a stated length.
      durationEstimated: fields.duration == null || fields.durationEstimated, category: fields.category,
      lane: isValidLane(fields.lane) ? fields.lane : 'single', status: 'planned',
      ...(repeatDaysError(fields.repeatDays) ? {} : { repeatDays: fields.repeatDays.slice() }),
      ...(isPointKind(fields.point) && Number.isFinite(fields.start) ? { point: fields.point } : {})
    };
    if (validEndDate(fields)) task.endDate = fields.endDate;
    return task;
  }

  function capture(state, raw, method = 'text', now = new Date(), idempotencyKey, pending = false, options = {}) {
    if (!String(raw == null ? '' : raw).trim()) throw new Error('先记下一件事吧');
    if (!['text', 'voice'].includes(method)) throw new Error('输入方式无效');
    const next = clone(state);
    if (idempotencyKey) {
      const existing = next.cards.find(card => card.idempotencyKey === idempotencyKey);
      if (existing) return { state: next, card: existing };
    }
    const fields = parseInput(raw, method, now, options);
    const card = {
      id: nextId('card', now, next.cards, deletedEntries(next.deletionUndo).map(entry => entry && entry.card && entry.card.id)), rawInput: fields.rawInput, processedContent: fields.processedContent,
      inputMethod: method, createdAt: now.toISOString(), formalWriteStatus: pending || method === 'voice' ? 'pending_confirmation' : 'written',
      taskId: null, fields
    };
    if (idempotencyKey) card.idempotencyKey = idempotencyKey;
    next.cards.push(card);
    if (method === 'text' && !pending) {
      const task = makeTask(card, next, now);
      card.taskId = task.id;
      next.tasks.push(task);
    }
    return { state: next, card };
  }

  function captureDraft(state, raw, method = 'text', now = new Date(), idempotencyKey, options = {}) {
    return capture(state, raw, method, now, idempotencyKey, true, options);
  }

  function confirmCard(state, cardId, now = new Date()) {
    const source = state.cards.find(item => item.id === cardId);
    if (!source || source.formalWriteStatus !== 'pending_confirmation') return clone(state);
    const next = clone(state);
    const card = next.cards.find(item => item.id === cardId);
    if (!card || card.formalWriteStatus !== 'pending_confirmation') return next;
    if (card.fields.duration == null) {
      // Formal records keep the legacy positive-length storage shape. This is a
      // placeholder, never a user-supplied length; untimed tasks stay untimed.
      if (Number.isFinite(card.fields.start)) card.fields.point = isPointKind(card.fields.point) ? card.fields.point : 'start';
      card.fields.duration = Number.isFinite(card.fields.start) ? pointDuration(card.fields.start) : 30;
      card.fields.durationEstimated = true;
    }
    const task = makeTask(card, next, now);
    next.tasks.push(task);
    card.taskId = task.id;
    card.formalWriteStatus = 'written';
    card.confirmedAt = now.toISOString();
    if (card.inputMethod === 'voice') card.voiceConfirmedAt = now.toISOString();
    // A re-added overdue event replaces the original only once the new one is in the
    // schedule, and only if the original is still overdue; the removal can be undone.
    const replacedId = card.replacesTaskId;
    delete card.replacesTaskId;
    const replaced = typeof replacedId === 'string' && next.tasks.find(item => item.id === replacedId && item.id !== task.id);
    const replacedCard = replaced && taskState(replaced, now).key === 'missed' &&
      next.cards.find(item => item.id === replaced.cardId && item.taskId === replaced.id);
    return replacedCard ? deleteCard(next, replacedCard.id) : next;
  }

  function confirmVoice(state, cardId, now = new Date()) {
    return state.cards.some(card => card.id === cardId && card.inputMethod === 'voice') ? confirmCard(state, cardId, now) : clone(state);
  }

  function cancelCard(state, cardId) {
    const next = clone(state);
    const card = next.cards.find(item => item.id === cardId);
    if (card && card.formalWriteStatus === 'pending_confirmation') card.formalWriteStatus = 'cancelled';
    return next;
  }

  function cancelVoice(state, cardId) {
    return state.cards.some(card => card.id === cardId && card.inputMethod === 'voice') ? cancelCard(state, cardId) : clone(state);
  }

  // Edits a still-pending draft (what the chat time slider and the draft card change). The draft
  // is never turned into a task here; only confirmCard does that.
  const draftFields = ['title', 'date', 'endDate', 'start', 'duration', 'category', 'lane', 'durationEstimated', 'point'];
  function draftPatchError(patch) {
    const candidate = { ...patch };
    if (candidate.duration === null) delete candidate.duration;
    if (candidate.category === null) delete candidate.category;
    return taskPatchError(candidate);
  }
  function updateDraft(state, cardId, patch) {
    const card = state.cards.find(item => item.id === cardId);
    if (!card || card.formalWriteStatus !== 'pending_confirmation') return { state, changed: false, error: '这条草稿已经不在待确认里' };
    const error = !patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !draftFields.includes(key)) ? '修改内容无效' : draftPatchError(patch);
    if (error) return { state, changed: false, error };
    const fields = { ...card.fields, ...patch };
    const dateChanged = fields.date !== card.fields.date;
    if (dateChanged) fields.dateEstimated = false;
    if (fields.endDate === null || fields.endDate === undefined || fields.endDate === fields.date) delete fields.endDate;
    if (fields.point === null) delete fields.point;
    // A real length is the missing time point: a reminder given one becomes an ordinary event.
    if (patch.durationEstimated === false && !Object.prototype.hasOwnProperty.call(patch, 'point')) delete fields.point;
    if (Object.prototype.hasOwnProperty.call(patch, 'start') && patch.point !== null && Number.isFinite(fields.start) &&
        (fields.duration == null || fields.durationEstimated === true && (isPoint(card.fields) || card.fields.start === null))) {
      fields.point = isPointKind(fields.point) ? fields.point : 'start';
      fields.duration = pointDuration(fields.start);
      fields.durationEstimated = true;
    }
    if (fields.start === null && fields.point) { delete fields.point; if (fields.durationEstimated) fields.duration = null; }
    if (fields.start !== null && fields.start + fields.duration > 1440) return { state, changed: false, error: '结束时间不能超过当天 24:00，跨日事项请分成两条记录' };
    const spanError = fields.endDate !== undefined && endDateError(fields);
    if (spanError) return { state, changed: false, error: spanError };
    const keys = new Set([...Object.keys(card.fields), ...Object.keys(fields)]);
    if (![...keys].some(key => fields[key] !== card.fields[key])) return { state, changed: false };
    const next = clone(state);
    const target = next.cards.find(item => item.id === cardId);
    const timeChanged = ['date', 'endDate', 'start', 'duration'].some(key => fields[key] !== card.fields[key]);
    target.fields = { ...fields, processedContent: fields.title };
    target.processedContent = fields.title;
    if (timeChanged) target.fields.needsReview = fields.dateEstimated === true || fields.start === null;
    return { state: next, changed: true };
  }

  // A single deletion keeps the original { card, cardIndex, task, taskIndex } record;
  // a manual batch deletion stores { entries: [...] } so one undo restores the whole group.
  function deletedEntries(undo) {
    if (!undo || typeof undo !== 'object') return [];
    return Array.isArray(undo.entries) ? undo.entries : [undo];
  }

  // Unconfirmed voice records never participate in the formal schedule. Batch callers pass a
  // prebuilt task-id index so a large selection does not rescan every task per card.
  function linkedTaskIndex(state, card, taskIndexById) {
    if (card.formalWriteStatus !== 'written') return -1;
    const index = taskIndexById ? (taskIndexById.has(card.taskId) ? taskIndexById.get(card.taskId) : -1)
      : state.tasks.findIndex(task => task.id === card.taskId);
    return index >= 0 && state.tasks[index].cardId === card.id ? index : -1;
  }
  const indexTasks = state => new Map(state.tasks.map((task, index) => [task.id, index]));

  const RECOVERY_POLICIES = Object.freeze({
    free: Object.freeze({ days: 30, accountBytes: 65536, projectBytes: 100000000 }),
    pro: Object.freeze({ days: 30, accountBytes: 524288, projectBytes: 1000000000 })
  });
  // Server policy is authoritative for accounts. Offline use starts with Free.
  const recoveryPolicy = state => RECOVERY_POLICIES[state?.recoveryPlan === 'pro' ? 'pro' : 'free'];
  const recoveryBytes = entries => entries.reduce((n, e) => n + utf8Bytes(JSON.stringify({card: e.card, task: e.task})), 0);
  const utf8Bytes = text => { let n = 0; for (const c of text) { const code = c.codePointAt(0); n += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4; } return n; };
  function recoveryEntries(state, now = new Date()) {
    const seen = new Set(), live = new Set((state.cards || []).map(card => card.id));
    return [...(state.recoveryHistory || []), ...deletedEntries(state.deletionUndo)].filter(entry => {
      const id = entry?.card?.id;
      const expiry = entry?.expiresAt || state.recoveryHistory?.find(item => item.card.id === id)?.expiresAt;
      if (expiry && Date.parse(expiry) <= new Date(now).getTime()) return false;
      if (!id || seen.has(id) || live.has(id) || entry.expiresAt && Date.parse(entry.expiresAt) <= new Date(now).getTime()) return false;
      seen.add(id); return true;
    });
  }
  function pruneRecovery(state, now = new Date()) {
    const legacy=deletedEntries(state.deletionUndo).filter(e=>!e.expiresAt && !state.recoveryHistory?.some(h=>h.card.id===e.card.id) && !state.cards.some(c=>c.id===e.card.id));
    if(legacy.length) {
      const next=clone(state),at=new Date(now);
      next.recoveryHistory=[...(next.recoveryHistory || []),...legacy.map(e=>({...e,deletedAt:at.toISOString(),expiresAt:new Date(at.getTime()+30*86400000).toISOString()}))];
      return pruneRecovery(next,now);
    }
    if (!state.recoveryHistory) return state;
    const kept = state.recoveryHistory.filter(entry => Date.parse(entry.expiresAt) > new Date(now).getTime() && !state.cards.some(card => card.id === entry.card.id));
    if (kept.length === state.recoveryHistory.length) return state;
    const next = clone(state); next.recoveryHistory = clone(kept);
    if (next.deletionUndo) {
      const expired = new Set(state.recoveryHistory.filter(entry => Date.parse(entry.expiresAt) <= new Date(now).getTime()).map(entry => entry.card.id));
      const entries = deletedEntries(next.deletionUndo).filter(entry => !expired.has(entry.card.id) && (!entry.expiresAt || Date.parse(entry.expiresAt) > new Date(now).getTime()));
      next.deletionUndo = entries.length ? {entries} : null;
    }
    return next;
  }
  function deletionCapacityError(state, cardIds, now = new Date()) {
    const ids = new Set(cardIds), prior = recoveryEntries(state, now);
    const add = state.cards.filter(card => ids.has(card.id) && !prior.some(entry => entry.card.id === card.id)).map(card => ({card, task: state.tasks.find(t => t.cardId === card.id) || null}));
    return recoveryBytes([...prior, ...add]) > recoveryPolicy(state).accountBytes ? '可恢复记录空间已满，请先恢复或清理旧记录；本次没有删除。' : null;
  }
  function keepDeletionHistory(next, previous, now) {
    const time = new Date(now), entries = deletedEntries(next.deletionUndo).map(entry => ({...entry, deletedAt: time.toISOString(), expiresAt: new Date(time.getTime() + recoveryPolicy(previous).days * 86400000).toISOString()}));
    const history = recoveryEntries(previous, time).map(entry => entry.deletedAt ? entry : {...entry, deletedAt: time.toISOString(), expiresAt: new Date(time.getTime() + recoveryPolicy(previous).days * 86400000).toISOString()});
    next.recoveryHistory = [...history, ...entries];
    return next;
  }
  function purgeRecovery(state, cardIds) {
    const ids=new Set(cardIds), next=clone(state);
    next.recoveryHistory=(next.recoveryHistory || []).filter(entry=>!ids.has(entry.card.id));
    const kept=deletedEntries(next.deletionUndo).filter(entry=>!ids.has(entry.card.id));
    next.deletionUndo=kept.length?{entries:kept}:null;
    return next;
  }
  function restoreRecovery(state, cardIds, now = new Date()) {
    const available = recoveryEntries(state, now);
    if (!Array.isArray(cardIds) || !cardIds.length || new Set(cardIds).size !== cardIds.length || cardIds.some(id => !available.some(entry => entry.card.id === id))) return state;
    const selected = available.filter(entry => cardIds.includes(entry.card.id));
    const restored = restoreDeletedCard({...state, deletionUndo: {entries: selected}}, cardIds);
    if (restored.cards.length === state.cards.length) return state;
    restored.recoveryHistory = (state.recoveryHistory || []).filter(entry => !cardIds.includes(entry.card.id));
    const remainingUndo = deletedEntries(state.deletionUndo).filter(entry => !cardIds.includes(entry.card.id));
    restored.deletionUndo = remainingUndo.length ? {entries: clone(remainingUndo)} : null;
    return restored;
  }

  function deletionPreview(state, cardIds) {
    const ids = new Set(Array.isArray(cardIds) ? cardIds : []), taskIndexById = indexTasks(state);
    const cards = state.cards.filter(card => ids.has(card.id));
    return { cards: cards.length, tasks: cards.filter(card => linkedTaskIndex(state, card, taskIndexById) >= 0).length };
  }

  function deleteCard(state, cardId, now = new Date()) {
    if (deletionCapacityError(state, [cardId], now)) return state;
    const cardIndex = state.cards.findIndex(card => card.id === cardId);
    if (cardIndex < 0) return state;
    const taskIndex = linkedTaskIndex(state, state.cards[cardIndex]);
    const next = clone(state);
    next.deletionUndo = {
      card: next.cards.splice(cardIndex, 1)[0], cardIndex,
      task: taskIndex < 0 ? null : next.tasks.splice(taskIndex, 1)[0], taskIndex
    };
    next.timelineUndo = null;
    next.timelineUndoCards = null;
    next.timelineUndoCreated = null;
    return keepDeletionHistory(next, state, now);
  }

  function deleteCards(state, cardIds, now = new Date()) {
    if (deletionCapacityError(state, cardIds, now)) return state;
    const ids = new Set(Array.isArray(cardIds) ? cardIds : []);
    const picked = state.cards.map((card, cardIndex) => ({ card, cardIndex })).filter(item => ids.has(item.card.id));
    if (!picked.length) return state;
    if (picked.length === 1) return deleteCard(state, picked[0].card.id, now);
    const next = clone(state), taskIndexById = indexTasks(state);
    const entries = picked.map(({ card, cardIndex }) => {
      const taskIndex = linkedTaskIndex(state, card, taskIndexById);
      return { card: next.cards[cardIndex], cardIndex, task: taskIndex < 0 ? null : next.tasks[taskIndex], taskIndex };
    });
    const removedTasks = new Set(entries.filter(entry => entry.task).map(entry => entry.taskIndex));
    next.cards = next.cards.filter(card => !ids.has(card.id));
    next.tasks = next.tasks.filter((task, index) => !removedTasks.has(index));
    next.deletionUndo = { entries };
    next.timelineUndo = null;
    next.timelineUndoCards = null;
    next.timelineUndoCreated = null;
    return keepDeletionHistory(next, state, now);
  }

  // Restore the selected entries atomically; keep unselected originals available for later recovery.
  function restoreDeletedCard(state, selectedCardIds) {
    const undo = state.deletionUndo;
    const available = deletedEntries(undo);
    if (selectedCardIds !== undefined && !Array.isArray(selectedCardIds)) return state;
    const selected = selectedCardIds === undefined ? null : new Set(selectedCardIds);
    if (selected && (!selected.size || selected.size !== selectedCardIds.length ||
      selectedCardIds.some(id => !available.some(entry => entry?.card?.id === id)))) return state;
    const entries = selected ? available.filter(entry => selected.has(entry?.card?.id)) : available;
    if (!entries.length || entries.some(entry => !entry || !entry.card || typeof entry.card.id !== 'string' ||
      !Number.isInteger(entry.cardIndex) || entry.cardIndex < 0 ||
      (entry.task !== null && (!entry.task || typeof entry.task.id !== 'string' || !Number.isInteger(entry.taskIndex) || entry.taskIndex < 0)))) return state;
    const cardIds = new Set(entries.map(entry => entry.card.id));
    const taskEntries = entries.filter(entry => entry.task), taskIds = new Set(taskEntries.map(entry => entry.task.id));
    if (cardIds.size !== entries.length || taskIds.size !== taskEntries.length) return state;
    if (state.cards.some(card => cardIds.has(card.id)) || state.tasks.some(task => taskIds.has(task.id))) return state;
    const next = clone(state);
    const snapshot = deletedEntries(next.deletionUndo).filter(entry => !selected || selected.has(entry.card.id));
    const remaining = deletedEntries(next.deletionUndo).filter(entry => selected && !selected.has(entry.card.id));
    const position = (entry, key) => Math.max(0, entry[key] - remaining.filter(other => other[key] >= 0 && other[key] < entry[key]).length);
    // Re-inserting in ascending original position rebuilds the original order.
    for (const entry of [...snapshot].sort((a, b) => a.cardIndex - b.cardIndex)) next.cards.splice(Math.min(position(entry, 'cardIndex'), next.cards.length), 0, entry.card);
    for (const entry of snapshot.filter(entry => entry.task).sort((a, b) => a.taskIndex - b.taskIndex)) next.tasks.splice(Math.min(position(entry, 'taskIndex'), next.tasks.length), 0, entry.task);
    next.deletionUndo = remaining.length ? { entries: remaining } : null;
    if (next.recoveryHistory) next.recoveryHistory = next.recoveryHistory.filter(entry => !cardIds.has(entry.card.id));
    next.timelineUndo = null;
    next.timelineUndoCards = null;
    next.timelineUndoCreated = null;
    return next;
  }

  const taskFields = ['title', 'date', 'endDate', 'start', 'duration', 'category', 'lane', 'status', 'durationEstimated', 'point'];
  const scheduleFields = ['date', 'endDate', 'start', 'duration', 'lane'];

  function taskPatchError(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return '修改内容无效';
    if (Object.keys(patch).some(key => !taskFields.includes(key))) return '包含不能修改的字段';
    const owns = key => Object.prototype.hasOwnProperty.call(patch, key);
    if (owns('title') && (typeof patch.title !== 'string' || !patch.title.trim() || patch.title.length > 5000)) return '请填写 1 至 5000 字的事项内容';
    if (owns('date') && (typeof patch.date !== 'string' || !dateFromKey(patch.date))) return '请选择有效的日期';
    if (owns('endDate') && patch.endDate !== null && (typeof patch.endDate !== 'string' || !dateFromKey(patch.endDate))) return '请选择有效的结束日期';
    if (owns('start') && patch.start !== null && (!Number.isInteger(patch.start) || patch.start < 0 || patch.start >= 1440)) return '开始时间须在当天 00:00 至 23:59 之间';
    if (owns('duration') && (!Number.isInteger(patch.duration) || patch.duration < 1 || patch.duration > 1440)) return '时长须为 1 至 1440 分钟';
    if (owns('category') && patch.category !== null && !categories.some(category => category.id === patch.category)) return '请选择有效的分类';
    if (owns('lane') && !isValidLane(patch.lane)) return '请选择自动布局或有效的列号';
    if (owns('status') && !['planned', 'in_progress', 'completed', 'postponed'].includes(patch.status)) return '事项状态无效';
    if (owns('durationEstimated') && typeof patch.durationEstimated !== 'boolean') return '时长确认状态无效';
    if (owns('point') && patch.point !== null && !isPointKind(patch.point)) return '提醒类型无效';
    return null;
  }

  function syncTaskCard(card, task, clearReview = false) {
    const fields = Object.fromEntries(taskFields.filter(key => task[key] !== undefined).map(key => [key, task[key]]));
    card.fields = { ...card.fields, ...fields, processedContent: task.title };
    if (task.endDate === undefined) delete card.fields.endDate;
    if (task.point === undefined) delete card.fields.point;
    if (clearReview) card.fields.needsReview = false;
    card.processedContent = task.title;
  }

  function sameTaskSnapshot(a, b) {
    return Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b);
  }

  function cardUndoSnapshot(state, tasks) {
    // Repeated autosaves in one editing session retain the original card snapshot.
    if (sameTaskSnapshot(tasks, state.timelineUndo) && Array.isArray(state.timelineUndoCards)) return clone(state.timelineUndoCards);
    return state.cards.filter(card => card.formalWriteStatus === 'written' && tasks.some(task => task.id === card.taskId && task.cardId === card.id)).map(card => {
      const task = tasks.find(task => task.id === card.taskId);
      const snapshot = { id: card.id, taskId: card.taskId, fields: clone(card.fields), processedContent: card.processedContent };
      const current = state.tasks.find(item => item.id === task.id);
      if (!current || taskFields.some(key => task[key] !== current[key])) syncTaskCard(snapshot, task);
      return snapshot;
    });
  }

  function updateTask(state, id, patch, undoTasks) {
    const task = state.tasks.find(item => item.id === id);
    if (!task) return { state, changed: false, error: '找不到这件事，请重新打开日程' };
    const error = taskPatchError(patch);
    if (error) return { state, changed: false, error };
    const updated = { ...task, ...patch };
    // A missing, cleared or same-day end date all mean a single-day item.
    if (updated.endDate === null || updated.endDate === undefined || updated.endDate === updated.date) delete updated.endDate;
    if (updated.point === null) delete updated.point;
    // A real length is the missing time point: a reminder given one becomes an ordinary event.
    if (patch.durationEstimated === false && !Object.prototype.hasOwnProperty.call(patch, 'point')) delete updated.point;
    if (Object.prototype.hasOwnProperty.call(patch, 'start') && patch.point !== null && Number.isFinite(updated.start) &&
        updated.durationEstimated === true && (isPoint(task) || task.start === null)) {
      updated.point = isPointKind(updated.point) ? updated.point : 'start';
      updated.duration = pointDuration(updated.start);
    }
    const changedFields = taskFields.filter(key => updated[key] !== task[key]);
    if (!changedFields.length) return { state, changed: false };
    if (updated.endDate !== undefined && changedFields.some(key => scheduleFields.includes(key))) {
      const spanError = endDateError(updated);
      if (spanError) return { state, changed: false, error: spanError };
    }
    if (changedFields.some(key => scheduleFields.includes(key))) {
      if (updated.start !== null && updated.start + updated.duration > 1440) return { state, changed: false, error: '结束时间不能超过当天 24:00，跨日事项请分成两条记录' };
      const conflict = getConflicts(state.tasks.map(item => item.id === id ? updated : item)).find(item => item.taskIds.includes(id));
      if (conflict) return { state, changed: false, error: conflict.message };
    }
    const previousTasks = undoTasks === undefined ? state.tasks : undoTasks;
    if (!Array.isArray(previousTasks) || previousTasks.some(item => !item || typeof item.id !== 'string' || !state.tasks.some(current => current.id === item.id && current.cardId === item.cardId))) {
      return { state, changed: false, error: '撤销记录无效，请重新打开这件事' };
    }
    const next = clone(state);
    next.timelineUndo = clone(previousTasks);
    next.timelineUndoCards = cardUndoSnapshot(state, previousTasks);
    next.timelineUndoCreated = null;
    next.tasks[next.tasks.findIndex(item => item.id === id)] = clone(updated);
    const card = next.cards.find(item => item.id === task.cardId && item.taskId === id && item.formalWriteStatus === 'written');
    if (card) {
      const reviewedSchedule = changedFields.some(key => key === 'date' || key === 'start');
      syncTaskCard(card, updated, reviewedSchedule);
    }
    return { state: next, changed: true };
  }

  function undoTaskChange(state) {
    if (!Array.isArray(state.timelineUndo)) return state;
    const created = Array.isArray(state.timelineUndoCreated) ? state.timelineUndoCreated : [];
    if (created.some(entry => !entry || !entry.task || !entry.card ||
      JSON.stringify(state.tasks.find(task => task.id === entry.task.id)) !== JSON.stringify(entry.task) ||
      JSON.stringify(state.cards.find(card => card.id === entry.card.id)) !== JSON.stringify(entry.card))) return state;
    const next = clone(state);
    const snapshots = new Map(next.timelineUndo.map(task => [task.id, task]));
    const createdIds = new Set(created.map(entry => entry.task.id));
    const createdCardIds = new Set(created.map(entry => entry.card.id));
    next.tasks = next.tasks.filter(task => !createdIds.has(task.id));
    next.cards = next.cards.filter(card => !createdCardIds.has(card.id));
    // Keep captures and voice confirmations made after the edit, and never revive deleted tasks.
    next.tasks = next.tasks.map(task => {
      const previous = snapshots.get(task.id);
      return previous && previous.cardId === task.cardId ? keepDetails(previous, task) : task;
    });
    for (const task of next.tasks) {
      if (!snapshots.has(task.id)) continue;
      const card = next.cards.find(item => item.id === task.cardId && item.taskId === task.id && item.formalWriteStatus === 'written');
      if (!card) continue;
      const snapshot = Array.isArray(next.timelineUndoCards) && next.timelineUndoCards.find(item => item.id === card.id && item.taskId === task.id);
      if (snapshot) {
        card.fields = { ...snapshot.fields, rawInput: card.fields.rawInput };
        card.processedContent = snapshot.processedContent;
      } else syncTaskCard(card, task);
      mirrorRepeat(card.fields, task.repeatDays);
    }
    next.timelineUndo = null;
    next.timelineUndoCards = null;
    next.timelineUndoCreated = null;
    return next;
  }

  // Applies chat schedule changes and any midnight continuations as one undoable transaction.
  function applyTaskPatches(state, patches, continuations = [], now = new Date()) {
    if (!Array.isArray(patches) || !Array.isArray(continuations)) return { state, changed: false, error: '修改内容无效' };
    const snapshot = clone(state.tasks);
    let next = state, changed = false;
    for (const { id, patch } of patches) {
      const result = updateTask(next, id, patch, snapshot);
      if (result.error) return { state, changed: false, error: result.error, id };
      if (result.changed) { next = result.state; changed = true; }
    }
    const created = [];
    for (const part of continuations) {
      const source = next.tasks.find(task => task.id === part.sourceId);
      const sourceCard = source && next.cards.find(card => card.id === source.cardId && card.taskId === source.id && card.formalWriteStatus === 'written');
      if (!source || !sourceCard || !dateFromKey(part.date) || !Number.isInteger(part.start) || part.start < 0 || part.start >= 1440 ||
        !Number.isInteger(part.duration) || part.duration < 1 || part.start + part.duration > 1440) return { state, changed: false, error: '跨日续段内容无效' };
      const reservedCards = recoveryEntries(next).map(entry => entry?.card?.id).filter(Boolean);
      const reservedTasks = recoveryEntries(next).map(entry => entry?.task?.id).filter(Boolean);
      const cardId = nextId('card', now, next.cards, reservedCards);
      const taskId = nextId('task', now, next.tasks, reservedTasks);
      const durationEstimated = part.durationEstimated === true;
      const task = { id: taskId, cardId, title: source.title, date: part.date, start: part.start, duration: part.duration,
        durationEstimated, category: source.category, lane: source.lane, status: 'planned' };
      const card = { id: cardId, rawInput: sourceCard.rawInput, processedContent: source.title, inputMethod: sourceCard.inputMethod,
        ...(sourceCard.createdAt === undefined ? {} : { createdAt: sourceCard.createdAt }), formalWriteStatus: 'written', taskId, fields: {
          title: task.title, date: task.date, start: task.start, duration: task.duration, durationEstimated,
          category: task.category, lane: task.lane, rawInput: sourceCard.rawInput
        } };
      next = clone(next);
      next.tasks.push(task);
      next.cards.push(card);
      created.push({ task, card });
      changed = true;
    }
    if (!changed) return { state, changed: false };
    next.timelineUndo = clone(snapshot);
    next.timelineUndoCards = cardUndoSnapshot(state, snapshot);
    next.timelineUndoCreated = created;
    return { state: next, changed: true, created: created.map(entry => entry.task.id) };
  }

  // Sub-items and related links are task details: they sync with the task but stay
  // outside the timeline undo, so undoing a drag never discards newer detail edits.
  // The repeat setting follows the same undo rule but is changed only by setTaskRepeat.
  const detailFields = ['subtasks', 'materials'];
  const detailLimits = { subtasks: 20, subtaskTitle: 100, materials: 8, url: 1000 };
  const detailIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
  const wpsHosts = ['kdocs.cn', 'wps.cn', 'wps.com'];

  function materialKind(url) {
    const host = new URL(url).hostname.toLowerCase();
    return wpsHosts.some(domain => host === domain || host.endsWith(`.${domain}`)) ? 'wps' : 'web';
  }

  // Accepts pasted links with or without a scheme; only http(s) without credentials is kept.
  function normalizeLink(input) {
    const text = String(input == null ? '' : input).trim();
    if (!text) return { error: '先粘贴一个链接' };
    if (text.length > detailLimits.url || /\s/.test(text)) return { error: '链接格式无效' };
    let url;
    // “example.com:8080” is a host and port, not a scheme.
    try { url = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text) ? text : `https://${text}`); }
    catch { return { error: '链接格式无效' }; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return { error: '仅支持 http 或 https 网页链接' };
    if (!url.hostname.includes('.') || url.href.length > detailLimits.url) return { error: '链接格式无效' };
    return { url: url.href, kind: materialKind(url.href) };
  }

  function uniqueIds(items) {
    return new Set(items.map(item => item.id)).size === items.length;
  }

  function taskDetailsError(details) {
    const owns = key => Object.prototype.hasOwnProperty.call(details, key);
    if (owns('subtasks')) {
      const items = details.subtasks;
      if (!Array.isArray(items) || items.length > detailLimits.subtasks) return '子事项无效';
      if (items.some(item => !item || typeof item !== 'object' || Object.keys(item).some(key => !['id', 'title', 'done'].includes(key)) ||
        typeof item.id !== 'string' || !detailIdPattern.test(item.id) || typeof item.title !== 'string' || !item.title.trim() ||
        item.title.length > detailLimits.subtaskTitle || typeof item.done !== 'boolean') || !uniqueIds(items)) return '子事项无效';
    }
    if (owns('repeatDays') && repeatDaysError(details.repeatDays)) return '重复方式无效';
    if (owns('repeatThrough') && !dateFromKey(details.repeatThrough)) return '重复方式无效';
    if (owns('repeatOf') && (typeof details.repeatOf !== 'string' || !detailIdPattern.test(details.repeatOf))) return '重复方式无效';
    if (owns('materials')) {
      const items = details.materials;
      if (!Array.isArray(items) || items.length > detailLimits.materials) return '相关资料无效';
      if (items.some(item => {
        if (!item || typeof item !== 'object' || Object.keys(item).some(key => !['id', 'kind', 'url'].includes(key)) ||
          typeof item.id !== 'string' || !detailIdPattern.test(item.id) || typeof item.url !== 'string') return true;
        const link = normalizeLink(item.url);
        return !!link.error || link.url !== item.url || link.kind !== item.kind;
      }) || !uniqueIds(items)) return '相关资料无效';
    }
    return null;
  }

  function updateTaskDetails(state, id, patch) {
    const task = state.tasks.find(item => item.id === id);
    if (!task) return { state, changed: false, error: '找不到这件事，请重新打开日程' };
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !detailFields.includes(key))) return { state, changed: false, error: '修改内容无效' };
    const error = taskDetailsError(patch);
    if (error) return { state, changed: false, error };
    if (Object.keys(patch).every(key => JSON.stringify(patch[key]) === JSON.stringify(task[key] || []))) return { state, changed: false };
    const next = clone(state);
    Object.assign(next.tasks.find(item => item.id === id), clone(patch));
    return { state: next, changed: true };
  }

  // A caller that must not add the same entry twice (a retried request) names the id the entry is to get; an id that
  // is malformed or already taken is ignored, and the entry gets a fresh one.
  function entryId(wanted, prefix, now, items) {
    return typeof wanted === 'string' && detailIdPattern.test(wanted) && !items.some(item => item.id === wanted) ? wanted : nextId(prefix, now, items);
  }

  function addSubtask(state, id, title, now = new Date(), itemId) {
    const task = state.tasks.find(item => item.id === id);
    if (!task) return { state, changed: false, error: '找不到这件事，请重新打开日程' };
    const text = String(title == null ? '' : title).trim();
    if (!text) return { state, changed: false, error: '先写下子事项' };
    if (text.length > detailLimits.subtaskTitle) return { state, changed: false, error: `子事项最多 ${detailLimits.subtaskTitle} 字` };
    const subtasks = task.subtasks || [];
    if (subtasks.length >= detailLimits.subtasks) return { state, changed: false, error: `每件事最多 ${detailLimits.subtasks} 个子事项` };
    return updateTaskDetails(state, id, { subtasks: [...subtasks, { id: entryId(itemId, 'sub', now, subtasks), title: text, done: false }] });
  }

  function toggleSubtask(state, id, subtaskId) {
    const subtasks = state.tasks.find(item => item.id === id)?.subtasks || [];
    if (!subtasks.some(item => item.id === subtaskId)) return { state, changed: false, error: '找不到这个子事项' };
    return updateTaskDetails(state, id, { subtasks: subtasks.map(item => item.id === subtaskId ? { ...item, done: !item.done } : item) });
  }

  function renameSubtask(state, id, subtaskId, title) {
    const subtasks = state.tasks.find(item => item.id === id)?.subtasks || [];
    if (!subtasks.some(item => item.id === subtaskId)) return { state, changed: false, error: '找不到这个子事项' };
    const text = String(title == null ? '' : title).trim();
    if (!text) return { state, changed: false, error: '先写下子事项' };
    if (text.length > detailLimits.subtaskTitle) return { state, changed: false, error: `子事项最多 ${detailLimits.subtaskTitle} 字` };
    return updateTaskDetails(state, id, { subtasks: subtasks.map(item => item.id === subtaskId ? { ...item, title: text } : item) });
  }

  function removeSubtask(state, id, subtaskId) {
    const subtasks = state.tasks.find(item => item.id === id)?.subtasks || [];
    if (!subtasks.some(item => item.id === subtaskId)) return { state, changed: false, error: '找不到这个子事项' };
    return updateTaskDetails(state, id, { subtasks: subtasks.filter(item => item.id !== subtaskId) });
  }

  function addMaterial(state, id, input, now = new Date(), itemId) {
    const task = state.tasks.find(item => item.id === id);
    if (!task) return { state, changed: false, error: '找不到这件事，请重新打开日程' };
    const link = normalizeLink(input);
    if (link.error) return { state, changed: false, error: link.error };
    const materials = task.materials || [];
    if (materials.some(item => item.url === link.url)) return { state, changed: false, error: '这个链接已经添加过了' };
    if (materials.length >= detailLimits.materials) return { state, changed: false, error: `每件事最多 ${detailLimits.materials} 条相关资料` };
    return updateTaskDetails(state, id, { materials: [...materials, { id: entryId(itemId, 'link', now, materials), kind: link.kind, url: link.url }] });
  }

  function removeMaterial(state, id, materialId) {
    const materials = state.tasks.find(item => item.id === id)?.materials || [];
    if (!materials.some(item => item.id === materialId)) return { state, changed: false, error: '找不到这条相关资料' };
    return updateTaskDetails(state, id, { materials: materials.filter(item => item.id !== materialId) });
  }

  // Repeat days are ISO weekdays (1 = Monday … 7 = Sunday), ascending and unique.
  // No field means 仅此一次; all seven days means 每天.
  const weekdayNames = ['一', '二', '三', '四', '五', '六', '日'];
  function repeatDaysError(days) {
    return Array.isArray(days) && days.length >= 1 && days.length <= 7 &&
      days.every((day, index) => Number.isInteger(day) && day >= 1 && day <= 7 && (index === 0 || day > days[index - 1])) ? null : '重复方式无效';
  }

  function repeatLabel(days) {
    if (repeatDaysError(days)) return '仅此一次';
    return days.length === 7 ? '每天' : `每周${days.map(day => weekdayNames[day - 1]).join('、')}`;
  }

  function mirrorRepeat(target, days) {
    if (Array.isArray(days) && days.length) target.repeatDays = days.slice();
    else delete target.repeatDays;
  }

  // A repeating event is written into the schedule: every later day the rule names gets its own event (own card,
  // status and edits) from today up to REPEAT_AHEAD days out. Each copy names the event holding the rule in repeatOf;
  // that event keeps repeatDays and repeatThrough, the last day written.
  // ponytail: copies are written only when the rule is chosen, never on refresh or sync (so two devices never write
  // the same day twice); a series stops at repeatThrough until the rule is chosen again. Upgrade: roll it forward after a sync.
  const REPEAT_AHEAD = 84;
  const isoWeekday = key => dateFromKey(key).getDay() || 7;
  function repeatSource(state, task) {
    const source = task && typeof task.repeatOf === 'string' && state.tasks.find(item => item.id === task.repeatOf);
    return source && !source.repeatOf ? source : task;
  }

  // Copies that leave when the rule no longer names their weekday: from today on, not started by the clock (one that
  // already ended earlier today stays), no ticked sub-item, and not the copy the rule is being changed from.
  function strayCopies(state, sourceId, days, keepId, now) {
    const today = dateKey(now);
    return new Set(state.tasks.filter(item => item.repeatOf === sourceId && item.id !== keepId && item.date >= today &&
      ['planned', 'near'].includes(taskState(item, now).key) && !(item.subtasks || []).some(sub => sub.done) &&
      !days.includes(isoWeekday(item.date))).map(item => item.id));
  }
  function withoutTasks(state, ids) {
    return { ...state, tasks: state.tasks.filter(item => !ids.has(item.id)), cards: state.cards.filter(item => !ids.has(item.taskId)) };
  }

  // Two devices chose different rules for one event: once one version is kept, the copies the other rule wrote go.
  function tidyRepeat(state, id, now = new Date()) {
    const source = state.tasks.find(item => item.id === id);
    const stray = source ? strayCopies(state, id, source.repeatDays || [], null, now) : new Set();
    return stray.size ? withoutTasks(state, stray) : state;
  }

  // The rule is saved on the event holding it and mirrored on its written card, so both sync to the cloud.
  // Stray copies (above) leave; done and past ones stay. Weekdays already in the rule are only extended
  // past repeatThrough, so a deleted copy stays deleted.
  function setTaskRepeat(state, id, days, now = new Date()) {
    const picked = state.tasks.find(item => item.id === id);
    if (!picked) return { state, changed: false, error: '找不到这件事，请重新打开日程' };
    const task = repeatSource(state, picked);
    const normalized = Array.isArray(days) ? [...new Set(days)].sort((a, b) => a - b) : null;
    if (!normalized || (normalized.length && repeatDaysError(normalized))) return { state, changed: false, error: '重复方式无效' };
    const today = dateKey(now), old = task.repeatDays || [];
    const through = normalized.length ? addDays(task.date > today ? task.date : today, REPEAT_AHEAD) : undefined;
    if (JSON.stringify(normalized) === JSON.stringify(old) && (!through || task.repeatThrough >= through)) return { state, changed: false };
    const next = withoutTasks(clone(state), strayCopies(state, task.id, normalized, id, now));
    const source = next.tasks.find(item => item.id === task.id);
    const card = next.cards.find(item => item.id === source.cardId && item.taskId === source.id && item.formalWriteStatus === 'written');
    if (through && card) {
      // A day already written (or deleted but still undoable, or holding a copy renamed by an import) is never written twice.
      const taken = new Set([...next.tasks, ...next.cards, ...deletedEntries(next.deletionUndo).flatMap(entry => [entry && entry.task, entry && entry.card])]
        .filter(Boolean).map(item => item.id));
      const written = new Set(next.tasks.filter(item => item.repeatOf === source.id).map(item => item.date));
      const first = addDays(task.date, 1) > today ? addDays(task.date, 1) : today;
      for (let day = first; day <= through; day = addDays(day, 1)) {
        const weekday = isoWeekday(day), suffix = `-${day.replace(/-/g, '')}`;
        if (!normalized.includes(weekday) || (old.includes(weekday) && task.repeatThrough >= day)) continue;
        const taskId = source.id.slice(0, 119) + suffix, cardId = card.id.slice(0, 119) + suffix;
        if (taken.has(taskId) || taken.has(cardId) || written.has(day)) continue;
        const copy = { ...clone(source), id: taskId, cardId, date: day, status: 'planned', repeatOf: source.id };
        delete copy.repeatDays;
        delete copy.repeatThrough;
        if (copy.endDate) copy.endDate = addDays(copy.endDate, daysBetween(source.date, day));
        if (copy.subtasks) copy.subtasks = copy.subtasks.map(sub => ({ ...sub, done: false }));
        const copyCard = { id: cardId, rawInput: card.rawInput, processedContent: card.processedContent, inputMethod: card.inputMethod,
          ...(card.createdAt === undefined ? {} : { createdAt: card.createdAt }), formalWriteStatus: 'written', taskId, fields: clone(card.fields),
          ...(card.demo ? { demo: true } : {}) };
        delete copyCard.fields.repeatDays;
        syncTaskCard(copyCard, copy);
        next.tasks.push(copy);
        next.cards.push(copyCard);
      }
    }
    // The notebook refuses to load more than 10000 of either, so never save past that.
    if (next.tasks.length > 10000 || next.cards.length > 10000) return { state, changed: false, error: '日程里的事项太多，排不下这些重复事项' };
    mirrorRepeat(source, normalized);
    if (card) mirrorRepeat(card.fields, normalized);
    if (through) source.repeatThrough = through;
    else delete source.repeatThrough;
    // A copy whose event is gone holds its own rule from now on.
    delete source.repeatOf;
    return { state: next, changed: true };
  }

  function keepDetails(snapshot, current) {
    const restored = { ...snapshot };
    for (const key of [...detailFields, 'repeatDays', 'repeatThrough', 'repeatOf']) {
      if (Object.prototype.hasOwnProperty.call(current, key)) restored[key] = current[key];
      else delete restored[key];
    }
    return restored;
  }

  function taskState(task, now = new Date()) {
    const labels = { planned: '待开始', near: '快到时间', in_progress: '进行中', completed: '已完成', missed: '计划时间已过', postponed: '已延后' };
    let key = task.status;
    if (!['completed', 'postponed', 'in_progress'].includes(key)) {
      key = 'planned';
      if (task.start !== null && Number.isFinite(task.start)) {
        const day = dateFromKey(task.date);
        if (day) {
          day.setHours(0, task.start, 0, 0);
          const minutesUntil = (day.getTime() - now.getTime()) / 60000;
          // A reminder has no end: once its time has passed and it is not done, it is overdue.
          if (isPoint(task) && minutesUntil <= 0) key = 'missed';
          else if (task.durationEstimated !== true && Number.isFinite(task.duration) && task.duration > 0 && minutesUntil <= -task.duration) key = 'missed';
          else if (minutesUntil <= 0) key = 'in_progress';
          else if (minutesUntil <= 15) key = 'near';
        }
      }
    }
    return { key, label: key === 'in_progress' && task.status !== 'in_progress' ? '计划进行中' : labels[key] };
  }

  // 「提醒 14:00」 for a start, 「至 15:00」 for an end.
  function pointLabel(task) {
    if (!isPoint(task)) return '';
    return task.point === 'end' ? `至 ${formatTime(task.start)}` : `提醒 ${formatTime(task.start)}`;
  }

  // Adding the missing time point turns a reminder into an ordinary event: a start-type reminder takes
  // `time` as its end, an end-type reminder takes it as its start. The marker goes, the real length is written.
  function pointSpan(task, time) {
    if (!isPoint(task)) return { error: '这件事已经有完整的时间段' };
    if (!Number.isInteger(time) || time < 0 || time > 1440) return { error: '请选择有效的时间' };
    const start = task.point === 'start' ? task.start : time, end = task.point === 'start' ? time : task.start;
    if (!(end > start)) return { error: task.point === 'start' ? '结束时间要晚于开始时间' : '开始时间要早于结束时间' };
    if (start >= 1440 || end > 1440) return { error: '结束时间不能超过当天 24:00，跨日事项请分成两条记录' };
    return { patch: { start, duration: end - start, durationEstimated: false, point: null } };
  }
  function completePoint(state, id, time) {
    const task = state.tasks.find(item => item.id === id);
    if (!task) return { state, changed: false, error: '找不到这件事，请重新打开日程' };
    const span = pointSpan(task, time);
    return span.error ? { state, changed: false, error: span.error } : updateTask(state, id, span.patch);
  }
  function completePointDraft(state, cardId, time) {
    const card = state.cards.find(item => item.id === cardId);
    if (!card || card.formalWriteStatus !== 'pending_confirmation') return { state, changed: false, error: '这条草稿已经不在待确认里' };
    const span = pointSpan(card.fields, time);
    return span.error ? { state, changed: false, error: span.error } : updateDraft(state, cardId, span.patch);
  }
  // ③ 手动放置: the reminder becomes a 30-minute event card at its time (an end reminder ends there),
  // marked as an estimate so its edges are then dragged into place on the timeline.
  function placePoint(state, id) {
    const task = state.tasks.find(item => item.id === id);
    if (!task) return { state, changed: false, error: '找不到这件事，请重新打开日程' };
    if (!isPoint(task)) return { state, changed: false, error: '这件事已经有完整的时间段' };
    const start = task.point === 'end' ? Math.max(0, task.start - 30) : Math.min(task.start, 1439);
    const end = task.point === 'end' ? Math.max(task.start, start + 1) : Math.min(1440, task.start + 30);
    return updateTask(state, id, { start, duration: end - start, durationEstimated: true, point: null });
  }
  // ② 到下一件事开始: the event said after a start reminder in the same sentence (its cards share aiGroup),
  // on the same day and later, whose start can end the reminder. Null when the sentence had no such event.
  function followingEvent(state, cardId) {
    const card = state.cards.find(item => item.id === cardId);
    if (!card || !card.aiGroup) return null;
    const live = item => {
      const task = item.taskId && state.tasks.find(t => t.id === item.taskId);
      if (task) return task.status === 'cancelled' ? null : task;
      return item.formalWriteStatus === 'pending_confirmation' ? item.fields : null;
    };
    const own = live(card);
    if (!isPoint(own) || own.point !== 'start') return null;
    let next = null;
    for (const item of state.cards) {
      if (item.id === card.id || item.aiGroup !== card.aiGroup) continue;
      const fields = live(item);
      if (!fields || fields.date !== own.date || !Number.isFinite(fields.start) || fields.start <= own.start) continue;
      if (!next || fields.start < next.start) next = { start: fields.start, title: fields.title };
    }
    return next;
  }

  function hasTime(task) {
    return Number.isFinite(task.start) && Number.isFinite(task.duration) && task.duration > 0;
  }
  function getConflicts(tasks) {
    // Concurrent activities are intentional: column preferences never reject a save.
    // Invalid dates/times and cross-day edits are validated separately by updateTask.
    return [];
  }

  // 单件事件占两列宽 (Figma 952:2): an event that nothing else overlaps in time is drawn two columns wide.
  // Touching ends do not overlap; reminders' reserved slots are not events; drafts count like any event.
  // Returns the set of those task objects (the very objects passed in). Sweep in start order: O(n log n).
  function loneTasks(tasks) {
    const days = new Map();
    for (const task of tasks) {
      if (!hasTime(task) || task.reserved === true) continue;
      if (!days.has(task.date)) days.set(task.date, []);
      days.get(task.date).push(task);
    }
    const lone = new Set();
    const overlap = (a, b) => a.start < b.start + b.duration && b.start < a.start + a.duration;
    for (const items of days.values()) {
      items.sort((a, b) => a.start - b.start || a.duration - b.duration);
      let reach = null; // of the earlier items, the one that ends last
      items.forEach((task, index) => {
        const next = items[index + 1];
        if (!(reach && overlap(reach, task)) && !(next && overlap(task, next))) lone.add(task);
        if (!reach || task.start + task.duration > reach.start + reach.duration) reach = task;
      });
    }
    return lone;
  }

  // How many columns a card covers. The extra column must exist: a lone event already in the day's last
  // column stays one wide, and a day with one column still shows two (so its lone event is two wide).
  function columnSpan(isLone, column, columnCount) {
    return isLone && column + 1 < Math.max(columnCount, 2) ? 2 : 1;
  }

  function layoutTasks(tasks) {
    const result = clone(tasks).map(task => ({ ...task, column: null, columnCount: 1, span: 1, conflict: false }));
    const days = new Map();
    result.forEach((task, index) => {
      if (!days.has(task.date)) days.set(task.date, []);
      days.get(task.date).push({ task, index });
    });
    const overlaps = (a, b) => a.start < b.start + b.duration && b.start < a.start + a.duration;
    // Of activities that may share a column, the set that does not overlap with the most time in all (touching ends do not overlap):
    // weighted interval scheduling, O(n log n). Ties keep the earlier-ending set.
    function fullest(entries) {
      const end = entry => entry.task.start + entry.task.duration;
      const items = entries.slice().sort((a, b) => end(a) - end(b) || a.task.start - b.task.start || a.index - b.index);
      const best = [0], took = [], before = [];
      items.forEach((item, j) => {
        let lo = 0, hi = j;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (end(items[mid]) <= item.task.start) lo = mid + 1; else hi = mid; }
        const withIt = item.task.duration + best[lo];
        took[j] = withIt > best[j];
        before[j] = lo;
        best[j + 1] = Math.max(best[j], withIt);
      });
      const chosen = [];
      for (let j = items.length - 1; j >= 0;) {
        if (took[j]) { chosen.push(items[j]); j = before[j] - 1; } else j -= 1;
      }
      return chosen;
    }
    for (const entries of days.values()) {
      const timed = entries.filter(({ task }) => hasTime(task));
      // A reserved slot (a reminder's capsule) holds the first column where it is; what overlaps one cannot go there.
      const reserved = timed.filter(({ task }) => task.reserved === true);
      for (const { task } of reserved) task.column = 0;
      let rest = timed.filter(({ task }) => task.reserved !== true);
      let column = 0;
      if (rest.length <= 300) {
        // The inner (left) column is filled as fully as it can be, then the next from what is left, and so on: a column preference
        // does not place an activity, so no column holds an empty stretch an activity beside it could have filled.
        // ponytail: one pass per column, O(columns · n log n); a day of more than 300 timed items goes the start-order way below.
        while (rest.length) {
          const chosen = new Set(fullest(column === 0 ? rest.filter(({ task }) => !reserved.some(slot => overlaps(slot.task, task))) : rest));
          for (const { task } of chosen) task.column = column;
          rest = rest.filter(entry => !chosen.has(entry));
          column += 1;
        }
      } else {
        // Each in start order takes the first column free for its whole time; a column keeps its items sorted for a binary search.
        const columns = reserved.length ? [reserved.map(({ task }) => task).sort((a, b) => a.start - b.start)] : [];
        const fits = (items, task) => {
          let lo = 0, hi = items.length;
          while (lo < hi) { const mid = (lo + hi) >>> 1; if (items[mid].start < task.start) lo = mid + 1; else hi = mid; }
          return { at: lo, free: (lo === 0 || items[lo - 1].start + items[lo - 1].duration <= task.start) && (lo === items.length || task.start + task.duration <= items[lo].start) };
        };
        for (const { task } of rest.sort((a, b) => a.task.start - b.task.start || a.index - b.index)) {
          let index = 0, slot = null;
          for (; index < columns.length; index++) { slot = fits(columns[index], task); if (slot.free) break; }
          if (index === columns.length) { columns.push([task]); } else columns[index].splice(slot.at, 0, task);
          task.column = index;
        }
        column = columns.length;
      }
      const count = Math.max(1, reserved.length ? Math.max(column, 1) : column);
      for (const { task } of entries) task.columnCount = count;
    }
    const lone = loneTasks(result);
    for (const task of result) if (task.column !== null && task.reserved !== true) task.span = columnSpan(lone.has(task), task.column, task.columnCount);
    return result;
  }

  function createDemoState(now = new Date()) {
    let state = createState();
    ['今天上午9点和团队开会，一小时', '今天中午12点和朋友吃饭，一小时', '今天下午3点读书，半小时', '今天傍晚6点散步，半小时', '记得买点水果呀'].forEach(raw => {
      state = capture(state, raw, 'text', now).state;
    });
    state = capture(state, '嗯，明天下午两点去取快递', 'voice', now).state;
    return state;
  }

  // Exclude AI progress text: only record content should invalidate an edit.
  function revisionCardContent(card) {
    if (!card) return null;
    // updatedAt is the sync layer's edit time, not content.
    const { aiStatus, aiNotes, aiError, updatedAt, ...content } = card;
    return content;
  }
  function entityRevisions(state) {
    const cards = new Map(state.cards.map(card => [card.id, card]));
    return {
      task: Object.fromEntries(state.tasks.map(task => [task.id, JSON.stringify({ task, card: revisionCardContent(cards.get(task.cardId)) })])),
      draft: Object.fromEntries(state.cards.filter(card => card.formalWriteStatus === 'pending_confirmation').map(card => [card.id, JSON.stringify(revisionCardContent(card))]))
    };
  }
  // Host snapshots carry session revisions; plain notebooks use exact content tokens.
  // Both stay local and never become model input or cloud record fields.
  function entityRevision(state, kind, id) {
    if (state.entityRevisions) return state.entityRevisions[kind]?.[id] ?? null;
    if (kind === 'draft') {
      const card = state.cards.find(item => item.id === id && item.formalWriteStatus === 'pending_confirmation');
      return card ? JSON.stringify(revisionCardContent(card)) : null;
    }
    if (kind === 'task') {
      const task = state.tasks.find(item => item.id === id);
      if (!task) return null;
      const card = state.cards.find(item => item.id === task.cardId);
      return JSON.stringify({ task, card: revisionCardContent(card) });
    }
    return null;
  }

  // The one notebook shape check: the web app, its cloud replica and the iPhone app all accept exactly this.
  // The sanitizers drop an undo that would no longer restore a valid notebook.
  // 苹果日历 (iPhone 设置 › 苹果日历 › 同步到云端): a read-only copy of the ticked calendars from 30 days back to 90 days
  // ahead, in state.calendar and synced as `calendar` records. Only the phone writes it, by replacing the whole list
  // (setCalendar); every device shows it beside its own events and never edits it. Title, time, all-day, calendar name.
  const CALENDAR_LIMIT = 3000, CALENDAR_KEYS = ['id', 'title', 'start', 'end', 'allDay', 'calendar'];
  const calendarTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
  function calendarEventError(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).some(key => !CALENDAR_KEYS.includes(key))) return '苹果日历事项格式无效';
    if (typeof event.id !== 'string' || !/^apple-[a-f0-9]{32}$/.test(event.id)) return '苹果日历事项编号无效';
    if (typeof event.title !== 'string' || !event.title.length || event.title.length > 500) return '苹果日历事项标题无效';
    if (typeof event.calendar !== 'string' || event.calendar.length > 100 || typeof event.allDay !== 'boolean') return '苹果日历事项格式无效';
    if (!calendarTime.test(event.start) || !calendarTime.test(event.end) || Number.isNaN(Date.parse(event.start)) || !(Date.parse(event.end) >= Date.parse(event.start))) return '苹果日历事项时间无效';
    return null;
  }
  function calendarError(events) {
    if (!Array.isArray(events) || events.length > CALENDAR_LIMIT) return '苹果日历事项太多';
    const ids = new Set();
    for (const event of events) {
      const error = calendarEventError(event);
      if (error) return error;
      if (ids.has(event.id)) return '苹果日历事项重复';
      ids.add(event.id);
    }
    return null;
  }
  // The whole copy at once; an empty list removes it (同步 turned off, or nothing in the window).
  function setCalendar(state, events) {
    const error = calendarError(events);
    if (error) throw Error(error);
    const next = clone(state);
    if (events.length) next.calendar = clone(events).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
    else delete next.calendar;
    return next;
  }
  // The 苹果日历 copy in this device's days: one piece per day an event covers, on the wall clock (a day with a clock
  // change is 23 or 25 hours long), all-day pieces untimed. The Mac's day view draws the timed ones; the chat may show
  // all of them to the model when it asks to read those days (chat-constraints.js scheduleContext).
  function calendarDays(events = []) {
    const pieces = [];
    for (const event of events) {
      const start = new Date(event.start), end = new Date(event.end);
      if (!(end >= start)) continue;
      for (let day = new Date(start.getFullYear(), start.getMonth(), start.getDate()); day <= end && pieces.length < 5000;) {
        const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
        if (end <= day && end > start) break; // it ends at this midnight
        const clock = time => time <= day ? 0 : time >= next ? 1440 : time.getHours() * 60 + time.getMinutes();
        const from = clock(start), to = clock(end), piece = { id: event.id, title: event.title, calendar: event.calendar, date: dateKey(day) };
        if (event.allDay) pieces.push({ ...piece, start: null, duration: null });
        else if (to > from) pieces.push({ ...piece, start: from, duration: to - from });
        day = next;
      }
    }
    return pieces;
  }
  function validateState(data) {
    if (data && data.recoveryHistory !== undefined) {
      if (!Array.isArray(data.recoveryHistory) || data.recoveryHistory.length > 10000) return false;
      const entries = data.recoveryHistory;
      if (entries.some(entry => !entry || !Number.isFinite(Date.parse(entry.deletedAt)) || !Number.isFinite(Date.parse(entry.expiresAt)) || Date.parse(entry.expiresAt) <= Date.parse(entry.deletedAt) || !Number.isInteger(entry.cardIndex) || entry.cardIndex < 0 || !Number.isInteger(entry.taskIndex) || entry.taskIndex < -1)) return false;
      if (entries.length && !validateState({...createState(), cards: entries.map(e => e.card), tasks: entries.filter(e => e.task).map(e => e.task)})) return false;
    }

    if (data && data.calendar !== undefined && calendarError(data.calendar)) return false;
    if (!data || data.version !== 1 || !Array.isArray(data.tasks) || !Array.isArray(data.cards) || !data.settings || !['standard','large','xlarge'].includes(data.settings.font) || data.tasks.length > 10000 || data.cards.length > 10000) return false;
    const ids = new Set(),tasksByCard = new Map(),cardIds = new Set();
    const validId=id=>typeof id==='string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id) && !['settings','__proto__','constructor','prototype'].includes(id);
    const validFields = (t, allowMissingDuration = false) => typeof t.title === 'string' && t.title.length > 0 && t.title.length <= 5000 && /^\d{4}-\d{2}-\d{2}$/.test(t.date) && dateKey(new Date(t.date+'T12:00:00')) === t.date && (t.start === null || Number.isInteger(t.start) && t.start >= 0 && t.start < 1440) && ((allowMissingDuration && t.duration === null) || (Number.isFinite(t.duration) && t.duration > 0 && t.duration <= 1440)) && (t.category === null || categories.some(c=>c.id===t.category)) && !endDateError(t);
    for (const t of data.tasks) {
      if (!validId(t.id) || ids.has(t.id) || !validFields(t) || !isValidLane(t.lane) || !['planned','in_progress','completed','postponed'].includes(t.status) || taskDetailsError(t)) return false;
      if(tasksByCard.has(t.cardId))return false;
      tasksByCard.set(t.cardId,t);ids.add(t.id);
    }
    for (const card of data.cards) {
      const missingLength = card.formalWriteStatus !== 'written' || card.fields?.start === null && card.fields?.durationEstimated === true;
      if (!validId(card.id) || ids.has(card.id) || (card.createdAt !== undefined && typeof card.createdAt !== 'string') || typeof card.rawInput !== 'string' || typeof card.processedContent !== 'string' || !['text','voice'].includes(card.inputMethod) || !['written','pending_confirmation','cancelled'].includes(card.formalWriteStatus) || !validFields(card.fields, missingLength) || (card.fields.lane !== undefined && !isValidLane(card.fields.lane)) || (card.fields.repeatDays !== undefined && repeatDaysError(card.fields.repeatDays))) return false;
      const linked = tasksByCard.get(card.id);
      if (card.formalWriteStatus === 'written' ? !linked || linked.id !== card.taskId : !!linked || card.taskId !== null) return false;
      ids.add(card.id);cardIds.add(card.id);
    }
    return data.tasks.every(t=>cardIds.has(t.cardId));
  }
  function sanitizeUndo(data) {
    if(!data.timelineUndo){data.timelineUndoCards=null;data.timelineUndoCreated=null;return;}
    try { if(!Array.isArray(data.timelineUndo) || !validateState(undoTaskChange(data)))throw Error(); }
    catch { data.timelineUndo=null;data.timelineUndoCards=null;data.timelineUndoCreated=null; }
  }
  function sanitizeDeletionUndo(data) {
    if(!data.deletionUndo)return;
    try {
      const entries=deletedEntries(data.deletionUndo);
      if(!entries.length || entries.length>10000 || entries.some(entry=>!Number.isInteger(entry.cardIndex) || entry.cardIndex<0 || !Number.isInteger(entry.taskIndex) || entry.taskIndex< -1))throw Error();
      const snapshot={...createState(),cards:entries.map(entry=>entry.card),tasks:entries.filter(entry=>entry.task).map(entry=>entry.task)};
      if(!validateState(snapshot))throw Error();
      const restored=restoreDeletedCard(data);
      if(restored===data || !validateState(restored))throw Error();
    } catch {data.deletionUndo=null;}
  }

  return { RECOVERY_POLICIES, recoveryPolicy, recoveryBytes, recoveryEntries, pruneRecovery, deletionCapacityError, restoreRecovery, purgeRecovery, categories, categoryFor, dateKey, addDays, formatTime, parseInput, parseDrafts, draftText, cleanSpokenText, createState, capture, captureDraft, confirmCard, cancelCard, confirmVoice, cancelVoice, updateDraft, deleteCard, deleteCards, deletedEntries, deletionPreview, restoreDeletedCard, isValidLane, preferredColumn, updateTask, applyTaskPatches, undoTaskChange, entityRevision, entityRevisions, normalizeLink, taskDetailsError, updateTaskDetails, weekdayNames, repeatDaysError, repeatLabel, repeatSource, setTaskRepeat, tidyRepeat, addSubtask, toggleSubtask, renameSubtask, removeSubtask, addMaterial, removeMaterial, taskState, getConflicts, layoutTasks, loneTasks, columnSpan, endDateError, createDemoState, validateState, setCalendar, calendarDays, sanitizeUndo, sanitizeDeletionUndo, POINT_DURATION, pointDuration, isPoint, pointLabel, completePoint, completePointDraft, placePoint, followingEvent };
});
