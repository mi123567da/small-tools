'use strict';
const Graph = (() => {
  const algorithms = ['BFS', 'DFS', 'Dijkstra'];
  const skins = ['park', 'isles', 'ridge', 'paper'];
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const limits = {nodes: 20, edges: 60, maxWeight: 999, name: 6, fileSize: 100 * 1024};
  const key = (a, b) => a < b ? a + b : b + a;
  const byId = (a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1;
  const bounds = {left: 50, right: 910, top: 63, bottom: 462};
  const inBounds = (x, y) => x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) >= 79;
  const okText = (s, size) => typeof s === 'string' && [...s].length <= size
    && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(s);

  function check(input) {
    const fail = message => {throw new Error(message)};
    if (!input || input.format !== 'tuxun/1') fail('请使用图巡导出的 JSON 文件，版本为 tuxun/1。');
    const {name, skin, nodes, edges, start, goal, algorithm, step} = input;
    if (!okText(name, 18) || !name.trim() || !skins.includes(skin)) fail('地图名称或底图无效。');
    if (!Array.isArray(nodes) || nodes.length > limits.nodes) fail('地图最多可有 20 个顶点。');
    if (!Array.isArray(edges) || edges.length > limits.edges) fail('地图最多可有 60 条边。');
    const ids = new Set(), pairs = new Set(), points = [];
    for (const n of nodes) {
      if (!n || typeof n.id !== 'string' || !/^[A-Z]$/.test(n.id) || ids.has(n.id)) fail('顶点编号必须是互不重复的大写英文字母。');
      if (!okText(n.name, limits.name)) fail('顶点名称限 6 个字符。');
      if (![n.x, n.y].every(Number.isFinite) || !inBounds(n.x, n.y)) fail('顶点坐标超出画布。');
      if (!points.every(p => apart(p, n))) fail('有两个顶点过近，请调整坐标。');
      points.push({id:n.id, name:n.name.trim(), x:n.x, y:n.y});
      ids.add(n.id);
    }
    const links = edges.map(e => {
      if (!e || !ids.has(e.a) || !ids.has(e.b)) fail('边引用了不存在的顶点。');
      const id = key(e.a, e.b);
      if (e.a === e.b || pairs.has(id)) fail('无向图不支持自环或重复边。');
      if (!Number.isInteger(e.w) || e.w < 0 || e.w > limits.maxWeight) fail('边权必须是 0 至 999 的整数。');
      pairs.add(id);
      return {a:id[0], b:id[1], w:e.w};
    });
    if (![start, goal].every(v => ids.size ? ids.has(v) : v === null)) fail('起点或终点不在地图中。');
    if (!algorithms.includes(algorithm) || !Number.isInteger(step) || step < 0) fail('算法或回放步数无效。');
    const map = {format:'tuxun/1', name:name.trim(), skin, nodes:points.sort(byId), edges:links, start, goal, algorithm, step};
    if (step >= simulate(map).length) fail('回放步数超过了这张图的实际步数。');
    return map;
  }

  function makeMap(name, skin, nodes, edges) {
    const points = nodes.map(([name, x, y], i) => ({id:letters[i], name, x, y}));
    return check({format:'tuxun/1', name, skin, nodes:points,
      edges:edges.map(([k, w]) => ({a:k[0], b:k[1], w})),
      start:points[0]?.id ?? null, goal:points.at(-1)?.id ?? null, algorithm:'Dijkstra', step:0});
  }

  function preset(skin) {
    if (skin === 'park') return makeMap('青屿公园', skin, [
      ['西门',106,260], ['花圃',281,106], ['茶室',285,406], ['钟塔',475,244],
      ['书屋',658,103], ['松林',674,402], ['东门',854,251]
    ], [['AB',5], ['AC',2], ['BD',2], ['BE',4], ['CD',2], ['CF',8],
        ['DE',3], ['DF',4], ['EF',2], ['EG',5], ['FG',1]]);
    if (skin === 'isles') return makeMap('潮汐群岛', skin, [
      ['渡口',105,241], ['北岸',282,106], ['盐田',273,398], ['灯塔',464,239],
      ['沙洲',700,138], ['栈桥',655,393], ['孤港',849,285]
    ], [['AB',3], ['AC',3], ['BD',4], ['CD',2], ['BC',1], ['EF',2], ['FG',3], ['EG',6]]);
    if (skin === 'ridge') return makeMap('云岭步道', skin, [
      ['山脚',100,256], ['竹径',295,106], ['石阶',295,406], ['索道',503,107],
      ['清泉',503,405], ['望亭',666,254], ['云顶',858,254]
    ], [['AB',2], ['AC',2], ['BD',0], ['CE',0], ['DF',3], ['EF',3], ['FG',1], ['DE',2]]);
    return makeMap('空白画布', 'paper', [], []);
  }

  // Events are snapshots so playback, seeking and questions always use the same history.
  function simulate(map) {
    const {algorithm, nodes, edges, start} = map;
    const ids = nodes.map(n => n.id).sort();
    const adj = Object.fromEntries(ids.map(id => [id, []]));
    const dist = Object.fromEntries(ids.map(id => [id, Infinity]));
    const prev = Object.fromEntries(ids.map(id => [id, null]));
    for (const {a, b, w} of edges) {
      adj[a].push({id:b, w});
      adj[b].push({id:a, w});
    }
    Object.values(adj).forEach(ns => ns.sort(byId));
    const frames = [], done = [], pending = [], order = [];
    const save = (kind, title, reason, current=null, edge=null, focus=current) => {
      frames.push({kind, title, reason, current, edge, focus,
        dist:{...dist}, prev:{...prev}, done:[...done], pending:[...pending], order:[...order]});
    };
    if (!start) {
      save('empty', '从一个顶点开始', '选择「加点」并点击画布，再用「连边」连接两个顶点。');
      return frames;
    }
    dist[start] = 0;
    if (algorithm === 'Dijkstra') {
      pending.push(start);
      save('init','初始化距离',`从 ${start} 出发，到自身的距离为 0。其余顶点暂时记为 ∞，每次选出距离最小的待选点。`,start);
      while (pending.length) {
        pending.sort((a,b) => dist[a]-dist[b] || a.charCodeAt(0)-b.charCodeAt(0));
        const u = pending.shift();
        const ties = pending.filter(v => dist[v] === dist[u]);
        done.push(u);
        order.push(u);
        const why = ties.length ? `${[u,...ties].join('、')} 同为最小值 ${dist[u]}，按字母顺序先选 ${u}。`
          : `${u} 的暂定距离 ${dist[u]} 最小。所有边权都非负，之后不会找到更短的路。`;
        save('settle',`确定 ${u} 的最短距离`,why,u);
        for (const {id:v,w} of adj[u]) {
          if (done.includes(v)) continue;
          const d = dist[u]+w, old = dist[v];
          const formula = `${dist[u]} + ${w} = ${d}`;
          if (d < old) {
            dist[v] = d;
            prev[v] = u;
            if (!pending.includes(v)) pending.push(v);
            const compare = old === Infinity ? `首次到达 ${v}` : `比原来的 ${old} 更短`;
            save('relax',`更新 ${v} 的距离`,`经 ${u} 到 ${v}，${formula}。${compare}，把 ${v} 的前驱记为 ${u}。`,u,key(u,v),v);
          } else {
            const compare = d === old ? `与已有距离相同，保留先找到的前驱 ${prev[v]}` : `大于已有距离 ${old}，保留原路线`;
            save('keep',`保留 ${v} 的距离`,`经 ${u} 到 ${v}，${formula}。${compare}。`,u,key(u,v),v);
          }
        }
      }
    } else if (algorithm === 'BFS') {
      pending.push(start);
      order.push(start);
      save('init','起点入队',`${start} 位于第 0 层。入队时就标记为已发现，按先进先出逐层扩展，不考虑边权。`,start);
      while (pending.length) {
        const u = pending.shift();
        done.push(u);
        save('dequeue',`${u} 出队`,`取出队首 ${u}，按字母顺序检查它的邻点。新发现的点追加到队尾。`,u);
        for (const {id:v} of adj[u]) {
          if (dist[v] !== Infinity) {
            // One explanation for each cross edge, without repeating the parent edge.
            if (!done.includes(v)) save('seen',`跳过 ${v}`,`${v} 已经在队列中。首次入队时已找到边数最少的路径，无需重复入队。`,u,key(u,v),v);
            continue;
          }
          dist[v] = dist[u]+1;
          prev[v] = u;
          pending.push(v);
          order.push(v);
          save('enqueue',`${v} 入队`,`从 ${u} 首次发现 ${v}。经过的边数加 1，${v} 在第 ${dist[v]} 层，排到队尾。`,u,key(u,v),v);
        }
      }
    } else {
      pending.push(start);
      order.push(start);
      save('init','起点入栈',`先访问 ${start}。总从栈顶选字母最小的未访问邻点，走不通时沿原路回退。`,start);
      while (pending.length) {
        const u = pending.at(-1);
        const next = adj[u].find(n => dist[n.id] === Infinity);
        if (next) {
          const v = next.id;
          prev[v] = u;
          dist[v] = dist[u]+1;
          pending.push(v);
          order.push(v);
          save('push',`深入到 ${v}`,`${v} 是 ${u} 尚未访问的邻点中字母最小的。把 ${v} 压入栈顶，继续向深处走。`,v,key(u,v));
        } else {
          pending.pop();
          done.push(u);
          const v = pending.at(-1);
          save('pop',`${u} 出栈`,`${u} 已没有未访问的邻点。${v ? `回到 ${v}，寻找下一条分支。` : '栈已空，回溯结束。'}`,v ?? null,v ? key(u,v) : null,u);
        }
      }
    }
    const missing = ids.filter(v => dist[v] === Infinity);
    const end = algorithm === 'Dijkstra' ? '没有可确定的新顶点' : algorithm === 'BFS' ? '队列已空' : '所有分支已回溯';
    const summary = missing.length ? `从 ${start} 无法到达 ${missing.join('、')}。`
      : algorithm === 'DFS' ? '已访问所有顶点。首次发现的路径未必最短。' :
        algorithm === 'BFS' ? '每个顶点的层数就是从起点出发的最少边数。' : '所有顶点的最短距离均已确定。';
    save('end',algorithm === 'Dijkstra' ? '计算完成' : '遍历完成',`${end}。${summary}`);
    return frames;
  }

  function route(frame, goal) {
    if (!goal || !Number.isFinite(frame.dist[goal])) return [];
    const out = [];
    for (let v = goal; v; v = frame.prev[v]) out.unshift(v);
    return out;
  }

  return {algorithms, skins, letters, limits, key, byId, bounds, inBounds, apart, okText, check, preset, simulate, route};
})();
if (typeof module === 'object' && module.exports) module.exports = Graph;

