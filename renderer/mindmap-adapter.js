/* ============================================================
 * AI MindMap — 思维导图渲染库适配层（mindmap-adapter.js）
 * ------------------------------------------------------------
 * 存在的唯一理由：把"渲染层对**渲染库公共 API** 的调用"全部收敛到本文件。
 * 将来换库（或升到不兼容的大版本）只需要改这里 —— 其余 renderer 模块一行都不用动。
 * 这是那次"要不要换掉 jsMind"评估留下的**逃生门**（结论：有条件地不换，见 CHANGELOG）。
 *
 * 调用形状（全工程唯一）：
 *     MM.adapter.getNode(jm, id)
 *   · `jm` **永远显式传第一个参数**，不从 state.jm 内部取 —— 因为 renderMind() 里
 *     `new jsMind(...)` / `jm.show(data)` 发生在 `state.jm = jm` **之前**（见 app-core.js），
 *     内部读全局态会在那个窗口里取到上一次的实例（静默错误）。
 *   · **纯转发**：不判空、不兜底、不吞异常、不 try/catch —— 与直接调库**逐字同义**。
 *     这一层一旦开始"顺手做点判断"，它就从逃生门变成了第二个实现（本工程明令禁止：
 *     同一逻辑两处表达）。判空与兜底留在调用点，保持调用点原有语义。
 *
 * 边界（什么**不**在这里）：
 *   · 只覆盖**可移植的公共 API**。我们对渲染库的另一大半依赖是**主动接管其内部**
 *     （`view.relayout` / `view.show_lines` / `layout._data.layout` / `view.e_panel` /
 *     `<jmnode>`/`<jmnodes>` / `jmexpander` / `_reset_node_custom_style` …）——
 *     那部分换库时**必然要重写**，放进适配层只会把"贵的那一半"伪装成可移植。
 *     清单、位置与用途见 `renderer/vendor/JSMIND-INTERNALS.md`（升级时要人工回归的表）。
 *   · 序列化**故意不在这里**：本工程不用 jsMind 的 `get_data()`（它会丢掉存在 `node.data`
 *     上的 detail/images/links 等自定义字段），而是手工平铺（见 app-core.js 的 serializeTree）。
 *     所以"序列化"的库接触面只有"取根节点"一处 ⇒ 由 getRoot 承担。
 *     哪天真改用 `get_data()`，入口加在这里，调用点照样不动。
 *
 * 加新函数的判据（别把这层做成万能转发）：
 *   同一个公共 API 在调用点出现 ≥2 次，**或**它的语义值得起个名字时才加。
 *   当前 13 个函数**全部有真实调用者**，没有"备用/将来可能用到"的函数 ——
 *   没有调用者的转发函数是**没有断言覆盖的路径**，加了只会漂移。
 *   （`resize` 是 2026-10-20 第 13 个，唯一的调用者是 `renderer/draft-map.js`，
 *     加它的理由写在那个函数头上 —— 不是"顺手补个方法"。）
 *
 * API → 函数对照（左列是 jsMind 0.9.1 的**公开方法名**，方法名只允许出现在本文件里）：
 *   get_node            → getNode         get_selected_node → getSelected
 *   select_node         → selectNode      select_clear      → （未用：0 个调用者）
 *   add_node            → addNode         update_node       → updateNode
 *   remove_node         → removeNode      expand_node       → expandNode
 *   collapse_node       → collapseNode    expand_all        → expandAll
 *   get_root            → getRoot         show(mind)        → loadTree
 *   resize              → resize          （按容器尺寸重排；理由见 resize 的注释）
 *   另：available —— 不是库 API，是"这个对象像不像一个可用的导图实例"的能力探针。
 *
 * ⚠️ 已知缺陷（**本次纯重构按原样保留**，没有顺手修）：
 *   jsMind 0.9.1 的公开 `add_node(parent, id, topic, data, direction)` **只有 5 个形参，
 *   没有 index**。历史调用点（app-actions.js 的 addSiblingNode）多传了第 6 个实参
 *   `sel.index + 1`（本意"插到所选节点之后"）—— 它一直被**静默丢弃**，新节点实际追加在
 *   父节点末尾。报文见 `.review/20261009-jsMind事件派发探针/`；修它是**行为变更**，
 *   不属于"纯重构"，故原样保留并在调用点留了醒目注释。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  /* ---------------- 读 ---------------- */

  /** 按 id 取节点；**传节点对象也接受**（库对两者都处理）。取不到返回 null。 */
  function getNode(jm, idOrNode) { return jm.get_node(idOrNode); }

  /** 根节点。**为什么不直接写 get_root()**：历史调用点原本是
   *  `jm.get_node('root') || jm.mind.root`（优先按 id 取，取不到才退回库的根）。
   *  源码取证：`get_root(){return this.mind.root}` ⇒ 用公开的 get_root() 表达后半段
   *  **完全等价**，同时把 `jm.mind` 这个内部符号从调用点拿掉。 */
  function getRoot(jm) { return jm.get_node('root') || jm.get_root(); }

  /** 当前**单选**游标对应的节点（没有则 null）。注意这与本工程的"多选/框选"是两回事。 */
  function getSelected(jm) { return jm.get_selected_node(); }

  /** 能力探针：这个对象像不像一个可用的导图实例。
   *  替换历史调用点里四处写的 `jm && jm.get_node`（那是**在调用点里点库的方法名**）。
   *  返回**布尔**；原写法返回的是方法本身，但只被当条件用 ⇒ 语义相同。 */
  function available(jm) { return !!(jm && typeof jm.get_node === 'function'); }

  /* ---------------- 节点盒（布局输入） ----------------
   * 【2026-11-06 块参与布局】这三条是**碰库内部**的唯一一处（`_data.view.width/height`），
   * 与文件头"库接触面收在适配层"的纪律一致：调用点（`embed-block.js`）只说"这个节点要占多大"。
   *
   * 为什么要改库的缓存尺寸：库的 `init_nodes_size()` 只在建节点 / `update_node` 时量一次，
   * 而 `layout.get_node_point()` 用的是**缓存**的 `w/h`。块是绝对定位子元素 ⇒ **不进入** `clientWidth`，
   * 于是"块比节点大"时布局仍按文字大小算 ⇒ 邻居不让位（一张 220 高的设备框只按 38 高的节点排）。
   * ⇒ 给宿主写 `min-width/min-height`（让 `clientWidth` 真的变大）+ 同步缓存尺寸，再重排一次。
   *
   * @returns {boolean} 缓存尺寸**真的变了**（调用方据此决定要不要重排 —— 幂等，不变就一次都不排）
   */
  function setNodeFootprint(jm, idOrNode, w, h) {
    const node = (jm && typeof jm.get_node === 'function') ? jm.get_node(idOrNode) : null;
    if (!node) return false;
    const ww = Math.max(1, Math.round(Number(w) || 0));
    const hh = Math.max(1, Math.round(Number(h) || 0));
    if (!node._data) node._data = {};
    if (!node._data.view) node._data.view = {};
    const v = node._data.view;
    const el = v.element || null;
    if (el && el.style) {
      el.style.minWidth = ww + 'px';
      el.style.minHeight = hh + 'px';
    }
    /* 量一次**真实**盒子：节点文字比块宽时以文字为准（否则布局会比肉眼看到的窄）。
     * 脱离文档（视口裁剪摘下来的子树）量到 0 ⇒ 退回目标值，不拿 0 当尺寸。 */
    let cw = 0, ch = 0;
    try { cw = Number(el && el.clientWidth) || 0; ch = Number(el && el.clientHeight) || 0; } catch (e) { cw = 0; ch = 0; }
    const nw = Math.max(ww, cw), nh = Math.max(hh, ch);
    const changed = v.width !== nw || v.height !== nh;
    v.width = nw;
    v.height = nh;
    return changed;
  }

  /** 撤掉足迹（块被删掉时）：清掉那两个 min-* 并**重新量**一次缓存尺寸。
   *  ⚠️ 不这么做的话，删块之后节点还是"块那么大"，邻居永远回不到原位（静默的永态）。 */
  function clearNodeFootprint(jm, idOrNode) {
    const node = (jm && typeof jm.get_node === 'function') ? jm.get_node(idOrNode) : null;
    if (!node) return false;
    const v = (node._data && node._data.view) || null;
    if (!v) return false;
    const el = v.element || null;
    if (el && el.style) { el.style.minWidth = ''; el.style.minHeight = ''; }
    let cw = 0, ch = 0;
    try { cw = Number(el && el.clientWidth) || 0; ch = Number(el && el.clientHeight) || 0; } catch (e) { cw = 0; ch = 0; }
    const changed = (cw > 0 && v.width !== cw) || (ch > 0 && v.height !== ch);
    if (cw > 0) v.width = cw;
    if (ch > 0) v.height = ch;
    return changed;
  }

  /** 重排一次（**真的重算坐标**，不是只重摆）。
   *
   *  ⚠️ 这一条是踩出来的：本库的 `view.relayout()` 只做 `expand_size() + _show()`，
   *  而 `_show()` 里的 `show_nodes()` 读的是**上一次 `layout.layout()` 算出来的** `abs_x/abs_y`
   *  ⇒ 只调 `view.relayout()` 时，节点尺寸变了、位置**不会跟着重算**（实测：块参与布局后
   *  n1 宿主高 272、邻居中心距仍是 58 ⇒ "邻居没让位"）。
   *  所以"排一次" = `layout.layout()`（重算坐标） + `view.relayout()`（重摆 DOM），两步都跑。
   *  @returns {boolean} 至少跑成一步（拿不到库内部结构 ⇒ false，不假装排过） */
  function relayout(jm) {
    if (!jm) return false;
    let ok = false;
    /* 【tmwlgpqxk】**顺序很关键**：块（mermaid/layered）异步撑大之后，
     * `layout.layout()` 用的是 `_data.view.width/height` 里的**旧尺寸** ⇒ 算出来的坐标
     * 仍按旧盒子，而 DOM 里块已经是新的 ⇒ 块伸出节点盒（实测 imp-04 溢出 212px）⇒ 盖住连线。
     * 正确顺序：`view.expand_size()`（把 DOM 实测尺寸写回 _data.view）→ `layout.layout()`（按新尺寸算坐标）
     * → `view.relayout()`（重摆）。缺第一步时"重排"只是把旧尺寸又摆了一遍。 */
    if (jm.view && typeof jm.view.expand_size === 'function') {
      try { jm.view.expand_size(); ok = true; } catch (e) { /* 量不到就退回旧行为 */ }
    }
    if (jm.layout && typeof jm.layout.layout === 'function') {
      try { jm.layout.layout(); ok = true; } catch (e) { /* 重算失败 ⇒ 至少还能重摆 */ }
    }
    if (jm.view && typeof jm.view.relayout === 'function') {
      try { jm.view.relayout(); ok = true; } catch (e) { /* 重摆失败：位置保持上一次的 */ }
    }
    return ok;
  }

  /* ---------------- 写 ---------------- */

  /** 选中：把库自己的**单选游标**移过去（不影响本工程的多选模型）。
   *  ⚠️ 库会在节点**可见**时派发 select 事件（**异步**，`setTimeout(…,0)`），
   *  且**点空白不派发**；本工程不在库里监听，理由见 `app-detail-content.js` 顶部注释。 */
  function selectNode(jm, idOrNode) { return jm.select_node(idOrNode); }

  /** 新增子节点。**5 个参数就是库的全部**：parent / id / topic / data / direction。
   *  库**没有 index 参数** —— 传第 6 个会被静默丢弃（见文件头 ⚠️）。
   *  `direction` 传 undefined = 让库自己算（默认右侧，主题模式下自动分侧）。 */
  function addNode(jm, parent, id, topic, data, direction) {
    return jm.add_node(parent, id, topic, data, direction);
  }

  /** 改标题。空标题会被库拒绝（只 warn，不抛）—— 调用点自己先判。 */
  function updateNode(jm, id, topic) { return jm.update_node(id, topic); }

  /** 删节点（含整棵子树）。根节点删不掉（库返回 false）。 */
  function removeNode(jm, idOrNode) { return jm.remove_node(idOrNode); }

  function expandNode(jm, idOrNode) { return jm.expand_node(idOrNode); }
  function collapseNode(jm, idOrNode) { return jm.collapse_node(idOrNode); }
  function expandAll(jm) { return jm.expand_all(); }

  /** 载入一整棵树（库的 show）—— 重建导图的唯一入口，app-core.js 的 renderMind 用。 */
  /* 【tmwkeq9sd】内嵌块有两种历史形状，**读时统一**：
   *   · CLI/`src/query.js` 写的是**节点级** `node.embed`；
   *   · 渲染层（`app-core` 的 setNodeEmbed 与 `embed-block`）读的是 **`node.data.embed`**。
   * `jm.show()` 只认 `data` 字段 ⇒ 节点级 `embed` 会被**直接丢掉**，块永远画不出来。
   * 这里在喂给库之前把 `node.embed` 搬进 `data.embed`（不改盘、不改写入口，只统一读法）；
   * 已经有 `data.embed` 的节点不动（渲染层自己写的优先）。
   * 为什么不在 CLI 侧改：盘上已有 15 个块是节点级形状，改写法要迁移数据；读时兼容零风险。 */
  function normalizeEmbeds(node) {
    if (!node || typeof node !== "object") return node;
    const out = Object.assign({}, node);
    const kids = Array.isArray(node.children) ? node.children.map(normalizeEmbeds) : undefined;
    if (kids) out.children = kids;
    if (node.embed && typeof node.embed === "object" && !Array.isArray(node.embed)) {
      const d = (node.data && typeof node.data === "object") ? Object.assign({}, node.data) : {};
      if (!d.embed) d.embed = node.embed;
      out.data = d;
    }
    return out;
  }
  function loadTree(jm, data) {
    const src = (data && data.data) ? Object.assign({}, data, { data: normalizeEmbeds(data.data) }) : normalizeEmbeds(data);
    return jm.show(src);
  }

  /** 按**容器当前尺寸**重排一次（库的 resize）。
   *  ⚠️ 为什么必须有它（`DM` 草稿图批新增，真实观测到的一次错位）：本库的 `view.expand_size()`
   *  会把内容尺寸取成 `max(容器, 内容最小尺寸)` ⇒ **布局坐标是跟着窗口走的**。
   *  草稿窗的做法是"先开窗、量出内容、再按内容改窗口大小"，改完如果不重排，
   *  节点还停在**旧窗口尺寸**下算出的坐标上 ⇒ 实测一张 360×240 的小窗里，根节点落在 (372,267)
   *  —— **在视口外**（窗口变小了，内容没跟着回中间）。这就是本函数存在的唯一理由（唯一调用点：
   *  `renderer/draft-map.js` 的 `reportFit`）。
   *  它是**纯转发的公共 API**（库的 `jm.resize()`），与上面 12 个同一条纪律。 */
  function resize(jm) { return jm.resize(); }

  MM.adapter = {
    // 读
    getNode, getRoot, getSelected, available,
    // 写
    selectNode, addNode, updateNode, removeNode,
    expandNode, collapseNode, expandAll, loadTree,
    // 视图
    resize,
    /* 【2026-11-06 块参与布局】节点盒（布局输入）三条 —— 碰库内部 `_data.view` 的**唯一一处**。
     * `setNodeFootprint` / `clearNodeFootprint` 返回"缓存尺寸有没有真的变"（幂等：没变就别重排）；
     * `relayout` 是本工程唯一的重排出口（`view.relayout()`）的适配。 */
    setNodeFootprint, clearNodeFootprint, relayout
  };
})();
