/* 分片传输（卡 tmwlhcc4w）：把"首屏需要的层"与"其余子树"切开，纯函数、可单测。 */
'use strict';

/**
 * 按层切一棵项目树。
 *
 * 口径（与渲染层 `lazyPrune` 的"前 depth 层"一致，但这里只切**传输**，不动渲染）：
 *   `shown` = 深度 < depth 的部分（根算第 0 层，默认 depth=2 ⇒ 根 + 两层）；
 *   `rest`  = 每个边界父节点的**直接子节点数组**（每项都是完整子树），按父 id 分组。
 *
 * 为什么切在这里而不是渲染层：渲染层拿到的是"已经跨进程复制过的对象"，
 * 切得再早也省不了传输 —— 只有主进程不把整棵树放进 IPC，才真的省下那 360ms。
 *
 * 纯函数纪律：不读写文件、不改入参（返回值里的节点是新对象，但**共享**未剪枝字段的引用，
 * 调用方不要原地改它们）。
 *
 * @param {object} root 项目树（`{data:{…}}` 或直接的根节点）
 * @param {number} [depth=2] 保留的层数（≥1）
 * @returns {{shown:object, rest:Array<{pid:string, kids:Array}>, shownNodes:number, restNodes:number, totalNodes:number}}
 */
function splitTree(root, depth) {
  const d = (typeof depth === 'number' && depth >= 1) ? depth : 2;
  const wrapper = (root && root.data) ? root : { data: root };
  const rest = [];
  let shownNodes = 0;
  let restNodes = 0;

  function countAll(n) {
    let c = 1;
    const ks = Array.isArray(n && n.children) ? n.children : [];
    for (let i = 0; i < ks.length; i += 1) c += countAll(ks[i]);
    return c;
  }

  function cut(node, level) {
    shownNodes += 1;
    const kids = Array.isArray(node.children) ? node.children : [];
    if (level >= d - 1 && kids.length) {
      /* 边界：孩子不进 shown，整批进 rest（按父 id 分组，便于渲染层直接塞进 pendingSubtrees） */
      rest.push({ pid: String(node.id), kids: kids });
      for (let i = 0; i < kids.length; i += 1) restNodes += countAll(kids[i]);
      const bare = Object.assign({}, node);
      delete bare.children;
      bare.expanded = false;      // 与 lazyPrune 同一口径：没传下去的子树 = 折叠
      return bare;
    }
    const out = Object.assign({}, node);
    if (kids.length) out.children = kids.map((c) => cut(c, level + 1));
    else delete out.children;
    return out;
  }

  const shownData = cut(wrapper.data, 0);
  const shown = Object.assign({}, wrapper, { data: shownData });
  return {
    shown: shown,
    rest: rest,
    shownNodes: shownNodes,
    restNodes: restNodes,
    totalNodes: shownNodes + restNodes
  };
}

module.exports = { splitTree };
