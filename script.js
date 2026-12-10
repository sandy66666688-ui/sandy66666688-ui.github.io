/* Navigation and optional image enlargement. All content works without scripts. */
(() => {
  'use strict';

  const zoomLinks = document.querySelectorAll('a.zoomable');
  if (zoomLinks.length && typeof HTMLDialogElement !== 'undefined') {
    const viewer = document.createElement('dialog');
    viewer.className = 'image-viewer';
    viewer.setAttribute('aria-label', '查看项目大图');

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '关闭 ×';
    close.setAttribute('aria-label', '关闭大图');
    const original = document.createElement('a');
    original.className = 'viewer-original';
    original.textContent = '打开原图 ↗';
    original.setAttribute('aria-label', '在新标签页打开原图');
    original.target = '_blank';
    original.rel = 'noopener';
    const figure = document.createElement('figure');
    const image = document.createElement('img');
    const caption = document.createElement('figcaption');
    figure.append(image, caption);
    viewer.append(close, original, figure);
    document.body.append(viewer);

    let lastLink = null;
    function finish() { viewer.close(); }
    close.addEventListener('click', finish);
    viewer.addEventListener('click', (event) => {
      if (event.target !== viewer) return;
      const box = viewer.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) finish();
    });
    viewer.addEventListener('close', () => {
      document.body.classList.remove('viewer-open');
      if (lastLink) lastLink.focus({ preventScroll: true });
    });

    zoomLinks.forEach((link) => {
      link.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
        const source = link.querySelector('img');
        if (!source) return;
        event.preventDefault();
        lastLink = link;
        original.href = link.href;
        image.src = link.href;
        image.alt = source.alt;
        caption.textContent = link.closest('figure')?.querySelector('figcaption')?.textContent || source.alt;
        document.body.classList.add('viewer-open');
        viewer.showModal();
      });
    });
  }

  const contentsLinks = [...document.querySelectorAll('.case-nav a[href^="#"], .pdf-chapter-nav a[href^="#"]')];
  if (contentsLinks.length && 'IntersectionObserver' in window) {
    const sections = contentsLinks.map(link => document.getElementById(link.hash.slice(1))).filter(Boolean);
    const visible = new Set();
    const topOffset = document.body.classList.contains('pdf-project-page') ? 145 : (document.body.classList.contains('story-page') ? 240 : 110);
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => entry.isIntersecting ? visible.add(entry.target.id) : visible.delete(entry.target.id));
      const current = sections.find(section => visible.has(section.id));
      if (!current) return;
      contentsLinks.forEach(link => {
        if (link.hash === `#${current.id}`) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }, { rootMargin: `-${topOffset}px 0px -45% 0px`, threshold: 0 });
    sections.forEach(section => observer.observe(section));
  }

  const portfolioFilters = [...document.querySelectorAll('.portfolio-filters [data-filter]')];
  if (portfolioFilters.length) {
    const cards = [...document.querySelectorAll('.portfolio-card[data-category]')];
    const groups = [...document.querySelectorAll('.portfolio-group[data-group]')];
    const applyFilter = (filter) => {
      cards.forEach(card => {
        card.classList.toggle('is-filtered', filter !== 'all' && card.dataset.category !== filter);
      });
      groups.forEach(group => {
        const hasVisibleCard = [...group.querySelectorAll('.portfolio-card[data-category]')].some(card => !card.classList.contains('is-filtered'));
        group.classList.toggle('is-filtered', !hasVisibleCard);
      });
      portfolioFilters.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === filter)));
    };
    portfolioFilters.forEach(button => button.addEventListener('click', () => applyFilter(button.dataset.filter)));
  }

  // Splits text into one <span class="char"> per character so each can fade
  // in on its own delay (set inline by JS, since the delay depends on how
  // many characters came before it — not something nth-child math can
  // express). Walking with a TreeWalker (rather than just element.textContent)
  // means it also reaches text nested inside child elements — the byline
  // <span> inside .hero-quote-gloss, and the two halves of .hero-description
  // split by a <br> — without disturbing those elements themselves. Shared
  // by the hero's char sequence below and by the plainer .char-reveal
  // headings further down the page.
  function splitChars(root, nextDelay) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.textContent) textNodes.push(node);
    }
    textNodes.forEach((textNode) => {
      // Wrapped in one inline run rather than replaced in place: a text
      // node could sit directly inside a flex container with a gap, and
      // splitting it into standalone sibling spans would turn each
      // character into its own flex item — the container's gap would then
      // land between every character instead of staying where it was.
      // Nesting them one level deeper keeps the whole run acting as the
      // single flex item the plain text node used to be.
      const run = document.createElement('span');
      run.className = 'char-run';
      Array.from(textNode.textContent).forEach((ch) => {
        const span = document.createElement('span');
        span.className = 'char';
        span.textContent = ch;
        span.style.transitionDelay = nextDelay();
        run.appendChild(span);
      });
      textNode.replaceWith(run);
    });
  }

  const heroSequence = document.querySelector('.hero-intro-sequence');
  if (heroSequence) {
    const HEAD_CHAR_STEP_MS = 95;
    const HEAD_CHAR_TRANSITION_MS = 550;
    let headCount = 0;
    heroSequence.querySelectorAll('.hero-intro, .hero-line').forEach((line) => {
      splitChars(line, () => `${(headCount++) * HEAD_CHAR_STEP_MS}ms`);
    });
    const lowerStart = headCount * HEAD_CHAR_STEP_MS + HEAD_CHAR_TRANSITION_MS;

    const LOWER_CHAR_STEP_MS = 35;
    let lowerCount = 0;
    heroSequence.querySelectorAll('.hero-quote-gloss, .hero-description').forEach((block) => {
      splitChars(block, () => `${lowerStart + (lowerCount++) * LOWER_CHAR_STEP_MS}ms`);
    });
  }

  // Section headings that "power on" letter by letter as they scroll into
  // view — same dimmed-to-full look as the hero's lower block, but simpler
  // (one heading, one flat cascade) and slower: a silky, unhurried reveal
  // rather than the hero's brisk one.
  const charRevealItems = [...document.querySelectorAll('.char-reveal')];
  const CHAR_REVEAL_STEP_MS = 55;
  charRevealItems.forEach((el) => {
    let count = 0;
    splitChars(el, () => `${(count++) * CHAR_REVEAL_STEP_MS}ms`);
  });

  const revealItems = document.querySelectorAll('.reveal, .reveal-stagger');
  if (revealItems.length && 'IntersectionObserver' in window) {
    const revealObserver = new IntersectionObserver((entries, obs) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        obs.unobserve(entry.target);
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -8% 0px' });
    revealItems.forEach((item) => revealObserver.observe(item));
  } else {
    revealItems.forEach((item) => item.classList.add('is-in'));
  }

  // Unlike .reveal/.reveal-stagger, a .char-reveal heading doesn't cascade
  // the instant it crosses into view — "in view" here is also set further
  // up the viewport (rootMargin below), so it counts as arrived only once
  // it's comfortably on screen, not just peeking in from the bottom edge —
  // and even then it waits for the reader to have actually stayed on it for
  // a brief moment, so the reveal reads as a considered response to
  // lingering rather than firing on the way past. Scrolling off before the
  // dwell completes cancels it; scrolling back later starts the wait over.
  if (charRevealItems.length && 'IntersectionObserver' in window) {
    const CHAR_REVEAL_DWELL_MS = 800;
    const pendingReveals = new Map();
    const charRevealObserver = new IntersectionObserver((entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          if (pendingReveals.has(entry.target)) return;
          pendingReveals.set(entry.target, setTimeout(() => {
            entry.target.classList.add('is-in');
            obs.unobserve(entry.target);
            pendingReveals.delete(entry.target);
          }, CHAR_REVEAL_DWELL_MS));
        } else {
          const timer = pendingReveals.get(entry.target);
          if (timer) {
            clearTimeout(timer);
            pendingReveals.delete(entry.target);
          }
        }
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -30% 0px' });
    charRevealItems.forEach((item) => charRevealObserver.observe(item));
  } else {
    charRevealItems.forEach((item) => item.classList.add('is-in'));
  }

  // Unlike .reveal/.reveal-stagger above, the hero sequence replays every
  // time it crosses back into view — scrolling away resets it (dimmed,
  // off-screen characters) and scrolling back up to the hero triggers the
  // same character cascade again, instead of only ever playing once.
  if (heroSequence) {
    if ('IntersectionObserver' in window) {
      const heroObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          heroSequence.classList.toggle('is-in', entry.isIntersecting);
        });
      }, { threshold: 0.15, rootMargin: '0px 0px -8% 0px' });
      heroObserver.observe(heroSequence);
    } else {
      heroSequence.classList.add('is-in');
    }
  }
})();
