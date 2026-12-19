// Answers are fixed, independently worked examples. The step points into the same
// trace that the explorer uses. Each answer can be checked in the live replay.
const questions = [
  {
    skin:'park', algorithm:'BFS', step:3, prompt:'从 A 出发，刚检查完 A 的所有邻点时，队列里从队首到队尾依次是什么？',
    choices:['C、B','B、C','A、B、C','B、D、E'], answer:1,
    why:'A 已经出队。按字母顺序先把 B 入队，再把 C 入队。BFS 不会因为 AC 较轻就先选 C。'
  },
  {
    skin:'park', algorithm:'BFS', step:15, prompt:'从 A 到 G，BFS 第一次找到的路径经过几条边？',
    choices:['2 条','4 条','3 条','5 条'], answer:2,
    why:'G 在第 3 层。沿前驱反向追踪可得 A → B → E → G，共 3 条边。'
  },
  {
    skin:'park', algorithm:'DFS', step:3, prompt:'从 A 开始深度优先遍历，每次选字母最小的未访问邻点。第 4 个访问的顶点是哪个？',
    choices:['C','D','E','F'], answer:0,
    why:'先访问 A、B、D。D 的邻点中 B 已访问，剩下的 C、E、F 中应先访问 C。'
  },
  {
    skin:'park', algorithm:'DFS', step:7, prompt:'从 A 出发，沿 DFS 首次到达 G 后，G 没有新邻点。弹出 G 后，栈顶是哪个顶点？',
    choices:['A','D','F','E'], answer:3,
    why:'到达顺序为 A、B、D、C、F、E、G。G 出栈后回到它的父节点 E。'
  },
  {
    skin:'park', algorithm:'Dijkstra', goal:'F', step:10, prompt:'从 A 出发，目前到 F 的距离是 10。刚确定 D 的距离为 4，用边 DF 更新后，到 F 的距离是多少？',
    choices:['4','8','10','12'], answer:1,
    why:'经 D 到 F 的距离为 4 + 4 = 8，比原来的 10 小。因此前驱改为 D，距离改为 8。'
  },
  {
    skin:'park', algorithm:'Dijkstra', step:19, prompt:'从西门 A 到东门 G，最小的路径权重是多少？',
    choices:['3','8','9','14'], answer:2,
    why:'走 A → C → D → F → G，总权重是 2 + 2 + 4 + 1 = 9。BFS 找到的 3 条边路线权重为 14。'
  },
  {
    skin:'ridge', algorithm:'Dijkstra', goal:'F', step:12, prompt:'从 A 出发，经 D 和经 E 到 F 的距离都为 5。按图巡的并列规则，F 最终保留谁作为前驱？',
    choices:['D','E','B','没有前驱'], answer:0,
    why:'零权边使 D 和 E 的距离都为 2。按字母顺序先确定 D，经 E 得到等长路径时不改前驱。'
  },
  {
    skin:'isles', algorithm:'Dijkstra', step:10, prompt:'从渡口 A 出发，计算结束时孤港 G 的距离是多少？',
    choices:['0','5','9','∞（不可达）'], answer:3,
    why:'A 只能到达 B、C、D。G 在另一块连通区域中，距离保持为 ∞，也没有前驱。'
  }
];
if(typeof module === 'object' && module.exports) module.exports = questions;

