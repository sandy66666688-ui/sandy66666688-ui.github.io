(function (global, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else api.mount(global.document);
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';

  // One line sequence may serve several captions. Every caption waits for completion.
  function createCalloutSequence({ draw, reveal, reduced = () => false, onFailure }) {
    const pending = new Map();
    let stopped = false;
    return {
      async show(group, element) {
        if (stopped) return;
        if (reduced()) { reveal(element); return; }
        if (!pending.has(group)) pending.set(group, Promise.resolve().then(() => draw(group)));
        try {
          await pending.get(group);
          if (!stopped) await reveal(element);
        } catch (error) {
          if (!stopped) { stopped = true; onFailure(error); }
        }
      },
      stop() { stopped = true; }
    };
  }

  function mount(doc) {
    const scene = doc.querySelector('.shimmer-scene');
    if (!scene || typeof IntersectionObserver === 'undefined' || typeof matchMedia === 'undefined') return;
    if (!CSS.supports('mask-image', 'linear-gradient(white,white)')) return;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const targets = [...scene.querySelectorAll('[data-reveal]')];
    const animations = new Set();
    let observer, coordinator, stopped = false;
    // Only explanatory callouts serialize; ordinary content never waits on them.
    let calloutQueue = Promise.resolve();
    const queued = new Set();
    const pause = ms => new Promise(resolve => setTimeout(resolve, media.matches ? 0 : ms));
    const isInView = el => {
      const b = el.getBoundingClientRect();
      return b.top < innerHeight && b.bottom > 0 && b.left < innerWidth && b.right > 0;
    };
    const show = el => el.classList.add('is-seen');
    const typeCaption = async el => {
      show(el);
      const glyphs = [...el.querySelectorAll('.caption-char')];
      if (!glyphs.length || stopped || media.matches) return;
      const step = 26;
      await Promise.all(glyphs.map((glyph, index) => {
        const animation = glyph.animate([{opacity:0},{opacity:1}], {duration:60, delay:index*step, fill:'forwards'});
        animations.add(animation);
        return animation.finished.then(() => { glyph.style.opacity = '1'; animation.cancel(); animations.delete(animation); });
      }));
    };
    const ensureImage = async img => {
      img.loading = 'eager';
      if (typeof img.decode === 'function') await img.decode();
      else if (!img.complete) await new Promise((resolve, reject) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', reject, { once: true });
      });
      if (!img.naturalWidth) throw new Error('Unavailable source image');
    };
    function failOpen() {
      if (stopped) return;
      stopped = true;
      observer?.disconnect();
      coordinator?.stop();
      for (const animation of animations) animation.cancel();
      animations.clear();
      scene.classList.remove('motion-enhanced');
      targets.forEach(show);
    }
    const draw = async group => {
      if (group === 'flexible-label') {
        const cards = [...scene.querySelectorAll('[data-flexible-part="card"]')];
        await Promise.all(cards.flatMap(el => [...el.querySelectorAll('img')]).map(ensureImage));
        cards.forEach(show); await pause(420);
        show(scene.querySelector('[data-flexible-part="outline"]')); await pause(260);
        const leader = scene.querySelector('[data-flexible-part="leader"]');
        await Promise.all([...leader.querySelectorAll('img')].map(ensureImage));
        show(leader);
        const animation = leader.animate([{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)'}], {duration:520,easing:'linear',fill:'forwards'});
        animations.add(animation); await animation.finished; animation.cancel(); animations.delete(animation);
      }
      const frames = [...scene.querySelectorAll('[data-frame-group]')].filter(el => el.dataset.frameGroup === group);
      frames.forEach(show);
      if (frames.length) await pause(260);
      const paths = [...scene.querySelectorAll('.motion-draw-path')].filter(p => p.dataset.lineGroup === group);
      if (!paths.length) return;
      // Follow the source network from the frame outward. Joined segments never
      // start together: the drawing tip travels through each corner in order.
      const ordered = group === 'classification' ? [paths[0], paths[2], paths[4], paths[3], paths[1]] : paths;
      for (const path of ordered.filter(Boolean)) {
        if (stopped) return;
        if (typeof path.animate !== 'function' || media.matches) { path.style.strokeDashoffset = '0'; continue; }
        const duration = Math.max(90, Math.min(480, path.getTotalLength() * 1.7));
        const animation = path.animate(
          [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
          { duration, easing: 'linear', fill: 'forwards' }
        );
        animations.add(animation);
        await animation.finished;
        path.style.strokeDashoffset = '0';
        animation.cancel();
        animations.delete(animation);
      }
      scene.querySelectorAll('.motion-endmark').forEach(mark => {
        if (mark.dataset.lineGroup === group) mark.classList.add('is-drawn');
      });
    };
    async function revealTarget(el) {
      if (stopped || el.classList.contains('is-seen')) return;
      observer?.unobserve(el);
      try {
        await Promise.all([...el.querySelectorAll('img')].map(ensureImage));
        if (stopped) return;
        if (el.dataset.callout) await coordinator.show(el.dataset.callout, el);
        else show(el);

      } catch (error) { failOpen(); }
    }
    async function start() {
      try {
        // Decode masks before enabling them: never conceal the source behind a pending mask.
        const maskUrls = new Set();
        scene.querySelectorAll('[style]').forEach(el => {
          const style = el.getAttribute('style');
          for (const match of style.matchAll(/url\((assets\/shimmer-case\/motion\/[^)]+\.svg)\)/g)) maskUrls.add(match[1]);
        });
        await Promise.all([...maskUrls].map(url => new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = resolve; image.onerror = reject; image.src = url;
        })));
        const initiallyVisible = targets.filter(isInView);
        await Promise.all(initiallyVisible.flatMap(el => [...el.querySelectorAll('img')]).map(ensureImage));
        if (stopped) return;
        if (media.matches) {
          scene.classList.add('motion-enhanced');
          scene.querySelectorAll('.motion-region,.motion-frame,.motion-control').forEach(show);
          scene.querySelectorAll('.caption-char').forEach(el => el.style.opacity = '1');
          return;
        }
        // Already-visible introductory content stays visible; scrolling reveals later material.
        initiallyVisible.filter(el => !el.dataset.callout).forEach(show);
        coordinator = createCalloutSequence({ draw, reveal: typeCaption, reduced: () => media.matches, onFailure: failOpen });
        observer = new IntersectionObserver(entries => {
          const ready = entries.filter(entry => entry.isIntersecting && !queued.has(entry.target))
            .map(entry => entry.target).sort((a,b) => parseFloat(a.style.top) - parseFloat(b.style.top));
          for (const el of ready) {
            queued.add(el);
            if (!el.dataset.callout) {
              // Match the other projects: reveal as soon as the viewport trigger fires.
              revealTarget(el);
              continue;
            }
            calloutQueue = calloutQueue.then(() => {
              if (!isInView(el)) { queued.delete(el); observer.observe(el); return; }
              return revealTarget(el);
            });
          }
        }, { rootMargin: '0px 0px -8% 0px', threshold: 0.15 });
        scene.classList.add('motion-enhanced');
        targets.filter(el => !el.classList.contains('is-seen')).forEach(el => observer.observe(el));
        scene.querySelectorAll('img').forEach(img => img.addEventListener('error', failOpen, { once: true }));
      } catch (error) { failOpen(); }
    }
    // A keyboard jump must never leave an interactive element transparent.
    scene.addEventListener('focusin', event => {
      const control = event.target.closest('.motion-control');
      if (control) { observer?.unobserve(control); show(control); }
    });
    scene.querySelectorAll('.motion-control iframe').forEach(frame => frame.addEventListener('focus', () => show(frame.parentElement)));
    media.addEventListener?.('change', event => { if (event.matches) failOpen(); });
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) for (const animation of animations) animation.finish();
    });
    const cover = scene.querySelector('.artwork-tile');
    if (cover?.decode) cover.decode().catch(() => {}).then(() => requestAnimationFrame(start));
    else requestAnimationFrame(start);
  }
  return { createCalloutSequence, mount };
});

