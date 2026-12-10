(() => {
  const page = document.documentElement;
  let pendingLink;

  window.addEventListener('pageshow', () => {
    pendingLink?.removeAttribute('data-navigation-pending');
    page.removeAttribute('data-navigation-pending');
    pendingLink = undefined;
  });

  window.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;

    const link = event.target.closest('a[href]');
    if (!link || link.hasAttribute('download') || link.hasAttribute('data-open-contact') ||
        link.target && link.target.toLowerCase() !== '_self') return;

    const destination = new URL(link.href);
    if (!/^https?:$/.test(destination.protocol) || destination.origin !== location.origin ||
        destination.pathname === location.pathname && destination.search === location.search) return;

    pendingLink?.removeAttribute('data-navigation-pending');
    pendingLink = link;
    pendingLink.setAttribute('data-navigation-pending', '');
    page.setAttribute('data-navigation-pending', '');
  });
})();
