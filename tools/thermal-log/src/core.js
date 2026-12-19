'use strict';
// Pure data layer. Only known sensor columns and operating conditions survive parsing.
const WC = (() => {
  const MiB = 1024 * 1024, maxBytes = 16 * MiB, maxRows = 50000;
  const channels = {
    cpu:   ['CPU 温度', '°C', 'temp', -100, 250, 'CPU_C'],
    tctl:  ['CPU Tctl', '°C', 'temp', -100, 250, 'tctl'],
    tz:    ['TZ01 温区', '°C', 'temp', -100, 250, 'TZ01_C'],
    gpu:   ['GPU 温度', '°C', 'temp', -100, 250, 'GPU_C'],
    other: ['未标明温度', '°C', 'temp', -100, 250, 'Temperature'],
    power: ['封装功率', 'W', 'power', 0, 10000, 'Package_W / pkg_w / package'],
    busy:  ['忙碌率', '%', 'busy', 0, 100, 'Busy_pct'],
    fan:   ['CPU 风扇', 'RPM', 'fan', 0, 100000, 'CPU_RPM'],
    gfan:  ['GPU 风扇', 'RPM', 'fan', 0, 100000, 'GPU_RPM']
  };
  const keys = Object.keys(channels);
  const conds = {ac:'供电', mode:'运行模式', boost:'风扇增强', fanState:'风扇状态',
    parked:'停驻核心数', overlay:'电源方案', active:'活动核心数', phase:'采样阶段'};
  const aliases = {
    seconds:['seconds','elapsed_seconds','elapsed_s','秒','相对秒','经过时间(s)'],
    clock:['time','timestamp','datetime','时间','采样时间'],
    cpu:['cpu_c','cpu_temp_c','cpu_temperature_c','cpu温度','cpu温度(c)','cpu温度c'],
    tctl:['tctl','tctl_c','cpu_tctl','cpu_tctl_c','cpu(tctl/tdie)','cpu(tctl/tdie)[c]'],
    tz:['tz01_c','tz01','tz01温区','tz01温度','tz01温度(c)'],
    gpu:['gpu_c','gpu_temp_c','gpu温度','gpu温度(c)'],
    other:['temperature','temperature_c','temp_c','温度','温度(c)'],
    power:['package_w','pkg_w','package','cpu_package_power[w]','cpupackagepower[w]','封装功率','封装功率(w)'],
    busy:['busy_pct','busy_%','busy%','busy_percent','忙碌率','忙碌率(%)'],
    fan:['cpu_rpm','cpu_fan_rpm','cpu风扇(rpm)','cpu风扇转速','cpu转速'],
    gfan:['gpu_rpm','gpu_fan_rpm','gpu风扇(rpm)','gpu风扇转速','gpu转速'],
    ac:['ac','供电'], mode:['mode','模式'], boost:['fanboost','fan_boost'], fanState:['fan'],
    parked:['parked'], overlay:['overlay'], active:['active'], phase:['phase']
  };
  const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[\s°]/g,'');
  const index = new Map(Object.entries(aliases).flatMap(([k,v]) => v.map(a => [normalize(a), k])));
  const isNum = Number.isFinite;
  const clamp = (x,min,max) => Math.min(max,Math.max(min,x));
  const round = n => Math.round(n * 1000000) / 1000000;
  const clean = n => String(round(n));
  const fmt = (n,d=2) => !isNum(n) ? '—' : (Math.abs(n)<0.5/10**d ? 0 : n).toFixed(d);
  const signed = (n,d=2) => (isNum(n) && n>=0.5/10**d ? '+' : '') + fmt(n,d);
  const delta = (a,b) => isNum(a) && isNum(b) ? b-a : null;
  const precision = k => channels[k][1]==='RPM' ? 1 : 2;
  const deltaUnit = k => k==='busy' ? '百分点' : channels[k][1];

  function decode(buf) {
    if (!buf.byteLength) throw Error('文件为空，请重新选择。');
    if (buf.byteLength > maxBytes) throw Error('文件超过 16 MB，请先按时间拆分。');
    const b = new Uint8Array(buf);
    for (const enc of b[0]===255&&b[1]===254 ? ['utf-16le'] :
        b[0]===254&&b[1]===255 ? ['utf-16be'] : ['utf-8','gb18030']) {
      try {
        const s = new TextDecoder(enc,{fatal:true}).decode(buf);
        if (!s.includes('\0')) return s;
      } catch {}
    }
    throw Error('无法识别编码或文件是二进制，请另存为 UTF-8 CSV。');
  }

  // Delimiters inside a quoted field never take part in detection.
  function separator(line) {
    const counts = {',':0, ';':0, '\t':0};
    let inQuote=false;
    for (const c of line) {
      if (c==='"') inQuote=!inQuote;
      if (!inQuote && Object.hasOwn(counts,c)) counts[c]++;
    }
    return Object.keys(counts).sort((a,b) => counts[b]-counts[a])[0];
  }

  function scan(text, sep, visit) {
    let row=[], cell='', quoted=false, closed=false, line=1, start=1;
    function push() {
      row.push(cell.trim());
      if (row.length>512) throw Error('列数超过 512，请仅保留需要的传感器列。');
      cell=''; closed=false;
    }
    for (let i=0;i<=text.length;i++) {
      const c = i===text.length ? '\n' : text[i];
      if (quoted) {
        if (c==='"') {
          if (text[i+1]==='"') {cell+='"';i++;}
          else {quoted=false; closed=true;}
        } else {
          if (c==='\n') line++;
          cell+=c;
        }
      } else if (c===sep) push();
      else if (c==='\n'||c==='\r') {
        if (c==='\r' && text[i+1]==='\n') i++;
        push();
        if (row.length>1 || row[0]) visit(row,start);
        row=[]; start=++line;
      } else if (c==='"') {
        if (closed || cell.trim()) throw Error(`第 ${line} 行引号位置有误。`);
        quoted=true; cell='';
      } else if (closed) {
        if (!/\s/.test(c)) throw Error(`第 ${line} 行引号后有多余字符。`);
      } else cell+=c;
      if (cell.length>65536) throw Error('单个字段过长，请检查分隔符和引号。');
    }
    if (quoted) throw Error(`第 ${start} 行有未闭合的引号。`);
  }

  const blank = /^(?:n\/?a|nan|null|none|--?|—|无|缺失)?$/i;
  function number(s, decimal=false) {
    if (!s) return null;
    const x = decimal ? s.replace(',','.') : s;
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(x)) return null;
    const n=Number(x);
    return isNum(n) ? n : null;
  }

  // Local civil timestamps: compute differences without the host's timezone or daylight saving.
  function clock(s) {
    const m=/^(?:(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T])?(\d{1,2}):(\d{2}):(\d{2}(?:[.,]\d+)?)$/.exec(s);
    if (!m || +m[4]>23 || +m[5]>59 || +m[6].replace(',','.')>=60) return null;
    let base=0;
    if (m[1]) {
      const d=new Date(Date.UTC(+m[1],m[2]-1,+m[3]));
      if (d.getUTCFullYear()!==+m[1] || d.getUTCMonth()!==m[2]-1 || d.getUTCDate()!==+m[3]) return null;
      base=d.getTime()/1000;
    }
    return {x:base+3600*m[4]+60*m[5]+Number(m[6].replace(',','.')),dated:!!m[1]};
  }
  function timeline(rows,field) {
    let prev=null, offset=0, dated, first=null, valid=0, dup=0;
    const xs=[];
    for (const r of rows) {
      const t=r[field];
      if (!t) {xs.push(null);continue;}
      if (dated!==undefined && t.dated!==dated) return null;
      dated=t.dated;
      if (field==='clock' && !dated && prev!==null && prev-t.x>43200) offset+=86400;
      else if (prev!==null && prev>t.x) return null;
      if (t.x===prev) dup++;
      if (first===null) first=t.x;
      xs.push(round(t.x+offset-first)); prev=t.x; valid++;
    }
    if (!valid || (rows.length>1 && valid<2) || (valid>1 && dup===valid-1)) return null;
    return {xs,valid,dup,field,rollover:offset>0};
  }
  function parse(input) {
    if (typeof input!=='string' || !input.trim()) throw Error('文件为空，请选择带表头的 CSV。');
    const text=input.replace(/^\uFEFF/,'').trimStart();
    const sep=separator(text.split(/[\r\n]/,1)[0]);
    let header, list=[], raw=[], badSize=0, badValue=0, allCount=0, flags=[], condColumns=[];
    const seen=new Set(), invalid={};
    scan(text,sep,(fields,line)=>{
      if (!header) {
        header=fields.map(h=>index.get(normalize(h)));
        for (const k of header) if (k) {
          if (seen.has(k)) throw Error(`表头重复映射到${channels[k]?.[0]||conds[k]||'时间列'}，请只保留一列。`);
          seen.add(k);
        }
        list=keys.filter(k=>seen.has(k));
        condColumns=Object.keys(conds).filter(k=>seen.has(k));
        if (!list.length) throw Error('未识别传感器列。请检查表头，例如 CPU_C、TZ01_C、tctl、Package_W 或 Busy_pct。');
        return;
      }
      if (++allCount>maxRows) throw Error('超过 50,000 行，请先按时间拆分。');
      if (fields.every(x=>!x)) {badSize++;return;}
      if (fields.length>header.length) {badSize++;return;}
      if (fields.length<header.length) {badSize++;return;}
      const record={conditions:{}};
      header.forEach((k,j)=>{
        if (!k) return;
        const s=fields[j];
        if (k==='seconds') {
          const v=number(s,sep!==',');
          record.seconds=isNum(v)&&v>=0&&v<=1e10 ? {x:v,dated:false} : null;
        } else if (k==='clock') record.clock=clock(s);
        else if (conds[k]) {
          if (!blank.test(s)) record.conditions[k]=s.toLowerCase();
        } else {
          if (blank.test(s)) {record[k]=null;return;}
          let v=number(k==='busy'?s.replace(/%$/,'').trim():s,sep!==',');
          if (!isNum(v)||v<channels[k][3]||v>channels[k][4]) {
            badValue++;invalid[k]=(invalid[k]||0)+1;v=null;
          }
          record[k]=v;
        }
      });
      raw.push(record);
    });
    if (!raw.length) throw Error(badSize ? '数据行与表头列数不符或全为空，请检查分隔符。':'只有表头，没有采样数据。');
    const sec=seen.has('seconds') && timeline(raw,'seconds');
    const time=seen.has('clock') && timeline(raw,'clock');
    const axis=sec && (!time || sec.valid>=time.valid) ? sec : time;
    if (badSize) flags.push(`忽略 ${badSize} 行空记录或列数不符的记录`);
    if (badValue) flags.push(`${badValue} 个非法或越界值按缺数处理`);
    if (!axis) flags.push('无可靠时间或时间倒序，横轴改用样本序号');
    else {
      if (seen.has('seconds') && axis.field==='clock') flags.push('Seconds 不完整或倒序，改用 Time');
      if (axis.valid!==raw.length) flags.push(`忽略 ${raw.length-axis.valid} 行时间无效的记录`);
      if (axis.dup) flags.push(`${axis.dup} 个重复时间点，按行统计`);
      if (axis.rollover) flags.push('时钟回退超过 12 小时，按跨午夜处理');
    }
    const rows=[];
    for (let i=0;i<raw.length;i++) {
      const t=axis?axis.xs[i]:i;
      if (!isNum(t)) continue;
      const r=raw[i]; delete r.seconds; delete r.clock;
      r.t=t; r.i=rows.length;
      rows.push(r);
    }
    if (!rows.some(r=>list.some(k=>isNum(r[k])))) throw Error('识别到了表头，但没有有效传感器数值。');
    const gaps=rows.slice(1).map((r,i)=>round(r.t-rows[i].t)).filter(x=>x>0).sort((a,b)=>a-b);
    const step=gaps.length?gaps[Math.floor((gaps.length-1)*0.5)]:0;
    const breaks=step?gaps.filter(x=>x>step*3).length:0;
    if (breaks) flags.push(`${breaks} 处采样间隔超过中位间隔的 3 倍，曲线断开`);
    if (rows.length===1) flags.push('仅有一个采样点');
    if (seen.has('fanState')||seen.has('boost')) flags.push('Fan 或 FanBoost 只作状态标志，不计入转速');
    return {rows,list,step,unit:axis?'s':'#',axis:axis?.field||'index',condColumns,
            end:rows.at(-1).t,flags,invalid,allCount,loss:!!(badSize||badValue||breaks||axis?.dup||(axis&&axis.valid<raw.length))};
  }

  function slice(log,lo,hi) {
    if (!log) return null;
    return {log, lo,hi, span:round(hi-lo), rows:log.rows.filter(r=>r.t>=lo && r.t<=hi)};
  }
  function stats(rows,k) {
    let n=0,sum=0,min=Infinity,max=-Infinity;
    for (const r of rows) if (isNum(r[k])) {
      n++; sum+=r[k];min=Math.min(min,r[k]);max=Math.max(max,r[k]);
    }
    return {n,mean:n?sum/n:null,min:n?min:null,max:n?max:null};
  }
  function summarize(a,b) {
    return Object.fromEntries(keys.map(k=>{
      const A=stats(a,k), B=stats(b,k);
      return [k,{A,B,d:delta(A.mean,B.mean)}];
    }));
  }
  function matchedStats(pairs) {
    const summary={};
    for (const k of keys) {
      const good=pairs.filter(pair=>isNum(pair[0][k])&&isNum(pair[1][k]));
      const A=stats(good.map(p=>p[0]),k), B=stats(good.map(p=>p[1]),k);
      summary[k]={A,B,d:delta(A.mean,B.mean)};
    }
    return summary;
  }

  // Balanced 2D search with live bounds. A selected reference can only be consumed once.
  function tree(items, depth=0, parent=null) {
    if (!items.length) return null;
    const axis=depth%2?'busy':'power';
    items.sort((x,y)=>x[axis]-y[axis]||x.i-y.i);
    const mid=items.length>>1;
    const node={point:items[mid],parent};
    node.left=tree(items.slice(0,mid),depth+1,node);
    node.right=tree(items.slice(mid+1),depth+1,node);
    update(node);
    return node;
  }
  function update(node) {
    const {left:l,right:r,point:p}=node;
    node.loW=Math.min(p?.power??Infinity,l?.loW??Infinity,r?.loW??Infinity);
    node.hiW=Math.max(p?.power??-Infinity,l?.hiW??-Infinity,r?.hiW??-Infinity);
    node.loB=Math.min(p?.busy??Infinity,l?.loB??Infinity,r?.loB??Infinity);
    node.hiB=Math.max(p?.busy??-Infinity,l?.hiB??-Infinity,r?.hiB??-Infinity);
    node.first=Math.min(p?.i??Infinity,l?.first??Infinity,r?.first??Infinity);
  }
  function nearest(root,r,w,b) {
    let best=null, score=Infinity;
    function distance(dw,db) {
      return dw>(w?w+1e-9:0) || db>(b?b+1e-9:0) ? Infinity : dw/(w||1)+db/(b||1);
    }
    function lower(t) {
      return !t ? Infinity : distance(Math.max(0,t.loW-r.power,r.power-t.hiW), Math.max(0,t.loB-r.busy,r.busy-t.hiB));
    }
    function visit(t,bound) {
      if (!isNum(bound)||bound>score+1e-12||(bound>=score-1e-12 && t.first>=best?.point.i)) return;
      if (t.point) {
        const d=distance(Math.abs(t.point.power-r.power),Math.abs(t.point.busy-r.busy));
        if (isNum(d) && (d<score-1e-12 || (Math.abs(d-score)<1e-12 && t.point.i<best.point.i))) {
          best=t;score=d;
        }
      }
      const l=lower(t.left),h=lower(t.right);
      if (l<h || (l===h && t.left?.first<t.right?.first)) { visit(t.left,l);visit(t.right,h); }
      else { visit(t.right,h);visit(t.left,l); }
    }
    visit(root,lower(root));
    if (!best) return null;
    const result=best.point;best.point=null;
    for (let n=best;n;n=n.parent) update(n);
    return result;
  }
  function match(A,B,w,b) {
    const complete=r=>isNum(r.power)&&isNum(r.busy);
    const a=A.filter(complete),bb=B.filter(complete);
    // Resolve equal counts independently of the A/B label so swapping files preserves the comparison.
    let order=a.length-bb.length;
    for(let i=0;!order&&i<a.length;i++) order=a[i].power-bb[i].power||a[i].busy-bb[i].busy;
    const swap=order>0, walk=swap?bb:a, root=tree(swap?a:bb), pairs=[];
    for (const r of walk) {
      const s=nearest(root,r,w,b);
      if (s) pairs.push(swap?[s,r]:[r,s]);
    }
    pairs.sort((x,y)=>x[0].i-y[0].i);
    return {pairs,na:a.length,nb:bb.length,w,b,stats:matchedStats(pairs)};
  }
  function assess(a,b) {
    const different=[], missing=[], varying=[];
    for (const [k,label] of Object.entries(conds)) {
      const sets=[a,b].map(win=>new Set(win.rows.map(r=>r.conditions[k])));
      if (sets.every(s=>s.size===1 && s.has(undefined))) continue;
      if (sets.some(s=>s.has(undefined))) missing.push(label);
      sets.forEach(s=>s.delete(undefined));
      if (sets.some(s=>s.size>1)) varying.push(label);
      if (sets.every(s=>s.size) && (sets[0].size!==sets[1].size || [...sets[0]].some(v=>!sets[1].has(v))))
        different.push(label);
    }
    return {different,missing,varying};
  }
  function describeSignals(win) {
    const values=[];
    for (const key of ['ac','mode','boost','fanState','parked','active']) {
      if (!win.log.condColumns.includes(key)) continue;
      const unique=new Set(win.rows.map(r=>r.conditions[key]).filter(s=>s!==undefined));
      if (!unique.size) continue;
      let summary='';
      if (key==='ac') {
        const labels={'true':'外接电源','false':'未接电源','1':'外接电源','0':'未接电源'};
        if ([...unique].every(s=>Object.hasOwn(labels,s))) summary=[...new Set([...unique].map(s=>labels[s]))].join(' / ');
      } else if ([...unique].every(s=>/^\d{1,4}(?:\.0+)?$/.test(s))) {
        const nums=[...unique].map(Number).sort((a,b)=>a-b);
        summary=nums.length>1?nums[0]+'～'+nums.at(-1):String(nums[0]);
      }
      if (summary) values.push(conds[key]+' '+summary);
    }
    return values.join(' · ');
  }
  function analyze(a,b,w,busy) {
    const A=a?.rows||[], B=b?.rows||[], wins=[a,b].filter(Boolean);
    const raw=summarize(A,B), fit=match(A,B,w,busy);
    const present=keys.filter(k=>wins.some(win=>win.log.list.includes(k)));
    const all=keys.filter(k=>present.includes(k) || ['power','busy'].includes(k)
      || (k==='cpu' && !present.some(i=>channels[i][2]==='temp'))
      || (k==='fan'&&!present.includes('gfan')));
    const have=!!(A.length && B.length);
    const condition=have?assess(a,b):{different:[],varying:[],missing:[]};
    const temporal=[];
    if (have) {
      if (a.log.unit!==b.log.unit) temporal.push('一组无有效时间，曲线按窗口内序号对齐');
      else if (a.log.unit==='#') temporal.push('两组均按样本序号对齐');
      else {
        if (Math.abs(a.span-b.span)>Math.max(0.5,0.1*Math.max(a.span,b.span))) temporal.push('窗口时长不同');
        if (Math.abs(a.log.step-b.log.step)>0.2*Math.max(a.log.step,b.log.step)) temporal.push('采样间隔不同');
      }
      if (Math.min(A.length,B.length)<5) temporal.push('至少一组不足 5 点');
    }
    const commonTemps=present.filter(k=>channels[k][2]==='temp'&&isNum(raw[k].d)&&k!=='other');
    const sameLoad=have && isNum(raw.power.d) && isNum(raw.busy.d) &&
      Math.abs(raw.power.d)<=Math.min(3,w)+1e-9 && Math.abs(raw.busy.d)<=Math.min(2,busy)+1e-9;
    const shortage=all.filter(k=>wins.some(win=>raw[k][win===a?'A':'B'].n<win.rows.length));
    const low=have && (fit.pairs.length<5 || fit.pairs.length<Math.max(A.length,B.length)*.5);
    return {a,b,A,B,wins,have,raw,fit,present,all,condition,temporal,commonTemps,sameLoad,shortage,low};
  }
  return {channels,conds,keys,maxRows,maxBytes,fmt,signed,deltaUnit,precision,clamp,isNum,round,clean,
          decode,parse,slice,analyze,stats,match,describeSignals};
})();
if (typeof module!=='undefined' && module.exports) module.exports=WC;
