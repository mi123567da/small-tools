function refreshActions(){
  for(const id of ['png','pdf','print','new'])$(id).disabled=exporting||reading.size>0;
}
function schedulePaint(){
  clearTimeout(paintTimer);paintTimer=setTimeout(paint,90);
}
function privacyMessage(d){
  const visible=[d.serial?'序列号':'',d.contact?'联系方式':''].filter(Boolean);
  $('privateStatus').textContent=visible.length?'已显示'+visible.join('和'):($('allowSerial').checked||$('allowContact').checked)?'已允许显示':'默认隐藏';
  $('privateStatus').classList.toggle('warning',$('allowSerial').checked||$('allowContact').checked);
  const messages=[];
  if(visible.length)messages.push('将显示'+visible.join('和')+'，请确认可交付。');
  if(d.redacted)messages.push('已隐藏文字中疑似隐私的内容，请核对。');
  if(pairs.some(p=>p.caption.trim()&&!p.before&&!p.after))messages.push('未添加照片的说明不会导出。');
  $('privacyInfo').hidden=!messages.length;$('privacyInfo').textContent=messages.join(' ');
  $('proofFoot').textContent=d.blank?'空白单可直接打印，填写后预览会自动更新。':'导出前请核对文字和照片中的个人信息。';
}
function fillSheets(root,layout,scale,isPaper){
  const frag=document.createDocumentFragment();
  for(let i=0;i<layout.count;i++){
    let sheet=raster(layout,i,scale);
    if(root===$('printOnly')){
      // Force a single page bitmap, avoiding browser-dependent vector replay at print time.
      const surface=canvasOf(sheet.width,sheet.height);
      surface.getContext('2d',{alpha:false}).drawImage(sheet,0,0);
      sheet.width=1;sheet=surface;
    }
    sheet.setAttribute('role','img');
    sheet.setAttribute('aria-label',isPaper?'交付单 A4 第 '+(i+1)+' 页':'交付单手机长图');
    frag.append(sheet);
  }
  root.replaceChildren(frag);root.classList.toggle('a4',isPaper);
}
function paint(){
  clearTimeout(paintTimer);
  const data=readRecord(),layout=plan(data,paperView);
  $('doneCount').textContent='已选 '+data.items.length+' 项';
  $('addRow').disabled=$('rows').childElementCount>=10;
  $('noteCount').textContent=$('notes').value.length+' / 720';
  const scale=paperView?Math.min(1.5,Math.sqrt(18000000/(layout.count*840*1188))):pngScale(layout);
  $('size').textContent=paperView?(layout.count+' 页'):(Math.round(layout.width*scale)+' × '+Math.round(layout.height*scale));
  privacyMessage(data);
  fillSheets($('preview'),layout,scale,paperView);
}
function switchMode(asPaper){
  paperView=asPaper;
  $('paper').setAttribute('aria-pressed',String(asPaper));
  $('phone').setAttribute('aria-pressed',String(!asPaper));
  $('scroll').scrollTop=0;paint();
}
$('paper').onclick=()=>switchMode(true);
$('phone').onclick=()=>switchMode(false);
function setMobileTab(which){
  $('desk').dataset.mobile=which;
  $('edit-tab').setAttribute('aria-pressed',String(which==='edit'));
  $('preview-tab').setAttribute('aria-pressed',String(which==='proof'));
}
$('edit-tab').onclick=()=>setMobileTab('edit');
$('preview-tab').onclick=()=>{setMobileTab('proof');paint()};
$('zoom').onclick=()=>{
  const layout=plan(readRecord(),paperView);
  fillSheets($('bigPreview'),layout,paperView?Math.min(2,Math.sqrt(24000000/(layout.count*840*1188))):pngScale(layout),paperView);
  $('largeTitle').textContent=paperView?'A4 打印版':'手机长图';$('large').showModal();$('large').scrollTo(0,0);
};
$('large').onclose=()=>$('bigPreview').replaceChildren();
function download(blob,name){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.download=name;a.href=url;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function preparePrint(){
  if(reading.size||$('maskDialog').open){
    $('printOnly').textContent='照片处理中，请完成后重新打印。';return;
  }
  if($('printOnly').childElementCount)return;
  const layout=plan(readRecord(),true);
  // Chromium rounds print scale down to 1/64 CSS px. Align the bitmap to
  // that step, leaving a small tolerance for A4's rounded physical bounds.
  const maxWidth=Math.min(2540,Math.sqrt(45000000*840/(layout.count*1188)));
  const steps=Math.ceil(793*64/maxWidth);
  const scale=Math.floor(793*64/steps)/840;
  fillSheets($('printOnly'),layout,scale,true);
}
window.addEventListener('beforeprint',preparePrint);
window.addEventListener('afterprint',()=>$('printOnly').replaceChildren());
async function deliver(type){
  if(exporting||reading.size)return;
  const data=readRecord();
  if(type==='print'){
    preparePrint();window.print();return;
  }
  const suffix=data.blank?'空白模板':data.date||'服务记录';
  const filename='清灰交付单-'+suffix+(type==='pdf'?'-A4.pdf':'-长图.png');
  exporting=true;refreshActions();
  try{
    const layout=plan(data,type==='pdf');
    let blob;
    if(type==='pdf')blob=await makePDF(layout);
    else{
      const canvas=raster(layout,0,pngScale(layout));
      blob=await getBlob(canvas,'image/png');canvas.width=1;
    }
    download(blob,filename);showToast('已请求保存 '+filename+'，请查看浏览器下载记录。');
  }catch(e){
    notice('导出失败',e.message+' 当前内容还在，请调整后重试。');
  }finally{exporting=false;refreshActions()}
}
function attempt(type){
  if(exporting||reading.size)return;
  if(!$('date').validity.valid){
    setMobileTab('edit');$('date').reportValidity();return;
  }
  const d=readRecord();
  if(d.serial||d.contact){
    const exposed=[d.serial?'序列号':'',d.contact?'联系方式':''].filter(Boolean).join('和');
    notice('确认显示隐私字段？','当前已允许显示'+exposed+'。继续后，该信息会出现在交付单上。','确认继续',()=>deliver(type));
  }else deliver(type);
}
for(const type of ['png','pdf','print'])$(type).onclick=()=>attempt(type);
window.addEventListener('pageshow',e=>{if(e.persisted)setDocument()});
setDocument();