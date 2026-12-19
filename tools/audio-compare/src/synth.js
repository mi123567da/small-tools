'use strict';

// A 4-bar phrase, a formant-shaped lead and a plucked fifth against a soft beat.
// Same performance in both mixes. No samples or network requests.
function synthPair() {
  const sr = 48000, length = 12 * sr, lag = 6576;
  const a = [new Float32Array(length), new Float32Array(length)];
  const b = [new Float32Array(length + lag), new Float32Array(length + lag)];
  const tau = 2 * Math.PI;
  const hz = note => 440 * 2 ** ((note - 69) / 12);
  let seed = 0xa245d7;
  function noise() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  }
  const formants = [[700, 1160, 2580], [390, 1900, 2480], [440, 850, 2310], [540, 1530, 2620]];
  function harmonics(f, vowel, lift) {
    const [f1, f2, f3] = formants[vowel].map(x => x * lift);
    const band = (x, center, radius) => Math.exp(-(((x - center) / radius) ** 2));
    return Array.from({length: 18}, (_, j) => {
      const h = j + 1, x = h * f;
      return ((j === 0 ? .50 : .025) + .74 * band(x, f1, 160) +
        .58 * band(x, f2, 230) + .31 * band(x, f3, 280)) / Math.sqrt(h);
    });
  }
  const notes = [
    [.26, .64, 57, 0], [1.04, .32, 60, 1], [1.45, .74, 64, 2], [2.48, .36, 62, 3],
    [3.18, .83, 60, 2], [4.19, .34, 57, 0], [4.64, 1.06, 55, 3],
    [6.23, .34, 53, 1], [6.71, .56, 57, 0], [7.43, 1.07, 60, 3], [8.61, .24, 64, 2],
    [9.22, .58, 62, 0], [9.96, .35, 59, 1], [10.48, 1.22, 57, 2]
  ];
  const lead = new Float32Array(length), shifted = new Float32Array(length);
  for (const [start, duration, midi, vowel] of notes) {
    const f = hz(midi), warm = harmonics(f, vowel, 1), bright = harmonics(f, vowel, 1.24);
    let phase = 0;
    const tableSize = 2048, wave = new Float32Array(tableSize), edge = new Float32Array(tableSize);
    for (let i = 0; i < tableSize; i++) {
      for (let j = 0; j < warm.length; j++) {
        const w = Math.sin(tau * (j + 1) * i / tableSize);
        wave[i] += warm[j] * w;
        edge[i] += bright[j] * w * (1 + j * .048);
      }
    }
    for (let i = 0; i < duration * sr; i++) {
      const t = i / sr, k = Math.round(start * sr) + i;
      phase += f * (1 - .038 * Math.exp(-64 * t) + .006 * Math.sin(tau * 5.4 * t)) / sr;
      const amp = .22 * (1 - Math.exp(-80 * t)) * Math.min(1, (duration - t) * 9) * (.9 + .1 * Math.cos(tau * 2.7 * t));
      const n = (phase % 1) * tableSize, lo = Math.floor(n), hi = (lo + 1) % tableSize;
      const breath = .06 * noise() * Math.exp(-22 * t);
      lead[k] = amp * (wave[lo] + (n - lo) * (wave[hi] - wave[lo]) + breath);
      shifted[k] = amp * (edge[lo] + (n - lo) * (edge[hi] - edge[lo]) + 1.6 * breath);
    }
  }

  const chords = [[45, 52, 60, 64], [41, 48, 57, 60], [48, 55, 60, 64], [43, 50, 59, 62]];
  let prevNoise = 0, norm = 0;
  for (let i = 0; i < length; i++) {
    const time = i / sr, bar = Math.floor(time / 3);
    const beat = time % .75, step = time % .375, hit = Math.floor(time / .375);
    const f = hz(chords[bar][[0, 1, 2, 3, 1, 3, 2, 1][hit % 8]]);
    const p = tau * f * step;
    const bell = (.13 * Math.sin(p) + .044 * Math.sin(2.002 * p) + .026 * Math.sin(3.01 * p)) *
      (1 - Math.exp(-420 * step)) * Math.exp(-9 * step) * Math.min(1, (.375 - step) * 200);
    const kick = .21 * Math.sin(tau * (49 * beat + 2.35 * (1 - Math.exp(-37 * beat)))) *
      Math.exp(-13 * beat) * (hit % 4 < 2 ? 1 : .4);
    const n = noise(), high = n - prevNoise;
    prevNoise = n;
    const hat = .036 * high * Math.exp(-52 * step) * (hit % 2 ? 1 : .34);
    const snare = hit % 4 === 2 ? .123 * n * Math.exp(-21 * step) : 0;
    const fade = Math.min(1, i / 100, (length - i) / 11000);
    for (let c = 0; c < 2; c++) {
      const j = i - (c ? 11280 : 8700);
      const bed = kick + snare + bell * ((c + hit) % 2 ? .69 : 1) + hat;
      a[c][i] = fade * (bed + lead[i] + (j > 0 ? .18 * lead[j] : 0));
      b[c][i + lag] = fade * 1.63 * (bed + 1.08 * shifted[i] + (j > 0 ? .18 * shifted[j] : 0));
      norm = Math.max(norm, Math.abs(b[c][i + lag]), Math.abs(a[c][i]));
    }
  }
  // Both embedded and WAV examples share the same 16-bit PCM values.
  for (const ch of [...a, ...b]) {
    for (let i = 0; i < ch.length; i++) ch[i] = Math.round(ch[i] * 29000 / norm) / 32768;
  }
  return [a, b];
}

if (typeof module !== 'undefined') module.exports = synthPair;
