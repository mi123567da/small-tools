'use strict';

function $(id) { return document.getElementById(id); }
function clockString(frame) {
  const ms = Math.round(frame / DSP.MS);
  const two = v => String(v).padStart(2, '0');
  return two(Math.floor(ms / 60000)) + ':' + two(Math.floor(ms / 1000) % 60) + '.' + String(ms % 1000).padStart(3, '0');
}

(() => {
  const {RATE, MS, MIN, clamp} = DSP;
  const s = {tracks:null, starts:[0,0], lag:0, length:0, from:0, to:0, left:0, span:0,
    pos:0, loop:true, match:true, side:'A', test:null, busy:false, demo:true};
  const monitor = new Monitor();
  const reports = createReports();
  const wave = waveEditor(s, {select:selectRange, seek, refresh:refreshRange});
  const signed = n => (n > 0 ? '+' : '') + Number(n.toFixed(3));
  const sideNumber = () => (s.side === 'X' ? s.test?.actual : s.side) === 'B' ? 1 : 0;
  const locked = () => s.busy || !!s.test;
  const finished = () => !!s.test?.finished;
  let notification, raf = 0, uploadSlot = null, lastVolume = 70;

  function notify(message, error = false) {
    const el = $('toast');
    clearTimeout(notification);
    el.textContent = message;
    el.classList.toggle('error', error);
    el.hidden = false;
    notification = setTimeout(() => { el.hidden = true; }, error ? 5200 : 3200);
  }
  function controls() {
    const disabled = locked();
    for (const id of ['replaceA','replaceB','demo','import','in','out','all','offset','earlier','later','align','match','zero','start','rounds']) {
      $(id).disabled = disabled;
    }
    const halted = s.busy || finished();
    for (const id of ['play','home','loop','sideA','sideB','listenA','listenB']) $(id).disabled = halted;
    $('sideX').disabled = !s.test || halted;
    $('sideX').querySelector('i').hidden = !!s.test;
    $('sideX').title = s.test ? '试听 X (X)' : '开始盲测后可试听 X';
    $('busy').hidden = !s.busy;
    $('startHint').hidden = !!s.test;
    $('xHint').hidden = $('answerHint').hidden = !s.test;
    $('waveHint').textContent = s.test ? '盲测中 · 选区锁定' : '单击定位 · 拖动选段';
    $('standby').hidden = !!s.test;
    $('trial').hidden = !s.test || finished();
    $('finished').hidden = !finished();
    $('finish').hidden = !s.test || finished();
    $('history').hidden = !!s.test;
    $('blindTitle').textContent = s.test && !finished() ? 'ABX 盲测中' : 'ABX 盲测';
    $('blind').setAttribute('aria-label', s.test ? 'ABX 盲测进行中' : 'ABX 盲测');
  }
  function syncTransport() {
    const active = !!monitor.pair;
    drawIcon($('play').querySelector('i'), active ? 'pause' : 'play');
    $('play').setAttribute('aria-label', active ? '暂停' : '播放');
    $('loop').setAttribute('aria-pressed', String(s.loop));
    for (const letter of 'ABX') {
      const selected = s.side === letter;
      $('side' + letter).setAttribute('aria-pressed', String(selected));
      if (letter !== 'X') {
        $('listen' + letter).setAttribute('aria-pressed', String(selected));
        $('listen' + letter).parentElement.classList.toggle('active', selected);
      }
    }
    displayTime();
  }
  function displayTime() {
    $('clock').textContent = clockString(s.pos);
    wave.marker();
  }
  function refreshRange() {
    $('in').value = (s.from / RATE).toFixed(3);
    $('out').value = (s.to / RATE).toFixed(3);
    $('endTime').textContent = '/ ' + clockString(s.to);
    $('endTime').title = '选区长度 ' + ((s.to - s.from) / RATE).toFixed(3) + ' 秒';
    wave.selection();
  }
  function calibrate() {
    s.cal = DSP.calibrate(s.tracks, s.starts, s.from, s.to, s.match);
    const {levels, valid, gainDb, pad, short} = s.cal;
    $('match').setAttribute('aria-checked', String(s.match));
    function pct(db) { return db === null ? '0%' : clamp((db + 60) * 100 / 60, 0, 100) + '%'; }
    levels.forEach((l, i) => {
      const side = 'AB'[i];
      $('level' + side).textContent = l === null ? '低于门限' : l.toFixed(1) + ' LUFS';
      $('raw' + side).style.width = pct(l);
      $('bar' + side).style.width = pct(l === null ? null : l + gainDb[i]);
    });
    const loud = levels[0] > levels[1] ? 0 : 1;
    let text = '保留原始响度差';
    if (s.match && !valid) text = '低于门限，已跳过匹配';
    else if (s.match) text = Math.abs(gainDb[loud]) < .005 ? '两轨已等响' :
      'AB'[loud] + ' 衰减 ' + Math.abs(gainDb[loud]).toFixed(2) + ' dB';
    if (short) text += ' · 短段估计';
    if (pad < -.001) text += ' · 共同 ' + pad.toFixed(1) + ' dB';
    else if (valid && s.match && !short) text += ' · 目标 ' + Math.min(...levels).toFixed(1) + ' LUFS';
    $('matchStatus').textContent = text;
    monitor.switch(sideNumber(), s.cal.gains);
  }
  function tick() {
    if (!monitor.pair) return;
    s.pos = monitor.pair.frame();
    if (!s.loop && s.pos >= s.to) { stop(); return; }
    displayTime();
    raf = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(raf);
    if (monitor.pair) s.pos = monitor.pair.frame();
    monitor.stop();
    syncTransport();
  }
  function playbackError() {
    stop();
    notify('无法启动音频输出。请在支持 Web Audio 的浏览器中重试。', true);
  }
  monitor.onError = playbackError;
  function play() {
    if (!s.tracks || s.busy || finished()) return;
    if (s.pos >= s.to || s.pos < s.from) s.pos = s.from;
    try {
      monitor.play(s, sideNumber());
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
      syncTransport();
    } catch { playbackError(); }
  }
  function seek(pos) {
    if (s.busy || finished() || !s.tracks) return;
    s.pos = clamp(Math.round(pos), s.from, s.to - 1);
    if (monitor.pair) play();
    else displayTime();
  }
  function listen(letter) {
    if (s.busy || finished() || !s.tracks || (letter === 'X' && !s.test)) return;
    s.side = letter;
    if (monitor.pair) {
      monitor.switch(sideNumber(), s.cal.gains);
      syncTransport();
    } else play();
  }
  function selectRange(left, right) {
    if (locked() || !s.tracks) return;
    left = clamp(Math.round(left), 0, s.length - MIN);
    right = clamp(Math.round(right), left + MIN, s.length);
    const playing = !!monitor.pair;
    if (playing) stop();
    s.from = left; s.to = right; s.pos = left;
    refreshRange();
    calibrate();
    if (playing) play();
    else displayTime();
  }
  function setLag(frames, method = '手动') {
    if (locked() || !Number.isFinite(frames)) return;
    const lag = clamp(Math.round(frames), MIN - s.tracks[0].length, s.tracks[1].length - MIN);
    if (lag !== Math.round(frames)) notify('已限制偏移，至少保留 50 毫秒重叠。');
    const playing = !!monitor.pair;
    stop();
    s.lag = lag;
    const {starts, length} = DSP.common(...s.tracks, lag);
    s.starts = starts; s.length = length;
    s.left = s.from = s.pos = 0;
    s.span = s.to = length;
    $('offset').value = Number((lag / MS).toFixed(3));
    $('alignStatus').textContent = method + ' · ' + (lag === 0 ? '起点一致' :
      'B ' + (lag > 0 ? '提前 ' : '延后 ') + signed(Math.abs(lag) / MS).replace('+','') + ' ms');
    $('offset').title = '正值提前 B，负值延后 B。当前偏移 ' + signed(lag) + ' 个采样点。';
    refreshRange();
    calibrate();
    wave.draw();
    syncTransport();
    if (playing) play();
  }
  function autoAlign() {
    if (locked()) return;
    const result = DSP.align(...s.tracks);
    if (result) {
      setLag(result.lag, result.rough ? '粗对齐' : '自动');
      notify(result.rough ? '仅匹配到包络，请试听并手动微调。' : '已对齐，选区恢复到两轨重叠部分。');
    } else notify('未找到可靠的共同片段，保留当前偏移。请手动微调 B。', true);
  }

  function setFiles(tracks, demo) {
    $('toast').hidden = true;
    s.tracks = tracks; s.demo = demo;
    s.side = 'A';
    const sample = tracks.findIndex(t => t.generated);
    $('demoFlag').hidden = sample < 0;
    $('demoFlag').textContent = demo ? '合成示例' : 'AB'[sample] + ' 为示例';
    for (const [i, track] of tracks.entries()) {
      const side = 'AB'[i];
      const name = $('name' + side);
      name.textContent = track.name;
      name.title = track.name;
      $('info' + side).textContent = (track.length / RATE).toFixed(3) + ' s · ' + (track.channels === 2 ? '双声道' : '单声道');
    }
    const estimate = DSP.align(...tracks);
    setLag(estimate?.lag || 0, estimate ? (estimate.rough ? '粗对齐' : '自动') : '未对齐');
    if (!demo) {
      if (estimate && !estimate.rough) notify('音频已载入，B 偏移 ' + signed(estimate.lag / MS) + ' ms。');
      else notify(estimate ? '已按包络粗对齐，请试听并微调。' : '已载入，未发现可靠偏移。当前从两轨起点试听。');
    }
  }

  function loadDemo() {
    if (locked()) return;
    stop();
    s.match = true; s.loop = true;
    const pair = synthPair().map((channels, i) => {
      const buffer = new AudioBuffer({numberOfChannels:2, sampleRate:RATE, length:channels[0].length});
      channels.forEach((ch, c) => buffer.copyToChannel(ch, c));
      const track = DSP.analyze(buffer, i ? '明亮变声' : '柔和原声');
      track.generated = true;
      return track;
    });
    setFiles(pair, true);
  }
  function fileDialog(slot) {
    if (locked()) return;
    uploadSlot = slot;
    $('files').multiple = slot === null;
    $('files').value = '';
    $('files').click();
  }
  async function importFiles(list, slot) {
    if (locked() || !list.length) return;
    const files = Array.from(list);
    $('files').value = '';
    if (files.length > 2) { notify('一次最多导入两段音频。', true); return; }
    if (files.some(file => !file.size || file.size > 256 * 1024 * 1024)) {
      notify('文件为空或超过 256 MiB，请换一个文件。', true); return;
    }
    stop();
    s.busy = true;
    controls();
    const next = s.tracks.slice();
    try {
      // Decode locally at the clock rate shared by analysis, the timeline and both sources.
      const decoder = new OfflineAudioContext(2, 1, RATE);
      for (const [i, file] of files.entries()) {
        let audio;
        try { audio = await decoder.decodeAudioData(await file.arrayBuffer()); }
        catch { throw Error('无法解码「' + file.name + '」。请检查文件或转为 WAV。'); }
        next[files.length === 2 ? i : (slot ?? 0)] = DSP.analyze(audio, file.name);
      }
      s.busy = false;
      setFiles(next, false);
    } catch (err) {
      notify(err.message + ' 原有音轨已保留。', true);
    } finally {
      s.busy = false;
      controls();
    }
  }
  function dropTarget(e) {
    const track = e.target.closest?.('[data-slot]');
    if (track) return Number(track.dataset.slot);
    const rect = $('wave').getBoundingClientRect();
    if (e.clientX >= rect.left && e.clientX < rect.right && e.clientY >= rect.top && e.clientY < rect.bottom) {
      return e.clientY < rect.top + (rect.height + document.querySelector('.trackhint').offsetHeight) / 2 ? 0 : 1;
    }
    return null;
  }
  document.addEventListener('dragover', e => {
    e.preventDefault();
    if (locked()) return;
    const slot = dropTarget(e);
    $('dropHint').textContent = e.dataTransfer.items.length === 2 ? '松开替换 A 和 B' : '松开替换 ' + (slot === 1 ? 'B' : 'A');
    $('dropHint').hidden = false;
  });
  document.addEventListener('dragleave', e => { if (!e.relatedTarget) $('dropHint').hidden = true; });
  document.addEventListener('drop', e => {
    e.preventDefault();
    $('dropHint').hidden = true;
    importFiles(e.dataTransfer.files, dropTarget(e));
  });

  function nextTrial() {
    const test = s.test;
    test.actual = 'AB'[crypto.getRandomValues(new Uint8Array(1))[0] & 1];
    test.since = performance.now();
    $('guessA').disabled = $('guessB').disabled = true;
    const round = test.rows.length;
    setTimeout(() => {
      if (s.test === test && test.rows.length === round && !finished()) {
        $('guessA').disabled = $('guessB').disabled = false;
      }
    }, 250);
    const n = test.rows.length;
    const text = document.createElement('strong');
    text.textContent = (n + 1) + ' / ' + test.planned;
    const steps = document.createElement('div');
    for (let i = 0; i < test.planned; i++) {
      const cell = document.createElement('i');
      cell.className = i < n ? 'done' : (i === n ? 'now' : '');
      steps.append(cell);
    }
    $('progress').replaceChildren(text, steps);
    $('progress').setAttribute('aria-label', '第 ' + (n + 1) + ' 轮，共 ' + test.planned + ' 轮');
    listen('X');
  }
  function startTest() {
    if (locked() || !s.tracks || wave.dragging()) return;
    if (!monitor.volume) { notify('请先解除静音，再开始盲测。'); return; }
    if (!s.cal.valid) { notify('选区中有音轨低于响度门限，请先检查选区和素材。', true); return; }
    $('toast').hidden = true;
    const settings = {
      tracks:s.tracks.map((t, i) => ({name:t.name, generated:!!t.generated, channels:t.channels, durationSec:t.length / RATE,
        lufs:s.cal.levels[i], trimDb:s.cal.gainDb[i], skippedFrames:s.starts[i]})),
      rate:RATE, inSec:s.from / RATE, outSec:s.to / RATE, bAdvanceFrames:s.lag, bAdvanceMs:s.lag / MS,
      match:s.match, short:s.cal.short, padDb:s.cal.pad, initialVolume:monitor.volume,
      initialLoop:s.loop, demo:s.demo
    };
    s.test = {planned:Number($('rounds').value), settings, rows:[], started:new Date().toISOString(), previous:s.side};
    stop();
    s.pos = s.from;
    controls();
    nextTrial();
    $('wave').focus({preventScroll:true});
  }
  function conclude() {
    stop();
    s.test.finished = true;
    delete s.test.actual;
    $('doneMsg').textContent = '已提交 ' + s.test.rows.length + ' 轮，准备好查看答案了。';
    controls();
    $('reveal').focus({preventScroll:true});
  }
  function guess(letter) {
    if (!s.test || finished()) return;
    const test = s.test;
    const elapsedMs = Math.round(performance.now() - test.since);
    if ($('guessA').disabled) return;
    if (monitor.context?.state !== 'running') { notify('请先播放 X。'); return; }
    test.rows.push({actual:test.actual, guess:letter, elapsedMs});
    if (test.rows.length === test.planned) conclude();
    else nextTrial();
  }
  function clearTest() {
    stop();
    s.side = s.test.previous;
    s.test = null;
    s.pos = s.from;
    controls();
    syncTransport();
  }
  function reveal() {
    if (!finished()) return;
    const {planned, settings, rows, started} = s.test;
    const partial = rows.length < planned;
    const summary = DSP.score(rows);
    if (partial) summary.p = null;
    clearTest();
    reports.add({app:'声鉴', version:1, started, completed:new Date().toISOString(),
      settings, planned, partial, summary, rows});
  }
  let resumeTrial = false;
  $('finish').onclick = () => {
    if (!s.test || finished()) return;
    resumeTrial = !!monitor.pair;
    stop();
    $('askText').textContent = s.test.rows.length
      ? '已答 ' + s.test.rows.length + ' 轮。结束后可揭晓已提交的答案，当前轮不计分。'
      : '还没有提交答案，结束后不会产生记录。';
    $('ask').showModal();
  };
  $('ask').addEventListener('close', () => {
    if (resumeTrial && s.test && !finished()) play();
    resumeTrial = false;
  });
  $('confirmFinish').onclick = () => {
    resumeTrial = false;
    $('ask').close();
    if (s.test.rows.length) conclude();
    else clearTest();
  };
  $('start').onclick = startTest;
  $('guessA').onclick = () => guess('A');
  $('guessB').onclick = () => guess('B');
  $('reveal').onclick = reveal;
  $('help').onclick = () => $('guide').showModal();
  for (const btn of document.querySelectorAll('.close')) btn.onclick = () => btn.closest('dialog').close();
  for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) dialog.close();
  });

  $('demo').onclick = loadDemo;
  $('import').onclick = () => fileDialog(null);
  $('replaceA').onclick = () => fileDialog(0);
  $('replaceB').onclick = () => fileDialog(1);
  $('files').onchange = e => importFiles(e.target.files, uploadSlot);
  $('align').onclick = autoAlign;
  $('offset').onchange = e => {
    if (e.target.value === '' || !Number.isFinite(e.target.valueAsNumber)) {
      e.target.value = Number((s.lag / MS).toFixed(3)); return;
    }
    setLag(e.target.valueAsNumber * MS);
  };
  $('earlier').onclick = e => setLag(s.lag - MS * (e.shiftKey ? 10 : 1));
  $('later').onclick = e => setLag(s.lag + MS * (e.shiftKey ? 10 : 1));
  $('zero').onclick = () => setLag(0);
  $('match').onclick = () => { if (!locked()) { s.match = !s.match; calibrate(); } };
  function adjustRange(id) {
    const val = $(id).valueAsNumber;
    if (!Number.isFinite(val)) { refreshRange(); return; }
    const point = Math.round(val * RATE);
    if (id === 'in') selectRange(clamp(point, 0, s.to - MIN), s.to);
    else selectRange(s.from, clamp(point, s.from + MIN, s.length));
  }
  $('in').onchange = () => adjustRange('in');
  $('out').onchange = () => adjustRange('out');
  $('all').onclick = () => { selectRange(0, s.length); wave.zoom(0); };
  $('play').onclick = () => { if (monitor.pair) stop(); else play(); };
  $('home').onclick = () => { seek(s.from); if (s.from < s.left || s.from >= s.left + s.span) wave.zoom(0); };
  $('loop').onclick = () => {
    s.loop = !s.loop;
    if (monitor.pair) { s.pos = monitor.pair.frame(); play(); }
    syncTransport();
  };
  for (const l of 'ABX') {
    $('side' + l).onclick = () => listen(l);
    if (l !== 'X') $('listen' + l).onclick = () => listen(l);
  }
  function level(value) {
    monitor.level(value);
    if (value > 0) lastVolume = value;
    $('volume').value = value;
    $('volume').style.setProperty('--level', value + '%');
    $('volumeValue').textContent = value + '%';
    $('volume').title = value === 0 ? '静音' : DSP.db(monitorVolume(value)).toFixed(1) + ' dB';
    drawIcon($('mute').querySelector('i'), value === 0 ? 'mute' : 'volume');
    $('mute').setAttribute('aria-pressed', String(value === 0));
  }
  $('volume').oninput = e => level(e.target.valueAsNumber);
  $('mute').onclick = () => level(monitor.volume ? 0 : lastVolume);

  document.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || s.busy || document.querySelector('dialog[open]')) return;
    const key = e.key.toLowerCase();
    if (e.target.matches('input[type=number]')) {
      if (key === 'enter') { e.preventDefault(); e.target.blur(); }
      if (key === 'escape') {
        e.target.value = e.target.id === 'offset' ? Number((s.lag / MS).toFixed(3)) :
          ((e.target.id === 'in' ? s.from : s.to) / RATE).toFixed(3);
        e.target.blur();
      }
      return;
    }
    if (e.target.matches('select') && (key.startsWith('arrow') || key === 'enter' || key === ' ' || /^\d$/.test(key))) return;
    if (e.target.matches('input[type=range]') && (key.startsWith('arrow') || key === 'home' || key === 'end')) return;
    if (e.repeat && key !== 'arrowleft' && key !== 'arrowright') {
      if (key === ' ' || key === 'enter') e.preventDefault();
      return;
    }
    switch (key) {
      case ' ': $('play').click(); break;
      case 'a': case 'b': case 'x': listen(key.toUpperCase()); break;
      case 'l': $('loop').click(); break;
      case 'm': $('mute').click(); break;
      case 'home': $('home').click(); break;
      case 'g': $('all').click(); break;
      case 'i': selectRange(Math.min(s.pos, s.to - MIN), s.to); break;
      case 'o': selectRange(s.from, Math.max(s.pos, s.from + MIN)); break;
      case 'arrowleft': case 'arrowright': seek(s.pos + (key === 'arrowleft' ? -1 : 1) * (e.shiftKey ? .05 : .5) * RATE); break;
      case '+': case '=': wave.zoom(.5); break;
      case '-': wave.zoom(2); break;
      case '0': wave.zoom(0); break;
      case 't': startTest(); break;
      case '1': case '2': guess(key === '1' ? 'A' : 'B'); break;
      case 'enter': if (finished()) reveal(); else return; break;
      case '?': $('help').click(); break;
      default: return;
    }
    e.preventDefault();
  });
  window.addEventListener('pagehide', () => stop());
  try {
    level(monitor.volume);
    loadDemo();
    controls();
  } catch (err) {
    $('busy').hidden = true;
    notify('音频初始化失败，请用新版 Chrome 或 Edge 打开。' + err.message, true);
  }
})();
