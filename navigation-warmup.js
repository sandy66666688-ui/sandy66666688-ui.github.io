(() => {
  const selectors = [
    '.home-pill-secondary', '.showcase-card', '.portfolio-card a',
    '.recent-card a', '.site-header a', '.welcome-header a',
  ];
  const eligible = selectors.map(selector => `${selector}[href]`).join(', ');
  const excluded = '[data-open-contact], [download], [target]:not([target="_self"]), [href*="#"], [href*="?"]';

  function destination(link) {
    if (!link || link.matches(excluded)) return null;
    const url = new URL(link.href);
    if (!/^https?:$/.test(url.protocol) || url.origin !== location.origin ||
        url.pathname === location.pathname) return null;
    return url.pathname;
  }

  function addRules(rules) {
    const tag = document.createElement('script');
    tag.type = 'speculationrules';
    tag.textContent = JSON.stringify(rules);
    document.head.append(tag);
  }

  function start() {
    const connection = navigator.connection;
    if (connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType ?? '')) return;
    if (HTMLScriptElement.supports?.('speculationrules')) {
      addRules({ prerender: [{
        where: { and: [
          { href_matches: '/*' },
          { selector_matches: eligible },
          { not: { selector_matches: excluded } },
          { not: { href_matches: location.pathname } },
        ] },
        eagerness: 'eager',
      }] });

      if (!document.body.classList.contains('home-page')) return;
      const warmHome = () => {
        if (document.visibilityState !== 'visible') return;
        const constrained = connection?.effectiveType === '3g';
        const primary = destination(document.querySelector('.home-pill-secondary'));
        const candidates = [primary, ...Array.from(document.querySelectorAll(
          '.site-header nav a[href], .showcase-card[href]'
        ), destination)].filter(Boolean);
        const urls = [...new Set(candidates)].slice(0, constrained ? 4 : 8);
        if (!urls.length) return;
        const prefetch = constrained ? urls : urls.filter(url => url !== primary);
        if (prefetch.length) addRules({ prefetch: [{ urls: prefetch, eagerness: 'immediate' }] });
        if (!primary) return;
        const warmSearch = () => {
          if (document.visibilityState === 'visible') {
            addRules({ prerender: [{ urls: [primary], eagerness: 'immediate' }] });
          }
        };
        if (constrained && document.readyState !== 'complete') {
          window.addEventListener('load', warmSearch, { once: true });
        } else warmSearch();
      };
      if (window.requestIdleCallback) window.requestIdleCallback(warmHome, { timeout: 500 });
      else window.setTimeout(warmHome, 200);
      return;
    }

    if (!document.createElement('link').relList.supports?.('prefetch')) return;
    const warmed = new Set();
    function prefetch(url) {
      if (!url || warmed.has(url) || warmed.size >= 3) return;
      warmed.add(url);
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = url;
      document.head.append(link);
    }
    function warmIntent(event) {
      if (!(event.target instanceof Element)) return;
      if (event.type === 'pointerover' && event.pointerType === 'touch') return;
      prefetch(destination(event.target.closest(eligible)));
    }
    if (document.body.classList.contains('home-page')) {
      const primary = destination(document.querySelector('.home-pill-secondary'));
      if (document.readyState === 'complete') prefetch(primary);
      else window.addEventListener('load', () => prefetch(primary), { once: true });
    }
    window.addEventListener('focusin', warmIntent);
    window.addEventListener('pointerover', warmIntent, { passive: true });
    window.addEventListener('pointerdown', warmIntent, { passive: true });
  }

  function startWhenVisible() {
    if (document.prerendering) document.addEventListener('prerenderingchange', start, { once: true });
    else start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startWhenVisible, { once: true });
  else startWhenVisible();
})();
