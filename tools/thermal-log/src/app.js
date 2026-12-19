'use strict';
(()=>{
  const $=id=>document.getElementById(id);
  const {channels:ch,isNum,fmt,signed,precision,deltaUnit,clean,round,clamp}=WC;
  const icon=id=>`<svg class="icon" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const letters=['A','B'];
  const s={logs:[null,null],ranges:[null,null],demo:false,busy:false,metric:'cpu',
    matched:false,w:3,b:2,m:null,remember:{temp:'cpu',fan:'fan'}};
  const fileInput=$('fileInput'), plot=$('plot');
  let target=0, frame;
  const unit=log=>log.unit==='s'?'秒':'序号';
  const duration=log=>log.unit==='s'?clean(log.end)+' s':'序号 0–'+log.end;
  const warn=message=>{
    $('errorBox').hidden=!message;
    $('errorBox').querySelector('span').textContent=message||'';
  };
  const invalid=message=>{$('rangeMsg').textContent=message;};
  const letterAt=i=>letters[i];
  function synthetic(i) {
    // Intentionally generated on-device. No measurement or file metadata embedded.
    const rows=['Seconds,CPU_C,TZ01_C,Package_W,Busy_pct,CPU_RPM,GPU_RPM'];
    for(let j=0;j<=120;j++) {
      const u=j+i*.85, wave=4*Math.sin(u*.18)+2.2*Math.sin(u*.39)+1.5*Math.sin(u*1.34);
      const phase=13*(1-Math.exp(-u/23))-9/(1+Math.exp(-(u-87)/2));
      const pulse=5.5*Math.exp(-((u-64)**2)/72)+4*Math.exp(-((u-34)**2)/24);
      const temp=56.5+phase+wave*.65+pulse-i*(4.1+1.4*Math.sin(u*.14));
      const pw=31+phase*.78+wave*1.35+pulse+Math.cos(u*1.72)*2-i*1.5;
      const pc=9+phase*.8+wave*1.28+3*Math.sin(u*.76)+pulse-i;
      const rpm=2350+phase*90+Math.sin(u*.22)*74-i*110;
      rows.push([j,fmt(temp,1),fmt(temp+.8+Math.sin(u*.6)*2,1),fmt(pw),fmt(pc),Math.round(rpm),Math.round(rpm*.72)].join(','));
    }
    return Object.assign(WC.parse(rows.join('\n')),{name:i?'模拟对照组':'模拟基准组'});
  }
  function resetState(logs,demo=false) {
    s.logs=logs;s.demo=demo;s.ranges=logs.map(l=>l?[0,l.end]:null);
    s.metric='cpu';s.matched=false;s.w=3;s.b=2;s.remember={temp:'cpu',fan:'fan'};
    $('watts').value=3;$('percent').value=2;$('quality').open=false;
    warn();invalid();recompute(true);
  }
  const showDemo=()=>resetState([synthetic(0),synthetic(1)],true);

  function setSlot(log,i){
    const letter=letterAt(i),el=$('slot'+letter);
    el.innerHTML=`<b class="tag">${letter}</b><div class="fileCopy"><strong></strong><span>${log?log.rows.length+' 点　·　'+duration(log):i?'拖入对照日志':'拖入基准日志'}</span></div>
      <button class="choose" aria-label="选择 ${letter} 的 CSV" ${s.busy?'disabled':''}>${icon('file')}${log&&!s.demo?'替换':'选择 CSV'}</button>
      ${log&&!s.demo?`<button class="iconButton remove" aria-label="移除 ${letter}" ${s.busy?'disabled':''}>${icon('x')}</button>`:''}`;
    const title=el.querySelector('strong');
    title.textContent=log?log.name:'选择 CSV 日志'; title.title=title.textContent;
    el.querySelector('.choose').onclick=()=>openFile(i);
    if (el.querySelector('.remove')) el.querySelector('.remove').onclick=()=>{
      s.logs[i]=null;s.ranges[i]=null;s.matched=false;warn();invalid();
      recompute(true);
    };
    el.onclick=e=>{if(!s.busy&&!e.target.closest('button'))openFile(i);};
  }
  function renderFiles() {
    s.logs.forEach(setSlot);
    const n=s.logs.filter(Boolean).length;
    $('modeInfo').innerHTML=s.busy?'正在本机读取…':s.demo?
      '<b class="demoBadge">模拟示例</b><span>首次导入 CSV 将同时替换两组示例</span>':
      n===2?`<b class="ready">${icon('check')}已载入两份日志</b><span>请核对顺序，A 为基准，B 为对照</span>`:
      n?'再载入一份日志即可比较和导出。':'请拖入 CSV 或点击选择。';
    $('demo').hidden=s.demo;$('clear').hidden=!n;$('empty').hidden=!!n;$('work').hidden=!n;
    $('swap').disabled=!n||s.busy;
    for (const id of ['clear','demo','openBoth']) $(id).disabled=s.busy;
    $('export').disabled=s.busy||!s.m?.have;
  }
  function openFile(i) {
    if (s.busy) return;
    target=i;fileInput.value='';fileInput.click();
  }
  async function load(files,i) {
    if (s.busy||!files.length) return;
    warn();invalid();
    if (files.length>2||i===-1&&files.length!==2) return warn('请一次选择两份 CSV。也可以使用 A 或 B 的按钮单独导入。');
    s.busy=true;renderFiles();
    try {
      const loaded=[];
      for (const file of files) {
        const letter=letterAt(files.length===2?loaded.length:i);
        try {
          if (file.size>WC.maxBytes) throw Error('文件超过 16 MiB，请先按时间拆分。');
          const log=WC.parse(WC.decode(await file.arrayBuffer()));
          log.name=file.name;
          loaded.push(log);
        } catch(e) {
          throw Error(`${letter} 读取失败。${e instanceof DOMException?'文件不可读，请检查本机访问权限。':e.message} 当前数据未更改。`);
        }
      }
      if (loaded.length===2) resetState(loaded);
      else {
        if (s.demo||!s.logs.some(Boolean)) {
          const next=[null,null];next[i]=loaded[0]; resetState(next);
        } else {
          s.logs[i]=loaded[0];s.ranges[i]=[0,loaded[0].end];s.matched=false;recompute(true);
        }
      }
    } catch(e) {warn(e.message);}
    finally {s.busy=false;renderFiles();}
  }
  $('openBoth').onclick=()=>openFile(-1);
  fileInput.onchange=()=>{
    const files=Array.from(fileInput.files);
    fileInput.value='';
    load(files,target);
  };
  document.ondragover=e=>e.preventDefault();
  document.ondrop=e=>{
    e.preventDefault();
    const slot=e.target.closest('.slot');
    document.querySelectorAll('.drag').forEach(el=>el.classList.remove('drag'));
    if (document.querySelector('dialog[open]')) return;
    const i=slot?Number(slot.id==='slotB'):s.logs[0]&&!s.demo&&!s.logs[1]?1:0;
    load(Array.from(e.dataTransfer.files),i);
  };
  for(const el of document.querySelectorAll('.slot')){
    el.ondragover=e=>{e.preventDefault();el.classList.add('drag');};
    el.ondragleave=e=>{if(!el.contains(e.relatedTarget))el.classList.remove('drag');};
  }
  $('clear').onclick=()=>resetState([null,null]);
  $('swap').onclick=()=>{
    s.logs.reverse();s.ranges.reverse();warn();invalid();recompute();
  };
  $('errorBox').querySelector('button').onclick=()=>warn();
  $('demo').onclick=()=>s.logs.some(Boolean)?$('confirmDemo').showModal():showDemo();
  $('doDemo').onclick=()=>{$('confirmDemo').close();showDemo();};
  $('help').onclick=()=>$('guide').showModal();
  for(const el of document.querySelectorAll('.close')) el.onclick=()=>el.closest('dialog').close();

  function chooseSource(group,auto=false) {
    const m=s.m,candidates=m.all.filter(k=>ch[k][2]===group);
    const valid=k=>isNum(m.raw[k].d);
    const prefer=candidates.find(k=>valid(k)&&k!=='other') || candidates.find(valid);
    if (!auto&&candidates.includes(s.remember[group])) return s.remember[group];
    return prefer||candidates.find(k=>m.present.includes(k))||candidates[0];
  }
  function recompute(auto=false,keepControls=false) {
    const wins=s.logs.map((log,i)=>log?WC.slice(log,...s.ranges[i]):null);
    s.m=WC.analyze(...wins,s.w,s.b);
    if (!keepControls) renderFiles();
    if(!s.logs.some(Boolean)) {
      fileInput.value='';
      cancelAnimationFrame(frame);
      plot.onblur=plot.onkeydown=null;
      for (const id of ['plot','metric','legend','metricName','sourceNote','rulers','headline','results','advice','details','qualityBadge','preview']) $(id).replaceChildren();
      return;
    }
    if(auto||!s.m.all.includes(s.metric)) {
      const group=['temp','power','busy','fan'].find(g=>s.m.present.some(k=>ch[k][2]===g));
      s.metric=chooseSource(group,true);
      s.remember[group]=s.metric;
    }
    renderView(keepControls);
  }
  function selectMetric(key) {
    s.metric=key;s.remember[ch[key][2]]=key;
    renderView();
  }
  for(const el of document.querySelectorAll('#tabs button')) el.onclick=()=>selectMetric(chooseSource(el.dataset.group));
  $('metric').onchange=e=>selectMetric(e.target.value);
  $('raw').onclick=()=>{s.matched=false;renderView();};
  $('matched').onclick=()=>{s.matched=true;renderView();};
  for (const [id,k] of [['watts','w'],['percent','b']]) {
    const el=$(id);
    el.onchange=()=>{
      if (!el.validity.valid||el.value==='') {
        el.value=s[k];warn(`容差可填 0 至 ${el.max}，最多一位小数。已恢复原值。`);return;
      }
      s[k]=el.valueAsNumber;warn();recompute();
    };
    el.onkeydown=e=>{if(e.key==='Enter')el.blur();};
  }
  function draw() {
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      if (!plot.clientWidth||!s.logs.some(Boolean)) return;
      plot.onkeydown=null;
      Graphs.render(plot,s.m,s.metric,s.matched,brush,resetRanges);
    });
  }
  new ResizeObserver(draw).observe(plot);
  function renderView(keepControls=false){
    const m=s.m,k=s.metric,[name,u,group]=ch[k];
    for(const e of document.querySelectorAll('#tabs button'))e.setAttribute('aria-pressed',e.dataset.group===group);
    const candidates=m.all.filter(i=>ch[i][2]===group);
    $('metric').hidden=candidates.length<2;$('metricName').hidden=candidates.length>=2;
    $('metricName').textContent=name+' · '+u;
    $('metric').innerHTML=candidates.map(i=>{
      const {A,B}=m.raw[i];
      const side=m.have&&(!A.n||!B.n)?A.n?' · 仅 A':B.n?' · 仅 B':' · 缺数':'';
      return `<option value="${i}">${ch[i][0]} · ${ch[i][1]}${side}</option>`;
    }).join('');
    $('metric').value=k;
    $('legend').innerHTML=letters.map((l,i)=>s.logs[i]?`<span class="${l}"><i></i>${l} <b>${s.matched?(m.fit.stats[k][l].n+' 对'):m.raw[k][l].n+' 点'}</b></span>`:'').join('');
    const mixed=m.have&&m.a.log.unit!==m.b.log.unit;
    $('axisCaption').textContent=m.wins.some(w=>w.log.unit==='#')?'横轴为窗口内样本序号':'横轴从各自窗口起点计时';
    $('plotHint').textContent=mixed?'单位不同，请分别裁选':'悬停读数 · 拖动框选';
    const notes=[];
    if (k==='tz') notes.push('TZ01 是独立温区，不能代替 CPU 温度。');
    if (k==='tctl') notes.push('Tctl 单独统计，不与 CPU_C 或 TZ01 合并。');
    if (k==='other') notes.push('Temperature 未标明传感器，仅展示读数，不计算温差。');
    if (m.have&&!!m.raw[k].A.n!==!!m.raw[k].B.n) notes.push((m.raw[k].A.n?'B':'A')+' 缺少此项读数。');
    if (s.matched) notes.push('亮点为双方此项均有效的配对，浅线为全窗口。');
    $('sourceNote').hidden=!notes.length;$('sourceNote').textContent=notes.join(' ');
    draw();if(!keepControls)renderRulers();renderSummary();renderDetails();
  }

  function resetRanges() {
    invalid();
    s.ranges=s.logs.map(log=>log?[0,log.end]:null); recompute();
  }
  $('reset').onclick=resetRanges;
  function brush(lo,hi) {
    const ranges=s.ranges.map((range,i)=>range&&[round(range[0]+lo),Math.min(range[1],round(range[0]+hi))]);
    if (ranges.some((r,i)=>r&&!WC.slice(s.logs[i],...r).rows.length)) {
      invalid('所选区间在某一组内没有采样点，已保留原窗口。请分别拖动时间尺。');return;
    }
    s.ranges=ranges;invalid();recompute();
  }
  function renderRulers(){
    const wrap=$('rulers');
    wrap.innerHTML='';
    s.logs.forEach((log,i)=>{
      if(!log)return;
      const l=letters[i],range=s.ranges[i],el=document.createElement('div');
      el.className='range '+l;
      el.innerHTML=`<b class="tag">${l}</b><div class="trackBox">
          <div class="track">${Graphs.mini(log,s.metric)}<div class="band"></div></div>
          ${[0,1].map(j=>`<button class="rangeThumb" type="button" role="slider" aria-label="${l} ${j?'结束':'开始'}${unit(log)}" aria-valuemin="0" aria-valuemax="${log.end}" ${!log.end?'disabled':''}></button>`).join('')}
        </div><div class="bounds">
        <input type="number" step="${log.unit==='s'?'any':'1'}" min="0" max="${log.end}" aria-label="${l} 起点" value="${range[0]}">
        <span>–</span>
        <input type="number" step="${log.unit==='s'?'any':'1'}" min="0" max="${log.end}" aria-label="${l} 终点" value="${range[1]}">
        <span>${log.unit}</span></div>`;
      wrap.append(el);
      const box=el.querySelector('.trackBox'),band=el.querySelector('.band');
      const fields=[...el.querySelectorAll('input')],handles=[...el.querySelectorAll('.rangeThumb')];
      const pos=(n,j)=>log.end?100*n/log.end:j*100;
      const paint=r=>{
        handles.forEach((h,j)=>{
          h.style.left=pos(r[j],j)+'%';h.setAttribute('aria-valuenow',r[j]);
          h.setAttribute('aria-valuetext',r[j]+unit(log));fields[j].value=r[j];
          h.style.zIndex=(j===0&&r[1]===log.end)?'3':'2';
        });
        band.style.left=pos(r[0],0)+'%';band.style.right=(100-pos(r[1],1))+'%';
      };
      paint(range);
      const commit=(r,focus)=>{
        if (r.some(n=>!isNum(n)||n<0||n>log.end||log.unit==='#'&&!Number.isInteger(n))||r[0]>r[1]) {
          invalid(`${l} 起止值需介于 0 和 ${log.end} 之间，起点不能晚于终点。已恢复原窗口。`);paint(range);return;
        }
        if (!WC.slice(log,...r).rows.length) {invalid(`${l} 窗口内没有采样点，已恢复原窗口。`);paint(range);return;}
        invalid();if(r[0]===range[0]&&r[1]===range[1])return;
        // A change event can be fired by clicking the next input. Preserve that target and its focus.
        range[0]=r[0];range[1]=r[1];paint(range);recompute(false,true);
        if (focus!==undefined)wrap.querySelectorAll('.'+l+' .rangeThumb')[focus].focus({preventScroll:true});
      };
      fields.forEach(field=>{
        field.onchange=()=>commit(fields.map(f=>round(f.valueAsNumber)));
        field.onkeydown=e=>{if(e.key==='Enter')field.blur();else if(e.key==='Escape'){paint(range);field.blur();}};
      });
      handles.forEach((h,j)=>{
        h.onkeydown=e=>{
          if(!['Home','End','ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key))return;
          e.preventDefault();
          const r=range.slice(),toRight=['ArrowRight','ArrowUp'].includes(e.key);
          let val=e.key==='Home'?0:e.key==='End'?log.end:
            toRight?log.rows.find(pt=>pt.t>r[j])?.t??log.end:log.rows.findLast(pt=>pt.t<r[j])?.t??0;
          r[j]=clamp(val,j?r[0]:0,j?log.end:r[1]);commit(r,j);
        };
      });
      if(!log.end)return;
      let drag=null;
      const getTime=e=>{
        const rect=box.getBoundingClientRect(), frac=clamp((e.clientX-rect.left)/rect.width,0,1);
        const t=frac*log.end;
        if(frac===0||frac===1)return frac*log.end;
        return log.unit==='#'?Math.round(t):clamp(Math.round(t*1000)/1000,0,log.end);
      };
      const move=e=>{
        if(!drag)return;
        const {j,r}=drag;
        r[j]=clamp(getTime(e),j?r[0]:0,j?log.end:r[1]);paint(r);
      };
      box.onpointerdown=e=>{
        if(e.button!==0)return;
        e.preventDefault();box.setPointerCapture(e.pointerId);
        const t=getTime(e);
        let j=handles.indexOf(e.target);
        if(j<0)j=t<(range[0]+range[1])/2?0:1;
        drag={j,r:range.slice()};
        if (!handles.includes(e.target))move(e);
      };
      box.onpointermove=move;
      box.onpointerup=()=>{if(drag){const r=drag.r;drag=null;commit(r);}};
      box.onpointercancel=()=>{drag=null;paint(range);};
    });
  }
  const number=(k,v)=>fmt(v,precision(k));
  const diff=(k,v)=>k==='other'?'—':signed(v,precision(k));
  const fitDescription=m=>m.fit.pairs.length?`相近负载 ${m.fit.pairs.length} 对 · 覆盖 A ${fmt(100*m.fit.pairs.length/m.A.length,0)}% / B ${fmt(100*m.fit.pairs.length/m.B.length,0)}%`:
    !m.fit.na||!m.fit.nb?'功率或忙碌率缺数，无法配对':'容差内没有相近负载';
  function renderSummary() {
    const m=s.m,k=s.metric,stat=s.matched?m.fit.stats:m.raw,v=stat[k],n=m.fit.pairs.length;
    $('raw').setAttribute('aria-pressed',!s.matched);$('matched').setAttribute('aria-pressed',s.matched);
    $('matched').disabled=!m.have;$('tolerance').hidden=!s.matched;
    let sub=m.have?fitDescription(m):'等待另一份日志';
    if(s.matched&&n&&v.A.n!==n) sub+=` · 本项 ${v.A.n} 对`;
    const val=isNum(v.d)&&k!=='other'?`<strong>${diff(k,v.d)}</strong><span>${deltaUnit(k)}</span>`:'<strong>—</strong>';
    $('headline').innerHTML=`<div class="measure"><div>${val}</div><span>${ch[k][0]}<br>${s.matched?'配对均值差':'窗口均值差'}</span></div>
      <div class="matchInfo">${sub}</div>`;
    $('results').innerHTML=`<table><thead><tr><th scope="col">指标</th><th scope="col" class="A">A</th><th scope="col" class="B">B</th><th scope="col">差值</th></tr></thead>
      <tbody>${m.all.map(key=>{
        const e=stat[key],d=diff(key,e.d);
        return `<tr data-key="${key}" class="${k===key?'selected':''}"><th scope="row"><button aria-pressed="${k===key}">${ch[key][0]} <small>${ch[key][1]}</small></button></th>
          <td title="A 有效 ${e.A.n} 点">${number(key,e.A.mean)}</td><td title="B 有效 ${e.B.n} 点">${number(key,e.B.mean)}</td><td>${d}</td></tr>`;
      }).join('')}</tbody></table>`;
    for(const row of $('results').querySelectorAll('tr[data-key]'))row.onclick=()=>selectMetric(row.dataset.key);
    const notes=[],c=m.condition;
    if(m.have) {
      if(!m.commonTemps.length) notes.push('缺少同一来源的明确温度读数，不比较跨传感器温差。');
      if(!isNum(m.raw.power.d)||!isNum(m.raw.busy.d)||!m.fit.na||!m.fit.nb) notes.push('缺少完整的功率与忙碌率，无法判断负载是否相近。');
      else if(!m.sameLoad) notes.push(`窗口负载不同。功率差 ${signed(m.raw.power.d)} W，忙碌率差 ${signed(m.raw.busy.d)} 个百分点。`);
      if(!n&&m.fit.na&&m.fit.nb) notes.push('两组在设定容差内没有可配对的样本。');
      if(c.different.length||c.varying.length) notes.push(`${[...new Set([...c.different,...c.varying])].join('、')}存在差异或波动。`);
      if(c.missing.length)notes.push(`${c.missing.join('、')}记录不全。`);
      if(m.temporal.length)notes.push(m.temporal.join('，')+'。');
      if(n&&m.low)notes.push(n<5?'配对不足 5 对。':'至少一组配对覆盖不足一半。');
      if(n>=5&&m.fit.stats[k].A.n<5)notes.push('本项双方读数齐全的样本不足 5 对。');
      if(n&&isNum(m.raw[k].d)&&isNum(m.fit.stats[k].d)&&k!=='other'&&m.fit.stats[k].d*m.raw[k].d<0)notes.push('本项窗口与配对差值方向相反。');
      if(m.shortage.length)notes.push(`${m.shortage.map(i=>ch[i][0]).join('、')}有缺数。`);
      if(m.wins.some(w=>w.log.loss))notes.push('部分记录异常，请展开数据检查。');
    } else notes.push('当前仅显示单组读数。导入另一份日志后可查看差值和相近负载。');
    $('advice').className=notes.length&&m.have?'caution':'calm';
    $('advice').innerHTML=`<h3>${icon(notes.length&&m.have?'alert':'help')}${m.have?'解读提示':'单组查看'}</h3><p>${notes.join(' ')}${m.have?' 温差不能单独证明散热改善。':''}</p>`;
  }

  function renderDetails() {
    const m=s.m,n=m.fit.pairs.length;
    $('qualityBadge').textContent=letters.map((l,i)=>s.logs[i]?l+' '+(i?m.B:m.A).length+' 点':'').filter(Boolean).join('　')+
      (m.shortage.length?'　·　'+m.shortage.length+' 项缺数':'')+(m.wins.some(w=>w.log.loss)?'　·　记录异常':'');
    const quality=letters.map((l,i)=>{
      const win=i?m.b:m.a;if(!win)return '';
      const log=win.log;
      const axis={seconds:'Seconds',clock:'Time',index:'序号'}[log.axis];
      const signals=WC.describeSignals(win);
      return `<div><b class="${l}">${l}　${win.rows.length} / ${log.rows.length} 点</b>
      <p>${axis} · ${win.lo} – ${win.hi} ${log.unit}${log.unit==='s'&&log.step?' · 中位间隔 '+log.step+' s':''} · 有效负载 ${i?m.fit.nb:m.fit.na} 点</p>
      ${signals?`<p>${signals}</p>`:''}
      <p>${log.flags.length?log.flags.join('。')+'。':'未发现格式异常。'}</p></div>`;
    }).join('');
    const cell=(a,k,len)=>a.n?`<td>${a.n} / ${len}</td><td>${number(k,a.min)} ～ ${number(k,a.max)}</td>`:'<td>无读数</td><td>—</td>';
    const stats=m.all.map(k=>`<tr><th>${ch[k][0]} · ${ch[k][1]}</th>${cell(m.raw[k].A,k,m.A.length)}${cell(m.raw[k].B,k,m.B.length)}<td>${m.fit.stats[k].A.n}</td></tr>`).join('');
    const primary=s.metric, pairs=m.fit.pairs.slice(0,200).map(pair=>`<tr>${pair.map(r=>`<td>${r.t}</td><td>${fmt(r.power)}</td><td>${fmt(r.busy)}</td><td>${number(primary,r[primary])}</td>`).join('')}</tr>`).join('');
    const h=letters.map((l,i)=>`<th>${l} · ${s.logs[i]?.unit||'s'}</th><th>W</th><th>%</th><th>${ch[primary][0]}</th>`).join('');
    $('details').innerHTML=`<div class="infoGrid">${quality}</div>
      <p>窗口内有效数 / 总点数及最小值～最大值。缺数不补零。忙碌率差用百分点，差值按未取整均值计算。</p>
      <div class="scroll"><table><thead><tr><th>指标</th><th>A 有效</th><th>A 范围</th><th>B 有效</th><th>B 范围</th><th>双方有效对数</th></tr></thead>
        <tbody>${stats}</tbody></table></div>
      <p>${m.have?fitDescription(m):'等待两组数据'}。功率差 ≤ ${s.w} W，忙碌率差 ≤ ${s.b} 个百分点。两项需同时满足，每点仅用一次。配对不控制室温、风扇和温度滞后。</p>
      ${n?`<details><summary>展开配对明细 · ${ch[primary][0]}（${ch[primary][1]}）${n>200?' · 仅列前 200 对':''}${icon('chevron')}</summary><div class="scroll pairs"><table><thead><tr>${h}</tr></thead><tbody>${pairs}</tbody></table></div></details>`:''}`;
  }
  $('reportDialog').onclose=()=>$('preview').replaceChildren();
  $('export').onclick=()=>{
    if (!s.m.have||s.busy) return;
    $('preview').innerHTML=Report.make(s.m,s.metric,s.demo,s.matched);
    $('reportMsg').textContent='单页 A4 · 已移除文件名和绝对时间';
    $('reportDialog').showModal();$('preview').scrollTop=0;
  };
  for(const type of ['pdf','png']) $(type).onclick=async()=>{
    $('png').disabled=$('pdf').disabled=true;
    $('reportMsg').textContent='正在本机生成…';
    try {
      const blob=await Report.file($('preview').innerHTML,type);
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download='温尺-'+(s.demo?'模拟示例-':'')+'匿名对比.'+type;
      document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
      $('reportMsg').textContent='已请求保存 '+type.toUpperCase()+'，请查看浏览器下载。';
    } catch(e) {
      $('reportMsg').textContent='生成失败，请用新版 Edge 或 Chrome 重试。';
    } finally {$('png').disabled=$('pdf').disabled=false;}
  };
  showDemo();
})();
