/* 夜班道岔 | 轨道与固定步长行车模型。浏览器和验收脚本使用同一份代码。 */
const Rail = (() => {
  'use strict'
  const stops = {
    A: {name:'枫岭', icon:'leaf', ink:'#ff806d', paint:'#e84f44', dark:'#701e30'},
    B: {name:'松溪', icon:'tree', ink:'#52e4c0', paint:'#20b99b', dark:'#09555b'},
    C: {name:'星湖', icon:'star', ink:'#b7a0ff', paint:'#8563e7', dark:'#463477'},
    D: {name:'月湾', icon:'moon', ink:'#ffd06a', paint:'#ecac34', dark:'#864128'}
  }
  // 一个方向自西向东。数字为可切换道岔，多条入边在各自的汇入口接车。
  const route = {
    valley: {S:[205,440,'1'], 1:[560,440,'A','B'], A:[1220,314], B:[1220,566]},
    ridge:  {S:[205,426,'1'], 1:[434,426,'A','2'], 2:[802,513,'B','C'],
             A:[1220,286],B:[1220,440],C:[1220,594]},
    meet:   {T:[205,315,'1'], U:[205,565,'2'],1:[473,315,'A','M'],2:[473,565,'M','C'],
             M:[856,440,'B'],A:[1220,286], B:[1220,440],C:[1220,594]},
    crown:  {S:[205,440,'1'],1:[397,440,'2','3'],2:[768,328,'A','B'],3:[768,550,'C','D'],
             A:[1220,261],B:[1220,380],C:[1220,500],D:[1220,619]},
    relay:  {T:[205,305,'1'], U:[205,575,'2'],1:[414,305,'A','M'],2:[414,575,'M','D'],
             M:[696,440,'3'],3:[865,440,'B','C'],
             A:[1220,261],B:[1220,380],C:[1220,500],D:[1220,619]},
    bypass: {T:[205,285,'1'], U:[205,595,'2'],1:[386,285,'P','M'],2:[386,595,'M','Q'],
             M:[628,440,'3'],3:[766,440,'P','Q'],P:[1042,285,'A'], Q:[1042,595,'B'],
             A:[1220,285], B:[1220,595]},
    split:  {S:[205,440,'1'],1:[368,440,'2','3'],2:[663,292,'A','M'],3:[663,588,'M','D'],
             M:[886,440,'4'],4:[966,440,'B','C'],
             A:[1220,261],B:[1220,380],C:[1220,500],D:[1220,619]},
    harbor: {T:[205,307,'1'],U:[205,576,'2'],1:[374,307,'3','M'],2:[374,576,'M','4'],
             3:[700,282,'A','P'],4:[700,604,'Q','D'],M:[598,441,'5'],5:[761,441,'P','Q'],
             P:[1027,380,'B'], Q:[1027,500,'C'],
             A:[1220,261],B:[1220,380],C:[1220,500],D:[1220,619]}
  }
  // 发车时刻，入口（T 上 / U 下 / S 单线）和目标站。
  const levels = [
    ['初雪山谷','valley', 92,'1',3,
      '点 1 号道岔，接通枫岭。车头过岔后，切回松溪。',
      '0SA 5SB 10SA'],
    ['林间支线','ridge', 98,'00',6,
      '先看 1 号岔通向哪里。去松溪和星湖的车都要通过 2 号岔。',
      '0SC 4.3SA 8.6SB 13SC'],
    ['双线进站','meet', 98,'10',4,
      '菱形标记是汇入口。别让两列车同时挤进中间的轨道。',
      '0TA 0UB 5TB 5UC 10TA 10UC'],
    ['四方灯火','crown', 106,'010',11,
      '先分上下行，再选站。月湾在最下方，留意弯月车徽。',
      '0SD 3.8SA 7.6SC 11.4SB 15.2SA 19SD'],
    ['穿山联络线','relay', 106,'100',8,
      '上下两路都能去松溪和星湖。上路列车过了汇入口，再接下路列车。',
      '0TB 0UD 4TA 4UC 8TC 10.4UB 13.6TA 13.6UD'],
    ['借道雪原','bypass', 102,'101',7,
      '外侧直达，中间可以换线。同站的两车要拉开距离，先发的走直线。',
      '0TA 0UB 4.5UB 5.5TB 9TA 10UA 13.5TA 13.5UB'],
    ['环山快线','split', 114,'0010',10,
      '两条山路都能进中线。试试保留一侧的岔位，少扳几次。',
      '0SA 3.3SC 6.6SB 9.9SD 13.2SC 16.5SA 19.8SB 23.1SD'],
    ['北港交会','harbor', 110,'10010',13,
      '同一对车只让一列走中线。去内侧两站也能从外侧汇入。',
      '0TC 0UD 4TA 4UB 8TB 8UC 12TC 12UD 16TA 16UB'],
    ['黎明之前','harbor', 120,'10101',18,
      '最后一班夜车。留意上下行的发车次序，必要时暂停布置道岔。',
      '0TB 0UD 3.6TC 3.6UD 7.2TA 7.2UB 10.8TB 10.8UC 14.4TC 14.4UD 18TA 18UB 21.6TB 21.6UC']
  ].map(([name,map,speed,bits,par,hint,seq],index) => ({
    index,name,map,speed,bits,par,hint,graph:route[map],
    plan:seq.split(' ').map(v=>({at:+v.slice(0,-2),from:v.at(-2),to:v.at(-1)}))
  }))
  const HZ=60, CLEAR=118, RESERVE=46
  // 轨道用弧长参数化，使车厢间距和行驶速度在弯道上保持一致。
  function link(a,b) {
    const from=a.id, to=b.id, pts=[], dx=b.x-a.x, dy=b.y-a.y
    // 进站前留一段水平轨道。长支线在山谷中段完成转弯。
    const end=Math.abs(dy)<1 ? b.x : b.exit.length===0 ? Math.max(a.x+130, Math.min(a.x+dx*.78,b.x-147)) : b.x
    const run=end-a.x
    let distance=0, px=a.x,py=a.y
    for(let i=0; i<=180; i++){
      const t=i/180, u=1-t, x=a.x+run*t, y=a.y+dy*t*t*(3-2*t)
      distance+=Math.hypot(x-px,y-py)
      pts.push({x,y,d:distance,a:Math.atan2(6*t*u*dy,run)})
      px=x; py=y
    }
    if(end<b.x){distance+=b.x-end; pts.push({x:b.x,y:b.y,d:distance,a:0})}
    return {from,to,pts,len:distance,a,b}
  }
  function sample(edge,d,out={}) {
    const pts=edge.pts
    if(d<=0 || d>=edge.len){
      const base=d<=0 ? pts[0] : pts.at(-1)
      out.x=base.x+(d-base.d); out.y=base.y; out.a=0
      return out
    }
    let lo=0,hi=pts.length-1
    while(hi-lo>1){const m=(lo+hi)>>1; if(pts[m].d<d) lo=m; else hi=m}
    const p=pts[lo],q=pts[hi],t=(d-p.d)/(q.d-p.d)
    out.x=p.x+(q.x-p.x)*t; out.y=p.y+(q.y-p.y)*t; out.a=p.a+(q.a-p.a)*t
    return out
  }
  function atCar(tr,offset,out={}) {
    let i=tr.path.length-1, d=tr.d-offset
    while(d<0 && i>0) d+=tr.path[--i].len
    return sample(tr.path[i],d,out)
  }
  function build(level) {
    const nodes={},edges=[],switches=[],joins=[],starts=[],ends=[]
    for(const [id,[x,y,...exit]] of Object.entries(level.graph)) {
      const n=nodes[id]={id,x,y,exit,outs:[],ins:[],state:level.bits[id-1]==='1'?1:0}
      if(exit.length===2) switches.push(n)
      if(!exit.length) ends.push(n)
    }
    for(const n of Object.values(nodes)) for(const id of n.exit){
      const e=link(n,nodes[id]); edges.push(e); n.outs.push(e); e.b.ins.push(e)
    }
    for(const n of Object.values(nodes)){
      if(n.ins.length>1) joins.push(n)
      if(!n.ins.length) starts.push(n)
    }
    return {nodes,edges,switches,joins,starts,ends}
  }
  class Game {
    constructor(index, emit=()=>{}){
      this.level=levels[index]; this.emit=emit
      Object.assign(this,build(this.level))
      this.phase='ready'; this.tick=0; this.moves=0; this.arrived=0
      this.trains=this.level.plan.map((p,i)=>({...p, i, spawn:Math.round(p.at*HZ),
        state:p.at===0?'rail':'queue',d:0,path:[this.nodes[p.from].outs[0]],arrival:-1, reserved:false}))
      this.stepSize=this.level.speed/HZ
    }
    get time(){return this.tick/HZ}
    get active(){return this.phase==='running'}
    get done(){return this.phase==='win'||this.phase==='lost'}
    flip(id){
      const n=this.nodes[id]
      if(!n||n.exit.length<2||this.done) return false
      n.state=1-n.state; this.moves++; this.emit('flip',n); return true
    }
    toggle(){
      if(this.done) return
      const first=this.phase==='ready'
      this.phase=this.active?'paused':'running'
      this.emit(first?'start':this.active?'resume':'pause')
    }
    fail(type,n,tr,other){
      this.phase='lost'
      this.issue={type,n,tr,other}
      this.emit('lost',this.issue)
    }
    step(){
      if(!this.active) return
      this.tick++
      const delta=this.stepSize
      for(const tr of this.trains){
        if(tr.state==='queue' && tr.spawn<=this.tick){
          tr.state='rail'; this.emit('spawn',tr)
        }
        if(tr.state!=='rail'||this.tick<=tr.spawn) continue
        tr.d+=delta
        const edge=tr.path.at(-1), next=edge.b, left=edge.len-tr.d
        if(next.ins.length>1 && left<=RESERVE && !tr.reserved){
          // 进汇入口前预占轨道，直至前车尾部离开同一断面。
          const at=this.tick+(left-RESERVE)/delta
          if(next.last && (at-next.last.at)*delta<CLEAR-1e-7){
            this.fail('collision',next,tr,next.last.tr); return
          }
          next.last={at,tr}; tr.reserved=true
        }
        if(left>1e-7) continue
        if(next.exit.length){
          tr.d=-left; tr.path.push(next.outs[next.state]); tr.reserved=false
          if(next.exit.length===2) this.emit('pass',{tr,n:next})
        } else {
          tr.d=edge.len
          if(next.id!==tr.to){ this.fail('wrong',next,tr); return }
          tr.state='home'; tr.arrival=this.tick
          this.arrived++; this.emit('arrival',tr)
          if(this.arrived===this.trains.length){this.phase='win'; this.emit('win'); return}
        }
      }
    }
  }
  return {levels,stops,Game,build,atCar,sample,HZ,CLEAR,RESERVE}
})()
if(typeof module!=='undefined' && module.exports) module.exports=Rail

