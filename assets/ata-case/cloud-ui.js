/* Account and sync controls. All remote/user content is inserted as text. */
(function (root) {
  'use strict';
  const text = (value) => value == null ? '' : String(value);
  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = text(content);
    return node;
  }
  function button(label, action, className = 'outline-button') {
    const node = element('button', className, label);
    node.type = 'button';
    if (action) node.addEventListener('click', action);
    return node;
  }
  // Shared with the sign-in gate (auth-gate.js), so both surfaces word a server error the same way.
  function readableError(error) {
    const message = text(error?.message || error || '操作未完成，请稍后重试。');
    if (/invalid login credentials/i.test(message)) return '邮箱或密码不正确，请检查后重试。';
    if (/email not confirmed/i.test(message)) return '邮箱尚未验证，请先完成邮件验证后再登录。';
    if (/rate limit|too many requests|after .*seconds/i.test(message)) return '请求有些频繁，请稍等片刻再试。';
    if (/network|failed to fetch|load failed|offline/i.test(message)) return '暂时无法连接云端，请检查网络后重试。未上传的记录仍留在本账号的本机缓存中。';
    if (/invalid.*token|token.*expired|otp.*expired/i.test(message)) return '验证码或验证链接无效或已过期，请重新获取。';
    return message.slice(0, 600);
  }
  function mount(controller) {
    if (document.getElementById('ataAccountDialog')) throw new Error('账号界面已经打开。');
    let snapshot = controller.getStatus();
    let opened = false, busy = false, previousFocus = null, mode = 'signin', rememberedEmail = '';
    let renderedKey = '', destroyed = false, signOutConfirming = false, reauth = false, opening = false, migrationRequested = false;
    let popoverOpen = false, popoverConfirming = false, popoverError = '', popoverKey = '';
    const accountMount = document.getElementById('globalAccountMount');
    const trigger = button('登录 / 注册', onTrigger, 'outline-button ata-account-trigger');
    const triggerAvatar = accountMount ? element('span', 'ata-account-avatar', 'ATA') : null;
    const triggerCopy = accountMount ? element('span', 'ata-account-trigger-copy') : null;
    const triggerLabel = accountMount ? element('strong', '', '登录 / 注册') : null;
    const triggerMeta = accountMount ? element('small', '', '本机使用') : null;
    if (accountMount) {
      triggerAvatar.setAttribute('aria-hidden', 'true');
      triggerCopy.append(triggerLabel, triggerMeta);
      trigger.replaceChildren(triggerAvatar, triggerCopy);
    }
    trigger.id = 'ataAccountButton';
    trigger.setAttribute('aria-label', '登录 / 注册');
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', 'ataAccountDialog');
    trigger.setAttribute('aria-expanded', 'false');
    (accountMount || document.querySelector('.topbar-actions') || document.body).append(trigger);
    const strip = element('div', 'ata-cloud-strip');
    strip.id = 'ataCloudStatus';
    const statusButton = button('', open, 'ata-sync-status');
    statusButton.setAttribute('aria-label', '查看云端同步状态');
    const stateLabel = element('span', 'ata-sync-label');
    stateLabel.setAttribute('role', 'status');
    stateLabel.setAttribute('aria-live', 'polite');
    statusButton.append(element('span', 'ata-sync-dot'), stateLabel);
    const scope = element('span', 'ata-sync-scope');
    const envBadge = element('span', 'ata-env-badge', '开发测试环境');
    strip.append(statusButton, scope, envBadge);
    const stripMount = document.getElementById('globalSyncMount');
    const main = document.querySelector('main');
    if (stripMount) stripMount.append(strip); else if (main) main.prepend(strip); else document.body.append(strip);

    const overlay = element('div', 'ata-account-backdrop');
    overlay.hidden = true;
    const dialog = element('section', 'ata-account-dialog paper-card');
    dialog.id = 'ataAccountDialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'ataAccountTitle');
    const heading = element('div', 'sheet-header');
    const title = element('h2', '', '账号与云端同步');
    title.id = 'ataAccountTitle';
    const closeButton = button('×', close, 'close-button');
    closeButton.setAttribute('aria-label', '关闭账号与同步');
    heading.append(title, closeButton);
    const environment = element('p', 'ata-environment-note');
    const content = element('div', 'ata-account-content');
    const feedback = element('p', 'ata-account-feedback');
    feedback.id = 'ataAccountFeedback';
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');
    feedback.hidden = true;
    dialog.append(heading, environment, content, feedback);
    overlay.append(dialog);
    document.body.append(overlay);
    overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
    document.addEventListener('keydown', onKeydown, true);
    // Signed-in accounts get a small panel attached to the account button;
    // signing in, recovery and sync details stay in the centered dialog.
    const popover = element('section', 'ata-account-popover');
    popover.id = 'ataAccountPopover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', '当前账号');
    popover.hidden = true;
    document.body.append(popover);
    const onOutsidePointer = (event) => { if (popoverOpen && !popover.contains(event.target) && !trigger.contains(event.target)) closePopover(false); };
    const onPopoverFocusOut = (event) => { if (popoverOpen && event.relatedTarget && !popover.contains(event.relatedTarget) && !trigger.contains(event.relatedTarget)) closePopover(false); };
    const placePopover = () => {
      if (!popoverOpen) return;
      const rect = trigger.getBoundingClientRect(), width = popover.offsetWidth, margin = 8;
      const alignEnd = rect.left + rect.width / 2 > window.innerWidth / 2;
      const left = Math.max(margin, Math.min(alignEnd ? rect.right - width : rect.left, window.innerWidth - width - margin));
      popover.style.left = `${Math.round(left)}px`;
      // A trigger low in the window (the sidebar foot) opens the panel upward instead.
      const below = window.innerHeight - rect.bottom - margin * 2, above = rect.top - margin * 2;
      popover.style.maxHeight = `${Math.max(160, Math.round(rect.top > window.innerHeight / 2 ? above : below))}px`;
      const openUp = rect.top > window.innerHeight / 2 && popover.offsetHeight > below;
      popover.style.top = `${Math.round(openUp ? Math.max(margin, rect.top - margin - popover.offsetHeight) : rect.bottom + margin)}px`;
      popover.dataset.align = alignEnd ? 'end' : 'start';
    };
    document.addEventListener('pointerdown', onOutsidePointer, true);
    popover.addEventListener('focusout', onPopoverFocusOut);
    window.addEventListener('resize', placePopover);
    const unsubscribe = controller.subscribe(() => { if (!destroyed) refresh(); });

    function labelFor(status) {
      if (!status.configured) return '仅在本机 · 云端未配置';
      if (status.cacheRecovery) return '账号缓存损坏 · 需要恢复';
      if (!status.user) return '仅在本机 · 未登录';
      if (status.recoveryPending) return '密码重置待完成 · 同步暂停';
      switch (status.status) {
        case 'synced': return '云端已同步';
        case 'syncing': return '正在同步到云端';
        case 'pending': return `待同步${status.pending ? ` · ${status.pending} 项` : ''}`;
        case 'error': return '云端同步失败';
        case 'conflict': return `修改冲突 · ${(status.conflicts || []).length} 项待处理`;
        case 'expired': return '登录已过期 · 请重新登录';
        default: return '本机记录 · 等待同步';
      }
    }
    function showFeedback(message, isError = false) {
      feedback.textContent = text(message);
      feedback.hidden = !message;
      feedback.classList.toggle('is-error', isError);
      feedback.setAttribute('role', isError ? 'alert' : 'status');
    }
    function setBusy(value) {
      busy = value;
      dialog.setAttribute('aria-busy', String(value));
      content.querySelectorAll('button, input').forEach((node) => { node.disabled = value; });
      closeButton.disabled = value;
    }
    async function run(action, onSuccess) {
      if (busy) return;
      showFeedback('正在处理…');
      setBusy(true);
      try {
        const result = await action();
        if (destroyed) return;
        showFeedback('');
        if (onSuccess) onSuccess(result);
      } catch (error) {
        if (!destroyed) {
          if (mode === 'signin' && error?.code === 'email_not_confirmed') { mode = 'verify-signup'; renderedKey = ''; }
          showFeedback(readableError(error), true);
        }
      } finally {
        if (!destroyed) { setBusy(false); refresh(); }
      }
    }
    // Pending edits are flushed before any account surface opens; a failed save keeps it closed.
    async function prepare() {
      if (destroyed || opening) return false;
      opening = true;
      try {
        return !(controller.prepareUI && await controller.prepareUI() === false);
      } catch (error) {
        stateLabel.textContent = `暂时无法打开账号：${readableError(error)}`;
        strip.dataset.state = 'error';
        return false;
      } finally { opening = false; }
    }
    function usesPopover(status = controller.getStatus()) {
      return !!(status.configured && status.user && !status.cacheRecovery && !status.recoveryPending && status.status !== 'expired');
    }
    function onTrigger() {
      if (popoverOpen) closePopover();
      else if (usesPopover()) openPopover();
      else open();
    }
    async function open() {
      if (destroyed || opened || opening) return false;
      if (!await prepare()) return false;
      if (destroyed || opened) return false;
      previousFocus = document.activeElement;
      if (controller.getStatus().recoveryPending) mode = 'password';
      opened = true;
      overlay.hidden = false;
      trigger.setAttribute('aria-controls', 'ataAccountDialog');
      trigger.setAttribute('aria-expanded', 'true');
      refresh(true);
      (content.querySelector('input') || closeButton).focus();
      return true;
    }
    function close() {
      if (!opened || busy) return;
      opened = false;
      overlay.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      signOutConfirming = false;
      migrationRequested = false;
      // Next time 同步详情 opens on the account details, not on an abandoned password form.
      if (mode === 'password' && !controller.getStatus().recoveryPending) mode = 'signin';
      showFeedback('');
      content.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]').forEach((node) => { node.value = ''; });
      previousFocus?.focus?.();
    }
    function onKeydown(event) {
      if (popoverOpen && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closePopover(); return; }
      if (!opened) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); }
      if (event.key === 'Tab') {
        event.stopImmediatePropagation();
        const nodes = [...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),a[href], [tabindex="0"]')].filter((node) => node.getClientRects().length);
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      }
    }
    function signOutNotes() {
      const count = snapshot.pending || 0;
      return [count ? `当前还有 ${count} 项未同步。退出后它们只保留在本账号的这台 Mac 上，不会立即出现在其他电脑；重新登录同一账号后继续上传。` : '退出后将隐藏当前账号的本机日程。下次登录同一账号时可恢复缓存并继续同步。', '切换账号后，不会把这个账号的缓存显示或导入给另一个账号。'];
    }
    async function openPopover() {
      if (popoverOpen || opened || !await prepare() || destroyed || opened || !usesPopover()) return;
      snapshot = controller.getStatus();
      popoverOpen = true; popoverConfirming = false; popoverError = ''; popoverKey = '';
      renderPopover();
      popover.hidden = false;
      trigger.setAttribute('aria-controls', 'ataAccountPopover');
      trigger.setAttribute('aria-expanded', 'true');
      placePopover();
      popover.querySelector('button')?.focus();
    }
    function closePopover(restoreFocus = true) {
      if (!popoverOpen || busy) return;
      popoverOpen = false; popoverConfirming = false; popoverError = '';
      popover.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus();
    }
    function openDetails() {
      closePopover();
      open();
    }
    // 修改密码 lives in the account menu and opens straight on the new-password form.
    async function openPasswordChange() {
      closePopover();
      const previousMode = mode;
      mode = 'password';
      if (!await open()) mode = previousMode;
    }
    async function signOutFromPopover() {
      if (busy) return;
      busy = true; popoverError = '';
      popover.setAttribute('aria-busy', 'true');
      popover.querySelectorAll('button').forEach((node) => { node.disabled = true; });
      try {
        await controller.signOut();
        if (destroyed) return;
        mode = 'signin'; reauth = false; signOutConfirming = false; rememberedEmail = ''; renderedKey = '';
        busy = false;
        closePopover();
      } catch (error) {
        if (!destroyed) popoverError = readableError(error);
      } finally {
        if (!destroyed) { busy = false; popoverKey = ''; popover.removeAttribute('aria-busy'); refresh(); }
      }
    }
    function renderPopover() {
      const email = snapshot.user?.email || '已登录账号';
      const conflicts = (snapshot.conflicts || []).length;
      const key = JSON.stringify([email, snapshot.status, snapshot.pending, conflicts, snapshot.migrationAvailable, popoverConfirming, popoverError]);
      if (key === popoverKey) return;
      popoverKey = key;
      const focusKey = popover.contains(document.activeElement) ? document.activeElement.dataset.focusKey : '';
      const identity = element('div', 'ata-popover-identity');
      const avatar = element('span', 'ata-popover-avatar', email.trim().charAt(0).toUpperCase() || 'ATA');
      avatar.setAttribute('aria-hidden', 'true');
      const copy = element('div', 'ata-popover-copy');
      const state = element('span', 'ata-popover-status');
      state.dataset.state = snapshot.status || 'local';
      state.append(element('span', 'ata-sync-dot'), element('span', '', labelFor(snapshot)));
      const address = element('strong', 'ata-popover-email', email);
      address.title = email;
      copy.append(address, state);
      identity.append(avatar, copy);
      const nodes = [identity];
      const notice = conflicts ? `有 ${conflicts} 项修改冲突待处理` : snapshot.migrationAvailable ? '可将旧本机日程导入这个账号' : snapshot.status === 'error' ? '云端同步失败，查看原因' : '';
      if (notice) { const link = button(`${notice} →`, openDetails, 'ata-popover-row ata-popover-notice'); link.dataset.focusKey = 'notice'; nodes.push(link); }
      if (popoverError) nodes.push(element('p', 'ata-inline-error', popoverError));
      if (popoverConfirming) {
        const [warning, help] = signOutNotes();
        const confirm = element('div', 'ata-popover-confirm');
        confirm.append(element('p', '', warning), element('p', '', help));
        const yes = button('确认退出', signOutFromPopover, 'ata-popover-row primary-button'); yes.dataset.focusKey = 'confirm';
        const no = button('取消', () => { popoverConfirming = false; popoverError = ''; renderPopover(); popover.querySelector('[data-focus-key="signout"]')?.focus(); }, 'ata-popover-row');
        no.dataset.focusKey = 'cancel';
        nodes.push(confirm, yes, no);
      } else {
        const details = button('同步详情', openDetails, 'ata-popover-row'); details.dataset.focusKey = 'details';
        const password = button('修改密码', openPasswordChange, 'ata-popover-row'); password.dataset.focusKey = 'password';
        const signOut = button('退出登录', () => { popoverConfirming = true; renderPopover(); popover.querySelector('[data-focus-key="confirm"]')?.focus(); }, 'ata-popover-row ata-popover-signout');
        signOut.dataset.focusKey = 'signout';
        nodes.push(details, password, signOut);
      }
      popover.replaceChildren(...nodes);
      if (focusKey) popover.querySelector(`[data-focus-key="${focusKey}"]`)?.focus();
      placePopover();
    }
    function changeMode(next) {
      if (busy) return;
      rememberedEmail = content.querySelector('input[type="email"]')?.value.trim() || rememberedEmail;
      mode = next; showFeedback(''); refresh(true);
      content.querySelector('input')?.focus();
    }
    function addInput(form, label, type, name, autoComplete) {
      const wrapper = element('label', 'ata-auth-field', label);
      const input = element('input');
      input.id = `ataAuth${name}`;
      input.name = name;
      input.type = type;
      input.required = true;
      input.autocomplete = autoComplete;
      if (type === 'email') { input.value = rememberedEmail; input.maxLength = 254; input.autocapitalize = 'none'; input.spellcheck = false; }
      if (type === 'password') { input.minLength = 8; input.maxLength = 128; }
      if (name === 'Code') { input.maxLength = 4096; input.autocapitalize = 'none'; input.spellcheck = false; input.placeholder = '填写邮件中的数字验证码'; }
      wrapper.append(input); form.append(wrapper); return input;
    }
    function renderAuth() {
      const signedIn = !!snapshot.user;
      const titles = { signin: '登录，接着写下去', signup: '注册你的 ATA 账号', recover: '找回密码', 'verify-signup': '验证注册邮箱', 'verify-recovery': '验证身份', password: '设置新密码' };
      if ((mode === 'signin' || mode === 'signup') && !reauth) {
        const tabs = element('div', 'range-switch ata-auth-switch');
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', '登录或注册');
        [['signin', '登录'], ['signup', '注册']].forEach(([value, label]) => {
          const tab = button(label, () => { if (mode !== value) changeMode(value); }, '');
          tab.id = `ataAuthTab-${value}`;
          tab.setAttribute('role', 'tab');
          tab.setAttribute('aria-selected', String(mode === value));
          tab.setAttribute('aria-controls', 'ataAuthPanel');
          tab.tabIndex = mode === value ? 0 : -1;
          tab.addEventListener('keydown', (event) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            changeMode(value === 'signin' ? 'signup' : 'signin');
            content.querySelector('.ata-auth-switch [aria-selected="true"]')?.focus();
          });
          tabs.append(tab);
        });
        content.append(tabs);
      }
      content.append(element('h3', 'ata-section-title', titles[mode] || titles.signin));
      const intro = mode === 'signin' ? '使用你注册的 ATA 账号和 ATA 密码登录；邮箱本身的密码不能直接用于 ATA。未登录的旧日程会保留，登录后可选择是否导入。'
        : mode === 'signup' ? '为 ATA 单独设置至少 8 位的密码，完成邮箱验证后即可使用账号同步。'
          : mode === 'recover' ? '填写 ATA 注册邮箱，申请密码重置邮件。'
            : mode === 'verify-signup' ? `请查看 ${rememberedEmail || '你的邮箱'} 最新的注册验证邮件，在下方输入数字验证码，完成验证并登录。`
              : mode === 'verify-recovery' ? `请查看 ${rememberedEmail || '你的邮箱'} 最新的密码重置邮件，在下方输入数字验证码。验证通过后，再设置并保存新密码。`
              : '使用新密码后，可在其他 Mac 上重新登录。';
      content.append(element('p', 'ata-account-help', intro));
      if (mode.startsWith('verify-')) content.append(element('p', 'ata-account-help', '旧邮件只有链接时，可右键复制验证链接并粘贴到下方，无需打开网页。请勿向他人提供验证码或链接。'));
      if (mode === 'verify-signup') content.append(element('p', 'ata-account-help', '若已完成注册，请返回登录或找回密码。重复注册不会更改原来的 ATA 密码。'));
      const form = element('form', 'ata-auth-form');
      if ((mode === 'signin' || mode === 'signup') && !reauth) { form.id = 'ataAuthPanel'; form.setAttribute('role', 'tabpanel'); form.setAttribute('aria-labelledby', `ataAuthTab-${mode}`); }
      let email, password, code, confirmation;
      if (['signin', 'signup', 'recover', 'verify-signup', 'verify-recovery'].includes(mode)) email = addInput(form, '邮箱', 'email', 'Email', 'email');
      if (['signin', 'signup', 'password'].includes(mode)) password = addInput(form, mode === 'password' ? '新密码（至少 8 位）' : '密码（至少 8 位）', 'password', 'Password', mode === 'signin' ? 'current-password' : 'new-password');
      if (mode === 'signup' || mode === 'password') confirmation = addInput(form, '再次输入密码', 'password', 'Confirmation', 'new-password');
      if (mode.startsWith('verify-')) code = addInput(form, '验证码', 'text', 'Code', 'one-time-code');
      const submitLabels = { signin: '登录', signup: '注册并发送验证邮件', recover: '发送重置邮件', 'verify-signup': '验证并登录', 'verify-recovery': '验证身份', password: '保存新密码' };
      const submit = button(submitLabels[mode], null, 'primary-button'); submit.type = 'submit'; form.append(submit);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (busy || !form.reportValidity()) return;
        if (confirmation && password.value !== confirmation.value) { showFeedback('两次输入的密码不一致，请重新输入。', true); confirmation.focus(); return; }
        if (email) rememberedEmail = email.value.trim();
        const submittedMode = mode;
        const secret = password?.value;
        const token = code?.value.trim();
        if (code) code.value = '';
        run(async () => {
          if (submittedMode === 'signin') return controller.signIn(rememberedEmail, secret);
          if (submittedMode === 'signup') return controller.signUp(rememberedEmail, secret);
          if (submittedMode === 'recover') return controller.recover(rememberedEmail);
          if (submittedMode.startsWith('verify-')) return controller.verify(rememberedEmail, token, submittedMode === 'verify-recovery' ? 'recovery' : 'signup');
          return controller.updatePassword(secret);
        }, (result) => {
          if (password) password.value = '';
          if (confirmation) confirmation.value = '';
          if (code) code.value = '';
          if (submittedMode === 'signup' && result?.alreadyRegistered) { mode = 'signin'; showFeedback('这个邮箱已经注册过了，不会再发验证码，请直接登录。'); }
          else if (submittedMode === 'signup' && !controller.getStatus().user) { mode = 'verify-signup'; showFeedback('注册请求已受理，请查看邮箱中的验证邮件。若未收到，请检查垃圾邮件或稍后重试。'); }
          else if (submittedMode === 'recover') { mode = 'verify-recovery'; showFeedback('重置请求已受理。若该邮箱符合条件，请查看最新的密码重置邮件；未收到时可检查垃圾邮件或稍后重试。'); }
          else if (submittedMode === 'verify-recovery') { mode = 'password'; showFeedback('身份已验证，请设置新密码。'); }
          else { mode = 'signin'; reauth = false; showFeedback(submittedMode === 'password' ? '新密码已保存。' : '已登录，正在读取本账号的日程。'); }
          renderedKey = '';
        });
      });
      content.append(form);
      const links = element('div', 'ata-auth-links');
      if (mode === 'signin') {
        links.append(button('忘记密码', () => changeMode('recover'), 'text-button'), button('验证注册邮箱', () => changeMode('verify-signup'), 'text-button'));
      } else if (mode === 'recover') links.append(button('返回登录', () => changeMode('signin'), 'text-button'));
      else if (mode.startsWith('verify-')) {
        links.append(button(mode === 'verify-signup' ? '重新发送验证邮件' : '重新发送重置邮件', () => {
          if (!email.reportValidity()) return;
          rememberedEmail = email.value.trim();
          run(() => mode === 'verify-recovery' ? controller.recover(rememberedEmail) : controller.resendSignup(rememberedEmail), () => showFeedback('重发请求已受理。若该邮箱符合验证条件，请稍候查看收件箱和垃圾邮件。'));
        }, 'text-button'));
        links.append(button(mode === 'verify-signup' ? '已验证邮箱，返回登录' : '返回登录', () => changeMode('signin'), 'text-button'));
        if (mode === 'verify-signup') links.append(button('忘记密码', () => changeMode('recover'), 'text-button'));
      } else if (mode === 'password' && signedIn) links.append(button(snapshot.recoveryPending ? '稍后完成（同步暂停）' : '稍后修改', () => snapshot.recoveryPending ? changeMode('signin') : close(), 'text-button'));
      content.append(links);
    }
    function renderCacheRecovery() {
      content.append(element('h3', 'ata-section-title', '恢复账号缓存'));
      content.append(element('p', '', snapshot.cacheRecovery.email || '当前账号'));
      content.append(element('p', 'ata-account-help', '损坏的缓存会先完整备份到本机，再从云端重新读取。尚未上传的记录仅保留在损坏备份中，不会自动恢复；原本机日程和其他账号不受影响。'));
      const actions = element('div', 'ata-account-actions');
      actions.append(button('备份损坏缓存并从云端恢复', () => run(() => controller.recoverCache(), () => { reauth = false; mode = 'signin'; renderedKey = ''; showFeedback('损坏缓存已备份，正在从云端恢复。'); }), 'primary-button'));
      actions.append(button('暂不恢复', () => controller.cancelCacheRecovery(), 'text-button'));
      content.append(actions);
    }
    function renderUnconfigured() {
      content.append(element('h3', 'ata-section-title', '先连接云端，日程才能跨电脑使用'));
      if (snapshot.error) content.append(element('p', 'ata-inline-error', readableError(snapshot.error)));
      content.append(element('p', 'ata-account-help', '目前可继续在本机记事，记录不会自动上传。此应用还没有配置账号与同步服务。'));
      const steps = element('ol', 'ata-setup-steps');
      ['为开发测试和正式使用分别创建 Supabase 项目。', '按项目中的 docs/CLOUD_SETUP.md 完成数据库与邮箱设置。', '填入对应环境的项目网址和公开客户端密钥，再构建应用。'].forEach((line) => steps.append(element('li', '', line)));
      content.append(steps, element('p', 'ata-account-help', '正式使用前，请在测试环境验证注册、同步及账号隔离。管理员密钥不应填入应用。'));
    }
    function renderMigration() {
      const section = element('section', 'ata-migration-note');
      section.append(element('h3', 'ata-section-title', '将旧本机日程带入这个账号？'));
      section.append(element('p', '', '导入前会保留本机备份，再合并到当前账号。已有的云端日程会保留；同一份旧数据会识别来源，避免重复导入。'));
      section.append(element('p', 'ata-account-help', `请确认这些记录属于 ${snapshot.user?.email || '当前账号'}。联网后，它们会同步到登录此账号的其他 Mac。`));
      const actions = element('div', 'ata-account-actions');
      actions.append(button('备份并导入旧日程', () => run(() => controller.migrateLegacy(), () => { migrationRequested = false; showFeedback('旧日程已导入本账号，云端进度见同步状态。'); }), 'primary-button'));
      actions.append(button('暂不导入', () => run(() => controller.skipMigration(), () => { migrationRequested = false; showFeedback('旧日程仍保留在未登录的本机记录中，可在这里稍后导入。'); })));
      section.append(actions); return section;
    }
    function recordInfo(input) {
      if (!input || input.deleted === true) return { deleted: true };
      let record = input.payload || input.value || input.data || input;
      if (!record || record.deleted === true) return { deleted: true };
      if (record.settings || record.font || input.kind === 'settings') {
        const settings = record.settings || record;
        const labels = { standard: '标准字号', large: '大字', xlarge: '超大字' };
        return { title: '日程本设置', body: labels[settings.font] || '显示设置已修改' };
      }
      const card = record.card || record;
      const task = record.task || card.fields || {};
      const categoryLabels = { work: '工作', life: '生活', health: '健康', social: '社交', learn: '学习', other: '其他' };
      const laneLabel = Number.isInteger(task.lane) ? `第 ${task.lane} 列` : { single: '自动列位', left: '左列', right: '右列' }[task.lane];
      const cardStatus = { pending_confirmation: '语音待确认', cancelled: '仅保留记录', written: '已加入日程' }[card.formalWriteStatus];
      const metadata = [task.date, task.start == null ? '未定时间' : `${String(Math.floor(task.start / 60)).padStart(2, '0')}:${String(task.start % 60).padStart(2, '0')}`, task.duration ? `${task.duration} 分钟` : '', task.status ? ({ planned: '计划中', in_progress: '进行中', completed: '已完成', postponed: '已推迟' }[task.status] || task.status) : cardStatus, categoryLabels[task.category], laneLabel, task.durationEstimated ? '时长待补充' : ''].filter(Boolean).join(' · ');
      return { title: task.title || card.fields?.title || card.title || '办事卡片', body: card.rawInput || card.processedContent || '', metadata };
    }
    function conflictPreview(label, info) {
      const block = element('div', 'ata-conflict-version');
      block.append(element('h4', '', label));
      if (info.deleted) block.append(element('p', 'ata-deleted-version', '此版本已删除'));
      else {
        block.append(element('strong', '', info.title));
        if (info.metadata) block.append(element('p', 'ata-account-help', info.metadata));
        if (info.body) { const body = element('p', 'ata-conflict-content', info.body); body.tabIndex = 0; block.append(body); }
      }
      return block;
    }
    function renderConflicts() {
      const section = element('section', 'ata-conflicts');
      section.append(element('h3', 'ata-section-title', '同一条记录有不同修改'));
      section.append(element('p', 'ata-account-help', '下面的两个版本都会保留到你做出选择。请选择需要继续使用的内容。其他没有冲突的记录仍可同步。'));
      (snapshot.conflicts || []).forEach((conflict) => {
        const local = recordInfo(conflict.deleted ? null : conflict.local);
        const remote = recordInfo(conflict.remoteDeleted ? null : conflict.remote);
        const card = element('article', 'ata-conflict-card');
        card.dataset.conflictId = text(conflict.id);
        const compare = element('div', 'ata-conflict-compare');
        compare.append(conflictPreview('这台 Mac', local), conflictPreview('云端最新', remote));
        card.append(compare);
        if (local.deleted || remote.deleted) card.append(element('p', 'ata-deletion-warning', '这里包含删除操作。选择已删除的版本会移除这条记录；选择保留内容会恢复它。'));
        const actions = element('div', 'ata-account-actions');
        const resolve = (choice) => run(() => controller.resolveConflict(conflict.id, choice), () => showFeedback('已记录你的选择，等待同步完成。'));
        actions.append(button(local.deleted ? '采用本机删除' : '保留本机版本', () => resolve('local')));
        actions.append(button(remote.deleted ? '采用云端删除' : '保留云端版本', () => resolve('remote')));
        const isSettings = (conflict.kind === 'settings') || !!(conflict.local?.settings || conflict.remote?.settings || conflict.local?.font || conflict.remote?.font) || /^settings(?:$|:)/.test(text(conflict.id));
        if (!local.deleted && !remote.deleted && !isSettings) actions.append(button('两份都保留', () => resolve('both'), 'primary-button'));
        else card.append(element('p', 'ata-account-help', isSettings ? '设置只能采用一个版本。' : '删除的版本没有内容可复制，因此这里不能生成两份。'));
        card.append(actions); section.append(card);
      });
      return section;
    }
    function renderAccount() {
      const identity = element('div', 'ata-account-identity');
      identity.append(element('span', 'ata-account-help', '当前登录'), element('strong', '', snapshot.user?.email || '已登录账号'));
      content.append(identity);
      const status = element('div', `ata-sync-detail state-${snapshot.status || 'local'}`);
      status.append(element('strong', '', labelFor(snapshot)));
      const statusHelp = {
        synced: '本次同步已完成。在另一台 Mac 登录同一账号，即可读取云端记录。',
        pending: '这些修改正在等待上传。断网时仍可记事；网络恢复后会自动重试。',
        syncing: '正在上传本机修改，并接收其他 Mac 上的修改。',
        error: '本机保存与云端同步是两件事。请查看日程栏的本机保存结果；未上传的修改会在联网后重试。',
        conflict: '部分记录在不同设备上有不同修改。请在下方比较版本后选择。',
        expired: '请重新登录以恢复同步。未上传的修改保留在当前账号的本机缓存中。'
      };
      status.append(element('p', 'ata-account-help', snapshot.recoveryPending ? '请先完成新密码设置。完成前自动同步暂停，本机记录会保留。' : statusHelp[snapshot.status] || '本机保存结果显示在日程栏，云端上传结果显示在这里。'));
      if (snapshot.pending > 0 && snapshot.status !== 'pending') status.append(element('p', 'ata-account-help', `还有 ${snapshot.pending} 项修改待上传。`));
      if (snapshot.error) status.append(element('p', 'ata-inline-error', readableError(snapshot.error)));
      content.append(status);
      if (snapshot.recoveryPending) {
        content.append(button('继续设置新密码', () => changeMode('password'), 'primary-button'));
      } else if (snapshot.status === 'expired') {
        content.append(button('重新登录', () => { mode = 'signin'; reauth = true; rememberedEmail = snapshot.user?.email || ''; showFeedback(''); refresh(true); }, 'primary-button'));
      } else {
        const actions = element('div', 'ata-account-actions');
        actions.append(button('立即同步', () => run(() => controller.sync(), () => showFeedback('同步检查已完成，请查看最新状态。'))));
        if (snapshot.status === 'error') actions.append(button('重新登录', () => { mode = 'signin'; reauth = true; rememberedEmail = snapshot.user?.email || ''; showFeedback(''); refresh(true); }, 'text-button'));
        content.append(actions);
      }
      if (!snapshot.recoveryPending) {
        if (snapshot.migrationAvailable || snapshot.migrationDeferred && migrationRequested) content.append(renderMigration());
        else if (snapshot.migrationDeferred) content.append(button('稍后导入旧本机日程', () => { migrationRequested = true; showFeedback(''); refresh(true); }, 'text-button'));
      }
      if ((snapshot.conflicts || []).length && !snapshot.recoveryPending) content.append(renderConflicts());
      const exit = element('div', 'ata-signout');
      if (signOutConfirming) {
        const [warning, help] = signOutNotes();
        exit.append(element('p', '', warning), element('p', 'ata-account-help', help));
        const exitActions = element('div', 'ata-account-actions');
        exitActions.append(button('确认退出', () => run(() => controller.signOut(), () => { mode = 'signin'; reauth = false; signOutConfirming = false; rememberedEmail = ''; renderedKey = ''; showFeedback('已退出。当前显示未登录的本机记录。'); })));
        exitActions.append(button('继续使用当前账号', () => { signOutConfirming = false; refresh(true); }, 'text-button'));
        exit.append(exitActions);
      } else exit.append(button('退出登录 / 切换账号', () => { signOutConfirming = true; showFeedback(''); refresh(true); }, 'text-button'));
      content.append(exit);
    }
    function refresh(force = false) {
      snapshot = controller.getStatus();
      const accountLabel = snapshot.user ? '账号与同步' : '登录 / 注册';
      const email = snapshot.user?.email || '';
      trigger.setAttribute('aria-label', accountLabel);
      if (accountMount) {
        triggerLabel.textContent = accountLabel;
        triggerMeta.textContent = email || '本机使用';
        triggerAvatar.textContent = email ? email.trim().charAt(0).toUpperCase() || 'ATA' : 'ATA';
      } else trigger.textContent = accountLabel;
      stateLabel.textContent = labelFor(snapshot);
      strip.dataset.state = snapshot.status || 'local';
      scope.textContent = snapshot.user ? '本机保存结果见日程栏 · 云端按账号同步' : '登录后可在其他 Mac 继续使用';
      envBadge.hidden = snapshot.environment === 'production';
      envBadge.textContent = snapshot.environment === 'production' ? '' : '开发测试环境';
      environment.hidden = snapshot.environment === 'production';
      environment.textContent = '这是开发测试环境。测试账号和日程与正式环境分开。';
      if (popoverOpen) {
        if (!usesPopover(snapshot)) closePopover(popover.contains(document.activeElement));
        else renderPopover();
      }
      if (!opened) return;
      // Preserve typed passwords and cursor position across background status changes.
      const accountView = snapshot.user && !['password', 'verify-recovery'].includes(mode) && !reauth;
      const key = JSON.stringify([snapshot.configured, snapshot.user?.id || '', mode, reauth, snapshot.cacheRecovery, accountView ? snapshot : null, signOutConfirming, migrationRequested]);
      if (!force && key === renderedKey) return;
      renderedKey = key;
      content.replaceChildren();
      if (!snapshot.configured) renderUnconfigured();
      else if (snapshot.cacheRecovery) renderCacheRecovery();
      else if (accountView) renderAccount();
      else renderAuth();
      if (busy) content.querySelectorAll('button, input').forEach((node) => { node.disabled = true; });
    }
    refresh();
    return {
      open, close,
      destroy() { destroyed = true; unsubscribe?.(); document.removeEventListener('keydown', onKeydown, true); document.removeEventListener('pointerdown', onOutsidePointer, true); window.removeEventListener('resize', placePopover); trigger.remove(); strip.remove(); overlay.remove(); popover.remove(); }
    };
  }
  root.ATACloudUI = { mount, readableError };
})(typeof window !== 'undefined' ? window : globalThis);
