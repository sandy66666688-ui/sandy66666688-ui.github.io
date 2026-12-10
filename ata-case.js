(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const section = document.querySelector('#devices');
  const tabs = [...section.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(t => document.getElementById(t.getAttribute('aria-controls')));
  let current = 0;
  let gesture = null;
  let wheelAt = -Infinity;
  const hint = document.querySelector('#device-hint');
  const hintCopy = document.querySelector('#device-hint-copy');
  const hintText = [
    '点开「日程」，或在底部记下一件事。',
    '切换日、周、月视图，或点击一条日程查看详情。',
  ];
  document.querySelector('#device-hint-dismiss').addEventListener('click', () => {
    hint.hidden = true;
    tabs[current].focus({ preventScroll: true });
  });
  window.addEventListener('ata-prototypes-ready', () => { hint.hidden = false; }, { once: true });

  function select(next, focus = false) {
    if (next < 0 || next >= panels.length || next === current) return;
    current = next;
    section.dataset.device = next === 0 ? 'phone' : 'desktop';
    tabs.forEach((tab, index) => {
      const active = index === next;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[index].inert = !active;
      panels[index].setAttribute('aria-hidden', String(!active));
    });
    hintCopy.textContent = hintText[next];
    if (focus) tabs[next].focus({ preventScroll: true });
  }

  const readingViewport = document.querySelector('.ata-reading-viewport');
  const readingZoom = document.querySelector('#reading-zoom');
  readingZoom.addEventListener('click', () => {
    const expanded = readingViewport.classList.toggle('is-native');
    readingZoom.setAttribute('aria-pressed', String(expanded));
    const label = expanded ? '适应窗口' : '放大阅读';
    readingZoom.setAttribute('aria-label', label);
    readingZoom.setAttribute('title', label);
    if (!expanded) readingViewport.scrollLeft = 0;
  });

  const chapterLinks = [...document.querySelectorAll('.ata-nav a[href*="ata.html#"]')];
  function highlightChapter() {
    const cutoff = document.querySelector('.ata-nav').offsetHeight + 36;
    let currentLink = chapterLinks[0];
    for (const link of chapterLinks) {
      if (document.getElementById(link.hash.slice(1)).getBoundingClientRect().top <= cutoff) currentLink = link;
      else break;
    }
    for (const link of chapterLinks) {
      if (link === currentLink) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
  let scrollFrame = 0;
  window.addEventListener('scroll', () => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      highlightChapter();
    });
  }, { passive: true });
  highlightChapter();

  // Promote the carousel before visitors approach it, rather than on the first swipe.
  if ('IntersectionObserver' in window) {
    const warmup = new IntersectionObserver(([entry]) => {
      section.toggleAttribute('data-warm', entry.isIntersecting);
    }, { rootMargin: '850px 0px' });
    warmup.observe(section);
  }
  tabs.forEach((t,i) => {
    t.addEventListener('click', () => select(i));
    t.addEventListener('keydown', e => {
      const next = {ArrowLeft:Math.max(0,current-1),ArrowRight:Math.min(1,current+1),Home:0,End:1}[e.key];
      if (next === undefined) return; e.preventDefault();select(next,true);
    });
  });
  function bind(surface) {
    surface.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || section.classList.contains('is-expanded') || e.target.closest?.('input,textarea,select,[contenteditable="true"],.device-controls,.device-zoom,[draggable="true"]')) return;
      gesture = {id:e.pointerId,x:e.clientX,y:e.clientY,locked:false,surface};
    },true);
    surface.addEventListener('pointermove',e => {
      if (!gesture || gesture.id !== e.pointerId) return;
      const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
      if (!gesture.locked && Math.abs(dy)>18 && Math.abs(dy)>Math.abs(dx)) {gesture=null;return;}
      if (Math.abs(dx)>18 && Math.abs(dx)>Math.abs(dy)*1.4) {
        gesture.locked=true;section.dataset.dragging='';
        if (surface.setPointerCapture) surface.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
    },{capture:true,passive:false});
    surface.addEventListener('pointerup',e => {
      if (!gesture || gesture.id !== e.pointerId) return;
      const g=gesture;gesture=null;delete section.dataset.dragging;
      const dx=e.clientX-g.x,dy=e.clientY-g.y;
      if (Math.abs(dx)<40 || Math.abs(dx)<Math.abs(dy)*1.4) return;
      e.preventDefault();e.stopPropagation();select(dx<0?1:0);
      const block=click=>{click.preventDefault();click.stopImmediatePropagation();};
      surface.addEventListener('click',block,{capture:true,once:true});setTimeout(()=>surface.removeEventListener('click',block,true),400);
    },true);
    surface.addEventListener('pointercancel',()=>{gesture=null;delete section.dataset.dragging;},true);
    surface.addEventListener('wheel',e=>{
      if(section.classList.contains('is-expanded')||e.ctrlKey||Math.abs(e.deltaX)<Math.abs(e.deltaY)*1.4||Math.abs(e.deltaX)<12)return;
      e.preventDefault();const now=performance.now();if(now-wheelAt<600)return;wheelAt=now;select(e.deltaX>0?1:0);
    },{passive:false});
  }
  bind(section);
  const frame = document.querySelector('#desktop-app');
  const bindFrame = () => {try{if(frame.contentDocument && !frame.contentDocument.__ataSwipe){frame.contentDocument.__ataSwipe=true;bind(frame.contentDocument);}}catch{}};
  frame.addEventListener('load',bindFrame);bindFrame();
  if (reduced.matches || !('IntersectionObserver' in window)) return;

  const draftArrow = document.querySelector('.ata-draft-arrow');
  const draftCurve = draftArrow.querySelector('#ata-draft-curve');
  const draftInk = draftArrow.querySelector('.ata-draft-ink');
  const curveLength = draftCurve.getTotalLength();
  if (curveLength) {
    draftInk.style.strokeDasharray = `${curveLength} ${curveLength}`;
    draftArrow.style.setProperty('--ata-curve-length', curveLength);
    draftArrow.classList.add('is-pending');
    const drawObserver = new IntersectionObserver(([entry], observer) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      draftArrow.classList.replace('is-pending', 'is-drawing');
    }, { rootMargin: '0px 0px -12% 0px' });
    drawObserver.observe(draftArrow);
  }

  // Only the measured card rectangles animate. The surrounding art and headings stay readable.
  const cards = [...document.querySelectorAll('.ata-card-reveal')];
  const revealTargets = cards;
  for (const target of revealTargets) {
    const box = target.getBoundingClientRect();
    if (box.top < innerHeight && box.bottom > 0) target.classList.add('is-seen');
  }
  document.body.classList.add('ata-enhanced');

  function flipCard(card) {
    const artwork = card.closest('.ata-composition').querySelector('img');
    // The reveal rectangle is defined as percentages of the original artwork.
    const x = parseFloat(card.style.left);
    const y = parseFloat(card.style.top);
    const width = parseFloat(card.style.width);
    const height = parseFloat(card.style.height);
    const face = document.createElement('span');
    face.className = 'ata-card-face';
    face.style.backgroundImage = `url("${artwork.currentSrc || artwork.src}")`;
    face.style.backgroundSize = `${10000 / width}% ${10000 / height}%`;
    face.style.backgroundPosition = `${100 * x / (100 - width)}% ${100 * y / (100 - height)}%`;
    card.append(face);

    const animation = face.animate([
      { opacity: 0, transform: 'perspective(850px) rotateX(-74deg)' },
      { opacity: 1, transform: 'perspective(850px) rotateX(0deg)' },
    ], {
      duration: 700,
      delay: parseFloat(card.style.getPropertyValue('--card-delay')) || 0,
      easing: 'cubic-bezier(.16,.8,.3,1)',
      fill: 'both',
    });

    const finishFlip = () => {
      card.classList.add('is-seen');
      face.remove();
    };
    animation.finished.then(finishFlip, finishFlip);
  }

  const observer = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (target.hasAttribute('data-flip') && typeof target.animate === 'function') {
        flipCard(target);
      } else {
        target.setAttribute('data-animate', '');
        target.classList.add('is-seen');
      }
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.15 });

  for (const target of revealTargets) {
    if (!target.classList.contains('is-seen')) observer.observe(target);
  }
  reduced.addEventListener('change', event => {
    if (event.matches) {
      document.body.classList.remove('ata-enhanced');
      observer.disconnect();
    }
  });
})();
