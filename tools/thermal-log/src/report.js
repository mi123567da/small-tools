'use strict';
// Report content is allow-listed. The SVG uses numeric aggregates and fixed UI strings only.
// No source name, free-form data, machine identifier or original timestamp is serialized.
const Report=(()=>{
  const {fmt,precision,deltaUnit,channels:ch,isNum,signed,clean}=WC;
  const ink='#152b43',muted='#52677e',blue='#175fbd',orange='#bc4b19',light='#f0f5fa',rule='#d8e2ea';
  const rect=(x,y,w,h,fill=rule,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" rx="${r}"/>`;
  const txt=(x,y,s,size=14,color=ink,fontWeight=400,anchor='start')=>`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${fontWeight}" text-anchor="${anchor}">${s}</text>`;
  const right=(x,y,s,size=14,color=ink,fontWeight=400)=>txt(x,y,s,size,color,fontWeight,'end');
  const val=(v,k)=>fmt(v,precision(k));
  const dval=(v,k)=>k==='other'?'—':signed(v,precision(k));
  const winText=(label,win)=>`${label}　${clean(win.lo)} – ${clean(win.hi)} ${win.log.unit==='s'?'秒':'号'}　·　${win.rows.length} 点`;
  function plot(m,k) {
    const mixed=m.a.log.unit!==m.b.log.unit;
    const byIndex=mixed||m.a.log.unit==='#';
    const span=w=>mixed?w.rows.length-1:w.span;
    const extent=Math.max(span(m.a),span(m.b));
    const count=Math.min(40,Math.floor(Math.max(m.A.length,m.B.length)/2));
    let g=txt(40,202,ch[k][0]+' · '+ch[k][1],17,ink,650)+right(754,202,'窗口趋势 · 分段均值',13,muted);
    const fallback=g+rect(40,219,714,137,light,7)+txt(397,293,'此项有效点不足，仅列下方统计值。',15,muted,400,'middle');
    if (count<2||!extent) return fallback;
    const ys=[m.a,m.b].map(w=>{
      const bins=Array.from({length:count},()=>({sum:0,n:0}));
      w.rows.forEach((r,i)=>{
        if(!isNum(r[k]))return;
        const u=mixed?i:r.t-w.lo;
        const p=bins[WC.clamp(Math.floor(u/extent*count),0,count-1)];
        p.sum+=r[k];p.n++;
      });
      return bins.map(p=>p.n?p.sum/p.n:null);
    });
    const values=ys.flat().filter(isNum);
    if(values.length<2)return fallback;
    const floor=Math.floor(Math.min(...values)-.1),ceil=Math.ceil(Math.max(...values)+.1);
    const Y=v=>Math.round(322-(v-floor)*92/(ceil-floor));
    for(const v of [ceil,(floor+ceil)/2,floor]){
      const y=Y(v);g+=rect(102,y,649,1)+right(90,y+5,v,13,muted);
    }
    ys.forEach((data,i)=>{
      const col=i?orange:blue;
      let path='',move=true;
      data.forEach((v,j)=>{
        if(!isNum(v)){move=true;return;}
        const x=Math.round(102+649*(j+.5)/count),y=Y(v);
        path+=(move?'M':'L')+x+' '+y; move=false;
        g+=`<circle cx="${x}" cy="${y}" r="2.6" fill="${col}"/>`;
      });
      g+=`<path d="${path}" fill="none" stroke="${col}" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" ${i?'stroke-dasharray="7 5"':''}/>`;
    });
    return g+txt(102,350,'0',13,muted)+txt(426,350,byIndex?'窗口内样本序号':'相对窗口起点',13,muted,400,'middle')+
      right(752,350,clean(extent)+(byIndex?' 号':' 秒'),13,muted);
  }
  function make(m,k,demo,matched) {
    const {raw,fit,condition:c}=m,n=fit.pairs.length,highlight=matched?fit.stats[k]:raw[k];
    const pct=a=>fmt(100*n/a.length,0)+'%';
    const svg=[`<svg xmlns="http://www.w3.org/2000/svg" width="794" height="1123" viewBox="0 0 794 1123" font-family="Noto Sans SC, 微软雅黑, sans-serif">`,
      rect(0,0,794,1123,'#fff'),rect(40,36,5,30,blue),rect(49,46,5,20,orange),
      txt(66,62,'温尺',26,ink,700),txt(145,61,'散热日志对比',20,ink,600),
      right(754,59,demo?'模拟示例  /  匿名报告':'匿名报告  /  01',15,demo?orange:muted,600),rect(40,81,714,1),
      txt(40,108,winText('A',m.a),14,blue,600),txt(408,108,winText('B',m.b),14,orange,600),
      rect(40,126,714,48,light,7),txt(55,157,`${ch[k][0]}　${matched?'配对':'窗口'}均值差（B − A）`,16,ink,600),
      right(736,158,dval(highlight.d,k)+(k!=='other'&&isNum(highlight.d)?' '+deltaUnit(k):''),24,ink,700),
      plot(m,k),rect(40,373,714,1),
      txt(40,402,'指标',15,ink,650),txt(170,402,'窗口内全部',15,ink,650),txt(475,402,'相近负载',15,ink,650),
      rect(40,415,714,30,light,3)];
    const columns=[216,286,366,452,533,608,684,746];
    ['A','B','差值','有效 A/B','A','B','差值','对数'].forEach((s,i)=>
      svg.push(right(columns[i],435,s,12,i%4===0?blue:i%4===1?orange:muted,600)));
    svg.push(txt(48,435,'传感器 · 单位',12,muted,600));
    m.all.forEach((key,i)=>{
      const y=445+i*31,r=raw[key],f=fit.stats[key],num=x=>val(x,key);
      if(key===k)svg.push(rect(40,y,714,31,'#ecf5ff'));
      svg.push(txt(48,y+21,ch[key][0]+' · '+ch[key][1],13,ink,key===k?650:400));
      [num(r.A.mean),num(r.B.mean),dval(r.d,key),r.A.n+'/'+r.B.n,
        num(f.A.mean),num(f.B.mean),dval(f.d,key),String(f.A.n)]
        .forEach((v,j)=>svg.push(right(columns[j],y+21,v,j%4===3?11:v.length>7?11:13,j%4===3?muted:ink,j%4===2?650:400)));
      svg.push(rect(40,y+30,714,1));
    });
    const bottom=445+31*m.all.length;
    svg.push(rect(463,415,1,bottom-415),txt(40,bottom+23,'差值用未取整均值相减（B − A），忙碌率差为百分点。每项只统计双方读数齐全的配对。',13,muted));
    const top=bottom+43;
    svg.push(rect(40,top,714,76,light,6),txt(54,top+27,`配对 ${n} 对　·　窗口覆盖 A ${pct(m.A)} / B ${pct(m.B)}　·　功率及忙碌率齐全 A ${fit.na} 点 / B ${fit.nb} 点`,14,ink,600),
      txt(54,top+55,`每对功率差 ≤ ${fit.w} W，忙碌率差 ≤ ${fit.b} 个百分点。逐点选取容差内最近的未用样本。`,13,muted));
    const lines=[];
    if (!fit.na||!fit.nb) lines.push('功率或忙碌率记录不全，无法检验负载是否相近。');
    else if(!m.sameLoad) lines.push(`窗口负载不同。平均功率差 ${signed(raw.power.d)} W，平均忙碌率差 ${signed(raw.busy.d)} 个百分点。`);
    if (fit.na&&fit.nb&&!n)lines.push('设定容差内无匹配样本。');
    else if(n&&m.low)lines.push(n<5?'配对不足 5 对，代表性有限。':'至少一组配对覆盖不足 50%，代表性有限。');
    if(n>=5&&fit.stats[k].A.n<5)lines.push('所选指标双方读数齐全的样本不足 5 对。');
    if(!m.commonTemps.length)lines.push('缺少同一来源的明确温度读数。跨来源不计算温差。');
    else if(m.commonTemps.some(key=>fit.stats[key].d*raw[key].d<0))lines.push('有温度指标的窗口差与配对差方向相反。');
    if(m.present.includes('tz')||m.present.includes('other')||m.present.includes('tctl'))lines.push('CPU、Tctl 与 TZ01 独立统计。来源未标明的温度只展示均值。');
    const affected=[...new Set([...c.different,...c.varying,...c.missing])];
    if(affected.length)lines.push('工况有差异、波动或缺失。'+affected.join('、')+'。');
    if(m.temporal.length) lines.push(m.temporal.join('，')+'。');
    if(m.shortage.length||m.wins.some(w=>w.log.loss))lines.push('存在缺数、异常或缺列。请结合有效点数解读，缺数未补零。');
    if(m.wins.some(w=>w.log.condColumns.some(key=>['fanState','boost'].includes(key)))&&m.shortage.includes('fan'))
      lines.push('风扇状态字段不能当作 RPM 读数。');
    const first=top+110;
    svg.push(txt(40,first,'解读提示',16,ink,650));
    const spacing=Math.min(24,Math.floor((1008-first)/Math.max(1,lines.length)));
    lines.forEach((s,i)=>svg.push(txt(40,first+spacing*(i+1),'•  '+s,Math.min(s.length>49?12:14,spacing-3),'#785221')));
    svg.push(rect(40,1029,714,1),
      txt(40,1057,'配对只约束封装功率与忙碌率，未控制环境温度、风扇策略和热滞后。温差不能单独证明散热改善。',13,ink,500),
      txt(40,1085,'相对时间从各日志首个有效时间点算起。仅显示汇总，不含原文件名和绝对时间。',12,muted),
      right(754,1085,demo?'模拟数据':'温尺   /   1.0',12,muted,600),'</svg>');
    return svg.join('');
  }

  // A single raster page prevents hidden text, print headers and local paths leaking via print-to-PDF.
  async function pdf(image,width,height) {
    const data=new Uint8Array(await image.arrayBuffer());
    const enc=new TextEncoder(), parts=[], offsets=[0];
    let len=0;
    function push(x) {
      const bytes=typeof x==='string'?enc.encode(x):x;
      parts.push(bytes);len+=bytes.length;
    }
    function obj(n,content) {
      offsets.push(len);push(`${n} 0 obj\n${content}\nendobj\n`);
    }
    push('%PDF-1.4\n%');push(new Uint8Array([255,250,253,254,10]));
    obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
    obj(2,'<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
    obj(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /I 4 0 R >> >> /Contents 5 0 R >>');
    offsets.push(len);
    push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n`);
    push(data);push('\nendstream\nendobj\n');
    const paint='q 595.28 0 0 841.89 0 0 cm /I Do Q';
    obj(5,`<< /Length ${paint.length} >>\nstream\n${paint}\nendstream`);
    const start=len;
    push('xref\n0 6\n0000000000 65535 f \n');
    for (const n of offsets.slice(1))push(String(n).padStart(10,'0')+' 00000 n \n');
    push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    return new Blob(parts,{type:'application/pdf'});
  }
  async function file(source,type) {
    const url=URL.createObjectURL(new Blob([source],{type:'image/svg+xml;charset=utf-8'}));
    const img=new Image();
    try {
      img.src=url;
      await img.decode();
      const canvas=document.createElement('canvas');
      canvas.width=794*3;canvas.height=1123*3;
      canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,type==='png'?'image/png':'image/jpeg',.965));
      if(!blob)throw Error('canvas');
      return type==='png'?blob:await pdf(blob,canvas.width,canvas.height);
    } finally {URL.revokeObjectURL(url);}
  }
  return {make,file};
})();
