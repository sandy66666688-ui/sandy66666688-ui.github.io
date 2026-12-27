(() => {
  const reader = document.querySelector('.reader');
  const stage = reader.querySelector('.nanwang');
  const scroll = reader.querySelector('.reader-scroll');
  const label = reader.querySelector('#reader-label');

  for (const panel of document.querySelectorAll('main .panel:not(#nw-credit)')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'enlarge';
    button.setAttribute('aria-label', '放大阅读：' + panel.getAttribute('aria-label'));
    button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('click', event => {
      const box = panel.getBoundingClientRect();
      const x = event.detail ? (event.clientX - box.left) / box.width : 0.5;
      const y = event.detail ? (event.clientY - box.top) / box.height : 0;
      const copy = panel.cloneNode(true);
      copy.removeAttribute('id');
      copy.querySelector('.enlarge').remove();
      for (const image of copy.querySelectorAll('img')) image.loading = 'eager';
      stage.replaceChildren(copy);
      label.textContent = panel.getAttribute('aria-label');
      reader.showModal();
      scroll.scrollLeft = x * stage.offsetWidth - scroll.clientWidth / 2;
      scroll.scrollTop = y * stage.offsetHeight - scroll.clientHeight / 2;
    });
    panel.append(button);
  }
  reader.addEventListener('close', () => stage.replaceChildren());
})();
