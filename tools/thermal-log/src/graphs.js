'use strict';
const Graphs=(()=>{
  const {fmt,channels,precision,isNum,clamp,clean,round}=WC;
  const px=x=>Math.round(x*100)/100;
  const nice=n=>{
    const e=10**Math.floor(Math.log10(n||1)), a=n/e;
    return e*(a<=1?1:a<=2?2:a<=2.5?2.5:a<=5?5:10);
  };
  function bounds(rows,k) {
    let lo=Infinity,hi=-Infinity;
    for (const r of rows) if (isNum(r[k])) {lo=Math.min(lo,r[k]);hi=Math.max(hi,r[k]);}
    if (!isNum(lo)) return null;
    const margin=Math.max((hi-lo)*.09,k==='fan'||k==='gfan'?25:.5);
    const step=nice((hi-lo+margin*2)/5);
    let floor=Math.floor((lo-margin)/step)*step,ceil=Math.ceil((hi+margin)/step)*step;
    if (channels[k][3]===0) floor=Math.max(0,floor);
    if (k==='busy') ceil=Math.min(100,ceil);
    return {floor,ceil,step};
  }
  // Per-pixel extrema keep brief peaks visible. Explicit gaps split paths before reduction.
  function thin(pts) {
    const out=[];
    for (let i=0;i<pts.length;) {
      let j=i+1,min=i,max=i;
      while (j<pts.length&&Math.floor(pts[i].x)===Math.floor(pts[j].x)) {
        if (pts[j].v<pts[min].v) min=j;
        if (pts[j].v>pts[max].v) max=j;
        j++;
      }
      for (const at of [...new Set([i,min,max,j-1])].sort((a,b)=>a-b)) out.push(pts[at]);
      i=j;
    }
    return out;
  }
  function paths(points,gap,cls,matches,showDots=false) {
    let d='',solos='',dots='',line=[],marked=[],last=-Infinity;
    function flush() {
      if (line.length===1) solos+=`M${px(line[0].x)} ${px(line[0].y)}h.01`;
      if (line.length>1) d+=thin(line).map(({x,y},i)=>`${i?'L':'M'}${px(x)} ${px(y)}`).join('');
      line=[];
    }
    for (const p of points) {
      if (!isNum(p.v)||p.u-last>gap) flush();
      if (!isNum(p.v)) continue;
      line.push(p);last=p.u;
      if (matches?.has(p.i) || (!matches&&showDots)) marked.push(p);
    }
    flush();
    for (const p of thin(marked)) dots+=`M${px(p.x)} ${px(p.y)}h.01`;
    return `<g class="${cls} series${matches?' dimPair':''}"><path class="line" d="${d}"/><path class="solo" d="${solos}"/><path class="dots" d="${dots}"/></g>`;
  }
  function mini(log,k) {
    const b=bounds(log.rows,k);
    if (!b) return '';
    const pts=log.rows.map(r=>({x:r.t/(log.end||1)*900,y:27-24*(r[k]-b.floor)/(b.ceil-b.floor),v:r[k],u:r.t}));
    return `<svg aria-hidden="true" viewBox="0 0 900 30" preserveAspectRatio="none">${paths(pts,log.step*3||Infinity,'miniSeries')}</svg>`;
  }
  function render(el,m,k,matched,select,reset) {
    const W=Math.max(230,el.clientWidth),H=Math.max(142,el.clientHeight);
    const small=W<500, b=bounds([...m.A,...m.B],k);
    if (!b) {
      el.innerHTML=`<div class="blankGraph"><strong>没有${channels[k][0]}读数</strong><span>${channels[k][2]==='fan'?'需要 CPU_RPM 或 GPU_RPM，Fan 仅表示状态。':'请切换指标、检查表头或调整窗口。'}</span></div>`;
      return;
    }
    const numbered=m.wins.some(win=>win.log.unit==='#');
    const mixed=m.wins.length===2 && m.a.log.unit!==m.b.log.unit;
    const span=win=>mixed?Math.max(0,win.rows.length-1):win.span;
    const spanX=Math.max(...m.wins.map(span)),limit=spanX||1;
    const left=channels[k][1]==='RPM'?56:44,right=W-19,top=15,btm=H-28,width=right-left,height=btm-top;
    const offset=(win,r,i)=>mixed?i:round(r.t-win.lo);
    const X=t=>left+width*t/limit,Y=v=>btm-(v-b.floor)*height/(b.ceil-b.floor);
    let grid='';
    for(let v=b.floor;v<=b.ceil+1e-8;v+=b.step){
      grid+=`<path class="grid" d="M${left} ${px(Y(v))}H${right}"/><text x="${left-10}" y="${Y(v)+4}" text-anchor="end">${clean(v)}</text>`;
    }
    const tick=Math.max(numbered?1:1e-6,nice(limit/(small?4:8)));
    const label=t=>numbered?'#'+clean(t):clean(t)+'s';
    for(let x=0;x<=spanX+.0000001;x+=tick) {
      const pos=X(x);
      grid+=`<path class="grid vert" d="M${pos} ${top}V${btm}"/><text x="${pos}" y="${H-5}" text-anchor="${pos>W-30?'end':'middle'}">${label(x)}</text>`;
    }
    const datasets=[m.a,m.b].map((win,j)=>{
      if (!win) return null;
      const pts=win.rows.map((r,i)=>{
        const u=offset(win,r,i);
        return {x:X(u),y:Y(r[k]),u,v:r[k],i:r.i,t:r.t};
      });
      const focus=matched?new Set(m.fit.pairs.filter(p=>p.every(r=>isNum(r[k]))).map(p=>p[j].i)):null;
      const series=paths(pts,mixed?Infinity:3*win.log.step||Infinity,j?'B':'A',focus,pts.length<50);
      return {pts,series,win,focus};
    });
    el.innerHTML=`<svg class="mainPlot" viewBox="0 0 ${W} ${H}" aria-hidden="true">${grid}<path class="baseline" d="M${left} ${btm}H${right}"/>${datasets.map(ds=>ds?.series||'').join('')}<g class="markers"></g></svg><div class="tooltip" hidden></div><div class="selection" hidden></div><div class="sr" aria-live="polite"></div>`;
    const svg=el.querySelector('svg'), markers=el.querySelector('.markers'),tip=el.querySelector('.tooltip'),
      box=el.querySelector('.selection'),sr=el.querySelector('.sr');
    let down=null,keyboard=-1,stops;
    const hide=()=>{tip.hidden=true;markers.innerHTML='';box.hidden=true;};
    function read(x,announce=false){
      let line=`<path class="cursor" d="M${x} ${top}V${btm}"/>`;
      let html=`<strong>窗口内 +${label(spanX?(numbered?Math.round((x-left)*limit/width):Math.round((x-left)*limit*1000/width)/1000):0)}</strong>`;
      datasets.forEach((d,j)=>{
        if (!d) return;
        const {pts,win,focus}=d,letter=j?'B':'A';
        let lo=0,hi=pts.length;
        while(lo<hi){const mid=(lo+hi)>>1;if(pts[mid].x<x)lo=mid+1;else hi=mid;}
        const p=lo===pts.length||lo>0&&x-pts[lo-1].x<=pts[lo].x-x?pts[lo-1]:pts[lo];
        const close=p && Math.abs(x-p.x)<=Math.max(6,(mixed?1:win.log.step)*width/limit*.75);
        if(close&&isNum(p.v)) line+=`<circle class="${letter} cursorDot" cx="${p.x}" cy="${p.y}" r="4.5"/>`;
        html+=`<div class="${letter}"><b>${letter}</b> ${close?fmt(p.v,precision(k)):'—'} ${close&&isNum(p.v)?channels[k][1]:''}<small>${close?(win.log.unit==='s'?clean(p.t)+'s':'#'+p.t):'无邻近点'}${focus?.has(p?.i)?' · 配对':''}</small></div>`;
      });
      markers.innerHTML=line;tip.innerHTML=html;tip.hidden=false;
      tip.style.left=clamp(x+tip.offsetWidth+15<W?x+12:x-tip.offsetWidth-12,0,W-tip.offsetWidth)+'px';
      if (announce) sr.textContent=tip.innerText;
    }
    const position=e=>clamp(e.clientX-svg.getBoundingClientRect().left,left,right);
    svg.onpointerdown=e=>{
      if (e.button!==0) return;
      el.focus({preventScroll:true});keyboard=-1;
      if (!mixed&&spanX) {down=position(e);svg.setPointerCapture(e.pointerId);}
      read(position(e));
    };
    svg.onpointermove=e=>{
      const x=position(e);
      if (down!==null&&Math.abs(x-down)>3) {
        hide();box.hidden=false;
        Object.assign(box.style,{left:Math.min(x,down)+'px',width:Math.abs(x-down)+'px',top:top+'px',height:height+'px'});
      } else {box.hidden=true;read(x);}
    };
    svg.onpointerleave=()=>{if(down===null)hide();};
    svg.onpointercancel=()=>{down=null;hide();};
    svg.onpointerup=e=>{
      if (down===null) return;
      const start=down,x=position(e);down=null;box.hidden=true;
      if (Math.abs(start-x)>=8) {
        hide();
        const fromX=n=>{
          const u=(n-left)*limit/width;
          return numbered?Math.round(u):Math.min(spanX,spanX>1?Math.round(u*1000)/1000:round(u));
        };
        select(fromX(Math.min(start,x)),fromX(Math.max(start,x)));
      } else read(x);
    };
    svg.ondblclick=reset;
    el.onblur=hide;
    el.onkeydown=e=>{
      if(e.key==='Escape'){hide();keyboard=-1;return;}
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();
      if (!stops) stops=[...new Set(datasets.flatMap(d=>d?.pts.map(p=>p.x)||[]))].sort((a,b)=>a-b);
      keyboard=clamp(e.key==='Home'?0:e.key==='End'?stops.length-1:keyboard+(e.key==='ArrowLeft'?-1:1),0,stops.length-1);
      if (stops.length) read(stops[keyboard],true);
    };
  }
  return {mini,render};
})();
