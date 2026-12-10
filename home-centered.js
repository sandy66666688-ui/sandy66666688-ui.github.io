/* Upload order is stored in the HTML; project introductions come from the case summaries. */
(() => {
  'use strict';
  const hero = document.querySelector('.centered-hero');
  const deck = hero?.querySelector('.project-showcase');
  if (!deck) return;
  const cards = [...deck.querySelectorAll('.showcase-card')];
  const heading = hero.querySelector('#hero-title');
  const purpose = heading.querySelector('.hero-project-purpose');
  const nameText = heading.querySelector('.hero-project-name-text');
  const logo = heading.querySelector('.hero-project-logo');
  const tags = hero.querySelector('.hero-project-tags');
  const wordmark = document.createElement('span');
  wordmark.className = 'hero-project-wordmark';
  wordmark.hidden = true;
  for (let i = 0; i < 3; i++) {
    const glyph = document.createElement('img');
    glyph.src = `assets/home/yingzao-character-${i}.svg`;
    glyph.alt = '';
    wordmark.append(glyph);
  }
  heading.querySelector('.hero-project-name').append(wordmark);
  const description = hero.querySelector('.centered-description');
  const playback = hero.querySelector('.showcase-playback');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const projects = cards.map(card => {
    const summary = [...document.querySelectorAll('.portfolio-card')].find(item => item.querySelector('.portfolio-card-link')?.getAttribute('href') === card.getAttribute('href'));
    return {
      id: card.dataset.project,
      name: card.dataset.projectName,
      purpose: card.dataset.purpose,
      logo: card.dataset.logo,
      tags: [...(summary?.querySelectorAll('.portfolio-card-meta span') || [])].map(tag => tag.textContent),
      description: card.dataset.heroDescription || summary?.querySelector('.portfolio-card-body > p')?.textContent.trim() || card.dataset.purpose,
    };
  });
  let current = 0, timer, hovered = false, focused = false, visible = true, generation = 0;
  let animations = [];
  function stop() { clearTimeout(timer); }
  function schedule() {
    stop();
    if (hovered || focused || reduced.matches || document.hidden || !visible) return;
    timer = setTimeout(() => { select((current + 1) % cards.length); schedule(); }, 4200);
  }
  function paintCopy(index) {
    const project = projects[index];
    heading.dataset.project = project.id;
    heading.setAttribute('aria-label', `${project.name} ${project.purpose}`);
    wordmark.hidden = project.id !== 'yingzao';
    nameText.textContent = project.name;
    nameText.hidden = Boolean(project.logo) || project.id === 'yingzao';
    logo.hidden = !project.logo;
    if (project.logo) {
      logo.src = project.logo;
      logo.alt = project.name;
    }
    tags.replaceChildren(...project.tags.map(label => {
      const tag = document.createElement('span');
      tag.textContent = label;
      return tag;
    }));
    purpose.textContent = projects[index].purpose;
    description.textContent = projects[index].description;
  }
  async function select(index, immediate = false) {
    const version = ++generation;
    const changed = current !== index;
    current = index;
    deck.dataset.activeProject = cards[index].dataset.project;
    cards.forEach((card, i) => {
      card.classList.toggle('is-active', i === index);
      card.style.setProperty('--mask-start', String(i === index ? 0 : card.dataset.maskStart));
      card.style.setProperty('--mask-end', String(i === index ? 0 : card.dataset.maskEnd));
      if (i === index) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    });
    if (!changed && !immediate) return;
    animations.forEach(animation => animation.cancel());
    if (immediate || reduced.matches) { paintCopy(index); return; }
    const elements = [heading, description];
    animations = elements.map(el => el.animate([{opacity:1},{opacity:0}], {duration:120,fill:'forwards',easing:'ease-out'}));
    await Promise.all(animations.map(a => a.finished.catch(() => {})));
    if (generation !== version) return;
    paintCopy(index);
    animations.forEach(a => a.cancel());
    animations = elements.map(el => el.animate([{opacity:0},{opacity:1}], {duration:260,easing:'cubic-bezier(.16,1,.3,1)'}));
  }
  cards.forEach((card, index) => {
    card.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch') return;
      hovered = true; stop(); select(index);
    });
    card.addEventListener('focus', () => { focused = true; stop(); select(index); });
  });
  deck.addEventListener('pointerleave', () => { hovered = false; schedule(); });
  deck.addEventListener('focusout', event => {
    if (!deck.contains(event.relatedTarget)) { focused = false; schedule(); }
  });
  playback.addEventListener('click', () => {
    select((current + 1) % cards.length);
    schedule();
  });
  reduced.addEventListener('change', schedule);
  const resize = () => {
    deck.style.setProperty('--showcase-scale', Math.min(1, deck.clientWidth / 1060));
  };
  new ResizeObserver(resize).observe(deck);
  resize();
  document.addEventListener('visibilitychange', schedule);
  new IntersectionObserver(entries => { visible = entries[0].isIntersecting; schedule(); }, {threshold:.25}).observe(hero);
  select(0, true); schedule();
})();
