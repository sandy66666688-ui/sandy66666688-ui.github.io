const viewport = document.querySelector('.artwork-viewport');
const slot = document.querySelector('.demo-slot');
const frame = slot.querySelector('iframe');
const responsiveTiles = [...viewport.querySelectorAll('.artwork-tile[srcset]')].map(
  tile => ({ tile, sizes: tile.sizes, srcset: tile.srcset })
);

function fit() {
  frame.style.transform = `scale(${slot.clientWidth / 1440})`;
}

new ResizeObserver(fit).observe(slot);
fit();

document.querySelectorAll('.role-flip').forEach(button => button.addEventListener('click', () => {
  const on = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(on));
  button.querySelector('.role-back').setAttribute('aria-hidden', String(!on));
  button.querySelector('.role-front').setAttribute('aria-hidden', String(on));
}));

document.querySelector('#reading-zoom').addEventListener('click', event => {
  const on = viewport.classList.toggle('is-native');
  event.currentTarget.setAttribute('aria-pressed', String(on));
  event.currentTarget.textContent = on ? '适应窗口' : '放大阅读';
  for (const { tile, sizes, srcset } of responsiveTiles) {
    tile.sizes = on ? '1440px' : sizes;
    tile.srcset = on ? '' : srcset;
  }
  fit();
});
