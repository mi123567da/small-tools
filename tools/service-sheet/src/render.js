// Shared pagination and typography for the preview, bitmap and A4 print pages.
const P = {ink:'#142f38',teal:'#00756a',text:'#203b43',sub:'#506b75',grey:'#60747b',
 line:'#d4e0e2',soft:'#edf7f4',wash:'#f2f6f7',paper:'#fff'};
const face='"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
const font=(size,bold=false)=>(bold?'bold ':'')+size+'px '+face;
function canvasOf(w,h) {
  const c=document.createElement('canvas'); c.width=w; c.height=h; return c;
}
function box(c,x,y,w,h,fill,r=0,stroke='',thick=1) {
  c.beginPath();
  if (r) c.roundRect(x,y,w,h,r); else c.rect(x,y,w,h);
  if (fill) {c.fillStyle=fill;c.fill()}
  if (stroke) {c.lineWidth=thick;c.strokeStyle=stroke;c.stroke()}
}
function rule(c,x,y,w,color=P.line,thickness=1) {
  c.fillStyle=color; c.fillRect(x,y,w,thickness);
}
function label(c,s,x,m,size,color=P.ink,bold=false,align='left') {
  c.fillStyle=color; c.font=font(size,bold); c.textBaseline='middle'; c.textAlign=align;
  c.fillText(s,x,m);
}
const meter=canvasOf(2,2).getContext('2d');
const segments=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'grapheme'}):null;
function linesOf(s,width,size,bold=false) {
  meter.font=font(size,bold);
  const lines=[];
  const closing=/^[，。！？；：、）】》」…%,.!?;:\])℃]/u;
  const opening=/[（【《「(\[]$/u;
  for (const p of s.split(/\r?\n/)) {
    const chars=segments?Array.from(segments.segment(p.trim()),a=>a.segment):Array.from(p.trim());
    for(let i=0;i<chars.length;){
      let end=i+1;
      const part=()=>chars.slice(i,end).join('');
      while(end<chars.length && meter.measureText(part()+chars[end]).width<=width-1) end++;
      if (end<chars.length && end-i>1) {
        if (closing.test(chars[end])||opening.test(chars[end-1])) end--;
        else if (/[\da-zA-Z]/.test(chars[end]) && /[\da-zA-Z]/.test(chars[end-1])){
          let stop=end;
          while(stop>i && /[\da-zA-Z._-]/.test(chars[stop-1])) stop--;
          if (stop>i+1 && end-stop<14) end=stop;
        }
      }
      lines.push(part().trimEnd()); i=end;
      while(i<chars.length && !chars[i].trim()) i++;
    }
  }
  return lines;
}
function multi(c,lines,x,y,leading,size,...args){
  lines.forEach((s,i)=>label(c,s,x,y+(i+.5)*leading,size,...args));
}
function mark(c,x,y,side){
  c.save(); c.translate(x,y);c.scale(side/40,side/40);
  box(c,0,0,40,40,P.teal,11);c.translate(20,20); c.fillStyle=P.paper;
  const vane=new Path2D('M-2 -4.7Q-8 -10 -3 -14.5C1 -15.4 5 -14.2 7.5 -12.3Q2.5 -12 2 -4.6A5 5 0 0 0 -2 -4.7Z');
  for(let k=0;k<6;k++){c.fill(vane);c.rotate(Math.PI/3)}
  c.beginPath();c.arc(0,0,3,0,Math.PI*2);c.fill();c.restore();
}
function vents(c,x,y,n=12){
  c.save(); c.translate(x,y);c.transform(1,0,-.38,1,0,0);
  for(let i=0;i<n;i++) box(c,i*7,0,3.3,14,i<n-3?P.line:P.teal);
  c.restore();
}
function tick(c,x,y,d,done){
  box(c,x,y-d/2,d,d,done?P.teal:P.paper,3,done?P.teal:P.grey,1.5);
  if(!done)return;
  c.beginPath();c.moveTo(x+d*.21,y);c.lineTo(x+d*.42,y+d*.21);c.lineTo(x+d*.8,y-d*.2);
  c.strokeStyle=P.paper;c.lineWidth=d*.125;c.lineCap='round';c.lineJoin='round';c.stroke();
}
function delta(from,to){
  const decimal=/^[+-]?\d{1,8}(?:\.\d{1,4})?$/;
  if(!decimal.test(from)||!decimal.test(to)) return '—';
  const n=Math.round(Number(to)*10000)-Math.round(Number(from)*10000);
  return (n>0?'+':n<0?'−':'')+(Math.abs(n)/10000);
}
function plan(d,a4) {
  const width=a4?840:600, height=a4?1188:0, x=a4?52:34, w=width-2*x, right=x+w;
  const body=a4?16:22, small=a4?14:18, leading=a4?25:34;
  const sectionH=a4?52:72, pad=a4?15:18, maxY=a4?1098:Infinity;
  const pages=[[]], part=(h,paint)=>({h,paint});
  let y=a4?48:35, sectionNo=0;
  function put({h,paint}){
    pages.at(-1).push({paint,top:y});y+=h;
  }
  function nextPage(){
    pages.push([]);y=48;
    put(part(52,(c,t)=>{
      mark(c,x,t,31);label(c,'清灰服务交付单  /  续页',x+43,t+15,19,P.ink,true);
      label(c,d.date||'',right,t+15,15,P.sub,false,'right');
      rule(c,x,t+41,w,P.teal,1.5);
    }));
  }
  function section(title,parts,columns=null) {
    const num=String(++sectionNo).padStart(2,'0');
    const head=continued=>part(sectionH,(c,t)=>{
      const m=t+sectionH*.56;
      label(c,num,x,m+1,a4?17:21,P.teal,true);
      const txt=title+(continued?'（续）':'');
      const fs=a4?20:25;
      label(c,txt,x+(a4?34:42),m,fs,P.ink,true);
      const start=x+(a4?50:61)+c.measureText(txt).width;
      rule(c,start,m,right-start);
    });
    const extra=sectionH+(columns?.h||0);
    const all=parts.reduce((s,p)=>s+p.h,extra);
    if(y+extra+parts[0].h>maxY || (y+all>maxY && all<=maxY-100 && parts.length<5)) nextPage();
    put(head(false));if(columns)put(columns);
    parts.forEach((p,i)=>{
      if(y+p.h>maxY || (i===parts.length-2 && i>0 && p.h+parts[i+1].h<135 && y+p.h+parts[i+1].h>maxY)){
        nextPage();put(head(true));if(columns)put(columns);
      }
      put(p);
    });
  }
  // Title and issue details
  const logo=a4?44:50, titleH=logo+(a4?14:19);
  put(part(titleH,(c,t)=>{
    mark(c,x,t,logo);
    label(c,'清灰服务交付单',x+logo+14,t+logo/2,a4?31:34,P.ink,true);
    if (d.blank){
      const flagW=a4?96:108, flagH=a4?31:36;
      box(c,right-flagW,t+(logo-flagH)/2,flagW,flagH,P.wash,6);
      label(c,'空白模板',right-flagW/2,t+logo/2,a4?15:19,P.sub,true,'center');
    }else vents(c,right-94,t+logo/2-7,14);
  }));
  const issue=d.ticket?linesOf('单号  '+d.ticket,w*.5,small):[];
  const dateH=(a4?24:30)*Math.max(1,issue.length)+(a4?9:14);
  put(part(dateH,(c,t)=>{
    const m=t+(a4?12:15);
    label(c,'服务日期',x,m,small,P.sub);
    if(d.date)label(c,d.date,x+small*4+13,m,small,P.ink);
    else if(d.blank)rule(c,x+small*4+12,m+small*.54,w*.26,P.grey);
    else label(c,'—',x+small*4+13,m,small,P.sub);
    if(issue.length)multi(c,issue,right,t,a4?24:30,small,P.sub,false,'right');
    if(d.blank){label(c,'单号',x+w*.59,m,small,P.sub);rule(c,x+w*.59+small*2+12,m+small*.54,w*.41-small*2-12,P.grey)}
  }));
  const info=[['电脑型号',d.model]];
  if (d.shop||d.blank) info.push(['服务方',d.shop]);
  if (d.serial) info.push(['序列号',d.serial]);
  if (d.contact) info.push(['联系方式',d.contact]);
  const labelW=a4?91:106;
  const meta=info.map(([name,value],i)=>{
    const fs=i===0?body+1:body;
    const lines=linesOf(value||'—',w-2*pad-labelW,fs,i===0);
    const h=leading*lines.length+(a4?15:20);
    return {name,lines,h,fs};
  });
  const metaH=meta.reduce((n,row)=>n+row.h,0);
  put(part(metaH,(c,t)=>{
    box(c,x,t,w,metaH,P.wash,8);rule(c,x,t,w,P.teal,2);
    for(const [i,row] of meta.entries()){
      if(i)rule(c,x+pad,t,w-2*pad);
      const center=t+(row.h-leading*(row.lines.length-1))/2;
      label(c,row.name,x+pad,center,small,P.sub);
      if(d.blank)rule(c,x+pad+labelW,center+body*.58,w-2*pad-labelW,P.grey);
      else multi(c,row.lines,x+pad+labelW,center-leading/2,leading,row.fs,P.ink,i===0);
      t+=row.h;
    }
  }));
  // Jobs, grouped into rows. Long custom entries get a full line.
  if(d.items.length||d.blank){
    const jobs=[], cols=a4?3:2, gap=a4?16:14, side=a4?15:19, cw=(w+gap)/cols-gap;
    let cells=[];
    function flush(){
      if(!cells.length)return;
      const group=cells;cells=[];
      const h=Math.max(...group.map(cell=>cell.lines.length))*leading+(a4?7:10);
      jobs.push(part(h,(c,t)=>group.forEach((cell,i)=>{
        const left=x+i*(cw+gap), top=t+(a4?3.5:5);
        tick(c,left+1,top+leading/2,side,!d.blank);
        if(cell.text)multi(c,cell.lines,left+side+12,top,leading,body,P.text);
        else rule(c,left+side+12,top+leading*.83,w-side-12,P.grey);
      })));
    }
    for(const item of d.blank?[...SERVICES,'']:d.items){
      const spans=linesOf(item,cw-side-13,body);
      const wide=!item||spans.length>1;
      if(wide)flush();
      cells.push({text:item,lines:wide?(item?linesOf(item,w-side-13,body):['']):spans});
      if(wide||cells.length===cols)flush();
    }
    flush();section('已完成项目',jobs);
  }
  // Each image is shown in full. An empty side never implies evidence.
  if(d.pairs.length||d.blank){
    const pairs=d.blank?[{before:null,after:null,caption:''}]:d.pairs;
    const panels=[];
    for(const pair of pairs){
      const photos=[['清灰前',pair.before],['清灰后',pair.after]].filter(e=>d.blank||e[1]);
      const gap=a4?15:12, col=(w+gap)/photos.length-gap;
      const targetH=d.blank?(a4?198:192):Math.max(...photos.map(([,img])=>col*img.height/img.width));
      const ph=d.blank?targetH:Math.min(a4?(photos.length===1?315:285):(photos.length===1?480:350),Math.max(a4?170:152,targetH));
      const captions=linesOf(pair.caption,w,small);
      const titleH=a4?34:43;
      const capH=captions.length*(small+9)+(captions.length?9:0);
      panels.push(part(ph+titleH+capH+8,(c,t)=>{
        photos.forEach(([name,img],i)=>{
          const left=x+i*(col+gap), up=t+titleH, isAfter=name==='清灰后';
          box(c,left,t,col,titleH,isAfter?P.soft:P.wash,[7,7,0,0]);
          label(c,name,left+col/2,t+titleH/2,small,isAfter?P.teal:P.sub,true,'center');
          if (img){
            const scale=Math.min(col/img.width,ph/img.height),dw=scale*img.width,dh=scale*img.height;
            box(c,left,up,col,ph,P.wash);
            c.drawImage(img,left+(col-dw)/2,up+(ph-dh)/2,dw,dh);
          }else{
            box(c,left,up,col,ph,P.paper,0,P.line);
            label(c,'照片粘贴处',left+col/2,up+ph/2,small,P.grey,false,'center');
          }
          box(c,left,t,col,ph+titleH,null,[7,7,0,0],P.line);
        });
        multi(c,captions,x+w/2,t+titleH+ph+7,small+9,small,P.sub,false,'center');
      }));
    }
    section('清灰前后照片',panels);
  }
  if(d.rows.length||d.conditions||d.blank){
    const steps=[], widths=[.364,.216,.216,.204].map(n=>w*n);
    const headerH=a4?35:47;
    const tableHead=part(headerH,(c,t)=>{
      let left=x;
      ['实测项目','清灰前','清灰后','变化'].forEach((name,i)=>{
        const cw=widths[i];
        box(c,left,t,cw,headerH,i===2?P.soft:P.wash);
        label(c,name,left+(i===0?pad:cw/2),t+headerH/2,small,i===2?P.teal:P.sub,true,i===0?'left':'center');
        left+=cw;
      });
      rule(c,x,t+headerH-1,w);
    });
    const rows=d.blank?[...d.emptyRows,{name:'',unit:''}]:d.rows;
    rows.forEach(row=>{
      const {name,unit,before,after}=row;
      const cellStrings=[name+(unit?' ('+unit+')':''),before||'未测',after||'未测',delta(before,after)];
      const sizes=[body,body,body,body-1];
      const cells=cellStrings.map((str,i)=>linesOf(str,widths[i]-(i===0?pad+6:10),sizes[i],i===2));
      const h=Math.max(1,...cells.map(lines=>lines.length))*leading+(a4?15:19);
      steps.push(part(h,(c,t)=>{
        let left=x;
        cells.forEach((ls,i)=>{
          const cw=widths[i];
          if(i>0)rule(c,left,t,1,P.line,h);
          if(!d.blank||i===0)multi(c,ls,left+(i===0?pad:cw/2),t+(h-ls.length*leading)/2,leading,sizes[i],i===2?P.teal:i===3?P.sub:P.ink,i===2,i===0?'left':'center');
          left+=cw;
        });
        rule(c,x,t+h-1,w);
      }));
    });
    if(d.conditions||d.blank){
      const ls=linesOf('测试条件  '+d.conditions,w,small);
      steps.push(part((small+9)*ls.length+10,(c,t)=>{
        multi(c,ls,x,t+8,small+9,small,P.sub);
        if(d.blank)rule(c,x+small*4+12,t+small+11,w-small*4-12,P.grey);
      }));
    }
    section('实测数据',steps,rows.length?tableHead:null);
  }
  if(d.notes||d.blank){
    const noteLines=d.blank?['','','']:linesOf(d.notes,w-20,body);
    const notes=noteLines.map(s=>part(leading+4,(c,t)=>{
      if(d.blank)rule(c,x,t+leading,w,P.line);
      else {rule(c,x,t,3,P.teal,leading+4);label(c,s,x+16,t+(leading+4)/2,body,P.text)}
    }));
    section('注意事项',notes);
  }
  const fullHeight=a4?height:Math.ceil(y+102);
  const paint=(ctx,i)=>{
    const c=ctx;
    c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';
    box(c,0,0,width,fullHeight,P.paper);
    pages[i].forEach(p=>p.paint(c,p.top));
    const top=a4?1118:fullHeight-70;
    rule(c,x,top,w);
    const note=d.blank?'空白模板 · 按实际服务内容填写':'电脑清灰  /  服务记录';
    label(c,note,x,top+29,small,P.sub);
    if(a4)label(c,'第 '+(i+1)+' 页，共 '+pages.length+' 页',right,top+29,small,P.sub,false,'right');
    else vents(c,right-80,top+21);
  };
  return {width,height:fullHeight,count:pages.length,paint};
}
function raster(layout,i,scale) {
  const canvas=canvasOf(Math.round(layout.width*scale),Math.round(layout.height*scale));
  const ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx)throw Error('无法分配画布，请减少照片或文字后重试。');
  ctx.scale(canvas.width/layout.width,canvas.height/layout.height);
  layout.paint(ctx,i);
  return canvas;
}
function pngScale(layout){
  // Short reports use 1200 px. Keep unusually tall images within canvas limits.
  return Math.min(2,Math.floor(16320/layout.height*600)/600);
}
function getBlob(c,type,quality) {
  return new Promise((ok,fail)=>c.toBlob(b=>b?ok(b):fail(Error('图片生成失败。请缩短内容后重试。')),type,quality));
}
// A4 PDF with one flattened, high-resolution image per page. No original files,
// form elements, metadata, paths or overlay layers are copied to the output.
async function makePDF(layout) {
  const chunks=[], offsets=[0], encoder=new TextEncoder();
  let length=0;
  const add=data=>{
    if(typeof data==='string')data=encoder.encode(data);
    chunks.push(data);length+=data.size??data.byteLength;
  };
  const begin=id=>{offsets[id]=length;add(id+' 0 obj\n')};
  const end=()=>add('\nendobj\n');
  add('%PDF-1.4\n%âãÏÓ\n');
  begin(1);add('<< /Type /Catalog /Pages 2 0 R >>');end();
  const refs=Array.from({length:layout.count},(_,i)=>(3+i*3)+' 0 R');
  begin(2);add('<< /Type /Pages /Kids ['+refs.join(' ')+'] /Count '+layout.count+' >>');end();
  for(let i=0;i<layout.count;i++){
    const canvas=raster(layout,i,3), id=i*3+3;
    const jpeg=await getBlob(canvas,'image/jpeg',.965);
    const cmd='q\n595.2756 0 0 841.8898 0 0 cm\n/X Do\nQ\n';
    begin(id);add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.2756 841.8898] /Resources << /XObject << /X '+(id+2)+' 0 R >> >> /Contents '+(id+1)+' 0 R >>');end();
    begin(id+1);add('<< /Length '+cmd.length+' >>\nstream\n'+cmd+'endstream');end();
    begin(id+2);add('<< /Type /XObject /Subtype /Image /Width '+canvas.width+' /Height '+canvas.height+' /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length '+jpeg.size+' >>\nstream\n');
    add(jpeg);add('\nendstream');end();canvas.width=1;
  }
  const xref=length;
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  offsets.slice(1).forEach(n=>add(String(n).padStart(10,'0')+' 00000 n \n'));
  add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}