'use strict';
const icons = {
  keyboard: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15.5h8',
  reset: 'M3 4v6h6M3.6 10a8.6 8.6 0 1 1 2 8',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  wave: 'M2 11v3m4-7v10m4-14v18m4-14v10m4-12v14m4-9v4',
  zoomIn: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5M7.5 10.5h6m-3-3v6',
  zoomOut: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5M7.5 10.5h6',
  fit: 'M3 5v14M21 5v14M6 12h12M9 9l-3 3 3 3m6-6 3 3-3 3',
  pointer: 'M4 3l6 18 3-8 8-3Z',
  folder: 'M2.5 18.5V6a2 2 0 0 1 2-2h5l2.5 3h7.5a2 2 0 0 1 2 2v1.5M3 19l2.5-8.5H22L19.5 19Z',
  back: 'M5 5v14M19 5 9 12l10 7Z',
  play: 'M6.8 4.8a1 1 0 0 1 1.5-.88l12.3 7.2a1 1 0 0 1 0 1.76l-12.3 7.2a1 1 0 0 1-1.5-.88Z',
  pause: 'M6 5h3v14H6Zm9 0h3v14h-3Z',
  loop: 'M16 2l4 4-4 4M4 12V9a3 3 0 0 1 3-3h13M8 22l-4-4 4-4m12-2v3a3 3 0 0 1-3 3H4',
  lock: 'M5 11h14v10H5ZM8 11V7a4 4 0 0 1 8 0v4',
  volume: 'M3 9h4l5-4v14l-5-4H3ZM16 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12',
  mute: 'M3 9h4l5-4v14l-5-4H3Zm13 1 5 5m0-5-5 5',
  align: 'M12 3v18M3 7h6v3H3Zm12 0h3v3h-3zM6 14h3v3H6Zm9 0h6v3h-6z',
  spark: 'M10 4c0 5-2 8-8 8 6 0 8 3 8 8 0-5 2-8 8-8-6 0-8-3-8-8ZM19 2v6m-3-3h6M19 16v4m-2-2h4',
  equalizer: 'M5 4v5m0 4v7M3 9h4v4H3zm9-5v10m0 4v2m-2-6h4v4h-4zm9-10v3m0 4v9M17 7h4v4h-4Z',
  headphones: 'M3 15v-3a9 9 0 0 1 18 0v3M3 14a2 2 0 0 1 2-2h2v8H5a2 2 0 0 1-2-2Zm18 0a2 2 0 0 0-2-2h-2v8h2a2 2 0 0 0 2-2Z',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
  right: 'M4 12h16M14 6l6 6-6 6',
  shield: 'M12 2 3.8 5v6c0 5.5 3.7 9.1 8.2 11 4.5-1.9 8.2-5.5 8.2-11V5ZM8.5 12l2.5 2.5 4.5-5',
  close: 'M6 6l12 12M6 18 18 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'
};
function drawIcon(el, name) {
  const solid = ['play', 'pause'].includes(name);
  el.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="' + (solid ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + icons[name] + '"/></svg>';
}
document.querySelectorAll('i[data-icon]').forEach(el => drawIcon(el, el.dataset.icon));
