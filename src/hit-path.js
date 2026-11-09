/* ============================================================
 * src/hit-path.js — 命中节点的**消歧路径**（项目 › 祖先 › … › 自己）
 * ------------------------------------------------------------
 * 为什么需要：跨项目检索常有同名节点（"第一章""概述""小结"），只有 id 分不开是谁。
 * 本模块只做纯计算：给一棵树，产出 id → {path, depth, leaf}。
 *
 * 口径：
 *   · path = `项目名 › 祖先标题 › … › 自己标题`（根节点不进 path，它与项目名重复）；
 *   · depth = 根为 0（与检索/界面同一条深度语义）；
 *   · leaf = 没有子节点。
 * ============================================================ */
'use strict';

/**
 * @param {object} root 项目树的 `data`（根节点）
 * @param {string} projectName
 * @returns {Map<string,{path:string,depth:number,leaf:boolean}>}
 */
function buildMap(root, projectName) {
  const map = new Map();
  const proj = String(projectName || '').trim();
  (function walk(node, depth, chain) {
    if (!node || typeof node.id !== 'string') return;
    const topic = String(node.topic || '').trim() || node.id;
    const segs = chain.concat([topic]);
    // 根节点不进 path（它与项目名重复）；其余从第 2 层起算祖先链
    const path = (depth === 0 ? [topic] : [proj].concat(segs.slice(1))).join(' › ');
    map.set(node.id, { path: path, depth: depth, leaf: !(Array.isArray(node.children) && node.children.length) });
    (node.children || []).forEach((c) => walk(c, depth + 1, segs));
  })(root, 0, []);
  return map;
}

/**
 * 同名命中的**稳定次序**：同名的一组里按「浅的在前，同深度叶子在前」。
 * 只重排"同一 topic 的那几个位置"，不动其它命中的相对顺序。
 * @param {object[]} hits
 * @param {(hit:object)=>{depth:number,leaf:boolean}} metaOf 每个命中的树元信息（由调用方按 项目+nodeId 查）
 * @returns {object[]} 新数组（不改入参）
 */
function stableSameName(hits, metaOf) {
  const list = (hits || []).slice();
  const groups = new Map();
  list.forEach((x, i) => {
    const key = String(x.topic || "");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  groups.forEach((idx) => {
    if (idx.length < 2) return;
    const filled = idx.map((slot) => list[slot]);
    filled.sort((a, b) => {
      const ma = (metaOf(a) || { depth: 99, leaf: false });
      const mb = (metaOf(b) || { depth: 99, leaf: false });
      if (ma.depth !== mb.depth) return ma.depth - mb.depth;
      if (ma.leaf !== mb.leaf) return ma.leaf ? -1 : 1;
      return 0;                       // 同键保持原序（Array#sort 稳定）
    });
    idx.forEach((slot, k) => { list[slot] = filled[k]; });
  });
  return list;
}

module.exports = { buildMap: buildMap, stableSameName: stableSameName };
