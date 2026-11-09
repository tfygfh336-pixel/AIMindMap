/* ============================================================
 * src/edges.js —— 自由画布的「边」：**落盘形状 + 三条硬规矩**（纯函数，零 IO）
 * ------------------------------------------------------------
 * 形状按已批契约（`src/diagram/schema.js` 的 `EDGE_FIELDS`）：
 *   `{ id?, from:{node}, to:{node}, dir, label?, style? }` —— **不带 `kind`**（那是学习路径的字段）。
 *
 * ⚠️ 与 `renderer/edge-store.js` 是**同一份形状**的两个孪生（界面侧 / 命令行侧）：
 *   本单的边界不许动 `renderer/`，所以没有把界面那份改成 `require` 本模块。
 *   **将来应做的**：让 `renderer/edge-store.js` 只做 `MM.* = require('../../src/edges.js')` 那一层薄壳，
 *   否则"同一条边怎么判"迟早漂移。判据里已经**逐字段对照**两份实现（见
 *   `.review/20261107-连线写入口/verify.js` 的"孪生一致性"那一条）。
 *
 * 三条硬规矩（与界面那份逐条相同）：
 *   ① **没有边就不写 `graph.edges` 这个键**（旧文件序列化后一字不变）；
 *   ② **自环不建边**（`from === to` 直接拒绝）；
 *   ③ 只返回**新对象**，不改传入的 graph（"先算后存"）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMEdges = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DIRS = Object.freeze(['forward', 'both', 'none']);
  const STYLES = Object.freeze(['dashed', 'dotted']);
  /* ---- 边的**语义类型**（老板 2026-11-06：「不只支持/反驳，也可以写普通有什么关联」）----
   * 四个取值是**闭集**（`support` 支持 / `refute` 反驳 / `relate` 关联 / `custom` 自定义说明）：
   *   · 不在闭集里的写法**当场拒**（写进去 = 画不出来也说不清，比没写更糟）；
   *   · **缺省不写键**（老数据的边不带 `kind` ⇒ 序列化逐字节不变、也不报错）；
   *   · `custom` 的说明文字放在既有的 `label` 上（不再新开第二个文本字段）。
   * ⚠️ 与「学习路径」的 `kind` 不是一回事：那是 `src/learn-path.js` **分析产物**里的字段
   *   （`spine` / `explicit` …），从来不落进 `graph.edges`。这里的 `kind` 是**边的语义类型**，
   *   只活在 `graph.edges[]` 上 —— 两者名字撞了但作用域不交（schema 的白名单只放行本文件这一档）。 */
  const KINDS = Object.freeze(['support', 'refute', 'relate', 'custom']);
  /** 类型 → 中文名（**唯一一份**：CLI 报文、界面菜单、SVG 标注都读它，别各写一遍） */
  const KIND_LABELS = Object.freeze({ support: '支持', refute: '反驳', relate: '关联', custom: '自定义说明' });
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

  /** 取一条边的**语义类型中文名**（没设/坏值 ⇒ 空串；调用方据此决定画不画标注） */
  function kindLabel(kind) {
    return (typeof kind === 'string' && KIND_LABELS[kind]) ? KIND_LABELS[kind] : '';
  }

  /** 读出边（永远返回数组；没有/形状坏 ⇒ 空数组，不抛） */
  function listEdges(graph) {
    if (!isObj(graph) || !Array.isArray(graph.edges)) return [];
    return graph.edges.filter(isObj);
  }
  /** 只去掉"空数组"这一层：`edges` 键**不存在**（不是空数组） */
  function stripEmpty(graph) {
    const g = isObj(graph) ? Object.assign({}, graph) : {};
    if (Array.isArray(g.edges) && g.edges.length === 0) delete g.edges;
    return g;
  }
  /** 序列化前：整张图没有实义内容 ⇒ `null`（连 `graph` 键都不写） */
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

  /** 一条边的稳定键：优先 `id`，否则 `from→to`（与 `edge-rm` 认的两种写法一致） */
  function keyOf(edge) {
    if (!isObj(edge)) return '';
    if (typeof edge.id === 'string' && edge.id) return edge.id;
    if (isObj(edge.from) && isObj(edge.to)) return String(edge.from.node) + '→' + String(edge.to.node);
    return '';
  }
  /** 同一条边（同方向、同一对端点）—— 幂等判据就是它 */
  function sameEnds(edge, from, to) {
    return isObj(edge) && isObj(edge.from) && isObj(edge.to)
      && String(edge.from.node) === String(from) && String(edge.to.node) === String(to);
  }

  /**
   * 建一条边：返回 `{ok, graph, reason, edge}`；`ok:false` 时 `graph` **原样返回**（不产生半成品）。
   * 与 `renderer/edge-store.js` 的 `addEdge` **逐条同规则**（含默认 dir / id 生成 / style 白名单）。
   */
  function addEdge(graph, spec) {
    const s = spec || {};
    const from = String(s.from || ''), to = String(s.to || '');
    if (!from || !to) return { ok: false, reason: '端点为空（from/to 必填）', graph: graph };
    if (from === to) return { ok: false, reason: '自环不建边（from === to：' + from + '）', graph: graph };
    const dir = s.dir === undefined ? 'forward' : String(s.dir);
    if (DIRS.indexOf(dir) < 0) return { ok: false, reason: 'dir 非法：' + JSON.stringify(s.dir) + '（只认 ' + DIRS.join(' / ') + '）', graph: graph };
    const g = isObj(graph) ? Object.assign({}, graph) : {};
    const list = listEdges(g).slice();
    const dup = list.filter((e) => sameEnds(e, from, to))[0];
    if (dup) return { ok: false, reason: '这条边已经存在：' + from + '→' + to + '（id=' + (dup.id || keyOf(dup)) + '）', graph: graph, existing: dup };
    const edge = { from: { node: from }, to: { node: to }, dir: dir };
    const id = s.id || ('e-' + from + '-' + to);
    if (/^[a-z0-9][a-z0-9-]*$/.test(id)) edge.id = id;
    if (typeof s.label === 'string' && s.label) edge.label = s.label;
    if (s.style === 'dashed' || s.style === 'dotted') edge.style = s.style;
    /* 语义类型（可选）：非法值**直接拒绝**，不许"写进去但画不出来" */
    if (s.kind !== undefined && s.kind !== null && s.kind !== '') {
      if (KINDS.indexOf(String(s.kind)) < 0) {
        return { ok: false, reason: 'kind 非法：' + JSON.stringify(s.kind) + '（只认 ' + KINDS.join(' / ') + '）', graph: graph };
      }
      edge.kind = String(s.kind);
    }
    list.push(edge);
    g.edges = list;
    return { ok: true, graph: g, edge: edge, reason: '' };
  }

  /** 找一条边（按 id 或 `from→to`；与 `removeEdge` 两种写法都认） */
  function findEdge(graph, key) {
    const k = String(key);
    return listEdges(graph).filter((e) => {
      const byId = (typeof e.id === 'string' && e.id === k);
      const byEnds = isObj(e.from) && isObj(e.to) && (String(e.from.node) + '→' + String(e.to.node)) === k;
      return byId || byEnds;
    })[0] || null;
  }

  /**
   * **改一条边**（`edge-set` 与界面右键共用这一份规则）：只动点名的字段，没点名的保持原样。
   *
   * `patch` 里每个键的语义（`undefined` = 不动）：
   *   · `kind`   —— `support|refute|relate|custom`；`null`/`''` ⇒ **删键**（回到"没有语义类型"）；
   *   · `label`  —— 字符串（`''` ⇒ 删键）；
   *   · `dir` / `style` —— 同 addEdge 的白名单（`style:''` ⇒ 删键）。
   * 返回 `{ok, graph, edge, changed, reason}`：`changed:false` = 结果与原来逐字段相同（调用方据此**不写盘**）。
   * ⚠️ 只返回**新对象**（`graph` 与命中的 `edge` 都不改传入的那份），与 `addEdge` 同一纪律。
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
        return { ok: false, graph: graph, edge: hit, changed: false, reason: 'dir 非法：' + JSON.stringify(p.dir) + '（只认 ' + DIRS.join(' / ') + '）' };
      }
      next.dir = String(p.dir);
    }
    if (p.style !== undefined) {
      if (p.style === null || p.style === '') delete next.style;
      else if (STYLES.indexOf(String(p.style)) < 0) {
        return { ok: false, graph: graph, edge: hit, changed: false, reason: 'style 非法：' + JSON.stringify(p.style) + '（只认 ' + STYLES.join(' / ') + '）' };
      } else next.style = String(p.style);
    }
    /* 逐字段比对：**没有变化就不产生写入**（幂等；否则每次重跑都会多一条空变更账） */
    const keys = ['id', 'dir', 'label', 'style', 'kind'];
    const changed = keys.some((k) => next[k] !== hit[k]);
    if (!changed) return { ok: true, graph: graph, edge: hit, changed: false, reason: '' };
    const g = isObj(graph) ? Object.assign({}, graph) : {};
    g.edges = listEdges(g).map((e) => (e === hit ? next : e));
    return { ok: true, graph: g, edge: next, changed: true, reason: '' };
  }

  /** 删一条边（按 id 或 `from→to`）：删空后**把键去掉**；返回 `{ok, graph, removed, reason}`
   *  ⚠️ 两种写法**都要认**（与 `renderer/edge-store.js` 的 `removeEdge` 同规则）：
   *     `keyOf` 优先给 id，所以这里不能只比 `keyOf` —— 否则 `--from A --to B` 永远删不掉一条带 id 的边。 */
  function removeEdge(graph, key) {
    const g = isObj(graph) ? Object.assign({}, graph) : {};
    const k = String(key);
    const list = listEdges(g);
    const hit = list.filter((e) => {
      const byId = (typeof e.id === 'string' && e.id === k);
      const byEnds = isObj(e.from) && isObj(e.to) && (String(e.from.node) + '→' + String(e.to.node)) === k;
      return byId || byEnds;
    })[0];
    if (!hit) return { ok: false, graph: graph, reason: '这条边不存在：' + k, removed: null };
    const rest = list.filter((e) => e !== hit);
    g.edges = rest;
    return { ok: true, graph: stripEmpty(g), removed: hit, reason: '' };
  }

  return {
    DIRS: DIRS, STYLES: STYLES, KINDS: KINDS, KIND_LABELS: KIND_LABELS, kindLabel: kindLabel,
    isObj: isObj, listEdges: listEdges, stripEmpty: stripEmpty, stripEmptyGraph: stripEmptyGraph,
    keyOf: keyOf, sameEnds: sameEnds, addEdge: addEdge, findEdge: findEdge,
    updateEdge: updateEdge, removeEdge: removeEdge
  };
});
