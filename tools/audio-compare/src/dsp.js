'use strict';

const DSP = (() => {
  const RATE = 48000, MS = 48, MIN = 50 * MS;
  const db = x => x > 0 ? 20 * Math.log10(x) : -Infinity;
  const amp = d => 10 ** (d / 20);
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(value, hi));
  function common(a, b, lag) {
    const a0 = Math.max(0, -lag), b0 = Math.max(0, lag);
    return {starts: [a0, b0], length: Math.min(a.length - a0, b.length - b0)};
  }

  // K weighting at 48 kHz. Keep ~1 ms summaries, not a second copy of each file.
  function analyze(buffer, name) {
    const {sampleRate, length, numberOfChannels: channels} = buffer;
    if (sampleRate !== RATE || ![1, 2].includes(channels)) throw Error('请使用单声道或双声道音频。');
    if (length < MIN) throw Error('音频太短，请选择至少 50 毫秒的片段。');
    if (length > RATE * 900) throw Error('单条音频最长 15 分钟，请先裁出需要比较的片段。');
    const count = Math.ceil(length / MS);
    const low = new Float32Array(count), high = new Float32Array(count);
    const sum = new Float64Array(count + 1), power = new Float32Array(count);
    let peak = 0;
    for (let c = 0; c < channels; c++) {
      const x = buffer.getChannelData(c);
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
      for (let k = 0; k < count; k++) {
        const until = Math.min(length, (k + 1) * MS);
        let energy = 0, raw = 0, lo = low[k], hi = high[k];
        for (let i = k * MS; i < until; i++) {
          const v = x[i];
          const y = 1.53512485958697 * v - 2.69169618940638 * x1 + 1.19839281085285 * x2
            + 1.69065929318241 * y1 - .73248077421585 * y2;
          const z = y - 2 * y1 + y2 + 1.99004745483398 * z1 - .99007225036621 * z2;
          x2 = x1; x1 = v; y2 = y1; y1 = y; z2 = z1; z1 = z;
          energy += z * z;
          raw += v * v;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        low[k] = lo; high[k] = hi;
        peak = Math.max(peak, hi, -lo);
        // A mono Web Audio source is duplicated on both channels of the stereo bus.
        sum[k + 1] += energy * (channels === 1 ? 2 : 1);
        power[k] += raw / channels;
      }
    }
    for (let k = 1; k <= count; k++) sum[k] += sum[k - 1];
    if (!Number.isFinite(sum[count])) throw Error('音频中含有无效采样，请先转换为 PCM WAV。');
    return {name, buffer, length, channels, low, high, sum, power, peak};
  }

  function integrated(track, from, to) {
    const at = frame => {
      if (frame >= track.length) return track.sum[track.sum.length - 1];
      const i = Math.floor(frame / MS), p = (frame - i * MS) / Math.min(MS, track.length - i * MS);
      return track.sum[i] + p * (track.sum[i + 1] - track.sum[i]);
    };
    const span = Math.min(400 * MS, to - from), step = 100 * MS;
    const blocks = [];
    let abs = 0;
    for (let end = from + span; end <= to; end += step) {
      const en = (at(end) - at(end - span)) / span;
      if (en > 10 ** ((-70 + .691) / 10)) { blocks.push(en); abs += en; }
    }
    if (!blocks.length) return null;
    const gate = abs / blocks.length * .1;
    let rel = 0, n = 0;
    for (const en of blocks) if (en >= gate) { rel += en; n++; }
    return -.691 + 10 * Math.log10(rel / n);
  }

  function calibrate(tracks, starts, from, to, match) {
    const levels = tracks.map((track, i) => integrated(track, starts[i] + from, starts[i] + to));
    const valid = levels.every(Number.isFinite);
    const gainDb = levels.map(l => valid && match ? Math.min(...levels) - l : 0);
    // Common pad for both tracks keeps 1 dB of sample peak headroom, even with matching off.
    const pad = Math.min(0, -1 - Math.max(...tracks.map((tr, i) => db(tr.peak) + gainDb[i])));
    return {levels, gainDb, pad, valid, gains: gainDb.map(g => amp(g + pad)), short: to - from < MS * 400};
  }

  // Envelope matching tolerates pitch/formant changes. A raw, polarity-independent
  // correlation across energetic snippets refines the lag down to a sample.
  function features(track) {
    // Ignore a partial tail and the unknown envelope before frame zero.
    // Otherwise two unrelated stationary sounds share an artificial transient.
    const src = track.power, n = Math.floor(track.length / (4 * MS));
    const env = new Float32Array(n);
    let highest = 0;
    for (let i = 0; i < n; i++) {
      const j = 4 * i;
      env[i] = Math.sqrt(src[j] + src[j + 1] + src[j + 2] + src[j + 3]);
      highest = Math.max(highest, env[i]);
    }
    if (highest < .0001) return null;
    let prev = 0, first = -1;
    for (let i = 0; i < n; i++) {
      const v = Math.log1p(12 * env[i] / highest);
      if (first < 0 && v > .25) first = i;
      env[i] = i === 0 ? v : v + 1.5 * Math.max(0, v - prev);
      prev = v;
    }
    return {env, first};
  }

  function align(a, b) {
    const aa = features(a), bb = features(b);
    if (!aa || !bb) return null;
    const x = aa.env, y = bb.env, unit = 4 * MS, limit = 1250;
    const min = Math.max(25, Math.min(500, Math.floor(.4 * Math.min(x.length, y.length))));
    let best = -.1, coarse = 0;
    const left = Math.max(0, aa.first - 50), right = Math.min(x.length, left + 10000);
    for (let lag = Math.max(-limit, min - x.length); lag <= Math.min(limit, y.length - min); lag++) {
      const start = Math.max(left, -lag), end = Math.min(right, y.length - lag), n = end - start;
      if (n < min) continue;
      let sx = 0, sy = 0, xx = 0, xy = 0, yy = 0;
      for (let i = start; i < end; i++) {
        const u = x[i], v = y[i + lag];
        sx += u; sy += v; xx += u * u; xy += u * v; yy += v * v;
      }
      const vf = (xx - sx * sx / n), vg = (yy - sy * sy / n);
      if (vf < n * .0001 || vg < n * .0001) continue;
      const score = (xy - sx * sy / n) / Math.sqrt(vf * vg);
      if (score > best) { best = score; coarse = lag; }
    }
    if (best < .24) return null;
    const base = coarse * unit, radius = unit * 2;
    const start = Math.max(left * unit, -base + radius, 0);
    const end = Math.min(a.length, right * unit, b.length - base - radius);
    if (end - start < MIN) return null;
    const size = Math.min(4800, Math.floor((end - start) / 3));
    const ranges = [], pieces = Math.min(8, Math.floor((end - start) / size));
    for (let k = 0; k < pieces; k++) {
      const lo = Math.floor(start + (end - start) * k / pieces);
      const hi = Math.floor(start + (end - start) * (k + 1) / pieces);
      let loc = lo, max = 0;
      for (let i = lo; i < hi; i += unit) {
        const level = x[Math.floor(i / unit)];
        if (level > max) { max = level; loc = i; }
      }
      if (max > .1) ranges.push(clamp(loc - 8 * MS, lo, hi - size));
    }
    if (!ranges.length) return null;
    function strongest(track, delta) {
      let selected, bestPower = -1;
      for (let c = 0; c < track.channels; c++) {
        const ch = track.buffer.getChannelData(c);
        let energy = 0;
        for (const at of ranges) {
          for (let i = at + delta; i < at + delta + size; i++) energy += ch[i] * ch[i];
        }
        if (energy > bestPower) { selected = ch; bestPower = energy; }
      }
      return selected;
    }
    const xp = strongest(a, 0), yp = strongest(b, base);
    let corr = 0, lag = base;
    for (let d = base - radius; d <= base + radius; d++) {
      if (Math.abs(d) > RATE * 5) continue;
      let xy = 0, xx = 0, yy = 0;
      for (const at of ranges) {
        for (let i = at; i < at + size; i++) {
          const u = xp[i], v = yp[i + d];
          xx += u * u; xy += u * v; yy += v * v;
        }
      }
      const score = Math.abs(xy) / Math.sqrt(xx * yy || 1);
      if (score > corr) { corr = score; lag = d; }
    }
    // Searching many offsets produces chance matches, especially for short noise.
    // Require a clear energy pattern when the fine waveform offers little evidence.
    if ((best < .5 && corr < .52) || (corr <= .14 && (best < .65 || end - start < RATE * .25))) return null;
    return {lag: corr > .14 ? lag : base, envelope: best, correlation: corr, rough: corr <= .14};
  }

  function score(rows) {
    const n = rows.length;
    if (!n) return null;
    const correct = rows.filter(row => row.actual === row.guess).length;
    let term = 2 ** -n, p = 0;
    for (let k = 0; k <= n; k++) {
      if (k >= correct) p += term;
      term *= (n - k) / (k + 1);
    }
    return {correct, total: n, rate: correct / n, p};
  }
  return {RATE, MS, MIN, db, amp, clamp, analyze, common, integrated, calibrate, align, score};
})();
if (typeof module !== 'undefined') module.exports = DSP;
