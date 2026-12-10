(() => {
 'use strict';
 const buttons = [...document.querySelectorAll('.home-pill, .send-button, .open-demo, .button-link')];
 if (!buttons.length) return;
 const inView = new Set();
 const update = button => {
  button.dataset.glintVisible = String(inView.has(button) && !document.hidden && !button.disabled && button.getAttribute('aria-disabled') !== 'true');
 };
 buttons.forEach(button => {
  if (button.querySelector('.cta-glint-band')) return;
  if (getComputedStyle(button).position === 'static') button.classList.add('cta-glint-relative');
  button.classList.add('cta-glint');
  const band = document.createElement('span');
  band.className = 'cta-glint-band';
  band.setAttribute('aria-hidden', 'true');
  button.append(band);
 });
 if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => entries.forEach(({target, isIntersecting}) => {
   if (isIntersecting) inView.add(target); else inView.delete(target);
   update(target);
  }), {threshold: .1});
  buttons.forEach(button => observer.observe(button));
 } else {
  buttons.forEach(button => { inView.add(button); update(button); });
 }
 document.addEventListener('visibilitychange', () => buttons.forEach(update));
})();
