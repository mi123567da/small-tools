const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const id = value => document.getElementById(value);
const safe = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (x,min,max) => Math.max(min,Math.min(x,max));
const copy = obj => structuredClone(obj);
const names = {BFS:'广度优先遍历', DFS:'深度优先遍历', Dijkstra:'单源最短路径'};
const title = (i,t) => `<h3 class="section-name">${icon(i,18)}${t}</h3>`;
const boxTitle = (i,t,detail='') => `<div class="title-line">${title(i,t)}<small>${detail}</small></div>`;
const view = id('graph'), modal = id('modal');
const camera = {z:1,x:480,y:280};
const undoStack = [], redoStack = [];
let map = Graph.preset('park'), trace = Graph.simulate(map);
let mode = 'demo', savedDemo = null, tool = 'select', linking = null;
let timer = 0, noticeTimer = 0, gesture = null;
let qIndex = 0, choice = null, results = [], summary = false;
const frame = () => trace[map.step];
const node = v => map.nodes.find(n => n.id === v);
const edge = k => map.edges.find(e => Graph.key(e.a,e.b) === k);
const last = () => trace.length-1;
const inDemo = () => mode==='demo';
const inQuiz = () => mode==='quiz';
function displayedRoute() {
  const f=frame(), target=Graph.route(f,map.goal);
  if(target.length || !map.step || f.kind==='end')return target;
  const via=f.kind==='pop'?f.current:f.focus;
  return Graph.route(f,via);
}
const canDecide = () => map.start===map.goal || map.algorithm!=='Dijkstra' || frame().done.includes(map.goal);
const pct = (part,total) => total ? part*100/total : 0;
const label = v => v ? `${v}${node(v).name ? ' '+node(v).name : ''}` : '—';
const pillList = (vs, mark='', arrow=true) => vs.map((v,i)=>{
  const item=`<b class="${v===mark?'mark':''}">${v}</b>`;
  return i && arrow ? `<span class="hop">${icon('arrow',14)}${item}</span>` : item;
}).join('');
function tell(message) {
  clearTimeout(noticeTimer);
  id('notice').textContent=message;
  id('notice').hidden=false;
  noticeTimer=setTimeout(()=>id('notice').hidden=true,3100);
}

function setCamera(z=1,x=480,y=280) {
  camera.z=clamp(z,1,2.8);
  const w=960/camera.z, h=560/camera.z;
  camera.x=clamp(x,w/2,960-w/2);
  camera.y=clamp(y,h/2,560-h/2);
  view.setAttribute('viewBox',`${camera.x-w/2} ${camera.y-h/2} ${w} ${h}`);
  id('zoomIn').disabled=camera.z>=2.8;
  id('zoomOut').disabled=camera.z<=1;
}
function zoom(factor) {
  setCamera(camera.z*factor,camera.x,camera.y);
}
function position(e) {
  return new DOMPoint(e.clientX,e.clientY).matrixTransform(view.getScreenCTM().inverse());
}
function amendPosition(p, v = null) {
  const {left,right,top,bottom}=Graph.bounds;
  const pos={x:clamp(Math.round(p.x),left,right),y:clamp(Math.round(p.y),top,bottom)};
  return map.nodes.every(n=>n.id===v || Graph.apart(pos,n)) ? pos : null;
}

// Bend lines away from intermediate vertices, then place the weight near the
// midpoint with a penalty for overlapping nearby names, vertices and weights.
function lineShape(a,b,placed,w) {
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
  const obstacles=map.nodes.filter(n=>n!==a && n!==b).map(n=>({
    n,t:((n.x-a.x)*dx+(n.y-a.y)*dy)/(len*len)
  })).filter(o=>o.t>0 && o.t<1);
  let bend=0,best=Infinity;
  const at = (t,k) => ({
    x:a.x+t*dx-4*t*(1-t)*dy*k/len,
    y:a.y+t*dy+4*t*(1-t)*dx*k/len
  });
  for(const k of [0,62,-62,110,-110,168,-168]) {
    const mid=at(.5,k);
    let cost=Math.abs(k)*.04+(!Graph.inBounds(mid.x,mid.y)?3:0);
    for(const {n,t} of obstacles) {
      const p=at(t,k);
      cost+=Math.max(0,41-Math.hypot(n.x-p.x,n.y-p.y));
    }
    if(cost<best) {best=cost;bend=k}
    if(!cost)break;
  }
  const cx=(a.x+b.x)/2-2*dy*bend/len,cy=(a.y+b.y)/2+2*dx*bend/len;
  const d=`M${a.x} ${a.y} Q${cx} ${cy} ${b.x} ${b.y}`;
  let badge;
  best=Infinity;
  for(const t of [.5,.43,.57,.36,.64,.29,.71,.22,.78]) {
    const p=at(t,bend);
    let cost=Math.abs(t-.5)*12;
    for(const n of map.nodes) {
      cost+=Math.max(0,47-Math.hypot(n.x-p.x,n.y-p.y))*2;
      if(n.name && Math.abs(n.y+46-p.y)<23 && Math.abs(n.x-p.x)<n.name.length*9+18)cost+=25;
      if([map.start,map.goal].includes(n.id) && Math.abs(n.y-46-p.y)<25 && Math.abs(n.x-p.x)<41)cost+=25;
    }
    for(const n of placed)cost+=Math.max(0,44-Math.hypot(n.x-p.x,n.y-p.y))*2;
    if(cost<best) {best=cost;badge=p}
    if(!cost)break;
  }
  placed.push(badge);
  return {d,x:badge.x,y:badge.y,width:Math.max(32,String(w).length*12+13)};
}

