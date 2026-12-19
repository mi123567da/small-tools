'use strict';

// The paired sources always run together. Only their linear weights change.
// Time coordinates other than Web Audio scheduling times are integer frames.
function makePair(ctx, dest, tracks, starts, from, to, pos, loop, side, gains, when) {
  const rate = DSP.RATE, edge = .0025, fade = .012;
  const entry = DSP.clamp(pos, from, to - 1);
  const period = (to - from) / rate;
  const firstEnd = when + (to - entry) / rate;
  let next = firstEnd, stopped = false;
  const envelope = ctx.createGain();
  envelope.connect(dest);
  envelope.gain.setValueAtTime(0, when);
  envelope.gain.linearRampToValueAtTime(1, when + Math.min(edge, (firstEnd - when) / 2));
  const nodes = tracks.map((tr, i) => {
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = tr.buffer;
    source.loop = loop;
    source.loopStart = (starts[i] + from) / rate;
    source.loopEnd = (starts[i] + to) / rate;
    gain.gain.setValueAtTime(i === side ? gains[i] : 0, when);
    source.connect(gain).connect(envelope);
    source.start(when, (starts[i] + entry) / rate);
    if (!loop) source.stop(firstEnd);
    const initial = i === side ? gains[i] : 0;
    return {source, gain, initial, target:initial, changed:when};
  });
  let remaining = nodes.length;
  for (const {source, gain} of nodes) {
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (!--remaining) envelope.disconnect();
    };
  }
  // The browser loops the audio sample-accurately. These short edge ramps
  // suppress clicks when the chosen endpoints are far from zero crossings.
  function schedule(until) {
    if (stopped) return;
    while (Number.isFinite(next) && (next <= until || next === firstEnd)) {
      const before = next === firstEnd ? Math.min(edge, (firstEnd - when) / 2) : edge;
      if (next - before >= ctx.currentTime) {
        envelope.gain.setValueAtTime(1, next - before);
        envelope.gain.linearRampToValueAtTime(0, next);
        if (loop) envelope.gain.linearRampToValueAtTime(1, next + edge);
      }
      next = loop ? next + period : Infinity;
    }
  }
  schedule(when + 4);
  function ramp(node, target, at) {
    // A new ramp needs its own start event, even after a long constant value.
    // Rebuild the previous ramp up to the interruption for very fast switches.
    const param = node.gain.gain, elapsed = at - node.changed;
    const held = node.initial + (node.target - node.initial) * DSP.clamp(elapsed / fade, 0, 1);
    param.cancelScheduledValues(at);
    if (elapsed > 0 && elapsed <= fade + 1e-9) param.linearRampToValueAtTime(held, at);
    else param.setValueAtTime(held, at);
    param.linearRampToValueAtTime(target, at + fade);
    node.initial = held;
    node.target = target;
    node.changed = at;
  }
  return {
    setSide(channel, levels, at = ctx.currentTime) {
      if (!stopped) nodes.forEach((node, i) => {
        ramp(node, i === channel ? levels[i] : 0, Math.max(at, when));
      });
    },
    frame(time = ctx.currentTime) {
      const n = entry - from + Math.max(0, Math.floor((time - when) * rate + 1e-6));
      return loop ? from + n % (to - from) : Math.min(to, from + n);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      const held = envelope.gain.value;
      envelope.gain.cancelScheduledValues(now);
      envelope.gain.setValueAtTime(held, now);
      envelope.gain.linearRampToValueAtTime(0, now + .003);
      for (const {source} of nodes) source.stop(now + .004);
    },
    schedule
  };
}

function monitorVolume(percent) { return (percent / 100) ** 2; }

class Monitor {
  constructor() {
    this.context = null;
    this.output = null;
    this.pair = null;
    this.volume = 70;
    this.timer = 0;
  }
  open() {
    if (!this.context) {
      const ctx = new AudioContext({sampleRate: DSP.RATE, latencyHint: 'interactive'});
      this.output = ctx.createGain();
      this.output.channelCount = 2;
      this.output.channelCountMode = 'explicit';
      this.output.gain.value = monitorVolume(this.volume);
      this.output.connect(ctx.destination);
      this.context = ctx;
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {
      this.stop();
      this.onError?.();
    });
  }
  play(state, side) {
    this.open();
    this.stop();
    const ctx = this.context;
    this.pair = makePair(ctx, this.output, state.tracks, state.starts, state.from, state.to,
      state.pos, state.loop, side, state.cal.gains, ctx.currentTime + .008);
    this.timer = setInterval(() => {
      this.pair?.schedule(ctx.currentTime + 4);
      if (this.context.state === 'interrupted') this.onError?.();
    }, 600);
  }
  switch(side, gains) { this.pair?.setSide(side, gains); }
  level(value) {
    this.volume = value;
    if (this.output) this.output.gain.setTargetAtTime(monitorVolume(value), this.context.currentTime, .008);
  }
  stop() {
    clearInterval(this.timer);
    this.pair?.stop();
    this.pair = null;
  }
}
