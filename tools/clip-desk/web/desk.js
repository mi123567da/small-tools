'use strict'
const $=id=>document.getElementById(id)
const list=selector=>[...document.querySelectorAll(selector)]
const escapeText=s=>String(s).replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]))
const paths={
 mask:'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5M8 9h8v6H8zM11 9v6M14 9v6',
 down:'M6 9l6 6 6-6',right:'m9 6 6 6-6 6',left:'m15 6-6 6 6 6',plus:'M12 5v14M5 12h14',
 pen:'M4 20l4-1 12-12-4-4L4 15z M13 6l4 4',x:'M6 6l12 12M6 18 18 6',
 keys:'M3 5h18v14H3zM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8',
 folder:'M3 5h7l2 2h9v12H3zM4 10h16',export:'M12 15V3M7 8l5-5 5 5M4 14v6h16v-6',
 search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M16 16l5 5',
 heart:'M12 20.5C9 18 2 14 2 8.5A5.5 5.5 0 0 1 12 5.4 5.5 5.5 0 0 1 22 8.5c0 5.5-7 9.5-10 12Z',
 sort:'M4 5h10M4 10h7M4 15h4M17 5v14M13 15l4 4 4-4',
 full:'M4 9V4h5M15 4h5v5M4 15v5h5M15 20h5v-5',loop:'M4 11V9a3 3 0 0 1 3-3h12l-3-3M20 13v2a3 3 0 0 1-3 3H5l3 3',
 mute:'M3 9h4l5-5v16l-5-5H3zM16 10l5 5m0-5-5 5',sound:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q6 7 0 14',
 play:'M7 4.5v15L20 12z',pause:'M6 5h4v14H6zM14 5h4v14h-4z',stepL:'M6 5v14M18 5l-9 7 9 7z',stepR:'M18 5v14M6 5l9 7-9 7z',
 in:'M8 3v18M11 12h10M16 7l5 5-5 5M4 3h7M4 21h7',out:'M16 3v18M13 12H3M8 7l-5 5 5 5M13 3h7M13 21h7',
 reset:'M4 5v6h6M4 10a8 8 0 1 1 2 8',undo:'M4 10h10q6 0 6 6v2M9 5l-5 5 5 5',redo:'M20 10H10q-6 0-6 6v2M15 5l5 5-5 5',
 trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',film:'M3 5h18v14H3zM7 5v14M17 5v14M3 10h4m10 0h4M3 14h4m10 0h4',
 check:'M4 12l5 5L20 6',copy:'M9 9h11v11H9zM5 15H3V3h12v2'
}
const icon=k=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="${['play','pause'].includes(k)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[k]}"/></svg>`
list('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon))
const $v=$('player'), dlg=$('dialog'), panel=$('panel')
const FPS=25,pad=n=>String(n).padStart(2,'0')
const clock=n=>pad(Math.floor(n/1500))+':'+pad(Math.floor(n%1500/25))+'.'+pad((n%25)*4)
const seconds=n=>n%25?(n/FPS).toFixed(2).replace(/0$/,'')+'s':(n/FPS)+'s'
const clamp=(n,min,max)=>Math.min(max,Math.max(n,min))
const span=c=>c.end-c.start, sum=clips=>clips.reduce((a,c)=>a+span(c),0)
const thumb=(s,j=s.cover)=>'assets/stills/'+s.id+'-'+s.stills[j]+'.jpg'
const project=()=>state.projects.find(p=>p.id===state.active)
const clips=()=>project().clips
const uid=()=>crypto.randomUUID()
let state,examples,shots=[],byId={},source={},visible=[],current,edit=-1,trim,frame=0,sequence=false,looping=false
let category='全部',favoriteOnly=false,sorted=false,prevStack=[],nextStack=[],job={state:'idle'},modal='',messageTimer
let startingFrame=0,queuedPlay=false,dirty=false,saving=false,conflict=false,mutation=0,saveTimer,jobTimer
let drag=null,drawing=false,pen=null
const go=screen=>{
 document.querySelector('main').dataset.screen=screen
 list('#mobile button').forEach(x=>x.classList.toggle('active',x.dataset.tab===screen))
}
list('#mobile button').forEach(x=>x.onclick=()=>go(x.dataset.tab))
function toast(message){
 clearTimeout(messageTimer);$('toast').textContent=message;$('toast').classList.add('show')
 messageTimer=setTimeout(()=>$('toast').classList.remove('show'),2700)
}
async function call(name,obj){
 const resp=await fetch(name,obj===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)})
 const data=await resp.json()
 if(!resp.ok)throw Object.assign(new Error(data.error||'本地服务异常'),{status:resp.status})
 return data
}
function message(text,issue=false){
 $('saveText').innerHTML=(issue?'':icon('check'))+escapeText(text)
 $('saveText').classList.toggle('issue',issue)
}
function changed(){
 dirty=true;mutation++
 if(conflict)return
 message('保存中')
 clearTimeout(saveTimer);saveTimer=setTimeout(save,160)
}
async function save(){
 if(!dirty||saving||conflict)return
 saving=true
 const version=mutation
 try{
  const data=await call('api/save',state)
  state.revision=data.revision
  dirty=version!==mutation
  if(!dirty)message('已保存')
  else setTimeout(save,30)
 }catch(e){
  conflict=e.status===409
  message(conflict?'草稿冲突':'保存失败',true)
  toast(e.message)
  if(!conflict)setTimeout(save,5000)
 }finally{saving=false}
}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
window.addEventListener('pagehide',()=>{
 if(dirty&&!conflict&&!saving)navigator.sendBeacon('api/save',JSON.stringify(state))
})
function setProject(){
 $('currentName').textContent=project().name
 $('currentName').title=project().name+' · 切换或新建草稿'
 prevStack=[];nextStack=[];edit=-1
 renderGallery();renderRoll()
 selectShot(byId[clips()[0]?.shot]||visible[0]||shots[0],-1,false)
}
function changeTimeline(data,choose=-1,record=true){
 if(data.length>80||sum(data)>22500){toast('每份草稿最多 80 段、15 分钟');return false}
 if(record){
  prevStack.push(clips())
  if(prevStack.length>70)prevStack.shift()
  nextStack=[]
 }
 stopSequence()
 project().clips=data
 edit=choose
 changed();renderRoll();paintCounts()
 if(choose>=0)selectShot(byId[data[choose].shot],choose,false)
 else if(current){$('monitorMode').textContent='素材';showRange()}
 return true
}
function undo(redo=false){
 const from=redo?nextStack:prevStack,to=redo?prevStack:nextStack
 if(from.length){to.push(clips());changeTimeline(from.pop(),-1,false);toast(redo?'已重做':'已撤销')}
}
$('undo').onclick=()=>undo()
$('redo').onclick=()=>undo(true)
$('clear').onclick=()=>{if(clips().length&&changeTimeline([]))toast('时间线已清空，可撤销')}
function galleryData(){
 const words=$('query').value.trim().toLowerCase().split(/\s+/).filter(Boolean),src=$('source').value
 visible=shots.filter(s=>(!src||s.source===src)&&(!favoriteOnly||state.favorites.includes(s.id))&&
    (category==='全部'||s.tags.includes(category))&&words.every(q=>s.index.includes(q)))
 if(sorted)visible.sort((a,b)=>b.len-a.len)
}
function renderGallery(){
 galleryData()
 $('count').textContent=visible.length
 $('empty').hidden=!!visible.length;$('gallery').hidden=!visible.length
 $('faves').setAttribute('aria-pressed',favoriteOnly)
 $('order').querySelector('span').textContent=sorted?'长片在前':'素材顺序'
 $('order').title=sorted?'按素材编号排序':'按时长从长到短排序'
 list('#tags button').forEach(el=>{el.classList.toggle('active',el.textContent===category);el.setAttribute('aria-pressed',el.textContent===category)})
 $('gallery').innerHTML=visible.map(s=>{
  const fave=state.favorites.includes(s.id)
  const title=escapeText(s.title), origin=escapeText(source[s.source].name)
  return `<article role="button" tabindex="0" class="card${current?.id===s.id?' current':''}" data-id="${s.id}" draggable="true" title="${s.id}  ${title} · ${origin}" aria-label="预览 ${title}">
   <div class="cover"><img loading="lazy" decoding="async" src="${thumb(s)}" alt=""><div class="fog"></div><span class="source">${s.tags.join(" · ")}</span>
    <button class="icon fav${fave?' on':''}" aria-pressed="${fave}" title="收藏 · F" aria-label="收藏 ${title}">${icon('heart')}</button>
    <span class="dur">${s.len<FPS?seconds(s.len):clock(s.len).slice(0,5)}</span>
    <button class="icon quick" aria-label="添加整段 ${title}" title="添加整个镜头">${icon('plus')}</button><div class="skim"></div></div>
   <div class="cardTitle"><span>${title}</span><b></b></div></article>`
 }).join('')
 $('gallery').scrollTop=0
 list('.card').forEach(el=>{
   const s=byId[el.dataset.id], img=el.querySelector('img'),marker=el.querySelector('.skim')
   el.onclick=e=>{
    if(e.target.closest('.fav'))favorite(s)
    else if(e.target.closest('.quick'))append({shot:s.id,start:0,end:s.len})
    else selectShot(s)
   }
   el.onkeydown=e=>{if(e.target===el&&e.key==='Enter')selectShot(s)}
   el.onpointermove=e=>{
    if(e.pointerType!=='mouse'||drag||e.target.closest('button'))return
    const r=el.getBoundingClientRect(),k=clamp((e.clientX-r.left)/r.width,0,1)
    const src=thumb(s,Math.min(6,Math.floor(k*7)))
    if(img.getAttribute('src')!==src)img.src=src
    marker.style.width=(100*k)+'%'
   }
   el.onpointerleave=()=>{img.src=thumb(s);marker.style.width='0'}
   el.ondragstart=e=>beginDrag(e,{shot:s.id})
   el.ondragend=endDrag
 })
 paintCounts()
}
function paintCounts(){
 const counts=new Map()
 for(const c of clips())counts.set(c.shot,1+(counts.get(c.shot)||0))
 list('.card').forEach(el=>{const n=counts.get(el.dataset.id);el.querySelector('b').textContent=n?'×'+n:''})
}
function favorite(s){
 const i=state.favorites.indexOf(s.id)
 if(i===-1)state.favorites.push(s.id);else state.favorites.splice(i,1)
 changed()
 if(favoriteOnly)renderGallery()
 else{
  const btn=document.querySelector('[data-id="'+s.id+'"] .fav')
  if(btn){btn.classList.toggle('on',i===-1);btn.setAttribute('aria-pressed',i===-1)}
 }
 toast(i===-1?'已收藏 · '+s.title:'已取消收藏')
}
$('source').onchange=$('query').oninput=renderGallery
$('faves').onclick=()=>{favoriteOnly=!favoriteOnly;renderGallery()}
$('order').onclick=()=>{sorted=!sorted;renderGallery()}
$('resetFilter').onclick=()=>{category='全部';favoriteOnly=false;$('query').value='';$('source').value='';renderGallery()}

function stopSequence(){
 sequence=false
 $('watch').innerHTML=icon('play')+'连播'
 if(current)$('monitorMode').textContent=edit<0?'素材':'片段 '+pad(edit+1)
}
function playVideo(){
 if($v.readyState<1){queuedPlay=true;return}
 if(frame<trim.start||frame>=trim.end-1)seek(trim.start)
 $v.play().catch(e=>{if(e.name!=='AbortError')toast('播放未能开始，请点击画面重试')})
}
function pause(){
 queuedPlay=false
 $v.pause()
}
function toggle(){
 if(!$v.paused||queuedPlay)pause()
 else playVideo()
}
function seek(pos){
 if(!current)return
 frame=clamp(Math.round(pos),0,current.len-1)
 startingFrame=frame
 if($v.readyState>=1)$v.currentTime=(current.base+frame+.08)/FPS
 showFrame()
}
function selectShot(s,index=-1,open=true,chain=false){
 if(!s)return
 pause()
 if(!chain)stopSequence()
 if(open)go('view')
 current=s;edit=index
 trim=index<0?{shot:s.id,start:0,end:s.len}:structuredClone(clips()[index])
 maskMode(false)
 const src=source[s.source]
 $('shotTitle').textContent=s.title
 $('shotTitle').title=src.name+' · '+s.title
 $('info').textContent=s.id
 $('duration').textContent=clock(s.len)
 $('monitorMode').textContent=chain?'连播 '+pad(index+1):(index<0?'素材':'片段 '+pad(index+1))
 $('loadError').hidden=true
 paintMasks()
 list('.card').forEach(el=>el.classList.toggle('current',el.dataset.id===s.id))
 list('.tile').forEach((el,i)=>{el.classList.toggle('current',i===edit);el.querySelector('.progress').style.width=0})
 if(edit>=0)$('roll').children[edit]?.scrollIntoView({block:'nearest',inline:'nearest'})
 $('frames').innerHTML=Array.from({length:14},(_,j)=>`<img draggable="false" alt="" src="${thumb(s,Math.floor(j/2))}">`).join('')
 const videoSrc='assets/'+s.source+'.mp4'
 frame=index<0?s.frames[s.cover]:trim.start
 startingFrame=frame
 if($v.getAttribute('src')!==videoSrc||$v.error){
   $v.poster=thumb(s)
   $v.src=videoSrc
   $v.load()
   queuedPlay=chain
 }else{
   seek(frame)
   if(chain)playVideo()
 }
 showRange();showFrame()
}
$v.onloadedmetadata=()=>{seek(startingFrame);if(queuedPlay){queuedPlay=false;playVideo()}}
$v.onerror=()=>{$('loadError').hidden=false;queuedPlay=false;stopSequence()}
function maskMode(on){
 if(on){pause();stopSequence()}
 drawing=on;pen=null
 $('monitor').classList.toggle('drawing',on)
 $('maskMode').setAttribute('aria-pressed',on)
 $('unmask').hidden=!on
 paintMasks()
}
function paintMasks(extra=null){
 const layer=$('maskLayer'),masks=trim?.masks||[]
 const w=Math.min($('screen').clientWidth,$('screen').clientHeight*9/16)
 layer.style.width=w+'px';layer.style.height=(w*16/9)+'px'
 $('aperture').style.width=layer.style.width
 $('aperture').style.height=layer.style.height
 $('crop').disabled=masks.length>0
 $('crop').value=trim?.framing||''
 $v.style.transform=({top:'scale(1.5)',middle:'translateY(-25%) scale(1.5)',bottom:'translateY(-50%) scale(1.5)',detail:'scale(2)'})[trim?.framing]||'none'
 layer.innerHTML=(extra?[...masks,extra]:masks).map(([x,y,a,b])=>
   '<div style="left:'+x/100+'%;top:'+y/100+'%;width:'+(a-x)/100+'%;height:'+(b-y)/100+'%"></div>').join('')
 $('unmask').disabled=masks.length===0
 $('maskMode').querySelector('span').textContent=drawing?'完成':('遮挡'+(masks.length?' '+masks.length:''))
}
new ResizeObserver(()=>paintMasks()).observe($('screen'))
function coords(e){
 const r=$('maskLayer').getBoundingClientRect()
 return [clamp(Math.round((e.clientX-r.left)/r.width*10000),0,10000),clamp(Math.round((e.clientY-r.top)/r.height*10000),0,10000)]
}
function rect(e){
 const [x,y]=coords(e)
 return [Math.min(pen[0],x),Math.min(pen[1],y),Math.max(pen[0],x),Math.max(pen[1],y)]
}
$('crop').onchange=()=>{
 pause();stopSequence()
 if($('crop').value)trim.framing=$('crop').value
 else delete trim.framing
 paintMasks()
}
$('maskMode').onclick=()=>maskMode(!drawing)
$('unmask').onclick=()=>{if(trim.masks?.length)trim.masks.pop();if(!trim.masks?.length)delete trim.masks;paintMasks()}
$('maskLayer').onpointerdown=e=>{
 if(!drawing||e.button!==0)return
 if((trim.masks?.length||0)>=6){toast('每个片段最多 6 个遮挡框');return}
 pause();pen=coords(e);$('maskLayer').setPointerCapture(e.pointerId)
}
$('maskLayer').onpointermove=e=>{if(pen)paintMasks(rect(e))}
$('maskLayer').onpointerup=e=>{
 if(!pen)return
 const box=rect(e)
 if(box[2]-box[0]>=80&&box[3]-box[1]>=80){trim.masks=[...(trim.masks||[]),box]}
 else toast('请拖出稍大一点的区域')
 pen=null;paintMasks()
}
$('maskLayer').onpointercancel=()=>{pen=null;paintMasks()}
function showFrame(){
 $('position').textContent=clock(frame)
 $('needle').style.left=(frame/current.len)*100+'%'
 if(edit>=0){
  const active=$('roll').children[edit]
  if(active)active.querySelector('.progress').style.width=100*clamp((frame-trim.start)/span(trim),0,1)+'%'
 }
}
function showRange(){
 const l=trim.start/current.len,r=1-trim.end/current.len
 const bar=$('selection')
 bar.style.left=(l*100)+'%';bar.style.right=(r*100)+'%'
 bar.style.setProperty('--pre',(l*$('strip').clientWidth+0.1)+'px')
 bar.style.setProperty('--post',(r*$('strip').clientWidth+0.1)+'px')
 $('bounds').textContent=clock(trim.start)+'  –  '+clock(trim.end)
 $('clipNote').textContent=edit<0?'镜头内时间 · 25 fps':'调整后点「应用」'
 $('insert').innerHTML=icon(edit<0?'plus':'check')+(edit<0?'加入':'应用')+' · '+seconds(span(trim))
}
new ResizeObserver(()=>{if(current)showRange()}).observe($('strip'))
let tickId
function tick(){
 if($v.paused||$v.ended)return
 if(!$v.seeking&&$v.readyState>=2){
  const pos=Math.floor($v.currentTime*FPS+.005)-current.base
  if(pos>=trim.end){finish();return}
  if(pos>=0&&pos!==frame){frame=pos;showFrame()}
 }
 tickId=requestAnimationFrame(tick)
}
function finish(){
 if(sequence&&edit+1<clips().length){
    const i=edit+1;selectShot(byId[clips()[i].shot],i,false,true)
 }else if(looping&&!sequence){
    seek(trim.start);playVideo()
 }else{
    pause();seek(trim.end-1)
    if(sequence){stopSequence();toast('已播完时间线')}
 }
}
$v.onplay=()=>{$('play').innerHTML=icon('pause');$('play').ariaLabel='暂停';cancelAnimationFrame(tickId);tickId=requestAnimationFrame(tick)}
$v.onpause=()=>{$('play').innerHTML=icon('play');$('play').ariaLabel='播放';cancelAnimationFrame(tickId)}
$v.onended=()=>{if(!$v.seeking)finish()}
$('screen').onclick=e=>{if(!drawing&&!e.target.closest('button')){if($v.error)selectShot(current,edit);else toggle()}}
$('play').onclick=toggle
$('loop').onclick=()=>{looping=!looping;$('loop').setAttribute('aria-pressed',looping)}
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():$('screen').requestFullscreen().catch(()=>toast('全屏不可用'))
$('audio').onclick=()=>{$v.muted=!$v.muted;$('audio').innerHTML=icon($v.muted?'mute':'sound');$('audio').ariaLabel=($v.muted?'开启':'关闭')+'预览原声'}
function next(step){
 if(edit>=0){
    const i=(edit+step+clips().length)%clips().length
    selectShot(byId[clips()[i].shot],i)
 }else if(visible.length){
    const j=visible.indexOf(current)
    const s=visible[j<0?0:(j+step+visible.length)%visible.length]
    selectShot(s);document.querySelector('[data-id="'+s.id+'"]')?.scrollIntoView({block:'nearest'})
 }
}
$('prev').onclick=()=>next(-1)
$('next').onclick=()=>next(1)
function step(d){pause();stopSequence();seek(frame+d)}
$('stepL').onclick=()=>step(-1);$('stepR').onclick=()=>step(1)
function markIn(){pause();stopSequence();trim.start=Math.min(frame,trim.end-5);seek(trim.start);showRange()}
function markOut(){pause();stopSequence();trim.end=Math.max(frame+1,trim.start+5);seek(trim.end-1);showRange()}
$('in').onclick=markIn;$('out').onclick=markOut
$('reset').onclick=()=>{pause();stopSequence();trim={...trim,start:0,end:current.len};seek(0);showRange()}
let pointer
$('strip').onpointerdown=e=>{
 if(e.button!==0)return
 pause();stopSequence()
 const box=$('strip').getBoundingClientRect()
 const kind=e.target.id==='handleL'?'left':e.target.id==='handleR'?'right':e.target.id==='selection'?'pan':'seek'
 pointer={box,kind,x:e.clientX,lo:trim.start,hi:trim.end,moved:false}
 $('strip').setPointerCapture(e.pointerId)
 if(kind==='seek')scrub(e)
}
function scrub(e){
 if(!pointer)return
 const {box,lo,hi,x,kind}=pointer
 const now=clamp(Math.round((e.clientX-box.left)*current.len/box.width),0,current.len)
 const delta=Math.round((e.clientX-x)*current.len/box.width)
 if(Math.abs(e.clientX-x)>3)pointer.moved=true
 if(kind==='left'){trim.start=clamp(now,0,hi-5);seek(trim.start)}
 else if(kind==='right'){trim.end=clamp(now,lo+5,current.len);seek(trim.end-1)}
 else if(kind==='pan'&&pointer.moved&&hi-lo<current.len){
    trim.start=clamp(lo+delta,0,current.len-(hi-lo));trim.end=trim.start+hi-lo;seek(trim.start)
 }else seek(now)
 showRange()
}
$('strip').onpointermove=scrub
$('strip').onpointerup=e=>{scrub(e);pointer=null}
$('strip').onpointercancel=()=>{pointer=null}
function append(c,at=clips().length){
 const out=clips().slice();out.splice(at,0,{...c})
 if(changeTimeline(out)){
    $('roll').children[at]?.scrollIntoView({block:'nearest',inline:'nearest'})
    toast('已加入第 '+(at+1)+' 段 · '+seconds(span(c)))
 }
}
$('insert').onclick=()=>{
 maskMode(false)
 if(edit<0){append(structuredClone(trim));return}
 const data=clips().slice();data[edit]=structuredClone(trim)
 if(changeTimeline(data,edit))toast('已更新第 '+(edit+1)+' 段')
}
function remove(i){if(i>=0){const out=clips().slice();out.splice(i,1);changeTimeline(out);toast('已移除，可撤销')}}
function move(i,j){
 if(i===j||j<0||j>=clips().length)return
 const out=clips().slice()
 out.splice(j,0,out.splice(i,1)[0])
 changeTimeline(out,j)
}
function renderRoll(){
 $('total').innerHTML=clips().length+' 段<b>'+clock(sum(clips()))+'</b>'
 $('undo').disabled=!prevStack.length;$('redo').disabled=!nextStack.length
 $('watch').disabled=$('clear').disabled=$('roll').hidden=!clips().length
 $('emptyRoll').hidden=!!clips().length
 $('roll').innerHTML=clips().map((c,i)=>{
   const s=byId[c.shot],j=clamp(Math.floor((c.start+c.end)/2/s.len*7),0,6)
   const name=escapeText(source[s.source].name+' · '+s.title)
   return `<article tabindex="0" draggable="true" role="button" class="tile" data-i="${i}" title="${name} · 点击调整" aria-label="编辑第 ${i+1} 段 ${name}">
     <img src="${thumb(s,j)}" alt=""><div class="fog"></div><b>${pad(i+1)}</b><small>${seconds(span(c))}${c.masks?.length?' · 已遮挡':''}</small>
     <div class="tileOps"><button class="icon" data-op="left" title="前移" aria-label="前移" ${!i?'disabled':''}>${icon('left')}</button><button class="icon" data-op="right" title="后移" aria-label="后移" ${i===clips().length-1?'disabled':''}>${icon('right')}</button><button class="icon" data-op="remove" title="移除" aria-label="移除">${icon('x')}</button></div><div class="progress"></div></article>`
 }).join('')
 list('.tile').forEach((el,i)=>{
    el.onclick=e=>{
      const op=e.target.closest('button')?.dataset.op
      if(op==='remove')remove(i)
      else if(op)move(i,i+(op==='left'?-1:1))
      else selectShot(byId[clips()[i].shot],i)
    }
    el.onkeydown=e=>{if(e.key==='Enter'&&e.target===el)el.click()}
    el.ondragstart=e=>beginDrag(e,{index:i})
    el.ondragend=endDrag
 })
}
function beginDrag(e,data){
 drag=data;e.dataTransfer.setData('text/plain',JSON.stringify(data))
 e.dataTransfer.effectAllowed=data.shot?'copy':'move'
}
function endDrag(){
 drag=null;$('timeline').classList.remove('drag')
 list('.tile').forEach(el=>el.classList.remove('after','before'))
}
function dropIndex(e){
 const el=e.target.closest('.tile')
 if(!el)return clips().length
 const r=el.getBoundingClientRect()
 const after=e.clientX>r.x+r.width/2
 el.classList.add(after?'after':'before')
 return Number(el.dataset.i)+(after?1:0)
}
$('timeline').ondragover=e=>{
 if(!drag)return
 e.preventDefault();$('timeline').classList.add('drag')
 list('.tile').forEach(el=>el.classList.remove('after','before'));dropIndex(e)
 const r=$('roll').getBoundingClientRect()
 if(e.clientX>r.right-35)$('roll').scrollLeft+=20
 else if(e.clientX<r.left+35)$('roll').scrollLeft-=20
}
$('timeline').ondrop=e=>{
 if(!drag)return
 e.preventDefault()
 const at=dropIndex(e),d=drag;endDrag()
 if(d.shot)append({shot:d.shot,start:0,end:byId[d.shot].len},at)
 else move(d.index,at-(d.index<at?1:0))
}
$('watch').onclick=()=>{
 if(sequence){pause();stopSequence();return}
 if(!clips().length)return
 sequence=true;go('view');$('watch').innerHTML=icon('pause')+'停止'
 selectShot(byId[clips()[0].shot],0,false,true)
}

function openPanel(kind,title,html){
 pause();stopSequence()
 modal=kind;$('dialogTitle').textContent=title
 panel.innerHTML=html+'<div id="warning" class="notice" role="alert"></div>'
 if(!dlg.open)dlg.showModal()
}
function warn(e){
 const text=e.message||String(e)
 if(dlg.open)$('warning').textContent=text
 else toast(text)
}
$('dismiss').onclick=()=>dlg.close()
dlg.onclick=e=>{if(e.target===dlg&&e.clientX<dlg.getBoundingClientRect().left)dlg.close()}
dlg.onclose=()=>{modal='';panel.replaceChildren()}
function create(data){
 if(state.projects.length>=40)return warn('草稿最多 40 份，请先导出并移除不再需要的草稿。')
 const id=uid()
 state.projects.push({id,name:data.name,clips:structuredClone(data.clips)})
 state.active=id;changed();dlg.close();setProject()
 go('browse')
}
function naming(isNew){
 openPanel('name',isNew?'新建草稿':'重命名草稿',`<form id="nameForm"><input id="inputName" aria-label="草稿名称" type="text" maxlength="40" value="${escapeText(isNew?'新剪辑 '+(state.projects.length+1):project().name)}"><div class="actions"><div class="spacer"></div><button class="primary">${isNew?'创建':'保存'}</button></div></form>`)
 $('inputName').select()
 $('nameForm').onsubmit=e=>{
   e.preventDefault()
   const name=$('inputName').value.trim()
   if(!name||/[\x00-\x1f]/.test(name))return warn('请填写草稿名称')
   if(isNew)create({name,clips:[]})
   else{project().name=name;$('currentName').textContent=name;$('currentName').title=name;changed();dlg.close()}
 }
}
$('rename').onclick=()=>naming(false)
function projects(){
 openPanel('projects','本地草稿',`
  <div class="scroll">${state.projects.map((p,i)=>`<div class="row"><button class="name${p.id===state.active?' active':''}" data-open="${i}">${escapeText(p.name)}</button><small>${p.clips.length} 段</small><button class="icon" data-copy="${i}" aria-label="复制草稿" title="复制草稿">${icon('copy')}</button><button class="icon" data-del="${i}" title="移除草稿" aria-label="移除草稿" ${state.projects.length<=1?'disabled':''}>${icon('trash')}</button></div>`).join('')}</div>
  <div class="actions"><button class="primary" id="new">${icon('plus')}新建草稿</button><button id="load">导入 JSON</button><button id="rename2">重命名</button></div>
  <hr><h3>从示例新建</h3><p>取当前素材库前六个镜头的中间部分，每段最多两秒。</p>${examples.map((p,i)=>`<div class="row"><div>${escapeText(p.name)}<small>${p.clips.length} 段 · ${seconds(sum(p.clips))}</small></div><button data-template="${i}">使用示例</button></div>`).join('')}
  <div class="actions"><button id="help2">快捷键与使用说明</button></div>`)
 $('new').onclick=()=>naming(true);$('rename2').onclick=()=>naming(false)
 $('load').onclick=()=>$('upload').click()
 $('help2').onclick=help
 list('[data-open]').forEach(btn=>btn.onclick=()=>{state.active=state.projects[btn.dataset.open].id;changed();dlg.close();setProject()})
 list('[data-template]').forEach(btn=>btn.onclick=()=>create(examples[btn.dataset.template]))
 list('[data-copy]').forEach(btn=>btn.onclick=()=>{const p=state.projects[btn.dataset.copy];create({...p,name:p.name.slice(0,35)+' 副本'})})
 list('[data-del]').forEach(btn=>btn.onclick=()=>{
   const i=Number(btn.dataset.del),p=state.projects[i]
   openPanel('delete','移除草稿',`<p>确定移除「${escapeText(p.name)}」吗？草稿中的剪辑将被移除。原片和已导出的文件都会保留。</p><div class="actions"><button id="back">返回</button><div class="spacer"></div><button id="removeProject">确认移除</button></div>`)
   $('back').onclick=projects
   $('removeProject').onclick=()=>{state.projects.splice(i,1);if(state.active===p.id)state.active=state.projects[0].id;changed();setProject();projects()}
 })
}
$('projects').onclick=projects
function validMasks(masks){
 return masks===undefined||(Array.isArray(masks)&&masks.length<=6&&masks.every(b=>Array.isArray(b)&&b.length===4&&
  b.every(v=>Number.isInteger(v)&&v>=0&&v<=10000)&&b[0]<b[2]&&b[1]<b[3]))
}
$('upload').onchange=async e=>{
 try{
  const file=e.target.files[0];e.target.value=''
  if(!file||file.size>128000)throw Error('请选择剪辑台导出的 JSON 文件')
  const d=JSON.parse(await file.text())
  if(d.format!=='clip-desk-1'||d.library!==state.library||d.fps!==FPS||typeof d.name!=='string'||!d.name.trim()||d.name.length>40||/[\x00-\x1f]/.test(d.name)||
    !Array.isArray(d.clips)||d.clips.length>80||d.clips.some(c=>!Object.hasOwn(byId,c.shot)||
     typeof c.shot!=='string'||!Number.isInteger(c.start)||!Number.isInteger(c.end)||c.start<0||
     span(c)<5||c.end>byId[c.shot].len||!validMasks(c.masks)||![undefined,'top','middle','bottom','detail'].includes(c.framing))||sum(d.clips)>22500)throw Error('请导入同一工作目录生成的有效草稿。当前内容没有变动。')
  create({name:d.name,clips:d.clips.map(({shot,start,end,masks,framing})=>({shot,start,end,...(masks?.length?{masks}:{}),...(framing?{framing}:{})}))})
 }catch(e){warn(e instanceof SyntaxError||e instanceof TypeError?'无法读取这份草稿。请选择剪辑台导出的 JSON。':e)}
}
function help(){
 openPanel('help','快捷键与使用说明',`<p>当前有 ${Object.keys(source).length} 个来源、${shots.length} 个镜头。滑过缩略图浏览，点 ＋ 加整段。点选镜头后拖动胶片条两端，选好范围再点「加入」。</p>
 <div class="helpGrid">${[['/','搜索镜头'],['空格','播放或暂停当前选区'],['←　→','逐帧移动，按住 Shift 每次 1 秒'],['I　O','设置入点和出点，包含当前帧'],['F　M','收藏镜头、切换预览声音'],['Enter','加入选区或应用片段调整'],['Delete','移除选中的时间线片段'],['Ctrl Z　Ctrl Y','撤销、重做时间线操作']].map(([k,v])=>`<span><kbd>${k}</kbd></span><div>${v}</div>`).join('')}</div>
 <p>时间码为分、秒和百分之一秒，按 25 帧/秒对齐。选区出点显示下一帧的开始时间。预览在当前光标处起播，连播从第一段开始。</p><p>点顶栏草稿名切换或新建。每份最多 80 段、15 分钟。已加入的片段和收藏自动保存，未点「加入」或「应用」的选区只用于预览。</p><p>「原画面」菜单可放大局部。先取景再遮挡，已有遮挡时须先撤回，避免错位。点「遮挡」在预览上拖动，最多 6 个固定黑框。点「完成」后再加入或应用。框覆盖整个片段，物体移动时可分段设置。缩略图仍为原始画面。</p><p>成片按 9∶16 导出，横屏或方形视频会自动补黑边。镜头标题将写入视频章节，清单保留来源文件名，分享前请检查这些信息和画面、声音。</p>`)
}
$('help').onclick=help
function download(blob,name){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download=name;a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),20000)
}
function fileName(){return project().name.replace(/[\\/:*?"<>|]/g,'_')}
function exportPanel(skip=false){
 if(job.state==='busy'){progress();return}
 if(skip!==true&&((edit>=0&&JSON.stringify(trim)!==JSON.stringify(clips()[edit]))||
    (edit<0&&(trim.masks?.length||trim.framing)&&!clips().some(c=>JSON.stringify(c)===JSON.stringify(trim))))){
   openPanel('apply','还有未保存的调整','<p>预览区的调整还未写入时间线。导出只使用时间线中保存的片段与遮挡。</p><div class="actions"><button id="originalEdit">仅导出已保存片段</button><button id="applyEdit" class="primary">'+(edit<0?'加入':'应用')+'并继续</button></div>')
   $('originalEdit').onclick=()=>exportPanel(true)
   $('applyEdit').onclick=()=>{const before=mutation;$('insert').click();if(mutation>before)exportPanel(true);else warn('当前时间线已达到上限，请缩短后再试。')}
   return
 }
 const p=project(),lost=p.clips.some(c=>!source[byId[c.shot].source].online)
 openPanel('export','导出成片',`<p>${escapeText(p.name)} · ${p.clips.length} 段 · ${clock(sum(p.clips))}</p>
 <label class="choice"><input type="radio" name="mode" id="hd" ${lost?'disabled':'checked'}><span>高清竖版　1080 × 1920<small>${lost?'部分工作副本已移动或改动':'从原视频工作副本导出，H.264 · 25 fps · SDR'}</small></span></label>
 <label class="choice"><input type="radio" name="mode" id="proxy" ${lost?'checked':''}><span>快速预览　432 × 768<small>用本地预览文件确认节奏</small></span></label>
 <label class="sound"><input type="checkbox" id="withSound">保留原声（无声片段补静音）</label>
 <p>每次单独保存 MP4、草稿和镜头清单。章节含镜头标题，清单含文件名。遮挡位置固定，分享前请检查成片。</p>
 <div class="actions"><button id="json">草稿 JSON</button><button id="csv">清单 CSV</button><div class="spacer"></div><button class="primary" id="start" ${p.clips.length?'':'disabled'}>开始导出</button></div>${p.clips.length?'':'<p>先将镜头加入时间线再导出视频。</p>'}`)
 $('json').onclick=()=>download(new Blob([JSON.stringify({format:'clip-desk-1',library:state.library,fps:FPS,name:p.name,clips:p.clips},null,2)],{type:'application/json'}),fileName()+'.json')
 $('csv').onclick=async()=>{
   try{
    const r=await fetch('api/csv',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)})
    if(!r.ok)throw Error('导出失败')
    download(await r.blob(),fileName()+'.csv')
   }catch(e){warn(e)}
 }
 $('start').onclick=async()=>{
  $('start').disabled=true
  try{job=await call('api/export',{project:p,mode:$('hd').checked?'hd':'proxy',sound:$('withSound').checked});progress();poll()}
  catch(e){warn(e);if($('start'))$('start').disabled=false}
 }
}
$('export').onclick=exportPanel
function progress(){
 openPanel('progress','正在导出',`<p>${escapeText(job.name)}</p><div class="progressBox"><div id="bar"></div></div><p id="details"></p>
 <div class="actions"><button id="cancelJob">取消导出</button><div class="spacer"></div><button id="keepEditing" class="primary">继续选片</button></div>`)
 $('cancelJob').onclick=()=>call('api/cancel',{}).catch(warn)
 $('keepEditing').onclick=()=>dlg.close()
 updateBar()
}
function updateBar(){
 if(!state)return
 const exporting=job.state==='busy'
 $('export').querySelector('span').textContent=exporting?'导出 '+job.percent+'%':'导出成片'
 if(exporting&&$('bar')){$('bar').style.width=job.percent+'%';$('details').textContent=job.details}
}
async function poll(){
 clearTimeout(jobTimer)
 try{
   job=await call('api/job')
   updateBar()
   if(job.state==='busy')jobTimer=setTimeout(poll,400)
   else if(job.state==='ok'){
     if(modal==='progress')movie(job.key,'已保存成片')
     else toast('导出完成 · 可在「导出记录」中查看')
   }else if(job.state==='error'){
     openPanel('error','导出未完成','<p>'+escapeText(job.details)+'</p><button id="retry">重新选择</button>')
     $('retry').onclick=exportPanel
   }else{if(modal==='progress')dlg.close();toast('已取消导出')}
 }catch(e){warn(e);jobTimer=setTimeout(poll,3000)}
}
function folder(key){call('api/folder',{key}).catch(warn)}
function movie(key,title){
 openPanel('movie',title,`<video class="complete" playsinline controls src="movie/${key}" preload="metadata"></video>
  <p>已存入工作目录的 exports/${key}，附带草稿和镜头清单。</p>
  <div class="actions"><button id="where" class="primary">打开文件夹</button><button id="recover">作为新草稿</button><a class="action" download href="download/${key}">另存 MP4</a></div>`)
 $('where').onclick=()=>folder(key)
 $('recover').onclick=()=>call('project/'+key).then(create).catch(warn)
}
$('history').onclick=async()=>{
 try{
  const items=await call('api/history')
  openPanel('history','导出记录',items.map(d=>`<div class="row"><div>${escapeText(d.name)}<small>${d.key.slice(4,6)}/${d.key.slice(6,8)}　${d.key.slice(9,11)}:${d.key.slice(11,13)}　${(d.size/1e6).toFixed(1)} MB</small></div><button data-movie="${d.key}">查看</button><button class="icon" data-folder="${d.key}" title="打开所在文件夹" aria-label="打开所在文件夹">${icon('folder')}</button></div>`).join('')||'<p>还没有导出过成片。</p>')
  list('[data-movie]').forEach(b=>b.onclick=()=>movie(b.dataset.movie,'成片预览'))
  list('[data-folder]').forEach(b=>b.onclick=()=>folder(b.dataset.folder))
 }catch(e){warn(e)}
}

document.addEventListener('keydown',e=>{
 if(dlg.open||!current||e.isComposing||e.altKey)return
 if(e.target.matches('input,select,textarea')){
  if(e.key==='Escape'&&e.target===$('query')){$('query').value='';renderGallery();e.target.blur()}
  return
 }
 const k=e.key.toLowerCase()
 if(e.ctrlKey||e.metaKey){
   if(k==='z'||k==='y'){e.preventDefault();undo(k==='y'||e.shiftKey)}
   return
 }
 if(k==='enter'&&e.target.closest('button,[tabindex="0"]'))return
 const action={' ':toggle,'/':()=>$('query').focus(),arrowleft:()=>step(e.shiftKey?-25:-1),arrowright:()=>step(e.shiftKey?25:1),
   i:markIn,o:markOut,f:()=>favorite(current),m:()=>$('audio').click(),enter:()=>$('insert').click(),
   delete:()=>remove(edit),escape:()=>{pause();stopSequence()},'?':help}[k]
 if(typeof action==='function'){e.preventDefault();action()}
})
async function boot(){
 const data=await call('api/boot')
 state=data.state;examples=data.examples;job=data.job
 for(const s of data.sources){
  source[s.id]=s
  $('source').add(new Option(s.name+' · '+s.shots.length,s.id))
  for(const shot of s.shots){
    const tags=[s.shape,s.audio?'有声':'无声']
    const item={...shot,tags,source:s.id,len:shot.length,
      index:[s.name,shot.title,shot.id,...tags].join(' ').toLowerCase()}
    shots.push(item);byId[item.id]=item
  }
 }
 for(const tag of ['全部',...new Set(shots.flatMap(s=>s.tags))]){
  const btn=document.createElement('button');btn.textContent=tag
  btn.onclick=()=>{category=tag;renderGallery()};$('tags').append(btn)
 }
 setProject()
 message(state.revision?'已保存':'本地草稿')
 if(data.notice)toast(data.notice)
 if(job.state==='busy')poll()
}
boot().catch(e=>{message('启动未完成',true);$('empty').hidden=false;$('empty').textContent='请重新打开剪辑台。'+e.message;console.error(e)})
