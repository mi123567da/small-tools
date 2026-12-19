(() => {
  'use strict'
  const $=id=>document.getElementById(id)
  const icon=(name,solid=false)=>'<svg aria-hidden="true" class="i'+(solid?' solid':'')+'"><use href="#'+name+'"/></svg>'
  const pad=n=>String(n).padStart(2,'0')
  const stamp=s=>pad(Math.floor(s/60))+':'+pad(Math.floor(s%60))
  const {levels,stops,HZ,Game}=Rail
  const view=Valley.create($('motion'),$('landscape'))
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  const sound=(()=>{
    let ac,bus,enabled=true
    function unlock(){
      if(!enabled)return
      try{
        if(!ac){
          ac=new AudioContext();bus=ac.createGain();bus.gain.value=.45;bus.connect(ac.destination)
        }
        if(ac.state==='suspended')ac.resume().catch(()=>{})
      }catch{}
    }
    function note(freq,wait,duration,kind='sine',volume=.17,bend=1){
      if(!enabled||!ac||!bus)return
      const osc=ac.createOscillator(),env=ac.createGain(),start=ac.currentTime+wait
      osc.type=kind
      osc.frequency.setValueAtTime(freq,start)
      osc.frequency.exponentialRampToValueAtTime(freq*bend,start+duration)
      env.gain.setValueAtTime(.0001,start)
      env.gain.exponentialRampToValueAtTime(volume,start+Math.min(.013,duration/4))
      env.gain.exponentialRampToValueAtTime(.0001,start+duration)
      osc.connect(env);env.connect(bus);osc.start(start);osc.stop(start+duration+.01)
    }
    function cue(name){
      if(!enabled||!ac)return
      switch(name){
        case 'flip': note(790,0,.075,'triangle',.26,.3);note(285,.065,.12,'triangle',.27,.48);break
        case 'start': case 'spawn':
          for(const f of [494,622]){
            note(f*.9,0,.49,'sine',.105,1.18);note(f,.15,.72,'sine',.082,.98)
          }
          break
        case 'arrival':note(880,0,.43);note(1175,.13,.5);break
        case 'win':[587,740,880,1175,1480].forEach((f,i)=>note(f,.29+i*.12,.78));break
        case 'lost':note(293,0,.59,'triangle',.19,.66);note(220,.21,.74,'triangle',.26,.54);break
        case 'pass':note(126,0,.09,'triangle',.1,.63);note(145,.12,.075,'triangle',.1,.71);break
        case 'pause':note(440,0,.2,'sine',.12,.66);break
        default:note(570,0,.21,'sine',.14,1.13)
      }
    }
    return {unlock,cue,set(v){enabled=v;if(bus)bus.gain.value=v?.45:0}}
  })()
  const KEY='snowvalley.switchyard.v1'
  let saveOk=true
  function readSave(){
    let raw
    try{raw=JSON.parse(localStorage.getItem(KEY)||'{}')}catch(e){if(e.name!=='SyntaxError')saveOk=false}
    const best=levels.map((l,i)=>{
      const v=raw?.best?.[i]
      return Number.isSafeInteger(v)&&v>=l.par?v:null
    })
    const first=best.indexOf(null)
    if(first>=0)best.fill(null,first)
    const limit=first>=0?first:levels.length-1
    return {audio:raw?.audio!==false,best,index:Number.isInteger(raw?.index)?Math.max(0,Math.min(raw.index,limit)):limit}
  }
  const save=readSave()
  function unlocked(){
    const first=save.best.indexOf(null);return first===-1?levels.length-1:first
  }
  function persist(){
    try{
      const disk=readSave()
      for(let i=0;i<levels.length;i++)if(disk.best[i]!==null)save.best[i]=Math.min(disk.best[i],save.best[i]??Infinity)
      localStorage.setItem(KEY,JSON.stringify(save)); saveOk=true
    }catch{saveOk=false}
  }
  const panel=$('panel'),strip=$('strip'),speeds=[1,2,.5], pointButtons={}
  let g,rate=0,bank=0,last=0,hover=null,focus=null,hintOff=false,resultTimer=0,noticeTimer=0
  let lastSecond=-1,lastDeparted=-1,stopAutoUntil=0,dirty=true,lastDraw=0,displayJobs=[]
  function speak(s){$('announcer').textContent=s}
  function notice(s,ms=0){
    clearTimeout(noticeTimer)
    $('notice').textContent=s
    $('notice').hidden=!s
    if(ms)noticeTimer=setTimeout(()=>notice(g.phase==='paused'?'已暂停 · 仍可切换道岔':''),ms)
  }
  function audioStatus(){
    sound.set(save.audio)
    $('audio').innerHTML=icon(save.audio?'audible':'mute')
    $('audio').title=save.audio?'关闭音效 (M)':'开启音效 (M)'
    $('audio').setAttribute('aria-label','音效')
    $('audio').setAttribute('aria-pressed',String(save.audio))
  }
  function toggleAudio(){
    save.audio=!save.audio;audioStatus();persist()
    if(save.audio){sound.unlock();sound.cue('tick')}
  }
  function screenStatus(){
    const full=!!document.fullscreenElement
    $('full').hidden=!document.fullscreenEnabled
    $('full').innerHTML=icon(full?'shrink':'expand')
    $('full').title=full?'退出全屏':'全屏'
    $('full').setAttribute('aria-label',$('full').title)
  }
  function gear(){
    $('speed').textContent=speeds[rate]+'×'
    $('speed').setAttribute('aria-label','切换速度，当前 '+speeds[rate]+' 倍')
  }
  function switchLabel(n){
    const title=n.id+' 号道岔，当前走'+(n.state?'下':'上')+'方，点击切换'
    pointButtons[n.id].setAttribute('aria-label',title)
    const pocket=$('pocket'+n.id)
    pocket.setAttribute('aria-label',title)
    pocket.innerHTML=n.id+' <span>'+(n.state?'↘':'↗')+'</span>'
  }
  function buildPoints(){
    $('points').replaceChildren();$('pocket').replaceChildren()
    for(const n of g.switches){
      const el=document.createElement('button')
      el.type='button';el.className='switch'; el.dataset.id=n.id
      el.style.left=n.x/14.4+'%';el.style.top=(n.y-36)/7.2+'%'
      el.onpointerenter=()=>{hover=n.id;dirty=true}
      el.onpointerleave=()=>{hover=null;dirty=true}
      el.onfocus=()=>{focus=el.matches(':focus-visible')?n.id:null;dirty=true}
      el.onblur=()=>{focus=null;dirty=true}
      el.onclick=()=>g.flip(n.id)
      $('points').append(el)
      const pocket=document.createElement('button')
      pocket.id='pocket'+n.id;pocket.className='control';pocket.onclick=el.onclick
      $('pocket').append(pocket)
      pointButtons[n.id]=el;switchLabel(n)
    }
  }
  function buildQueue(){
    strip.replaceChildren()
    displayJobs=g.trains.map((tr,i)=>{
      const dest=stops[tr.to],el=document.createElement('div')
      if(i){
        const sep=document.createElement('span')
        sep.className='arrow';sep.textContent=tr.spawn===g.trains[i-1].spawn?'＋':'›'
        sep.setAttribute('aria-hidden','true');strip.append(sep)
      }
      el.className='job'
      el.style.setProperty('--ink',dest.ink)
      const side=tr.from==='T'?'上':tr.from==='U'?'下':''
      el.innerHTML=(side?'<span class="entry">'+side+'</span>':'')+icon(dest.icon,true)+dest.name+'<small></small>'
      el.title=(side?side+'路 · ':'')+dest.name+' · 第 '+tr.at+' 秒发车'
      strip.append(el)
      return {el,small:el.lastChild}
    })
    strip.scrollLeft=0;lastDeparted=-1;stopAutoUntil=0
  }
  function watch(){
    const arrivals=[]
    for(const tr of g.trains){
      if(tr.state==='home')continue
      let edge=tr.path.at(-1),left=edge.len-tr.d+Math.max(0,tr.at-g.time)*g.level.speed
      while(edge.b.outs.length===1){edge=edge.b.outs[0];left+=edge.len}
      if(edge.b.outs.length===2)arrivals.push({id:edge.to,left,dest:stops[tr.to]})
    }
    const next=arrivals.sort((a,b)=>a.left-b.left).slice(0,2)
    if(next.length===2&&(next[0].id===next[1].id||next[1].left-next[0].left>g.level.speed*2))next.pop()
    $('watch').innerHTML=next.map(p=>'<span>'+p.id+' 号岔 <b style="color:'+p.dest.ink+'">'+icon(p.dest.icon,true)+p.dest.name+'</b></span>').join('')||'等待列车进站'
  }
  function queueStatus(force=false){
    const sec=Math.floor(g.time)
    if(!force&&sec===lastSecond)return
    lastSecond=sec;watch()
    const time=stamp(sec)
    $('meters').querySelector('time').textContent=time
    let next=g.trains.length
    g.trains.forEach((tr,i)=>{
      const {el,small}=displayJobs[i]
      el.dataset.state=tr.state
      const queued=tr.state==='queue'
      if(queued&&i<next)next=i
      small.textContent=queued?Math.max(1,Math.ceil(tr.at-g.time))+' 秒':tr.state==='home'?'到站':g.phase==='ready'?'待发':'在途'
    })
    if(next===lastDeparted)return
    lastDeparted=next
    $('pending').textContent=g.trains.length>5?'· 共 '+g.trains.length+' 列':''
    if(performance.now()<stopAutoUntil)return
    let idx=Math.max(0,next-1)
    if(idx>0&&g.trains[idx-1].spawn===g.trains[idx].spawn)idx--
    const source=displayJobs[idx].el
    if(strip.scrollWidth>strip.clientWidth){
      const dx=source.getBoundingClientRect().left-strip.getBoundingClientRect().left
      strip.scrollLeft=Math.max(0,strip.scrollLeft+dx-2)
    }
    fadeQueue()
  }
  function fadeQueue(){strip.classList.toggle('more',strip.scrollLeft+strip.clientWidth<strip.scrollWidth-4)}
  function hint(){
    const show=!g.done&&!hintOff&&(g.phase==='ready'||g.phase==='paused'||g.level.index===0)
    $('tip').hidden=!show
    if(!show)return
    let text=g.level.hint
    if(g.level.index===0){
      const ahead=g.trains.find(tr=>tr.path.length===1)
      if(!ahead){$('tip').hidden=true;return}
      const dest=stops[ahead.to],aligned=g.nodes['1'].exit[g.nodes['1'].state]===ahead.to
      const name='<b style="color:'+dest.ink+'">'+dest.name+'</b>'
      if(g.phase==='ready'){
        text=aligned?'已接通 '+name+'，点击右下角的 <b>发车</b>。':'点击 <b>1 号道岔</b>，把第一列车送往 '+name+'。'
      }else if(!aligned){
        text='现在切换 <b>1 号道岔</b>，让第 '+(ahead.i+1)+' 列车开往 '+name+'。'
      }else{
        text='已接通 '+name+(ahead.i===2?'，等待最后一列车到站。':'，等车头过岔后再切换。')
      }
    }
    $('hintText').innerHTML=text
  }
  function status(){
    $('number').textContent='第 '+pad(g.level.index+1)+' 关'
    $('levelName').textContent=g.level.name
    $('total').textContent=g.trains.length
    $('count').textContent=g.arrived
    $('moves').textContent=g.moves
    $('meters').hidden=g.phase==='ready'&&!g.moves
    $('go').innerHTML=icon(g.active?'pause':'play')+'<span>'+(g.active?'暂停':g.phase==='paused'?'继续':g.done?'结果':'发车')+'</span>'
    $('go').classList.toggle('running',g.active)
    $('go').title=$('go').innerText+' (空格)'
    for(const n of g.switches)pointButtons[n.id].disabled=$('pocket'+n.id).disabled=g.done
    queueStatus(true);hint();dirty=true
  }
  function event(name,payload){
    dirty=true
    sound.cue(name)
    if(name==='flip'){
      payload.pulse=view.clock;switchLabel(payload)
      $('meters').hidden=false;$('moves').textContent=g.moves
      hint();return
    }
    if(name==='spawn'){queueStatus(true);return}
    if(name==='pass'){watch();if(!g.level.index)hint();return}
    if(name==='arrival'){
      $('count').textContent=g.arrived
      speak(stops[payload.to].name+'安全到站，已到站 '+g.arrived+' 列')
      queueStatus(true);return
    }
    if(name==='pause')notice('已暂停 · 仍可切换道岔')
    else notice('')
    if(name==='win'){
      const i=g.level.index
      save.best[i]=Math.min(g.moves,save.best[i]??Infinity)
      save.index=Math.min(i+1,levels.length-1)
      persist()
    }
    if(name==='win'||name==='lost'){
      resultTimer=setTimeout(result,name==='win'?780:980)
    }
    bank=0;status()
  }
  function startLevel(i){
    if(i>unlocked())return
    clearTimeout(resultTimer);if(panel.open)panel.close()
    g=new Game(i,event);save.index=i;persist()
    notice('');hover=focus=null;bank=0;hintOff=false
    buildPoints();buildQueue();view.setup(g);status()
    if(!saveOk)notice('浏览器未允许存储，本次进度仅在当前页面保留。',4800)
    speak('第 '+(i+1)+' 关，'+g.level.name+'，等待发车')
  }
  function go(){
    if(g.done)result()
    else {sound.unlock();g.toggle()}
  }
  function retry(){sound.cue('tick');startLevel(g.level.index)}
  function openPanel(type,html){
    clearTimeout(resultTimer)
    if(g.active)g.toggle()
    panel.dataset.view=type
    panel.innerHTML=html
    if(!panel.open)panel.showModal()
    panel.scrollTop=0
    const primary=panel.querySelector('[autofocus]')||panel.querySelector('.primary')||panel.querySelector('button')
    primary?.focus({preventScroll:true})
  }
  const closeButton='<button class="close" data-do="close" aria-label="关闭">'+icon('x')+'</button>'
  function closePanel(){
    if(g.done&&panel.dataset.view!=='result')result()
    else panel.close()
    dirty=true
  }
  function choose(){
    const tiles=levels.map(l=>{
      const i=l.index,v=save.best[i],locked=i>unlocked()
      const mark=locked?'lock':v===null?'':v===l.par?'badge':'done'
      const sub=locked?'未解锁':v===null?l.plan.length+' 列车':'最佳 '+v+' 次'
      return '<button class="tile" data-level="'+i+'" '+(i===g.level.index?'aria-current="true" autofocus':'')+(locked?' disabled':'')+'><span>'+pad(i+1)+(mark?icon(mark):'')+'</span><strong>'+l.name+'</strong><small>'+sub+'</small></button>'
    }).join('')
    openPanel('levels',closeButton+'<h2 id="dialogTitle">选择关卡</h2><div class="levels">'+tiles+'</div><p class="legend">'+icon('badge')+'以最少切岔次数通关，获得金色奖章。</p>'+
      (!saveOk?'<p class="small">无法访问本地存储，离开后进度将丢失。</p>':''))
  }
  function guide(){
    openPanel('guide',closeButton+'<h2 id="dialogTitle">调度手册</h2>'+
      '<p><strong>认车徽。</strong> 列车从左往右开。把车顶的图案与站牌配对，全部安全到站即可过关。</p>'+
      '<p><strong>切道岔。</strong> 点击金色按钮或按 <span class="key">1</span> 至 <span class="key">5</span>。金色箭头标明去向，车头过岔后就能为下一列车切换。</p>'+
      '<p><strong>避开冲突。</strong> 菱形是汇入口，亮橙色时有车占用。避免两车紧挨着汇入同一股道。时刻表中的上、下指左侧两个入口。</p>'+
      '<p class="small"><span class="key">空格</span> 发车或暂停　<span class="key">R</span> 重试　<span class="key">M</span> 音效<br>暂停时可以改道。点击倍速按钮可切换 1×、2× 和 0.5×。</p>'+
      '<p class="note"><b class="gold">本关提示　</b>'+g.level.hint+'<br>奖章目标为切岔 '+g.level.par+' 次。</p>'+
      '<div class="row"><button class="primary" data-do="close">知道了</button></div>')
  }
  function result(){
    clearTimeout(resultTimer)
    if(!g.done)return
    const i=g.level.index,final=i===levels.length-1,win=g.phase==='win',perfect=g.moves===g.level.par
    let title=final?'全线平安收班':'全部安全到站'
    let text=perfect?'用最少的 '+g.moves+' 次切岔完成调度，获得金色奖章。':'本关最佳 '+save.best[i]+' 次。用 '+g.level.par+' 次切岔可获得奖章。'
    if(!win){
      const {type,n,tr}=g.issue
      if(type==='wrong'){
        title='列车进错站了'
        text='第 '+(tr.i+1)+' 列车要去'+stops[tr.to].name+'，却驶入了'+stops[n.id].name+'。车头到达道岔前就要选好方向。'
      }else{
        title='汇入口发生碰撞'
        text='第 '+(g.issue.other.i+1)+' 列车还没通过汇入口，第 '+(tr.i+1)+' 列车就开了进来。试着把其中一列调到外侧。'
      }
    }else if(final){
      text='9 关全部完成，共护送 '+levels.reduce((s,l)=>s+l.plan.length,0)+' 列车到站。已获得 '+levels.filter((l,j)=>l.par===save.best[j]).length+' 枚奖章。'
    }
    const stat=(label,v)=>'<span><b>'+v+'</b>'+label+'</span>'
    const action=(type,label,style='primary')=>'<button class="'+style+'" data-do="'+type+'">'+label+'</button>'
    openPanel('result','<div class="'+(win?'win':'fail')+'"><div class="kicker">'+icon(win?(perfect?'badge':'flag'):'alert')+' 第 '+pad(i+1)+' 关　'+g.level.name+'</div>'+
      '<h2 id="dialogTitle">'+title+'</h2><div class="resultStats">'+stat('安全到站',g.arrived+' / '+g.trains.length)+stat('切岔次数',g.moves)+stat('行车时间',stamp(g.time))+'</div>'+
      '<p>'+text+'</p>'+(!saveOk?'<p class="small">进度仅保留在当前页面。</p>':'')+
      '<div class="row">'+(win?action('retry','再玩一次','secondary')+(final?action('levels','选择关卡'):action('next','下一关 '+icon('play'))):action('guide','查看提示','secondary')+action('retry',icon('restart')+' 重新调度'))+'</div>'+
      (win&&final?'':action('levels','选择关卡','textlink'))+'</div>')
  }
  panel.addEventListener('click',ev=>{
    const el=ev.target.closest('button')
    if(!el){
      if(ev.target===panel&&panel.dataset.view!=='result'){
        const b=panel.getBoundingClientRect()
        if(ev.clientX<b.left||ev.clientX>b.right||ev.clientY<b.top||ev.clientY>b.bottom)closePanel()
      }
      return
    }
    if(el.hasAttribute('data-level')){startLevel(+el.dataset.level);return}
    const handlers={close:closePanel,guide,levels:choose,next:()=>startLevel(g.level.index+1),retry}
    handlers[el.dataset.do]?.()
  })
  panel.addEventListener('cancel',ev=>{
    ev.preventDefault()
    if(panel.dataset.view!=='result')closePanel()
  })
  $('go').onclick=go;$('retry').onclick=retry;$('levels').onclick=choose;$('guide').onclick=guide
  $('audio').onclick=toggleAudio
  $('hideTip').onclick=()=>{hintOff=true;hint()}
  $('speed').onclick=()=>{rate=(rate+1)%speeds.length;gear();sound.cue('tick')}
  $('full').onclick=async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()}
    catch{notice('当前窗口无法进入全屏',2500)}
  }
  document.addEventListener('fullscreenchange',screenStatus)
  document.addEventListener('pointerdown',sound.unlock,{capture:true,passive:true})
  strip.addEventListener('scroll',fadeQueue,{passive:true})
  strip.addEventListener('pointerdown',()=>stopAutoUntil=performance.now()+2700,{passive:true})
  strip.addEventListener('wheel',ev=>{
    if(ev.deltaY&&strip.scrollWidth>strip.clientWidth){
      strip.scrollLeft+=ev.deltaY
      stopAutoUntil=performance.now()+2700
    }
  },{passive:true})
  document.addEventListener('keydown',ev=>{
    if(ev.repeat||ev.ctrlKey||ev.metaKey||ev.altKey)return
    sound.unlock()
    if(ev.code==='KeyM')toggleAudio()
    if(ev.code==='KeyR'&&(!panel.open||panel.dataset.view==='result')){retry();return}
    if(panel.open)return
    if(ev.code==='Space'){
      ev.preventDefault()
      go()
    }else if(ev.key==='Escape'&&g.active)g.toggle()
    else if(/^[1-5]$/.test(ev.key))g.flip(ev.key)
  })
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&g.active)g.toggle()
    last=0;dirty=true
  })
  let changed=false
  const resize=new ResizeObserver(()=>{changed=true})
  function frame(ms){
    if(changed){view.setup(g);fadeQueue();changed=false;dirty=true}
    if(!last)last=ms
    const dt=Math.max(0,Math.min(.125,(ms-last)/1000));last=ms
    if(g.active){
      bank+=dt*speeds[rate]*HZ
      while(bank>=1&&g.active){bank-=1;g.step()}
      queueStatus()
    }
    const elapsed=ms-lastDraw
    if(dirty||g.active||g.phase==='ready'&&!reduced.matches&&elapsed>33){
      view.frame(g,Math.max(0,Math.min(.13,elapsed/1000)),hover,focus,reduced.matches)
      dirty=false;lastDraw=ms
    }
    requestAnimationFrame(frame)
  }
  screenStatus();audioStatus();gear()
  startLevel(save.index);resize.observe($('board'))
  requestAnimationFrame(frame)
})()

