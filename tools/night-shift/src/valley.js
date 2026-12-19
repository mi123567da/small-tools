/* 以 1440 × 720 为场景坐标。静态山谷、积雪和建筑只在换关或调整窗口后重绘。 */
const Valley = (() => {
  'use strict'
  const W=1440,H=720, PI=Math.PI, TAU=2*PI
  const {sample,atCar,stops}=Rail
  let c, seed=1, effects=[], moon, streamX, rScale=1, aspect=1
  const color=(hex,k)=>hex+Math.round(255*Math.max(0,Math.min(1,k))).toString(16).padStart(2,'0')
  const rand=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
  const between=(lo,hi)=>lo+(hi-lo)*rand()
  const pick=a=>a[Math.floor(rand()*a.length)]
  function lin(y,h,...colors){
    const g=c.createLinearGradient(0,y,0,y+h)
    colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v))
    return g
  }
  function rect(x,y,w,h,f,r=0,border='',sw=1){
    if(!r&&!border){c.fillStyle=f; c.fillRect(x,y,w,h); return}
    c.beginPath(); c.roundRect(x,y,w,h,r)
    if(f){c.fillStyle=f;c.fill()}
    if(border){c.strokeStyle=border;c.lineWidth=sw;c.stroke()}
  }
  function oval(x,y,w,h,f){
    c.beginPath();c.ellipse(x,y,w,h,0,0,TAU);c.fillStyle=f;c.fill()
  }
  function dot(x,y,r,f){oval(x,y,r,r,f)}
  function ring(x,y,r,f,thick=1){
    c.beginPath();c.arc(x,y,r,0,TAU);c.strokeStyle=f;c.lineWidth=thick;c.stroke()
  }
  function path(a,fill,stroke,size=1,close=false){
    c.beginPath();c.moveTo(a[0],a[1])
    for(let i=2;i<a.length;i+=2)c.lineTo(a[i],a[i+1])
    if(fill||close)c.closePath()
    if(fill){c.fillStyle=fill;c.fill()}
    if(stroke){c.strokeStyle=stroke;c.lineWidth=size;c.stroke()}
  }
  const poly=(fill,...a)=>path(a,fill)
  const line=(stroke,size,...a)=>path(a,'',stroke,size)
  function glow(x,y,r,tone,k=.5,scaleY=1){
    c.save(); c.translate(x,y); c.scale(1,scaleY)
    const g=c.createRadialGradient(0,0,0,0,0,r)
    g.addColorStop(0,color(tone,k));g.addColorStop(.33,color(tone,k*.55));g.addColorStop(1,color(tone,0))
    rect(-r,-r,2*r,2*r,g)
    c.restore()
  }
  function label(t,x,y,size,f,bold=700,font='"HarmonyOS Sans SC","Microsoft YaHei",sans-serif'){
    c.fillStyle=f;c.textAlign='center';c.textBaseline='middle';c.font=bold+' '+size+'px '+font;c.fillText(t,x,y)
  }
  function motif(icon,x,y,r,f){
    c.save(); c.translate(x,y); c.scale(r/10,r/10)
    if(icon==='tree'){
      poly(f,0,-11,7,-2,4,-2,9,5,2,5,2,9,-2,9,-2,5,-9,5,-4,-2,-7,-2)
    }else if(icon==='leaf'){
      poly(f,0,-11,3,-5,5,-7,5,-1,10,-4,9,0,11,1,5,5,6,7,1,6,1,10,-1,10,-1,6,-6,7,-5,5,-11,1,-9,0,-10,-4,-5,-1,-5,-7,-3,-5)
    }else if(icon==='star'){
      const a=[]
      for(let i=0;i<10;i++){
        const s=i*PI/5,r=i%2?5.2:10.7; a.push(Math.sin(s)*r,-Math.cos(s)*r)
      }
      path(a,f)
    }else{
      c.beginPath(); c.moveTo(3,-10); c.bezierCurveTo(-13,-10,-13,10,1,10)
      c.quadraticCurveTo(9,10,10,1); c.bezierCurveTo(2,7,-5,-4,3,-10); c.fillStyle=f;c.fill()
      poly(f,6,-9,7,-6,10,-5,7,-4,6,-1,5,-4,2,-5,5,-6)
    }
    c.restore()
  }
  function sky(g){
    const dawn=g.level.index/8
    rect(0,0,W,244,lin(0,238,'#050f27','#0b2050','#224880',dawn>.85?'#e09287':dawn>.4?'#8768a3':'#665a93'))
    moon={x:944-62*g.level.index,y:104+8*Math.sin(g.level.index)}
    for(let i=0;i<190;i++){
      const x=rand()*W,y=rand()*184,r=between(.35,1.38)
      dot(x,y,r,color('#fcfcfe',between(.25,.89)))
      if(i%14===0){
        glow(x,y,10,'#94cfff',.34);poly('#e2f9ff',x-4,y,x-.7,y-.7,x,y-5.5,x+.7,y-.7,x+4,y,x+.7,y+.7,x,y+5.5,x-.7,y+.7)
      }
    }
    const {x,y}=moon
    glow(x,y,177,'#f8d9a0',.19);glow(x,y,81,'#fbe6b0',.34)
    c.save();c.translate(x,y);c.scale(1,aspect);c.translate(-x,-y)
    dot(x,y,32,lin(y-32,64,'#fffdea','#ffe5ae'))
    for(const [a,b,r] of [[-14,4,6],[-5,11,2],[9,-19,4],[15,-10,3],[-9,19,4]]) dot(x+a,y+b,r,'#e2b27236')
    c.restore()
    for(let i=0;i<15;i++){
      const a=rand()*W,b=between(90,185), w=between(36,120)
      poly(i%3===0?'#b3caea19':'#c0bfe91d', a-w,b+3,a-w*.5,b-1,a-w*.37,b-5,a,b-6,a+w*.2,b-11,a+w*.45,b-9,a+w*.6,b-3,a+w,b-1)
    }
    // 不同深度的山脊与背光雪坡
    for(let pass=0;pass<2;pass++){
      const base=pass===0?184:219
      let x=-120
      while(x<1600){
        const w=between(106,208), h=between(38,pass===0?86:80)
        const a=x+w*.42,b=base-h
        const ridge=[a-w,b+h,a-w*.78,b+h*.85,a-w*.6,b+h*.45,a-w*.48,b+h*.49,a-w*.3,b+h*.25,a-w*.2,b+h*.29,a,b,a+w*.14,b+h*.2,a+w*.2,b+h*.15,a+w*.49,b+h*.5,a+w*.59,b+h*.48,a+w,b+h]
        path([...ridge,a+w,250,a-w,250],pass?'#213964':'#3b5485')
        path([...ridge.slice(0,14),a-w*.13,b+h*.32,a-w*.09,b+h*.38,a-w*.53,b+h*.79,a-w*.39,b+h*.52,a-w*.68,b+h*.77,a-w*.54,b+h*.59],pass?'#395487':'#6076a5')
        path([...ridge.slice(6,22),a+w*.36,b+h*.42,a+w*.29,b+h*.42,a+w*.16,b+h*.27,a+w*.24,b+h*.51,a+w*.03,b+h*.19,a-w*.04,b+h*.22,a-w*.14,b+h*.37,a-w*.11,b+h*.24,a-w*.22,b+h*.34],pass?'#657eaa':'#91a3c5')
        x+=w*between(.76,1.67)
      }
    }
    for(let layer=0;layer<3;layer++){
      const tone=['#2c4771','#1b3660','#102a50'][layer]
      for(let x=0;x<W;x+=between(4,10)){
        const y=188+layer*13+11*Math.sin(x/92+layer*1.25)+5*Math.sin(x/41)
        const h=between(5,31)
        poly(tone,x-12,246,x-9,y+6,x-6,y-h*.16,x-4,y-h*.16,x,y-h,x+4,y-h*.32,x+3,y-h*.32,x+8,y,x+14,246)
      }
      if(layer!==2) for(let i=0;i<55;i++){
        const x=rand()*W,y=between(187,218)+layer*7, w=between(12,27)
        rect(x-w/2,y-9,w,19,'#203255')
        poly('#132849',x-w*.6,y-8,x-w*.22,y-18,x+w*.24,y-18,x+w*.6,y-8)
        line('#6386ac',1.6,x-w*.6,y-9,x-w*.22,y-18,x+w*.24,y-18)
        for(let j=0;j<3;j++) if(rand()>.28){
          const p=x-w*.38+j*w*.3
          rect(p,y-5,2.7,3.1,pick(['#ffb35c','#f6ba7f','#fff2b1'])); glow(p,y-5,7,'#ffa147',.37)
        }
      }
    }
  }
  function pine(x,y,h,lite=false){
    c.save();c.translate(x,y);c.scale(h/90,h/90)
    oval(-9,0,38,6,'#0b225234')
    rect(-3,-18,6,19,'#151f37')
    const tone=lite?['#102947','#174565','#346386','#78a6c7']:['#07182e','#0e304c','#204668','#557ca6']
    for(let i=0;i<4;i++){
      const a=-42-i*16,b=a+36-i*3,w=25-i*4, k=between(-3,3)
      poly(tone[0],-w,b-4,k,a,w,b-5,w*.57,b-5,w*.7,b-1,w*.23,b-2,1,b+2,-w*.45,b-1,-w*.33,b-5)
      poly(tone[1],k,a,-w,b-4,-w*.48,b-6,-w*.29,b-2,-w*.1,b-9,3,b-5,1,b-14)
      poly(tone[2],k,a+1,w*.8,b-10,w*.52,b-11,w*.7,b-7,2,b-11,-2,b-7,-w*.48,b-10,-w*.94,b-6)
      poly(tone[3],k,a,-w*.93,b-6,-w*.46,b-11,-w*.29,b-9,0,b-15,w*.49,b-12)
    }
    c.restore()
  }
  function snow(x,y,w){
    oval(x,y,w,w*.22,'#182f623f');oval(x,y-3,w*.92,w*.2,'#5875a0')
    oval(x-2,y-5,w*.74,w*.13,'#829ac0')
  }
  function fence(x,y,n){
    for(const dy of [-16,-8]){
      rect(x,y+dy,23*n,5,'#1a2944'); rect(x,y+dy,23*n,1.7,'#94a6ce')
    }
    for(let i=0;i<=n;i++){
      rect(x+23*i-2.5,y-21,5,22,'#17243e');rect(x+23*i-3,y-22,6,3,'#90abd5',1)
    }
  }
  function lamp(x,y,h=62,small=false){
    c.save();c.translate(x,y)
    oval(-3,1,11,3,'#13264b99')
    rect(-2.3,-h+4,4.6,h-4,'#101d36')
    rect(-1.7,-h+5,1,h*.8,'#67718b')
    rect(-4,-10,8,11,'#152038',1);rect(-6,-4,12,5,'#13203a',1)
    rect(-6,-h-3,12,17,'#19233c',2)
    poly('#13203b',-10,-h,0,-h-10,10,-h)
    rect(-4,-h,8,11,'#ffe6a0',2)
    line('#aac2e1',2,-8,-h-2,0,-h-9,8,-h-2)
    if(!small){
      poly('#ffbc4c14',-3,-h+6,3,-h+6,33,0,-33,0)
      glow(0,0,57,'#ffb750',.23,.32)
    }
    glow(0,-h+6,small?23:40,'#ffa340',.62);glow(0,-h+6,14,'#ffcc5c',.9)
    rect(-3,-h+1,6,9,'#fff8ca',1)
    c.restore()
  }
  function foot(y){
    return streamX+48*Math.cos(y*.014+1.2)+21*Math.sin(y*.026)
  }
  const widthAt=y=>19+(y-205)*.092
  function terrain(g){
    streamX=[817,676,760,919,633,856,571,878,884][g.level.index]
    rect(0,224,W,H-224,lin(224,H-224,'#263f6c','#466391','#3e5a88','#344f7c','#213b64'))
    for(let i=0;i<330;i++){
      const x=rand()*W,y=between(222,740),w=between(15,177)
      oval(x,y,w,w*between(.03,.17),pick(['#a9cfff08','#b4d7ff0d','#102f6317','#11295c16']))
    }
    for(let i=0;i<2100;i++){
      const x=rand()*W,y=between(223,728)
      rect(x,y,between(1,4),between(.5,1.8),pick(['#b6e1ff52','#21386341','#daeaff28','#0d244945']))
    }
    // 冰岸、溪水和反射
    for(const [edge,dy,f] of [[14,-2,'#6688b4'],[10,0,'#96b1d3'],[9,4,'#142c51'],[4,11,'#15294c'],[-1,14,lin(230,490,'#132f59','#154672','#156185','#153a67')]]){
      const a=[],b=[]
      for(let y=218;y<=740;y+=7){
        const x=foot(y),w=widthAt(y)+edge
        a.push(x-w-rand()*4,y+dy); b.unshift(x+w+rand()*4,y+dy)
      }
      path(a.concat(b),f)
    }
    for(let i=0;i<190;i++){
      const y=between(240,740),x=foot(y-13),w=widthAt(y-13)
      rect(x+between(-.81,.6)*w,y,between(.05,.45)*w,between(.6,2.6),pick(['#64c6e644','#b0eaff80','#68c1db42','#072b5833']),1)
    }
    for(let i=0;i<21;i++){
      const y=between(235,740)
      snow(foot(y)+pick([-1,1])*(widthAt(y)+14),y,between(6,19))
    }
    for(let x=-5;x<W;x+=between(6,21)){
      pine(x,between(220,245),between(22,59),rand()>.7)
    }
  }
  function signal(x,y,tone='#67ffb9'){
    rect(x-3,y-48,6,49,'#141e34',1); rect(x-6,y-5,12,6,'#19253d',1)
    for(let i=0;i<3;i++) rect(x-2.5,y-34+i*11,5,5,'#e6ded1')
    rect(x-9,y-64,18,33,'#101d31',8,'#68708a',2)
    rect(x-9,y-65,18,4,'#b9d1ed',2)
    dot(x,y-55,5,'#431f36');dot(x,y-42,5,tone); glow(x,y-42,21,tone,.6)
  }
  function windowAt(x,y,w,h,lit=true){
    rect(x-2,y-2,w+4,h+5,'#151d32')
    rect(x,y,w,h,lit?lin(y,h,'#ffad43','#ffe68e','#fff8c1'):'#334369')
    rect(x+w*.42,y,1.7,h,'#814834');rect(x,y+h*.33,w,1.3,'#995335')
    rect(x-3,y+h+1,w+6,2.3,'#809cc0')
    if(lit)glow(x+w/2,y+h/2,w*1.75,'#ff9c32',.38)
  }
  function lodge(x,y,s,theme,station=false){
    c.save();c.translate(x,y);c.scale(s,s)
    const roof=theme?.paint||pick(['#854151','#395174','#395f84','#834557'])
    const shade=theme?.dark||'#2a3051'
    oval(-2,2,81,9,'#0e224765')
    glow(-3,3,85,'#ffb657',.28,.24)
    rect(-61,-44,121,45,lin(-44,45,'#2a2138','#674034','#3e2931'),1,'#111a30',3)
    for(let i=0;i<9;i++)rect(-60,i*-4.6-3,119,1.4,'#b567432f')
    for(let i=0;i<5;i++)rect(i*29-59,-43,4,43,'#241a2a')
    rect(31,-80,12,30,'#5c3236');rect(30,-82,15,6,'#1a2941');rect(29,-83,17,3,'#b0c7e4',2)
    effects.push({x:x+37*s,y:y-83*s,s,phase:rand()*4})
    for(let i=0;i<4;i++) windowAt(-50+i*29,-31,15,21,station||rand()>.25)
    poly('#121c34',-73,-34,-50,-70,50,-70,73,-34)
    poly(shade,-70,-38,-50,-68,50,-68,70,-38)
    poly(roof,-68,-40,-50,-66,50,-66,68,-40)
    for(let i=0;i<7;i++)line('#1428544d',2,-49+i*16,-66,-65+i*21.5,-41)
    poly('#8ba7cc',-67,-45,-52,-71,52,-71,67,-46,54,-53,28,-51,14,-54,3,-48,-19,-54,-35,-52,-52,-56)
    line('#d2e2f4',3,-62,-55,-51,-71,50,-71,60,-58)
    rect(-71,-41,142,5,'#301e30',1)
    rect(-70,-42,140,3,roof,1)
    for(let i=-64;i<=65;i+=16){dot(i,-36,1.9,'#ffcf71');glow(i,-36,7,'#ffb13a',.53)}
    if(station){
      poly('#603637',-21,0,-21,-48,0,-73,21,-48,21,0)
      poly('#382331',-23,-30,-23,-48,0,-74,23,-48,23,-30)
      line('#1b1c35',9,-28,-44,0,-78,28,-44)
      line(roof,6,-28,-46,0,-79,28,-46)
      line('#d5e6fa',3.5,-28,-49,0,-82,28,-49)
      dot(0,-49,10.6,'#121e33');dot(0,-49,8.3,'#ffdf9b')
      line('#533343',1.7,0,-55,0,-49,5,-47)
      rect(-13,-32,26,32,'#201c31');windowAt(-9,-29,18,25)
      rect(-1,-29,2,26,'#62342c')
      rect(-20,-2,40,4,'#ad9cac')
      rect(-60,-5,120,4,'#1d2138')
      for(const i of [-63,-24,24,63])rect(i-1.8,-36,3.6,36,'#352336')
      for(const i of [-21,21]){glow(i,-25,19,'#ff962e',.74);rect(i-2,-29,4,8,'#fff2bc',1)}
      glow(0,-8,38,'#ffb83e',.21,.76)
    }else{
      rect(-12,-28,24,28,'#291f33')
      windowAt(-8,-25,16,17)
    }
    c.restore()
  }
  function tower(x,y,k){
    c.save();c.translate(x,y);c.scale(k,k)
    oval(0,1,44,7,'#162c51aa')
    for(const side of [-1,1]){
      line('#141e37',6,side*16,-67,side*23,1)
      line('#192643',4,side*20,-48,-side*21,-8)
      line('#38405b',1.1,side*20,-49,-side*21,-9)
    }
    rect(-30,-91,60,42,'#3b2938',3,'#16243c',3)
    for(let j=0;j<10;j++)rect(-29+j*6,-89,4,38,j<5?'#804946':'#5f373b')
    for(let i=0;i<3;i++)rect(-31,-87+i*16,62,4,'#25213a')
    rect(-39,-51,78,6,'#141e32');rect(-39,-52,78,2,'#7389ae')
    poly('#0b1b32',-38,-89,0,-115,38,-89)
    poly('#6583a9',-37,-94,0,-116,37,-94,15,-95,7,-98,-5,-94,-18,-97)
    line('#a9bfdf',2,-36,-95,0,-116,28,-100)
    rect(0,-120,2,8,'#29354d');dot(1,-121,2,'#f79468')
    c.restore()
  }
  function depot(n,g){
    const {x,y,id}=n, dest=stops[id]
    const k=g.ends.length>3?.84:1
    // 站台、钟楼和搪瓷站牌
    rect(x-119,y-25,297,19,'#172239',3)
    rect(x-119,y-29,297,12,'#647598',3)
    for(let i=0;i<18;i++) rect(x-113+i*16,y-19,9,2.6,'#ffd586')
    lodge(x-18,y-24,k,dest,true)
    lamp(x-102,y-24,57*k)
    for(const px of [x+86,x+162]) rect(px-3,y-59,6,36,'#152037',1)
    const sx=x+123, sy=y-56
    glow(sx,sy,77,dest.ink,.25,.7)
    rect(sx-63,sy-25,126,51,'#0b1427',9,'#091328',3)
    rect(sx-61,sy-23,122,46,dest.dark,7)
    rect(sx-60,sy-22,120,44,'#0713269c',6,dest.ink,2.5)
    motif(dest.icon,sx-36,sy,13,dest.ink)
    label(dest.name,sx+16,sy+1,24,'#fff9ea')
    glow(x-20,y-19,79,'#ff9d3b',.21,.43)
  }
  function tunnel(x,y){
    oval(22,y-8,132,39,'#10204388')
    poly('#192b48',-10,y+17,-10,y-142,24,y-153,60,y-127,88,y-76,112,y+9,45,y+16)
    poly('#48668e',-9,y-143,27,y-156,63,y-125,86,y-80,55,y-105,33,y-102,7,y-115)
    poly('#8fa9ce',-9,y-143,27,y-156,63,y-125,29,y-140,33,y-133,6,y-139)
    const a=56,b=y-33
    rect(1,b,110,46,'#0a1931');dot(a,b,55,'#0a1931')
    c.beginPath();c.arc(a,b,47,PI,TAU);c.lineWidth=15;c.strokeStyle='#425173';c.stroke()
    for(let j=0;j<13;j++){
      const t=PI+j*PI/12
      line('#1a2642',2,a+40*Math.cos(t),b+40*Math.sin(t),a+55*Math.cos(t),b+55*Math.sin(t))
    }
    rect(2,b-3,15,47,'#435678');rect(95,b-3,15,47,'#364664')
    for(let j=0;j<4;j++)for(const z of [2,95])rect(z,b+j*11,15,2,'#152441')
    rect(17,b,78,45,'#070e22');dot(a,b,39,'#070e22')
    c.beginPath();c.arc(a,b,55,PI+.19,TAU-.19);c.strokeStyle='#7c95b9';c.lineWidth=4;c.stroke()
    rect(42,b-56,28,15,'#1b2843',2,'#0b1834',2)
    line('#c6d3eb',3,41,b-65,55,b-66,69,b-65)
    dot(a,b-48,3.5,'#ffae4a');glow(a,b-47,24,'#ffae4a',.48)
    snow(102,y+11,23)
    signal(133,y-27)
  }
  function track(e,a,b,shift,w,f){
    function to(p){c.lineTo(p.x-Math.sin(p.a)*shift,p.y+Math.cos(p.a)*shift)}
    c.beginPath();to(sample(e,a))
    for(const p of e.pts) if(p.d>a&&p.d<b) to(p)
    to(sample(e,b));c.lineWidth=w;c.strokeStyle=f;c.stroke()
  }
  function bridge(e) {
    let a=1e6,b=-1
    for(let d=0;d<=e.len;d+=5){
      const {x,y}=sample(e,d)
      if(Math.abs(x-foot(y-10))<widthAt(y)+34){a=Math.min(a,d);b=d}
    }
    if(b<0)return
    c.save()
    c.lineCap='butt'
    track(e,a,b,14,57,'#07182a80');track(e,a,b,6,57,'#0a1525')
    track(e,a,b,1,54,'#634349');track(e,a,b,-2,49,'#282c41')
    for(let i=a;i<=b;i+=18){
      const p=sample(e,i)
      c.save();c.translate(p.x,p.y);c.rotate(p.a)
      rect(-3,-28,6,59,'#201f34');rect(-2,-29,4,3,'#b6cbe5')
      c.restore()
    }
    track(e,a,b,-26,3,'#8a94a8');track(e,a,b,23,4,'#a06a5d')
    for(let i=a+4;i<=b;i+=30){
      const p=sample(e,i)
      dot(p.x-24*Math.sin(p.a),p.y+24*Math.cos(p.a),2,'#ffbb68')
      glow(p.x-24*Math.sin(p.a),p.y+24*Math.cos(p.a),10,'#ffac4d',.52)
    }
    c.restore()
  }
  function rails(g){
    const all=g.edges.concat(g.starts.map(n=>({len:154,pts:[{d:0,x:n.x-154,y:n.y,a:0},{d:154,x:n.x,y:n.y,a:0}]})))
    g.edges.forEach(bridge)
    for(const [sh,w,f] of [[3,36,'#12234063'],[1,32,'#132640'],[0,28,'#303a50'],[0,22,'#1c2438']]){
      for(const e of all)track(e,0,e.len,sh,w,f)
    }
    for(const e of all){
      for(let d=0;d<e.len;d+=12){
        const p=sample(e,d)
        c.save(); c.translate(p.x,p.y); c.rotate(p.a)
        rect(-3,-13,6,26,'#0e1728',1); rect(-3,-12,5,24,'#6b5760',1)
        rect(-3,-11,1.3,22,'#937166'); c.restore()
      }
    }
    for(const [dy,w,f] of [[1,5,'#131c36'],[.4,3.5,'#687d9f'],[-.6,1.7,'#cfdbed']]){
      for(const e of all) for(const side of [-7,7])track(e,0,e.len,dy+side,w,f)
    }
  }
  function scenery(g){
    const objects=[],occupied=[]
    const add=(y,draw)=>objects.push({y,draw})
    const free=(x,y,rx,h)=>{
      if(Math.abs(foot(y)-x)<rx+widthAt(y)+19||x>1092&&x<1416&&y-h<655||x<240&&y<635)return false
      for(const box of occupied) if(Math.abs(x-box.x)<rx+box.rx&&y>box.y-box.h-12&&y-h<box.y+12)return false
      for(const e of g.edges)for(let j=0;j<e.pts.length;j+=4){
        const p=e.pts[j]
        if(Math.abs(p.x-x)<rx+27 && p.y<y+59&&p.y>y-h-42)return false
      }
      for(const sw of g.switches) if(Math.abs(x-sw.x)<rx+43&&sw.y-53<y+42&&sw.y>y-h-35)return false
      return true
    }
    function group(x,y,h,w,draw){
      occupied.push({x,y,rx:w,h}); add(y,draw)
    }
    for(const n of g.starts){
      add(n.y,()=>tunnel(50,n.y))
      for(let j=0;j<5;j++){
        const x=between(1,99),y=n.y-between(101,129),h=between(42,111)
        add(y,()=>pine(x,y,h))
      }
    }
    if(g.level.index===0){
      group(315,334,148,154,()=>{
        fence(177,335,11);lodge(226,318,.82);lodge(352,308,.67);tower(448,332,.97)
        lamp(292,333,53);pine(149,337,106);pine(386,344,77);pine(186,351,65)
      })
      group(508,638,106,152,()=>{
        fence(382,644,9);lodge(417,604,.74);lodge(535,625,.98)
        lamp(468,646,53);pine(627,630,114);pine(600,646,69);pine(359,642,94)
      })
      group(1126,459,86,82,()=>{pine(1132,457,99);pine(1097,463,72,true);pine(1177,450,59);snow(1153,467,20)})
      group(1306,451,91,82,()=>{lodge(1300,439,.79);fence(1218,459,7);lamp(1351,464,51)})
    }
    const plugs=[...g.starts].sort((a,b)=>a.y-b.y)
    for(let i=0;i<10;i++){
      const x=between(-14,169),y=between(plugs.at(-1).y+115,730),h=between(58,139)
      add(y,()=>pine(x,y,h,i%3===0))
    }
    for(let i=0;i<65;i++){
      const x=between(245,1050),y=between(273,648),k=between(.47,.79)
      if(free(x,y,k*75,k*90)){
        group(x,y,k*79,74*k,()=>i%6===0?tower(x,y,k):lodge(x,y,k))
        if(occupied.length>=6)break
      }
    }
    for(let i=0;i<400;i++){
      const x=between(0,1450),y=between(224,747),h=between(27,105)
      if(!free(x,y,h*.22,h))continue
      if(i<20)group(x,y,25,38,()=>fence(x-38,y,3))
      else if(i%7===0)group(x,y,45,21,()=>lamp(x,y,between(37,56),true))
      else group(x,y,h*.26,h*.14,()=>pine(x,y,h,i%3>0))
    }
    for(let i=0;i<80;i++){
      const x=rand()*W,y=between(240,730)
      if(free(x,y,7,9))add(y,()=>snow(x,y,between(6,18)))
    }
    for(const n of g.ends){
      add(n.y,()=>depot(n,g))
      for(let i=0;i<4;i++){
        const x=between(1408,1474),y=between(n.y-70,n.y+28)
        add(y,()=>pine(x,y,between(52,130),i%2))
      }
    }
    for(let x=-15;x<1465;x+=between(14,44)){
      const y=between(741,816),h=between(83,199)*(.55+.45*Math.abs(x-720)/720)
      if(Math.abs(x-foot(y))<86||x>220&&x<1210&&y-h<651||y-h<g.starts.at(-1).y+54)continue
      add(y,()=>pine(x,y,h))
    }
    objects.sort((a,b)=>a.y-b.y).forEach(o=>o.draw())
    rails(g)
    for(const {x,y} of g.ends){
      for(const side of [-1,1])line('#101a2c',4,x+24,y+side*9,x+10,y+side*10)
      rect(x+6,y-14,10,28,'#111a2e',2)
      for(let i=0;i<3;i++)rect(x+8,y-12+i*9,6,5,'#ff9563',1)
      rect(x+6,y-14,10,2,'#dfebfa',1)
    }
    for(const n of g.starts){
      for(let x=12;x<55;x+=7)rect(x,n.y-12,7,24,'#070e22')
      const shade=c.createLinearGradient(49,0,101,0);shade.addColorStop(0,'#070e22');shade.addColorStop(1,'#070e2200')
      rect(49,n.y-24,54,42,shade)
      pine(24,n.y+62,78);pine(1,n.y+56,117)
      lamp(271,n.y-33,58)
      fence(127,n.y+54,5)
    }
    rect(0,616,W,104,lin(616,104,'#07172b00','#03102770'))
    rect(0,0,W,105,lin(0,105,'#030b1f97','#07152a00'))
  }
  const body='#081529',cream='#fff1c9'
  const p1={},p2={},head={},tail={}
  function wheel(x,y,r,t){
    c.save(); c.translate(x,y); c.rotate(t/r)
    dot(0,0,r+1,body);dot(0,0,r,'#808fa1');dot(0,0,r-1.7,'#1c2438')
    if(r>7)for(let j=0;j<4;j++){c.rotate(PI/4);rect(-.85,2-r,1.7,r*2-4,'#5c667a')}
    dot(0,0,r*.37,'#de9a62');dot(0,0,r*.17,'#fdde96');c.restore()
  }
  function coach(dest,km){
    const {paint,dark}=dest
    rect(-32,-9,63,6,body,1)
    for(const x of [-21,-12,12,21])wheel(x,-1,5.5,km)
    rect(-29,-32,58,29,body,3)
    rect(-27,-30,54,24,paint,2)
    rect(-27,-12,54,6,dark)
    rect(-26,-14,52,2,'#ffdb88')
    for(let x=-23;x<22;x+=10){
      rect(x-1,-27,9,12,dark,1);rect(x,-26,7,9,lin(-26,10,'#ffb657','#fff4b5'),1)
      glow(x+4,-22,9,'#ffbe52',.42)
    }
    rect(-31,-36,62,7,body,3);rect(-29,-36,58,3,'#627391',2)
    rect(-24,-37,48,1.7,'#9cb2cd',1)
    dot(-29,-11,2.5,'#ff4a35');glow(-29,-11,11,'#ff5544',.55)
  }
  function locomotive(dest,km){
    const {paint,dark,ink}=dest
    const light=c.createLinearGradient(30,-18,155,-5)
    light.addColorStop(0,'#ffdb7d8c');light.addColorStop(.45,'#ffdb7d27');light.addColorStop(1,'#ffdb7d00')
    poly(light,30,-22,147,-35,153,11,30,-16)
    glow(94,0,67,'#ffd56d',.18,.25)
    rect(-38,-6,75,7,body,1)
    poly('#101628',25,1,39,2,31,-10,25,-10)
    rect(-28,-32,32,25,dark,3,body,2)
    rect(-30,-43,28,35,paint,3,body,2.4)
    rect(-26,-38,20,15,dark,3)
    rect(-24,-36,16,11,'#ffde8e',2);rect(-17,-36,2,11,'#6e3a32');glow(-16,-30,13,'#ffb440',.45)
    rect(-34,-47,36,7,body,3);rect(-33,-47,34,3,'#6b7b99',2);rect(-30,-48,28,1.4,'#dee9f6',1)
    rect(2,-37,9,11,'#cd7838',3,body,1.8);rect(3,-37,7,4,'#ffdb83',2)
    rect(15,-43,11,21,body,1)
    rect(17,-43,3,16,'#414961')
    rect(12,-45,17,6,'#0a182c',2);rect(12,-44,17,2,'#df9959')
    rect(-6,-30,38,23,lin(-30,23,ink,paint,dark),6,body,2)
    for(const x of [0,14,23]){rect(x,-29,3,21,'#172034');rect(x,-28,2.3,6,'#f1bd75')}
    rect(25,-30,8,22,body,4)
    rect(-32,-13,66,7,paint,1,body,1.7)
    rect(-32,-13,65,2.4,cream)
    for(const x of [-18,1])wheel(x,-2,9,km)
    for(const x of [16,26])wheel(x,-1,5.6,km)
    const ax=3*Math.cos(km/9),ay=-2+3*Math.sin(km/9)
    line('#d5c7b4',2.7,-18+ax,ay,1+ax,ay,13,-4)
    glow(32,-20,28,'#ffad40',.65); dot(32,-20,5,'#ffd073');dot(33,-20,3.4,'#fffeda')
    motif(dest.icon,-17,-18,4.5,'#fff2d5')
  }
  function train(g,tr,t){
    const dest=stops[tr.to]
    atCar(tr,29,p1);atCar(tr,92,p2);atCar(tr,0,head);atCar(tr,117,tail)
    const km=(g.tick-tr.spawn)*g.stepSize
    c.save()
    if(tr.state==='home') c.globalAlpha=Math.max(0,1-(g.tick-tr.arrival)/38)
    line('#030c1b77',19,tail.x,tail.y+3,p2.x,p2.y+3,p1.x,p1.y+3,head.x,head.y+3)
    c.save();c.translate(p2.x,p2.y);c.rotate(p2.a);coach(dest,km);c.restore()
    c.save();c.translate(p1.x,p1.y);c.rotate(p1.a);locomotive(dest,km);c.restore()
    const ax=p1.x+20*Math.cos(p1.a)+45*Math.sin(p1.a),ay=p1.y+20*Math.sin(p1.a)-45*Math.cos(p1.a)
    for(let i=0;i<9;i++){
      const f=(t*.64+i/9)%1
      const x=ax-f*69+Math.sin(14*f+t*1.6)*6,y=ay-f*42+4*Math.sin(7*f+t)
      dot(x,y,3+f*12,color('#d9eaff',.52*(1-f)**1.2))
    }
    // 车顶徽章与站牌共用同一图案
    const x=p2.x-6+Math.sin(p2.a)*47
    let y=p2.y-67+1.5*Math.sin(t*3+tr.i)
    // 过岔时上提车徽，让岔位与按钮在整个通过过程中保持可见。
    for(const n of g.switches){
      const dx=Math.abs(x-n.x),dy=Math.abs(y-(n.y-65))
      if(dx<76&&dy<72)y-=58*(1+Math.cos(PI*dx/76))*.5*Math.max(0,1-dy/72)
    }
    c.translate(x,y);c.scale(1,aspect);c.translate(-x,-y)
    glow(x,y,29,dest.ink,.47)
    poly(body,x-8,y+14,x,y+28,x+8,y+14)
    dot(x,y,20,body);dot(x,y,17,dest.dark);ring(x,y,17.3,dest.ink,2.4)
    motif(dest.icon,x,y,10.8,dest.ink)
    c.restore()
  }
  function highlight(n,t){
    const e=n.outs[n.state]
    const d=Math.max(20,Math.min(160,e.len*.72))
    track(e,0,d,0,14,'#ffb63433')
    track(e,0,d,0,5,'#ffa52a')
    track(e,0,d,0,2.25,'#ffee97')
    for(let i=0;i<3;i++){
      const f=(i/3+t*.42)%1
      const p=sample(e,25+f*(d-23),head)
      c.save();c.translate(p.x,p.y);c.rotate(p.a)
      c.globalAlpha=.25+Math.sin(PI*f)*.75
      line('#22182b',6,-4,-5,3,0,-4,5)
      line('#ffe281',3.7,-4,-5,3,0,-4,5);c.restore()
    }
    dot(n.x,n.y,11,body);ring(n.x,n.y,9,'#ffbd42',3);dot(n.x,n.y,5,'#ffdd8a')
    glow(n.x,n.y,26,'#ffac3c',.44)
  }
  function turnout(n,t,over,focus){
    const x=n.x,y=n.y-65,k=over?1.09:1
    line(body,7,x,y,x,n.y-9);line('#f3bd58',3,x,y,x,n.y-9)
    c.save();c.translate(x,y)
    c.scale(k*rScale,k*rScale*aspect)
    const f=Math.max(0,1-(t-n.pulse)/.48)||0
    if(f>0)ring(0,0,32+(1-f)*17,color('#ffe29a',f),2)
    glow(0,0,50,'#ffba3a',.32+.09*Math.sin(3*t))
    if(focus)ring(0,0,36,'#fff8e7',2)
    dot(0,3,30,'#091528');dot(0,0,29,'#3f2932');dot(0,0,27,'#b16d24')
    dot(0,-2,25.8,lin(-28,55,over?'#fff9b2':'#ffed9b','#ffc349','#f2a032'))
    ring(0,-2,24,'#ffe593',1.5)
    c.save();c.translate(0,-2); c.scale(1,n.state?1:-1)
    line('#9c652d',3.6,-12,0,-5,0,3,-8,10,-8)
    line('#1b2132',5,-13,0,-5,0,4,9,13,9)
    line('#1b2132',4.5,7,3,13,9,7,15)
    c.restore()
    dot(-22,-20,12.6,'#0c1930');ring(-22,-20,11,'#ffcf70',1.7)
    label(n.id,-22,-19,15,'#fff4cb',700,'Arial')
    c.restore()
  }
  function create(canvas,bg){
    let w=0,h=0,snowfall=[],t=0,ambient=0
    const ctx=canvas.getContext('2d')
    const back=bg.getContext('2d',{alpha:false})
    function setup(g){
      const bounds=canvas.getBoundingClientRect()
      const dpr=Math.min(window.devicePixelRatio||1,2,2450/bounds.width)
      w=Math.round(bounds.width*dpr);h=Math.round(bounds.height*dpr)
      if(!w||!h) return
      aspect=Math.max(.76,Math.min(1.24,w/(2*h)))
      rScale=Math.max(1,Math.min(1.25,890/bounds.width))
      for(const layer of [canvas,bg]){layer.width=w;layer.height=h}
      for(const layer of [ctx,back]){
        layer.setTransform(w/W,0,0,h/H,0,0)
        layer.lineCap='round';layer.lineJoin='round'
      }
      effects=[];seed=971+g.level.index*12657
      c=back
      sky(g);terrain(g);scenery(g)
      snowfall=Array.from({length:128},()=>({x:rand()*W,y:rand()*H,r:between(.42,2.1),speed:between(12,32),alpha:between(.18,.8)}))
      t=0;ambient=0
      c=ctx
      frame(g,0)
    }
    function frame(g,dt,hover=null,focus=null,reduced=false){
      if(!w||!h)return
      const frozen=g.phase==='paused'
      if(!frozen && !g.done)t+=dt
      if(!frozen&&!reduced)ambient+=dt
      c=ctx
      c.clearRect(-1,-1,W+2,H+2)
      for(const p of effects){
        for(let i=0;i<5;i++){
          const f=(ambient*.23+p.phase+i/5)%1
          const x=p.x-30*f*p.s+5*Math.sin(f*8+ambient+p.phase)*p.s,y=p.y-f*66*p.s
          dot(x,y,(3+f*10)*p.s,color('#c7daee',.36*(1-f)))
        }
      }
      for(const n of g.joins){
        const used=n.last&&(g.tick-n.last.at)*g.stepSize<Rail.CLEAR
        c.save();c.translate(n.x,n.y)
        path([-14,0,0,-14,14,0,0,14],used?'#873437':'#12223a',used?'#ff9364':'#c2e1f2',2)
        dot(0,0,4,used?'#ffa05c':'#a6cfee')
        if(used)glow(0,0,25,'#ff984c',.49)
        c.restore()
      }
      for(const n of g.switches){highlight(n,reduced?0:t);turnout(n,t,n.id===hover,n.id===focus)}
      for(const tr of g.trains){
        if(tr.state==='rail'||tr.state==='home'&&g.tick-tr.arrival<=38)train(g,tr,reduced?0:t)
        if(tr.state==='home'&&g.tick-tr.arrival<65){
          const n=g.nodes[tr.to],e=(g.tick-tr.arrival)/65
          glow(n.x,n.y-18,88,stops[tr.to].ink,.6*(1-e))
          c.save();c.globalAlpha=1-e
          for(let j=0;j<12;j++){
            const a=TAU*j/12
            const x=n.x+Math.cos(a)*66*e,y=n.y-35+Math.sin(a)*40*e-32*e
            line(j%2?'#fffacf':stops[tr.to].ink,3,x,y,x+Math.cos(a)*7,y+Math.sin(a)*5)
          }
          c.restore()
        }
      }
      if(g.issue){
        const {n,type}=g.issue
        const pos=type==='collision'?atCar(g.issue.tr,0,head):n
        glow(pos.x,pos.y,81,'#ff4a35',.79);ring(pos.x,pos.y,34,'#ff7358',4)
        const x=Math.min(pos.x,1280)
        rect(x-64,n.y+38,128,36,'#601f32',12,'#ff815d',2)
        label(type==='wrong'?'错站':'汇入冲突',x,n.y+57,20,'#fff2da')
      }
      if(!reduced){
        for(const p of snowfall){
          const y=(p.y+ambient*p.speed)%H
          const x=(p.x+W+Math.cos(.7*ambient+p.y)*6-ambient*5%W)%W
          c.globalAlpha=p.alpha;dot(x,y,p.r,'#eaf6ff')
        }
        c.globalAlpha=1
      }
    }
    return {setup,frame,get clock(){return t}}
  }
  return {create}
})()

