'use strict';

function createReports() {
  const history = [];
  let current = null;
  function show(index) {
    const session = history[index];
    if (!session) return;
    current = session;
    const {summary, settings, rows} = session;
    const {correct, total, rate, p} = summary;
    $('score').textContent = correct + ' / ' + total;
    $('rate').textContent = (rate * 100).toFixed(1) + '%';
    $('chance').textContent = session.partial
      ? '提前结束，仅汇总已提交的轮次。'
      : '若每轮都随机猜，答对至少 ' + correct + ' 轮的概率为 ' + (p < .0001 ? '< 0.01%' : (p * 100).toFixed(2) + '%') + '。';
    $('resultMeta').textContent = settings.tracks.map((t, i) =>
      'AB'[i] + '　' + t.name + '　' + (t.lufs == null ? '低于门限' : t.lufs.toFixed(1) + ' LUFS') +
      '　' + t.trimDb.toFixed(2) + ' dB').join('\n') + '\n' +
      '选区 ' + settings.inSec.toFixed(3) + ' – ' + settings.outSec.toFixed(3) + ' 秒　B 偏移 ' +
      settings.bAdvanceMs.toFixed(3) + ' ms　' + (settings.match ? '响度匹配' : '原始电平差');
    const body = $('rows');
    body.replaceChildren();
    rows.forEach((row, i) => {
      const tr = document.createElement('tr');
      const ok = row.guess === row.actual;
      for (const value of [i + 1, row.guess, row.actual, ok ? '正确' : '错误', (row.elapsedMs / 1000).toFixed(1) + ' s']) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.append(td);
      }
      tr.cells[3].className = ok ? 'correct' : 'incorrect';
      body.append(tr);
    });
    $('report').scrollTop = 0;
  }
  function open() {
    $('empty').hidden = history.length > 0;
    $('result').hidden = !history.length;
    const select = $('sessions');
    select.replaceChildren();
    history.forEach((item, i) => {
      const date = new Date(item.completed).toLocaleString('zh-CN', {hour12:false});
      select.add(new Option('第 ' + (history.length - i) + ' 次 · ' + date + ' · ' + item.rows.length + ' 轮' +
        (item.partial ? '（提前结束）' : ''), i));
    });
    show(0);
    $('report').showModal();
  }
  function add(session) {
    history.unshift(session);
    $('historyCount').textContent = history.length;
    $('intro').textContent = '上次答对 ' + session.summary.correct + ' / ' + session.summary.total + ' 轮。可在记录中查看或导出。';
    open();
  }
  function csv(data) {
    const {settings, summary, completed, planned, partial, rows} = data;
    const [a, b] = settings.tracks;
    const values = [
      ['完成时间UTC','计划轮数','已答轮数','提前结束','轮次','选择','实际X','是否正确','用时ms','答对总数','正确率','随机猜测尾概率',
        '音频A','音频B','选区起点秒','选区终点秒','B提前采样点','B提前ms','采样率Hz','响度匹配','A原始LUFS','B原始LUFS','A调整dB','B调整dB','共同衰减dB','初始监听音量%'],
      ...rows.map((row, i) => [
        completed, planned, summary.total, partial ? '是' : '否', i + 1, row.guess, row.actual,
        row.actual === row.guess ? '是' : '否', row.elapsedMs, summary.correct, summary.rate, partial ? '' : summary.p,
        a.name, b.name, settings.inSec, settings.outSec, settings.bAdvanceFrames, settings.bAdvanceMs,
        settings.rate, settings.match ? '开' : '关', a.lufs, b.lufs, a.trimDb, b.trimDb, settings.padDb, settings.initialVolume
      ])
    ];
    function escape(value) {
      // Keep a leading formula marker in a file name from being interpreted by a spreadsheet.
      let v = String(value ?? '');
      if (typeof value === 'string' && /^\s*[=+\-@\t\r\n]/.test(v)) v = "'" + v;
      return '"' + v.replace(/"/g, '""') + '"';
    }
    return '\uFEFF' + values.map(row => row.map(escape).join(',')).join('\r\n') + '\r\n';
  }
  function save(format) {
    if (!current) return;
    const isCsv = format === 'csv';
    const data = isCsv ? csv(current) : JSON.stringify(current, null, 2);
    const blob = new Blob([data], {type:isCsv ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '声鉴-ABX-' + current.completed.slice(0,19).replace(/\D/g, '') + 'Z.' + format;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
  $('sessions').onchange = e => show(Number(e.target.value));
  $('history').onclick = open;
  $('csv').onclick = () => save('csv');
  $('json').onclick = () => save('json');
  return {add};
}
