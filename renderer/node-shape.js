/* ============================================================
 * AI MindMap — 节点形状「贴到 DOM」（node-shape.js）
 * ------------------------------------------------------------
 * 存在的唯一理由：把"形状 → 类名 + `data-mm-shape`"这一件事收成**一份**实现，
 * 让 **主窗**（app-core.js：renderMind 之后、每次布局之后）与 **草稿窗**
 * （draft-map.js：`MM.applyNodeShapes(j)`）调的是同一个模块。
 * 为什么需要抽出来：草稿页 `renderer/draft-map.html` 按设计**不加载 app-core.js**
 * （那是主窗的脚本，带着整个 state 与视图层）⇒ 抽取前那张页面拿不到这个能力，
 * 只能在容错分支里打红字"形状没画出来"。抽成独立小模块 = 两个窗口共用一份，
 * 而不是在草稿页再写一份贴类逻辑（"同一件事两处表达"是本工程明令禁止的）。
 *
 * 边界（谁写什么 —— 别在第二处表达）：
 *   · 「形状有哪些 / 形状 → 类名 / 形状 → 视觉多边形」→ `renderer/render-receipt.js`
 *     （几何单源；本文件**只读** `MM.NODE_SHAPES` / `MM.shapeClass` / `MM.shapeOf`，
 *      不自己拼类名字符串、不自己列形状）；
 *   · 「改哪个节点」→ `MM.setNodeShape`（**唯一写入口**，在 app-core.js，右键菜单调它）；
 *   · 「贴到 DOM」→ 本文件（类 + `data-mm-shape`；量节点那一侧读后者）；
 *   · 「写回数据」→ `serializeTree` 里那一条（**非 rect 才写键**）。
 *
 * 「当前导图」是**窗口侧**的态（主窗是 app-core 的 `state.jm`，草稿窗由调用方显式传 jm）
 * ⇒ 本模块不认识 state，只在主窗加载时被注册一次缺省实例
 * （`MM.nodeShape.setDefaultMind(() => state.jm)`）：于是 `MM.applyNodeShapes()` **不带参数**时的
 * 行为与抽取前**逐字相同**（app-view.js 就是不带参数调的）。
 *
 * 行为契约（从 app-core.js 原样搬过来，一个字符都不改）：
 *   · **幂等**：没有变化就一个字节都不写（重排/拖动会反复调到；每帧无脑写 class
 *     就是把全部节点写一遍 —— 5429 节点项目的卡顿老病）；
 *   · 缺省档 `rect` **不写 `data-mm-shape`**，读回来按"没有 = rect"归一；
 *   · 形状不改布局：两种画法都只用 paint 级别手段（`clip-path` / `border-radius`，
 *     见 `renderer/style.css`）⇒ 盒子尺寸一个像素不变。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  /** 形状清单：**读几何单源** `MM.NODE_SHAPES`（`render-receipt.js` 提供）。
   *  为什么在**调用时**读而不是加载时读：本模块比 `app-core.js` 先加载，
   *  那份清单可能由更后面（或另一个页面）的文件提供 ⇒ 加载时读会读到 undefined。
   *  单源不在场时退回与 app-core 完全相同的缺省三档（与抽取前同一套兜底，不抛）。 */
  const FALLBACK_SHAPES = Object.freeze(['rect', 'diamond', 'round', 'circle']);
  function shapeList() { return MM.NODE_SHAPES || FALLBACK_SHAPES; }

  /* ---------------- 缺省实例（`jm` 省略时用哪个） ----------------
   * 本模块没有"当前导图"这个概念 —— 那是窗口侧的态（主窗在 app-core 的 `state.jm`）。
   * 主窗加载时注册一次；草稿窗的调用方（draft-map.js）永远显式传 `jm`，不需要注册。 */
  let defaultMind = null;
  function setDefaultMind(fn) { defaultMind = typeof fn === 'function' ? fn : null; }
  function resolveMind(jm) { return jm || (defaultMind ? defaultMind() : null); }

  /** 把一个形状贴到一个 `jmnode` 元素上。**只在真的要变时写 DOM**。
   *  @returns {number} 1 = 这次真的动了 DOM，0 = 本来就对（幂等） */
  function applyShapeToEl(el, shape) {
    if (!el || !el.classList) return 0;
    let changed = 0;
    shapeList().forEach((s) => {
      const cls = MM.shapeClass ? MM.shapeClass(s) : '';
      if (!cls) return;                                   // rect ⇒ 空串：它没有类名，靠"别的类都不在"表达
      const want = (s === shape);
      const has = el.classList.contains(cls);
      if (want && !has) { el.classList.add(cls); changed = 1; }
      if (!want && has) { el.classList.remove(cls); changed = 1; }
    });
    /* `data-mm-shape` 是**给"量节点"那一侧读的**（`edge-interact.js` 的 `shapeOfEl`）：
     * 读 DOM 而不是回查 jm 数据 ⇒ 测量函数不认识 state，桩测也不必先造一棵树。
     * ⚠️ 缺省档（rect）**不写这个属性**，所以读回来时按"没有 = rect"归一 ——
     * 否则 `null !== 'rect'` 恒成立 ⇒ 每次调用都"改动"一次，幂等判据直接假红。 */
    const cur = el.getAttribute ? (el.getAttribute('data-mm-shape') || 'rect') : 'rect';
    if (cur !== shape) {
      if (el.setAttribute) {
        if (shape === 'rect') el.removeAttribute('data-mm-shape');
        else el.setAttribute('data-mm-shape', shape);
      }
      changed = 1;
    }
    return changed;
  }

  /** 把当前树上所有节点的形状贴到 DOM（**幂等**：没有变化就一个字节都不写）。
   *  调用点：① `renderMind` 载入之后；② `app-view.js` 每次布局之后 ——
   *  重排（展开/折叠/增删）会**重建节点元素**，新元素上不会有我们加的类。
   *  @returns {number} 这次真的改动过的节点数 */
  /** 【tmwkt7tmz】只读读数：数据里的形状 vs DOM 上贴出来的形状（判"形状丢了"用这一处）。
   * 返回 { data, dom, mismatch:[{id,data,dom}] } —— data 统计数据里非 rect 的节点数，
   * dom 统计带 `data-mm-shape` 或 mm-shape-* 类的节点数。 */
  function shapesState(jm) {
    const j = resolveMind(jm);
    const host = (j && j.view && j.view.e_panel) || document.getElementById('jsmind_container');
    const out = { data: 0, dom: 0, mismatch: [] };
    if (!j || !host || !host.querySelectorAll) return out;
    const nodes = (j.mind && j.mind.nodes) ? j.mind.nodes : {};
    Object.keys(nodes).forEach((id) => {
      const want = MM.shapeOf ? MM.shapeOf(nodes[id]) : 'rect';
      if (want !== 'rect') out.data += 1;
      const el = host.querySelector('jmnode[nodeid="' + id + '"]');
      if (!el) return;
      const got = el.getAttribute('data-mm-shape') || (el.classList && /mm-shape-/.test(el.className) ? '?': 'rect');
      if (got !== 'rect') out.dom += 1;
      if (got !== want) out.mismatch.push({ id: id, data: want, dom: got });
    });
    return out;
  }
  function applyNodeShapes(jm) {
    const j = resolveMind(jm);
    const host = (j && j.view && j.view.e_panel) || document.getElementById('jsmind_container');
    if (!host || !host.querySelectorAll || !MM.adapter) return 0;
    let n = 0;
    host.querySelectorAll('jmnode[nodeid]').forEach((el) => {
      const id = el.getAttribute ? el.getAttribute('nodeid') : null;
      const node = (id && j) ? MM.adapter.getNode(j, id) : null;
      const shape = MM.shapeOf ? MM.shapeOf(node || {}) : 'rect';
      n += applyShapeToEl(el, shape);
    });
    return n;
  }

  MM.applyShapeToEl = applyShapeToEl;
  MM.applyNodeShapes = applyNodeShapes;
  MM.shapesState = shapesState;
  /* 命名空间档（给调用方一个自解释的入口）：`MM.nodeShape.setDefaultMind` 是主窗唯一的注册点。 */
  MM.nodeShape = {
    applyShapeToEl: applyShapeToEl,
    applyNodeShapes: applyNodeShapes,
    shapesState: shapesState,
    setDefaultMind: setDefaultMind
  };
})();
