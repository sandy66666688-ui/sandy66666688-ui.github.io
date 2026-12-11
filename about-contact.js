(() => {
  const wechatImage = new URL('assets/contact-wechat.png', document.currentScript.src);
  const template = document.createElement('template');
  template.innerHTML = `<dialog class="contact-dialog" id="contact-dialog" aria-labelledby="contact-title">
    <div class="contact-dialog-header">
      <h2 id="contact-title" tabindex="-1" autofocus>通讯联系</h2>
      <form method="dialog">
        <button class="contact-icon-button" type="submit" aria-label="关闭通讯联系">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
        </button>
      </form>
    </div>
    <a class="contact-option" id="contact-mail-link" href="mailto:2918670981@qq.com">
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>
      <span>邮箱联系</span>
      <svg class="contact-option-indicator" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg>
    </a>
    <div class="contact-mail-fallback" id="contact-mail-fallback" hidden>
      <p>写信窗口没有打开？可以复制地址，或用网页邮箱写信。</p>
      <div class="contact-value">
        <span id="contact-email">2918670981@qq.com</span>
        <button class="contact-icon-button" type="button" data-copy-contact="contact-email" data-copy-status="contact-mail-status" data-copy-success="邮箱地址已复制" aria-label="复制邮箱地址" title="复制邮箱地址">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>
        </button>
      </div>
      <div class="contact-mail-alternatives">
        <a href="https://outlook.office.com/mail/deeplink/compose?to=2918670981%40qq.com" target="_blank" rel="noopener noreferrer">Outlook 网页写信</a>
        <a href="https://mail.qq.com/" target="_blank" rel="noopener noreferrer">打开 QQ 邮箱</a>
      </div>
      <p class="contact-copy-status" id="contact-mail-status" role="status"></p>
    </div>
    <details class="contact-method" name="contact-method">
      <summary class="contact-option">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 15a7.3 7.3 0 0 1-2.1-.3L4 17l1-3.7A5.4 5.4 0 0 1 3 9c0-3.3 3.1-6 7-6 3.2 0 5.9 1.8 6.7 4.3"/><path d="M21 14.5c0 1.3-.6 2.4-1.6 3.3L20 21l-3.3-1.7c-.7.1-1.2.2-1.7.2-3.3 0-6-2.2-6-5s2.7-5 6-5 6 2.2 6 5Z"/></svg>
        <span>微信联系</span>
        <svg class="contact-option-indicator" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </summary>
      <div class="contact-wechat">
        <div class="contact-qr-frame">
          <img width="958" height="1415" loading="lazy" alt="Sandy.语的微信个人二维码">
        </div>
        <p>打开微信扫一扫，添加 Sandy.语</p>
      </div>
    </details>
    <details class="contact-method" name="contact-method">
      <summary class="contact-option">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 3h-3C3.7 3 3 3.7 3 4.5 3 13.6 10.4 21 19.5 21c.8 0 1.5-.7 1.5-1.5v-3l-5-2-1.5 2a12.1 12.1 0 0 1-7-7l2-1.5-2-5Z"/></svg>
        <span>电话联系</span>
        <svg class="contact-option-indicator" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </summary>
      <div class="contact-value">
        <span id="contact-number">13599876069</span>
        <button class="contact-icon-button" type="button" data-copy-contact="contact-number" data-copy-status="contact-copy-status" data-copy-success="号码已复制" aria-label="复制电话号码" title="复制电话号码">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>
        </button>
      </div>
      <p class="contact-copy-status" id="contact-copy-status" role="status"></p>
    </details>
  </dialog>`;
  const dialog = template.content.firstElementChild;
  if (typeof dialog.showModal !== 'function') return;
  dialog.querySelector('.contact-qr-frame img').src = wechatImage.href;
  document.body.append(dialog);

  const mailFallback = dialog.querySelector('#contact-mail-fallback');
  const methods = dialog.querySelectorAll('details');
  const statuses = dialog.querySelectorAll('[role="status"]');
  let opener;

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const trigger = event.composedPath().find((element) => element instanceof HTMLElement && element.hasAttribute('data-open-contact'));
    if (!trigger) return;
    event.preventDefault();
    opener = trigger;
    methods.forEach((method) => { method.open = false; });
    statuses.forEach((status) => { status.textContent = ''; });
    mailFallback.hidden = true;
    dialog.showModal();
  });

  dialog.addEventListener('close', () => opener?.focus({ preventScroll: true }));

  dialog.querySelector('#contact-mail-link').addEventListener('click', () => {
    methods.forEach((method) => { method.open = false; });
    mailFallback.hidden = false;
  });

  methods.forEach((method) => {
    method.querySelector('summary').addEventListener('click', () => { mailFallback.hidden = true; });
  });

  dialog.querySelectorAll('[data-copy-contact]').forEach((button) => {
    const value = dialog.querySelector('#' + button.dataset.copyContact);
    const status = dialog.querySelector('#' + button.dataset.copyStatus);
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(value.textContent.trim());
        status.textContent = button.dataset.copySuccess;
      } catch {
        status.textContent = '复制失败，请长按或选中文字复制。';
      }
    });
  });
})();
