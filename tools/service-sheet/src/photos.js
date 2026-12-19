function drawSlots(){
  $('photos').replaceChildren();
  pairs.forEach((pair,index)=>{
    const root=document.createElement('div');
    root.className='pair';
    const title=document.createElement('div');title.className='pair-title';
    const heading=document.createElement('strong');
    heading.textContent=pairs.length>1?'第 '+(index+1)+' 组':'';
    title.append(heading);
    function action(parent,text,cls,fn){
      const b=document.createElement('button');b.type='button';
      b.className='link '+cls;b.innerHTML=text;b.onclick=fn;parent.append(b);return b;
    }
    if(pair.before||pair.after)action(title,icon('swap')+'前后互换','swap',()=>{
      if(reading.size)return showToast('照片读取中，请稍候。');
      [pair.before,pair.after]=[pair.after,pair.before];drawSlots();changed();
    });
    if(pairs.length>1)action(title,icon('delete')+'删除这组','remove',()=>{
      if(reading.size)return showToast('照片读取中，请稍候。');
      const remove=()=>{pairs.splice(index,1);drawSlots();changed()};
      if(pair.before||pair.after||pair.caption)notice('删除这组照片？','本组照片和说明会一并移除。','删除',remove);
      else remove();
    });
    if(title.childElementCount>1)root.append(title);
    const grid=document.createElement('div');grid.className='photo-grid';root.append(grid);
    for(const side of ['before','after']){
      const photo=pair[side],name=slotNames[side],slot=document.createElement('div');
      slot.className='slot';slot.dataset.side=side;
      slot.innerHTML='<div class="photo-title">'+name+'</div>';
      const picker=document.createElement('label');picker.className='picker';
      if(photo){
        picker.classList.add('has');picker.append(photo);
      }else picker.innerHTML=icon('camera')+'<span>点击或拖入照片</span>';
      const input=document.createElement('input');
      input.type='file';input.accept='image/jpeg,image/png,image/webp';
      input.setAttribute('aria-label','第'+(index+1)+'组'+name+'照片');
      input.onchange=()=>{
        const file=input.files[0];input.value='';if(file)handlePhoto(pair,side,file);
      };
      picker.append(input);slot.append(picker);
      picker.ondragover=e=>{e.preventDefault();picker.classList.add('drag')};
      picker.ondragleave=()=>picker.classList.remove('drag');
      picker.ondrop=e=>{
        e.preventDefault();picker.classList.remove('drag');
        if(e.dataTransfer.files.length===1)handlePhoto(pair,side,e.dataTransfer.files[0]);
        else showToast('每个位置请拖入一张照片。');
      };
      if(photo){
        const ctrl=document.createElement('div');ctrl.className='photo-actions';
        action(ctrl,icon('private')+'遮挡','mask',()=>editMask(pair,side));
        action(ctrl,'更换','replace',()=>input.click());
        action(ctrl,'移除','remove',()=>{
          if(reading.size)return showToast('照片读取中，请稍候。');
          notice('移除'+name+'照片？','原始文件不受影响。','移除',()=>{pair[side]=null;drawSlots();changed()});
        });
        slot.append(ctrl);
      }
      grid.append(slot);
    }
    const caption=document.createElement('input');
    caption.type='text';caption.className='caption';caption.maxLength=68;
    caption.placeholder='照片说明（选填）';
    caption.setAttribute('aria-label','第'+(index+1)+'组照片说明');
    caption.value=pair.caption;
    caption.oninput=()=>pair.caption=caption.value;
    root.append(caption);$('photos').append(root);
  });
  $('addPair').disabled=pairs.length>=4;
}
$('addPair').onclick=()=>{
  if(pairs.length>=4)return;
  pairs.push({before:null,after:null,caption:''});drawSlots();changed();
  $('photos').lastChild.scrollIntoView({block:'nearest'});
};
for(const event of ['drop','dragover'])window.addEventListener(event,e=>e.preventDefault());
async function decodePhoto(file){
  if(file.size>25*1024*1024)throw Error('单张照片不能超过 25 MB。');
  const head=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const tag=String.fromCharCode(...head);
  if(!((head[0]===255&&head[1]===216&&head[2]===255)||
      (head[0]===137&&tag.slice(1,4)==='PNG')||
      (tag.startsWith('RIFF')&&tag.endsWith('WEBP'))))throw Error('请选择 JPG、PNG 或 WebP 照片。');
  let bitmap;
  try{
    bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
  }catch{throw Error('这张照片无法解码。请换一张有效的 JPG、PNG 或 WebP 图片。')}
  try{
    const scale=Math.min(1,2000/Math.max(bitmap.width,bitmap.height));
    const output=canvasOf(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
    const c=output.getContext('2d',{alpha:false});
    c.fillStyle='#fff';c.fillRect(0,0,output.width,output.height);
    c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';
    c.drawImage(bitmap,0,0,output.width,output.height);
    return output;
  }finally{bitmap.close()}
}
async function handlePhoto(pair,side,file){
  const key=pairs.indexOf(pair)+side;
  if(reading.has(key))return showToast('这个位置正在读图，请稍候。');
  reading.add(key);refreshActions();
  try{
    const decoded=await decodePhoto(file);
    pair[side]=decoded;drawSlots();dirty=true;paint();showToast('已载入'+slotNames[side]+'照片，请检查敏感信息。');
  }catch(e){
    notice('未能载入照片',e.message+' 原有内容已保留。');
  }finally{
    reading.delete(key);refreshActions();
  }
}
let mask=null;
const area=$('maskCanvas');
function editMask(pair,side){
  if(reading.size)return showToast('照片读取中，请稍候。');
  const img=pair[side];
  mask={pair,side,img,boxes:[],drag:null,pointer:null};
  area.width=img.width;area.height=img.height;
  $('maskTitle').textContent='遮挡'+slotNames[side]+'照片中的信息';
  paintMask();$('maskDialog').showModal();
}
function paintMask(){
  const m=mask,c=area.getContext('2d');c.drawImage(m.img,0,0);
  c.fillStyle='#111d24';
  for(const [x,y,r,b] of m.boxes)c.fillRect(x,y,r-x,b-y);
  if(m.drag){const [x,y,r,b]=m.drag;c.fillRect(x,y,r-x,b-y)}
  $('undo').disabled=$('applyMask').disabled=!m.boxes.length;
}
function point(e){
  const r=area.getBoundingClientRect();
  return [Math.max(0,Math.min(area.width,(e.clientX-r.left)*area.width/r.width)),
          Math.max(0,Math.min(area.height,(e.clientY-r.top)*area.height/r.height))];
}
area.onpointerdown=e=>{
  if(mask.pointer!==null||e.button!==0)return;
  area.setPointerCapture(e.pointerId);mask.pointer=e.pointerId;
  const xy=point(e);mask.drag=xy.concat(xy);
};
area.onpointermove=e=>{
  if(!mask||e.pointerId!==mask.pointer)return;
  mask.drag.splice(2,2,...point(e));paintMask();
};
area.onpointerup=e=>{
  if(!mask||e.pointerId!==mask.pointer)return;
  const [x,y]=mask.drag,[r,b]=point(e);
  if(Math.abs(x-r)>1&&Math.abs(y-b)>1){
    mask.boxes.push([Math.floor(Math.min(x,r)),Math.floor(Math.min(y,b)),Math.ceil(Math.max(r,x)),Math.ceil(Math.max(b,y))]);
  }
  mask.drag=null;mask.pointer=null;paintMask();
};
area.onpointercancel=()=>{if(mask){mask.drag=null;mask.pointer=null;paintMask()}};
$('undo').onclick=()=>{mask.boxes.pop();paintMask()};
$('applyMask').onclick=()=>{
  if(!mask?.boxes.length)return;
  mask.drag=null;paintMask();
  // Store a fresh bitmap so even vector-capable print engines see only masked pixels.
  const flat=canvasOf(area.width,area.height);
  flat.getContext('2d',{alpha:false}).putImageData(area.getContext('2d').getImageData(0,0,area.width,area.height),0,0);
  mask.pair[mask.side]=flat;
  mask.img.width=1;drawSlots();
  $('maskDialog').close();dirty=true;paint();showToast('已保存遮挡。需要恢复时可重新载入照片。');
};
$('maskDialog').onclose=()=>{mask=null;area.width=area.height=1};