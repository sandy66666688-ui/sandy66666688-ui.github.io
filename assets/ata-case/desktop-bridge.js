// Only the bundled macOS WebView installs ATA_NATIVE and this reply-capable handler.
(() => {
  'use strict';
  const handler = window.webkit?.messageHandlers?.ataDesktop;
  if (!window.ATA_NATIVE || !handler) return;
  // Unscoped device keys: the guest notebook, the capture draft and the 左栏查看方式 preference.
  const legacyKeys = new Set(['ata.notebook.v1', 'ata.capture.draft.v1', 'ata.sideView.v1']);
  const scopedKey = /^ata\.cloud\.(development|production)\.[a-zA-Z0-9_-]{1,80}\.[a-zA-Z0-9_-]{1,80}\.(state|draft|replica|migration|backup|quarantine)$/;
  const authNamespace = /^ata\.auth\.(development|production)\.[a-zA-Z0-9_-]{1,80}$/;
  const environment = window.ATA_NATIVE.environment || 'development';
  const allowed = key => typeof key === 'string' && (legacyKeys.has(key) || (scopedKey.test(key) && key.split('.')[2] === environment));
  const cache = Object.fromEntries(Object.entries(window.ATA_NATIVE.storage || {}).filter(([key]) => allowed(key)));
  const durable = { ...cache };
  const errors = new Map();
  const revisions = new Map();
  let queue = Promise.resolve();
  let authQueue = Promise.resolve();
  let owlVisible = window.ATA_NATIVE.owlVisible !== false;
  const updateOwlVisibility = visible => {
    owlVisible = visible;
    window.dispatchEvent(new CustomEvent('ata-owl-visibility', { detail: { visible } }));
  };
  const send = message => Promise.resolve(handler.postMessage(message));
  const report = (key, status, error) => window.dispatchEvent(new CustomEvent('ata-storage', { detail: { key, status, error } }));
  const write = (key, value) => {
    if (!allowed(key)) throw new Error('不能保存这个项目。');
    if (window.ATA_NATIVE.storageError) throw new Error(window.ATA_NATIVE.storageError);
    const revision = (revisions.get(key) || 0) + 1;
    revisions.set(key, revision);
    if (value === null) delete cache[key]; else cache[key] = value;
    report(key, 'pending');
    queue = queue.then(async () => {
      try {
        const result = await send({ action: 'saveStorage', key, value });
        if (!result?.ok) throw new Error(result?.error || '暂时无法保存到本机。');
        if (value === null) delete durable[key]; else durable[key] = value;
        errors.delete(key);
        if (revisions.get(key) === revision) report(key, 'saved');
      } catch (error) {
        errors.set(key, error.message);
        if (revisions.get(key) === revision) {
          if (value === null && durable[key] !== undefined) cache[key] = durable[key];
          report(key, 'error', error.message);
        }
      }
    });
  };
  const auth = (action, namespace, session) => {
    if (typeof namespace !== 'string' || !authNamespace.test(namespace) || namespace.split('.')[2] !== environment) {
      return Promise.reject(new Error('登录存储范围无效。'));
    }
    let snapshot;
    if (action === 'setSession') {
      try {
        if (!session || typeof session !== 'object' || Array.isArray(session) ||
            typeof session.access_token !== 'string' || !session.access_token ||
            typeof session.refresh_token !== 'string' || !session.refresh_token) throw new Error('登录会话无效。');
        snapshot = JSON.parse(JSON.stringify(session));
      } catch { return Promise.reject(new Error('登录会话无效。')); }
    }
    const result = authQueue.then(async () => {
      const response = await send({ action, namespace, ...(snapshot ? { session: snapshot } : {}) });
      if (!response?.ok) throw new Error(response?.error || '暂时无法访问安全登录存储。');
      return action === 'getSession' ? response.session ?? null : undefined;
    });
    authQueue = result.catch(() => {});
    return result;
  };
  const api = {
    send,
    get owlVisible() { return owlVisible; },
    async setOwlVisible(visible) {
      if (typeof visible !== 'boolean') throw new Error('猫头鹰显示状态无效。');
      const result = await send({ action: 'setCollapsed', collapsed: !visible });
      if (!result?.ok || typeof result.collapsed !== 'boolean') throw new Error(result?.error || '暂时无法切换猫头鹰，请重试。');
      updateOwlVisibility(!result.collapsed);
      return { ok: true, visible: owlVisible };
    },
    storage: {
      getItem(key) {
        if (window.ATA_NATIVE.storageError) throw new Error(window.ATA_NATIVE.storageError);
        return allowed(key) ? cache[key] ?? null : null;
      },
      setItem(key, value) {
        write(key, String(value));
      },
      removeItem(key) { write(key, null); },
      flush() { return api.flush(); }
    },
    authStore: {
      get(namespace) { return auth('getSession', namespace); },
      set(namespace, session) { return auth('setSession', namespace, session); },
      remove(namespace) { return auth('removeSession', namespace); }
    },
    async flush({ retry = false } = {}) {
      if (retry) for (const key of errors.keys()) write(key, cache[key] ?? null);
      let pending;
      do { pending = queue; await pending; } while (pending !== queue);
      return !errors.size && !window.ATA_NATIVE.storageError;
    },
    receive(message) {
      if (message?.action === 'owlVisibility' && typeof message.visible === 'boolean') updateOwlVisibility(message.visible);
      window.dispatchEvent(new CustomEvent('ata-desktop', { detail: message }));
    }
  };
  window.ATADesktop = api;
  document.documentElement.classList.add('is-desktop');
})();
