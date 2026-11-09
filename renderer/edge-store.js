/* ============================================================
 * renderer/edge-store.js —— 自由画布的「边」落盘层（纯函数，零 DOM）
 * ------------------------------------------------------------
 * 形状按已批契约（`src/diagram/schema.js` 的 `EDGE_FIELDS`）：
 *   `{ id?, from:{node}, to:{node}, dir, label?, style?, kind? }`。
 *   `kind` = **边的语义类型**（`support` 支持 / `refute` 反驳 / `relate` 关联 / `custom` 自定义说明）：
 *   老板 2026-11-06 拍板「不只支持/反驳，也可以写普通有什么关联」。缺省**不写键** ⇒ 老数据不变。
 *   ⚠️ 别把它与「学习路径」的 `kind` 混了：那是 `src/learn-path.js` 的分析产物字段，从不落进 `graph.edges`。
 * 三条硬规矩：
 *   ① **没有边就不写 `graph.edges` 这个键**（旧文件序列化后一字不变）；
 *   ② **拖到空白 / 拖到自己 ⇒ 不建边**（由调用方判，本层再兜一次：from===to 直接拒绝）；
 *   ③ 只返回**新对象**，不改传入的 graph（便于"先算后存"与撤销）。
 *
 * ⚠️ 与 `src/edges.js` 是**同一份形状**的两个孪生（界面侧 / 命令行侧）。本文件的 `KINDS` /
 *    `addEdge` / `updateEdge` 与它逐条同规则 —— 判据见 `tests/edges-kind.test.js` 的"孪生一致性"。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const DIRS = Object.freeze(['forward', 'both', 'none']);
  const STYLES = Object.freeze(['dashed', 'dotted']);
  /** 语义类型闭集 + 中文名（与 `src/edges.js` 逐字相同；界面菜单与 SVG 标注都读这里） */
  const KINDS = Object.freeze(['support', 'refute', 'relate', 'custom']);
  const KIND_LABELS = Object.freeze({ support: '支持', refute: '反驳', relate: '关联', custom: '自定义说明' });
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const kindLabel = (kind) => ((typeof kind === 'string' && KIND_LABELS[kind]) ? KIND_LABELS[kind] : '');

  /** 读出边（永远返回数组；没有/形状坏 ⇒ 空数组，不抛） */
  function listEdges(graph) {
    if (!isObj(graph) || !Array.isArray(graph.edges)) return [];
    return graph.edges.filter(isObj);
  }
  /** 空图：`edges` 键**不存在**（不是空数组） */
  function stripEmpty(graph) {
    const g = isObj(graph) ? Object.assign({}, graph) : {};
    if (Array.isArray(g.edges) && g.edges.length === 0) delete g.edges;
    return g;
  }
  /**
   * 建一条边：返回 `{ ok, graph, reason, edge }`；`ok:false` 时 `graph` **原样返回**（不产生半成品）。
   * @param {object} graph  项目里的 `graph`（可有可无）
   * @param {{from:string,to:string,dir?:string,label?:string,style?:string,id?:string,kind?:string}} spec
   */
  function addEdge(graph, spec) {
    const s = spec || {};
    const from = String(s.from || ''), to = String(s.to || '');
    if (!from || !to) return { ok: false, reason: '端点为空（from/to 必填）', graph: graph };
    if (from === to) return { ok: false, reason: '拖到自己身上 ⇒ 不建边', graph: graph };
    const dir = s.dir === undefined ? 'forward' : String(s.dir);
    if (DIRS.indexOf(dir) < 0) return { ok: false, reason: 'dir 非法：' + JSON.stringify(s.dir), graph: graph };
    const g = isObj(graph) ? Object.assign({}, graph) : {};
    const edges = listEdges(g).slice();
    if (edges.some((e) => e && e.from && e.from.node === from && e.to && e.to.node === to)) {
      return { ok: false, reason: '这条边已经存在：' + from + '→' + to, graph: graph };
    }
    const edge = { from: { node: from }, to: { node: to }, dir: dir };
    const id = s.id || ('e-' + from + '-' + to);
    if (/^[a-z0-9][a-z0-9-]*$/.test(id)) edge.id = id;
    if (typeof s.label === 'string' && s.label) edge.label = s.label;
    if (s.style === 'dashed' || s.style === 'dotted') edge.style = s.style;
    if (s.kind !== undefined && s.kind !== null && s.kind !== '') {
      if (KINDS.indexOf(String(s.kind)) < 0) {
        return { ok: false, reason: 'kind 非法：' + JSON.stringify(s.kind) + '（只认 ' + KINDS.join(' / ') + '）', graph: graph };
      }
      edge.kind = String(s.kind);
    }
    edges.push(edge);
    g.edges = edges;
    return { ok: true, graph: g, edge: edge, reason: '' };
  }
  /** 找一条边（按 id 或 `from→to`；两种写法都认，与 `removeEdge` 同规则） */
  function findEdge(graph, key) {
    const k = String(key);
    return listEdges(graph).filter((e) => {
      const byId = (typeof e.id === 'string' && e.id === k);
      const byEnds = isObj(e.from) && isObj(e.to) && (String(e.from.node) + '→' + String(e.to.node)) === k;
      return byId || byEnds;
    })[0] || null;
  }

  /**
   * 改一条边（界面右键「边的含义」与 CLI `edge-set` **共用这一份规则**）：只动点名字段。
   * `patch.kind` 为 `null`/`''` ⇒ 删键（回到"没有语义类型"）；`label:''` ⇒ 删键；`style:''` ⇒ 删键。
   * 返回 `{ok, graph, edge, changed, reason}`；`changed:false` ⇒ 调用方**不写盘**（幂等）。
   */
  function updateEdge(graph, key, patch) {
    const p = isObj(patch) ? patch : {};
    const hit = findEdge(graph, key);
    if (!hit) return { ok: false, graph: graph, edge: null, changed: false, reason: '这条边不存在：' + String(key) };
    const next = Object.assign({}, hit);
    if (p.kind !== undefined) {
      if (p.kind === null || p.kind === '') delete next.kind;
      else {
        if (KINDS.indexOf(String(p.kind)) < 0) {
          return { ok: false, graph: graph, edge: hit, changed: false, reason: 'kind 非法：' + JSON.stringify(p.kind) + '（只认 ' + KINDS.join(' / ') + '）' };
        }
        next.kind = String(p.kind);
      }
    }
    if (p.label !== undefined) {
      if (typeof p.label !== 'string') return { ok: false, graph: graph, edge: hit, changed: false, reason: 'label 必须是字符串' };
      if (p.label) next.label = p.label; else delete next.label;
    }
    if (p.dir !== undefined) {
      if (DIRS.indexOf(String(p.dir)) < 0) {
        return { ok: false, graph: graph, edge: hit, changed: false, reason: 'dir 非法：' + JSON.stringify(p.dir) };
      }
      next.dir = String(p.dir);
    }
    if (p.style !== undefined) {
      if (p.style === null || p.style === '') delete next.style;
      else if (STYLES.indexOf(String(p.style)) < 0) {
        return { ok: false, graph: graph, edge: hit, changed: false, reason: 'style 非法：' + JSON.stringify(p.style) };
      } else next.style = String(p.style);
    }
    const keys = ['id', 'dir', 'label', 'style', 'kind'];
    const changed = keys.some((k) => next[k] !== hit[k]);
    if (!changed) return { ok: true, graph: graph, edge: hit, changed: false, reason: '' };
    const g = isObj(graph) ? Object.assign({}, graph) : {};
    g.edges = listEdges(g).map((e) => (e === hit ? next : e));
    return { ok: true, graph: g, edge: next, changed: true, reason: '' };
  }
  /** 删一条边（按 id 或 from→to）：删空后**把 keys 去掉** */
  function removeEdge(graph, key) {
    const g = isObj(graph) ? Object.assign({}, graph) : {};
    const edges = listEdges(g).filter((e) => {
      const hit = (e.id && e.id === key) || (e.from && e.to && (e.from.node + '→' + e.to.node) === key);
      return !hit;
    });
    g.edges = edges;
    return stripEmpty(g);
  }
  /** 序列化前的清理：`graph` 整体为空（无层/无容器/无边/无标注/无钉住）⇒ 连 `graph` 键都不写 */
  function stripEmptyGraph(graph) {
    if (!isObj(graph)) return null;
    const g = stripEmpty(graph);
    const keys = Object.keys(g).filter((k) => !(k === 'version' || k === 'profile'));
    const meaningful = keys.filter((k) => {
      const v = g[k];
      if (Array.isArray(v)) return v.length > 0;
      if (isObj(v)) return Object.keys(v).length > 0;
      return v !== undefined && v !== null && v !== '';
    });
    return meaningful.length ? g : null;
  }

  MM.EDGE_DIRS = DIRS;
  MM.EDGE_STYLES = STYLES;
  MM.EDGE_KINDS = KINDS;
  MM.EDGE_KIND_LABELS = KIND_LABELS;
  MM.edgeKindLabel = kindLabel;          // 中文名（菜单 / SVG 标注 / 状态栏都读它）
  MM.listEdges = listEdges;
  MM.addEdge = addEdge;
  MM.findEdge = findEdge;
  MM.updateEdge = updateEdge;
  MM.removeEdge = removeEdge;
  MM.stripEmpty = stripEmpty;            // 只去掉"空数组"这一层（`stripEmptyGraph` 再判整张图是否为空）
  MM.stripEmptyGraph = stripEmptyGraph;
})();
