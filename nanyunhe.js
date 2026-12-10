(() => {
  const viewport = document.querySelector('.render-viewport');
  if (!viewport) return;
  const buttons = [...document.querySelectorAll('[data-scroll]')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const move = left => viewport.scrollBy({left, behavior: reduced.matches ? 'auto' : 'smooth'});
  const update = () => {
    if (buttons[0]) buttons[0].disabled = viewport.scrollLeft <= 1;
    if (buttons[1]) buttons[1].disabled = viewport.scrollLeft >= viewport.scrollWidth - viewport.clientWidth - 1;
  };
  buttons.forEach(button => button.addEventListener('click', () => move(Number(button.dataset.scroll) * viewport.clientWidth * .8)));
  viewport.addEventListener('scroll', update, {passive: true});
  window.addEventListener('resize', update);
  viewport.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home' || event.key === 'End') viewport.scrollTo({left: event.key === 'Home' ? 0 : viewport.scrollWidth, behavior: reduced.matches ? 'auto' : 'smooth'});
    else move((event.key === 'ArrowRight' ? 1 : -1) * viewport.clientWidth * .7);
  });
  let drag;
  viewport.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    drag = {x: event.clientX, scroll: viewport.scrollLeft};
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('is-dragging');
  });
  viewport.addEventListener('pointermove', event => {
    if (drag) viewport.scrollLeft = drag.scroll + drag.x - event.clientX;
  });
  const stop = () => { drag = null; viewport.classList.remove('is-dragging'); };
  viewport.addEventListener('pointerup', stop);
  viewport.addEventListener('pointercancel', stop);
  viewport.addEventListener('lostpointercapture', stop);
  update();
})();