function draw() {
  const f=frame(), path=displayedRoute(), placed=[];
  const routeLinks = path.slice(1).map((v,i)=>Graph.key(path[i],v));
  const controls = inDemo() ? 'role="button" tabindex="0"' : 'role="img"';
  id('links').innerHTML=map.edges.map(({a,b,w})=>{
    const k=Graph.key(a,b), {d,x,y,width}=lineShape(node(a), node(b), placed,w);
    const cls=[f.prev[a]===b || f.prev[b]===a?'traced':'',routeLinks.includes(k)?'chosen':'',f.edge===k?'active':''].join(' ');
    return `<g class="link ${cls}" data-edge="${k}" ${controls} aria-label="${a} 到 ${b}，权重 ${w}">
      <path d="${d}" class="hit"/><path d="${d}" class="sleeve"/><path d="${d}" class="line"/>
      <g transform="translate(${x} ${y})"><rect class="weight" x="${-width/2}" y="-15" width="${width}" height="30" rx="10"/><text y="6.2">${w}</text></g></g>`;
  }).join('');
  id('vertices').innerHTML=map.nodes.map(n=>{
    const v=n.id, state = f.current===v?'current':f.done.includes(v)?'done':f.pending.includes(v)?'pending':'';
    const both=map.start===v && map.goal===v;
    const tag=both?'起终点':v===map.start?'起点':v===map.goal?'终点':'';
    const tagW=both?64:49;
    const tx=clamp(n.x,Math.min(70,n.name.length*9+3),960-Math.min(70,n.name.length*9+3))-n.x;
    return `<g class="vertex ${state} ${linking===v?'selected':''}" data-v="${v}" transform="translate(${n.x} ${n.y})" ${controls} aria-label="顶点 ${safe(label(v))} ${tag}">
      <circle class="ring" r="32"/><circle class="disc" r="26"/><text y="9" class="letter">${v}</text>
      ${n.name ? `<text x="${tx}" class="nickname" y="51">${safe(n.name)}</text>`:''}
      ${tag ? `<rect x="${-tagW/2}" y="-59" width="${tagW}" height="24" rx="8" class="tag ${tag==='终点'?'end':''}"/><text y="-42" class="tag-text">${tag}</text>`:''}
    </g>`;
  }).join('');
  id('emptyMap').hidden=!!map.nodes.length || tool==='point' || !inDemo();
}
function renderTool() {
  id('canvas').dataset.tool=tool;
  id('canvas').classList.toggle('frozen',!inDemo());
  $$('button[data-tool]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tool===tool)));
  id('undo').disabled=!undoStack.length;
  id('redo').disabled=!redoStack.length;
  const hint={select:'',point:'点击空白处放置顶点',edge:linking?`已选 ${linking}，再点另一个顶点`:'依次点击要连接的两个顶点',remove:'点击要删除的顶点或边'}[tool];
  id('toolHint').hidden=!hint;
  id('toolHint').textContent=hint;
}
function renderSelectors() {
  const options=map.nodes.map(n=>`<option value="${n.id}">${safe(label(n.id))}</option>`).join('') || '<option value="">—</option>';
  for(const which of ['start','goal']) {
    id(which).innerHTML=options;
    id(which).value=map[which] || '';
    id(which).disabled=!map.nodes.length;
  }
  id('swap').disabled=map.start===map.goal;
  $$('[data-algo]').forEach(b=>{
    b.setAttribute('aria-pressed',String(b.dataset.algo===map.algorithm));
    b.title=names[b.dataset.algo];
  });
}

function renderInfo() {
  const f=frame(), dijkstra=map.algorithm==='Dijkstra', bfs=map.algorithm==='BFS';
  const path=displayedRoute(), finished=f.kind==='end';
  id('explain').innerHTML=boxTitle('lamp',f.title,`第 ${map.step} 步`)+`<p>${f.reason}</p>`;
  if (!map.nodes.length) {
    id('ledger').innerHTML=boxTitle('table','顶点记录')+'<p class="blank">还没有顶点</p>';
    id('pathbox').innerHTML=boxTitle('route','路径')+'<p class="sub">添加顶点后即可选择起点和终点。</p>';
    return;
  }
  if(dijkstra) {
    const was=$('.table-scroll')?.scrollTop || 0;
    const rows=map.nodes.map(n=>{
      const v=n.id, found=f.dist[v]!==Infinity, done=f.done.includes(v);
      const state=done?'done':found?'pending':'';
      let status=done?'已确定':found?'待选':finished?'不可达':'未发现';
      const focus=f.focus===v;
      return `<tr data-row="${v}" class="${focus?'changed':''}">
        <td title="${safe(label(v))}"><b>${v}</b><span>${safe(n.name)}</span></td>
        <td>${found?`<span class="num">${f.dist[v]}</span>`:'<span class="inf">∞</span>'}</td>
        <td>${f.prev[v] || '—'}</td><td><span class="status ${state}">${status}</span></td></tr>`;
    });
    id('ledger').innerHTML=boxTitle('table','距离表',`已确定 ${f.done.length} / ${map.nodes.length}`)+
      `<div class="table-scroll"><table><thead><tr><th>顶点</th><th>距离</th><th>前驱</th><th>状态</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
    const scroller=$('.table-scroll'), focus=$('tr.changed');
    scroller.scrollTop=was;
    if(focus && scroller.scrollHeight>scroller.clientHeight) {
      if(focus.offsetTop<was+focus.offsetHeight)scroller.scrollTop=focus.offsetTop-focus.offsetHeight;
      else if(focus.offsetTop+focus.offsetHeight>was+scroller.clientHeight)scroller.scrollTop=focus.offsetTop+focus.offsetHeight-scroller.clientHeight;
    }
  } else {
    const next=bfs?f.pending[0]:f.pending.at(-1);
    const queue=f.pending.length?pillList(f.pending,next,false):`<span class="muted">${bfs?'队列':'栈'}为空</span>`;
    id('ledger').innerHTML=boxTitle('layers',bfs?'队列':'递归栈',bfs?'左侧为队首 · 先进先出':'右侧为栈顶 · 后进先出')+
      `<div class="structure pills">${queue}</div>
        <div class="order">${boxTitle('network',bfs?'发现顺序':'访问顺序',`${f.order.length} / ${map.nodes.length} 个顶点`)}
        <div class="pills">${pillList(f.order,f.current)}</div>
        <p>${bfs?'每个点首次入队时被发现。BFS 按层遍历，优先找到边数最少的路径。':'每个点首次入栈时被访问。DFS 优先沿一条分支深入，首次找到的路径可能更长。'}</p></div>`;
  }
  const destination=path.at(-1), preview=!!destination && destination!==map.goal;
  const t=preview ? `到 ${destination} 的路径` : dijkstra ? (path.length && !canDecide()?'暂定路径':'最短路径') : bfs?'最少边数路径':'首次到达路径';
  const cost=path.length ? (dijkstra?`总权重 ${f.dist[destination]}`:`${path.length-1} 条边`) : '';
  const metric=preview ? `${cost} · ${map.goal} 尚未到达` : cost;
  const line=path.length ? pillList(path) : `<b>${map.start}</b>${icon('arrow',14)}<b>${map.goal}</b><span>${finished?'不可达':'尚未到达'}</span>`;
  id('pathbox').innerHTML=`<div class="title-line">${title('route',t)}<span class="metric">${metric}</span></div>
    <div class="path pills ${path.length?'':'empty'}">${line}</div>`;
}

function renderPlay() {
  id('play').innerHTML=timer?icon('pause')+'暂停':icon('play')+(map.step===last() && last()?'重播':'播放');
  id('play').disabled=!last();
  for (const key of ['prev','first','reset']) id(key).disabled=!map.step && !timer;
  for (const key of ['next','last']) id(key).disabled=map.step===last();
  id('seek').max=last();
  id('seek').value=map.step;
  id('seek').disabled=!last();
  id('seek').style.setProperty('--progress',pct(map.step,last())+'%');
  id('stepNo').textContent=String(map.step).padStart(2,'0');
  id('stepTotal').textContent=' / '+String(last()).padStart(2,'0');
}
function refreshStep() {
  draw();
  renderPlay();
  if(!inQuiz()) renderInfo();
}
function renderScene() {
  const demo=inDemo(), quiz=inQuiz(), isD=map.algorithm==='Dijkstra';
  id('notice').hidden=true;
  id('demoTab').setAttribute('aria-pressed',String(demo));
  id('quizTab').setAttribute('aria-pressed',String(!demo));
  id('importBtn').disabled=id('exportBtn').disabled=!demo;
  id('maps').disabled=!demo;
  id('mapName').textContent=map.name;
  id('mapInfo').textContent=`${map.nodes.length} 点 · ${map.edges.length} 边`;
  if (id('scenery').dataset.skin!==map.skin) {
    id('scenery').dataset.skin=map.skin;
    id('scenery').innerHTML=landscape(map.skin);
  }
  $('.edit-tools').hidden=!demo;
  $('.locked-label').hidden=demo;
  $('.playback').hidden=quiz;
  id('quizCaption').hidden=!quiz;
  id('quizPanel').hidden=!quiz;
  id('inspector').hidden=quiz;
  id('settings').hidden=!demo;
  id('legend').hidden=quiz;
  id('legend').innerHTML=[['current','当前'],['pending',isD?'待选':map.algorithm==='BFS'?'队内':'栈内'],['done',isD?'已确定':map.algorithm==='BFS'?'已出队':'已回溯'],['chosen','路径']]
    .map(([key,text])=>`<span><b class="${key}"></b>${text}</span>`).join('');
  id('tips').innerHTML=demo?`${icon('info')}<span>拖动顶点调整位置，点击顶点或边可编辑</span><b class="sep"></b><span><kbd>空格</kbd> 播放 / 暂停</span><span><kbd>←</kbd><kbd>→</kbd> 逐步执行</span>`:
    `${icon('info')}<span>练习使用独立地图，回到算法演示可继续之前的进度</span>`;
  id('reviewHead')?.remove();
  if(mode==='review') {
    id('inspector').insertAdjacentHTML('afterbegin',`<div id="reviewHead" class="title-line"><strong>第 ${qIndex+1} 题 · ${map.algorithm}</strong><button class="secondary" id="toQuiz">返回答题</button></div>`);
    id('toQuiz').onclick=()=>showQuestion(qIndex);
  }
  if(quiz) renderQuiz();
  renderSelectors();
  renderTool();
  refreshStep();
}

function stop() {
  clearInterval(timer);
  timer=0;
  renderPlay();
}
function seek(to) {
  stop();
  map.step=clamp(to,0,last());
  refreshStep();
}
function startTimer() {
  clearInterval(timer);
  timer=setInterval(()=>{
    if(map.step<last()) map.step++;
    if(map.step===last())stop();
    refreshStep();
  },1500/Number(id('speed').value));
  renderPlay();
}
function play() {
  if(!last() || inQuiz())return;
  if(timer) {stop();return}
  if(map.step===last())seek(0);
  if(inDemo()) selectTool('select');
  startTimer();
}
function selectTool(name) {
  stop();
  linking=null;
  tool=name;
  renderTool();
  draw();
}
function resumeFrom(next, resetCamera=false) {
  stop();
  linking=null;
  map=next;
  trace=Graph.simulate(map);
  if(resetCamera)setCamera();
  renderScene();
}
function remember(before) {
  undoStack.push(before);
  if(undoStack.length>60)undoStack.shift();
  redoStack.length=0;
}
function edit(action,reset=true) {
  const before=copy(map);
  action();
  if (reset)map.step=0;
  remember(before);
  resumeFrom(map);
}
function replaceMap(next) {
  remember(copy(map));
  tool='select';
  resumeFrom(next,true);
}
function undo(redo=false) {
  const from=redo?redoStack:undoStack;
  if(!inDemo() || !from.length)return;
  (redo?undoStack:redoStack).push(copy(map));
  tool='select';
  resumeFrom(from.pop(),true);
}
function changeAlgorithm(algorithm) {
  if(algorithm===map.algorithm)return;
  tool='select';
  resumeFrom({...map,algorithm,step:0});
}
function changeEnds(start,goal) {
  tool='select';
  resumeFrom({...map,start,goal,step:start===map.start?map.step:0});
}

function dialog(name,body) {
  stop();
  id('dialogTitle').textContent=name;
  id('dialogBody').innerHTML=body;
  modal.showModal();
  modal.scrollTop=0;
}
function mapDialog() {
  const hints=['11 条边，比较最少边数与最小权重','两个连通分量，观察不可达顶点','零权边和等长路径，观察并列规则','从零搭建自己的无向带权图'];
  dialog('选择地图',`<div class="maplist">${Graph.skins.map((skin,i)=>{
    const choice=Graph.preset(skin);
    const mini=choice.edges.map(({a,b})=>{
      const n=choice.nodes.find(n=>n.id===a),p=choice.nodes.find(n=>n.id===b);
      return `<path d="M${n.x} ${n.y}L${p.x} ${p.y}" stroke="var(--teal)" stroke-width="13"/>`;
    }).join('')+choice.nodes.map(n=>`<circle cx="${n.x}" cy="${n.y}" r="36" fill="${n.id==='A'?'var(--orange)':'var(--teal)'}"/>`).join('');
    return `<button data-preset="${skin}"><span class="mini ${skin}">${mini?`<svg viewBox="0 0 960 520">${mini}</svg>`:icon('plus',25)}</span>
      <span><strong>${choice.name}</strong><small>${hints[i]}</small></span>${icon('next',16)}</button>`;
  }).join('')}</div><p class="sub">切换会载入原始地图。可撤销切换，长期保留请先导出。</p>`);
  $$('[data-preset]').forEach(b=>b.onclick=()=>{
    const next=Graph.preset(b.dataset.preset);
    next.algorithm=map.algorithm;
    modal.close();
    replaceMap(next);
    if(next.skin==='paper')selectTool('point');
  });
}
function vertexDialog(v,pos=null) {
  const adding=!!pos;
  if(adding && map.nodes.length>=Graph.limits.nodes) return tell('最多可添加 20 个顶点。');
  const name=adding?'':node(v).name;
  dialog(`${adding?'添加':'编辑'}顶点 ${v}`,`<form id="editor">
    <label class="field">顶点名称 <small>可选，最多 6 个字符</small>
      <input id="pointName" placeholder="如 北门" value="${safe(name)}" maxlength="12" autocomplete="off">
    </label>
    ${adding?'':`<div class="roles"><button type="button" id="asStart" ${map.start===v?'disabled':''}><span class="source-dot"></span>设为起点</button><button type="button" id="asGoal" ${map.goal===v?'disabled':''}><span class="target-dot"></span>设为终点</button></div>`}
    <p id="error" role="alert"></p>
    <div class="action-row">${adding?'':`<button type="button" id="removeItem" class="danger">${icon('trash',16)}删除顶点</button>`}
      <button type="button" class="secondary" id="cancel">取消</button><button type="submit" class="primary">${adding?'添加顶点':'保存'}</button></div></form>`);
  id('pointName').select();
  id('cancel').onclick=()=>modal.close();
  function save(role) {
    const value=id('pointName').value.trim();
    if(!Graph.okText(value,6)) {id('error').textContent='请输入不超过 6 个字符的名称。';return}
    modal.close();
    if(adding) {
      edit(()=>{
        map.nodes.push({id:v,name:value,...pos});
        map.nodes.sort(Graph.byId);
        if(!map.start)map.start=v;
        if(map.nodes.length<=2)map.goal=v;
      });
    } else {
      if(value!==name)edit(()=>{node(v).name=value},false);
      if(role==='start')changeEnds(v,map.goal);
      if(role==='goal')changeEnds(map.start,v);
    }
  }
  id('editor').onsubmit=e=>{e.preventDefault();save()};
  if(!adding) {
    id('asStart').onclick=()=>save('start');
    id('asGoal').onclick=()=>save('goal');
    id('removeItem').onclick=()=>{modal.close();removeItem(v,null)};
  }
}
function edgeDialog(k) {
  const existing=edge(k), [a,b]=k;
  if(!existing && map.edges.length>=Graph.limits.edges) return tell('最多可添加 60 条边。');
  dialog(`${existing?'编辑边':'连接顶点'} ${a} — ${b}`,`<form id="editor" novalidate>
    <label class="field">边的权重 <small>0 至 999 的整数</small>
      <input id="weight" type="number" min="0" max="999" step="1" required value="${existing?.w ?? 1}" inputmode="numeric" autocomplete="off">
    </label>
    <p class="sub">${existing?'这两个顶点之间已有一条无向边，可修改权重。':'双向通行。BFS 和 DFS 忽略权重，Dijkstra 按权重求最短路径。'}</p>
    <p id="error" role="alert"></p>
    <div class="action-row">${existing?`<button type="button" id="removeItem" class="danger">${icon('trash',16)}删除边</button>`:''}
      <button type="button" class="secondary" id="cancel">取消</button><button type="submit" class="primary">${existing?'保存':'添加边'}</button></div></form>`);
  id('weight').select();
  id('cancel').onclick=()=>modal.close();
  if(existing) id('removeItem').onclick=()=>{modal.close();removeItem(null,k)};
  id('editor').onsubmit=e=>{
    e.preventDefault();
    const w=id('weight').valueAsNumber;
    if (!Number.isInteger(w) || w<0 || w>999) {id('error').textContent='请输入 0 至 999 的整数，不能使用负权边。';return}
    modal.close();
    if(existing?.w!==w) edit(()=>{
      if(existing)existing.w=w;
      else map.edges.push({a,b,w});
    });
  };
}
function removeItem(v,k) {
  edit(()=>{
    if(v) {
      map.nodes=map.nodes.filter(n=>n.id!==v);
      map.edges=map.edges.filter(e=>e.a!==v && e.b!==v);
      if(map.start===v)map.start=map.nodes[0]?.id ?? null;
      if(map.goal===v)map.goal=map.nodes.at(-1)?.id ?? null;
    } else map.edges=map.edges.filter(e=>Graph.key(e.a,e.b)!==k);
  });
  tell(`已删除${v?'顶点 '+v:'边 '+k}，可撤销。`);
}
function activate(v,k,pos) {
  if(!inDemo())return;
  stop();
  if(tool==='point') {
    if(!pos || v || k) return tell('请点击画布空白处。');
    const p=amendPosition(pos);
    if(!p)return tell('与已有顶点太近，请换一个位置。');
    vertexDialog([...Graph.letters].find(ch=>!node(ch)),p);
  } else if(tool==='edge') {
    if(!v) {linking=null;renderTool();draw();return}
    if(linking===v) {linking=null;tell('已取消选择。无向图不添加自环。')}
    else if(!linking)linking=v;
    else {
      const pair=Graph.key(linking,v);
      linking=null;
      edgeDialog(pair);
    }
    renderTool();
    draw();
  } else if(tool==='remove') {
    if(v || k)removeItem(v,k);
  } else if(v)vertexDialog(v);
  else if(k)edgeDialog(k);
}
function startGesture(e) {
  if(!e.isPrimary || e.button!==0 || gesture)return;
  const v=e.target.closest('[data-v]')?.dataset.v,k=e.target.closest('[data-edge]')?.dataset.edge;
  const drag=inDemo() && tool==='select' && !!v;
  const pan=(!inDemo() || (tool==='select' && !v && !k)) && camera.z>1;
  if(!drag && !pan && !inDemo()) return;
  if(inDemo())stop();
  gesture={pointer:e.pointerId,v,k,drag,pan,down:position(e),px:e.clientX,py:e.clientY,
    x:camera.x,y:camera.y,scale:view.getScreenCTM().a,original:drag?copy(map):null,moved:false};
  view.setPointerCapture(e.pointerId);
}
function moveGesture(e) {
  const g=gesture;
  if(!g || g.pointer!==e.pointerId)return;
  const dx=e.clientX-g.px,dy=e.clientY-g.py;
  if(!g.moved && Math.hypot(dx,dy)<5)return;
  g.moved=true;
  if(g.drag) {
    const orig=g.original.nodes.find(n=>n.id===g.v);
    const p=amendPosition({x:orig.x+dx/g.scale,y:orig.y+dy/g.scale},g.v);
    if(p) {Object.assign(node(g.v),p);draw()}
  } else if(g.pan) setCamera(camera.z,g.x-dx/g.scale,g.y-dy/g.scale);
}
function endGesture(e,cancelled=false) {
  const g=gesture;
  if(!g || g.pointer!==e.pointerId)return;
  gesture=null;
  if(view.hasPointerCapture(e.pointerId)) view.releasePointerCapture(e.pointerId);
  if(g.moved && g.drag) {
    if(cancelled)map=g.original;
    else if(JSON.stringify(map.nodes)!==JSON.stringify(g.original.nodes))remember(g.original);
    renderTool();
    draw();
  } else if(!g.moved && !cancelled) activate(g.v,g.k,g.down);
}
function exportFile() {
  stop();
  const blob=new Blob([JSON.stringify(map,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const el=document.createElement('a');
  el.download=`图巡-${map.name.replace(/[\\/:*?"<>|]/g,'_')}.json`;
  el.href=url;
  document.body.append(el);
  el.click();
  el.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  tell('已请求下载地图和当前推演进度。');
}
async function importFile() {
  const file=id('fileInput').files[0];
  id('fileInput').value='';
  if(!file)return;
  let next;
  try {
    if(file.size>Graph.limits.fileSize)throw Error('文件超过 100 KB，请选择图巡导出的 JSON 文件。');
    const data=await file.text();
    next=Graph.check(JSON.parse(data.replace(/^\uFEFF/,'')));
  } catch(error) {
    const msg=error instanceof SyntaxError?'文件内容不是有效的 JSON。':error.message;
    dialog('导入失败',`<p>${safe(msg)}</p><p class="sub">当前地图和进度已保留。</p><div class="action-row"><button class="primary" id="dismiss">知道了</button></div>`);
    id('dismiss').onclick=()=>modal.close();
    return;
  }
  if(!inDemo())return;
  replaceMap(next);
  tell(`已载入「${map.name}」，当前为第 ${map.step} 步。`);
}

function showQuestion(i) {
  if(inDemo()) savedDemo={map,camera:{...camera},tool};
  mode='quiz';
  qIndex=i;
  choice=results[i]??null;
  tool='select';
  const q=questions[i];
  const exercise=Graph.preset(q.skin);
  resumeFrom({...exercise,algorithm:q.algorithm,goal:q.goal ?? exercise.goal},true);
}
function showDemo() {
  if(inDemo())return;
  const before=savedDemo;
  mode='demo';
  tool=before.tool;
  resumeFrom(before.map);
  setCamera(before.camera.z,before.camera.x,before.camera.y);
  savedDemo=null;
}
function renderQuiz() {
  const number=questions.length, q=questions[qIndex];
  const answered=results[qIndex]!==undefined, correct=results[qIndex]===q.answer;
  const score=results.filter((answer,i)=>answer===questions[i].answer).length;
  const attempted=results.filter(n=>n!==undefined).length;
  const letter=i=>'ABCD'[i];
  const panel=id('quizPanel');
  id('quizCaption').innerHTML=`${title('book',`${q.algorithm} · ${names[q.algorithm]}`)}
    <p>无向带权图。邻点和并列的候选点按字母升序选取，等长时保留先找到的前驱。</p>`;
  if(summary) {
    panel.innerHTML=`<div class="score"><span>答对题数</span><strong>${score} <small>/ ${number}</small></strong><p>${score===number?'全部答对！':'点击题目可回看解析与推演。'}</p></div>
      <div class="review-list">${questions.map((a,i)=>{
        const right=results[i]===a.answer;
        return `<button data-review="${i}"><b>${i+1}</b><span>${a.algorithm}</span><span>${Graph.preset(a.skin).name}</span>
          <strong class="${right?'right':'wrong'}">${right?'正确':'错误'}</strong>${icon('next',16)}</button>`;
      }).join('')}</div><button class="primary" id="retry">${icon('reset',16)}再练一次</button>`;
    $$('[data-review]').forEach(b=>b.onclick=()=>{summary=false;showQuestion(+b.dataset.review)});
    id('retry').onclick=()=>{results=[];summary=false;showQuestion(0)};
    return;
  }
  panel.innerHTML=`<div class="title-line"><h2>随堂练习</h2><span>已答对 <b>${score}</b> / ${number}</span></div>
    <div class="quiz-steps" aria-label="题目导航">${questions.map((a,i)=>{
      const status=results[i]===undefined?'':results[i]===a.answer?'right':'wrong';
      return `<button class="${status} ${i===qIndex?'here':''}" data-question="${i}" aria-label="第 ${i+1} 题">${i+1}</button>`;
    }).join('')}</div>
    <div class="question"><span>${q.algorithm} · 第 ${qIndex+1} 题</span><h3>${q.prompt}</h3></div>
    <div class="options">${q.choices.map((str,i)=>{
      const state=answered?(i===q.answer?'right':i===choice?'wrong':''):(i===choice?'picked':'');
      return `<button class="${state}" data-choice="${i}" aria-pressed="${i===choice}" ${answered?'disabled':''}>
        <b>${letter(i)}</b><span>${str}</span>${answered && state?icon(state==='right'?'check':'close') : ''}</button>`;
    }).join('')}</div>
    ${answered?`<div class="feedback ${correct?'right':'wrong'}" role="status"><strong>${correct?'回答正确':`正确答案为 ${letter(q.answer)}`}</strong><p>${q.why}</p></div>`:''}
    <div class="quiz-actions">${answered?`<button class="secondary" id="review">${icon('play',14)}查看推演</button>
      <button class="primary" id="advance">${attempted===number?'查看成绩':'下一题'}${icon('arrow',16)}</button>`:
      `<button class="primary" id="submitAnswer" ${choice===null?'disabled':''}>提交答案</button>`}</div>`;
  $$('[data-question]').forEach(b=>b.onclick=()=>showQuestion(+b.dataset.question));
  $$('[data-choice]').forEach(b=>b.onclick=()=>{
    if(answered)return;
    choice=+b.dataset.choice;
    renderQuiz();
    $(`[data-choice="${choice}"]`).focus({preventScroll:true});
  });
  if(!answered)id('submitAnswer').onclick=()=>{
    if(choice===null || results[qIndex]!==undefined)return;
    results[qIndex]=choice;
    renderQuiz();
  };
  else {
    id('review').onclick=()=>{
      mode='review';
      resumeFrom({...map,step:q.step});
    };
    id('advance').onclick=()=>{
      if(attempted===number) {summary=true;renderQuiz();return}
      let i=qIndex;
      do {i=(i+1)%number}while(results[i]!==undefined);
      showQuestion(i);
    };
  }
}
function helpDialog(rules=false) {
  const algorithmHelp=`<article>
    <h3>BFS · 广度优先遍历</h3><p>起点入队并标记。每次取出队首，依次把未发现的邻点加入队尾。首次到达的路径边数最少，忽略权重。</p>
    <h3>DFS · 深度优先遍历</h3><p>栈顶沿未访问邻点深入，无路可走就出栈回溯。路径按首次访问时的前驱还原，不保证最短。</p>
    <h3>Dijkstra · 单源最短路径</h3><p>起点距离为 0，其余为 ∞。取出暂定距离最小的点并确定其距离。经它到邻点的距离若更小，就更新该邻点的距离和前驱，这一步叫松弛。</p>
    <h3>同距与不可达</h3><p>无向图以顶点字母升序检查邻点，Dijkstra 同距时也按字母选择，等长不改前驱。三种算法都会处理完起点所在的连通分量。终点只影响路径显示。结束时仍未发现的点不可达。</p></article>`;
  const useHelp=`<article>
    <h3>建图</h3><p>点击地图名可切换示例或新建空白画布。选「加点」点空白处，选「连边」依次点两个顶点并输入权重。最多 20 个顶点、60 条无向边，权重为 0 至 999 的整数。</p>
    <h3>修改和保存</h3><p>在选择模式拖动顶点，点击顶点或边改名称、起终点或权重。放大后拖动空白处平移。删除顶点会连同相邻边一起删除，可撤销。关闭前请导出 JSON，重开后导入恢复图和演示步数。练习成绩仅保留到本页关闭或刷新。</p>
    <h3>阅读推演</h3><p>橙色表示本步操作。粗绿线先显示到本步顶点的路径，发现终点后显示到终点的路径。细绿线表示其他前驱关系。可拖动进度条或在同一步切换终点。修改图结构、起点或算法会重新开始。</p>
    <h3>快捷键</h3><p><kbd>空格</kbd> 播放或暂停　<kbd>←</kbd> <kbd>→</kbd> 前后一步<br><kbd>V</kbd> 选择　<kbd>N</kbd> 加点　<kbd>E</kbd> 连边　<kbd>X</kbd> 删除<br><kbd>Esc</kbd> 退出工具　<kbd>Ctrl Z</kbd> 撤销　<kbd>Ctrl Y</kbd> 重做</p></article>`;
  dialog(rules?'算法规则':'使用帮助',(rules?algorithmHelp:useHelp)+
    `<div class="action-row"><button class="secondary" id="helpSwitch">${rules?'使用帮助':'算法规则'}</button><button id="dismiss" class="primary">知道了</button></div>`);
  id('dismiss').onclick=()=>modal.close();
  id('helpSwitch').onclick=()=>{modal.close();helpDialog(!rules)};
}
function keyboard(e) {
  if(modal.open || gesture || e.altKey || e.isComposing)return;
  const target=e.target, k=e.key.toLowerCase();
  if(target.matches('input,select,textarea'))return;
  if(e.ctrlKey || e.metaKey) {
    if(inDemo() && ['z','y'].includes(k)) {e.preventDefault();undo(k==='y' || e.shiftKey)}
    return;
  }
  if(inQuiz())return;
  const el=target.closest('[data-v],[data-edge]');
  if(el && ['enter',' '].includes(k)) {
    e.preventDefault();activate(el.dataset.v,el.dataset.edge);return;
  }
  if(k===' ' && target.matches('button:focus-visible') && !['play','next','prev','last','first','reset'].includes(target.id))return;
  const go={'arrowleft':map.step-1,'arrowright':map.step+1,'home':0,'end':last()};
  if(k in go) {e.preventDefault();seek(go[k]);return}
  if(k===' ') {e.preventDefault();if(!e.repeat)play();return}
  if(!inDemo())return;
  const tools={v:'select',n:'point',e:'edge',x:'remove',escape:'select'};
  if(k in tools)selectTool(tools[k]);
}
function bind() {
  $$('[data-i]').forEach(i=>{i.outerHTML=icon(i.dataset.i)});
  $$('button[data-tool]').forEach(b=>b.onclick=()=>selectTool(b.dataset.tool));
  $$('[data-algo]').forEach(b=>b.onclick=()=>changeAlgorithm(b.dataset.algo));
  id('start').onchange=e=>changeEnds(e.target.value,map.goal);
  id('goal').onchange=e=>changeEnds(map.start,e.target.value);
  id('swap').onclick=()=>changeEnds(map.goal,map.start);
  id('demoTab').onclick=showDemo;
  id('quizTab').onclick=()=>{if(!inQuiz())showQuestion(qIndex)};
  id('maps').onclick=mapDialog;
  id('help').onclick=()=>helpDialog(false);
  id('rules').onclick=()=>helpDialog(true);
  id('close').onclick=()=>modal.close();
  id('emptyMap').onclick=()=>vertexDialog('A',{x:480,y:280});
  id('play').onclick=play;
  id('speed').onchange=()=>{if(timer)startTimer()};
  id('seek').oninput=e=>seek(Number(e.target.value));
  id('prev').onclick=()=>seek(map.step-1);
  id('next').onclick=()=>seek(map.step+1);
  id('last').onclick=()=>seek(last());
  id('reset').onclick=id('first').onclick=()=>seek(0);
  id('undo').onclick=()=>undo();
  id('redo').onclick=()=>undo(true);
  id('zoomIn').onclick=()=>zoom(1.3);
  id('zoomOut').onclick=()=>zoom(1/1.3);
  id('fit').onclick=()=>setCamera();
  id('importBtn').onclick=()=>{stop();id('fileInput').click()};
  id('fileInput').onchange=importFile;
  id('exportBtn').onclick=exportFile;
  view.addEventListener('pointerdown',startGesture);
  view.addEventListener('pointermove',moveGesture);
  view.addEventListener('pointerup',e=>endGesture(e));
  view.addEventListener('pointercancel',e=>endGesture(e,true));
  document.addEventListener('keydown',keyboard);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
}
bind();
setCamera();
renderScene();

