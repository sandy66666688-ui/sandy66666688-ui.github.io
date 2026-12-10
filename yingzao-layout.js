(() => {
  'use strict';
  const header = document.querySelector('.site-header');
  const main = document.querySelector('.yingzao-main');
  const panoramas = [...document.querySelectorAll('.yingzao-scroll')];
  let activePanorama = null;
  const hint = document.querySelector('.yingzao-scroll-hint');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function updateHint() {
    const top = header.getBoundingClientRect().height + document.querySelector('.yingzao-nav').offsetHeight;
    const candidates = panoramas.map(box => {
      const rect = box.getBoundingClientRect();
      return {box, rect, visibleTop: Math.max(top, rect.top), visibleBottom: Math.min(innerHeight, rect.bottom)};
    }).sort((a, b) => (b.visibleBottom - b.visibleTop) - (a.visibleBottom - a.visibleTop));
    const current = candidates[0];
    activePanorama = current?.box || null;
    const visible = current && current.visibleBottom - current.visibleTop > Math.min(100, current.rect.height * .4)
      && activePanorama.scrollWidth - activePanorama.clientWidth - activePanorama.scrollLeft > 8;
    hint.classList.toggle('is-visible', visible);
    hint.disabled = !visible;
    hint.setAttribute('aria-hidden', String(!visible));
    if (visible) {
      hint.style.top = `${(current.visibleTop + current.visibleBottom) / 2 - hint.offsetHeight / 2}px`;
      // Keep the full arrow inside the artwork, including its animated nudge.
      hint.style.right = 'auto';
      hint.style.left = `${Math.min(innerWidth, current.rect.right) - hint.offsetWidth - (innerWidth <= 760 ? 16 : 24)}px`;
      const section = activePanorama.closest('section');
      hint.setAttribute('aria-controls', section.id);
      hint.setAttribute('aria-label', section.id === 'interface' ? '向右浏览完整界面分析' : '向右浏览完整信息架构');
    }
  }
  function resize() {
    document.body.style.setProperty('--portfolio-header-height', `${header.getBoundingClientRect().height}px`);
    document.querySelectorAll('.yingzao-slide[data-design-width]').forEach(box => {
      box.querySelector('.yingzao-scene').style.transform = `scale(${box.clientWidth / Number(box.dataset.designWidth)})`;
    });
    document.querySelectorAll('.yingzao-scroll[data-scroll-width]').forEach(box => {
      const scale = box.dataset.displayHeight
        ? Math.min(Number(box.dataset.displayHeight), Math.max(210, box.clientWidth * .344)) / Number(box.dataset.scrollHeight)
        : Math.max(box.clientWidth / 932, Math.min(1, box.clientWidth / 580));
      const width = Number(box.dataset.scrollWidth) * scale;
      const height = Number(box.dataset.scrollHeight) * scale;
      box.style.height = `${height + 7}px`;
      const track = box.querySelector('.yingzao-scroll-track');
      track.style.width = `${width}px`; track.style.height = `${height}px`;
      box.querySelector('.yingzao-scene').style.transform = `scale(${scale}) translate(${-Number(box.dataset.originX || 0)}px, ${-Number(box.dataset.originY || 0)}px)`;
    });
    updateHint();
  }
  const ro = new ResizeObserver(resize); ro.observe(header); ro.observe(main);
  resize(); window.addEventListener('load', resize, { once: true });
  let scheduled = false;
  window.addEventListener('scroll', () => {
    if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; updateHint(); }); }
  }, { passive: true });
  panoramas.forEach(box => box.addEventListener('scroll', updateHint, { passive: true }));
  const scrollForward = () => activePanorama?.scrollBy({left: activePanorama.clientWidth * .72, behavior: reduceMotion.matches ? 'instant' : 'smooth'});
  hint.addEventListener('click', scrollForward);
  document.querySelectorAll('.yingzao-scroll').forEach(box => {
    let drag;
    box.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      drag = { x: event.clientX, left: box.scrollLeft };
      box.setPointerCapture(event.pointerId);
    });
    box.addEventListener('pointermove', event => { if (drag) box.scrollLeft = drag.left - (event.clientX - drag.x); });
    const endDrag = () => { drag = null; };
    box.addEventListener('pointerup', endDrag); box.addEventListener('pointercancel', endDrag); box.addEventListener('lostpointercapture', endDrag);
    box.addEventListener('dragstart', event => event.preventDefault());
    box.addEventListener('keydown', event => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const left = event.key === 'Home' ? 0 : event.key === 'End' ? box.scrollWidth : box.scrollLeft + (event.key === 'ArrowRight' ? 1 : -1) * box.clientWidth * .65;
      box.scrollTo({left, behavior: reduceMotion.matches ? 'instant' : 'smooth'});
    });
  });
  const links = [...document.querySelectorAll('.yingzao-nav div a')];
  const observer = new IntersectionObserver(entries => {
    const entry = entries.find(e => e.isIntersecting);
    if (entry) links.forEach(link => { if (link.hash === '#' + entry.target.id) link.setAttribute('aria-current', 'location'); else link.removeAttribute('aria-current'); });
  }, {rootMargin: '-150px 0px -60% 0px'});
  links.forEach(link => { const target = document.querySelector(link.hash); if (target) observer.observe(target); });
})();
