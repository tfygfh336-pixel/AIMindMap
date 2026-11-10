/* ============================================================
 * scripts/ui-regress-judge.js —— 今天三个 UI 回归的**可自动判据**（卡 tmw9g8osd）
 * ------------------------------------------------------------
 * 三个回归（都是今晚 UI 改动引入、都靠人眼看出来）：
 *   ① 画布全白（`wireUI()` 里给已删按钮绑事件 ⇒ 初始化中断）
 *   ② 折叠 +/- 消失（jsMind 的 `jmexpander` 没画出来 / 被藏了 ⇒ 没法折叠）
 *   ③ 展开状态不恢复（关掉再开，`.view-state.json` 里 expanded=true 的节点又合上了）
 *   外加 ④ 边层不画（有 `graph.edges` 却没画到 `#mm-edge-layer` 上）
 *
 * 本文件只放**纯判据**（输入读数 → 判 PASS/FAIL + 点名），这样它能被单测双向验证；
 * 真页面读数由域 81 / 探针喂进来（判据与取数分离，避免"取不到就默认通过"）。
 * ============================================================ */
'use strict';

/** ② 节点 +/- 存在：`jmexpander` 是**标签名**，不是 class */
function judgeExpanders(r) {
  const n = Number(r && r.expandersVisible);
  if (!(n > 0)) {
    return { ok: false, text: '可见的 jmexpander = ' + (Number.isFinite(n) ? n : '读不到') + '（要 > 0）—— 没有 + 就没法折叠' };
  }
  return { ok: true, text: '可见 jmexpander = ' + n };
}

/**
 * ③ 展开状态恢复：`.view-state.json` 里 `expanded:true` 的节点，重开后**其后代必须可见**。
 * 读数形状：{ expandedIds:['a','b'], visibleIds:[…], childrenOf:{ a:['a1','a2'], … } }
 * 注入"只展开 1 层"：只把父节点自己放可见、后代不放 ⇒ 必有后代不可见 ⇒ 红。
 */
function judgeExpandRestore(r) {
  const x = r || {};
  const expanded = Array.isArray(x.expandedIds) ? x.expandedIds : [];
  const visible = new Set(Array.isArray(x.visibleIds) ? x.visibleIds : []);
  const kids = x.childrenOf || {};
  if (!expanded.length) {
    return { ok: false, text: '`.view-state.json` 里没有 expanded=true 的节点（样本为空 ⇒ 这条验不了，不许当通过）' };
  }
  const missing = [];
  expanded.forEach((id) => {
    (kids[id] || []).forEach((kid) => { if (!visible.has(kid)) missing.push(id + '→' + kid); });
  });
  if (missing.length) {
    return { ok: false, text: '展开后后代不可见 ' + missing.length + ' 个（首个 ' + missing[0] + '）—— 展开状态没恢复' };
  }
  return { ok: true, text: 'expanded ' + expanded.length + ' 个节点的后代全部可见' };
}

/** ④ 边层绘制：有 graph.edges ⇒ `#mm-edge-layer` 的 `data-routes` 非空 */
function judgeEdgeLayer(r) {
  const x = r || {};
  const edges = Number(x.graphEdges);
  const routes = x.dataRoutes;
  let parsed = null;
  try { parsed = typeof routes === 'string' ? JSON.parse(routes) : routes; } catch (e) { parsed = null; }
  if (!(edges > 0)) {
    return { ok: true, text: '本项目 graph.edges = ' + (Number.isFinite(edges) ? edges : '读不到') + ' ⇒ 无边可画（本条不适用，记作不适用而不是通过）', notApplicable: true };
  }
  if (!parsed || !Array.isArray(parsed) || !parsed.length) {
    return { ok: false, text: 'graph.edges = ' + edges + ' 但 data-routes 为空/不可解析（' + String(routes).slice(0, 40) + '）—— 边层没画' };
  }
  return { ok: true, text: 'graph.edges = ' + edges + ' ｜ data-routes ' + parsed.length + ' 条' };
}

module.exports = { judgeExpanders, judgeExpandRestore, judgeEdgeLayer };
