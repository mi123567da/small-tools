const $=id=>document.getElementById(id);
const SERVICES=['风扇清灰','散热鳍片清理','风道清理','机身内部除尘','更换导热硅脂','装机通电检查'];
const emptyMetrics=[['CPU 温度','℃','',''],['GPU 温度','℃','','']];
const slotNames={before:'清灰前',after:'清灰后'};
let pairs=[], dirty=false, paperView=false, exporting=false, paintTimer=0, toastTimer=0;
const reading=new Set();
function icon(name){
  return '<svg aria-hidden="true"><use href="#i-'+name+'"></use></svg>';
}
document.querySelectorAll('i[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i));
function showToast(s){
  clearTimeout(toastTimer);$('toast').textContent=s;$('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,3600);
}
let noticeAction=null;
function notice(title,body,yes='知道了',action=null){
  $('noticeTitle').textContent=title;$('noticeText').textContent=body;
  $('cancel').hidden=!action;$('confirm').textContent=yes;noticeAction=action;
  $('notice').showModal();
  $(action?'cancel':'confirm').focus();
}
$('confirm').onclick=()=>{
  const action=noticeAction;noticeAction=null;$('notice').close();action?.();
};
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('help').onclick=()=>notice('使用帮助',
  '直接填写即可预览，留空的内容会自动省略。选择“新建”可恢复空白模板。\n\n点击照片可更换，点“遮挡”可在照片上涂黑敏感信息。两项隐私字段默认隐藏，其他内容请自行核对。\n\n实测栏可修改项目和单位。前后均为纯数字时，变化为后值减前值。把单位单独填入单位栏。\n\n长图保存为 PNG，打印版为 A4 图片型 PDF。下载位置由浏览器决定。程序不联网，不自动保存，刷新、关闭或新建前请先导出。');
$('editor').onsubmit=e=>e.preventDefault();
$('services').innerHTML=SERVICES.map((s,i)=>'<label class="service"><input type="checkbox" value="'+i+'">'+s+'</label>').join('');
function addMeasurement(values=['','','','']){
  const row=document.createElement('div');row.className='measurement';
  ['项目','单位','清灰前','清灰后'].forEach((title,i)=>{
    const el=document.createElement('input');
    el.type='text';el.placeholder=['自定义项目','单位','未测','未测'][i];
    el.maxLength=[20,8,16,16][i];el.value=values[i];el.setAttribute('aria-label',title);
    el.autocomplete='off';row.append(el);
  });
  const btn=document.createElement('button');
  btn.type='button';btn.setAttribute('aria-label','删除本行');btn.title='删除本行';btn.innerHTML=icon('x');
  btn.onclick=()=>{row.remove();changed()};
  row.append(btn);$('rows').append(row);
}
$('addRow').onclick=()=>{
  if($('rows').childElementCount>=10)return;
  addMeasurement();changed();$('rows').lastChild.firstChild.focus();
};
$('today').onclick=()=>{
  const now=new Date();
  $('date').value=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  changed();
};
const val=id=>$(id).value.trim();
const withLines=s=>s.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
function readRecord(){
  const serial=val('serial'),contact=val('contact');
  const showSN=Boolean(serial)&&$('allowSerial').checked;
  const showContact=Boolean(contact)&&$('allowContact').checked;
  let redacted=false;
  const tokens=[serial,contact].filter(Boolean).sort((a,b)=>b.length-a.length);
  function clean(text,permitted=''){
    let out=text;
    for(const token of tokens) {
      if(token===permitted)continue;
      const escape=token.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&');
      out=out.replace(new RegExp(escape,'giu'),'〔隐藏〕');
    }
    if(!permitted||permitted!==contact){
      out=out.replace(/[a-z0-9._%+-]+@[\w.-]+\.[a-z]{2,}/gi,'〔隐藏〕')
        .replace(/(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}/g,'〔隐藏〕')
        .replace(/0\d{2,3}[- ]\d{7,8}/g,'〔隐藏〕')
        .replace(/((?:微信号?|联系方式|手机号码?|电话|QQ)\s*[:：]?\s*)[a-z0-9_+@.-]{4,}/gi,'$1〔隐藏〕');
    }
    if(!permitted||permitted!==serial)out=out.replace(/((?:序列号|\bS\/?N\b)\s*[:：#=]?\s*)[a-z0-9_.-]{3,}/gi,'$1〔隐藏〕');
    if(out!==text)redacted=true;
    return out;
  }
  const data={
    date:val('date'),model:clean(val('model')),shop:clean(val('shop')),ticket:clean(val('ticket')),
    serial:showSN?clean(serial,serial):'',contact:showContact?clean(contact,contact):'',
    items:[...document.querySelectorAll('#services input:checked')].map(el=>SERVICES[el.value]).concat(withLines(val('custom')).map(s=>clean(s))),
    rows:[],emptyRows:emptyMetrics.map(([name,unit])=>({name,unit})),
    pairs:pairs.filter(p=>p.before||p.after).map(p=>({...p,caption:clean(p.caption.trim())})),
    notes:withLines(val('notes')).map(s=>clean(s)).join('\n'),conditions:clean(val('conditions'))
  };
  for(const row of $('rows').children){
    const [name,unit,before,after]=Array.from(row.querySelectorAll('input'),el=>clean(el.value.trim()));
    if(before||after)data.rows.push({name:name||'实测项 '+(data.rows.length+1),unit,before,after});
  }
  data.redacted=redacted;
  data.blank=!(data.date||data.shop||data.model||data.ticket||data.serial||data.contact||data.items.length||
    data.pairs.length||data.rows.length||data.conditions||data.notes);
  return data;
}
function changed(){
  dirty=true;schedulePaint();
}
$('editor').addEventListener('input',e=>{if(e.target.type!=='file')changed()});
$('editor').addEventListener('change',e=>{if(e.target.type==='checkbox')paint()});
function setDocument(){
  $('editor').reset();
  $('privacy').open=false;
  $('customDetails').open=false;
  $('rows').replaceChildren();
  $('photos').replaceChildren();
  pairs=[{before:null,after:null,caption:''}];
  emptyMetrics.forEach(addMeasurement);
  drawSlots();
  $('editor').scrollTop=0;
  $('scroll').scrollTop=0;
  dirty=false;
  paint();
  setMobileTab('edit');
}
$('new').onclick=()=>{
  if(reading.size||exporting)return showToast('请等待当前操作完成。');
  if(!dirty)return setDocument();
  notice('新建空白单？','当前填写的内容和照片会被清空，已导出的文件不受影响。','新建空白单',setDocument);
};
window.addEventListener('beforeunload',e=>{
  if(dirty){e.preventDefault();e.returnValue=''}
});