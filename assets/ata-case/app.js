(() => {
  'use strict';
  const C = window.ATACore;
  const AI = window.ATAAICapture;
  const aiRequests = new Map();
  let captureSubmission = null;
  const Calendar = window.ATACalendar;
  const desktop = window.ATADesktop;
  const storage = desktop?.storage || window.localStorage;
  let desktopCapture = false, nativeSpeechPrefix = '';
  const $ = id => document.getElementById(id);
  const clone = value => JSON.parse(JSON.stringify(value));
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // Rewriting identical markup recreates every frosted-glass layer and makes
  // the page re-blur after each drop or clock tick, so unchanged writes are skipped.
  const renderedHTML = new WeakMap();
  function setHTML(el, html) { if (renderedHTML.get(el) === html) return; renderedHTML.set(el, html); el.innerHTML = html; }
  // Timeline blocks are patched by task id: only blocks whose markup changed are replaced.
  function patchTaskBlocks(host, blocks, key = 'taskId') {
    const current = new Map([...host.children].map(el => [el.dataset[key], el]));
    blocks.forEach(({ id, html }, index) => {
      let block = current.get(id); current.delete(id);
      if (!block || renderedHTML.get(block) !== html) {
        const template = document.createElement('template'); template.innerHTML = html;
        const fresh = template.content.firstElementChild; renderedHTML.set(fresh, html);
        if (block) block.replaceWith(fresh); block = fresh;
      }
      if (host.children[index] !== block) host.insertBefore(block, host.children[index] || null);
    });
    current.forEach(el => el.remove());
  }
  let STORAGE = 'ata.notebook.v1';
  let DRAFT = 'ata.capture.draft.v1';
  let cloudController = null, cloudReady = false, pendingReminderMessage = null, authGate = null;
  let persistenceAvailable = true;
  let progressReady = !window.ATACloud;
  let progressSnapshot = '', progressReset = false;
  let progressScope = C.dateKey()+'-'+Math.random().toString(36).slice(2), progressRevision = 0;
  let state = C.createState();
  // Chat revisions are local session tokens. They advance on every committed
  // content change, including A -> B -> A, while ignoring AI progress labels.
  const chatRevisionLedger = new Map();
  let chatRevisionScope = progressScope, chatRevisionSeq = 0;
  function refreshChatRevisions() {
    if(chatRevisionScope!==progressScope){chatRevisionLedger.clear();chatRevisionScope=progressScope;}
    const contents=C.entityRevisions(state), versions={task:{},draft:{}}, seen=new Set();
    for(const kind of ['task','draft'])for(const [id,content] of Object.entries(contents[kind])) {
      const key=kind+':'+id;seen.add(key);
      let entry=chatRevisionLedger.get(key);
      if(!entry || entry.content!==content){entry={content,revision:String(++chatRevisionSeq)};chatRevisionLedger.set(key,entry);}
      versions[kind][id]=entry.revision;
    }
    for(const key of chatRevisionLedger.keys())if(!seen.has(key))chatRevisionLedger.delete(key);
    return versions;
  }
  const chatEntityRevision=(kind,id)=>refreshChatRevisions()[kind]?.[id] ?? null;
  let view = 'home', selectedDate = C.dateKey();
  // 事件库 is four status columns. Each owns its 日 / 周 / 月 / 全部 range and its own selection (AP-15),
  // and only one row opens into a card at a time so a column keeps its place while a card is read.
  const PACK_COLUMNS = [
    { key: 'unstarted', label: '未开始事件' },
    { key: 'pending', label: '待确认事件' },
    { key: 'overdue', label: '逾期事件' },
    { key: 'completed', label: '已完成事件' }
  ];
  // One 日 / 周 / 月 / 全部 for all four columns (Figma 1072:590), anchored on the date in the toolbar. Opening the
  // library shows 全部 ('' = no range); 日 / 周 / 月 are only a filter, and 全部 lifts it.
  let packScope = '';
  let packExpanded = null, packSelecting = null, bulkDeleteIds = [], bulkDeleteShown = null;
  const packSelected = new Set();
  let packDrag = null, packDrop = null;
  // Rows moved aside to open a gap for a held row; each card's column as last rendered (arrivals go on top).
  let packShifted = new Map();
  const packSeen = new Map();
  let rangeMode = 'day', reminderLead = 5;
  const dismissedReminders = new Set();
  // Reminders always show in the window (Figma 550:1474 has no off switch); the lead time and the
  // macOS system-notification choice stay on this device: native preferences in the Mac app, localStorage in a browser.
  const REMINDER_PREFS = 'ata.reminders.v1';
  let reminderChannel = 'window', reminderPermission = 'unknown', reminderNotice = '';
  // 左栏查看方式 (Figma 509:3333 / 521:1178): 分类查看 keeps the grouped lists, 聚合查看 puts every event in
  // one column with its state. A per-device view preference, kept beside the notebook, never inside it.
  const SIDE_VIEW = 'ata.sideView.v1';
  let sideView = 'category';
  try { if (storage.getItem(SIDE_VIEW) === 'aggregate') sideView = 'aggregate'; } catch {}
  try {
    const saved = desktop ? window.ATA_NATIVE?.reminders : JSON.parse(localStorage.getItem(REMINDER_PREFS) || 'null');
    if (saved) {
      reminderLead = [5, 10, 15].includes(saved.lead) ? saved.lead : 5;
      reminderChannel = desktop && saved.channel === 'system' ? 'system' : 'window';
    }
  } catch {}
  // With macOS delivering reminders, the window stays quiet so each one is not shown twice.
  const systemRemindersActive = () => !!desktop && reminderChannel === 'system' && reminderPermission === 'authorized';
  // Onboarding for system notifications: first launch, then once more at the next timed task
  // after “暂不”, then never. Isolated or older native builds report 'done'.
  let reminderPrompt = desktop && ['launch', 'task'].includes(window.ATA_NATIVE?.reminders?.prompt) ? window.ATA_NATIVE.reminders.prompt : 'done';
  let reminderPromptOpen = false, reminderPromptStage = '', reminderPromptBaseline = null;
  let captureMode = 'text', recognition = null, recording = false, voiceSession = 0;
  let previousFocus = null, toastTimer, suppressedClick = 0, zoom = 1, savedLocally = true;
  let detailForm = null, detailsHtml = ''; // the inline sub-item / link form survives re-renders while typing
  // 补上时间: the choice being made in the detail card ({ id, choice: 'time'|'next'|'manual', time }) and the pack card whose time list is open.
  let pointFill = null, pointFillExpanded = true, packFill = null;
  let selectedTaskId = null; // on the wide workspace a single click shows a timeline event in the right card
  const extraSelected = new Set(); // ⌘/Ctrl-click adds more events; the chat bar then offers batch actions
  const selectionIds = () => selectedTaskId ? [...extraSelected, selectedTaskId] : [];
  const chatSpeech = { session: 0, seq: 1000000, handlers: null, recognition: null }; // dictation for the chat bar, apart from the capture sheet's
  const chatDraftIds = new Set(); // drafts made in the chat; only these are drawn on the schedule while they wait for confirmation
  // What the chat's reply in the week / month view points at (chat.js trayMarks): drawn on those panels only, never saved.
  // { tasks: { id: { state, note, isNew } }, drafts: { cardId: state }, days: { date: state }, ghosts: [{ date, title, category }], focus }
  let chatMarks = null;
  // The event card a chat reply brings up also becomes the selection (setMarks); it stays only while that event is still the selection,
  // so picking another, clicking it again or the bar's × puts it away.
  const chatCard = () => rangeMode!=='day' && chatMarks?.card && selectedTaskId===chatMarks.card ? chatMarks.card : '';
  let chatSelected = ''; // the event a reply selected (not one the user had selected already)
  // When each faint old place (ghost) first showed, so a redraw continues its fade-out instead of starting it again.
  const ghostShown = new Map();
  const hostListeners = new Set(); // chat.js asks to be told after every render and selection change
  const notifyHost = () => hostListeners.forEach(listener => { try { listener(); } catch {} });
  let repeatMenuTaskId = null, repeatMenuUp = false; // the 重复方式 menu stays open while the days are adjusted
  let overdueReturn = null; // where a clicked overdue row jumped from, so a second click goes back
  // 查看原始记录: which cards are expanded and whether each shows the tidied text or the words as said.
  const rawOpen = new Set(), rawView = new Map();
  let captureReplacing = null; // 重新回日程表: the overdue task the open capture sheet will replace
  const EC = window.ATAEventCard;
  const DS = window.ATADaySummary;
  const category = id => C.categories.find(c => c.id === id) || C.categories.at(-1);
  // Real pixels per minute of the timeline. CSS owns the scale (--minute), so measure instead of assuming.
  const minutePx = () => $('dayGrid').getBoundingClientRect().height / 1440 || 2;
  const minutes = value => { const [h,m] = value.split(':').map(Number); return h * 60 + m; };
  const nowMinutes = () => new Date().getHours() * 60 + new Date().getMinutes();
  const tasksForDate = (date, tasks = state.tasks) => tasks.filter(t => Calendar.covers(t, date)).sort((a,b) => (a.start ?? 2000) - (b.start ?? 2000));
  const dayTasks = (tasks = state.tasks) => tasksForDate(selectedDate, tasks);
  const clockText = task => task.start === null ? '还没定时间' : C.isPoint(task) ? C.pointLabel(task) : `${C.formatTime(task.start)}–${C.formatTime(task.start + task.duration)}${task.durationEstimated ? ` · 暂按${task.duration}分钟` : ''}`;
  function dateText(key) { return new Date(key+'T12:00:00').toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'}); }
  function animal(id='other', status='planned', size='') {
    const c = category(id), done = status === 'completed', sad = ['missed','postponed'].includes(status);
    const ears = {
      life: '<path d="M34 42C9 2 34-1 44 35M56 36C65-1 92 3 67 44" fill="#eee1ce"/>',
      work: '<path d="M23 48L19 17L43 30M57 30L82 17L77 49" fill="#ddd9ec"/>',
      health: '<path d="M24 48L17 16Q41 16 42 38M60 38Q63 16 85 16L77 49" fill="#dce6d5"/>',
      social: '<ellipse cx="30" cy="32" rx="9" ry="10" fill="#efdbd5"/><ellipse cx="72" cy="32" rx="9" ry="10" fill="#efdbd5"/>',
      learn: '<circle cx="22" cy="39" r="16" fill="#d9e4ec"/><circle cx="78" cy="39" r="16" fill="#d9e4ec"/>',
      other: '<circle cx="26" cy="32" r="12" fill="#e5e2dc"/><circle cx="75" cy="32" r="12" fill="#e5e2dc"/>'
    };
    const eyes = done ? '<path d="M33 55q5-7 10 0M58 55q5-7 10 0"/>' : sad ? '<path d="M33 51l10 3M58 54l10-3"/>' : '<circle cx="38" cy="54" r="2" fill="#4b5144"/><circle cx="63" cy="54" r="2" fill="#4b5144"/>';
    const nose = id === 'work' ? '<path d="M47 59l4 7 4-7z" fill="#d3ab6c"/>' : id === 'learn' ? '<ellipse cx="51" cy="59" rx="5" ry="8" fill="#687368"/>' : '<path d="M47 61q4 4 8 0"/>';
    const extras = status === 'near' ? '<path d="M85 4v9M92 17l5-5"/>' : done ? '<path d="M79 9l5 5 9-11"/>' : status === 'in_progress' ? '<path d="M4 58h9M88 58h9M8 67h7"/>' : '';
    return `<svg class="animal ${size}" viewBox="0 0 100 100" role="img" aria-label="${c.animal}"><g stroke="#4b5144" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ears[c.id]}<path d="M23 46C25 27 74 28 78 47L81 68C81 92 18 92 20 68Z" fill="${c.color}"/>${id === 'work' ? '<circle cx="38" cy="54" r="12" fill="#fffaf1"/><circle cx="63" cy="54" r="12" fill="#fffaf1"/>' : ''}<g fill="none">${eyes}${nose}<path d="M44 72q7 ${sad ? -5 : 5} 14 0"/>${extras}</g><path d="M31 87l-5 6M68 87l5 6"/></g></svg>`;
  }
  function validateState(data) { return C.validateState(data); }
  // A passing message: a moment just over the chat bar, gone after 3.5 s; nothing to press. The bar grows with a selected
  // event's chips, so the message is put over the bar as it is now (the CSS place is for when the bar is not shown).
  function toast(message) {
    const bar=document.querySelector('.ch-bar'), shown=bar?.getClientRects().length?bar.getBoundingClientRect():null;
    $('toast').style.bottom=shown?`${innerHeight-shown.top+10*unitPx()}px`:'';
    clearTimeout(toastTimer); $('toast').textContent=message; $('toast').classList.add('is-visible');
    toastTimer=setTimeout(()=>$('toast').classList.remove('is-visible'),3500);
  }
  // The other message cards (the last deletion, reminders) share one stack in the top-right corner (#noticeStack), one look and a × each.
  let closedDeletion=null;
  function renderNotices() {
    // The last deletion stays in every view until it is undone, closed, or replaced by a newer one.
    const deleted=C.deletedEntries(state.deletionUndo), key=deleted.length?digest(state.deletionUndo):null;
    if(!key)closedDeletion=null;
    $('cardDeleteNotice').hidden=!key || key===closedDeletion;
    if(deleted.length===1) {
      $('cardDeleteMessage').textContent=`已删除：${deleted[0].card.processedContent}`;
      $('cardDeleteDetail').textContent=deleted[0].task?'对应日程已一同移除。':'';
      $('undoCardDelete').textContent='撤销删除';
    } else if(deleted.length) {
      const tasks=deleted.filter(entry=>entry.task).length;
      $('cardDeleteMessage').textContent=`已删除 ${deleted.length} 张卡片`;
      $('cardDeleteDetail').textContent=tasks?`对应的 ${tasks} 个日程事项已一同移除。`:'';
      $('undoCardDelete').textContent=`撤销删除（${deleted.length} 张）`;
    }
  }
  function desktopProgressMessage(text, persistent = false) {
    if(desktop)desktop.send({action:'progressMessage',scope:progressScope,text,persistent}).catch(()=>{});
  }
  function save() {
    state=C.pruneRecovery(state);
    refreshChatRevisions();
    try { if (!persistenceAvailable) throw Error(); if(cloudController?.getStatus().user)cloudController.saveState(state);else storage.setItem(STORAGE, JSON.stringify(state)); if(!desktop){document.querySelector('.local-note').textContent='● 已自动保存在本机'; savedLocally=true; $('retrySave').hidden=true;} return true; }
    catch { savedLocally=false; $('retrySave').hidden=false; document.querySelector('.local-note').textContent='○ 暂未保存，请重试'; toast('浏览器暂时无法保存，请点“重试保存”；登录账号后记录会同步到云端。'); desktopProgressMessage('暂未保存，请打开日程重试。',true); return false; }
  }
  // The desktop bar receives formal tasks from the active notebook only. It
  // never reads another account's cache or creates tasks from voice cards.
  // Whether the notebook's one-step undo would change this event: it remembers the tasks as they were before the last edit.
  function progressUndoable(task) {
    const earlier = state.timelineUndo?.find(item => item.id === task.id);
    return !!earlier && ['title','date','start','duration','status','category'].some(key => earlier[key] !== task[key]);
  }
  function publishDesktopProgress(reset = false) {
    if (!desktop || !progressReady) return;
    progressReset = progressReset || reset;
    const tasks = state.tasks.map(task => {
      const {id,title,date,start,duration,durationEstimated,status,materials,category} = task;
      const row = {id,title,date,start,duration,durationEstimated:durationEstimated !== false,status};
      // A change the notebook can still take back: the event card shows its small return button (撤销 ⌘Z).
      if(progressUndoable(task))row.undoable = true;
      // The event card names the category as the notebook does.
      const categoryName = C.categories.find(item => item.id === category)?.label;
      if(categoryName)row.category = categoryName;
      // Empty links stay out of the snapshot: the native side reads an absent list as none.
      if(materials?.length)row.materials=materials.map(({id,kind,url})=>({id,kind,url}));
      return row;
    });
    // Scheduled notifications remember their account, so a click can tell stale ones apart.
    const account = cloudController?.getStatus().user?.id || 'local';
    const categories = C.categories.map(({id,label}) => ({id,label,color:categoryColor(id)}));
    const snapshot = JSON.stringify({tasks,categories});
    if (snapshot === progressSnapshot && !progressReset) return;
    const resetting = progressReset;
    progressSnapshot = snapshot;progressReset = false;
    // The categories travel with the events, so the card can offer them (its own rows carry only the name).
    desktop.send({action:'updateProgress',tasks,categories,account,reset:resetting,scope:progressScope,revision:++progressRevision}).then(result => {
      if(!result?.ok && progressSnapshot === snapshot){progressSnapshot='';progressReset=progressReset || resetting;}
    }).catch(()=>{if(progressSnapshot===snapshot){progressSnapshot='';progressReset=progressReset || resetting;}});
  }
  function sanitizeUndo(data) { C.sanitizeUndo(data); }
  function sanitizeDeletionUndo(data) { C.sanitizeDeletionUndo(data); }
  try { const raw=storage.getItem(STORAGE); if(raw) { const loaded=JSON.parse(raw); if(!validateState(loaded)) throw Error(); sanitizeUndo(loaded); sanitizeDeletionUndo(loaded); state=C.pruneRecovery(loaded); } }
  catch { persistenceAvailable=false; setTimeout(()=>toast(window.ATA_NATIVE?.storageError?'本机数据文件无法读取，原文件已保留；请先修复数据文件，再重新打开 ATA。':'保存的数据暂时无法读取；原数据未覆盖，请不要清理浏览器数据，稍后重新打开再试。'),500); }
  function applyFont(font) {
    font=['standard','large','xlarge'].includes(font)?font:'standard';
    document.body.className=`font-${font}`;
  }
  // Event surfaces share the settings palette; only validated overrides are stored.
  const CATEGORY_PALETTE = window.ATAEventCard.palette;
  const DEFAULT_CATEGORY_COLORS = window.ATAEventCard.defaultColors;
  let colorCategory = 'work';
  const categoryColor = id => window.ATAEventCard.hexOf(id, state.settings?.categoryColors);
  // The compact timeline keeps a pastel fill; markers use the same base hue everywhere.
  const tint = (hex, amount) => '#' + [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0'); }).join('');
  function applyCategoryColors() {
    let style = $('categoryColorStyle');
    if (!style) { style = document.createElement('style'); style.id = 'categoryColorStyle'; document.head.append(style); }
    style.textContent = C.categories.map(c => {
      const hex = categoryColor(c.id);
      return `:root{--category-${c.id}:${hex}}html [data-category="${c.id}"],html.workspace-wide [data-category="${c.id}"]{--event:${hex};--event-soft:${hex};--event-tint:${tint(hex, .82)};--evc-color:${hex};--evc-color-12:${hex}1f;--evc-color-32:${hex}52}`;
    }).join('\n');
    publishSettings();
  }
  function setCategoryColor(hex) {
    if (!CATEGORY_PALETTE.includes(hex) || categoryColor(colorCategory) === hex) return;
    const colors = { ...(state.settings.categoryColors || {}) };
    if (hex === DEFAULT_CATEGORY_COLORS[colorCategory]) delete colors[colorCategory]; else colors[colorCategory] = hex;
    if (Object.keys(colors).length) state.settings.categoryColors = colors; else delete state.settings.categoryColors;
    applyCategoryColors(); save(); publishDesktopProgress();
  }
  function applySettings() { applyFont(state.settings?.font); applyCategoryColors(); }
  // The settings window is the app's own (native): it is told these settings and asks for changes by message, and the page applies and saves
  // them as it always has. What it is told is plain data, sent again only when it changed.
  let settingsPushed = '';
  function settingsSnapshot() {
    return {
      font: ['standard','large','xlarge'].includes(state.settings?.font) ? state.settings.font : 'standard',
      categories: C.categories.map(c => ({ id: c.id, label: c.label, color: categoryColor(c.id), isDefault: categoryColor(c.id) === DEFAULT_CATEGORY_COLORS[c.id] })),
      palette: [...CATEGORY_PALETTE],
      demo: state.cards.some(c => c.demo),
      systemNotify: !!desktop && reminderChannel === 'system',
      lead: reminderLead,
      status: reminderStatusText()
    };
  }
  function publishSettings(force = false) {
    if (!desktop) return;
    const snapshot = JSON.stringify(settingsSnapshot());
    if (snapshot === settingsPushed && !force) return;
    settingsPushed = snapshot;
    Promise.resolve(desktop.send({ action: 'settingsState', settings: JSON.parse(snapshot) })).catch(() => { settingsPushed = ''; });
  }
  // What the native window may ask for: only values the page itself offers, each through the code the old settings used.
  function applySettingsChange(change) {
    if (!change || typeof change !== 'object') return;
    if (['standard','large','xlarge'].includes(change.font)) { state.settings.font = change.font; applyFont(change.font); save(); }
    const color = change.categoryColor;
    if (color && typeof color === 'object' && C.categories.some(c => c.id === color.id) && CATEGORY_PALETTE.includes(color.color)) { colorCategory = color.id; setCategoryColor(color.color); }
    if (typeof change.systemNotify === 'boolean') { reminderChannel = change.systemNotify ? 'system' : 'window'; saveReminderPrefs(change.systemNotify); }
    if ([5, 10, 15].includes(change.lead)) { reminderLead = change.lead; saveReminderPrefs(); }
    if (change.clearDemo === true) {
      // Removing the examples changes records: not while one is being edited or a form or a question is open, as the old dialog could not be opened then.
      if (['captureModal', 'reminderPromptModal', 'bulkDeleteModal'].some(id => $(id)?.classList.contains('is-open'))) { toast('请先完成当前的编辑或关闭弹窗，再移除示例。'); return; }
      removeDemo();
    }
    publishSettings();
  }
  function taskButtons(t) {
    return `${t.status === 'completed' ? `<button class="outline-button" data-action="reopen" data-id="${esc(t.id)}">重新打开</button>` : `<button class="primary-button" data-action="complete" data-id="${esc(t.id)}">✓ 完成</button><button class="outline-button" data-action="start" data-id="${esc(t.id)}">${t.status==='in_progress'?'正在进行':'开始'}</button>`}<button class="outline-button" data-action="edit" data-id="${esc(t.id)}">调整</button>`;
  }
  function eventProgress(task) {
    if(task.status==='completed')return {value:100,label:'已完成'};
    if(task.start===null)return {value:0,label:'尚未设置时间'};
    const today=C.dateKey();
    if(task.date>today)return {value:0,label:'尚未开始'};
    if(task.date<today)return {value:100,label:'计划时段已结束'};
    const value=Math.max(0,Math.min(100,Math.round((nowMinutes()-task.start)/task.duration*100)));
    if(value===0)return {value,label:'尚未开始'};
    if(value===100)return {value,label:'计划时段已结束'};
    return {value,label:`时间进度 ${value}%`};
  }
  function selectTask(id, additive=false) {
    if(additive && id) {
      if(id===selectedTaskId){selectedTaskId=[...extraSelected].pop()||null;if(selectedTaskId)extraSelected.delete(selectedTaskId);}
      else if(extraSelected.has(id))extraSelected.delete(id);
      else {if(selectedTaskId)extraSelected.add(selectedTaskId);selectedTaskId=id;}
    } else {extraSelected.clear();selectedTaskId=id;}
    // Only classes change here: re-rendering the blocks between two clicks would break the double click.
    const chosen=new Set(selectionIds());
    document.querySelectorAll('#timelineTasks .timeline-task').forEach(block=>{
      block.classList.toggle('is-selected',chosen.has(block.dataset.taskId));
      block.setAttribute('aria-pressed',chosen.has(block.dataset.taskId));
    });
    renderHome();notifyHost();
  }
  // Week / month: a click selects the item where it is and the chat bar follows (Figma 行 13); a double click opens its day.
  // The panel is redrawn a moment later, since replacing the item between the two clicks would lose the double click.
  const RANGE_ITEM='#calendarOverview .range-chip[data-id], #calendarOverview .month-panel .today-task-item[data-id], #calendarOverview .wt-allday > .span-block[data-id]';
  let rangeRenderTimer=0;
  function selectInRange(id, additive=false) {
    const task=state.tasks.find(task=>task.id===id);if(!task)return;
    // A multi-day event that began before the week / month on show is focused on its first day inside it, so the range stays put.
    if(!Calendar.covers(task,selectedDate)){const shown=Calendar.range(selectedDate,rangeMode);selectedDate=task.date<shown.start && Calendar.covers(task,shown.start)?shown.start:task.date;additive=false;}
    // A second click on the selected event puts its card away (Figma 行 14).
    selectTask(!additive && selectedTaskId===id && !extraSelected.size?null:id,additive);
    const chosen=new Set(selectionIds());
    document.querySelectorAll(RANGE_ITEM).forEach(item=>{
      if(chatMarks?.tasks?.[item.dataset.id])return;
      if(chosen.has(item.dataset.id))item.dataset.mark='selected';else if(item.dataset.mark==='selected')delete item.dataset.mark;
    });
    placeRangeCard();
    clearTimeout(rangeRenderTimer);rangeRenderTimer=setTimeout(render,400);
  }
  // Week / month (Figma 周月 chat 对话 UX, 行 1 / 14): the day view's detail card floats beside the day it belongs to — right of
  // the week column (left of it when there is no room), left of the month panel — so that day stays in view. A draft the chat
  // has just noted shows as its own read-only card (组件库「草稿」, 202 wide beside a week column, 234 in the month); its buttons stay
  // beside the reply.
  const durationWords=minutes=>minutes<60?`${minutes} 分钟`:`${Math.floor(minutes/60)} 小时${minutes%60?` ${minutes%60} 分钟`:''}`;
  function rangeDraftHtml(card) {
    const f=card.fields, point=C.isPoint(f);
    const time=f.start===null?'未定':point?C.pointLabel(f):Number.isInteger(f.duration)?spanClock(f):EC.clock(f.start);
    const length=point?'':f.duration===null?'未录入时间':f.durationEstimated?`未说明，先按 ${durationWords(f.duration)}`:durationWords(f.duration);
    const row=(label,value,cls='')=>`<div><dt>${label}</dt><dd${cls?` class="${cls}"`:''}>${esc(value)}</dd></div>`;
    return `<p class="rdc-head"><img src="assets/chat/card-icon-new-event.svg" alt="" width="14" height="14">草稿 · 确认后才进日程</p><p class="rdc-title" data-category="${esc(category(f.category).id)}"><i aria-hidden="true"></i>${esc(f.title)}</p><dl class="rdc-fields">${row('日期',`${monthDay(f.date)} · ${weekdayOf(f.date)}`)}${row('时间',time,`rdc-time${f.start===null?' is-missing':''}`)}${length?row('时长',length):''}${row('分类',category(f.category).label)}</dl>`;
  }
  let rangeUnit=0; // one design pixel, measured once and again after a resize
  let rangeBarObserver=null;
  function placeRangeCard() {
    const side=document.querySelector('.home-sidebar');
    if(!side)return;
    // Selection, replies and attachments change the bar height; the calendar shares its visible boundary.
    const overview=$('calendarOverview'), bar=$('chBarHost'), edge=8;
    if(bar && !rangeBarObserver){rangeBarObserver=new ResizeObserver(placeRangeCard);rangeBarObserver.observe(bar);}
    const barBox=bar?.getBoundingClientRect();
    const floor=barBox?.height?Math.max(0,Math.min(innerHeight-edge,barBox.top-edge)):innerHeight-edge;
    const inset=`${innerHeight-floor}px`;
    if(document.documentElement.style.getPropertyValue('--range-bottom-inset')!==inset)document.documentElement.style.setProperty('--range-bottom-inset',inset);
    let draftBox=side.querySelector('.range-draft-card');
    if(!draftBox){draftBox=document.createElement('article');draftBox.className='range-draft-card';draftBox.setAttribute('aria-label','草稿');side.append(draftBox);}
    const range=rangeMode!=='day' && view==='home' && workspaceWide();
    const draft=range && chatMarks?.draftCard && state.cards.find(card=>card.id===chatMarks.draftCard && card.formalWriteStatus==='pending_confirmation');
    const task=range && !draft && (chatCard() || (selectionIds().length===1?selectedTaskId:null));
    const kind=draft?'draft':task && dayTasks().some(t=>t.id===task)?'task':'';
    if(kind)side.dataset.rangeCard=kind;else{delete side.dataset.rangeCard;delete side.dataset.rangeAway;}
    if(draft)setHTML(draftBox,rangeDraftHtml(draft));
    if(!kind)return;
    const anchor=rangeMode==='month'?overview.querySelector('.month-panel'):overview.querySelector(`.week-hit[data-calendar-date="${selectedDate}"]`);
    if(!anchor)return;
    // Its whole height (not the height the room it was last given cut it to); the room ends a gap above the chat bar.
    const height=side.querySelector(kind==='draft'?'.range-draft-card':'.next-card').scrollHeight;
    const box=anchor.getBoundingClientRect(), width=side.offsetWidth, gap=12*(rangeUnit||=unitPx());
    let left=rangeMode==='month'?box.left-gap-width:box.right+gap;
    if(rangeMode!=='month' && left+width>innerWidth-edge)left=box.left-gap-width;
    // The card lines up with its own item, in the week's day list or the month's panel: top to top, or bottom to bottom when it would
    // run off the window. A month draft has no row of its own to find, so it stays level with the panel.
    const id=CSS.escape(draft?draft.id:task);
    const item=overview.querySelector(draft?`.week-timetable [data-draft-id="${id}"]`:rangeMode==='month'?`.month-panel [data-id="${id}"]`:`.range-chip[data-id="${id}"], .wt-allday > .span-block[data-id="${id}"]`);
    // Shown whole comes before lined up: when neither edge fits, the card moves up until it does; only one taller than the room scrolls.
    const row=item?item.getBoundingClientRect():box;
    // The week shows only some of its days and hours: while the event is scrolled out of sight (above the header, behind the ruler or
    // past an edge) its card fades out, and it comes back when the event does. An item of the 全天 row only leaves sideways.
    if(rangeMode==='week' && item){
      const view=overview.getBoundingClientRect(), top=item.closest('.wt-top')?view.top:overview.querySelector('.wt-top').getBoundingClientRect().bottom, ruler=overview.querySelector('.wt-ruler').getBoundingClientRect().right;
      if(row.bottom<=top+1 || row.top>=view.bottom-1 || row.right<=ruler+1 || row.left>=view.right-1)side.dataset.rangeAway='';else delete side.dataset.rangeAway;
    }
    const top=Math.max(overview.getBoundingClientRect().top,Math.min(item && row.top+height>floor?row.bottom-height:row.top,floor-height));
    side.style.setProperty('--range-card-left',`${Math.max(edge,left)}px`);
    side.style.setProperty('--range-card-top',`${top}px`);
    side.style.setProperty('--range-card-room',`${floor-top}px`);
  }
  const materialNames = { wps: 'WPS 文档', web: '网页链接' };
  function materialHost(url) { try { return new URL(url).hostname.replace(/^www\./,''); } catch { return ''; } }
  function detailFormHtml(task, type) {
    const draft=detailForm?.taskId===task.id && detailForm.type===type?detailForm:{value:'',error:''};
    const subtask=type==='subtask';
    const field=`<input name="value" autocomplete="off" ${subtask?`class="subtask-new-input" maxlength="100" aria-label="新子事项" placeholder="${workspaceWide()?'写下备注，回车添加':'写下子事项，回车添加'}"`:'maxlength="1000" inputmode="url" aria-label="相关资料链接" placeholder="粘贴 WPS 文档或网页链接"'} value="${esc(draft.value)}">`;
    // A new sub-item is typed in the row it will take: the same dot and text field as one being edited in place.
    return `<form class="detail-form" data-form="${type}" data-id="${esc(task.id)}" novalidate>${subtask?`<div class="subtask-new"><span class="subtask-dot" aria-hidden="true"></span>${field}</div>`:field}<div class="detail-form-actions"><button type="submit" class="outline-button">添加</button><button type="button" class="text-button" data-action="close-detail-form">取消</button></div><p class="form-error" role="alert">${esc(draft.error||'')}</p></form>`;
  }
  function renderEventDetails(task) {
    const host=$('eventDetails');
    if(!task){detailForm=null;detailsHtml='';host.replaceChildren();return;}
    if(detailForm && detailForm.taskId!==task.id)detailForm=null;
    const subtasks=task.subtasks||[], materials=task.materials||[], id=esc(task.id);
    const done=subtasks.filter(item=>item.done).length, openForm=type=>detailForm?.taskId===task.id && detailForm.type===type;
    const subtaskItems=subtasks.map(item=>`<li class="subtask-item" data-done="${item.done}"><button type="button" class="subtask-toggle" data-action="toggle-subtask" data-id="${id}" data-sub-id="${esc(item.id)}" data-focus-key="sub-${esc(item.id)}" aria-pressed="${item.done}" aria-label="标为完成：${esc(item.title)}"><span class="subtask-dot" aria-hidden="true"></span></button><span class="subtask-title" contenteditable="plaintext-only" role="textbox" spellcheck="false" aria-label="子事项，可直接修改" data-owner="${id}" data-sub-id="${esc(item.id)}" data-focus-key="sub-title-${esc(item.id)}">${esc(item.title)}</span><button type="button" class="detail-remove" data-action="remove-subtask" data-id="${id}" data-sub-id="${esc(item.id)}" data-focus-key="sub-remove-${esc(item.id)}" aria-label="删除子事项：${esc(item.title)}">×</button></li>`).join('');
    const icon=kind=>`<span class="material-icon" data-kind="${kind}" aria-hidden="true">${kind==='wps'?'W':'网'}</span>`;
    const materialRow=item=>`<div class="material-item"><button type="button" class="material-open" data-action="open-material" data-id="${id}" data-material-id="${esc(item.id)}" data-focus-key="link-${esc(item.id)}" title="${esc(item.url)}">${icon(item.kind)}<span class="material-copy"><strong>${materialNames[item.kind]}</strong><small>${esc(materialHost(item.url))}</small></span></button><button type="button" class="detail-remove" data-action="remove-material" data-id="${id}" data-material-id="${esc(item.id)}" data-focus-key="link-remove-${esc(item.id)}" aria-label="移除相关资料：${materialNames[item.kind]} ${esc(materialHost(item.url))}">×</button></div>`;
    const html=`<section class="event-subtasks" aria-labelledby="subtaskHeading"><h3 class="detail-heading" id="subtaskHeading">子事项 <span>${done}/${subtasks.length}</span></h3><ul class="subtask-list">${subtaskItems}</ul>${openForm('subtask')?detailFormHtml(task,'subtask'):subtasks.length<20?`<button type="button" class="subtask-add" data-action="open-subtask-form" data-id="${id}" data-focus-key="sub-add"><span class="subtask-dot" aria-hidden="true"></span>${workspaceWide()?'点击添加备注':'添加子事项'}</button>`:''}</section><section class="event-materials" aria-labelledby="materialHeading"><h3 class="detail-heading" id="materialHeading">相关资料</h3><div class="material-list">${materials.map(materialRow).join('')}</div>${openForm('material')?detailFormHtml(task,'material'):materials.length<8?`<button type="button" class="material-add" data-action="open-material-form" data-id="${id}" data-focus-key="link-add" aria-label="添加相关资料"></button>`:''}</section>`;
    // Clock ticks re-render the card; unchanged details keep their elements, focus and typing.
    if(html===detailsHtml && host.childElementCount)return;
    const focused=host.contains(document.activeElement)?document.activeElement:null;
    const focusKey=focused?.matches('input')?'input':focused?.dataset.focusKey;
    detailsHtml=html;host.innerHTML=html;
    if(focusKey==='input'){const input=host.querySelector('.detail-form input');if(input){input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);}}
    else if(focusKey)(host.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`)||host.querySelector(focusKey.startsWith('link')?'.material-add,.material-open':'.subtask-add,.subtask-toggle'))?.focus({preventScroll:true});
  }
  function repeatSettingHtml(task) {
    // A written copy of a repeating event shows (and changes) the rule of the event it was copied from.
    const source=C.repeatSource(state,task), days=source.repeatDays||[], label=C.repeatLabel(days), open=repeatMenuTaskId===task.id, id=esc(task.id);
    const note=!days.length?'选好后，之后的日子各排进一件':source.repeatThrough?`已排进日程，到${monthDay(source.repeatThrough)}`:'尚未排进日程，改选一次即可';
    const option=(value,text,pressed)=>`<button type="button" class="repeat-option" data-action="set-repeat" data-id="${id}" data-repeat="${value}" aria-pressed="${pressed}">${text}</button>`;
    const menu=open?`<div class="repeat-menu${repeatMenuUp?' opens-up':''}" id="repeatMenu" role="group" aria-label="重复方式，可多选星期"><p class="repeat-menu-note">${note}</p>${option('once','仅此一次',!days.length)}${option('daily','每天',days.length===7)}<div class="repeat-weekdays">${C.weekdayNames.map((name,index)=>option(index+1,`周${name}`,days.includes(index+1))).join('')}</div></div>`:'';
    return `<span>重复方式</span><button type="button" class="repeat-trigger" data-action="toggle-repeat-menu" data-id="${id}" aria-expanded="${open}" aria-controls="repeatMenu" aria-label="重复方式：${esc(label)}" title="${esc(label)}"><strong><span class="repeat-label">${esc(label)}</span></strong></button>${menu}`;
  }
  // Near the window's bottom edge (or the bottom bar) the menu opens upward instead.
  function placeRepeatMenu() {
    const menu=$('repeatMenu');if(!menu)return;
    const trigger=menu.previousElementSibling.getBoundingClientRect(), box=menu.getBoundingClientRect(), nav=document.querySelector('.bottom-nav')?.getBoundingClientRect();
    const floor=nav && nav.height && nav.left<box.right && nav.right>box.left?nav.top:innerHeight;
    repeatMenuUp=trigger.bottom+box.height+14>floor && trigger.top-box.height-14>=0;
    menu.classList.toggle('opens-up',repeatMenuUp);
    menu.scrollIntoView({block:'nearest'});
  }
  function resetRepeatMenu(render = false) {
    const wasOpen = !!repeatMenuTaskId;
    repeatMenuTaskId = null;
    repeatMenuUp = false;
    if (render && wasOpen) renderHome();
  }
  function closeRepeatMenu(focusTrigger = false) {
    if(!repeatMenuTaskId)return;
    resetRepeatMenu(true);
    if(focusTrigger)$('eventRepeatSetting').querySelector('.repeat-trigger')?.focus();
  }
  function setRepeat(id, value) {
    const task=state.tasks.find(task=>task.id===id);if(!task)return;
    const current=C.repeatSource(state,task).repeatDays||[], day=Number(value);
    const days=value==='once'?[]:value==='daily'?[1,2,3,4,5,6,7]:current.includes(day)?current.filter(item=>item!==day):[...current,day];
    const result=C.setTaskRepeat(state,id,days);
    if(result.error){toast(result.error);return;}
    // Every choice keeps the menu open so the days can still be adjusted; a click outside, Esc or
    // the trigger closes it.
    if(result.changed){state=result.state;save();}
    render();
    $('eventRepeatSetting').querySelector(repeatMenuTaskId?`[data-repeat="${value}"]`:'.repeat-trigger')?.focus();
  }
  function applyDetails(result, success) {
    if(result.error){if(detailForm){detailForm.error=result.error;render();}else toast(result.error);return false;}
    if(result.changed){state=result.state;const persisted=save();render();if(persisted && success)toast(success);}
    return true;
  }
  async function openMaterial(taskId, materialId) {
    const material=(state.tasks.find(task=>task.id===taskId)?.materials||[]).find(item=>item.id===materialId);
    if(!material)return;
    // The URL comes from validated state, never from the DOM, and only http(s) is ever stored.
    try {
      if(desktop){
        // The Mac app hands WPS documents to WPS Office and other links to the default browser.
        const result=await desktop.send({action:'openExternalLink',url:material.url});
        if(!result?.ok)throw Error(result?.error||'暂时无法打开链接。');
        if(material.kind==='wps' && result.opener==='browser')toast('未能交给 WPS Office，已在浏览器中打开。');
      }
      else if(!window.open(material.url,'_blank','noopener,noreferrer'))throw Error('浏览器拦截了新窗口，请允许弹出窗口后重试。');
    } catch(error){toast(error.message);}
  }
  function renderHome() {
    const tasks=dayTasks(), timed=tasks.filter(t=>t.start!==null), active=timed.filter(t=>!['completed','cancelled'].includes(t.status));
    const today=selectedDate===C.dateKey();
    // In the week / month the chat's reply may bring up one event's card (标为完成 / 取消 previews, a sub-item just added).
    const pinned=chatCard() && tasks.find(t=>t.id===chatCard());
    const selected=pinned || selectedTaskId && tasks.find(t=>t.id===selectedTaskId);
    if(selectedTaskId && !selected)selectedTaskId=null;
    const nextCard=$('nextTaskContent').closest('.next-card');
    if(pinned && chatMarks.preview)nextCard.dataset.preview=chatMarks.preview;else delete nextCard.dataset.preview;
    const next=selected || active.find(t=>t.status==='in_progress') || active.find(t=>!today || (t.status==='postponed'?t.start>=nowMinutes():['in_progress','near','planned'].includes(C.taskState(t).key)));
    $('nextKicker').textContent=selected?'已选事项':next?(today && C.taskState(next).key==='in_progress'?'当前安排':today?'接下来':'所选日安排'):'暂无后续安排';
    if(next) {
      const progress=eventProgress(next);
      // The time row stays one line; an estimated length is noted under the title instead.
      // Its clock times are edited in place like the title (not for an item over several days).
      const clock=(edge,value)=>Calendar.isMultiDay(next)?C.formatTime(value):`<span class="next-time" contenteditable="plaintext-only" role="textbox" spellcheck="false" inputmode="numeric" aria-label="${edge==='start'?'开始':'结束'}时间，可直接修改" data-time-id="${esc(next.id)}" data-edge="${edge}">${C.formatTime(value)}</span>`;
      const range=next.start===null?'还没定时间':C.isPoint(next)?(next.point==='end'?`至 ${clock('start',next.start)}`:`${clock('start',next.start)} 提醒`):`${clock('start',next.start)}–${clock('end',next.start+next.duration)}`;
      $('nextTaskContent').closest('.next-card').dataset.category=EC.categoryOf(next.category);
      // A re-render (clock tick, sync) must not replace the title while it is being typed in.
      const typing=document.activeElement?.matches?.('.next-task-title, .next-time') && (document.activeElement.dataset.titleId || document.activeElement.dataset.timeId)===next.id;
      if(!typing)setHTML($('nextTaskContent'),`<h2 class="next-task"><i class="next-dot" aria-hidden="true"></i><span class="next-task-title" contenteditable="plaintext-only" role="textbox" spellcheck="false" aria-label="事项名称，可直接修改" data-title-id="${esc(next.id)}">${esc(next.title)}</span></h2><div class="next-task-category"><span class="event-category-pick"><button type="button" class="event-category-trigger" data-id="${esc(next.id)}" aria-haspopup="menu" aria-expanded="false" aria-controls="eventCategoryMenu" aria-label="修改事件分类">${next.category===null?'未分类':esc(category(next.category).label)}</button></span></div><p class="next-task-date">${esc(dateText(next.date).replace(/日(?=星期)/,'日 '))}</p><p class="next-task-meta">${range}</p>${pointFillHtml(next)}${next.start!==null && next.durationEstimated && !C.isPoint(next)?`<p class="next-task-note">时长暂按${next.duration}分钟，可拖动日程卡的上下边调整</p>`:''}<p class="next-task-reason">${category(next.category).label} · ${C.taskState(next).label}</p>`);
      setHTML($('eventProgress'),`<div class="event-setting-heading"><span>事项进度</span><strong>${progress.value}%</strong></div><progress value="${progress.value}" max="100" aria-label="${esc(progress.label)}"></progress><p>${esc(progress.label)}，完成仍由你确认。</p>`);
      if(repeatMenuTaskId!==next.id)resetRepeatMenu();
      setHTML($('eventRepeatSetting'),repeatSettingHtml(next));
      setHTML($('nextTaskActions'),taskButtons(next));
      renderEventDetails(next);
      // A sub-item the chat has just added stands out in the card (Figma 行 10, 刚加).
      $('eventDetails').querySelectorAll('.subtask-item').forEach(item=>item.classList.toggle('is-new',!!pinned && (chatMarks.cardNew||[]).includes(item.querySelector('[data-sub-id]')?.dataset.subId)));
    } else {
      setHTML($('nextTaskContent'),`<h2 class="next-task">${tasks.length?'留一点从容的时间':'安排从这里开始'}</h2><p class="next-task-meta">${tasks.length?'后续没有已定时的事项，可继续查看或调整日程。':'点击底部“记事”，写下今天要做的事。'}</p>`);
      setHTML($('eventProgress'),'');
      resetRepeatMenu();
      setHTML($('eventRepeatSetting'),'');
      renderEventDetails(null);
      setHTML($('nextTaskActions'),state.cards.length===0?'<button class="outline-button" data-action="demo">先看看示例</button>':'');
    }
    $('taskCountMeta').textContent=tasks.length?`所选日 ${tasks.length} 件事项 · 已完成 ${tasks.filter(t=>t.status==='completed').length} 件`:'所选日还没有安排';
    // Every sidebar group uses the same date range as the calendar being browsed.
    const scope=rangeMode==='day'?null:Calendar.range(selectedDate,rangeMode);
    const currentScope=scope && scope.start===Calendar.range(C.dateKey(),rangeMode).start;
    const scopeName=rangeMode==='week'?(currentScope?'本周':'所选周'):rangeMode==='month'?(currentScope?'本月':'所选月'):today?'今日':'所选日';
    const scopedTasks=scope?rangeTasks(scope):tasks, completedTasks=scopedTasks.filter(t=>t.status==='completed');
    const scheduledTasks=scopedTasks.filter(t=>t.start!==null && t.status!=='completed');
    const overdueTasks=scopedTasks.filter(t=>C.taskState(t).key==='missed').sort((a,b)=>a.date.localeCompare(b.date)||a.start-b.start);
    const rowStatus=task=>scope?rangeStatus(task):dayStatus(task);
    $('todayTasksTitle').textContent=`${scopeName}事项`;
    document.querySelector('.shell-side-title').textContent=rangeMode==='week'?'Week list':rangeMode==='month'?'Month list':today?'Today list':'Day list';
    document.querySelector('.home-global').setAttribute('aria-label',`${scopeName}事项`);
    const wide=workspaceWide(), activeId=next?.id;
    const taskRow=(task,status,agg)=>`<button type="button" class="today-task-item${task.id===activeId?' is-active':''}" data-action="locate-reminder" data-id="${esc(task.id)}"${agg?` data-agg="${agg}"`:''}${C.isPoint(task)?` data-point="${task.point}"`:''} data-state="${esc(C.taskState(task).key)}" data-category="${esc(category(task.category).id)}" title="${esc(clockText(task))}"><strong>${esc(task.title)}</strong><small>${esc(status)}</small></button>`;
    // Wide layout lists every group at once, so a missed event belongs to 逾期 only.
    const remaining=wide?scheduledTasks.filter(task=>C.taskState(task).key!=='missed'):scheduledTasks;
    const group=(listId,name)=>{const label=document.querySelector(`[aria-controls="${listId}"] > span:first-child`);if(label && label.textContent!==name)label.textContent=name;};
    group('todayTaskList',wide?'剩余事件':'已定时间·事项');group('unscheduledList',wide?'待安排事件':'未定时间·事项');
    group('completedTaskList',wide?'已完成事件':'已完成·事项');group('overdueTaskList',wide?'逾期事件':'逾期·事项');
    $('scheduledTaskCount').textContent=remaining.length;
    setHTML($('todayTaskList'),remaining.length?remaining.map(task=>taskRow(task,wide?remainingText(task):rowStatus(task))).join(''):`<p class="empty-copy">${scopeName}还没有已定时间的事项。</p>`);
    $('todayTaskCount').textContent=`${completedTasks.length}/${scopedTasks.length}`;
    setHTML($('completedTaskList'),completedTasks.length?completedTasks.map(task=>taskRow(task,'✓')).join(''):'<p class="empty-copy">完成的事项会收在这里。</p>');
    $('overdueTaskCount').textContent=overdueTasks.length;
    // Overdue rows toggle between the event's slot and the previous view; 重新回日程表 re-captures the event.
    const overdueRow=(task,status,agg)=>{
      const jumped=overdueReturn?.taskId===task.id && rangeMode==='day' && selectedDate===overdueReturn.at;
      return `<div class="overdue-row${jumped?' is-jumped':''}"><button type="button" class="today-task-item" data-action="locate-overdue" data-id="${esc(task.id)}"${agg?` data-agg="${agg}"`:''}${C.isPoint(task)?` data-point="${task.point}"`:''} data-state="${esc(C.taskState(task).key)}" data-category="${esc(category(task.category).id)}" aria-pressed="${jumped}" title="${esc(clockText(task))}"><strong>${esc(task.title)}</strong><small>${jumped?'再点返回':esc(status)}</small></button><div class="overdue-actions"><button type="button" class="overdue-readd" data-action="readd-overdue" data-id="${esc(task.id)}" aria-label="重新回日程表：${esc(task.title)}">重新回日程表</button></div></div>`;
    };
    setHTML($('overdueTaskList'),overdueTasks.length?overdueTasks.map(task=>overdueRow(task,wide?`逾期：${overdueFor(task)}`:scope || task.date===C.dateKey()?rowStatus(task):dateText(task.date))).join(''):`<p class="empty-copy">${scopeName}没有逾期事项。</p>`);
    // 聚合查看: the same events in one column, each with its real state — still to do (timed by start, then
    // untimed), overdue, then done. Overdue rows keep their jump-and-return and 重新回日程表.
    const pending=scopedTasks.filter(task=>task.status!=='completed' && C.taskState(task).key!=='missed')
      .sort((a,b)=>(a.start===null)-(b.start===null) || a.date.localeCompare(b.date) || (a.start??0)-(b.start??0));
    const aggregated=[...pending.map(task=>taskRow(task,task.start===null?'待安排':`${scopeName}剩余`,'remaining')),...overdueTasks.map(task=>overdueRow(task,'逾期','overdue')),...completedTasks.map(task=>taskRow(task,'已完成','completed'))];
    setHTML($('aggregateTaskList'),aggregated.length?aggregated.join(''):`<p class="empty-copy">${scopeName}还没有事件。</p>`);
    // Examples are removed from Settings; the day view carries no banner for them.
    publishSettings();
    renderSummary();renderReminders();
  }
  // “1小时”, “30分钟”, “1小时20分钟”: how long is left, or how long ago a plan ended.
  const spanWords = minutes => minutes<60?`${minutes}分钟`:minutes%60===0?`${minutes/60}小时`:`${Math.floor(minutes/60)}小时${minutes%60}分钟`;
  function remainingText(task) {
    const key=C.taskState(task).key;
    if(key==='in_progress' && task.date===C.dateKey() && task.start!==null && task.durationEstimated!==true) {
      const left=task.start+task.duration-nowMinutes();
      if(left>0)return `剩余：${spanWords(left)}`;
    }
    // A reminder has nothing to start: it reads its time, 「19:55 提醒」 or 「至 15:00」.
    if(C.isPoint(task) && (key==='planned' || key==='near'))return pointStatus(task);
    return key==='planned' || key==='near'?'未开始':C.taskState(task).label;
  }
  function overdueFor(task) {
    const end=new Date(task.date+'T00:00:00');end.setMinutes((task.start??0)+(C.isPoint(task)?0:task.duration||0));
    const minutes=Math.max(1,Math.floor((Date.now()-end.getTime())/60000));
    return minutes>=1440?`${Math.floor(minutes/1440)}天`:spanWords(minutes);
  }
  const durationText = value => value>=60 ? `${Math.floor(value/60)}小时${value%60?value%60+'分钟':''}` : `${value}分钟`;
  function renderSummary() {
    const summary=Calendar.summarize(state.tasks,selectedDate);
    const total=summary.total, complete=summary.completed;
    const progress=total?Math.round(complete/total*100):0;
    const title=dateText(selectedDate);
    setHTML($('scheduleSummary'),`<p class="summary-date-label">${esc(title)}</p><div class="summary-progress"><span>完成进度</span><strong>${complete}<small> / ${total} 件</small></strong><progress value="${complete}" max="${total||1}" aria-label="完成 ${complete} / ${total} 件"></progress></div><div class="summary-counts"><span><strong>${total}</strong>事项数</span><span><strong>${complete}</strong>已完成</span></div>`);
    $('scheduleSummary').setAttribute('aria-label',`${title}，${total} 件，完成 ${progress}%`);
  }
  const monthNames=['Jan.','Feb.','Mar.','Apr.','May','Jun.','Jul.','Aug.','Sep.','Oct.','Nov.','Dec.'];
  const weekdayNames=['周一','周二','周三','周四','周五','周六','周日'];
  const stateWords={planned:'计划中',near:'快开始',in_progress:'进行中',completed:'已完成',missed:'未完成',postponed:'已延后'};
  const monthDay=key=>`${Number(key.slice(5,7))}月${Number(key.slice(8))}日`;
  const weekdayOf=key=>weekdayNames[(new Date(key+'T12:00:00').getDay()+6)%7];
  // Planned rows show their length; other states keep the schedule wording.
  // A reminder reads 「07:30 提醒」 (an end 「至 15:00」) until it is overdue.
  const pointStatus=task=>task.point==='end'?`至 ${C.formatTime(task.start)}`:`${C.formatTime(task.start)} 提醒`;
  const dayStatus=task=>{const taskState=C.taskState(task);return Calendar.isMultiDay(task)?spanText(task):C.isPoint(task) && ['planned','near'].includes(taskState.key)?pointStatus(task):taskState.key==='planned' && !task.durationEstimated?`${task.duration}分钟`:taskState.label;};
  function spanText(task) {
    const end=Calendar.spanEnd(task);
    return end.slice(0,7)===task.date.slice(0,7)?`${monthDay(task.date)} – ${Number(end.slice(8))}日`:`${monthDay(task.date)} – ${end.slice(0,4)===task.date.slice(0,4)?'':end.slice(0,4)+'年'}${monthDay(end)}`;
  }
  function rangeTasks(range) {
    return state.tasks.filter(t=>t.date<=range.end && Calendar.spanEnd(t)>=range.start).sort((a,b)=>a.date.localeCompare(b.date)||(a.start??2000)-(b.start??2000));
  }
  function rangeStatus(task) {
    if(Calendar.isMultiDay(task))return spanText(task);
    const today=C.dateKey(), date=task.date;
    const day=date===today?'今天':date===C.addDays(today,-1)?'昨天':date===C.addDays(today,1)?'明天':rangeMode==='week'?weekdayOf(date):monthDay(date);
    if(C.isPoint(task) && ['planned','near'].includes(C.taskState(task).key))return `${day}·${pointStatus(task)}`;
    return `${day}·${stateWords[C.taskState(task).key]||C.taskState(task).label}`;
  }
  const dayTag=kind=>kind.label?`<span class="day-tag" data-kind="${kind.kind}">${esc(kind.label)}</span>`:'';
  // Week / month card states (Figma 卡片状态规范): the chat's marks first, then the user's own selection. Only the fill, the shadow
  // and motion change; a note says which time changes, and “new” marks an event that has just landed.
  const markFor=task=>chatMarks?.tasks?.[task.id] || (selectionIds().includes(task.id)?{state:'selected'}:null);
  // Floating items start at different points of the drift, so several never bob in step.
  const floatDelay=order=>`--float-delay:${(-order*.45%3.2).toFixed(2)}s`;
  const markAttrs=(mark,order=0)=>mark?` data-mark="${esc(mark.state)}"${mark.state==='preselected'?` style="${floatDelay(order)}"`:''}`:'';
  const newTag=mark=>mark?.isNew?'<span class="mark-new">new</span>':'';
  // A multi-day block keeps its own style attribute (its place in the grid), so it takes the state alone.
  const markState=mark=>mark?` data-mark="${esc(mark.state)}"`:'';
  const spanClock=task=>task.start===null?'':`${EC.clock(task.start)}–${EC.clock(Math.min(1440,task.start+task.duration))}`;
  // A preselected item drifts from its own point of the float; `place` puts it where the week timetable draws it.
  const placeStyle=(place,mark,order)=>{const style=[place,mark?.state==='preselected'?floatDelay(order):''].filter(Boolean).join(';');return style?` style="${style}"`:'';};
  // An event's time opens under its title only while that one event is selected, hovered or focused; a note from the chat always shows.
  function chipHtml(task, order=0, place='', day='') {
    const done=task.status==='completed', mark=markFor(task), note=mark?.note || (!C.isPoint(task)?spanClock(task):'');
    return `<button type="button" class="range-chip" data-action="locate-reminder" data-id="${esc(task.id)}"${C.isPoint(task)?` data-point="${task.point}"`:''} data-category="${esc(category(task.category).id)}" data-state="${esc(C.taskState(task).key)}"${markState(mark)}${placeStyle(place,mark,order)}${day?` data-day="${day}"`:''} title="${esc(task.title)} · ${esc(clockText(task))}" aria-label="${esc(task.title)}，${esc(clockText(task))}，${esc(C.taskState(task).label)}${mark?.note?`，${esc(mark.note)}`:''}，双击打开当天日程"><span class="range-chip-line"><span class="event-bar" aria-hidden="true"></span>${C.isPoint(task)?`<span class="range-chip-time">${task.point==='end'?'至 ':''}${esc(EC.clock(task.start))}</span>`:''}<span class="range-chip-title">${esc(task.title)}</span>${done || mark?.state==='complete'?'<span class="range-chip-done" aria-hidden="true">✓</span>':''}${newTag(mark)}</span>${note?`<span class="range-chip-note"${mark?.note?'':' data-hover'}>${esc(note)}</span>`:''}</button>`;
  }
  // Drafts made in the chat wait on their day in the week and month as well (marked 草稿) until they are confirmed or dropped.
  const chatDrafts=()=>state.cards.filter(card=>chatDraftIds.has(card.id) && card.formalWriteStatus==='pending_confirmation' && !Calendar.isMultiDay(card.fields));
  const draftTime=f=>f.start===null?'时间待定':C.isPoint(f)?C.pointLabel(f):Number.isInteger(f.duration)?spanClock(f):EC.clock(f.start);
  function draftChipHtml(card, place='', day='') {
    const f=card.fields, mark=chatMarks?.drafts?.[card.id];
    return `<span class="range-chip is-draft" data-draft-id="${esc(card.id)}" data-category="${esc(category(f.category).id)}"${mark?` data-mark="${esc(mark)}"`:''}${place?` style="${place}"`:''}${day?` data-day="${day}"`:''} title="${esc(f.title)} · 草稿，确认后才进日程"><span class="range-chip-line"><span class="event-bar" aria-hidden="true"></span><span class="range-chip-title">${esc(f.title)}</span><span class="mark-new mark-draft">草稿</span></span><span class="range-chip-note"><span>${esc(draftTime(f))}</span></span></span>`;
  }
  // Where a moved event was: a faint dashed copy that fades out (Figma 行 3 残影).
  const ghostChipHtml=(ghost,place='',day='')=>`<span class="range-chip is-ghost" data-category="${esc(category(ghost.category).id)}"${day?` data-day="${day}"`:''} style="${place?`${place};`:''}${ghostDelay(ghost)}" aria-hidden="true"><span class="range-chip-line"><span class="event-bar"></span><span class="range-chip-title">${esc(ghost.title)}</span></span></span>`;
  const ghostKey=ghost=>`${ghost.date}|${ghost.title}`;
  const ghostAge=ghost=>{const key=ghostKey(ghost);if(!ghostShown.has(key))ghostShown.set(key,Date.now());return Date.now()-ghostShown.get(key);};
  // A redraw carries on the fade where it was; after its 3 s the old place is gone for good.
  const ghostDelay=ghost=>`animation-delay:-${Math.min(3000,ghostAge(ghost))}ms`;
  const ghostsOn=date=>(chatMarks?.ghosts||[]).filter(ghost=>ghost.date===date && ghostAge(ghost)<3000);
  // A multi-day item drawn across the days it covers; cut ends continue on the next or previous row.
  // The month card (Figma 562:10811) has the colour bar and title with 「另 N 项」 at the right, and the range under them. The week
  // (Figma 565:1959) draws the item as one chip row with a ✓ when done and no range: the hairline under it shows how far it runs.
  // When today's dark date mark sits inside a month card the title row stops short of it, so 「另 N 项」 stays at the foot there.
  function spanParts(segment, others, mode) {
    const task=segment.task, days=Math.round((new Date(Calendar.spanEnd(task)+'T12:00:00')-new Date(task.date+'T12:00:00'))/86400000)+1;
    const attributes=`data-category="${esc(category(task.category).id)}" data-state="${esc(C.taskState(task).key)}" ${segment.continuesBefore?'data-cut-start':''} ${segment.continuesAfter?'data-cut-end':''} title="${esc(task.title)} · ${esc(spanText(task))}"`;
    const label=`${esc(task.title)}，${esc(spanText(task))}，共 ${days} 天${others?`，期间另有 ${others} 项`:''}${task.status==='completed'?'，已完成':''}`;
    const done=mode==='week' && (task.status==='completed' || markFor(task)?.state==='complete');
    const more=others?`<span class="span-more">另 ${others} 项</span>`:'', moreBelow=mode==='month-today';
    const range=mode==='week' || segment.continuesBefore?'':`<span class="span-range">${esc(spanText(task))}</span>`;
    const foot=range || (moreBelow && more)?`<span class="span-foot">${range}${moreBelow?more:''}</span>`:'';
    return {attributes,label,body:`<span class="span-title-row"><span class="event-bar" aria-hidden="true"></span><span class="span-title">${esc(task.title)}</span>${done?'<span class="span-done" aria-hidden="true">✓</span>':''}${moreBelow?'':more}</span>${foot}`};
  }
  function weekSpanHtml(segment, place) {
    const {attributes,label,body}=spanParts(segment,0,'week');
    return `<button type="button" class="span-block" data-action="locate-reminder" data-id="${esc(segment.task.id)}" ${attributes}${markState(markFor(segment.task))} style="${place}" data-lane="${segment.lane}" aria-label="${label}，双击打开第一天日程">${body}</button>`;
  }
  // In the month the joined card still has one click target per day, so any covered day can be
  // selected; today keeps its dark date mark inside the card.
  function monthSpanHtml(segment, dates, column, row, others) {
    const today=C.dateKey(), todaySlot=dates.indexOf(today), {attributes,label,body}=spanParts(segment,others,todaySlot>=0?'month-today':'month');
    const slots=dates.map(date=>`<button type="button" class="span-slot" data-month-date="${date}" data-id="${esc(segment.task.id)}" ${date===today?'aria-current="date"':''} aria-label="${esc(dateText(date))}${date===today?'，今天':''}，${esc(segment.task.title)}">${date===today?`<span class="day-num">${Number(date.slice(8))}</span>`:''}</button>`).join('');
    return `<div class="span-block" role="group" ${attributes}${markState(markFor(segment.task))} ${todaySlot>=0?`data-today-slot style="grid-column:${column};grid-row:${row};--slots:${dates.length};--today-slot:${todaySlot}"`:`style="grid-column:${column};grid-row:${row};--slots:${dates.length}"`} aria-label="${label}">${body}<span class="span-slots">${slots}</span></div>`;
  }
  // 周视图 · 课程表 (Figma 周视图优化 1363:10 / 1363:472): Monday to Sunday side by side right of a ruler that stays put; the days
  // scroll sideways and the hours up and down, the day header and the 全天 row stay on top. Timed items are cards at their time like
  // the day view's (64 design px an hour, so a 30-minute item still shows its title); untimed and multi-day items, drafts without a
  // time and the faint old place of a moved event are in the 全天 row. Across, lengths are design px; down, minutes of the ruler.
  const WEEK_HOUR=64, WEEK_ROWS=3, WEEK_CAPSULE=20; // a reminder's capsule takes 20 minutes of the ruler (about its 22 px)
  let weekScrolledFor=''; // the week whose hours were last put in view; a freshly drawn week board forgets it
  let weekHeadTimer=0; // a click on a day header picks the day after this, unless a double click opens it first
  function weekPieces(range, tasks) {
    const dates=range.dates, pieces=dates.map(()=>[]), before=C.addDays(range.start,-1);
    // What runs past midnight carries on at the top of the next day: each day draws its own piece, as the day view asks it to be split.
    const carried=state.tasks.filter(t=>t.date===before && t.start!==null && !C.isPoint(t) && !Calendar.isMultiDay(t) && t.start+t.duration>1440);
    for(const task of [...carried,...tasks]){
      if(task.start===null || Calendar.isMultiDay(task))continue;
      const day=dates.indexOf(task.date), next=dates.indexOf(C.addDays(task.date,1));
      if(C.isPoint(task)){if(day>=0)pieces[day].push({key:task.id,kind:'point',task,start:Math.max(0,Math.min(1440-WEEK_CAPSULE,task.start-WEEK_CAPSULE/2)),duration:WEEK_CAPSULE});continue;}
      const end=task.start+task.duration;
      if(day>=0)pieces[day].push({key:task.id,kind:'task',task,start:task.start,duration:Math.max(1,Math.min(end,1440)-task.start),cutEnd:end>1440});
      if(end>1440 && next>=0)pieces[next].push({key:`${task.id}@next`,kind:'task',task,start:0,duration:Math.min(end-1440,1440),cutStart:true});
    }
    // A reminder at next-day midnight is also shown at the previous day's 24:00
    // boundary. It remains one task and therefore one click target/id.
    for(const date of dates){
      for(const task of Calendar.midnightMirrors(state.tasks,date)){
        pieces[dates.indexOf(date)].push({key:`${task.id}@midnight`,kind:'point',task,start:1440-WEEK_CAPSULE/2,duration:WEEK_CAPSULE,midnightMirror:true});
      }
    }
    for(const card of chatDrafts()){
      const f=card.fields, day=dates.indexOf(f.date);
      if(day<0 || f.start===null)continue;
      const point=C.isPoint(f), start=point?Math.max(0,Math.min(1440-WEEK_CAPSULE,f.start-WEEK_CAPSULE/2)):f.start;
      pieces[day].push({key:`draft:${card.id}`,kind:'draft',card,start,duration:point?WEEK_CAPSULE:Math.max(1,Math.min(Number.isInteger(f.duration) && f.duration>0?f.duration:30,1440-f.start))});
    }
    // Lanes as in the day view (core.layoutTasks fills the inner lane first); widths per day by Calendar.weekDayLayout.
    const lanes=new Map(C.layoutTasks(pieces.flatMap((list,i)=>list.map(p=>({id:p.key,date:dates[i],start:p.start,duration:p.duration})))).map(l=>[l.id,l.column]));
    return pieces.map(list=>({list,layout:Calendar.weekDayLayout(list.map(p=>({id:p.key,start:p.start,duration:p.duration,column:lanes.get(p.key)??0})))}));
  }
  // The end of an item that runs past midnight reads as the next day's clock.
  const weekClock=minutes=>EC.clock(minutes>1440?minutes-1440:minutes);
  // The day view's diamond handles move the start (top) or the end (bottom); a piece cut at midnight has none, and the bubble shows
  // the time a dragged edge will land on.
  const weekHandles=piece=>piece.cutStart || piece.cutEnd?'':['top','bottom'].map(edge=>`<span class="evc__handle evc__handle--${edge}" data-resize="${edge}" aria-hidden="true"><svg viewBox="0 0 9 9"><use href="#evc-diamond"/></svg></span>`).join('')+'<span class="evc__tip" aria-hidden="true"></span>';
  function weekCardHtml(piece, place, order) {
    const height=piece.duration*WEEK_HOUR/60, geometry=`--x:${place.x};--w:${place.w};--y:${piece.start};--h:${piece.duration}`;
    if(piece.kind==='draft'){
      const f=piece.card.fields, mark=chatMarks?.drafts?.[piece.card.id];
      return `<span class="range-chip wt-card is-draft" data-draft-id="${esc(piece.card.id)}" data-category="${esc(category(f.category).id)}" data-tier="${EC.tierOf(height).tier}"${mark?` data-mark="${esc(mark)}"`:''} style="${geometry}" title="${esc(f.title)} · 草稿，确认后才进日程"><span class="wt-card__main"><span class="wt-card__bar" aria-hidden="true"></span><span class="wt-card__text"><span class="wt-card__head"><span class="range-chip-title wt-card__title">${esc(f.title)}</span><span class="mark-new mark-draft">草稿</span></span><span class="wt-card__time">${esc(draftTime(f))}</span></span></span>${weekHandles(piece)}</span>`;
    }
    const task=piece.task, mark=markFor(task), done=task.status==='completed' || mark?.state==='complete';
    const head=`type="button" data-action="locate-reminder" data-id="${esc(task.id)}" data-category="${esc(category(task.category).id)}" data-state="${esc(C.taskState(task).key)}"${task.midnightMirror?' data-midnight-mirror="true"':''}${markState(mark)}${placeStyle(geometry,mark,order)} title="${esc(task.title)} · ${esc(clockText(task))}" aria-label="${esc(task.title)}，${esc(clockText(task))}，${esc(C.taskState(task).label)}${mark?.note?`，${esc(mark.note)}`:''}，双击打开当天日程"`;
    const tick=done?'<span class="range-chip-done" aria-hidden="true">✓</span>':'';
    if(piece.kind==='point')return `<button class="range-chip wt-card wt-point" data-point="${task.point}" ${head}><span class="event-bar" aria-hidden="true"></span><span class="range-chip-time">${task.point==='end'?'至 ':''}${esc(EC.clock(task.start))}</span><span class="range-chip-title">${esc(task.title)}</span>${tick}${newTag(mark)}</button>`;
    // A card in a shared lane (under 100 wide) keeps its start only: “10:00-12:00” would be cut mid-figure.
    const end=task.start+task.duration, clock=place.w<100?weekClock(task.start):`${weekClock(task.start)}-${weekClock(end)}`;
    const time=mark?.note?`<span class="range-chip-note">${esc(mark.note)}</span>`:`<span class="wt-card__time">${clock}</span>`;
    return `<button class="range-chip wt-card" data-tier="${EC.tierOf(height).tier}"${piece.cutStart?' data-cut-start':''}${piece.cutEnd?' data-cut-end':''} ${head}><span class="wt-card__main"><span class="wt-card__bar" aria-hidden="true"></span><span class="wt-card__text"><span class="wt-card__head"><span class="range-chip-title wt-card__title">${esc(task.title)}</span>${tick}${newTag(mark)}</span>${time}<span class="wt-card__dur">${EC.durationText(task.duration)}</span></span></span>${weekHandles(piece)}</button>`;
  }
  function weekTimetableHtml(range, tasks) {
    const today=C.dateKey(), dates=range.dates, kinds=dates.map(date=>Calendar.dayKind(date)), days=weekPieces(range,tasks);
    const widths=days.map(day=>day.layout.width), lefts=widths.map((_,i)=>widths.slice(0,i).reduce((sum,w)=>sum+w,0));
    const box=i=>`--x:${lefts[i]};--w:${widths[i]}`;
    // Clicking anywhere in a day brings it into focus and stays on the week; the header button is the keyboard route. The day in focus
    // (selectedDate, what a chat question without a day is about) is not drawn; a day the chat picks out floats.
    const dayMark=date=>chatMarks?.days?.[date]?` data-mark="${esc(chatMarks.days[date])}"`:'';
    const dayStyle=(date,i)=>`style="${box(i)}${chatMarks?.days?.[date]==='preselected'?`;${floatDelay(i)}`:''}"`;
    const heads=dates.map((date,i)=>`<button type="button" class="week-head" data-calendar-date="${date}"${dayMark(date)} ${dayStyle(date,i)} ${date===today?'aria-current="date"':''} aria-label="${esc(dateText(date))}${kinds[i].name?`，${esc(kinds[i].name)}`:''}，设为当前日期"><span class="week-head-name">${weekdayOf(date)}</span><span class="week-head-date">${dayTag(kinds[i])}<span class="day-num">${Number(date.slice(8))}</span></span></button>`).join('');
    // 全天: multi-day items in their lanes, then each day's own untimed items under them (data-day names the day); past three rows a
  // day shows 「另 N 项」.
    const segments=Calendar.spanSegments(tasks,dates), drafts=chatDrafts();
    const own=dates.map(date=>[
      ...tasks.filter(task=>task.date===date && task.start===null && !Calendar.isMultiDay(task)).map((task,k)=>place=>chipHtml(task,k,place,date)),
      ...drafts.filter(card=>card.fields.date===date && card.fields.start===null).map(card=>place=>draftChipHtml(card,place,date)),
      ...ghostsOn(date).map(ghost=>place=>ghostChipHtml(ghost,place,date))
    ]);
    const below=dates.map((_,i)=>segments.reduce((row,s)=>s.start<=i && s.end>=i?Math.max(row,s.lane+1):row,0));
    const rows=Math.min(WEEK_ROWS,Math.max(1,...dates.map((_,i)=>below[i]+own[i].length)));
    // A day that cannot show everything keeps the last row for 「另 N 项」: a multi-day item in that row steps aside over every day it
    // covers, and anything left out is counted.
    const overflows=dates.map((_,i)=>below[i]+own[i].length>rows);
    const shownSpan=s=>s.lane<rows-1 || s.lane===rows-1 && !overflows.slice(s.start,s.end+1).some(Boolean);
    const covering=i=>segments.filter(s=>s.start<=i && s.end>=i);
    const spans=segments.filter(shownSpan).map(s=>weekSpanHtml(s,`--x:${lefts[s.start]};--w:${lefts[s.end]+widths[s.end]-lefts[s.start]};--row:${s.lane}`)).join('');
    const allDay=dates.map((date,i)=>{
      const top=covering(i).filter(shownSpan).reduce((row,s)=>Math.max(row,s.lane+1),0), room=rows-top, hidden=covering(i).filter(s=>!shownSpan(s)).length;
      const shown=!hidden && own[i].length<=room?own[i]:own[i].slice(0,Math.max(0,room-1)), more=own[i].length-shown.length+hidden;
      return shown.map((item,k)=>item(`${box(i)};--row:${top+k}`)).join('')+(more?`<button type="button" class="wt-more" data-week-more="${date}" style="${box(i)};--row:${rows-1}" aria-label="${esc(dateText(date))}另有 ${more} 项，打开当天日程">另 ${more} 项</button>`:'');
    }).join('');
    const hours=Array.from({length:23},(_,h)=>`<span class="wt-hour" style="--y:${(h+1)*60}">${pad2(h+1)}:00</span>`).join('');
    const now=dates.indexOf(today), at=nowMinutes();
    const nowMark=now<0?'':`<span class="wt-now-mark" style="--y:${at}"></span>`;
    const nowLine=now<0?'':`<span class="wt-now" style="--y:${at}" aria-hidden="true"></span><span class="wt-now wt-now--today" style="--y:${at};${box(now)}" aria-hidden="true"></span>`;
    // Every other day (周二、四、六) is a shade darker, its header and 全天 row included.
    const banded=i=>i%2===1, bands=dates.map((_,i)=>banded(i)?`<span class="wt-band" style="${box(i)}" aria-hidden="true"></span>`:'').join('');
    const hits=dates.map((date,i)=>`<span class="week-hit" data-calendar-date="${date}"${banded(i)?' data-band':''}${date===selectedDate?' data-focus="true"':''}${dayMark(date)} ${dayStyle(date,i)} aria-hidden="true"></span>`).join('');
    const columns=dates.map((date,i)=>`<div class="week-list" data-date="${date}" data-calendar-date="${date}"${dayMark(date)} ${dayStyle(date,i)}>${days[i].list.map((piece,k)=>weekCardHtml(piece,days[i].layout.placed.get(piece.key),i*7+k)).join('')}</div>`).join('');
    return `<div class="week-board week-timetable" style="--days-w:${lefts[6]+widths[6]};--rows:${rows}"><div class="wt-top"><div class="wt-corner"><span class="wt-allday-label">全天</span></div><div class="wt-heads">${bands}${heads}<div class="wt-allday">${spans}${allDay}</div></div></div><div class="wt-body"><div class="wt-ruler" aria-hidden="true">${hours}${nowMark}</div><div class="wt-days">${hits}${nowLine}${columns}</div></div></div>`;
  }
  function monthGridHtml() {
    const today=C.dateKey(), grid=Calendar.monthGrid(selectedDate);
    const tasks=rangeTasks({start:grid.weeks[0][0].date,end:grid.weeks.at(-1).at(-1).date});
    const cells=grid.weeks.map((week,row)=>{
      // Only this month's days merge; neighbouring days always stay plain hatched cells.
      const offset=week.findIndex(day=>day.inMonth), inMonth=week.filter(day=>day.inMonth).map(day=>day.date);
      // A piece covering a single day stays a dot in that day's card.
      const segments=Calendar.spanSegments(tasks,inMonth), merged=segments.filter(segment=>segment.lane===0 && segment.end>segment.start);
      const hidden=new Set(merged.map(segment=>segment.task.id)), covered=new Set();
      // Items drawn as a joined card are hidden from the dots of the days that card covers.
      const drawnOn=(task,date)=>hidden.has(task.id) && merged.some(segment=>segment.task.id===task.id && inMonth.indexOf(date)>=segment.start && inMonth.indexOf(date)<=segment.end);
      merged.forEach(segment=>{for(let i=segment.start;i<=segment.end;i++)covered.add(i+offset);});
      // Marked events come first, so the three dots a day shows include the ones the chat or the selection points at.
      const itemsOn=date=>tasks.filter(task=>Calendar.covers(task,date) && !drawnOn(task,date)).sort((a,b)=>(markFor(b)?1:0)-(markFor(a)?1:0)||(a.start??2000)-(b.start??2000));
      const drafts=chatDrafts();
      const html=week.map((day,column)=>{
        if(covered.has(column))return '';
        const number=Number(day.date.slice(8));
        if(!day.inMonth)return `<button type="button" class="month-cell" data-kind="outside" data-month-date="${day.date}" style="grid-row:${row+1};grid-column:${column+1};--row:${row}" aria-label="${esc(dateText(day.date))}，不在本月"><span class="month-cell-head"><span class="day-num">${number}</span></span></button>`;
        const kind=Calendar.dayKind(day.date), items=itemsOn(day.date), marks=items.map(markFor);
        // A day floats when the chat picks it out or picks out something on it; a selected day's shadow leans to the colour of
        // the event in question (Figma 日格 · 选中).
        const floating=chatMarks?.days?.[day.date]==='preselected' || marks.some(mark=>mark?.state==='preselected');
        const lead=items.find((task,i)=>marks[i] && marks[i].state!=='preselected');
        const place=`style="grid-row:${row+1};grid-column:${column+1};--row:${row}${floating?`;${floatDelay(row*7+column)}`:''}"`;
        const dot=(task,mark)=>`<span class="month-dot" data-category="${esc(category(task.category).id)}"${mark?` data-mark="${esc(mark.state)}"`:''}></span>`;
        const extra=ghostsOn(day.date).map(ghost=>`<span class="month-dot is-ghost" data-category="${esc(category(ghost.category).id)}" style="${ghostDelay(ghost)}"></span>`).join('')
          +drafts.filter(card=>card.fields.date===day.date).map(card=>`<span class="month-dot is-draft" data-category="${esc(category(card.fields.category).id)}"${chatMarks?.drafts?.[card.id]?` data-mark="${esc(chatMarks.drafts[card.id])}"`:''}></span>`).join('');
        const dots=items.length || extra?`<span class="month-dots" aria-hidden="true">${items.slice(0,3).map((task,i)=>dot(task,marks[i])).join('')}${extra}${items.length>3?`<span class="month-more">+${items.length-3}</span>`:''}</span>`:'';
        return `<button type="button" class="month-cell" data-kind="${kind.kind}" data-month-date="${day.date}"${lead?` data-category="${esc(category(lead.category).id)}"`:''}${floating?' data-mark="preselected"':''} ${day.date===today?'aria-current="date"':''} ${place} aria-label="${esc(dateText(day.date))}${kind.name?`，${esc(kind.name)}`:''}，${items.length?`${items.length} 件事项`:'暂无安排'}"><span class="month-cell-head">${dayTag(kind)}<span class="day-num">${number}</span></span>${dots}</button>`;
      }).join('');
      const spans=merged.map(segment=>{
        const dates=inMonth.slice(segment.start,segment.end+1), others=new Set();
        dates.forEach(date=>tasks.forEach(task=>{if(task.id!==segment.task.id && Calendar.covers(task,date))others.add(task.id);}));
        return monthSpanHtml(segment,dates,`${segment.start+offset+1} / ${segment.end+offset+2}`,row+1,others.size);
      }).join('');
      return html+spans;
    }).join('');
    return `<p class="range-title" aria-hidden="true">${monthNames[Number(grid.month.slice(5))-1]}</p><div class="month-weekdays" aria-hidden="true">${weekdayNames.map((name,i)=>`<span ${i>4?'data-rest':''}>${name}</span>`).join('')}</div><div class="month-grid" style="--rows:${grid.weeks.length}">${cells}</div>`;
  }
  function monthPanelHtml() {
    const today=C.dateKey(), items=tasksForDate(selectedDate);
    const rows=items.map((task,i)=>{
      // At rest each row shows when it starts (Figma 月面板: 10:00).
      const mark=markFor(task), note=mark?.note || (task.status==='completed' || mark?.state==='complete'?'✓':Calendar.isMultiDay(task)?spanText(task):task.start===null?'待安排':C.isPoint(task)?C.pointLabel(task):EC.clock(task.start));
      // Hovered (or focused), a row says how it stands instead: 已完成, 逾期 or 未安排; others keep their time.
      const word=mark?.note?'':task.status==='completed' || mark?.state==='complete'?'已完成':task.start===null?'未安排':C.taskState(task).key==='missed'?'逾期':'';
      return `<button type="button" class="today-task-item" data-action="locate-reminder" data-id="${esc(task.id)}"${C.isPoint(task)?` data-point="${task.point}"`:''} data-state="${esc(C.taskState(task).key)}" data-category="${esc(category(task.category).id)}"${markAttrs(mark,i)} title="${esc(Calendar.isMultiDay(task)?spanText(task):clockText(task))}"><strong>${esc(task.title)}</strong>${newTag(mark)}<small${word?' class="at-rest"':''}>${esc(note)}</small>${word?`<small class="on-hover">${word}</small>`:''}</button>`;
    }).join('')+chatDrafts().filter(card=>card.fields.date===selectedDate).map(card=>{
      const mark=chatMarks?.drafts?.[card.id];
      return `<span class="today-task-item is-draft" data-category="${esc(category(card.fields.category).id)}"${mark?` data-mark="${esc(mark)}"`:''}><strong>${esc(card.fields.title)}</strong><span class="mark-new mark-draft">草稿</span><small>${esc(draftTime(card.fields))}</small></span>`;
    }).join('');
    return `<p class="month-panel-caption">${monthDay(selectedDate)} · ${items.length} 项</p><div class="month-panel-list">${rows||'<p class="empty-copy">这一天还没有安排。</p>'}</div>`;
  }
  function renderOverview() {
    const range=Calendar.range(selectedDate,rangeMode), host=$('calendarOverview');
    const today=C.dateKey(),year=selectedDate.slice(0,4)===today.slice(0,4)?'':selectedDate.slice(0,4)+'年';
    const endYear=range.end.slice(0,4)!==range.start.slice(0,4)?range.end.slice(0,4)+'年':'';
    $('dateLabel').textContent=rangeMode==='day'?(workspaceWide()?`${selectedDate===today?'今天·':''}${year}${dateText(selectedDate).replace(/日(?=星期)/,'日     ')}`:`${selectedDate===today?'今天 · ':''}${year}${dateText(selectedDate)}`):rangeMode==='month'?`${Number(range.start.slice(5,7))}月`:`${monthDay(range.start)}-${endYear}${monthDay(range.end)}`;
    $('dateYear').hidden=rangeMode==='day';$('dateYear').firstChild.textContent=`${range.start.slice(0,4)}年`;
    host.hidden=rangeMode==='day';$('dayTimelineView').hidden=rangeMode!=='day';
    const layout=document.querySelector('.home-layout');
    layout.classList.toggle('is-range-overview',rangeMode!=='day');document.documentElement.dataset.range=rangeMode;
    document.querySelectorAll('button[data-range]').forEach(button=>button.setAttribute('aria-pressed',button.dataset.range===rangeMode));
    if(rangeMode==='day')return;
    const focused=host.contains(document.activeElement)?document.activeElement:null;
    const focusKey=focused?.dataset.monthDate?`[data-month-date="${focused.dataset.monthDate}"]`:focused?.dataset.calendarDate?`button[data-calendar-date="${focused.dataset.calendarDate}"]`:focused?.dataset.id?`[data-id="${CSS.escape(focused.dataset.id)}"]`:null;
    if(host.dataset.range!==rangeMode || !host.firstElementChild){host.dataset.range=rangeMode;host.innerHTML=`<div class="range-main"></div>${rangeMode==='month'?'<aside class="month-panel"></aside>':''}`;weekScrolledFor='';}
    host.setAttribute('aria-label',rangeMode==='week'?`${range.title} 周视图，可上下、左右滚动`:`${range.title} 月视图，可上下、左右滚动，点日期在右侧查看当天事项`);
    const main=host.querySelector('.range-main');
    if(rangeMode==='week'){
      const tasks=rangeTasks(range);
      // A drag in progress keeps the board it started on; the drop draws it again.
      if(!document.documentElement.dataset.timelineDrag)setHTML(main,weekTimetableHtml(range,tasks));
      coverWeekPanes();
    } else {
      setHTML(main,monthGridHtml());
      const panel=host.querySelector('.month-panel');
      setHTML(panel,monthPanelHtml());panel.setAttribute('aria-label',`${dateText(selectedDate)}的事项`);
      // Selection is applied in place so a double click lands on the same cell it started on.
      host.querySelectorAll('[data-month-date]').forEach(cell=>cell.setAttribute('aria-pressed',cell.dataset.monthDate===selectedDate));
    }
    if(focused && !host.contains(document.activeElement))(focusKey && host.querySelector(focusKey) || host.querySelector(`[data-month-date="${selectedDate}"]`))?.focus({preventScroll:true});
  }
  function renderReminders() {
    // Reconcile all state sources (local edits, storage events and cloud updates) before filtering.
    const tasks=new Map(state.tasks.map(task=>[task.id,task]));
    for(const key of dismissedReminders) {
      const [id,...values]=JSON.parse(key),task=tasks.get(id);
      if(!task || [task.date,task.start,task.duration,task.status].some((value,i)=>value!==values[i]))dismissedReminders.delete(key);
    }
    const host=$('reminderPanel');
    const pending=!systemRemindersActive()?window.ATAReminders.upcoming(state.tasks,new Date(),reminderLead).filter(item=>!dismissedReminders.has(item.key)):[];
    host.hidden=!pending.length;
    const html=pending.map(item=>{
      const task=state.tasks.find(task=>task.id===item.id), time=new Date(item.time);
      return `<div class="notice reminder-item" role="status"><div class="notice-copy"><span class="notice-label reminder-label">${item.kind==='start'?'即将开始':'即将结束'} · 还有 ${item.minutes} 分钟</span><strong class="notice-title">${esc(task.title)}</strong><span class="notice-detail reminder-time">${C.dateKey(time)!==C.dateKey()?dateText(C.dateKey(time))+' · ':''}${C.formatTime(time.getHours()*60+time.getMinutes())} ${item.kind==='start'?'开始':'结束'}</span></div><div class="notice-actions"><button type="button" class="notice-action" data-action="locate-reminder" data-id="${esc(item.id)}">查看日程表</button></div><button type="button" class="notice-close" data-action="dismiss-reminder" data-key="${esc(item.key)}" aria-label="关闭本次事项提示">×</button></div>`;
    }).join('');
    if(host.innerHTML!==html){
      const focused=document.activeElement?.closest('#reminderPanel button');
      host.innerHTML=html;
      if(focused){
        const replacement=[...host.querySelectorAll('button')].find(button=>button.dataset.action===focused.dataset.action && button.dataset.id===focused.dataset.id && button.dataset.key===focused.dataset.key);
        (replacement || (pending.length?host.querySelector('button'):view==='home'?$('locateTime'):document.querySelector('.nav-item.is-active')))?.focus({preventScroll:true});
      }
    }
  }
  // 整理后 is a display-only tidy of the original words (core.cleanSpokenText); 原话 is the text
  // exactly as captured. When the two are the same, only the one text is shown.
  function rawRecordHtml(card) {
    const raw=card.rawInput, clean=C.cleanSpokenText(raw), differs=clean!==raw.trim(), view=differs?rawView.get(card.id)||'clean':'raw', id=esc(card.id);
    const option=(value,label)=>`<button type="button" data-action="raw-view" data-id="${id}" data-view="${value}" aria-pressed="${view===value}">${label}</button>`;
    return `<details class="pack-raw" data-raw-id="${id}" ${rawOpen.has(card.id)?'open':''}><summary>查看原始记录</summary>${differs?`<div class="raw-switch" role="group" aria-label="原始记录显示方式">${option('clean','整理后')}${option('raw','原话')}</div>`:''}<p class="raw-text" data-view="${view}">${esc(view==='clean'?clean:raw)}</p></details>`;
  }
  function renderPack() {
    packPlaceArrivals();
    const all=[...state.cards].reverse();
    if(packExpanded && !state.cards.some(card=>card.id===packExpanded)) packExpanded=null;
    const entries=packShown(all), shownIds=entries.flatMap(entry=>entry.shown.map(card=>card.id));
    // A range or a sync can hide a ticked row: only what is on screen stays selected.
    if(packSelecting){const visible=new Set(shownIds);for(const id of packSelected)if(!visible.has(id))packSelected.delete(id);}
    setHTML($('packColumns'),entries.map(packColumnHtml).join(''));
    renderPackToolbar(shownIds);
  }
  // Which column a card belongs to. A card not written yet is 待确认 (仅保留记录 included); time decides
  // 逾期, the user's own 完成 decides 已完成, and everything else waits in 未开始.
  function packTaskOf(card) { return state.tasks.find(task => task.id === card.taskId) || null; }
  function packFieldsOf(card) { return packTaskOf(card) || card.fields; }
  function packColumnOf(card) {
    if (card.formalWriteStatus !== 'written') return 'pending';
    const task = packTaskOf(card);
    if (!task) return 'unstarted';
    const key = C.taskState(task).key;
    return key === 'completed' ? 'completed' : key === 'missed' ? 'overdue' : 'unstarted';
  }
  // The shared range: 日 = the toolbar's date, 周 = its week, 月 = its calendar month, 全部 = no range.
  function packScopeRange(scope = packScope, date = selectedDate) {
    if (!scope) return null;
    if (scope === 'day') return { start: date, end: date };
    return Calendar.range(date, scope);
  }
  function packInRange(card) {
    const range = packScopeRange();
    if (!range) return true;
    const f = packFieldsOf(card);
    return f.date <= range.end && Calendar.spanEnd(f) >= range.start;
  }
  // A row's second line: the left rail's own wording, plus 已完成 and 仅保留记录.
  function packRowNote(card) {
    const task = packTaskOf(card), f = packFieldsOf(card);
    if (card.formalWriteStatus === 'pending_confirmation') return `${card.inputMethod === 'voice' ? '语音' : '文字'}·待确认`;
    if (card.formalWriteStatus === 'cancelled') return '仅保留记录';
    if (Calendar.isMultiDay(f)) return spanText(f);
    if (task?.status === 'completed') return '已完成';
    if (f.start === null) return '未定时间';
    return `${monthDay(f.date)} ${weekdayOf(f.date)}`;
  }
  function packRowHtml(card, column) {
    const f = packFieldsOf(card), task = packTaskOf(card), picking = !!packSelecting, picked = packSelected.has(card.id), open = packExpanded === card.id;
    const tick = picking ? `<label class="pack-select"><input type="checkbox" data-select-card="${esc(card.id)}" ${picked ? 'checked' : ''} aria-label="选择卡片：${esc(f.title)}"><span class="pack-select-box" aria-hidden="true"></span></label>` : '';
    return `<div class="pack-row-wrap${picking ? ' is-selecting' : ''}" data-row-wrap="${esc(card.id)}">${tick}<button type="button" class="pack-row${picked ? ' is-selected' : ''}" data-row-id="${esc(card.id)}" data-column="${column}" data-category="${esc(category(f.category).id)}" data-state="${esc(task ? C.taskState(task).key : 'planned')}" aria-expanded="${open}"><strong class="pack-row-title">${esc(f.title)}</strong><small class="pack-row-note">${esc(packRowNote(card))}</small></button>${open ? packCardHtml(card, column) : ''}</div>`;
  }
  // A row opens in place into the card the event library always had: status, time, title, facts,
  // original words, actions. Written cards keep the magnifier and 删除, and nothing else.
  function packCardHtml(card, column) {
    const pending = card.formalWriteStatus === 'pending_confirmation', written = card.formalWriteStatus === 'written', kept = card.formalWriteStatus === 'cancelled';
    const t = packTaskOf(card), f = t || card.fields;
    const multi = Calendar.isMultiDay(f), days = multi ? Math.round((new Date(Calendar.spanEnd(f) + 'T12:00:00') - new Date(f.date + 'T12:00:00')) / 86400000) + 1 : 1;
    const noLength = f.duration === null || f.duration === undefined;
    const time = multi ? '全天' : f.start === null ? '未定时间' : C.isPoint(f) ? C.pointLabel(f) : noLength ? C.formatTime(f.start) : `${C.formatTime(f.start)}–${C.formatTime(f.start + f.duration)}`;
    const meta = multi ? `${spanText(f)} · 共 ${days} 天` : C.isPoint(f) ? `${monthDay(f.date)} ${weekdayOf(f.date)}` : `${monthDay(f.date)} ${weekdayOf(f.date)} · ${f.start === null ? '尚未安排时间' : noLength ? '未录入时间' : `${durationText(f.duration)}${f.durationEstimated ? '（暂估）' : ''}`}`;
    const statusName = pending ? '待确认' : written ? '已加入日程' : '仅保留记录';
    const close = `<button type="button" class="pack-close" data-action="close-row" data-id="${esc(card.id)}" aria-label="关闭事件信息：${esc(f.title)}" title="关闭">×</button>`;
    // The whole event, as the day view's card gives it: name, time, length, category and what was added to it.
    const lengthText = multi ? '全天' : C.isPoint(f) ? '未指定（提醒型事件）' : f.start === null ? '尚未安排' : noLength ? '未录入' : `${durationText(f.duration)}${f.durationEstimated ? '（暂估）' : ''}`;
    const facts = `<dl class="pack-facts"><div><dt>时间</dt><dd>${esc(time)}</dd></div><div><dt>时长</dt><dd>${esc(lengthText)}</dd></div><div><dt>分类</dt><dd>${esc(f.category ? category(f.category).label : '未分类')}</dd></div></dl>`;
    const subtasks = f.subtasks || [], materials = f.materials || [];
    const files = subtasks.length || materials.length
      ? `<div class="pack-files">${subtasks.length ? `<ul class="pack-subtasks">${subtasks.map(item => `<li data-done="${item.done}">${esc(item.title)}</li>`).join('')}</ul>` : ''}${materials.map(item => `<button type="button" class="material-open pack-material" data-action="open-material" data-id="${esc(t ? t.id : card.id)}" data-material-id="${esc(item.id)}" title="${esc(item.url)}"><span class="material-icon" data-kind="${esc(item.kind)}" aria-hidden="true">${item.kind === 'wps' ? 'W' : '网'}</span><span class="material-copy"><strong>${esc(materialNames[item.kind] || '相关资料')}</strong><small>${esc(materialHost(item.url))}</small></span></button>`).join('')}</div>`
      : '';
    const actions = pending
      ? `${card.aiStatus && card.aiStatus !== 'ready' ? `<button class="outline-button" data-action="retry-ai" data-id="${esc(card.id)}" ${aiRequests.has(progressScope + ':' + card.id) ? 'disabled' : ''}>${aiRequests.has(progressScope + ':' + card.id) ? '正在整理…' : 'AI 整理 / 重试'}</button>` : ''}<button class="primary-button" data-action="confirm-voice" data-id="${esc(card.id)}">确认加入日程</button><button class="text-button" data-action="cancel-voice" data-id="${esc(card.id)}">仅保留记录</button>`
      : kept ? `<button class="outline-button" data-action="restore-voice" data-id="${esc(card.id)}">重新确认</button>`
      : '';
    return `<article class="pack-card${pending ? ' is-pending' : ''}${packSelected.has(card.id) ? ' is-selected' : ''}" data-card-id="${esc(card.id)}" data-column="${column}" data-status="${pending ? 'pending' : written ? 'written' : 'kept'}"${C.isPoint(f) && !multi ? ` data-point="${f.point}"` : ''} data-category="${esc(category(f.category).id)}">`
      + `<div class="pack-card-header"><span class="pack-status${written ? ' is-written' : ''}">${statusName}</span><span class="pack-time${/\d/.test(time) ? ' is-clock' : ''}">${esc(time)}</span>${close}</div>`
      + `<h2 class="pack-card-title">${animal(f.category, t ? C.taskState(t).key : 'planned')}<span class="pack-card-name">${esc(f.title)}</span></h2>`
      + `<p class="pack-processed">${esc(meta)}</p>`
      + facts + files
      + packFillHtml(card)
      + `${pending && card.replacesTaskId ? '<p class="pack-note">确认后替换原逾期事件</p>' : ''}`
      + `${pending && card.aiStatus ? `<p class="ai-capture-note" role="status">${esc(aiRequests.has(progressScope + ':' + card.id) ? 'AI 正在整理，可先修改或手动确认。' : card.aiStatus === 'ready' ? (card.aiNotes || '请核对原文，确认后才加入日程。') : card.aiStatus === 'fallback' ? (card.aiNotes || '已使用本地规则整理，请核对后确认。') : card.aiError || '原文已保留，可以继续 AI 整理或手动核对。')}</p>` : ''}`
      + rawRecordHtml(card)
      + `<div class="pack-actions">${actions}<button type="button" class="text-button delete-card-button" data-action="delete-card" data-id="${esc(card.id)}" aria-label="删除卡片：${esc(f.title)}${written ? '（同时移除对应日程）' : ''}" title="${written ? '删除卡片及对应日程，可撤销' : '删除卡片，可撤销'}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7M14 10v7"/></svg>删除</button></div></article>`;
  }
  // One column (Figma 1072:590): its name and count centred over a rule, then the rows. 日 / 周 / 月 / 全部 and 选择
  // live in the toolbar and apply to all four columns together.
  function packShown(all) {
    return PACK_COLUMNS.map(column => {
      const every = all.filter(card => packColumnOf(card) === column.key).sort((a, b) => packRank(b, column.key) - packRank(a, column.key));
      return { column, every, shown: every.filter(card => packInRange(card)) };
    });
  }
  function packColumnHtml(entry) {
    const { column, every, shown } = entry;
    const count = `${shown.length}${shown.length === every.length ? '' : ` / ${every.length}`}`;
    const body = shown.length
      ? shown.map(card => packRowHtml(card, column.key)).join('')
      : `<p class="pack-column-empty">${every.length ? '这个范围里没有事件。' : '这一列暂时没有事件。'}</p>`;
    return `<section class="pack-column" data-column="${column.key}" aria-label="${column.label}"><div class="pack-column-head"><h2 class="pack-column-title">${column.label}</h2><span class="pack-column-count">${count}</span></div><div class="pack-column-list">${body}</div></section>`;
  }
  // The toolbar's half of the library: which range is on, 选择 / 完成, and while selecting 全选 · 已选 · 删除.
  function renderPackToolbar(shownIds) {
    const on = view === 'pack';
    $('packScope').hidden = !on; $('packSelectToggle').hidden = !on; $('packSelectTools').hidden = !on || !packSelecting;
    document.querySelector('.schedule-toolbar .schedule-modes .range-switch:not(.pack-scope)').hidden = on;
    if (!on) return;
    document.querySelectorAll('button[data-pack-scope]').forEach(button => button.setAttribute('aria-pressed', button.dataset.packScope === (packScope || 'all')));
    $('packSelectToggle').textContent = packSelecting ? '完成' : '选择';
    $('packSelectToggle').setAttribute('aria-pressed', String(!!packSelecting));
    if (!packSelecting) { setHTML($('packSelectTools'), ''); return; }
    const preview = C.deletionPreview(state, [...packSelected]);
    const allPicked = shownIds.length > 0 && preview.cards === shownIds.length;
    setHTML($('packSelectTools'), `<button type="button" class="pack-tool" data-action="pack-select-all" aria-pressed="${allPicked}">${allPicked ? '取消全选' : `全选（${shownIds.length}）`}</button>`
      + `<span class="pack-tool-count" role="status">${preview.cards ? `已选 ${preview.cards} 张${preview.tasks ? ` · 将一并移除 ${preview.tasks} 个日程事项` : ''}` : '点一行即可选择'}</span>`
      + `<button type="button" class="pack-tool pack-tool-delete" data-action="pack-delete-selected" ${preview.cards ? '' : 'disabled'}>${preview.cards ? `删除（${preview.cards}）` : '删除'}</button>`);
  }
  // The date in the toolbar names the range being filtered; with no range it is just a date.
  function packDateLabel() {
    const today = C.dateKey(), year = selectedDate.slice(0, 4) === today.slice(0, 4) ? '' : selectedDate.slice(0, 4) + '年';
    const range = packScopeRange();
    if (!range || packScope === 'day') return `${selectedDate === today ? '今天·' : ''}${year}${dateText(selectedDate).replace(/日(?=星期)/, '日     ')}`;
    if (packScope === 'month') return `${year}${Number(selectedDate.slice(5, 7))}月`;
    const endYear = range.end.slice(0, 4) !== range.start.slice(0, 4) ? range.end.slice(0, 4) + '年' : '';
    return `${year}${monthDay(range.start)}-${endYear}${monthDay(range.end)}`;
  }
  // In the library the toolbar's date reads the shared range, not the home view's.
  function renderPackDate() {
    if(view!=='pack')return;
    $('dateLabel').textContent=packDateLabel();$('dateYear').hidden=true;
    const [previous,next]={day:['前一天','后一天'],week:['上一周','下一周'],month:['上个月','下个月']}[packScope||'day'];
    $('prevDay').setAttribute('aria-label',previous);$('nextDay').setAttribute('aria-label',next);
  }
  // ‹ › move the range by its own length; with no range on they pick the day, so the library shows that day.
  function packShiftDate(delta) {
    if (!packScope) packScope = 'day';
    selectedDate = Calendar.shift(selectedDate, packScope, delta);
    packSelected.clear(); render();
  }
  let timelineFitFrame=0;
  // ATA is the Mac app only: the main window (never narrower than 1020pt) always shows the wide
  // workspace of the desktop prototype. The 快速记事 window shows only the capture sheet.
  const workspaceWide=()=>['home','pack'].includes(view) && !document.documentElement.classList.contains('desktop-capture');
  function fitWorkspace() {
    const wide=workspaceWide(), layout=document.querySelector('.home-layout');
    if(wide && !document.documentElement.classList.contains('workspace-wide'))window.scrollTo(0,0);
    // Selection only exists where a click selects; other layouts return the card to the current task.
    if(!wide && selectedTaskId){selectedTaskId=null;renderHome();}
    const flipped=document.documentElement.classList.contains('workspace-wide')!==wide;
    document.documentElement.classList.toggle('workspace-wide',wide);
    if(flipped)requestAnimationFrame(render);
    if(wide)layout.style.setProperty('--workspace-height',`${Math.max(320,Math.floor(innerHeight-layout.getBoundingClientRect().top))}px`);
    else layout.style.removeProperty('--workspace-height');
    return wide;
  }
  function fitTimelineHeight() {
    timelineFitFrame=0;
    const wide=fitWorkspace(), scroller=$('timelineScroll');
    if(view!=='home' || rangeMode!=='day' || innerWidth<=680) {
      scroller.style.removeProperty('--timeline-viewport-height');return;
    }
    // Document coordinates keep the height stable when the outer page scrolls.
    const top=scroller.getBoundingClientRect().top+window.scrollY;
    const bottom=wide?innerHeight:document.querySelector('.bottom-nav').getBoundingClientRect().top;
    scroller.style.setProperty('--timeline-viewport-height',`${Math.max(280,Math.floor(bottom-top-(wide?0:12)))}px`);
  }
  // The last laid-out day (cards without reminders), so a drag can preview widths before the drop.
  let timelineLayout=null;
  function scheduleTimelineFit() {
    if(!timelineFitFrame)timelineFitFrame=requestAnimationFrame(()=>{fitTimelineHeight();fitDaySummary();});
  }
  const timelineSizeObserver=new ResizeObserver(scheduleTimelineFit);
  document.querySelectorAll('.topbar, .schedule-toolbar, .bottom-nav, .timeline-toolbar, #timelineFeedback, #timelineEmpty').forEach(node=>timelineSizeObserver.observe(node));
  window.addEventListener('resize',scheduleTimelineFit);
  const pad2=value=>String(value).padStart(2,'0');
  function eventBlockHtml(t, columnCount, context) {
    const taskState=C.taskState(t), end=t.start+t.duration, selected=context.chosen.has(t.id), remind=context.remind.get(t.id) || null;
    const plan=EC.tierOf(t.duration*context.unit*zoom);
    const notes=plan.rows>=4?(t.subtasks||[]).slice(0,8).map(item=>`<li>${esc(item.title)}</li>`).join(''):'';
    const handle=edge=>`<span class="resize-handle${edge==='top'?' resize-handle-top':''} evc__handle evc__handle--${edge}" data-resize="${edge}" aria-hidden="true"><svg viewBox="0 0 9 9"><use href="#evc-diamond"/></svg></span>`;
    return `<div class="timeline-task evc evc--tier-${plan.tier}${selected?' is-selected':''}${remind?' has-remind':''}" role="button" tabindex="0" data-category="${esc(category(t.category).id)}" data-state="${esc(taskState.key)}" ${context.selecting?`aria-pressed="${selected}"`:''} aria-label="${esc(t.title)}，${esc(clockText(t))}，第 ${t.column+1} 列，${context.selecting?'单击在右栏查看':'点击查看'}" title="${esc(t.title)} · ${esc(clockText(t))}" data-task-id="${esc(t.id)}" data-column="${t.column}" style="top:calc(${t.start} * var(--minute));height:calc(${t.duration} * var(--minute));--col:${t.column};--cols:${columnCount};--span:${t.span||1}"><div class="evc__main"><span class="evc__bar" aria-hidden="true"></span><div class="evc__text"><p class="evc__title task-name">${esc(t.title)}</p><p class="evc__time task-time">${EC.timeText(t.start,end)}</p><p class="evc__dur">${EC.durationText(t.duration)}</p></div></div>${notes?`<div class="evc__notes"><ul class="evc__list">${notes}</ul></div>`:''}${handle('top')}${handle('bottom')}<span class="evc__tip" aria-hidden="true"></span>${remind?`<span class="evc-remind evc-remind--${remind}" role="status"><i class="evc-remind__dot"></i>${EC.remindText[remind]}</span>`:''}<span class="task-state sr-only">${esc(taskState.label)}</span></div>`;
  }
  // A chat draft with a date and a start time shows on the schedule as a dashed 草稿 card, so
  // the chat slider and the timeline can move the same proposed slot. It is never a task.
  function draftBlockHtml(card, layout, columnCount) {
    const f=card.fields, range=EC.timeText(f.start,f.start+f.duration);
    const handle=edge=>`<span class="resize-handle${edge==='top'?' resize-handle-top':''} evc__handle evc__handle--${edge}" data-resize="${edge}" aria-hidden="true"><svg viewBox="0 0 9 9"><use href="#evc-diamond"/></svg></span>`;
    return `<div class="evc-draft" role="group" aria-label="草稿：${esc(f.title)}，${esc(range)}，确认后才加入日程" data-draft-id="${esc(card.id)}" data-column="${layout.column}" title="${esc(f.title)} · ${esc(range)} · 草稿" style="top:calc(${f.start} * var(--minute));height:calc(${f.duration} * var(--minute));--col:${layout.column};--cols:${columnCount};--span:${layout.span||1}"><span class="evc-draft__bar" aria-hidden="true"></span><div class="evc-draft__body"><div class="evc-draft__row"><p class="evc-draft__title">${esc(f.title)}</p><span class="evc-draft__badge">草稿</span></div></div>${handle('top')}${handle('bottom')}<span class="evc__tip" aria-hidden="true"></span><span class="evc-draft__caption" aria-hidden="true">${esc(range)}</span></div>`;
  }
  // 补上时间 (Figma 972:2466 / 2497 / 2528): choose the missing time from a quarter-hour list,
  // use the next event's start, or place a 30-minute card and drag its edges afterward.
  // The footer keeps the reminder explanation until conversion. The pack card offers the first two choices only (Figma 972:12351).
  function quarterTimes(task) {
    const list=[];
    if(task.point==='end')for(let m=0;m<task.start;m+=15)list.push(m);
    else for(let m=Math.floor(task.start/15)*15+15;m<=1440;m+=15)list.push(m);
    return list;
  }
  const defaultFill=task=>task.point==='end'?Math.max(0,Math.floor((task.start-60)/15)*15):Math.min(1440,Math.ceil((task.start+30)/15)*15);
  function pointFillHtml(task) {
    if(!C.isPoint(task) || task.status==='completed' || Calendar.isMultiDay(task))return '';
    const end=task.point==='end', times=quarterTimes(task), next=task.cardId?C.followingEvent(state,task.cardId):null;
    if(!pointFill || pointFill.id!==task.id){pointFill={id:task.id,choice:times.length?'time':'manual',time:defaultFill(task)};pointFillExpanded=true;}
    else if(!times.includes(pointFill.time) && pointFill.choice==='time')pointFill={...pointFill,choice:times.length?'time':'manual',time:defaultFill(task)};
    if(pointFill.choice==='next' && !next)pointFill.choice=times.length?'time':'manual';
    if(!pointFillExpanded)return `<section class="point-fill point-fill--collapsed" aria-label="添加时间"><button type="button" class="pf-collapsed" data-action="toggle-point-fill" data-id="${esc(task.id)}" aria-expanded="false"><span>添加时间</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg></button></section>`;
    const choice=pointFill.choice, clock=C.formatTime;
    const option=(key,title,sub,extra='')=>`<label class="pf-option${choice===key?' is-on':''}"><input type="radio" name="pointFill" value="${key}" ${choice===key?'checked':''} ${key==='time' && !times.length?'disabled':''}><span class="pf-text"><strong>${title}</strong><small>${esc(sub)}</small></span>${extra}</label>`;
    const select=times.length?`<select class="pf-time" data-point-time aria-label="${end?'开始时间':'结束时间'}">${times.map(m=>`<option value="${m}" ${m===pointFill.time?'selected':''}>${clock(m)}</option>`).join('')}</select>`:'';
    return `<section class="point-fill" aria-label="补上时间，变成事件"><button type="button" class="pf-fold" data-action="fold-point-fill" data-id="${esc(task.id)}" aria-expanded="true" aria-label="收起：补上时间，变成事件"><span>补上时间，变成事件</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 10 4-4 4 4"/></svg></button>${option('time',end?'加上开始时间':'加上结束时间',end?'自己选一个开始时刻':'自己选一个结束时刻',select)}${next?option('next','到下一件事开始',`${clock(next.start)} ${next.title}`):''}${option('manual','手动放置','在日程表上拖一块，定开始和结束')}<div class="pf-foot"><span class="pf-span" aria-live="polite">目前是一个提醒。</span><div class="pf-actions"><button type="button" class="pf-go" data-action="fill-point" data-id="${esc(task.id)}">转成事件</button></div></div></section>`;
  }
  function fillPoint(id) {
    const task=state.tasks.find(t=>t.id===id);if(!task || pointFill?.id!==id)return;
    const manual=pointFill.choice==='manual', next=pointFill.choice==='next'?C.followingEvent(state,task.cardId):null;
    const result=manual?C.placePoint(state,id):C.completePoint(state,id,next?next.start:pointFill.time);
    if(result.error){toast(result.error);return;}
    state=result.state;pointFill=null;pointFillExpanded=true;save();render();
    toast(manual?'已转成事件，先按 30 分钟放好，拖动卡片的上下边定开始和结束。':'已转成事件。');
  }
  function packFillHtml(card) {
    const f=card.fields;
    if(card.formalWriteStatus!=='pending_confirmation' || !C.isPoint(f) || Calendar.isMultiDay(f))return '';
    const end=f.point==='end', next=C.followingEvent(state,card.id), times=quarterTimes(f);
    const first=!times.length?'':packFill===card.id
      ?`<select class="pack-fill-time" data-pack-time="${esc(card.id)}" aria-label="${end?'选开始时间':'选结束时间'}"><option value="">${end?'选开始时间':'选结束时间'}</option>${times.map(m=>`<option value="${m}">${C.formatTime(m)}</option>`).join('')}</select>`
      :`<button type="button" class="pack-fill-chip" data-action="pack-fill" data-id="${esc(card.id)}">${end?'加开始时间':'加结束时间'}</button>`;
    const second=next?`<button type="button" class="pack-fill-chip" data-action="pack-fill-next" data-id="${esc(card.id)}">到下一件开始 ${esc(C.formatTime(next.start))}</button>`:'';
    return first || second?`<div class="pack-fill" role="group" aria-label="补上时间"><span class="pack-fill-label">补上时间</span>${first}${second}</div>`:'';
  }
  function fillPackCard(id, time) {
    packFill=null;
    const result=C.completePointDraft(state,id,time);
    if(result.error){toast(result.error);render();return;}
    state=result.state;save();render();
  }
  document.addEventListener('change',event=>{
    const target=event.target;
    if(target.matches?.('.point-fill input[name="pointFill"]') && pointFill){pointFill.choice=target.value;render();}
    else if(target.matches?.('.point-fill [data-point-time]') && pointFill){pointFill.time=Number(target.value);pointFill.choice='time';render();}
    else if(target.matches?.('[data-pack-time]') && target.value!=='')fillPackCard(target.dataset.packTime,Number(target.value));
  });
  // 提醒型事件 (a start or an end with no length, Figma 843:2198): a white capsule — event-colour dot, time, title —
  // with a diamond on the time line to its left. Several within one capsule's height fold into one 「N 个提醒」 capsule.
  const POINT_PILL_HEIGHT=24;
  let openPointGroup=null;
  function pointMinutes(){return POINT_PILL_HEIGHT/(EC.MINUTE*zoom);}
  // Reminders sorted by time, each group within one capsule height of its first member.
  function pointGroups(points){
    const gap=pointMinutes(), groups=[];
    for(const task of [...points].sort((a,b)=>a.start-b.start || a.id.localeCompare(b.id))){
      const last=groups[groups.length-1];
      if(last && task.start-last[0].start<gap)last.push(task);else groups.push([task]);
    }
    return groups;
  }
  function pointBlockHtml(group,columnCount,context,wide=false) {
    const first=group[0], tick='<i class="tp-tick" aria-hidden="true"></i><i class="tp-link" aria-hidden="true"></i>';
    const until=task=>task.point==='end'?'<span class="tp-until">至</span>':'';
    if(group.length===1) {
      const t=first, done=t.status==='completed', missed=!done && C.taskState(t).key==='missed', selected=context.chosen.has(t.id), mirror=t.midnightMirror===true;
      const label=`${C.pointLabel(t)} ${t.title}${done?'，已完成':missed?'，逾期':''}`;
      return `<div class="timeline-task timeline-point${wide?' is-wide':''}${selected?' is-selected':''}${missed?' is-missed':''}${mirror?' is-midnight-mirror':''}" role="button" tabindex="0" data-category="${esc(category(t.category).id)}" data-state="${esc(done?'completed':missed?'missed':C.taskState(t).key)}" data-point="${esc(t.point)}"${mirror?' data-midnight-mirror="true"':''} ${context.selecting?`aria-pressed="${selected}"`:''} aria-label="${esc(label)}，${context.selecting?'单击在右栏查看':'点击查看'}" data-task-id="${esc(t.id)}" data-column="0" style="top:calc(${t.start} * var(--minute));--col:0;--cols:${columnCount}">${tick}<span class="tp-pill"><i class="tp-dot" aria-hidden="true"></i>${until(t)}<span class="tp-time">${esc(EC.clock(t.start))}</span><span class="tp-title" data-full="${esc(t.title)}">${esc(t.title)}</span>${done?'<span class="tp-done" aria-hidden="true">✓</span>':''}${missed?'<span class="tp-late">逾期</span>':''}</span></div>`;
    }
    const key=group.map(t=>t.id).join('+'), open=openPointGroup===key;
    const dots=group.slice(0,3).map(t=>`<i data-category="${EC.categoryOf(t.category)}"></i>`).join('');
    const rows=group.map(t=>`<button type="button" class="tp-row" data-category="${EC.categoryOf(t.category)}" data-point-row="${esc(t.id)}"><i class="tp-dot" aria-hidden="true"></i>${until(t)}<span class="tp-time">${esc(EC.clock(t.start))}</span><span class="tp-title">${esc(t.title)}</span></button>`).join('');
    return `<div class="timeline-point-group${open?' is-open':''}" data-task-id="group:${esc(key)}" data-category="${EC.categoryOf(first.category)}" style="top:calc(${first.start} * var(--minute));--col:0;--cols:${columnCount}">${tick}<button type="button" class="tp-pill tp-pill--group" data-point-group="${esc(key)}" aria-expanded="${open}" aria-label="${group.length} 个提醒，从 ${esc(EC.clock(first.start))} 起，点开查看"><span class="tp-dots" aria-hidden="true">${dots}</span><span class="tp-time">${esc(EC.clock(first.start))}</span><span class="tp-title">${group.length} 个提醒</span><span class="tp-caret" aria-hidden="true">▾</span></button><div class="tp-list" role="group" aria-label="这个时间的提醒">${rows}</div></div>`;
  }
  // Hovering a capsule whose title was cut short shows the whole title after a moment; focus shows it at once.
  let pointTip=null, pointTipTimer=0, pointTipFor=null;
  function hidePointTip(){clearTimeout(pointTipTimer);pointTipTimer=0;pointTipFor=null;if(pointTip)pointTip.hidden=true;}
  function showPointTip(pill) {
    const title=pill.querySelector('.tp-title');
    if(!title || title.scrollWidth<=title.clientWidth+1){hidePointTip();return;}
    if(!pointTip){pointTip=document.createElement('div');pointTip.className='tp-tip';pointTip.setAttribute('role','tooltip');document.body.append(pointTip);}
    pointTip.textContent=title.dataset.full || title.textContent;pointTip.hidden=false;
    const box=pill.getBoundingClientRect();
    pointTip.style.left=`${Math.max(8,Math.min(innerWidth-pointTip.offsetWidth-8,box.left))}px`;
    pointTip.style.top=`${box.bottom+6}px`;
  }
  document.addEventListener('mouseover',event=>{
    const pill=event.target.closest?.('.timeline-point .tp-pill');
    if(!pill){if(pointTipFor)hidePointTip();return;}
    if(pill===pointTipFor || drag)return;
    hidePointTip();pointTipFor=pill;pointTipTimer=setTimeout(()=>showPointTip(pill),400);
  });
  document.addEventListener('focusin',event=>{const pill=event.target.closest?.('.timeline-point')?.querySelector('.tp-pill');if(pill){pointTipFor=pill;showPointTip(pill);}else if(pointTipFor)hidePointTip();});
  document.addEventListener('pointerdown',hidePointTip,true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape'){hidePointTip();if(openPointGroup){openPointGroup=null;renderTimeline();}}});
  document.addEventListener('click',event=>{
    // The group is no event itself: the page's own click handling (select / open the editor) must not see it.
    const group=event.target.closest('[data-point-group]');
    if(group){event.stopImmediatePropagation();openPointGroup=openPointGroup===group.dataset.pointGroup?null:group.dataset.pointGroup;renderTimeline();return;}
    const row=event.target.closest('[data-point-row]');
    if(row){event.stopImmediatePropagation();const id=row.dataset.pointRow;openPointGroup=null;selectTask(id);renderTimeline();return;}
    if(openPointGroup && !event.target.closest('.timeline-point-group')){openPointGroup=null;renderTimeline();}
  });
  // 往日总结卡: on a past day (wide workspace, day view) the card sits in the empty hours just above
  // the day's first event. With no room for it above the first event it stays hidden rather than
  // covering events. It only reads the day; the one button reuses the overdue re-add flow.
  function renderDaySummary(layouts) {
    const host=$('dayRecap'), today=C.dateKey();
    const card=selectedDate<today && workspaceWide() && rangeMode==='day' && layouts.length
      ? DS.summarize(dayTasks().filter(t=>!C.isPoint(t)),{dateKey:selectedDate,todayKey:today,isMissed:t=>C.taskState(t).key==='missed'}) : null;
    host.dataset.show=card?'1':'';
    if(!card){host.hidden=true;return;}
    const label=dateText(selectedDate).replace(/日(?=星期)/,'日 ');
    host.setAttribute('aria-label',`${label}总结`);
    host.style.setProperty('--ds-anchor',Math.min(...layouts.map(t=>t.start)));
    recapStrip={start:card.firstStart,end:card.lastEnd,segments:card.segments};
    const shape=card.segments.map(s=>`<i data-category="${EC.categoryOf(s.category)}" style="left:${s.left.toFixed(3)}%;width:${s.width.toFixed(3)}%"></i>`).join('');
    const unfinished=card.unfinished?`<div class="day-recap-unfinished"><p>没点击确认完成的事情有 ${card.unfinished} 件${card.retryId?'，要继续完成吗？':'。'}</p>${card.retryId?`<button type="button" class="day-recap-readd" data-action="recap-to-unscheduled" data-date="${esc(selectedDate)}">重新回日程表</button>`:''}</div>`:'';
    setHTML(host,`<p class="day-recap-date">${esc(label)}</p><p class="day-recap-opening">${esc(card.opening)}</p><div class="day-recap-rule" aria-hidden="true"></div><p class="day-recap-text">${card.summaryParts.map((part,i)=>i%2?`<bdi>${esc(part)}</bdi>`:esc(part)).join('')}</p><div class="day-recap-shape" role="img" aria-label="当天事项分布，${card.startLabel} 到 ${card.endLabel}"><div class="day-recap-track">${shape}</div><div class="day-recap-ends"><span>${card.startLabel}</span><span>${card.endLabel}</span></div><div class="day-recap-tip" role="tooltip" hidden></div></div><dl class="day-recap-stats"><div><dt>完成</dt><dd>${card.done}/${card.total}</dd></div><div><dt>最晚收工</dt><dd>${card.endLabel}</dd></div></dl>${unfinished}`);
    fitDaySummary();
  }
  // Hover (or touch) on the strip names what was running at that point of the day, in text only.
  let recapStrip={start:0,end:1,segments:[]};
  function recapTip(event) {
    const shape=event.target.closest('.day-recap-shape'), tip=$('dayRecap').querySelector('.day-recap-tip');
    if(!tip)return;
    if(!shape){tip.hidden=true;return;}
    const track=shape.querySelector('.day-recap-track').getBoundingClientRect();
    const along=Math.min(1,Math.max(0,(event.clientX-track.left)/track.width));
    const minute=Math.min(recapStrip.end-1,Math.floor(recapStrip.start+along*(recapStrip.end-recapStrip.start)));
    const running=DS.runningAt(recapStrip.segments,minute);
    const rows=running.slice(0,4).map(segment=>{
      const row=document.createElement('div'), name=document.createElement('strong'), meta=document.createElement('span');
      row.className='day-recap-tip-row'; row.dataset.category=EC.categoryOf(segment.category);
      name.textContent=segment.title;
      meta.textContent=`${DS.clock(segment.start)}–${DS.clock(segment.end)} · ${segment.estimated?'暂按':''}${DS.spanText(segment.duration)} · ${segment.done?'已完成':'未确认完成'}`;
      row.append(name,meta);return row;
    });
    const note=text=>{const span=document.createElement('span');span.className='day-recap-tip-none';span.textContent=text;return span;};
    const head=document.createElement('em');head.textContent=DS.clock(minute);
    tip.replaceChildren(head,...(running.length?rows:[note('这段时间没有安排')]),...(running.length>4?[note(`还有 ${running.length-4} 件`)]:[]));
    tip.classList.remove('is-below');
    tip.hidden=false;
    const box=shape.getBoundingClientRect();
    tip.style.left=`${Math.min(Math.max(event.clientX-box.left-tip.offsetWidth/2,0),Math.max(0,box.width-tip.offsetWidth))}px`;
    // Opens upward; when that would be cut off by the top of the timeline it opens below the strip instead.
    if(tip.getBoundingClientRect().top<$('timelineScroll').getBoundingClientRect().top+2)tip.classList.add('is-below');
  }
  $('dayRecap').addEventListener('pointermove',recapTip);
  $('dayRecap').addEventListener('pointerdown',recapTip);
  const hideRecapTip=()=>{const tip=$('dayRecap').querySelector('.day-recap-tip');if(tip)tip.hidden=true;};
  // A mouse leaving the card closes it; a finger lifting must not (the label is the answer), so touch closes on the next tap elsewhere.
  $('dayRecap').addEventListener('pointerleave',event=>{if(event.pointerType==='mouse')hideRecapTip();});
  document.addEventListener('pointerdown',event=>{if(!event.target.closest('#dayRecap .day-recap-shape'))hideRecapTip();});
  function fitDaySummary() {
    const host=$('dayRecap');
    if(!host.dataset.show){host.hidden=true;return;}
    host.hidden=false;
    // The grid grows with its columns; the card is sized against what the scroller actually shows.
    host.style.setProperty('--ds-vis',`${Math.max(0,$('timelineScroll').clientWidth-$('timelineRuler').getBoundingClientRect().width)}px`);
    host.hidden=host.getBoundingClientRect().top<$('dayGrid').getBoundingClientRect().top-0.5;
  }
  // The chat's time card previews an event's move here: the event is drawn at the previewed time and nothing is saved.
  let timePreview=new Map();
  const withTimePreview=task=>timePreview.has(task.id)?{...task,...timePreview.get(task.id)}:task;
  function chatPreviewTimes(list){
    const next=new Map();
    for(const item of Array.isArray(list)?list:[])if(item && typeof item.id==='string' && Number.isInteger(item.start) && Number.isInteger(item.duration) && item.start>=0 && item.duration>0 && item.start+item.duration<=1440)next.set(item.id,{start:item.start,duration:item.duration});
    if(next.size===timePreview.size && [...next].every(([id,time])=>timePreview.get(id)?.start===time.start && timePreview.get(id)?.duration===time.duration))return;
    timePreview=next;
    if(view==='home' && rangeMode==='day')renderTimeline();
  }
  function renderTimeline() {
    const tasks=dayTasks().map(withTimePreview), timelineTasks=[...tasks,...Calendar.midnightMirrors(state.tasks,selectedDate)], wide=workspaceWide();
    const periods=[
      {key:'night-morning',label:'晚上',detail:'00:00–08:00',start:0,end:480},
      {key:'work',label:'上班',detail:'08:00–12:00',start:480,end:720},
      {key:'lunch',label:'午休',detail:'12:00–14:00',start:720,end:840},
      {key:'afternoon',label:'下午',detail:'14:00–19:00',start:840,end:1140},
      {key:'night-evening',label:'晚上',detail:'19:00–24:00',start:1140,end:1440}
    ];
    const at=minute=>`calc(${minute} * var(--minute))`;
    $('timelineContent').style.setProperty('--zoom',zoom);
    $('timelineRuler').style.height=at(1440);
    $('dayGrid').style.height=at(1440); $('dayGrid').style.setProperty('--hour-height',at(60));
    setHTML($('timelineRuler'),Array.from({length:25},(_,h)=>`<span class="ruler-label" style="top:${h===0?'10px':h===24?'calc(1440 * var(--minute) - 10px)':at(h*60)}">${pad2(h)}:00</span>`).join(''));
    setHTML($('timelinePeriods'),periods.map(period=>`<div class="timeline-period period-${period.key}" style="top:${at(period.start)};height:${at(period.end-period.start)}"><strong>${period.label}</strong><span>${period.detail}</span></div>`).join(''));
    $('currentTimeLine').hidden=selectedDate!==C.dateKey(); $('currentTimeLine').style.top=at(nowMinutes());
    $('currentTimeLabel').textContent=`现在 ${C.formatTime(nowMinutes())}`;
    $('timelineEmpty').hidden=timelineTasks.some(t=>t.start!==null);
    $('tryDemo').hidden=state.cards.some(c=>c.demo);
    // Parallel entries all stay on the timeline. Only cross-midnight entries need splitting.
    // Reminders (a start or an end with no length) are capsules, laid out apart from the event cards.
    const points=timelineTasks.filter(t=>C.isPoint(t) && !Calendar.isMultiDay(t));
    const pointIds=new Set(points.map(t=>t.id));
    const overflow=timelineTasks.filter(t=>t.start!==null && !pointIds.has(t.id) && t.start+t.duration>1440);
    const conflictIds=new Set(overflow.map(t=>t.id));
    const drafts=state.cards.filter(card=>chatDraftIds.has(card.id) && card.formalWriteStatus==='pending_confirmation' && card.fields.date===selectedDate && !card.fields.point && Number.isInteger(card.fields.start) && Number.isInteger(card.fields.duration) && card.fields.duration>0 && card.fields.start+card.fields.duration<=1440 && !Calendar.isMultiDay(card.fields));
    const draftSlots=drafts.map(card=>({id:card.id,date:card.fields.date,start:card.fields.start,duration:card.fields.duration,lane:C.isValidLane(card.fields.lane)?card.fields.lane:'single',draft:true}));
    // A reminder keeps the first column where its capsule is: only the cards beside it move out, the rest of the day keeps it.
    const groups=pointGroups(points), half=pointMinutes()/2;
    const pointSlots=points.map(p=>({id:'point-slot:'+p.id,date:p.date,start:p.start-half,duration:half*2,lane:1,reserved:true,slot:true}));
    const layouts=C.layoutTasks([...timelineTasks.filter(t=>t.start!==null && !conflictIds.has(t.id) && !pointIds.has(t.id)),...draftSlots,...pointSlots]).filter(l=>!l.slot);
    const columnCount=layouts.reduce((count,t)=>Math.max(count,t.columnCount),1);
    // Wide: the grid is as wide as the furthest column a card covers (a lone event in a one-column day covers two).
    // A lone reminder capsule (no card in its time slot) is two columns long, like a lone event card.
    const pointWide=new Set(groups.filter(g=>g.length===1 && !layouts.some(l=>l.start<g[0].start+half && g[0].start-half<l.start+l.duration)).map(g=>g[0].id));
    const extent=layouts.reduce((count,t)=>Math.max(count,t.column+t.span),Math.max(columnCount,pointWide.size?2:0));
    timelineLayout={items:layouts.map(t=>({id:t.id,draft:!!t.draft,date:t.date,start:t.start,duration:t.duration,column:t.column,span:t.span})),columnCount};
    $('timelineContent').style.setProperty('--column-count',columnCount);
    $('timelineContent').style.setProperty('--extent',extent);
    $('timelineContent').dataset.columns=columnCount;
    setHTML($('timelineColumnLabels'),Array.from({length:columnCount},(_,i)=>`<span>第 ${i+1} 列</span>`).join(''));
    const context={selecting:wide,unit:wide?EC.MINUTE:2,chosen:new Set(selectionIds()),
      remind:!systemRemindersActive()?new Map(window.ATAReminders.upcoming(state.tasks,new Date(),15).map(item=>[item.id,EC.remindOf(item.kind,item.minutes)])):new Map()};
    patchTaskBlocks($('timelineTasks'),[
      ...layouts.filter(t=>!t.draft).map(t=>({id:t.id,html:eventBlockHtml(t,columnCount,context)})),
      ...groups.map(group=>({id:group.length===1?group[0].id:'group:'+group.map(t=>t.id).join('+'),html:pointBlockHtml(group,columnCount,context,pointWide.has(group[0].id))}))
    ]);
    patchTaskBlocks($('timelineDrafts'),layouts.filter(t=>t.draft).map(layout=>({id:layout.id,html:draftBlockHtml(drafts.find(card=>card.id===layout.id),layout,columnCount)})),'draftId');
    renderCalendarCopy(at,extent);
    renderDaySummary(layouts);
    const untimed=(rangeMode==='day'?tasks:rangeTasks(Calendar.range(selectedDate,rangeMode))).filter(t=>t.start===null && t.status!=='completed');
    $('unscheduledCount').textContent=untimed.length;
    setHTML($('unscheduledList'),untimed.map(t=>`<button class="unscheduled-chip" data-task-id="${esc(t.id)}" data-untimed="true" data-category="${esc(category(t.category).id)}">${animal(t.category,C.taskState(t).key)}<span>${esc(t.title)}<small>${wide && rangeMode==='day' && !Calendar.isMultiDay(t)?'添加时间':Calendar.isMultiDay(t)?esc(spanText(t)):rangeMode==='day'?C.taskState(t).label:esc(rangeStatus(t))}</small></span></button>`).join('') || '<span class="muted">尚无待安排事项。也可以把色块拖回这里。</span>');
    $('timelineConflicts').hidden=!conflictIds.size;
    setHTML($('timelineConflicts'),conflictIds.size?`<strong>有 ${conflictIds.size} 件跨日事项需要调整</strong><p>跨日事项请分成两条记录，内容都会保留。同一时段可以安排多件事。</p>${overflow.map(t=>`<button data-action="edit" data-id="${esc(t.id)}">${esc(clockText(t))} · ${esc(t.title)} →</button>`).join('')}`:'');
    $('timelineFeedback').textContent='每个色块都可以单独拖动；拖动上边调整开始、底边调整结束，松手自动保存。';
  }
  // 苹果日历 (state.calendar, synced from the iPhone): the selected day's part of each timed event, in this Mac's time,
  // as bands in one more column after the event cards. They take no lane, and nothing on them can be dragged or edited.
  function renderCalendarCopy(at,extent) {
    // Minutes on the wall clock, not minutes elapsed since midnight: a day with a clock change is 23 or 25 hours long (C.calendarDays).
    const bands=C.calendarDays(state.calendar||[]).filter(piece=>piece.date===selectedDate && piece.start!==null).map(event=>({event,from:event.start,to:event.start+event.duration}));
    // Overlapping events take a column each, in the calendar's own columns after the event cards: never on top of one another.
    const columns=new Map(C.layoutTasks(bands.map(({event,from,to})=>({id:event.id,date:selectedDate,start:from,duration:to-from}))).map(item=>[item.id,item]));
    const count=Math.max(1,...[...columns.values()].map(item=>item.columnCount));
    $('timelineCalendar').style.setProperty('--calendar-col',extent);
    if(bands.length)$('timelineContent').style.setProperty('--extent',extent+count);
    setHTML($('timelineCalendar'),bands.map(({event,from,to})=>`<div class="calendar-block" style="top:${at(from)};height:${at(Math.max(to-from,15))};--i:${columns.get(event.id).column}" title="苹果日历 · ${esc(event.calendar)}"><strong>${esc(event.title)}</strong>${esc(C.formatTime(from))}–${esc(C.formatTime(to))}</div>`).join(''));
  }
  function locateTask(id) {
    const task=state.tasks.find(task=>task.id===id);if(!task)return false;
    overdueReturn=null;
    rangeMode='day';selectedDate=task.date;navigate('home');if(workspaceWide())selectedTaskId=id;render();
    requestAnimationFrame(()=>{const block=[...document.querySelectorAll('#timelineTasks [data-task-id],#unscheduledList [data-task-id],#timelineConflicts [data-id]')].find(block=>(block.dataset.taskId || block.dataset.id)===id);if(block){block.scrollIntoView({block:'center',inline:'nearest'});block.focus({preventScroll:true});}});
    return true;
  }
  // A delivered notification may predate edits made on another Mac: pull first when signed in,
  // then compare with what it was scheduled from and say what changed.
  async function openReminder(message) {
    if(!cloudReady){pendingReminderMessage=message;return;}
    
    const user=cloudController?.getStatus().user, account=user?.id || 'local';
    if(typeof message.taskId!=='string' || message.account!==account){toast('这条提醒属于另一个账号或未登录时的记录，已打开当前日程。');return;}
    let checked=!user;
    if(user && typeof cloudController.sync==='function'){
      try{await Promise.race([cloudController.sync(),new Promise(resolve=>setTimeout(resolve,3000))]);}catch{}
      checked=cloudController.getStatus().status==='synced';
    }
    const offline=checked?'':'暂时无法联网确认最新安排，';
    const task=state.tasks.find(item=>item.id===message.taskId);
    if(!task){
      overdueReturn=null;
      if(/^\d{4}-\d{2}-\d{2}$/.test(message.date || '')){rangeMode='day';selectedDate=message.date;}
      navigate('home');render();toast(`${offline}这件事已被删除或不在当前日程中。`);return;
    }
    locateTask(task.id);
    let note='';
    if(task.status==='completed')note='这件事已经完成。';
    else if(task.start===null)note='这件事已改为未定时间。';
    else if(task.date!==message.date || task.start!==message.start)note=`时间已改为 ${dateText(task.date)} ${C.formatTime(task.start)}。`;
    else if(message.kind==='end' && Math.round(task.duration)!==message.duration)note=`结束时间已改为 ${C.formatTime(task.start+task.duration)}。`;
    // 打开资料 uses the current materials: one opens straight away, several stay listed on the event card.
    const materials=message.openMaterials===true?task.materials||[]:null;
    if(materials?.length===1)openMaterial(task.id,materials[0].id);
    const materialNote=!materials || materials.length===1?'':materials.length?`有 ${materials.length} 份相关资料，可在事项卡片中选择打开。`:'这件事目前没有相关资料。';
    if(note || offline || materialNote)toast(offline+(note || (materialNote?'':'下面是本机记录。'))+materialNote);
  }
  function setReminderPrompt(stage) {
    reminderPrompt=stage;
    if(desktop)desktop.send({action:'reminderPrompt',stage}).catch(()=>{});
  }
  const timedTaskCount=()=>state.tasks.filter(task=>task.start!==null && task.status!=='completed').length;
  function maybePromptReminders() {
    if(!desktop || reminderPrompt==='done' || reminderPromptOpen || desktopCapture || reminderPermission==='unknown')return;
    // macOS will not ask again once refused; Settings explains how to turn it on instead.
    if(systemRemindersActive() || ['denied','unsupported'].includes(reminderPermission)){setReminderPrompt('done');return;}
    if(document.querySelector('.modal-backdrop.is-open, .ata-account-backdrop:not([hidden])'))return;
    if(reminderPrompt==='task'){
      if(reminderPromptBaseline===null){reminderPromptBaseline=timedTaskCount();return;}
      if(timedTaskCount()<=reminderPromptBaseline)return;
    }
    reminderPromptOpen=true;reminderPromptStage=reminderPrompt;
    $('reminderPromptText').textContent=reminderPrompt==='launch'
      ? '事项开始和结束前，ATA 会在 Mac 通知中心提醒你事件名称和时间；有相关资料时，还能从通知直接打开查看。日程窗口关着也不会错过，并遵循系统的专注模式。'
      : '刚安排好一件有时间的事。要在它开始和结束前，用 Mac 系统通知提醒你吗？';
    showModal('reminderPromptModal');
  }
  // Closing the dialog any other way (×, Esc, clicking outside) counts as 暂不.
  function answerReminderPrompt(accept) {
    if(!reminderPromptOpen)return;
    reminderPromptOpen=false;
    if($('reminderPromptModal').classList.contains('is-open'))closeModal('reminderPromptModal');
    if(!accept){
      if(reminderPromptStage==='launch'){reminderPromptBaseline=timedTaskCount();setReminderPrompt('task');}
      else setReminderPrompt('done');
      return;
    }
    reminderChannel='system';reminderPrompt='done';
    saveReminderPrefs(true).then(()=>toast(systemRemindersActive()?'系统通知已开启，事项开始和结束前会在通知中心提醒你。':'系统通知未获允许，仍在日程窗口内提醒。可在“系统设置 › 通知”中打开。'));
  }
  // The first click on an overdue row jumps to the event's slot; clicking the same row
  // again, before navigating elsewhere, returns to the date, range and scroll you came from.
  function showTaskSlot(id) {
    const task=state.tasks.find(task=>task.id===id);if(!task)return false;
    rangeMode='day';selectedDate=task.date;navigate('home');if(workspaceWide())selectedTaskId=id;render();
    requestAnimationFrame(()=>{const block=[...document.querySelectorAll('#timelineTasks [data-task-id],#unscheduledList [data-task-id],#timelineConflicts [data-id]')].find(block=>(block.dataset.taskId || block.dataset.id)===id);block?.scrollIntoView({block:'center',inline:'nearest'});});
    return true;
  }
  function focusOverdueRow(id) {
    requestAnimationFrame(()=>document.querySelector(`#overdueTaskList [data-action="locate-overdue"][data-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true}));
  }
  function toggleOverdue(id) {
    const task=state.tasks.find(task=>task.id===id);if(!task)return;
    const stillThere=overdueReturn && rangeMode==='day' && selectedDate===overdueReturn.at;
    if(stillThere && overdueReturn.taskId===id) {
      
      const back=overdueReturn;overdueReturn=null;
      rangeMode=back.range;selectedDate=back.date;selectedTaskId=back.selected;render();
      requestAnimationFrame(()=>{$('timelineScroll').scrollTop=back.scroll;});
      focusOverdueRow(id);
      return;
    }
    const previous=overdueReturn;
    // Hopping between overdue rows keeps the original place to return to.
    const origin=stillThere?previous:{date:selectedDate,range:rangeMode,selected:selectedTaskId,scroll:$('timelineScroll').scrollTop};
    overdueReturn={...origin,taskId:id,at:task.date};
    if(!showTaskSlot(id)){overdueReturn=previous;return;}
    focusOverdueRow(id);
  }
  // 重新回日程表: reopen the capture sheet with the event's wording. The new draft goes through
  // the usual AI and confirmation steps and replaces this event once it is confirmed.
  // 重新回日程表 on a past day's recap: every event of that day not marked done goes to today's 待安排 (no time), in one step ⌘Z takes back.
  function recapToUnscheduled(date) {
    if(date!==selectedDate )return;
    const today=C.dateKey(), ids=dayTasks().filter(t=>!C.isPoint(t) && t.status!=='completed' && t.status!=='cancelled').map(t=>t.id);
    if(!ids.length)return;
    let next=state;
    for(const id of ids){
      const result=C.updateTask(next,id,{date:today,start:null,endDate:null,lane:'single'},state.tasks);
      if(result.error){toast(result.error);return;}
      next=result.state;
    }
    state=next;save();overdueReturn=null;rangeMode='day';selectedDate=today;selectedTaskId=null;render();
    toast(`已把 ${ids.length} 件放进今天的待安排。`);
  }
  function reAddOverdue(id) {
    const task=state.tasks.find(task=>task.id===id);if(!task)return;
    captureReplacing={taskId:id};
    openCapture('text',task.title);
  }
  function deleteCard(id) {
    const limitError=C.deletionCapacityError(state,[id]);
    if(limitError){toast(limitError);return;}
    const card=state.cards.find(c=>c.id===id);
    if(!card)return;
    const next=C.deleteCard(state,id);
    if(next===state)return;
    state=next;closedDeletion=null;
    const persisted=save();render();
    if(persisted)$('undoCardDelete').focus({preventScroll:true});
  }
  // 选择 (AP-15) is one switch for the whole library: every row gets a tick, the toolbar carries
  // 全选 / 已选 / 删除 / 完成 while it is on. Nothing else on the page changes.
  function setPackSelecting(on) {
    packSelecting=on?'all':null;packSelected.clear();packExpanded=null;renderPack();
  }
  function togglePackCard(id) {
    if(!packSelecting || !state.cards.some(c=>c.id===id))return;
    if(packSelected.has(id))packSelected.delete(id);else packSelected.add(id);
    renderPack();
    document.querySelector(`[data-select-card="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
  }
  // 全选 covers the rows the four columns are showing under the shared range.
  function packShownCards() {
    return [...state.cards].reverse().filter(card=>packInRange(card));
  }
  function togglePackAll() {
    const shown=packShownCards();
    if(shown.length && shown.every(card=>packSelected.has(card.id)))packSelected.clear();
    else shown.forEach(card=>packSelected.add(card.id));
    renderPack();
  }
  // Where a dropped card can land. Every direction is draggable; a direction whose conditions are
  // not met answers with a prompt card that says what is missing instead of moving anything.
  // The wording is the prompt cards of Figma 1072:589: a question for the moves that can happen, a gentle
  // 「人类，…」 for the ones that cannot.
  function packDropRule(card, target) {
    const from = packColumnOf(card);
    if (from === target) return null;
    const written = card.formalWriteStatus === 'written';
    if (target === 'overdue') return { mode: 'hint', lead: '人类，', title: '该事件不能拖逾期列表哦！', text: '逾期由时间决定，不可操之过急。若真急，把时间改到过去，它自己就会变成逾期～' };
    if (target === 'pending' && written) return { mode: 'hint', title: '人类，\n该事件不能退回待确认！', text: '只有信息不确定的事件才可以进入待确认，要不你修改一下信息～' };
    if (from === 'pending' && target === 'completed') return { mode: 'confirm', act: 'confirm-complete', eyebrow: '移动到·已完成列表·', title: '这件事先加入日程，再标为完成？', confirm: '加入日程并完成' };
    if (from === 'pending') return { mode: 'hint', title: '人，这一步还差一次确认！', text: '卡片上的事件信息需要确认一下，还没准话的事情我们是不做的～' };
    if (target === 'completed') return { mode: 'confirm', act: 'complete', eyebrow: '移动到·已完成事件·', title: '这件事情你是否已完成？', confirm: '标为完成' };
    if (target === 'unstarted' && from === 'completed') return { mode: 'confirm', act: 'reopen', eyebrow: '移动到·未开始事件·', title: '你是否要重新计划这件事？', confirm: '重新计划' };
    if (target === 'unstarted' && from === 'overdue') return { mode: 'confirm', act: 'readd', eyebrow: '移动到·未开始事件·', title: '你是否要重新计划这件事？', confirm: '重新计划' };
    return null;
  }
  function openPackDrop(card, target) {
    const rule = packDropRule(card, target);
    if (!rule) return;
    packDrop = { cardId: card.id, target, rule };
    const show = (id, text) => { $(id).textContent = text || ''; $(id).hidden = !text; };
    show('dropEyebrow', rule.eyebrow); show('dropLead', rule.lead); show('dropText', rule.text);
    $('dropTitle').textContent = rule.title;
    $('dropModal').dataset.mode = rule.mode;
    $('confirmDrop').hidden = rule.mode !== 'confirm';
    $('confirmDrop').textContent = rule.confirm || '确定';
    $('cancelDrop').textContent = rule.mode === 'confirm' ? '取消' : '知道了';
    showModal('dropModal');
  }
  function confirmPackDrop() {
    const pending = packDrop; packDrop = null;
    closeModal('dropModal');
    if (!pending) return;
    const card = state.cards.find(item => item.id === pending.cardId);
    if (!card) return;
    const act = pending.rule.act;
    if (act === 'readd') {
      const task = packTaskOf(card);
      if (task) reAddOverdue(task.id);
      return;
    }
    // A draft is confirmed into a task first; the task is what carries 完成 / 重新打开.
    let task = packTaskOf(card);
    if (card.formalWriteStatus === 'pending_confirmation') {
      const created = confirmDraft(card.id);
      if (!created) return;              // the editor opened for the missing length
      task = created;
    }
    if (!task) return;
    const completing = act === 'complete' || act === 'confirm-complete';
    const result = C.updateTask(state, task.id, { status: completing ? 'completed' : 'planned' });
    if (result.error) { toast(result.error); return; }
    state = result.state;
    packExpanded = null;
    const persisted = save(); render();
    landPackRow(card.id);
    if (persisted) toast(completing ? '完成一件小事，真好。' : '已重新打开，回到未开始事件。');
  }
  // Dragging a row to another column. Every direction is droppable; the drop rules decide
  // whether it moves or answers with a prompt card.
  function packDropColumnAt(x, y) {
    const node = document.elementFromPoint(x, y)?.closest('.pack-column');
    return node?.dataset.column || null;
  }
  function beginPackDrag(event) {
    // Not while the last row is still settling: its neighbours are mid-slide and would measure wrong.
    if (view !== 'pack' || packSelecting || packDrag || event.button !== 0 || document.querySelector('.pack-drag-ghost')) return;
    const row = event.target.closest('[data-row-id]');
    if (!row) return;
    const card = state.cards.find(item => item.id === row.dataset.rowId);
    if (!card) return;
    packDrag = { id: card.id, card, element: row, x: event.clientX, y: event.clientY, pointer: event.pointerId, moving: false, over: null };
    row.setPointerCapture(event.pointerId);
  }
  function movePackDrag(event) {
    if (!packDrag || packDrag.pointer !== event.pointerId) return;
    if (!packDrag.moving && Math.hypot(event.clientX - packDrag.x, event.clientY - packDrag.y) < 6) return;
    event.preventDefault();
    if (!packDrag.moving) {
      packDrag.moving = true; packDrag.element.classList.add('is-dragging'); getSelection()?.removeAllRanges(); document.documentElement.dataset.packDrag = 'move';
      // The row stays dimmed where it was; a lifted copy follows the pointer (Figma 1085:631).
      const box = packDrag.element.getBoundingClientRect(), ghost = packDrag.element.cloneNode(true);
      ghost.classList.remove('is-dragging'); ghost.classList.add('pack-drag-ghost'); ghost.removeAttribute('data-row-id'); ghost.setAttribute('aria-hidden', 'true'); ghost.tabIndex = -1;
      ghost.style.width = `${box.width}px`; ghost.style.height = `${box.height}px`;
      ghost.style.left = `${box.left}px`; ghost.style.top = `${box.top}px`;
      packDrag.ghost = ghost; packDrag.box = box; packDrag.grab = { x: packDrag.x - box.left, y: packDrag.y - box.top };
      packDrag.wrap = packDrag.element.closest('.pack-row-wrap'); packDrag.home = packDrag.element.dataset.column;
      packDrag.rows = packMeasureRows(); packDrag.slot = null;
      // It swings around the point that was grabbed, like a card held between two fingers.
      ghost.style.transformOrigin = `${packDrag.grab.x}px ${packDrag.grab.y}px`;
      // The copy starts exactly on the row and glides after the pointer, so pulling it out never jumps.
      packDrag.motion = { px: event.clientX, py: event.clientY, x: packDrag.x, y: packDrag.y, vx: 0, lift: 0, tilt: 0, t: 0 };
      document.body.append(ghost);
      const lifted = packDrag; lifted.frame = requestAnimationFrame(now => packGhostFrame(lifted, now));
    }
    packDrag.motion.px = event.clientX; packDrag.motion.py = event.clientY;
    const over = packDropColumnAt(event.clientX, event.clientY);
    if (over !== packDrag.over) {
      packDrag.over = over;
      clearPackDropTargets();
      if (over && over !== packDrag.home) document.querySelector(`.pack-column[data-column="${CSS.escape(over)}"]`)?.classList.add('is-drop-target');
    }
    packOpenSlot(packDrag, over, event.clientY);
  }
  // Where every shown row sits before anything moves, so the gaps are measured once per drag.
  function packMeasureRows() {
    const columns = new Map();
    $('packColumns').querySelectorAll('.pack-column').forEach(node => {
      const list = node.querySelector('.pack-column-list');
      const wraps = [...list.querySelectorAll(':scope > .pack-row-wrap')].map(el => { const r = el.getBoundingClientRect(); return { el, top: r.top, bottom: r.bottom, left: r.left }; });
      columns.set(node.dataset.column, { list: list.getBoundingClientRect(), gap: parseFloat(getComputedStyle(list).rowGap) || 0, wraps });
    });
    return columns;
  }
  // While a row is held, the list it would land in makes room: its own column opens a gap under the
  // pointer (the row's old place closes up), and another column that will take it opens one at the top,
  // where a new arrival goes. A column that would only answer with a prompt card keeps still.
  function packOpenSlot(drag, over, y) {
    let slot = null;
    if (over && over === drag.home) {
      const others = drag.rows.get(over).wraps.filter(w => w.el !== drag.wrap), centre = y - drag.grab.y + drag.box.height / 2;
      slot = { column: over, index: others.filter(w => (w.top + w.bottom) / 2 < centre).length };
    } else if (over && packDropRule(drag.card, over)?.mode === 'confirm') slot = { column: over, index: 0 };
    if (slot?.column === drag.slot?.column && slot?.index === drag.slot?.index) return;
    drag.slot = slot;
    drag.wrap.classList.toggle('is-lifted-out', slot?.column === drag.home);
    const shifts = new Map(), col = slot && drag.rows.get(slot.column);
    if (slot?.column === drag.home) {
      const from = col.wraps.findIndex(w => w.el === drag.wrap), self = col.wraps[from], room = self.bottom - self.top + col.gap;
      col.wraps.filter(w => w.el !== drag.wrap).forEach((w, j) => {
        if (j >= slot.index && j < from) shifts.set(w.el, room);
        else if (j >= from && j < slot.index) shifts.set(w.el, -room);
      });
    } else if (slot) col.wraps.forEach(w => shifts.set(w.el, drag.box.height + col.gap));
    for (const el of packShifted.keys()) if (!shifts.has(el)) el.style.transform = '';
    for (const [el, dy] of shifts) el.style.transform = `translateY(${dy}px)`;
    packShifted = shifts;
  }
  function clearPackShifts() {
    for (const el of packShifted.keys()) el.style.transform = '';
    packShifted = new Map();
  }
  // The top edge of the gap a held row would drop into.
  function packSlotTop(drag) {
    const col = drag.rows.get(drag.slot.column);
    if (drag.slot.column !== drag.home) return col.wraps.length ? col.wraps[0].top : col.list.top;
    const from = col.wraps.findIndex(w => w.el === drag.wrap), self = col.wraps[from], i = drag.slot.index;
    if (i === from) return self.top;
    return i < from ? col.wraps[i].top : col.wraps[i].bottom - (self.bottom - self.top);
  }
  function endPackDrag(event, cancelled = false) {
    if (!packDrag || packDrag.pointer !== event.pointerId) return;
    const active = packDrag; packDrag = null;
    delete document.documentElement.dataset.packDrag;
    if (!active.moving) return;
    suppressedClick = Date.now() + 300;
    const card = cancelled ? null : state.cards.find(item => item.id === active.id);
    const slot = card ? active.slot : null;
    // Let go inside its own column: it takes the gap that opened for it.
    if (slot?.column === active.home) {
      const from = active.rows.get(slot.column).wraps.findIndex(w => w.el === active.wrap);
      if (slot.index !== from) { settlePackGhost(active, 'slot', () => packReorder(card, slot.column, slot.index)); return; }
    }
    const target = card && active.over && active.over !== active.home ? active.over : null;
    const rule = target ? packDropRule(card, target) : null;
    // A move that can happen falls into its column; anything else springs back to where it came from,
    // and a move that cannot happen says why once the row is home.
    const done = () => { if (rule && view === 'pack') openPackDrop(card, target); else clearPackShifts(); };
    settlePackGhost(active, rule?.mode === 'confirm' && slot ? 'take' : 'home', done);
  }
  const packMotionOff = () => !document.body.animate || matchMedia('(prefers-reduced-motion: reduce)').matches;
  function packGhostTransform(drag, x, y, tilt, scale) {
    return `translate(${x - drag.x}px, ${y - drag.y}px) rotate(${tilt}deg) scale(${scale})`;
  }
  const packGhostShadow = lift => `0 ${2 + 10 * lift}px ${6 + 22 * lift}px rgba(0, 0, 0, ${.06 + .1 * lift}), 0 1px 3px rgba(0, 0, 0, .05)`;
  // Every frame the copy closes most of the gap to the pointer, leans gently into its own sideways
  // speed and rises to its lifted size. All three are time-based, so it reads the same at 60 or 120 Hz,
  // and the lean comes from the smoothed position rather than raw pointer jumps, so it never shivers.
  function packGhostFrame(drag, now) {
    if (drag.settled) return;
    const m = drag.motion, calm = packMotionOff();
    const dt = m.t ? Math.min(50, now - m.t) : 16; m.t = now;
    const ease = ms => calm ? 1 : 1 - Math.exp(-dt / ms);
    const x = m.x + (m.px - m.x) * ease(32), y = m.y + (m.py - m.y) * ease(32);
    m.vx += ((x - m.x) / dt - m.vx) * ease(70);
    m.x = x; m.y = y;
    m.lift += (1 - m.lift) * ease(80);
    m.tilt += (Math.max(-5, Math.min(5, m.vx * 4)) - m.tilt) * ease(110);
    drag.ghost.style.transform = packGhostTransform(drag, x, y, calm ? 0 : m.tilt, 1 + .035 * m.lift);
    drag.ghost.style.boxShadow = packGhostShadow(m.lift);
    drag.frame = requestAnimationFrame(next => packGhostFrame(drag, next));
  }
  function clearPackDropTargets() {
    document.querySelectorAll('.pack-column.is-drop-target').forEach(node => node.classList.remove('is-drop-target'));
  }
  // Drop. 'slot': the copy glides into the gap in its own column and becomes the row there.
  // 'take': it glides into the gap at the top of another column, then sinks and fades as the column
  // takes it; the gap stays open while the confirm card asks. 'home': it springs back, the gaps close.
  // `done` runs once the copy has arrived.
  function settlePackGhost(drag, mode, done) {
    drag.settled = true; cancelAnimationFrame(drag.frame);
    const ghost = drag.ghost, row = drag.element, wrap = drag.wrap;
    const finish = () => {
      // The row shows again at once, under the copy, so nothing flickers as the copy goes.
      wrap.style.transition = row.style.transition = 'none';
      wrap.classList.remove('is-lifted-out'); row.classList.remove('is-dragging'); clearPackDropTargets();
      done(); ghost.remove();
      void row.offsetWidth; wrap.style.transition = row.style.transition = '';
    };
    if (mode === 'home') clearPackShifts();
    if (packMotionOff()) { finish(); return; }
    const from = { transform: getComputedStyle(ghost).transform, boxShadow: packGhostShadow(drag.motion.lift) };
    const glide = 'cubic-bezier(.22, 1, .36, 1)';
    let animation;
    if (mode === 'home') {
      const home = row.isConnected ? row.getBoundingClientRect() : drag.box;
      animation = ghost.animate([
        from,
        { transform: packGhostTransform(drag, drag.x + home.left - drag.box.left, drag.y + home.top - drag.box.top, 0, 1), boxShadow: packGhostShadow(0) },
      ], { duration: 460, easing: 'cubic-bezier(.3, 1.22, .5, 1)', fill: 'forwards' });
    } else {
      const col = drag.rows.get(drag.slot.column), left = col.wraps[0]?.left ?? col.list.left;
      const x = left + drag.x - drag.box.left, y = packSlotTop(drag) + drag.y - drag.box.top;
      if (mode === 'slot') {
        animation = ghost.animate([
          from,
          { transform: packGhostTransform(drag, x, y, 0, 1), boxShadow: packGhostShadow(0) },
        ], { duration: 320, easing: glide, fill: 'forwards' });
      } else {
        const node = document.querySelector(`.pack-column[data-column="${CSS.escape(drag.slot.column)}"]`);
        animation = ghost.animate([
          { ...from, opacity: 1, easing: glide },
          { transform: packGhostTransform(drag, x, y, 0, 1.01), boxShadow: packGhostShadow(.4), opacity: 1, offset: .62, easing: 'cubic-bezier(.4, 0, .7, .4)' },
          { transform: packGhostTransform(drag, x, y + 3, 0, .97), boxShadow: packGhostShadow(0), opacity: 0 },
        ], { duration: 420, fill: 'forwards' });
        setTimeout(() => {
          if (!node) return;
          node.classList.remove('is-drop-received'); void node.offsetWidth; node.classList.add('is-drop-received');
          node.addEventListener('animationend', () => node.classList.remove('is-drop-received'), { once: true });
        }, 240);
      }
    }
    animation.finished.then(finish, finish);
  }
  // A row's place in its column: larger ranks sit higher. A card that has been placed keeps
  // { column, rank }; one never placed sits by when it was written down, newest first.
  function packRank(card, column) {
    const place = card.packPlace;
    return place?.column === column && Number.isFinite(place.rank) ? place.rank : Date.parse(card.createdAt || '') || 0;
  }
  // A card that has just arrived in a column goes to its top. It is only placed there, not pinned:
  // whatever arrives later goes above it, and it can be dragged anywhere. An arrival is a card whose
  // stored place names another column, or one this session saw in another column.
  function packPlaceArrivals() {
    const columns = new Map(state.cards.map(card => [card.id, packColumnOf(card)]));
    const arrived = new Set(state.cards.filter(card => {
      const column = columns.get(card.id), before = packSeen.get(card.id);
      packSeen.set(card.id, column);
      return card.packPlace ? card.packPlace.column !== column : before !== undefined && before !== column;
    }).map(card => card.id));
    if (!arrived.size) return;
    // Above whatever is on top now, even if the clock says otherwise.
    const top = new Map();
    for (const card of state.cards) if (!arrived.has(card.id)) {
      const column = columns.get(card.id);
      top.set(column, Math.max(top.get(column) ?? -Infinity, packRank(card, column)));
    }
    const cards = state.cards.map(card => {
      if (!arrived.has(card.id)) return card;
      const column = columns.get(card.id), rank = Math.max(Date.now(), (top.get(column) ?? -Infinity) + 1);
      top.set(column, rank);
      return { ...card, packPlace: { column, rank } };
    });
    state = { ...state, cards };
    save();
  }
  // Dropped at `index` of the column as shown: rank it between the rows now above and below it.
  function packReorder(card, column, index) {
    clearPackShifts();
    const every = packShown([...state.cards].reverse()).find(entry => entry.column.key === column);
    const shown = every.shown.filter(item => item.id !== card.id), above = shown[index - 1], below = shown[index];
    const rank = item => packRank(item, column);
    const updates = new Map([[card.id, !above ? Math.max(rank(below) + 1, Date.now()) : !below ? rank(above) - 60000 : (rank(above) + rank(below)) / 2]]);
    if (above && below && !(updates.get(card.id) < rank(above) && updates.get(card.id) > rank(below))) {
      // Ranks this close have run out of room between them: space the whole column out again, same order.
      const order = every.every.filter(item => item.id !== card.id);
      order.splice(order.indexOf(below), 0, card);
      const top = Date.now();
      order.forEach((item, i) => updates.set(item.id, top - i * 60000));
    }
    state = { ...state, cards: state.cards.map(item => updates.has(item.id) ? { ...item, packPlace: { column, rank: updates.get(item.id) } } : item) };
    save(); render();
  }
  // After a confirmed move the row arrives in its new column with a small settle.
  function landPackRow(id) {
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-row-wrap="${CSS.escape(id)}"] .pack-row`);
      if (!row || packMotionOff()) return;
      row.classList.add('is-landed');
      row.addEventListener('animationend', () => row.classList.remove('is-landed'), { once: true });
    });
  }
  // Focus helpers for the rewired call sites: a row, or the card a jump landed on.
  function focusPackRow(id) {
    const row = document.querySelector(`[data-row-wrap="${CSS.escape(id)}"] .pack-row`);
    if (!row) return false;
    row.scrollIntoView({ block: 'nearest' });
    row.focus({ preventScroll: true });
    return true;
  }
  function locatePackCard(id) {
    const card = state.cards.find(item => item.id === id);
    if (!card) return;
    const column = packColumnOf(card);
    packSelecting = null; packSelected.clear();
    packScope = ''; packExpanded = id;
    renderPack();
    requestAnimationFrame(() => {
      const target = document.querySelector(`[data-card-id="${CSS.escape(id)}"]`) || document.querySelector(`[data-row-wrap="${CSS.escape(id)}"] .pack-row`);
      if (!target) return;
      target.scrollIntoView({ block: 'nearest' });
      if (target.classList.contains('pack-row')) target.focus({ preventScroll: true });
      else target.querySelector('button')?.focus({ preventScroll: true });
      target.classList.remove('is-flash'); void target.offsetWidth; target.classList.add('is-flash');
    });
  }
  // A row opens in place into its card; a second click closes it. One row at a time, so the
  // column keeps its place while a card is read.
  function closePackRow(id) {
    packExpanded=null;renderPack();
    document.querySelector(`[data-row-wrap="${CSS.escape(id)}"] .pack-row`)?.focus({preventScroll:true});
  }
  function togglePackRow(id) {
    packExpanded=packExpanded===id?null:id;
    packSelecting=null;
    renderPack();
    document.querySelector(`[data-row-wrap="${CSS.escape(id)}"] .pack-row`)?.focus({preventScroll:true});
  }
  function openBulkDelete() {
    const preview=C.deletionPreview(state,[...packSelected]);
    if(!preview.cards)return;
    bulkDeleteIds=[...packSelected];bulkDeleteShown=preview;
    $('bulkDeleteTitle').textContent=`删除 ${preview.cards} 张卡片？`;
    $('bulkDeleteText').textContent=preview.tasks?`其中 ${preview.tasks} 张已加入日程，对应的 ${preview.tasks} 个日程事项会一并移除。`:'这些卡片都还没有加入日程，不会影响日程表。';
    $('confirmBulkDelete').textContent=`删除 ${preview.cards} 张`;
    showModal('bulkDeleteModal');
  }
  function confirmBulkDelete() {
    const ids=bulkDeleteIds,shown=bulkDeleteShown;bulkDeleteIds=[];bulkDeleteShown=null;
    closeModal('bulkDeleteModal');
    // A sync may have changed the selection while the dialog was open: only delete what was confirmed.
    const current=C.deletionPreview(state,ids);
    if(current.cards && (current.cards!==shown?.cards || current.tasks!==shown?.tasks)){openBulkDelete();toast('选中的卡片刚刚有变化，请按新的数量再确认一次。');return;}
    const limitError=C.deletionCapacityError(state,ids);
    if(limitError){toast(limitError);return {error:limitError};}
    const next=C.deleteCards(state,ids);
    if(next===state){toast('选中的卡片已不在卡包里。');return;}
    const removed=C.deletedEntries(next.deletionUndo),tasks=removed.filter(entry=>entry.task).length;
    state=next;closedDeletion=null;packSelecting=null;packSelected.clear();
    const persisted=save();render();
    if(persisted)$('undoCardDelete').focus({preventScroll:true});
  }
  function restoreDeletedCard() {
    const entries=C.deletedEntries(state.deletionUndo),id=entries[0]?.card?.id;
    if(!id)return;
    const restored=C.restoreDeletedCard(state);
    if(restored===state){toast(entries.length>1?'其中有记录已发生变化，暂时无法撤销删除。':'这条记录已发生变化，暂时无法撤销删除。');return;}
    state=restored;
    const card=state.cards.find(c=>c.id===id), column=card?packColumnOf(card):null;
    // The restored card is 未开始 or 待确认 again: show that column's whole range and open the row.
    packSelecting=null;packSelected.clear();
    if(column){packScope='';packExpanded=id;}
    const persisted=save();render();
    focusPackRow(id) || document.querySelector('.nav-item.is-active')?.focus({preventScroll:true});
    if(persisted)toast(entries.length>1?`已撤销删除，${entries.length} 张卡片已恢复。`:'已撤销删除，卡片已恢复。');
  }
  function render() {
    if(!selectedTaskId)extraSelected.clear();
    else for(const id of extraSelected)if(!state.tasks.some(task=>task.id===id && Calendar.covers(task,selectedDate)))extraSelected.delete(id);
    const accountMount=$('globalAccountMount'),syncMount=$('globalSyncMount');
    // In the wide layout the account and sync mounts sit beside the scrolling column, not in it:
    // the Mac app's native overflow scroller clips pinned children drawn outside its box.
    const accountTarget=view==='home'?document.querySelector(workspaceWide()?'.home-layout':'.home-global'):$('packAccountMount');
    if(accountMount && syncMount && accountTarget) {
      // Re-inserting mounts that are already in place would relayout the header on every render.
      if(view==='home'){if(accountTarget.firstElementChild!==accountMount || accountMount.nextElementSibling!==syncMount)accountTarget.prepend(accountMount,syncMount);}
      else if(accountTarget.lastElementChild!==syncMount || syncMount.previousElementSibling!==accountMount)accountTarget.append(accountMount,syncMount);
    }
    document.documentElement.dataset.view=view;
    $('homeTimelineTitle').textContent='时间线';
    $('locateTime').textContent='回到当前';
    $('viewDate').value=selectedDate;
    document.querySelector('.schedule-toolbar .range-switch').hidden=view!=='home';
    const [previousLabel,nextLabel]={day:['前一天','后一天'],week:['上一周','下一周'],month:['上个月','下个月']}[rangeMode];
    $('prevDay').setAttribute('aria-label',previousLabel);$('nextDay').setAttribute('aria-label',nextLabel);
    $('pendingBadge').textContent=state.cards.filter(c=>c.formalWriteStatus==='pending_confirmation').length;
    $('pendingBadge').hidden=$('pendingBadge').textContent==='0';
    renderHome(); renderPack(); renderNotices(); renderTimeline();renderOverview();renderPackDate();placeRangeCard();publishDesktopProgress();scheduleTimelineFit();maybePromptReminders();notifyHost();
  }
  function navigate(next) {
    closeDateCalendar();
    resetRepeatMenu();
    if(!['home','pack'].includes(next))return;
    if(next===view) return;
    
    overdueReturn=null;
    view=next;
    if(view!=='pack'){packSelecting=null;packSelected.clear();}
    document.querySelectorAll('.view').forEach(el=>el.classList.toggle('is-active',el.dataset.view===view));
    document.querySelectorAll('.nav-item').forEach(el=>{el.classList.toggle('is-active',el.dataset.nav===view); if(el.dataset.nav===view) el.setAttribute('aria-current','page'); else el.removeAttribute('aria-current');});
    render(); window.scrollTo({top:0});
    if(view==='home') requestAnimationFrame(()=>scrollTimeline());
    if(view==='pack') playPackEntrance();
  }
  // Opening the library plays its entrance once: the panel rises, then the columns' heads, rules and rows come in order
  // (CSS #packView.is-entering). The class goes when it is done, so clock ticks and syncs never replay it.
  let packEntranceTimer=0;
  function playPackEntrance() {
    const host=$('packView');
    clearTimeout(packEntranceTimer);host.classList.remove('is-entering');
    if(!workspaceWide() || matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    host.querySelectorAll('.pack-column').forEach((column,c)=>{
      column.style.setProperty('--c',c);
      // Top to bottom, a few rows at a time: anything past the first screenful arrives with the last of them.
      column.querySelectorAll('.pack-row-wrap, .pack-column-empty').forEach((row,i)=>row.style.setProperty('--i',Math.min(i,12)));
    });
    void host.offsetWidth;
    host.classList.add('is-entering');
    packEntranceTimer=setTimeout(()=>host.classList.remove('is-entering'),1700);
  }
  // The week scrolls only as far as it must: sideways until the day in focus is whole beside the ruler, and down to the selected
  // event. A week newly on show starts a few hours before now (this week) or just before its first timed item, else at 08:00.
  function scrollWeek() {
    const host=$('calendarOverview'), board=host.querySelector('.week-timetable');if(!board)return;
    const view=host.getBoundingClientRect(), ruler=board.querySelector('.wt-ruler').getBoundingClientRect(), top=board.querySelector('.wt-top').getBoundingClientRect();
    const day=board.querySelector(`.week-hit[data-calendar-date="${selectedDate}"]`)?.getBoundingClientRect();
    if(day && (day.left<ruler.right-0.5 || day.right>view.right+0.5))host.scrollLeft+=day.left-ruler.right;
    const range=Calendar.range(selectedDate,'week'), card=selectedTaskId && board.querySelector(`.wt-card[data-id="${CSS.escape(selectedTaskId)}"]`)?.getBoundingClientRect();
    if(card){if(card.top<top.bottom || card.bottom>view.bottom)host.scrollTop+=card.top-top.bottom-12*unitPx();}
    else if(weekScrolledFor!==range.start){
      const timed=rangeTasks(range).filter(t=>t.start!==null && !Calendar.isMultiDay(t)).map(t=>t.start);
      const anchor=range.dates.includes(C.dateKey())?nowMinutes()-180:timed.length?Math.min(...timed)-60:480;
      host.scrollTop=Math.max(0,anchor)*WEEK_HOUR/60*unitPx();
    }
    weekScrolledFor=range.start;
    coverWeekPanes();
    // The floating card follows at once: it must not stay faded out for an event that has just been brought into view.
    placeRangeCard();
  }
  // The week's header and ruler have no colour of their own (the Mac window is see-through), so the days and hours that have scrolled
  // under them are masked away instead: how far, in px, goes on the scroller so a redrawn board keeps it (frontend-refresh.css).
  function coverWeekPanes() {
    const host=$('calendarOverview'), board=host.querySelector('.week-timetable');if(!board)return;
    const days=board.querySelector('.wt-days').getBoundingClientRect();
    host.style.setProperty('--wt-sx',`${Math.max(0,board.querySelector('.wt-ruler').getBoundingClientRect().right-days.left)}px`);
    host.style.setProperty('--wt-sy',`${Math.max(0,board.querySelector('.wt-top').getBoundingClientRect().bottom-days.top)}px`);
  }
  function scrollTimeline() {
    if(rangeMode==='week'){scrollWeek();return;}
    if(rangeMode!=='day'){
      const cell=$('calendarOverview').querySelector(`[data-month-date="${selectedDate}"]`);
      if(cell){const host=$('calendarOverview'),bounds=host.getBoundingClientRect(),rect=cell.getBoundingClientRect();host.scrollLeft+=rect.left-bounds.left-12;}
      return;
    }
    const tasks=dayTasks().filter(t=>t.start!==null);
    const anchor=selectedDate===C.dateKey()?nowMinutes():tasks[0]?.start??480;
    const scroller=$('timelineScroll'), recap=$('dayRecap');
    scroller.scrollTop=Math.max(0,(anchor-(workspaceWide()?210:60))*minutePx());
    // On a past day the recap card sits above the first event: bigger type or a tighter scale make it taller than the lead-in.
    if(!recap.hidden){
      const top=recap.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop;
      scroller.scrollTop=Math.max(0,Math.min(scroller.scrollTop,top-8*unitPx()));
    }
  }
  // One Figma pixel of the wide workspace, in CSS pixels.
  function unitPx() {
    const probe=document.createElement('div');probe.style.cssText='position:absolute;visibility:hidden;width:calc(100 * var(--u))';
    document.body.append(probe);const value=probe.getBoundingClientRect().width/100;probe.remove();return value||1;
  }
  function showModal(id) {
    resetRepeatMenu(true);
    previousFocus=document.activeElement;
    $(id).classList.add('is-open'); $(id).setAttribute('aria-hidden','false');
    document.querySelector('.app-shell').inert=true; $('noticeStack').inert=true; document.body.style.overflow='hidden';
    requestAnimationFrame(()=>$(id).querySelector('textarea,input,button')?.focus());
  }
  function closeModal(id, discardInvalid=false) {
    resetRepeatMenu(true);
    if(id==='dropModal')clearPackShifts();
    $(id).classList.remove('is-open'); $(id).setAttribute('aria-hidden','true');
    document.querySelector('.app-shell').inert=false; $('noticeStack').inert=false; document.body.style.overflow='';
    if(previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
    else document.querySelector('.nav-item.is-active')?.focus({preventScroll:true});
    if(id==='reminderPromptModal')answerReminderPrompt(false);
    return true;
  }
  function openCapture(mode='text', prefill) {
    stopChatSpeech(true);
    captureMode=mode;
    if(prefill!==undefined)$('captureText').value=prefill;
    else {
      captureReplacing=null;
      try {const saved=JSON.parse(storage.getItem(DRAFT)||'null'); $('captureText').value=saved?.[mode]||'';} catch { $('captureText').value=''; }
    }
    setCaptureMode(mode,false); showModal('captureModal');
    if(desktopCapture && mode==='text')requestAnimationFrame(()=>$('captureText').focus());
    if(prefill!==undefined)requestAnimationFrame(()=>{const box=$('captureText');box.focus();box.setSelectionRange(box.value.length,box.value.length);});
  }
  function storeCaptureDraft() {
    // Re-adding an overdue event must not overwrite the user's own unsent draft.
    if(captureReplacing)return true;
    try {
      const raw=storage.getItem(DRAFT);let draft={};
      try {const parsed=JSON.parse(raw||'{}');if(parsed && typeof parsed==='object' && !Array.isArray(parsed))draft=parsed;} catch {}
      draft[captureMode]=$('captureText').value;storage.setItem(DRAFT,JSON.stringify(draft));return true;
    } catch {toast('草稿暂未保存，请保留输入并稍后重试。');return false;}
  }
  function setCaptureMode(mode, stash=true) {
    if(stash) {storeCaptureDraft(); stopRecognition(); if(!captureReplacing)try {const d=JSON.parse(storage.getItem(DRAFT)||'{}');$('captureText').value=d[mode]||'';} catch {$('captureText').value='';}}
    captureMode=mode;
    document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode));
    $('voiceControls').hidden=mode!=='voice';
    $('captureTitle').textContent=captureReplacing?'重新安排这件事':mode==='text'?'记下一件事':'说出要安排的事';
    $('captureStatus').textContent=captureReplacing?'改好后提交；确认加入日程后，会替换原来的逾期事件。':'先保存原文，再由 AI 整理；核对并确认后才加入日程。';
    $('captureText').placeholder=mode==='voice'?'转写内容会出现在这里，也可以手动补充。':'例如：明天下午三点和同事开方案会，一小时';
    const speech=desktop || window.SpeechRecognition||window.webkitSpeechRecognition;
    $('voiceHint').textContent=desktop?'点击开始说，Mac 会请求麦克风与语音识别权限；识别可能使用系统在线服务。':speech?'点击开始说，转写内容可以修改；语音识别可能使用浏览器在线服务。':'当前浏览器不支持语音识别。可填写转写内容，试用语音待确认流程。';
    $('recordButton').disabled=!speech;
  }
  function stopRecognition() {
    // The chat bar's dictation is not the capture sheet's to cancel.
    voiceSession++; if(desktop && !chatSpeech.session)desktop.send({action:'cancelSpeech'}).catch(()=>{}); if(recognition) {recognition.onresult=null; recognition.onerror=null; recognition.onend=null; try{recognition.abort();}catch{} recognition=null;}
    recording=false; $('recordButtonLabel').textContent='点击开始说'; $('recordButton').classList.remove('is-recording');
  }
  function closeCapture() {
    storeCaptureDraft(); stopRecognition(); captureReplacing=null;
    if(desktopCapture)desktop.send({action:'hideWindow'}).catch(()=>toast('窗口暂时无法收起，草稿仍保留在这里。'));
    else closeModal('captureModal');
  }
  function startRecording() {
    stopChatSpeech(true);
    if(desktop) {
      if(recording){desktop.send({action:'stopSpeech'});return;}
      nativeSpeechPrefix=$('captureText').value.trim();
      const session=++voiceSession;recording=true;
      $('recordButtonLabel').textContent='正在准备 · 点击结束';$('recordButton').classList.add('is-recording');
      desktop.send({action:'startSpeech',session}).then(result=>{
        if(!result?.ok && session===voiceSession){recording=false;$('recordButtonLabel').textContent='点击开始说';$('recordButton').classList.remove('is-recording');$('voiceHint').textContent=result?.error||'暂时无法开始录音，可先输入文字。';}
      }).catch(()=>{if(session===voiceSession){stopRecognition();$('voiceHint').textContent='暂时无法开始录音，可先输入文字。';}});
      return;
    }
    if(recording){recognition?.stop(); return;}
    const Speech=window.SpeechRecognition||window.webkitSpeechRecognition; if(!Speech) return;
    const session=++voiceSession; recognition=new Speech(); recognition.lang='zh-CN'; recognition.continuous=true; recognition.interimResults=true;
    const prefix=$('captureText').value.trim();
    recognition.onresult=e=>{if(session!==voiceSession)return;const text=Array.from(e.results).map(r=>r[0].transcript).join('');$('captureText').value=(prefix?prefix+'，':'')+text;storeCaptureDraft();};
    recognition.onerror=e=>{if(session!==voiceSession)return;$('voiceHint').textContent=e.error==='not-allowed'?'麦克风未获允许。可在浏览器中开启权限，或在下方填写转写内容。':'暂时没能识别语音。可以重试，或填写转写内容。';};
    recognition.onend=()=>{if(session!==voiceSession)return;recording=false;$('recordButtonLabel').textContent='继续说';$('recordButton').classList.remove('is-recording');storeCaptureDraft();};
    try{recognition.start();recording=true;$('recordButtonLabel').textContent='正在听 · 点击结束';$('recordButton').classList.add('is-recording');}
    catch{$('voiceHint').textContent='暂时无法打开麦克风，可填写转写内容后确认。';stopRecognition();}
  }
  async function capture() {
    if($('confirmCapture').disabled)return;
    const raw=$('captureText').value;
    if(!raw.trim()){ $('captureStatus').textContent='先写下一件事，再确认吧。';$('captureText').focus();return; }
    stopRecognition();
    if(!captureSubmission || captureSubmission.scope!==progressScope || captureSubmission.raw!==raw || captureSubmission.mode!==captureMode) {
      captureSubmission={scope:progressScope,raw,mode:captureMode,id:globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`};
    }
    const requestId=captureSubmission.id;
    $('confirmCapture').disabled=true;
    try {
      const result=AI.captureDrafts(state,raw,captureMode,new Date(),requestId);
      result.card.aiStatus='pending';
      const replacing=captureReplacing && state.tasks.some(task=>task.id===captureReplacing.taskId) ? captureReplacing.taskId : null;
      if(replacing)result.card.replacesTaskId=replacing;
      result.card.aiTimezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
      const submittedScope=progressScope; state=result.state;
      state.timelineUndo=null; state.timelineUndoCards=null; state.timelineUndoCreated=null; const persisted=save();
      if (!persisted) {render();return;}
      if(desktop && !(await desktop.flush({retry:true}))) {render();return;}
      if(submittedScope!==progressScope)return;
      const consumedInput=$('captureText').value===raw && captureMode===result.card.inputMethod;
      captureSubmission=null;
      // Native persistence is async: do not clear text entered while this submission saved.
      if(consumedInput){$('captureText').value='';storeCaptureDraft();captureReplacing=null;closeModal('captureModal');}
      packSelecting=null;packSelected.clear();packScope='';packExpanded=result.card.id;
      navigate('pack'); render();
      if(consumedInput)requestAnimationFrame(()=>focusPackRow(result.card.id));
      if(desktopCapture && consumedInput){desktopCapture=false;document.documentElement.classList.remove('desktop-capture');await desktop.send({action:'showDiary',view:'pack'});}
      if(desktop)await desktop.flush();
      if(submittedScope===progressScope) {
        if(persisted && savedLocally)toast(replacing?'已收进记事包；确认加入日程后，会替换原来的逾期事件。':'原文已收好，整理后由你确认加入日程。');
        void organizeCard(result.card.id);
      }
    } catch {toast('桌面连接暂时中断，请检查卡包和保存状态。');}
    finally {$('confirmCapture').disabled=false;}
  }
  async function organizeCard(id) {
    const scope=progressScope, key=scope+':'+id;
    const source=state.cards.find(c=>c.id===id);
    if(!source || source.formalWriteStatus!=='pending_confirmation' || source.aiStatus==='ready' || aiRequests.has(key))return;
    if(state.cards.some(card=>card.aiGroup===id && card.formalWriteStatus!=='pending_confirmation'))return;
    source.aiStatus='pending';delete source.aiError;
    const expected=AI.fingerprint(source);
    const expectedGroup=AI.groupFingerprint(state,id);
    aiRequests.set(key,expected);
    const stillCurrent=()=>scope===progressScope && state.cards.some(c=>c.id===id && AI.fingerprint(c)===expected) && AI.groupFingerprint(state,id)===expectedGroup;
    let sourceSaved=false;
    try {
      if(!save() || desktop && !(await desktop.flush()))throw Error('请先重试本机保存，再使用 AI 整理。');
      sourceSaved=true;
      if(!stillCurrent())return;
      renderPack();
      if(!cloudController)throw Error('请先登录 ATA，再使用 AI 整理；原文仍保留在卡包。');
      // New-event capture and chat edits share the single chat-intent contract. The
      // original capture timestamp is retained so relative times are interpreted from
      // when the user actually spoke, even if the model call happens later.
      const response=await chatAskModel(source.rawInput, {
        method: source.inputMethod,
        entry: 'capture',
        capturedAt: source.createdAt,
        timeZone: source.aiTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone
      });
      if (!response || response.intent !== 'create' || !Array.isArray(response.drafts)) {
        throw Error('AI 整理未完成，原文已保留，请重试或手动核对。');
      }
      if(!stillCurrent())return;
      const updated=AI.applyResult(state,id,expected,response,{expectedGroup});
      if(updated!==state) {state=updated;save();if(desktop)await desktop.flush();}
    } catch(error) {
      if(stillCurrent()) {
        const card=state.cards.find(c=>c.id===id);
        let fallback=null;
        if(sourceSaved) {
          try { fallback=C.parseDrafts(card.rawInput, card.inputMethod, new Date(card.createdAt)); } catch {}
        }
        if (Array.isArray(fallback) && fallback.length) {
          try {
            const updated=AI.applyResult(state,id,expected,{drafts:fallback},{expectedGroup});
            if(updated!==state) {
              state=updated;
              for (const item of state.cards.filter(c=>c.id===id || c.aiGroup===id)) {
                item.aiStatus='fallback';
                item.aiNotes=[`云端 AI 暂不可用，已用本地规则整理：${error.message || '请求失败。'}`,item.aiNotes].filter(Boolean).join(' ');
                delete item.aiError;
              }
              const queued=save();
              const saved=queued && (!desktop || await desktop.flush());
              if(!saved) {
                for (const item of state.cards.filter(c=>c.id===id || c.aiGroup===id)) {
                  item.aiNotes += ' 本机尚未保存，请点击“重试保存”。';
                }
              }
              return;
            }
          } catch {}
        }
        card.aiStatus='error';card.aiError=error.message || 'AI 整理失败，原文已保留。';save();
      }
    } finally {
      aiRequests.delete(key);
      if(scope===progressScope)render();
    }
  }
  function progressPatch(task, patch) {
    if(!patch || typeof patch!=='object' || Array.isArray(patch))return;
    // What the event card edits in place: the name, the day, the time and length, the category. The notebook checks each.
    const allowed=Object.fromEntries(Object.entries(patch).filter(([key])=>['title','date','start','duration','category'].includes(key)));
    if(typeof allowed.title==='string')allowed.title=allowed.title.trim();
    if('duration' in allowed && allowed.duration!==task.duration)allowed.durationEstimated=false;
    const result=C.updateTask(state,task.id,allowed);
    if(result.error){desktopProgressMessage(result.error);return;}
    if(!result.changed)return;
    state=result.state;save();render();
  }
  const progressOperations=new Map([
    ['complete',task=>taskAction('complete',task.id)],
    ['reopen',task=>taskAction('reopen',task.id)],
    // 延期: the event runs fifteen minutes longer; the notebook refuses to pass 24:00.
    ['extend',task=>progressPatch(task,{duration:task.duration+15})],
    ['patch',(task,message)=>progressPatch(task,message.patch)],
    // 撤销: takes back the notebook's last change, but only when it was to this event (the card's return button, ⌘Z).
    ['undo',task=>{if(progressUndoable(task))undoTimeline();}]
  ]);
  // Turns one pending draft into a formal task. Nothing else ever does: edits, refreshes and
  // imports leave drafts pending. Returns the new task, or null when the draft is gone.
  function confirmDraft(id) {
    const card=state.cards.find(c=>c.id===id);
    if(!card || card.formalWriteStatus!=='pending_confirmation')return null;
    const replaced=card.replacesTaskId;
    state=C.confirmCard(state,id);state.timelineUndo=null;state.timelineUndoCards=null;state.timelineUndoCreated=null;
    const removed=!!replaced && !state.tasks.some(task=>task.id===replaced);
    const persisted=save();render();
    const task=state.tasks.find(task=>task.cardId===id)||null;
    const added=task?.durationEstimated?(task.start===null?'已加入待安排；未指定时长暂按30分钟，可随时调整。':'已加入日程；未指定时长暂按30分钟，可随时调整。'):removed?'已加入日程。':'确认好了，已加入日程。';
    if(persisted)toast(removed?`${added}原来的逾期事件已移除，可点“撤销删除”恢复。`:added);
    // 重新回日程表 ends on the schedule: the day the new event landed on, with it selected.
    if(replaced && task && persisted)locateTask(task.id);
    return clone(task);
  }
  function undoTimeline() {
    if(!state.timelineUndo)return false;
    const previous=state, next=C.undoTaskChange(state);
    if(next===previous){toast('次日续段已有新修改，这次顺延不能整组撤销。');return false;}
    state=next;
    const persisted=save();render();if(persisted)toast('已撤销上一次调整。');
    return true;
  }
  function taskAction(action,id) {
    const task=state.tasks.find(t=>t.id===id);if(!task)return;
    const patch={};
    if(action==='complete')patch.status='completed';
    if(action==='reopen')patch.status='planned';
    if(action==='start')patch.status='in_progress';
    if(action==='unschedule'){patch.start=null;patch.status='planned';}
    if(action==='delay'){
      const shifted=(task.start??nowMinutes())+30;
      if(shifted+task.duration>1440){patch.date=C.addDays(task.date,1);patch.start=shifted>=1440?shifted-1440:0;}else patch.start=shifted;
      patch.status='postponed';
    }
    const result=C.updateTask(state,id,patch);
    if(result.error){toast(result.error);return;}
    state=result.state;
    const persisted=!result.changed || save();
    render();if(persisted && savedLocally)toast(action==='complete'?'完成一件小事，真好。':'已自动保存。');
  }
  function demo() {
    if(state.cards.some(c=>c.demo)){toast('示例已经在日程本里了。');return;}
    const sample=C.createDemoState(new Date());sample.cards.forEach(c=>c.demo=true);sample.tasks.forEach(t=>t.demo=true);
    // Remap demo identifiers to allow loading and removing examples without touching personal records.
    const suffix='-demo-'+Date.now(), cardIds=new Map(sample.cards.map(c=>[c.id,c.id+suffix])), taskIds=new Map(sample.tasks.map(t=>[t.id,t.id+suffix]));
    sample.cards.forEach(c=>{c.id=cardIds.get(c.id);if(c.taskId)c.taskId=taskIds.get(c.taskId);});sample.tasks.forEach(t=>{t.id=taskIds.get(t.id);t.cardId=cardIds.get(t.cardId);});
    state.cards.push(...sample.cards);state.tasks.push(...sample.tasks);state.timelineUndo=null;state.timelineUndoCards=null;state.timelineUndoCreated=null;const persisted=save();
    selectedDate=C.dateKey();render();if(persisted)toast('已放入示例，可在设置里移除。');
  }
  let drag=null;
  // A moved block or dragged edge jumps from one 5-minute slot to the next, with a haptic
  // tick on each; after release the re-rendered block glides onto its slot.
  // 单件事件占两列宽: while a card is dragged or resized, every card's width follows the overlaps the
  // new time would make (columns settle on drop). Cards touched here are re-rendered once the drag ends.
  function previewSpans() {
    if(!drag || drag.untimed || !timelineLayout || C.isPoint(drag.candidate))return;
    const {start,duration}=drag.candidate;
    const items=timelineLayout.items.map(item=>item.id===drag.id?{...item,start,duration}:{...item});
    const lone=C.loneTasks(items);
    drag.spans=drag.spans||new Map(timelineLayout.items.map(item=>[item.id,item.span]));
    drag.spanned=drag.spanned||new Set();
    for(const item of items) {
      const span=C.columnSpan(lone.has(item),item.column,timelineLayout.columnCount);
      if(drag.spans.get(item.id)===span)continue;
      drag.spans.set(item.id,span);
      const element=item.id===drag.id?drag.element:(item.draft?$('timelineDrafts').querySelector(`[data-draft-id="${CSS.escape(item.id)}"]`):$('timelineTasks').querySelector(`[data-task-id="${CSS.escape(item.id)}"]`));
      if(!element)continue;
      element.style.setProperty('--span',span);drag.spanned.add(element);
    }
  }
  function stopDrag() {
    const active=drag;if(!active)return null;
    drag=null;cancelAnimationFrame(active.autoScroll);
    active.spanned?.forEach(element=>renderedHTML.delete(element));
    active.element.classList.remove('is-dragging');renderedHTML.delete(active.element);active.marker?.remove();delete document.documentElement.dataset.timelineDrag;$('unscheduledDrop').classList.remove('is-drop-target');
    return active;
  }
  function beginDrag(event) {
    if(rangeMode==='week' && view==='home'){beginWeekDrag(event);return;}
    const block=event.target.closest('[data-task-id],[data-draft-id]');
    if(!block || view!=='home' || event.button!==0)return;
    if(event.pointerType==='touch' && block.hasAttribute('data-untimed'))return;
    if(drag)return;
    const draftId=block.dataset.draftId;
    const draftCard=draftId && state.cards.find(card=>card.id===draftId && card.formalWriteStatus==='pending_confirmation');
    // A draft is moved like a task but written back to its pending card, never to a task.
    const task=draftCard?{id:draftCard.id,...draftCard.fields}:state.tasks.find(t=>t.id===block.dataset.taskId);if(!task)return;
    const scroller=$('timelineScroll');
    drag={id:task.id,draft:!!draftCard,element:block,original:clone(task),candidate:clone(task),x:event.clientX,y:event.clientY,clientX:event.clientX,clientY:event.clientY,scroll:scroller.scrollTop,scrollLeft:scroller.scrollLeft,moving:false,resize:event.target.closest('[data-resize]')?.dataset.resize||null,untimed:block.hasAttribute('data-untimed'),pointer:event.pointerId,autoScroll:0,scrollTime:0,scrollBy:{x:0,y:0}};
    block.setPointerCapture(event.pointerId);
  }
  function moveDrag(event) {
    if(!drag || drag.pointer!==event.pointerId)return;
    if(!drag.moving && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<6)return;
    event.preventDefault();
    if(!drag.moving){
      drag.moving=true;drag.element.classList.add('is-dragging');
      document.documentElement.dataset.timelineDrag=drag.resize?'resize':'move';getSelection()?.removeAllRanges();
    }
    drag.clientX=event.clientX;drag.clientY=event.clientY;
    updateDrag();
  }
  function updateDrag() {
    if(drag.week){updateWeekDrag();return;}
    const {clientX,clientY,original}=drag, dx=clientX-drag.x, task=drag.candidate, snap=minutes=>Math.round(minutes/5)*5;
    const scrollerEl=$('timelineScroll'), grid=$('dayGrid').getBoundingClientRect(), scroller=scrollerEl.getBoundingClientRect(), dropRect=$('unscheduledDrop').getBoundingClientRect(), px=grid.height/1440;
    drag.overUntimed=!drag.draft && clientY>=dropRect.top && clientY<=dropRect.bottom && clientX>=dropRect.left && clientX<=dropRect.right;
    drag.overTimeline=clientY>=Math.max(grid.top,scroller.top) && clientY<=Math.min(grid.bottom,scroller.bottom) && clientX>=Math.max(grid.left,scroller.left) && clientX<=Math.min(grid.right,scroller.right);
    $('unscheduledDrop').classList.toggle('is-drop-target',drag.overUntimed);
    const dy=(clientY-drag.y+scrollerEl.scrollTop-drag.scroll)/px, end=original.start+original.duration;
    let start=original.start, duration=original.duration;
    if(drag.resize==='top'){start=Math.max(0,Math.min(end-5,original.start+dy));task.start=Math.max(0,Math.min(end-5,snap(start)));task.duration=end-task.start;}
    else if(drag.resize){duration=Math.max(5,Math.min(1440-original.start,original.duration+dy));task.duration=Math.max(5,Math.min(1440-task.start,snap(duration)));}
    else if(drag.untimed)task.start=Math.max(0,Math.min(1440-task.duration,snap((clientY-grid.top)/px)));
    else {start=Math.max(0,Math.min(1440-original.duration,original.start+dy));task.start=Math.max(0,Math.min(1440-task.duration,snap(start)));}
    // Trackpad tick in the Mac app (no-op on a mouse) on every new slot; phones that support it buzz briefly.
    const slot=`${task.start}/${task.duration}`;
    if(!drag.untimed && slot!==(drag.slot??`${original.start}/${original.duration}`)){drag.slot=slot;if(desktop)desktop.send({action:'haptic'}).catch(()=>{});else navigator.vibrate?.(8);}
    const columns=Number($('timelineContent').dataset.columns)||1;
    if(!drag.resize && !C.isPoint(task) && (Math.abs(dx)>35 || drag.untimed)) {
      // Wide columns are fixed 116u cards 10u apart, starting 15u into the grid; narrow ones share the width evenly.
      const unit=Math.min(innerWidth,1512)/1069, column=workspaceWide()?Math.floor((clientX-grid.left-15*unit)/(126*unit)):Math.floor((clientX-grid.left)/grid.width*columns);
      task.lane=Math.max(1,Math.min(columns,column+1));
    }
    if(!drag.untimed){
      const style=drag.element.style, time=drag.element.querySelector('.task-time, .tp-time'), length=drag.element.querySelector('.evc__dur'), tip=drag.element.querySelector('.evc__tip');
      // The end being dragged reads “···” in the card; the bubble shows the time it will land on.
      const label=C.isPoint(task)?EC.clock(task.start):EC.timeText(task.start,task.start+task.duration,drag.resize);
      if(drag.resize){style.top=`${task.start*px}px`;style.height=`${task.duration*px}px`;drag.element.dataset.drag=drag.resize;}
      else style.transform=`translate3d(${dx+scrollerEl.scrollLeft-drag.scrollLeft}px,${(task.start-original.start)*px}px,0)`;
      if(time && time.textContent!==label)time.textContent=label;
      if(length){const text=EC.durationText(task.duration,drag.resize);if(length.textContent!==text)length.textContent=text;}
      if(tip && drag.resize){const text=EC.clock(drag.resize==='top'?task.start:task.start+task.duration);if(tip.textContent!==text)tip.textContent=text;}
    }
    previewSpans();
    const preference=C.preferredColumn(task.lane);
    const feedback=drag.overUntimed?'松开后放入“未定时间”':`预览：${C.isPoint(task)?C.pointLabel(task):`${C.formatTime(task.start)}–${C.formatTime(task.start+task.duration)}`} · ${drag.draft?'草稿，确认前不会进入日程':preference?'偏好第 '+preference+' 列，重叠时自动避让':'自动安排并行列'}`;
    if($('timelineFeedback').textContent!==feedback)$('timelineFeedback').textContent=feedback;
    // Keep scrolling while the pointer rests near an edge, faster closer to it.
    const speed=(distance,zone)=>Math.round(3+9*Math.min(1,Math.max(0,1-distance/zone)));
    drag.scrollBy={x:0,y:0};
    if(!drag.overUntimed && clientX>=scroller.left && clientX<=scroller.right){
      if(clientY>scroller.bottom-35)drag.scrollBy.y=speed(scroller.bottom-clientY,35);
      else if(clientY<scroller.top+35)drag.scrollBy.y=-speed(clientY-scroller.top,35);
    }
    if(!drag.resize && !drag.overUntimed && clientY>=scroller.top && clientY<=scroller.bottom){
      if(clientX>scroller.right-35)drag.scrollBy.x=speed(scroller.right-clientX,35);
      else if(clientX<scroller.left+75)drag.scrollBy.x=-speed(clientX-scroller.left,75);
    }
    if(!drag.scrollBy.x && !drag.scrollBy.y)drag.scrollTime=0;
    else if(!drag.autoScroll)drag.autoScroll=requestAnimationFrame(autoScrollDrag);
  }
  // Speeds are per 60 Hz frame; scale by elapsed time so 120 Hz displays match.
  // Frames can share a timestamp, so every step moves at least 1px and the
  // loop only stops once the timeline really cannot scroll further.
  function autoScrollDrag(now) {
    if(!drag)return;
    const elapsed=drag.scrollTime?now-drag.scrollTime:0, frames=elapsed>0?Math.min(3,elapsed/(1000/60)):1;
    const step=speed=>speed && Math.sign(speed)*Math.max(1,Math.round(Math.abs(speed)*frames));
    drag.autoScroll=0;drag.scrollTime=now;
    const scroller=$(drag.week?'calendarOverview':'timelineScroll'), top=scroller.scrollTop, left=scroller.scrollLeft;
    scroller.scrollTop+=step(drag.scrollBy.y);scroller.scrollLeft+=step(drag.scrollBy.x);
    if(scroller.scrollTop!==top || scroller.scrollLeft!==left)updateDrag();else drag.scrollTime=0;
  }
  // Week timetable: the day view's gesture on the week's grid. A card moves to another time, and to another day when the pointer
  // reaches that day's column; its diamonds move its start or end; an untimed item (待安排 in the left column, or the 全天 row) is
  // dropped onto a day and an hour, and anything dropped on 未定时间 loses its time. Same 5-minute slots, tick and edge scrolling.
  function beginWeekDrag(event) {
    if(drag || event.button!==0)return;
    const block=event.target.closest('#calendarOverview .wt-card:is([data-id],[data-draft-id]), #calendarOverview .wt-allday > .range-chip[data-id], #unscheduledList [data-task-id][data-untimed]');
    if(!block || event.pointerType==='touch' && !block.classList.contains('wt-card'))return;
    // An event running past midnight is drawn as two pieces but cannot be moved as one here: like the day view, which asks for it to
    // be split, the week leaves it as it is rather than squeezing it back inside one day.
    if(block.hasAttribute('data-cut-start') || block.hasAttribute('data-cut-end'))return;
    const draftCard=block.dataset.draftId && state.cards.find(card=>card.id===block.dataset.draftId && card.formalWriteStatus==='pending_confirmation');
    const task=draftCard?{id:draftCard.id,...draftCard.fields}:state.tasks.find(t=>t.id===(block.dataset.id||block.dataset.taskId));
    if(!task || Calendar.isMultiDay(task))return;
    const host=$('calendarOverview'), from=block.closest('.week-list')?.dataset.date||task.date;
    drag={week:true,id:task.id,draft:!!draftCard,element:block,original:clone(task),candidate:clone(task),from,day:from,x:event.clientX,y:event.clientY,clientX:event.clientX,clientY:event.clientY,scroll:host.scrollTop,moving:false,resize:event.target.closest('[data-resize]')?.dataset.resize||null,untimed:task.start===null,pointer:event.pointerId,autoScroll:0,scrollTime:0,scrollBy:{x:0,y:0}};
    block.setPointerCapture(event.pointerId);
  }
  function updateWeekDrag() {
    const {clientX,clientY,original}=drag, task=drag.candidate, snap=minutes=>Math.round(minutes/5)*5;
    const host=$('calendarOverview'), board=host.querySelector('.week-timetable');if(!board)return;
    const days=board.querySelector('.wt-days').getBoundingClientRect(), view=host.getBoundingClientRect(), top=board.querySelector('.wt-top').getBoundingClientRect().bottom, ruler=board.querySelector('.wt-ruler').getBoundingClientRect().right;
    const px=days.height/1440, drop=$('unscheduledDrop').getBoundingClientRect(), length=task.duration>0?task.duration:30;
    drag.overUntimed=!drag.draft && clientY>=drop.top && clientY<=drop.bottom && clientX>=drop.left && clientX<=drop.right;
    drag.overTimeline=clientX>=ruler && clientX<=view.right && clientY>=top && clientY<=view.bottom;
    $('unscheduledDrop').classList.toggle('is-drop-target',drag.overUntimed);
    // The day under the pointer; an edge being dragged stays on its own day.
    const column=day=>board.querySelector(`.week-hit[data-calendar-date="${day}"]`);
    const under=[...board.querySelectorAll('.week-hit')].find(hit=>{const r=hit.getBoundingClientRect();return clientX>=r.left && clientX<r.right;});
    if(under && !drag.resize && clientX>=ruler)drag.day=under.dataset.calendarDate;
    const dy=(clientY-drag.y+host.scrollTop-drag.scroll)/px, end=original.start+original.duration;
    if(drag.untimed){task.duration=length;task.start=Math.max(0,Math.min(1440-length,snap((clientY-days.top)/px)));}
    else if(drag.resize==='top'){task.start=Math.max(0,Math.min(end-5,snap(original.start+dy)));task.duration=end-task.start;}
    else if(drag.resize)task.duration=Math.max(5,Math.min(1440-original.start,snap(original.duration+dy)));
    else task.start=Math.max(0,Math.min(1440-original.duration,snap(original.start+dy)));
    const shift=Math.round((new Date(drag.day+'T12:00:00')-new Date(drag.from+'T12:00:00'))/86400000);
    task.date=drag.untimed?drag.day:C.addDays(original.date,shift);
    const slot=`${task.date}/${task.start}/${task.duration}`;
    if(slot!==(drag.slot??`${original.date}/${original.start}/${original.duration}`)){drag.slot=slot;if(desktop)desktop.send({action:'haptic'}).catch(()=>{});else navigator.vibrate?.(8);}
    const el=drag.element;
    if(drag.untimed){
      // The item stays in its list; a dashed box shows where it will land.
      const hit=column(drag.day);
      if(!drag.marker){drag.marker=document.createElement('span');drag.marker.className='wt-drop';drag.marker.setAttribute('aria-hidden','true');}
      if(drag.marker.parentNode!==board.querySelector('.wt-days'))board.querySelector('.wt-days').append(drag.marker);
      drag.marker.hidden=!drag.overTimeline || !hit;
      if(hit){const r=hit.getBoundingClientRect(), m=drag.marker.style;m.left=`${r.left-days.left}px`;m.width=`${r.width}px`;m.top=`${task.start*px}px`;m.height=`${task.duration*px}px`;drag.marker.textContent=`${EC.clock(task.start)}-${EC.clock(task.start+task.duration)}`;}
    } else {
      if(drag.resize){el.style.setProperty('--y',task.start);el.style.setProperty('--h',task.duration);el.dataset.drag=drag.resize;}
      else {const a=column(drag.from)?.getBoundingClientRect(), b=column(drag.day)?.getBoundingClientRect();el.style.transform=`translate3d(${a && b?b.left-a.left:0}px,${(task.start-original.start)*px}px,0)`;}
      // The end being dragged reads “···” on the card; the bubble shows the time it will land on.
      const time=el.querySelector('.wt-card__time, .range-chip-time'), dur=el.querySelector('.wt-card__dur'), tip=el.querySelector('.evc__tip');
      const label=C.isPoint(task)?EC.clock(task.start):drag.resize?EC.timeText(task.start,task.start+task.duration,drag.resize):el.offsetWidth<100*unitPx()?EC.clock(task.start):EC.timeText(task.start,task.start+task.duration);
      if(time && time.textContent!==label)time.textContent=label;
      if(dur){const text=EC.durationText(task.duration,drag.resize);if(dur.textContent!==text)dur.textContent=text;}
      if(tip && drag.resize){const text=EC.clock(drag.resize==='top'?task.start:task.start+task.duration);if(tip.textContent!==text)tip.textContent=text;}
    }
    // Keep scrolling while the pointer rests near an edge of the days, faster closer to it.
    const speed=(distance,zone)=>Math.round(3+9*Math.min(1,Math.max(0,1-distance/zone)));
    drag.scrollBy={x:0,y:0};
    if(!drag.overUntimed && clientX>=ruler && clientX<=view.right){
      if(clientY>view.bottom-35)drag.scrollBy.y=speed(view.bottom-clientY,35);
      else if(clientY<top+35 && clientY>view.top)drag.scrollBy.y=-speed(clientY-top,35);
    }
    if(!drag.resize && !drag.overUntimed && clientY>=top && clientY<=view.bottom){
      if(clientX>view.right-35)drag.scrollBy.x=speed(view.right-clientX,35);
      else if(clientX<ruler+35 && clientX>view.left)drag.scrollBy.x=-speed(clientX-ruler,35);
    }
    if(!drag.scrollBy.x && !drag.scrollBy.y)drag.scrollTime=0;
    else if(!drag.autoScroll)drag.autoScroll=requestAnimationFrame(autoScrollDrag);
  }
  function endWeekDrag(active,cancelled) {
    const task=active.candidate, from=active.untimed?null:active.element.getBoundingClientRect();
    delete active.element.dataset.drag;
    if(!cancelled && (active.overTimeline || active.overUntimed)) {
      const wasPoint=C.isPoint(active.original);
      // Dropped on 未定时间 it keeps its own day: the days crossed on the way there do not count.
      if(active.overUntimed){task.date=active.original.date;task.start=null;task.lane='single';if(wasPoint){task.duration=30;task.durationEstimated=true;}}
      if(active.resize)task.durationEstimated=false;
      // A reminder only changes its day and time; dropped into 未定时间 it is an unscheduled note again.
      const extra=wasPoint?{...(active.overUntimed?{point:null}:{}),...(!active.overUntimed?{duration:C.pointDuration(task.start)}:{})}:{};
      const result=active.draft
        ?C.updateDraft(state,task.id,{date:task.date,start:task.start,duration:task.duration,...(typeof task.durationEstimated==='boolean'?{durationEstimated:task.durationEstimated}:{}),...extra})
        :C.updateTask(state,task.id,{date:task.date,start:task.start,duration:task.duration,lane:task.lane||'single',durationEstimated:task.durationEstimated,...extra});
      if(result.error)toast(result.error+' 已恢复原来的安排。');
      else {state=result.state;if(result.changed)save();}
    }
    render();
    const landed=from && $('calendarOverview').querySelector(active.draft?`.wt-card[data-draft-id="${CSS.escape(active.id)}"]`:`.wt-card[data-id="${CSS.escape(active.id)}"]`);
    if(landed)settleBlock(active.id,from,landed);
  }
  function settleBlock(id,from,block=[...$('timelineTasks').querySelectorAll('[data-task-id]')].find(el=>el.dataset.taskId===id)) {
    if(!block || !block.animate || matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const to=block.getBoundingClientRect(), x=from.left-to.left, y=from.top-to.top;
    if(Math.max(Math.abs(x),Math.abs(y),Math.abs(from.width-to.width),Math.abs(from.height-to.height))<1)return;
    // Glass would re-blur on every frame of the glide; it returns once the block lands.
    block.classList.add('is-settling');
    const settle=block.animate([{transform:`translate(${x}px,${y}px)`,width:`${from.width}px`,height:`${from.height}px`},{transform:'translate(0,0)',width:`${to.width}px`,height:`${to.height}px`}],{duration:180,easing:'cubic-bezier(.2,.8,.2,1)'});
    settle.onfinish=settle.oncancel=()=>block.classList.remove('is-settling');
  }
  function endDrag(event,cancelled=false) {
    if(!drag || drag.pointer!==event.pointerId)return;
    const active=stopDrag(), task=active.candidate;
    if(!active.moving)return;
    suppressedClick=Date.now()+300;
    if(active.week){endWeekDrag(active,cancelled);return;}
    const from=active.untimed?null:active.element.getBoundingClientRect();
    if(!cancelled && (!active.untimed || active.overTimeline || active.overUntimed)) {
      const wasPoint=C.isPoint(active.original);
      if(active.overUntimed){task.start=null;task.lane='single';if(wasPoint){task.duration=30;task.durationEstimated=true;}}
      if(active.resize)task.durationEstimated=false;
      // A reminder only changes its time (and never its column); dropped into 未定时间 it is an unscheduled note again.
      const extra=wasPoint?{...(active.overUntimed?{point:null}:{}),...(!active.overUntimed?{duration:C.pointDuration(task.start)}:{})}:{};
      const lane=wasPoint?active.original.lane||'single':task.lane;
      const result=active.draft
        ?C.updateDraft(state,task.id,{start:task.start,duration:task.duration,...(typeof task.durationEstimated==='boolean'?{durationEstimated:task.durationEstimated}:{}),...extra})
        :C.updateTask(state,task.id,{start:task.start,duration:task.duration,lane,durationEstimated:task.durationEstimated,...extra});
      if(result.error)toast(result.error+' 已恢复原来的安排。');
      else {state=result.state;if(result.changed)save();}
    }
    render();
    if(from)settleBlock(active.id,from);
  }
  // WebKit ignores unprefixed user-select, so block native selection and
  // drag images for the whole gesture instead of flashing a text highlight.
  document.addEventListener('selectstart',event=>{if(drag || packDrag)event.preventDefault();});
  document.addEventListener('dragstart',event=>{if(drag || packDrag)event.preventDefault();});
  document.addEventListener('pointerdown',event=>{if(view==='pack')beginPackDrag(event);else beginDrag(event);});
  document.addEventListener('pointermove',event=>{if(packDrag)movePackDrag(event);else moveDrag(event);},{passive:false});
  document.addEventListener('dblclick',event=>{
    const rangeItem=rangeMode!=='day' && event.target.closest(RANGE_ITEM);
    if(rangeItem){event.preventDefault();locateTask(rangeItem.dataset.id);return;}
    const monthCell=event.target.closest('[data-month-date]');
    if(monthCell){event.preventDefault();rangeMode='day';changeDate(monthCell.dataset.monthDate);return;}
    const weekHead=rangeMode==='week' && event.target.closest('#calendarOverview .week-head[data-calendar-date]');
    if(weekHead){event.preventDefault();clearTimeout(weekHeadTimer);rangeMode='day';changeDate(weekHead.dataset.calendarDate);return;}
  });
  document.addEventListener('pointerup',e=>{if(packDrag)endPackDrag(e);else endDrag(e);});
  document.addEventListener('pointercancel',e=>{if(packDrag)endPackDrag(e,true);else endDrag(e,true);});
  document.addEventListener('click',event=>{
    if(repeatMenuTaskId && !event.target.closest('#eventRepeatSetting'))closeRepeatMenu();
    const rangeButton=event.target.closest('button[data-range]');if(rangeButton){overdueReturn=null;rangeMode=rangeButton.dataset.range;render();scrollTimeline();return;}
    const rangeItem=rangeMode!=='day' && event.target.closest(RANGE_ITEM);if(rangeItem){if(Date.now()>suppressedClick)selectInRange(rangeItem.dataset.id,event.metaKey || event.ctrlKey);return;}
    // A day of a month's multi-day card: that day comes up in the panel and the event is selected, its card beside the panel.
    const spanSlot=rangeMode==='month' && event.target.closest('#calendarOverview .span-slot[data-id]');if(spanSlot){changeDate(spanSlot.dataset.monthDate);selectTask(spanSlot.dataset.id);render();return;}
    // 「另 N 项」 in the week's 全天 row opens that day, where everything it holds is listed.
    const weekMore=event.target.closest('[data-week-more]');if(weekMore){rangeMode='day';changeDate(weekMore.dataset.weekMore);return;}
    const monthCell=event.target.closest('[data-month-date]');if(monthCell){changeDate(monthCell.dataset.monthDate);return;}
    // A week's day header picks its day a moment later, so the board is not redrawn under a double click (which opens the day).
    const weekHead=rangeMode==='week' && event.target.closest('#calendarOverview .week-head[data-calendar-date]');
    if(weekHead){clearTimeout(weekHeadTimer);const date=weekHead.dataset.calendarDate;weekHeadTimer=setTimeout(()=>{if(rangeMode==='week' && view==='home')changeDate(date);},400);return;}
    const calendarDay=event.target.closest('[data-calendar-date]');if(calendarDay){changeDate(calendarDay.dataset.calendarDate);return;}
    const nav=event.target.closest('[data-nav]');if(nav){event.preventDefault();navigate(nav.dataset.nav);return;}
    const action=event.target.closest('[data-action]');
    if(action){const {id,action:kind}=action.dataset;
      if(kind==='capture')openCapture();
      else if(kind==='dismiss-reminder'){dismissedReminders.add(action.dataset.key);renderReminders();}
      else if(kind==='close-deletion'){closedDeletion=state.deletionUndo?digest(state.deletionUndo):null;renderNotices();}
      else if(kind==='locate-reminder'){
        const task=state.tasks.find(task=>task.id===id);if(!task )return;
        overdueReturn=null;
        rangeMode='day';selectedDate=task.date;navigate('home');if(workspaceWide())selectedTaskId=id;render();
        requestAnimationFrame(()=>{const block=[...document.querySelectorAll('#timelineTasks [data-task-id],#unscheduledList [data-task-id],#timelineConflicts [data-id]')].find(block=>(block.dataset.taskId || block.dataset.id)===id);if(block){block.scrollIntoView({block:'center',inline:'nearest'});block.focus({preventScroll:true});}});
      }
      else if(kind==='locate-overdue')toggleOverdue(id);
      else if(kind==='fill-point')fillPoint(id);
      else if(kind==='fold-point-fill' && pointFill?.id===id){pointFillExpanded=false;renderHome();$('nextTaskContent').querySelector('.pf-collapsed')?.focus({preventScroll:true});}
      else if(kind==='toggle-point-fill' && pointFill?.id===id){pointFillExpanded=true;renderHome();$('nextTaskContent').querySelector('.point-fill input:checked')?.focus({preventScroll:true});}
      else if(kind==='pack-fill'){packFill=id;render();requestAnimationFrame(()=>document.querySelector(`[data-pack-time="${CSS.escape(id)}"]`)?.focus());}
      else if(kind==='pack-fill-next'){const next=C.followingEvent(state,id);if(next)fillPackCard(id,next.start);}
      else if(kind==='readd-overdue')reAddOverdue(id);
      else if(kind==='recap-to-unscheduled')recapToUnscheduled(action.dataset.date);
      else if(kind==='locate-reminder'){
        const task=state.tasks.find(task=>task.id===id);if(!task )return;
        rangeMode='day';selectedDate=task.date;navigate('home');if(workspaceWide())selectedTaskId=id;render();
        requestAnimationFrame(()=>{const block=[...document.querySelectorAll('#timelineTasks [data-task-id],#unscheduledList [data-task-id],#timelineConflicts [data-id]')].find(block=>(block.dataset.taskId || block.dataset.id)===id);if(block){block.scrollIntoView({block:'center',inline:'nearest'});block.focus({preventScroll:true});}});
      }
      else if(kind==='raw-view'){
        // Switch in place: re-rendering the list would collapse the record being read.
        const card=state.cards.find(c=>c.id===id), view=action.dataset.view;if(!card)return;
        rawView.set(id,view);
        const box=action.closest('.pack-raw');
        box.querySelectorAll('[data-action="raw-view"]').forEach(button=>button.setAttribute('aria-pressed',button.dataset.view===view));
        const text=box.querySelector('.raw-text');text.dataset.view=view;text.textContent=view==='clean'?C.cleanSpokenText(card.rawInput):card.rawInput;
      }
      else if(kind==='demo')demo();
      else if(kind==='edit')locateTask(id);
      else if(kind==='close-row')closePackRow(id);
      else if(kind==='delete-card')deleteCard(id);
      else if(kind==='card'){const c=state.cards.find(c=>c.id===id);if(c?.taskId)locateTask(c.taskId);else{navigate('pack');locatePackCard(id);}}
      else if(kind==='retry-ai'){void organizeCard(id);}
      else if(kind==='confirm-voice')confirmDraft(id);
      else if(kind==='cancel-voice'){state=C.cancelCard(state,id);const persisted=save();render();if(persisted)toast('保留在卡包，未加入日程。');}
      else if(kind==='restore-voice'){const c=state.cards.find(c=>c.id===id);if(c)c.formalWriteStatus='pending_confirmation';save();render();}
      else if(kind==='toggle-subtask')applyDetails(C.toggleSubtask(state,id,action.dataset.subId));
      else if(kind==='remove-subtask')applyDetails(C.removeSubtask(state,id,action.dataset.subId),'已删除子事项。');
      else if(kind==='open-subtask-form'||kind==='open-material-form'){detailForm={taskId:id,type:kind==='open-subtask-form'?'subtask':'material',value:'',error:''};render();$('eventDetails').querySelector('.detail-form input')?.focus();}
      else if(kind==='close-detail-form'){const type=detailForm?.type;detailForm=null;render();$('eventDetails').querySelector(type==='subtask'?'.subtask-add':'.material-add')?.focus();}
      else if(kind==='open-material')openMaterial(id,action.dataset.materialId);
      else if(kind==='remove-material')applyDetails(C.removeMaterial(state,id,action.dataset.materialId),'已移除相关资料。');
      else if(kind==='toggle-repeat-menu'){
        repeatMenuTaskId=repeatMenuTaskId===id?null:id;repeatMenuUp=false;renderHome();placeRepeatMenu();
        $('eventRepeatSetting').querySelector(repeatMenuTaskId?'.repeat-option[aria-pressed="true"]':'.repeat-trigger')?.focus({preventScroll:true});
      }
      else if(kind==='set-repeat')setRepeat(id,action.dataset.repeat);
      else taskAction(kind,id);
      return;
    }
    const task=event.target.closest('[data-task-id]');
    if(task && Date.now()>suppressedClick){
      if(task.matches('#timelineTasks .timeline-task') && workspaceWide())selectTask(task.dataset.taskId,event.metaKey || event.ctrlKey);
      else selectTask(task.dataset.taskId);
      return;
    }
    if(selectedTaskId && event.target.closest('#dayGrid') && !event.target.closest('#dayRecap') && Date.now()>suppressedClick){selectTask(null);return;}
  });
  document.querySelectorAll('[data-collapse]').forEach(button=>button.addEventListener('click',()=>{
    const expanded=button.getAttribute('aria-expanded')!=='true';
    button.setAttribute('aria-expanded',expanded);button.closest('.task-group').classList.toggle('is-collapsed',!expanded);
  }));
  // The title in the detail card is edited in place: Enter or leaving it saves, Esc puts the old text back.
  function commitTitle(box) {
    const task=state.tasks.find(task=>task.id===box.dataset.titleId);if(!task)return;
    const title=box.textContent.replace(/\s*\n\s*/g,' ').trim();
    if(title===task.title){box.textContent=task.title;return;}
    const result=C.updateTask(state,task.id,{title});
    if(result.error){toast(result.error);box.textContent=task.title;return;}
    state=result.state;save();render();
  }
  // The category menu opens right under its button (a native <select> popup would cover the button with the chosen item). It lives
  // on the page, outside the side column that scrolls and clips, and is placed from the button's position.
  const categoryMenu=()=>$('eventCategoryMenu');
  const categoryTrigger=()=>$('nextTaskContent').querySelector('.event-category-trigger');
  function categoryMenuOpen(){return !categoryMenu().hidden;}
  function openCategoryMenu() {
    const trigger=categoryTrigger(), menu=categoryMenu(), task=trigger && state.tasks.find(task=>task.id===trigger.dataset.id);if(!task)return;
    menu.innerHTML=[{id:'',label:'未分类'},...C.categories].map(c=>`<button type="button" role="menuitemradio" data-category-value="${c.id}" aria-checked="${(task.category??'')===c.id}" tabindex="-1">${esc(c.label)}</button>`).join('');
    menu.dataset.id=task.id;menu.hidden=false;trigger.setAttribute('aria-expanded','true');
    const box=trigger.getBoundingClientRect(), height=menu.offsetHeight;
    menu.style.left=`${Math.round(box.left)}px`;
    menu.style.top=`${Math.round(Math.max(8,Math.min(box.bottom+4,innerHeight-8-height)))}px`;
    menu.querySelector('[aria-checked="true"]').focus({preventScroll:true});
  }
  function closeCategoryMenu(focusTrigger=false) {
    if(!categoryMenuOpen())return;
    categoryMenu().hidden=true;categoryTrigger()?.setAttribute('aria-expanded','false');
    if(focusTrigger)categoryTrigger()?.focus({preventScroll:true});
  }
  $('nextTaskContent').addEventListener('click',event=>{
    if(event.target.closest('.event-category-trigger'))categoryMenuOpen()?closeCategoryMenu(true):openCategoryMenu();
  });
  $('eventCategoryMenu').addEventListener('click',event=>{
    const item=event.target.closest('[data-category-value]');if(!item)return;
    const id=$('eventCategoryMenu').dataset.id, value=item.dataset.categoryValue||null;
    closeCategoryMenu();
    const task=state.tasks.find(task=>task.id===id);
    if(task && task.category!==value)applyDetails(C.updateTask(state,id,{category:value}));
    categoryTrigger()?.focus({preventScroll:true});
  });
  $('eventCategoryMenu').addEventListener('keydown',event=>{
    const items=[...categoryMenu().querySelectorAll('[data-category-value]')], at=items.indexOf(document.activeElement);
    if(event.key==='ArrowDown' || event.key==='ArrowUp'){event.preventDefault();items[(at+(event.key==='ArrowDown'?1:items.length-1))%items.length].focus();}
    else if(event.key==='Tab')closeCategoryMenu();
  });
  document.addEventListener('pointerdown',event=>{if(categoryMenuOpen() && !event.target.closest('.event-category-pick, #eventCategoryMenu'))closeCategoryMenu();});
  addEventListener('resize',()=>closeCategoryMenu());
  $('nextTaskContent').closest('.home-sidebar')?.addEventListener('scroll',()=>closeCategoryMenu());
  // A start moves the event and keeps its length; an end sets the length.
  function commitTime(box) {
    const task=state.tasks.find(task=>task.id===box.dataset.timeId);if(!task || task.start===null)return;
    const end=box.dataset.edge==='end', old=end?task.start+task.duration:task.start, back=()=>{box.textContent=C.formatTime(old);};
    const match=box.textContent.trim().match(/^(\d{1,2})\s*[:：.]?\s*(\d{2})$/), value=match && Number(match[2])<60?Number(match[1])*60+Number(match[2]):NaN;
    if(value===old)return back();
    if(!Number.isInteger(value)){toast('请按 9:30 这样的格式写时间');return back();}
    if(end && value<=task.start){toast('结束时间要晚于开始时间');return back();}
    const result=C.updateTask(state,task.id,end?{duration:value-task.start,durationEstimated:false}:{start:value});
    if(result.error){toast(result.error);return back();}
    state=result.state;save();render();
  }
  $('nextTaskContent').addEventListener('focusout',event=>{if(event.target.matches('.next-task-title'))commitTitle(event.target);else if(event.target.matches('.next-time'))commitTime(event.target);});
  $('nextTaskContent').addEventListener('keydown',event=>{
    const box=event.target;if(!box.matches('.next-task-title, .next-time') || event.isComposing || event.keyCode===229)return;
    if(event.key==='Enter'){event.preventDefault();box.blur();}
    else if(event.key==='Escape'){
      event.preventDefault();event.stopPropagation();
      const task=state.tasks.find(task=>task.id===(box.dataset.titleId || box.dataset.timeId));
      box.textContent=box.dataset.titleId?task?.title||'':task?C.formatTime(box.dataset.edge==='end'?task.start+task.duration:task.start):'';box.blur();
    }
  });
  // A sub-item's text is edited in place the same way; its dot marks it done.
  $('eventDetails').addEventListener('focusout',event=>{
    const box=event.target;if(!box.matches('.subtask-title'))return;
    const item=(state.tasks.find(task=>task.id===box.dataset.owner)?.subtasks||[]).find(item=>item.id===box.dataset.subId);
    if(!item || box.textContent.trim()===item.title){if(item)box.textContent=item.title;return;}
    if(!applyDetails(C.renameSubtask(state,box.dataset.owner,item.id,box.textContent)))box.textContent=item.title;
  });
  $('eventDetails').addEventListener('input',event=>{if(detailForm && event.target.matches('.detail-form input')){detailForm.value=event.target.value;detailForm.error='';}});
  $('eventDetails').addEventListener('keydown',event=>{
    const box=event.target;
    if(box.matches('.subtask-title') && !event.isComposing && event.keyCode!==229 && (event.key==='Enter' || event.key==='Escape')){
      event.preventDefault();event.stopPropagation();
      if(event.key==='Escape')box.textContent=(state.tasks.find(task=>task.id===box.dataset.owner)?.subtasks||[]).find(item=>item.id===box.dataset.subId)?.title||'';
      box.blur();return;
    }
    if(event.key==='Escape' && event.target.matches('.detail-form input')){event.preventDefault();event.stopPropagation();event.target.closest('form').querySelector('[data-action="close-detail-form"]').click();}});
  $('eventDetails').addEventListener('submit',event=>{
    event.preventDefault();
    const form=event.target, id=form.dataset.id, value=form.elements.value.value, subtask=form.dataset.form==='subtask';
    detailForm={taskId:id,type:form.dataset.form,value,error:''};
    const result=subtask?C.addSubtask(state,id,value):C.addMaterial(state,id,value);
    if(result.error){detailForm.error=result.error;render();return;}
    // The sub-item field stays open for the next entry; a link form closes after one link.
    detailForm=subtask?{taskId:id,type:'subtask',value:'',error:''}:null;
    applyDetails(result,subtask?null:'已添加相关资料。');
    $('eventDetails').querySelector(subtask?'.detail-form input':'.material-add')?.focus();
  });
  // 查看原始记录 stays open across a redraw.
  $('packColumns').addEventListener('toggle',event=>{const box=event.target;if(!box.matches?.('.pack-raw'))return;if(box.open)rawOpen.add(box.dataset.rawId);else rawOpen.delete(box.dataset.rawId);},true);
  document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>setCaptureMode(b.dataset.mode)));
  $('undoCardDelete').onclick=restoreDeletedCard;
  // A checkbox lives in a row: while its column is selecting, a click on that row picks it; otherwise
  // a click opens the row's card in place.
  // Scroll events do not bubble; the fade under the column rule is only for a list that has been scrolled.
  $('packColumns').addEventListener('scroll',event=>{const list=event.target;if(list.classList?.contains('pack-column-list'))list.classList.toggle('is-scrolled',list.scrollTop>0);},true);
  $('packColumns').addEventListener('change',event=>{const id=event.target.dataset?.selectCard;if(id)togglePackCard(id);});
  $('packColumns').addEventListener('click',event=>{
    // A drop ends with a click on the captured row; that click must not also open it.
    if(Date.now()<=suppressedClick)return;
    if(event.target.closest('.pack-raw'))return;
    if(event.target.closest('.pack-card'))return;
    const row=event.target.closest('[data-row-id]');
    if(!row)return;
    if(packSelecting)togglePackCard(row.dataset.rowId);
    else togglePackRow(row.dataset.rowId);
  });
  // The toolbar's half of the library: the shared range, 选择 / 完成, and the tools shown while selecting.
  document.querySelector('.schedule-toolbar .pack-scope').addEventListener('click',event=>{
    const button=event.target.closest('[data-pack-scope]');if(!button)return;
    event.stopPropagation();
    packScope=button.dataset.packScope==='all'?'':button.dataset.packScope;
    render();
  });
  $('packSelectToggle').addEventListener('click',event=>{event.stopPropagation();setPackSelecting(!packSelecting);});
  $('packSelectTools').addEventListener('click',event=>{
    const action=event.target.closest('[data-action]');if(!action)return;
    event.stopPropagation();
    if(action.dataset.action==='pack-select-all')togglePackAll();
    else if(action.dataset.action==='pack-delete-selected')openBulkDelete();
  });
  $('confirmBulkDelete').onclick=confirmBulkDelete;
  $('cancelBulkDelete').onclick=$('closeBulkDelete').onclick=()=>closeModal('bulkDeleteModal');
  $('closeDrop').onclick=$('cancelDrop').onclick=()=>closeModal('dropModal');
  $('confirmDrop').onclick=confirmPackDrop;
  $('closeCapture').onclick=closeCapture;$('cancelCapture').onclick=closeCapture;$('confirmCapture').onclick=capture;
  $('captureText').addEventListener('input',storeCaptureDraft);$('recordButton').onclick=startRecording;
  $('openSettings').onclick=()=>{if(desktop){publishSettings(true);Promise.resolve(desktop.send({action:'openSettings'})).catch(()=>toast('设置窗口暂时打不开，请重试。'));}};
  function reminderStatusText() {
    const revoked=reminderChannel==='system' && !['authorized','unknown'].includes(reminderPermission);
    return !desktop ? '网页版暂不支持系统通知，临近事项会在日程窗口内提示。' : reminderNotice || (systemRemindersActive() ? '系统通知已开启：日程窗口关闭时也会按时提醒。' : revoked ? '系统通知已在“系统设置 › 通知”中关闭，暂时改为窗口内提示。' : '');
  }
  // The reminder choices are shown by the native settings window: it is told them whenever they change.
  function renderReminderSettings() { publishSettings(); }
  // Asking macOS for permission only ever follows the user ticking “支持系统通知”.
  async function saveReminderPrefs(request=false) {
    reminderNotice='';
    if(request)reminderPrompt='done';
    if(!desktop){try{localStorage.setItem(REMINDER_PREFS,JSON.stringify({lead:reminderLead}));}catch{}}
    else {
      const wanted=reminderChannel;
      try {
        const result=await desktop.send({action:'reminderSettings',enabled:true,lead:reminderLead,channel:wanted,request});
        if(!result?.ok)throw Error(result?.error || '暂时无法保存提醒设置，请重试。');
        reminderPermission=result.permission || 'unknown';
        reminderChannel=result.channel==='system' ? 'system' : 'window';
        if(wanted==='system' && reminderChannel!=='system')reminderNotice=reminderPermission==='unsupported' ? '这台设备暂时无法使用系统通知，已保留窗口内提示。' : '系统通知未获允许。可在“系统设置 › 通知 › ATA 日程本”中打开后，再勾选一次“支持系统通知”。';
      } catch(error) { reminderNotice=error.message; }
    }
    renderReminderSettings();renderReminders();
  }
  renderReminderSettings();
  $('acceptReminderPrompt').onclick=()=>answerReminderPrompt(true);
  $('declineReminderPrompt').onclick=$('closeReminderPrompt').onclick=()=>answerReminderPrompt(false);
  function removeDemo(){state.tasks=state.tasks.filter(t=>!t.demo);state.cards=state.cards.filter(c=>!c.demo);const deleted=C.deletedEntries(state.deletionUndo),kept=deleted.filter(entry=>!entry?.card?.demo);if(kept.length!==deleted.length)state.deletionUndo=kept.length?{entries:kept}:null;state.timelineUndo=null;state.timelineUndoCards=null;state.timelineUndoCreated=null;const persisted=save();render();if(persisted)toast('示例已移除，你自己的记录都在。');}
  $('retrySave').onclick=async ()=>{const queued=save();if(desktop)await desktop.flush({retry:true});if(queued && savedLocally)toast('已自动保存在本机。');};
  $('locateTime').onclick=()=>changeDate(C.dateKey());
  $('timelineZoom').onchange=()=>{const minute=$('timelineScroll').scrollTop/minutePx();zoom=Number($('timelineZoom').value);renderTimeline();$('timelineScroll').scrollTop=minute*minutePx();};
  function changeDate(date){if(!/^\d{4}-\d{2}-\d{2}$/.test(date) )return;try{Calendar.range(date,rangeMode);}catch{return;}overdueReturn=null;resetRepeatMenu();if(view==='pack'&&!packScope)packScope='day';selectedDate=date;selectedTaskId=null;$('timelineScroll').scrollLeft=0;render();if(view==='home')scrollTimeline();}
  $('viewDate').onchange=()=>changeDate($('viewDate').value);$('prevDay').onclick=()=>view==='pack'?packShiftDate(-1):changeDate(Calendar.shift(selectedDate,rangeMode,-1));$('nextDay').onclick=()=>view==='pack'?packShiftDate(1):changeDate(Calendar.shift(selectedDate,rangeMode,1));
  // 查看方式 menu (Figma 523:1188): 聚合查看 / 分类查看; the choice is remembered on this device.
  function syncSideView() {
    const name=sideView==='aggregate'?'聚合查看':'分类查看';
    document.querySelector('.home-global').dataset.sideView=sideView;
    $('sideViewLabel').textContent=name;$('sideViewTrigger').setAttribute('aria-label',`查看方式：${name}`);
    $('sideViewMenu').querySelectorAll('[data-side-view]').forEach(item=>item.setAttribute('aria-checked',item.dataset.sideView===sideView));
  }
  function sideViewMenuOpen(){return !$('sideViewMenu').hidden;}
  function openSideViewMenu() {
    $('sideViewMenu').hidden=false;$('sideViewTrigger').setAttribute('aria-expanded','true');
    $('sideViewMenu').querySelector('[aria-checked="true"]').focus({preventScroll:true});
  }
  function closeSideViewMenu(focusTrigger=false) {
    if(!sideViewMenuOpen())return;
    $('sideViewMenu').hidden=true;$('sideViewTrigger').setAttribute('aria-expanded','false');
    if(focusTrigger)$('sideViewTrigger').focus({preventScroll:true});
  }
  syncSideView();
  $('sideViewTrigger').onclick=()=>sideViewMenuOpen()?closeSideViewMenu(true):openSideViewMenu();
  $('sideViewMenu').addEventListener('click',event=>{
    const item=event.target.closest('[data-side-view]');if(!item)return;
    closeSideViewMenu(true);
    if(item.dataset.sideView===sideView)return;
    sideView=item.dataset.sideView;
    try{storage.setItem(SIDE_VIEW,sideView);}catch{}
    syncSideView();renderHome();
  });
  $('sideViewMenu').addEventListener('keydown',event=>{
    const items=[...$('sideViewMenu').querySelectorAll('[data-side-view]')], at=items.indexOf(document.activeElement);
    if(event.key==='ArrowDown' || event.key==='ArrowUp'){event.preventDefault();items[(at+(event.key==='ArrowDown'?1:items.length-1))%items.length].focus();}
    else if(event.key==='Tab')closeSideViewMenu();
  });
  document.addEventListener('pointerdown',event=>{if(sideViewMenuOpen() && !event.target.closest('.side-view'))closeSideViewMenu();});
  // 日期日历 (Figma 521:1178): the icon on the date opens a month calendar; picking a day jumps the
  // schedule there. Only the shown month lives here; the chosen date is still selectedDate.
  let dateCalendarMonth=null;
  function dateCalendarOpen(){return !$('dateCalendar').hidden;}
  const stepIcon=d=>`<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
  function renderDateCalendar(focusDate) {
    const today=C.dateKey(), grid=Calendar.monthGrid(dateCalendarMonth), [year,month]=grid.month.split('-').map(Number), days=grid.weeks.flat();
    const focus=days.some(day=>day.date===focusDate)?focusDate:days.some(day=>day.inMonth && day.date===selectedDate)?selectedDate:`${grid.month}-01`;
    $('dateCalendar').innerHTML=`<div class="dc-head"><span class="dc-title" id="dateCalendarTitle">${year}年${month}月</span><div class="dc-steps"><button type="button" class="dc-step" data-dc-step="-1" aria-label="上个月">${stepIcon('M7 3 4 6l3 3')}</button><button type="button" class="dc-step" data-dc-step="1" aria-label="下个月">${stepIcon('M5 3l3 3-3 3')}</button></div></div>`
      +`<div class="dc-weekdays" aria-hidden="true">${weekdayNames.map(name=>`<span>${name.slice(-1)}</span>`).join('')}</div>`
      +`<div class="dc-days" role="group" aria-labelledby="dateCalendarTitle">${days.map(({date,inMonth})=>{const [,m,d]=date.split('-').map(Number);
        return `<button type="button" class="dc-day${inMonth?'':' is-outside'}${date===today?' is-today':''}" data-dc-date="${date}" tabindex="${date===focus?0:-1}" aria-pressed="${date===selectedDate}"${date===today?' aria-current="date"':''} aria-label="${m}月${d}日 ${weekdayOf(date)}${date===today?'（今天）':''}">${d}</button>`;}).join('')}</div>`
      +`<div class="dc-foot"><span>选择一天，日程跳到当天</span><button type="button" class="dc-today" data-dc-today>今天</button></div>`;
    return $('dateCalendar').querySelector(`[data-dc-date="${focus}"]`);
  }
  function openDateCalendar() {
    dateCalendarMonth=`${selectedDate.slice(0,7)}-01`;
    const day=renderDateCalendar();
    $('dateCalendar').hidden=false;$('dateCalendarTrigger').setAttribute('aria-expanded','true');
    day.focus({preventScroll:true});
  }
  function closeDateCalendar(focusTrigger=false) {
    if(!dateCalendarOpen())return;
    $('dateCalendar').hidden=true;$('dateCalendarTrigger').setAttribute('aria-expanded','false');
    if(focusTrigger)$('dateCalendarTrigger').focus({preventScroll:true});
  }
  function showCalendarMonth(date, focusDate) {
    dateCalendarMonth=`${date.slice(0,7)}-01`;
    return renderDateCalendar(focusDate);
  }
  $('dateCalendarTrigger').onclick=()=>dateCalendarOpen()?closeDateCalendar(true):openDateCalendar();
  $('dateCalendar').addEventListener('click',event=>{
    const day=event.target.closest('[data-dc-date]'), step=event.target.closest('[data-dc-step]');
    if(day){closeDateCalendar(true);changeDate(day.dataset.dcDate);}
    else if(event.target.closest('[data-dc-today]')){closeDateCalendar(true);changeDate(C.dateKey());}
    // Paging keeps focus on the same arrow, which the re-render replaced.
    else if(step){showCalendarMonth(Calendar.shift(dateCalendarMonth,'month',Number(step.dataset.dcStep)));$('dateCalendar').querySelector(`[data-dc-step="${step.dataset.dcStep}"]`).focus({preventScroll:true});}
  });
  $('dateCalendar').addEventListener('keydown',event=>{
    const day=event.target.closest('[data-dc-date]');if(!day)return;
    const moves={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}, date=day.dataset.dcDate;
    let next=null;
    if(event.key in moves)next=C.addDays(date,moves[event.key]);
    else if(event.key==='PageUp' || event.key==='PageDown')next=Calendar.shift(date,'month',event.key==='PageUp'?-1:1);
    if(!next)return;
    event.preventDefault();
    const target=$('dateCalendar').querySelector(`[data-dc-date="${next}"]`);
    if(target && !target.classList.contains('is-outside')){day.tabIndex=-1;target.tabIndex=0;target.focus({preventScroll:true});}
    else showCalendarMonth(next,next).focus({preventScroll:true});
  });
  // A click elsewhere, or keyboard focus leaving for another control, closes it like the repeat menu.
  document.addEventListener('pointerdown',event=>{if(dateCalendarOpen() && !event.target.closest('#dateCalendar, #dateCalendarTrigger'))closeDateCalendar();});
  $('dateCalendar').addEventListener('focusout',event=>{if(event.relatedTarget && !event.relatedTarget.closest('#dateCalendar, #dateCalendarTrigger'))closeDateCalendar();});
  document.querySelectorAll('.modal-backdrop').forEach(backdrop=>backdrop.addEventListener('click',event=>{if(event.target!==backdrop)return;if(backdrop.id==='captureModal')closeCapture();else closeModal(backdrop.id);}));
  document.addEventListener('keydown',event=>{
    const modal=document.querySelector('.modal-backdrop.is-open');
    if(!event.defaultPrevented && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase()==='z' && !modal && state.timelineUndo && !(event.target instanceof Element && (event.target.closest('input, textarea, select, [role="textbox"]') || event.target.isContentEditable))){
      event.preventDefault();undoTimeline();return;
    }
    if(event.key==='Escape' && dateCalendarOpen()){event.preventDefault();closeDateCalendar(true);return;}
    if(event.key==='Escape' && categoryMenuOpen()){event.preventDefault();closeCategoryMenu(true);return;}
    if(event.key==='Escape' && sideViewMenuOpen()){event.preventDefault();closeSideViewMenu(true);return;}
    if(event.key==='Escape' && !modal && repeatMenuTaskId){event.preventDefault();closeRepeatMenu(true);return;}
    if(event.key==='Escape'){if(modal?.id==='captureModal')closeCapture();else if(modal)closeModal(modal.id);else{if(selectedTaskId){selectTask(null);if(rangeMode!=='day'){renderOverview();placeRangeCard();}}if(view==='pack' && packSelecting){setPackSelecting(false);$('packSelectToggle').focus({preventScroll:true});}}}
    if(event.key==='Tab'&&modal){const nodes=[...modal.querySelectorAll('button:not(:disabled),input,textarea,select,[tabindex="0"]')].filter(n=>n.getClientRects().length);const first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&document.activeElement===first){last.focus();event.preventDefault();}else if(!event.shiftKey&&document.activeElement===last){first.focus();event.preventDefault();}}
    if(['Enter',' '].includes(event.key)&&event.target.matches('.timeline-task')){
      event.preventDefault();const id=event.target.dataset.taskId;
      if(selectedTaskId!==id)selectTask(id);
    }
  });
  // Flush valid edits without a leave-page confirmation. Never commit a partial drag.
  window.addEventListener('beforeunload',event=>{
    // Only an actual storage failure needs a data-loss warning; normal edits never prompt.
    if(!savedLocally){event.preventDefault();event.returnValue='';}
  });
  window.addEventListener('storage',event=>{
    if(event.key!==STORAGE || !event.newValue || cloudController?.getStatus().user)return;
    try{const incoming=JSON.parse(event.newValue);if(!validateState(incoming))return;
      sanitizeUndo(incoming);
      sanitizeDeletionUndo(incoming);
      // Keep unsaved in-memory records available for retry/export after a storage failure.
      if(!savedLocally){toast('另一页面有更新；本页尚未保存的修改仍保留，请先点“重试保存”。');return;}
      const interrupted=!!drag;
      if(stopDrag())suppressedClick=Date.now()+300;
      state=incoming;savedLocally=true;document.querySelector('.local-note').textContent='● 已自动保存在本机';applySettings();render();
      if(interrupted)toast('另一页面更新了日程，当前拖动已取消。');
    }catch{}
  });
  setInterval(()=>{
    if(drag || document.querySelector('.modal-backdrop.is-open,.ata-account-backdrop:not([hidden])'))return;
    if(view==='home'){
      const focusSelector='.home-global button,.home-sidebar button,.timeline-task,.unscheduled-chip';
      const focused=document.activeElement?.closest(focusSelector);
      renderHome();renderTimeline();renderOverview();
      if(focused && !focused.isConnected){
        const replacement=[...document.querySelectorAll(focusSelector)].find(element=>['taskId','action','id','key'].every(key=>element.dataset[key]===focused.dataset[key]));
        (replacement || $('locateTime')).focus({preventScroll:true});
      }
    } else if(view==='pack') {
      renderReminders();
     
      // Rows carry the state the animal and the colours follow; only an open card draws the animal.
      for(const row of document.querySelectorAll('#packColumns [data-row-id]')) {
        const card=state.cards.find(item=>item.id===row.dataset.rowId);
        if(!card)continue;
        const task=packTaskOf(card);
        if(task)row.dataset.state=C.taskState(task).key;
        const box=row.parentElement?.querySelector('.pack-card-title .animal');
        if(box && task)box.outerHTML=animal(task.category,C.taskState(task).key);
      }
    }
  },60000);
  if(desktop) {
    let owlVisible=desktop.owlVisible===true, owlChanging=false;
    const renderOwlControl=visible=>{
      owlVisible=visible;
      $('toggleDesktopOwl').textContent=visible?'隐藏进度条':'显示进度条';
      $('toggleDesktopOwl').title=visible?'隐藏桌面进度条，日程窗口会保持打开':'在桌面显示进度条';
    };
    $('desktopWindowTools').hidden=false;
    renderOwlControl(owlVisible);
    $('toggleDesktopOwl').onclick=async()=>{
      if(owlChanging)return;
      owlChanging=true;$('toggleDesktopOwl').disabled=true;$('toggleDesktopOwl').setAttribute('aria-busy','true');
      try {
        const result=await desktop.setOwlVisible(!owlVisible);
        if(!result?.ok || typeof result.visible!=='boolean')throw Error(result?.error || '进度条暂时没有响应，请重试。');
        renderOwlControl(result.visible);
      } catch(error) {toast(error.message || '暂时无法调整进度条，请重试。');}
      finally {owlChanging=false;$('toggleDesktopOwl').disabled=false;$('toggleDesktopOwl').setAttribute('aria-busy','false');}
    };
    // The window has no system title bar behind the page: a press on the empty part of the page's own
    // title bar (the strip under the traffic lights) asks the app to start a window drag.
    document.addEventListener('mousedown',event=>{
      if(event.button!==0)return;
      const band=workspaceWide()?43*Math.min(innerWidth,1512)/1069:32;
      if(event.clientY>band || event.target.closest('button,a,input,select,textarea,label,summary,[role="button"],[data-nav]'))return;
      desktop.send({action:'dragWindow'}).catch(()=>{});
    });
    window.addEventListener('ata-owl-visibility',event=>{if(!owlChanging && typeof event.detail?.visible==='boolean')renderOwlControl(event.detail.visible);});
    window.addEventListener('ata-storage',event=>{
      const {status,key}=event.detail;
      if(key!==STORAGE){if(status==='error')toast('草稿暂未保存，请保留窗口并稍后重试。');return;}
      savedLocally=status==='saved';
      document.querySelector('.local-note').textContent=status==='saved'?'● 已自动保存在本机':status==='pending'?'○ 正在保存…':'○ 暂未保存，请重试';
      $('retrySave').hidden=status!=='error';
      if(status==='saved')desktopProgressMessage('',true);
      if(status==='error'){toast('暂时无法保存到本机，请重试。');desktopProgressMessage('暂未保存，请打开日程重试。',true);}
    });
    window.addEventListener('ata-desktop',async event=>{
      const message=event.detail || {};
      if(message.action==='settingsChange'){applySettingsChange(message.change);return;}
      if(message.action==='progressTask') {
        if(!progressReady || message.scope!==progressScope || !state.tasks.some(task=>task.id===message.id) || !progressOperations.has(message.operation))return;
        
        // Read after the editor has flushed: what was typed a moment ago is part of the task acted on.
        const task=state.tasks.find(task=>task.id===message.id);
        if(!task)return;
        progressOperations.get(message.operation)(task,message);
        publishDesktopProgress();return;
      }
      if(message.action==='prepareClose') {
        stopChatSpeech(true);
        const draftSaved=!$('captureModal').classList.contains('is-open') || storeCaptureDraft();
        stopRecognition();
        const ok=await desktop.flush();
        await desktop.send({action:'closeReady',ok:draftSaved && ok,requestId:message.requestId});return;
      }
      if(message.action==='speech') {
        if(message.session!==voiceSession)return;
        if(message.event==='result'){$('captureText').value=(nativeSpeechPrefix?nativeSpeechPrefix+'，':'')+(message.text||'');storeCaptureDraft();}
        if(message.event==='started')$('recordButtonLabel').textContent='正在听 · 点击结束';
        if(message.event==='error')$('voiceHint').textContent=message.message||'识别暂时不可用，可输入文字。';
        if(['error','end'].includes(message.event)){recording=false;$('recordButtonLabel').textContent='继续说';$('recordButton').classList.remove('is-recording');}
        return;
      }
      if(message.action==='syncNow'){if(cloudController?.getStatus().user && typeof cloudController.sync==='function')cloudController.sync().catch(()=>{});return;}
      if(message.action==='reminderOpened'){openReminder(message);return;}
      if(message.action==='reminderPermission'){
        const permission=['authorized','denied','unsupported','unknown'].includes(message.permission) ? message.permission : 'unknown';
        const channel=message.channel==='system' ? 'system' : 'window';
        reminderPermission=permission;
        reminderChannel=channel;
        if(permission==='authorized')reminderNotice='';
        renderReminderSettings();renderReminders();maybePromptReminders();
        return;
      }
      if(!['capture','home'].includes(message.action))return;
      
      if($('captureModal').classList.contains('is-open')){if(!storeCaptureDraft())return;stopRecognition();}
      document.querySelectorAll('.modal-backdrop.is-open').forEach(modal=>closeModal(modal.id));
      desktopCapture=message.action==='capture';
      document.documentElement.classList.toggle('desktop-capture',desktopCapture);
      scheduleTimelineFit();
      if(desktopCapture)openCapture(message.mode==='voice'?'voice':'text');
      else navigate(message.view==='pack'?'pack':'home');
    });
    desktop.send({action:'ready'}).catch(()=>toast('桌面入口暂时未连接。'));
    // Older builds could switch reminders off; settings no longer can, so turn them back on once.
    if(window.ATA_NATIVE?.reminders?.enabled===false)saveReminderPrefs();
    desktop.send({action:'reminderStatus'}).then(result=>{
      if(!result?.ok)return;
      reminderPermission=result.permission || 'unknown';
      reminderChannel=result.channel==='system' ? 'system' : 'window';
      renderReminderSettings();renderReminders();maybePromptReminders();
    }).catch(()=>{});
  }
  if(window.ATACloud) {
    const authStore=desktop?.authStore || {
      async get(key){return JSON.parse(sessionStorage.getItem(key)||'null');},
      async set(key,value){sessionStorage.setItem(key,JSON.stringify(value));},
      async remove(key){sessionStorage.removeItem(key);}
    };
    const beforeSwitch=async()=>{
      if($('captureModal').classList.contains('is-open') && !storeCaptureDraft())throw Error('请先保存草稿。');
      if(desktop && !(await desktop.flush({retry:true})))throw Error('请先重试本机保存。');
      if(desktop && !savedLocally && (!save() || !(await desktop.flush())))throw Error('请先重试本机保存。');
      if(!savedLocally)throw Error('请先重试本机保存。');
      return true;
    };
    const applyCloudState=incoming=>{
      state=incoming;
      if(!cloudController?.getStatus().user)storage.setItem(STORAGE,JSON.stringify(state));
      if(!desktop){savedLocally=true;document.querySelector('.local-note').textContent='● 已自动保存在本机';}
      applySettings();render();
    };
    cloudController=window.ATACloud.createController({
      config:window.ATA_CLOUD_CONFIG,storage,authStore,locks:desktop?undefined:navigator.locks||null,flush:desktop?()=>desktop.flush():null,
      adapter:{validate:validateState,sanitize(data){sanitizeUndo(data);sanitizeDeletionUndo(data);},beforeSwitch,canSync:()=>!drag,
        localFailure(){savedLocally=false;$('retrySave').hidden=false;document.querySelector('.local-note').textContent='○ 本机保存失败，请重试';},
        applyState:applyCloudState,
        // Two devices chose different repeat rules for one event: when one version is kept, the copies of the other rule
        // are taken away; 两份都保留 keeps every copy.
        afterResolve(kept,conflict,choice){
          const local=conflict.local?.payload?.task,remote=conflict.remote?.payload?.task;
          return choice!=='both' && local && remote && JSON.stringify(local.repeatDays||[])!==JSON.stringify(remote.repeatDays||[])?C.tidyRepeat(kept,local.id):kept;
        },
        switchState(incoming,prefix){
          dismissedReminders.clear();
          stopRecognition();stopChatSpeech(true);voiceSession++;extraSelected.clear();chatDraftIds.clear();
          stopDrag();
          resetRepeatMenu();
          document.querySelectorAll('.modal-backdrop.is-open').forEach(el=>closeModal(el.id,true));
          $('captureText').value='';clearTimeout(toastTimer);$('toast').textContent='';$('toast').classList.remove('is-visible');closedDeletion=null;
          STORAGE=prefix?prefix+'.replica':'ata.notebook.v1';DRAFT=prefix?prefix+'.draft':'ata.capture.draft.v1';
          persistenceAvailable=true;state=incoming;
          if(!prefix){try{const raw=storage.getItem(STORAGE);if(raw){const guest=JSON.parse(raw);if(!validateState(guest))throw Error();sanitizeUndo(guest);sanitizeDeletionUndo(guest);state=guest;}}
            catch{state=C.createState();persistenceAvailable=false;toast('本机访客记录无法读取，原文件已保留；账号已退出。');}}
          progressScope=C.dateKey()+'-'+Math.random().toString(36).slice(2);progressReset=true;applySettings();render();
          savedLocally=persistenceAvailable;document.querySelector('.local-note').textContent=savedLocally?'● 已保存在本机':'○ 访客数据无法读取，请保留原文件';
        }
      }
    });
    window.ATAAccount=cloudController;
    const accountUI=window.ATACloudUI?.mount(cloudController);
    // With the cloud set up, a signed-out window is the sign-in gate (auth-gate.js): the native bar
    // shows nothing and no surface writes the guest notebook until an account is open.
    const applyAccountLock=()=>{
      if(!cloudReady)return;
      const ready=!authGate?.isLocked();
      if(ready===progressReady)return;
      progressReady=ready;
      if(ready){publishDesktopProgress(true);return;}
      // The account dialog that was open when the account left must not wait behind the gate.
      setTimeout(()=>accountUI?.close?.(),0);
      progressSnapshot='';progressReset=false;
      if(desktop)desktop.send({action:'updateProgress',tasks:[],categories:[],account:'local',reset:true,scope:progressScope,revision:++progressRevision}).catch(()=>{});
    };
    authGate=window.ATAAuthGate?.mount(cloudController,{desktop,splashMs:Number.isFinite(window.ATA_SPLASH_MS)?window.ATA_SPLASH_MS:undefined,onLockChange:applyAccountLock})||null;
    document.querySelector('.app-shell').inert=true;
    document.querySelector('.app-shell').style.visibility='hidden';
    cloudController.start().finally(()=>{
      cloudReady=true;
      document.querySelector('.app-shell').inert=false;document.querySelector('.app-shell').style.visibility='';
      // Account restoration also gates the native bar; the guest notebook must
      // not appear there while the main diary is still waiting for its account.
      applyAccountLock();
      authGate?.started();
      if(pendingReminderMessage){const pending=pendingReminderMessage;pendingReminderMessage=null;void openReminder(pending);}
    });
  }
  // ---- Chat host ---------------------------------------------------------------------------
  // chat.js talks to the notebook only through this object. Every write goes through the same
  // validated core functions, drafts stay pending until confirmDraft, and nothing here reads or
  // returns live state: callers get clones.
  const newRequestId=()=>globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  // A declaration, not a const: the message cards use it from the first render, before this line has run.
  function digest(value){const text=JSON.stringify(value)||'';let hash=5381;for(let i=0;i<text.length;i++)hash=((hash<<5)+hash+text.charCodeAt(i))|0;return `${text.length}:${hash}`;}
  function stopChatSpeech(notify=true) {
    const active=chatSpeech.handlers;chatSpeech.handlers=null;chatSpeech.session=0;
    if(chatSpeech.recognition){const r=chatSpeech.recognition;chatSpeech.recognition=null;r.onresult=r.onerror=r.onend=null;try{r.abort();}catch{}}
    if(desktop && active)desktop.send({action:'cancelSpeech'}).catch(()=>{});
    if(active && notify)active.onEnd?.();
  }
  // “说完了”: let the recogniser deliver its last words; onEnd arrives when it is done.
  function finishChatSpeech() {
    if(!chatSpeech.session)return;
    if(desktop)desktop.send({action:'stopSpeech'}).catch(()=>{});
    else chatSpeech.recognition?.stop();
  }
  const speechSupported=()=>!!desktop || !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  // Starts a dictation for the chat bar. Text arrives as onText(fullTranscript); the transcript only
  // ever lands in the input box, so sending it stays a separate, deliberate step.
  function startChatSpeech(handlers) {
    stopChatSpeech(false);
    // The Mac side runs one dictation at a time: the capture sheet's gives way.
    if(recording)stopRecognition();
    const session=++chatSpeech.seq;chatSpeech.session=session;chatSpeech.handlers=handlers;
    const fail=message=>{if(chatSpeech.session!==session)return;stopChatSpeech(false);handlers.onError?.(message);handlers.onEnd?.();};
    if(desktop) {
      desktop.send({action:'startSpeech',session}).then(result=>{if(!result?.ok)fail(result?.error||'暂时无法开始录音，可先输入文字。');}).catch(()=>fail('暂时无法开始录音，可先输入文字。'));
      return true;
    }
    const Speech=window.SpeechRecognition || window.webkitSpeechRecognition;
    if(!Speech){fail('当前浏览器不支持语音识别，可先输入文字。');return false;}
    const recognition=new Speech();chatSpeech.recognition=recognition;
    recognition.lang='zh-CN';recognition.continuous=true;recognition.interimResults=true;
    recognition.onresult=event=>{if(chatSpeech.session===session)handlers.onText?.(Array.from(event.results).map(result=>result[0].transcript).join(''));};
    recognition.onerror=event=>fail(event.error==='not-allowed'?'麦克风未获允许，可在浏览器中开启权限，或先输入文字。':'暂时没能识别语音，可以重试或先输入文字。');
    recognition.onend=()=>{if(chatSpeech.session===session){chatSpeech.recognition=null;chatSpeech.handlers=null;chatSpeech.session=0;handlers.onEnd?.();}};
    try{recognition.start();}catch{fail('暂时无法打开麦克风，可先输入文字。');return false;}
    return true;
  }
  window.addEventListener('ata-desktop',event=>{
    const message=event.detail || {};
    if(message.action!=='speech' || !chatSpeech.session || message.session!==chatSpeech.session)return;
    const handlers=chatSpeech.handlers;if(!handlers)return;
    if(message.event==='result')handlers.onText?.(message.text||'');
    if(message.event==='error')handlers.onError?.(message.message||'识别暂时不可用，可输入文字。');
    if(['error','end'].includes(message.event)){chatSpeech.handlers=null;chatSpeech.session=0;handlers.onEnd?.();}
  });
  async function chatSubmitDraft(raw, options={}) {
    if(!progressReady)return {error:authGate?.isLocked()?'请先登录 ATA。':'账号正在恢复，请稍后再试。'};
    if(!String(raw ?? '').trim())return {error:'先说点什么吧。'};
    const submittedScope=progressScope;
    let result;
    try{result=AI.captureDrafts(state,String(raw),options.method==='voice'?'voice':'text',new Date(),options.requestId || newRequestId(),options.drafts);}
    catch(error){return {error:error.message || '这句话暂时无法记下。'};}
    // The pending undo stays: undoTaskChange keeps captures made after the edit.
    state=result.state;for(const card of result.cards)chatDraftIds.add(card.id);
    const persisted=save();render();
    if(!persisted || desktop && !(await desktop.flush({retry:true})))return {error:'暂未保存到本机，请先重试保存。',card:clone(result.card),cards:clone(result.cards),unsaved:true};
    if(submittedScope!==progressScope)return {error:'账号已切换，这条草稿保留在原账号里。'};
    // New events use the same parser as voice capture / AI organize. Offline local parsing stays usable.
    const status=cloudController?.getStatus();
    // A failed chat request already produced the local fallback; sending that same
    // text through capture would duplicate the model call and hide the original
    // failure. Explicit model drafts and local fallbacks are both complete here.
    if(options.drafts===undefined && !options.localFallback && status?.configured && status.user)await organizeCard(result.card.id);
    if(submittedScope!==progressScope)return {error:'账号已切换，这条草稿保留在原账号里。'};
    const cards=state.cards.filter(card=>card.id===result.card.id || card.aiGroup===result.card.id);
    const card=cards.find(card=>card.id===result.card.id);
    return card?{card:clone(card),cards:clone(cards),...(card.aiError?{error:card.aiError}:{})}:{error:'草稿已被移除，请重新输入。'};
  }
  let draftUnsaved=false; // a slider drag repainted a draft without saving yet
  function chatUpdateDraft(id, patch, options={}) {
    if(options.scope !== undefined && options.scope !== progressScope)return {error:'账号已切换，没有修改草稿。'};
    if(options.expectedRevision !== undefined && chatEntityRevision('draft',id)!==options.expectedRevision)return {conflict:true,error:'这张草稿已经有新的修改。'};
    const result=C.updateDraft(state,id,patch);
    if(result.error)return {error:result.error};
    const card=()=>clone(state.cards.find(item=>item.id===id));
    if(!result.changed) {
      // Releasing the slider at the position already painted still has to save it.
      if(options.commit!==false && draftUnsaved){draftUnsaved=false;return {changed:false,saved:save(),card:card()};}
      return {changed:false,card:card()};
    }
    state=result.state;
    // Slider drags only repaint; the final position is saved once the pointer is released.
    const saved=options.commit===false?true:save();
    draftUnsaved=options.commit===false;
    render();
    return {changed:true,saved,card:card()};
  }
  function chatApplyPatches(list, options={}) {
    if(!Array.isArray(list) || !list.length)return {changed:false};
    if(options.scope !== undefined && options.scope !== progressScope)return {error:'账号已切换，没有修改日程。'};
    const revisions=options.expectedRevisions && refreshChatRevisions();
    if(revisions && list.some(({id})=>revisions.task[id]!==options.expectedRevisions[id]))return {conflict:true,error:'这件事已经有新的修改。'};
    const result=C.applyTaskPatches(state,list,options.continuations || [],new Date());
    if(result.error)return {error:result.error,id:result.id};
    if(!result.changed)return {changed:false};
    state=result.state;const saved=save();render();
    return {changed:true,saved,undo:digest(state.timelineUndo),created:result.created || []};
  }
  function chatUndo(token) {
    if(!state.timelineUndo || digest(state.timelineUndo)!==token)return false;
    return undoTimeline();
  }
  function chatDeleteTask(taskId, options={}) {
    if(options.scope !== undefined && options.scope !== progressScope)return {error:'账号已切换，没有删除日程。'};
    if(options.expectedRevision !== undefined && chatEntityRevision('task',taskId)!==options.expectedRevision)return {conflict:true,error:'这件事已经有新的修改。'};
    const task=state.tasks.find(item=>item.id===taskId),card=task && state.cards.find(item=>item.id===task.cardId && item.taskId===taskId);
    if(!card)return {error:'找不到这件事，可能已被删除。'};
    const limitError=C.deletionCapacityError(state,[card.id]);
    if(limitError)return {error:limitError};
    deleteCard(card.id);
    return state.deletionUndo?.card?.id===card.id?{cardId:card.id}:{error:'暂时无法删除这件事。'};
  }
  // Several events cancelled in one confirmation are one deletion, so one undo brings them all back.
  function chatDeleteTasks(taskIds, options={}) {
    if(options.scope !== undefined && options.scope !== progressScope)return {error:'账号已切换，没有删除日程。'};
    const revisions=options.expectedRevisions && refreshChatRevisions();
    if(revisions && taskIds.some(id=>revisions.task[id]!==options.expectedRevisions[id]))return {conflict:true,error:'其中有事项已经有新的修改。'};
    const ids=[];
    for(const taskId of taskIds){
      const task=state.tasks.find(item=>item.id===taskId),card=task && state.cards.find(item=>item.id===task.cardId && item.taskId===taskId);
      if(!card)return {error:'其中有一件已经不在日程里了，没有删除。'};
      ids.push(card.id);
    }
    if(ids.length<2)return ids.length?chatDeleteTask(taskIds[0], {scope:options.scope, expectedRevision:options.expectedRevisions?.[taskIds[0]]}):{error:'找不到这件事，可能已被删除。'};
    const limitError=C.deletionCapacityError(state,ids);
    if(limitError){toast(limitError);return {error:limitError};}
    const next=C.deleteCards(state,ids);
    if(next===state)return {error:'暂时无法删除这几件事。'};
    state=next;closedDeletion=null;
    save();render();
    return {cardId:C.deletedEntries(state.deletionUndo)[0].card.id};
  }
  // Chat only undoes its own deletion (one card, or the batch it removed together); a manual batch undo (AP-15) stays with the card pack.
  function chatRestoreDeleted(cardId) {
    const entries=C.deletedEntries(state.deletionUndo);
    if(!entries.length || entries[0]?.card?.id!==cardId)return false;
    restoreDeletedCard();
    return !state.deletionUndo;
  }
  function chatRestoreEvents(cardIds, options={}) {
    if(options.scope !== progressScope)return {error:'账号已切换，没有恢复日程。'};
    if(options.expectedDeletion !== window.ATAChatCore.deletionToken(state))return {error:'可恢复记录已经变化，请重新选择。'};
    const entries=C.recoveryEntries(state);
    if(!Array.isArray(cardIds) || cardIds.some(id=>!entries.some(e=>e.card?.id===id && e.task && e.card.formalWriteStatus==='written')))return {error:'找不到可恢复的事件原记录。'};
    if(cloudController?.getStatus().user) {
      const revisions=cardIds.map(id=>entries.find(e=>e.card.id===id)?.serverRevision);
      if(revisions.some(r=>!Number.isInteger(r)))return {error:'请联网重新读取删除历史，再确认恢复。'};
      return cloudController.restoreRecovery(cardIds,revisions).catch(error=>({error:error.message}));
    }
    const next=C.restoreRecovery(state,cardIds);
    if(next===state)return {error:'其中有记录已恢复或发生冲突，没有恢复任何事项。'};
    state=next;closedDeletion=null;
    const saved=save();render();
    return {changed:true,saved};
  }
  async function chatPurgeRecovery(cardIds, options={}) {
    if(options.scope!==progressScope || options.expectedDeletion!==window.ATAChatCore.deletionToken(state))return {error:'账号或删除历史已变化，请重新选择。'};
    if(cloudController?.getStatus().user) {
      const entries=C.recoveryEntries(state),revisions=cardIds.map(id=>entries.find(e=>e.card.id===id)?.serverRevision);
      if(revisions.some(r=>!Number.isInteger(r)))return {error:'请联网读取删除历史，再确认永久清除。'};
      try { await cloudController.purgeRecovery(cardIds,revisions);return {changed:true,saved:true}; } catch(error) {return {error:error.message};}
    }
    state=C.purgeRecovery(state,cardIds);const saved=save();render();return {changed:true,saved};
  }
  function chatAddDetail(kind, taskId, value) {
    const itemId=(kind==='subtask'?'sub-':'link-')+newRequestId();
    const result=kind==='subtask'?C.addSubtask(state,taskId,value,new Date(),itemId):C.addMaterial(state,taskId,value,new Date(),itemId);
    if(result.error)return {error:result.error};
    if(!result.changed)return {changed:false};
    state=result.state;const saved=save();render();
    return {changed:true,saved,itemId};
  }
  function chatRemoveDetail(kind, taskId, itemId) {
    const result=kind==='subtask'?C.removeSubtask(state,taskId,itemId):C.removeMaterial(state,taskId,itemId);
    if(result.error)return {error:result.error};
    state=result.state;save();render();
    return {changed:true};
  }
  // In the week / month a chat result is shown where it is: that day comes into view (turning the week or month only when it has
  // to) and the event is selected; the day view still jumps to its place on the timeline (Figma 周月 chat 对话 UX, rule 6).
  function chatLocate(id) {
    const task=state.tasks.find(task=>task.id===id);
    if(task && rangeMode!=='day' && view==='home'){
      
      selectedDate=task.date;extraSelected.clear();selectedTaskId=workspaceWide()?id:null;render();scrollTimeline();return true;
    }
    if(task)return locateTask(id);
    const card=state.cards.find(item=>item.id===id);
    if(!card)return false;
    
    if(card.fields.date){if(rangeMode!=='day' && view==='home'){selectedDate=card.fields.date;selectedTaskId=null;render();scrollTimeline();return true;}rangeMode='day';selectedDate=card.fields.date;selectedTaskId=null;navigate('home');render();scrollTimeline();return true;}
    return false;
  }
  // Moving a draft's time shows its day; in the week / month that day only comes into view.
  function chatShowDate(date) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
    if(view!=='home')rangeMode='day';
    changeDate(date);return selectedDate===date;
  }
  function chatSetLead(minutes) {
    if(![5,10,15].includes(minutes))return false;
    reminderLead=minutes;saveReminderPrefs();return true;
  }
  // The chat asks the server's model first (chat-intent); capture uses the same request. The request is chat-flow.js's,
  // shared with the iPhone app: signed out, switched off, not deployed or failing gives null and the local rules answer.
  const chatAskModel=window.ATAChatFlow.createAsk(()=>cloudController);
  const chatSnapshot=()=>({deletionUndo:clone(state.deletionUndo ?? null),recoveryHistory:clone(state.recoveryHistory || []),recoveryPlan:state.recoveryPlan || 'free',tasks:clone(state.tasks),cards:clone(state.cards),calendar:C.calendarDays(state.calendar||[]),entityRevisions:refreshChatRevisions(),today:C.dateKey(),now:Date.now(),date:selectedDate,rangeMode,view,selection:selectionIds(),scope:progressScope,ready:progressReady,reminders:{enabled:true,lead:reminderLead},sync:cloudController?clone(cloudController.getStatus()):null,native:!!desktop});
  window.ATAHost=Object.freeze({
    version:1,
    // The settings the app's own settings window shows and changes: what it is told, and what it may ask for.
    settings:Object.freeze({snapshot:settingsSnapshot,change:applySettingsChange}),
    snapshot:chatSnapshot,
    prepareWrite(){return {snapshot:chatSnapshot()};},
    onChange(listener){hostListeners.add(listener);return ()=>hostListeners.delete(listener);},
    submitDraft:chatSubmitDraft,
    updateDraft:chatUpdateDraft,
    previewTimes:chatPreviewTimes,
    confirmDraft,
    cancelDraft(id){const card=state.cards.find(item=>item.id===id);if(!card || card.formalWriteStatus!=='pending_confirmation')return false;state=C.cancelCard(state,id);save();render();return true;},
    applyPatches:chatApplyPatches,
    undo:chatUndo,
    deleteTask:chatDeleteTask,
    deleteTasks:chatDeleteTasks,
    askModel:chatAskModel,
    restoreDeleted:chatRestoreDeleted,
    restoreEvents:chatRestoreEvents,
    purgeRecovery:chatPurgeRecovery,
    addSubtask:(taskId,title)=>chatAddDetail('subtask',taskId,title),
    addMaterial:(taskId,url)=>chatAddDetail('material',taskId,url),
    removeDetail:chatRemoveDetail,
    locate:chatLocate,
    showDate:chatShowDate,
    // What the chat's reply in the week / month view points at (chat.js trayMarks), or null: drawn on those panels only. Its focus
    // day comes into view without leaving the week or month.
    setMarks(marks){
      const next=marks && typeof marks==='object'?clone(marks):null;
      if(JSON.stringify(next)===JSON.stringify(chatMarks))return;
      const newCard=next?.card && next.card!==chatMarks?.card;
      if(!next?.ghosts?.length)ghostShown.clear();
      chatMarks=next;
      if(next?.focus && rangeMode!=='day' && view==='home' && /^\d{4}-\d{2}-\d{2}$/.test(next.focus) && next.focus!==selectedDate)selectedDate=next.focus;
      // The event whose card a reply brings up becomes the selection as well, so the bar's quick actions act on the event the card
      // shows rather than on one selected before.
      if(newCard && rangeMode!=='day' && state.tasks.some(task=>task.id===next.card) && selectedTaskId!==next.card){extraSelected.clear();selectedTaskId=next.card;chatSelected=next.card;}
      // Putting the reply away (×, Esc, the day view) also lets go of the selection it made, unless the user has picked since.
      if(!next){if(chatSelected && selectedTaskId===chatSelected && !extraSelected.size)selectedTaskId=null;chatSelected='';}
      render();
      // In the week only some days and hours are in sight: the day and the event the reply is about scroll into view.
      if(rangeMode==='week' && view==='home' && (next?.focus || newCard))scrollWeek();
    },
    // The Mac bar writes only while this window is not in the middle of an edit of its own: an open editor is flushed and closed first (as
    // for the card's buttons), because its form would otherwise write the old values back over the change; a drag in progress has to finish.
    settleEditor:()=>!drag,
    openCapture:()=>openCapture('text'),
    select:(ids,options={})=>{
      const list=(Array.isArray(ids)?ids:ids?[ids]:[]).filter(id=>state.tasks.some(task=>task.id===id));
      extraSelected.clear();selectedTaskId=list.at(-1)||null;list.slice(0,-1).forEach(id=>extraSelected.add(id));
      if(options.render!==false)render();else notifyHost();
    },
    setReminderLead:chatSetLead,
    speech:{supported:speechSupported,start:startChatSpeech,stop:finishChatSpeech,cancel:()=>stopChatSpeech(true)},
    setPanelOpen(open){document.documentElement.classList.toggle('chat-open',!!open);placeRangeCard();scheduleTimelineFit();},
    toast,
    esc,
    category:id=>({...category(id)}),
    wide:()=>workspaceWide()
  });
  $('calendarOverview').addEventListener('scroll',()=>{coverWeekPanes();placeRangeCard();},{passive:true});
  window.addEventListener('resize',()=>{rangeUnit=0;placeRangeCard();});
  requestAnimationFrame(placeRangeCard);
  applySettings();render();
  requestAnimationFrame(scrollTimeline);
  if(!persistenceAvailable){savedLocally=false;document.querySelector('.local-note').textContent='○ 暂未保存，请重试';}
})();
