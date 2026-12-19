'use strict';

function waveEditor(s, actions) {
  const area = $('wave'), cursor = $('cursor'), pan = $('pan');
  let width, height, ruler, row, scale, drag;
  const colors = getComputedStyle(document.documentElement);
  const col = token => colors.getPropertyValue(token).trim();
  const xOf = frame => (frame - s.left) * width / s.span;
  const frameOf = e => DSP.clamp(Math.round(s.left + (e.clientX - area.getBoundingClientRect().left) * s.span / width), 0, s.length);
  function context(id) {
    const canvas = $(id);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    return ctx;
  }
  function draw() {
    if (!s.tracks) return;
    width = area.clientWidth; height = area.clientHeight;
    if (!width || !height) return;
    ruler = document.querySelector('.trackhint').offsetHeight;
    row = (height - ruler) / 2;
    scale = Math.min(3, window.devicePixelRatio || 1);
    const ctx = context('peaks');
    const units = s.span / DSP.RATE;
    const rough = units * 88 / width;
    const step = [.01, .02, .05, .1, .2, .25, .5, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 120, 180, 240, 300, 600].find(n => n >= rough) || 900;
    const interval = step * DSP.RATE;
    ctx.fillStyle = col('--field');
    ctx.fillRect(0, 0, width, ruler);
    ctx.font = '11px ' + col('--mono');
    ctx.textBaseline = 'middle';
    const end = s.left + s.span;
    for (let i = Math.floor(s.left / interval) * interval; i <= end; i += interval) {
      const x = Math.round(xOf(i));
      const t = i / DSP.RATE;
      const label = step < 1 ? t.toFixed(2) + 's' : clockString(i).slice(0, 5);
      const len = ctx.measureText(label).width;
      if (x >= 0 && (x < width - len / 2 - 5 || x === width)) {
        ctx.fillStyle = col('--muted');
        ctx.fillText(label, DSP.clamp(Math.round(x - len / 2), 8, width - len - 8), ruler / 2 - 2);
      }
      for (let j = 0; j < 4; j++) {
        const tick = Math.round(xOf(i + j * interval / 4));
        ctx.fillStyle = j ? '#ffffff08' : '#ffffff14';
        ctx.fillRect(tick, ruler, 1, 2 * row);
        ctx.fillStyle = col('--soft');
        ctx.fillRect(tick, ruler - (j ? 4 : 8), 1, j ? 4 : 8);
      }
    }
    ctx.fillStyle = col('--line');
    ctx.fillRect(0, ruler, width, 1);
    ctx.fillRect(0, ruler + row, width, 1);

    s.tracks.forEach((track, index) => {
      const mid = ruler + row * (index + .5);
      const color = col(index ? '--b' : '--a');
      const start = s.starts[index] + s.left;
      const exact = s.span < width * DSP.MS * 2;
      const pcm = exact ? Array.from({length:track.channels}, (_, c) => track.buffer.getChannelData(c)) : null;
      const stepPx = exact ? 1 / scale : 1.6;
      const gain = row * .435 / Math.max(.00001, track.peak);
      const shade = ctx.createLinearGradient(0, mid - row / 2, 0, mid + row / 2);
      shade.addColorStop(0, color + 'e0');
      shade.addColorStop(.5, color);
      shade.addColorStop(1, color + 'ba');
      ctx.fillStyle = color + '55';
      ctx.fillRect(0, mid, width, 1);
      ctx.fillStyle = shade;
      for (let x = 0; x < width; x += stepPx) {
        const a = start + x / width * s.span, b = Math.min(start + s.span, a + stepPx / width * s.span);
        let hi = 0, lo = 0;
        if (exact) {
          const j = Math.floor(a), k = Math.min(track.length, Math.ceil(b));
          for (const ch of pcm) {
            for (let i = j; i < k; i++) {
              if (ch[i] > hi) hi = ch[i];
              if (ch[i] < lo) lo = ch[i];
            }
          }
        } else {
          const k = Math.min(track.low.length, Math.ceil(b / DSP.MS));
          for (let i = Math.floor(a / DSP.MS); i < k; i++) {
            if (track.high[i] > hi) hi = track.high[i];
            if (track.low[i] < lo) lo = track.low[i];
          }
        }
        const top = hi * gain, bottom = -lo * gain;
        ctx.fillRect(x, mid - top, stepPx + .12, Math.max(.75, top + bottom));
      }
    });
    $('scroller').hidden = s.span === s.length;
    pan.max = s.length - s.span;
    pan.value = s.left;
    pan.style.setProperty('--level', 100 * s.left / Math.max(1, s.length - s.span) + '%');
    $('zoomIn').disabled = s.span <= DSP.MIN;
    $('zoomOut').disabled = $('fit').disabled = s.span === s.length;
    selection();
    marker();
  }
  function selection(left = s.from, right = s.to) {
    if (!width) return;
    const ctx = context('overlay'), x1 = xOf(left), x2 = xOf(right);
    ctx.fillStyle = '#050709ac';
    ctx.fillRect(0, ruler, Math.max(0, x1), height - ruler);
    ctx.fillRect(x2, ruler, Math.max(0, width - x2), height - ruler);
    if (left === 0 && right === s.length && !drag) return;
    const accent = col('--acid');
    ctx.fillStyle = accent + '09';
    ctx.fillRect(x1, ruler, x2 - x1, height - ruler);
    ctx.fillStyle = accent;
    ctx.fillRect(x1, ruler, x2 - x1, 2);
    for (const [x, d] of [[x1, 1], [x2, -1]]) {
      if (x < 0 || x > width) continue;
      ctx.fillRect(x, ruler, d * 1.5, height - ruler);
      ctx.fillRect(x, ruler, d * 10, 16);
      ctx.fillStyle = col('--ink');
      ctx.fillRect(x + 4 * d, ruler + 4, 1.5 * d, 8);
      ctx.fillStyle = accent;
    }
  }
  function marker() {
    const x = xOf(s.pos);
    cursor.hidden = x < 0 || x > width;
    if (!cursor.hidden) cursor.style.transform = 'translateX(' + Math.min(width - 1, x) + 'px)';
  }
  function edge(e) {
    if (s.test || e.clientY - area.getBoundingClientRect().top < ruler) return '';
    const p = xOf(frameOf(e));
    const l = Math.abs(p - xOf(s.from)), r = Math.abs(p - xOf(s.to));
    return Math.min(l, r) <= 9 ? (l <= r ? 'start' : 'end') : '';
  }
  area.addEventListener('pointerdown', e => {
    if (s.busy || !s.tracks || drag || e.button !== 0) return;
    area.setPointerCapture(e.pointerId);
    const head = e.clientY - area.getBoundingClientRect().top < ruler;
    drag = {id:e.pointerId, anchor:frameOf(e), client:e.clientX, mode:s.test || head ? 'seek' : edge(e), left:s.from, right:s.to};
  });
  area.addEventListener('pointermove', e => {
    if (!s.tracks) return;
    if (!drag) { area.style.cursor = edge(e) ? 'ew-resize' : 'crosshair'; return; }
    if (e.pointerId !== drag.id || drag.mode === 'seek' || s.test) return;
    if (!drag.changed && Math.abs(e.clientX - drag.client) < 3) return;
    drag.changed = true;
    const p = frameOf(e);
    if (drag.mode === 'start') drag.left = Math.min(s.to - DSP.MIN, p);
    else if (drag.mode === 'end') drag.right = Math.max(s.from + DSP.MIN, p);
    else {
      drag.left = Math.min(p, drag.anchor, s.length - DSP.MIN);
      drag.right = Math.min(s.length, Math.max(p, drag.anchor, drag.left + DSP.MIN));
    }
    $('in').value = (drag.left / DSP.RATE).toFixed(3);
    $('out').value = (drag.right / DSP.RATE).toFixed(3);
    selection(drag.left, drag.right);
  });
  area.addEventListener('pointerup', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag;
    drag = null;
    if (s.busy) return;
    if (d.changed && !s.test) actions.select(d.left, d.right);
    else actions.seek(frameOf(e));
  });
  area.addEventListener('lostpointercapture', () => {
    if (drag) { drag = null; actions.refresh(); }
  });
  function zoom(factor) {
    if (!s.tracks) return;
    const anchor = s.pos >= s.left && s.pos <= s.left + s.span ? s.pos : s.left + s.span / 2;
    s.span = factor === 0 ? s.length : DSP.clamp(Math.round(s.span * factor), DSP.MIN, s.length);
    s.left = DSP.clamp(Math.round(anchor - s.span / 2), 0, s.length - s.span);
    draw();
  }
  $('zoomIn').onclick = () => zoom(.5);
  $('zoomOut').onclick = () => zoom(2);
  $('fit').onclick = () => zoom(0);
  pan.oninput = () => { s.left = Number(pan.value); draw(); };
  new ResizeObserver(draw).observe(area);
  return {draw, marker, selection, zoom, dragging:() => !!drag};
}
