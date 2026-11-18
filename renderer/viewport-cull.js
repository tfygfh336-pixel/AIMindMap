/* ============================================================
 * renderer/viewport-cull.js —— 【F-032】大图只挂看得见的部分（视口裁剪）
 * ------------------------------------------------------------
 * 病根（**库的实现，不是 bug**）：jsMind 给**每一个**节点 `createElement` 一个 `<jmnode>`
 * （收起只是把 `display` 设成 `none`），所以 **DOM 元素数 = 节点总数**。
 * `projects/comnet` 有 5429 个节点 ⇒ 打开 ~10s、滚动也顿。这不是我们能改的库行为，
 * 只能"**不挂**"：布局照算（坐标、连线、收据都按全量），只有"**挂不挂元素**"变。
 *
 * 三条口径（改这个文件之前先读，三条都是"改了就会出事故"的形态）：
 *
 *   ① **布局照算不裁**。jsMind 的布局只吃 `node._data.view.width/height` 与 `layout.offset_*`，
 *      **不读 DOM**（`show_nodes()` 直接写 `_data.view.element.style.left/top`，元素在不在文档里都写）
 *      ⇒ 元素摘掉了，`left/top` 仍然是**最新**的。我们据此读回几何，
 *      于是"量节点 / 连线端点 / 收据"拿到的仍是**全量**几何，只是元素不在 DOM 里。
 *      ⚠️ 这条是本文件存在的前提：`_data.view.element / .width / .height` 是**库内部符号**
 *      （清单见 `renderer/vendor/JSMIND-INTERNALS.md`；升级 jsMind 时**必须人工回归本文件**）。
 *
 *   ② **常挂三类（always-mount）**：① 拖拽中的 ② 选中的 ③ 待连线的（拖出预览线时的起点与目标）。
 *      这三类**即使出了视口也必须挂着** —— 否则拖到一半元素消失（指针下的事件目标没了）、
 *      虚线描边/把手/连线端点会凭空掉。判据见 `alwaysIds()`。
 *
 *   ③ **元素只搬家、不重建**：摘下来的是**同一个元素**（连同形状类 `mm-shape-*`、内嵌块
 *      `.mm-embed-block`、选中类、标签高亮类），挂回去还是它 ⇒ 视觉状态一个字节都不丢。
 *      唯一需要补的是**树偏移的 `transform`**（那是我们写在元素上的视图记账，
 *      重排时会由 `applyTreeOffsets` 重贴；摘掉期间没人贴 ⇒ 挂回时补一次，见 `attachOne`）。
 *
 * 调度（"什么时候重算"，策略与理由）：
 *   · **平移 / 缩放**：`fdApplyView()` 是这两件事的**唯一出口**（所有平移缩放都经过它），
 *     在那一处排一次**尾随去抖**（`CULL_VIEW_DEBOUNCE_MS = 120`）——
 *     拖动/滚轮期间每帧都会进来，**不断把触发点往后推**，停手 120ms 后才算一次
 *     ⇒ "拖动中不重算、结束时算一次"是**构造性**的，不是靠记得别算。
 *     （与 `renderer/edge-interact.js` 的 `EDGE_REDRAW_DEBOUNCE_MS` 同一个数、同一个理由。）
 *   · **展开 / 折叠 / 加删节点 / 重渲染**：`view.relayout` / `view.show` 的包装里排一次
 *     **下一拍**（`CULL_STRUCTURE_DEBOUNCE_MS = 0`）—— 这类变化是**一次性的、次数少**，
 *     延迟一拍用户就看见新节点；而"批量折叠 50 个主题"会在同一批里排 50 次，
 *     定时器被**反复重置**（尾随）⇒ 真正只算 **1 次**。用 120ms 去抖反而会让
 *     "点一下展开"看起来**没反应**（新子节点要等 120ms 才出现）✗。
 *   · **拖树 / 拖节点**：只改 `transform`，走 `applyTreeOffsets()` 的尾随去抖（120ms）。
 *   三条入口共用**一个定时器**、**只保留最后一次**（`schedule()`），所以"结构变了又被拖了一下"
 *   也只会算一次，不会叠。
 *
 * 可回退：`MM.setViewportCulling(false)` **立刻**把全部元素挂回来（并停掉调度）——
 * 出事的现场一键回到"全量挂载"，与加这个功能之前逐项相同（这是验收判据⑥）。
 * 另一道闸：节点数 < `CULL_MIN_NODES`（800）时**一律全量挂载** —— 小图本来就不慢，
 * 裁剪只会多一份风险（这也是既有冒烟夹具不受影响的原因）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  /* ---------------- 口径常量（改它们 = 改策略，注释里写清为什么是这个数） ---------------- */

  /** 低于这个节点数**不做裁剪**。理由：小图的 DOM 本来就不是瓶颈，而"少挂一个元素"
   *  在交互边缘（虚线框包围盒、拖拽热区、细节锚定）都可能露出差异 —— 不值得为它冒风险。
   *  800 的取法：既有全部冒烟夹具都远小于它（所以夹具行为逐项不变），
   *  而真实的"大项目"（comnet 5429）远大于它。**它不是性能魔数，是风险开关。** */
  const MIN_NODES = 800;

  /** 【tmwlhcj7t】"铺得很开但材料化不多"的图也要裁：这是**空间分布**判据，不是节点数。
   *  为什么需要它：comnet 只材料化 229 个节点（< 800 ⇒ 被上面的闸挡住全量挂载），
   *  可其中只有 7 个在视口里 —— 222 个纯属白建 DOM。
   *  取 60：夹具普遍小于它（行为不变），而真实项目里"视口外的比视口内的多"只可能是大图。 */
  const ADAPTIVE_MIN = 60;

  /** 【tmwlhcj7t】"铺得很开但材料化不多"这条档**默认关**：它改的是"哪些节点有 DOM"，
   *  影响面覆盖交互边缘（拖拽热区、虚线包围盒、锚点）。先按开关发，QA 验过再默认开。 */
  let adaptiveCulling = true;   /* 【tmwlhcj7t】默认开：实测 DOM 229→33 且滚动往返正确； 可一键回退 */

  /** 余量：**每侧半个视口** ⇒ 裁剪窗口 ≈ 视口的 2×2 = 4 倍面积。
   *  为什么不是"每侧一个视口"（9 倍）：挂载数与面积成正比，9 倍就把收益吃掉了一半；
   *  为什么不能为 0：斜着平移时，边缘外的节点会在下一帧就露出来，没有余量就会"闪一下白"。 */
  const MARGIN_RATIO = 0.5;

  /** 平移/缩放/拖树的**尾随去抖**窗口（与 edge-interact 的 120ms 同源同理由）。 */
  const VIEW_DEBOUNCE_MS = 120;

  /** 结构变化（展开/折叠/加删/重渲染）的延迟：**下一拍**（理由见文件头"调度"）。 */
  const STRUCTURE_DEBOUNCE_MS = 0;

  /** 拿不到真实尺寸时的**文本估**（只在前两条来源都失效时才用，且**必须 > 0** —— 判据④）。
   *  为什么必须有兜底：收据里"宽高 = 0"会让 `overlap`/`minGap` 算错（0 尺寸盒子永不重叠、
   *  间距恒为 0），于是"其实挤在一起"被读成"没问题"。宁可按文本估个偏大的值。 */
  const EST_MIN_W = 48, EST_MIN_H = 22, EST_MAX_W = 480, EST_CHAR_W = 8, EST_PAD_W = 16;

  const ROOT_ID = 'root';

  /* ---------------- 状态 ---------------- */
  let enabled = true;                     // 可回退开关（MM.setViewportCulling）
  let installed = null;                   // { jm, layer, panel }（每次 renderMind 换一份）
  let timer = 0, schedReason = '';        // 唯一的定时器（尾随：每次排程都重置）
  const stat = {
    sweeps: 0, mounts: 0, unmounts: 0, estimated: 0, lastMs: 0, lastReason: '',
    active: false, nodeCount: 0, mounted: 0, culled: 0, inWindow: 0, always: 0, why: '',
    /* 【2026-11-23 · `T-100` 第①步】逐拍增量读数（**只读、不参与任何判定**）。
     *  为什么需要：累计 `mounts/unmounts` 只能看出"总数很大"，看不出**是哪几拍在反复全挂/全摘**；
     *  实测打开 comnet 时 `mounts=10840`（≈2×5429）而窗口里只有 8~9 个节点，怀疑
     *  「量不到面板 ⇒ 全挂」与「量得到 ⇒ 摘回」在来回跳。逐拍读数才能把这件事钉死。
     *  `recent` 是**有界环形**（只留最近 16 拍）：读数不该自己长成新的内存负担。 */
    lastAttach: 0, lastDetach: 0, recent: []
  };
  const RECENT_MAX = 16;
  function pushRecent(entry) {
    try {
      stat.recent.push(entry);
      if (stat.recent.length > RECENT_MAX) stat.recent.splice(0, stat.recent.length - RECENT_MAX);
    } catch (e) { /* 读数坏了不该让裁剪停摆 */ }
  }

  const nowMs = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());

  /* ---------------- 环境（jm 的三样东西 + 变换） ---------------- */

  function panState() {
    const p = MM.getPanState ? MM.getPanState() : null;
    const s = (p && isFinite(p.s) && p.s > 0) ? Number(p.s) : 1;
    return { x: (p && isFinite(p.x)) ? Number(p.x) : 0, y: (p && isFinite(p.y)) ? Number(p.y) : 0, s: s };
  }

  /** 面板矩形（视口的像素尺寸）。读不到 ⇒ 返回 null（调用方按"不裁"处理，绝不赌一个数） */
  function panelRect(env) {
    const p = (env && env.panel) || null;
    if (!p || typeof p.getBoundingClientRect !== 'function') return null;
    const r = p.getBoundingClientRect();
    if (!r) return null;
    const w = Number(r.width) || 0, h = Number(r.height) || 0;
    return (w > 0 && h > 0) ? { width: w, height: h } : null;
  }

  /** 节点的"节点盒子"（逻辑坐标，与 `app-view.js` 的 `nodeBorderRect` **同一空间**：
   *  `style.left/top` 已含 jsMind 的 view offset，再加上我们自己写在元素上的树偏移） */
  function nodeBoxOf(node) {
    const v = (node && node._data && node._data.view) || null;
    const el = (v && v.element) || null;
    let left = el && el.style ? parseFloat(el.style.left) : NaN;
    let top = el && el.style ? parseFloat(el.style.top) : NaN;
    if (!isFinite(left)) left = 0;
    if (!isFinite(top)) top = 0;
    const off = (MM.treeOffsetOf && MM.treeOffsetOf(node.id)) || null;
    if (off) { left += Number(off.x) || 0; top += Number(off.y) || 0; }
    let w = (v && isFinite(v.width)) ? Number(v.width) : 0;
    let h = (v && isFinite(v.height)) ? Number(v.height) : 0;
    if (!(w > 0) || !(h > 0)) {
      const est = estimateSize(node);
      if (!(w > 0)) w = est.w;
      if (!(h > 0)) h = est.h;
      stat.estimated++;
    }
    return { left: left, top: top, w: w, h: h };
  }

  /** 尺寸兜底：按标题文本估（**只在库量不到时**用；返回值保证 > 0） */
  function estimateSize(node) {
    const t = String((node && node.topic) || '');
    const w = Math.max(EST_MIN_W, Math.min(EST_MAX_W, EST_PAD_W + t.length * EST_CHAR_W));
    return { w: w, h: EST_MIN_H };
  }

  /** 一个节点的完整读数（**唯一采集点**：窗口判定、测量、连线端点全从这里取） */
  function itemOf(env, node) {
    const v = (node && node._data && node._data.view) || null;
    const el = (v && v.element) || null;
    const nb = nodeBoxOf(node);
    /* 内嵌块：**块才是它的视觉替身**（`renderer/embed-block.js`）。块是宿主的绝对定位子元素、
     *  CSS 里 `left/top:50% + translate(-50%,-50%)` ⇒ **块的中心 == 节点中心**，
     *  尺寸从数据算得出来 ⇒ 未挂载时也能**准确**算出块盒子（不必量 DOM）。
     *  ⚠️ 用 `embedRenderSizeOf`（**渲染尺寸**）而不是 `embedBlockSizeOf`（数据尺寸）：
     *  收纳态（`collapsed:true`）画出来只有一条摘要横条，按数据里的高去算窗口/几何就会
     *  "挂着一个不存在的大盒子"（连线挂到看不见的边、收据在空白处判穿块）。
     *  ⚠️ 这两个函数都只读 `w/h`，**不调 `embedOf`**：后者对 `kind:'layered'` 会把 12×40 个条目
     *  重新校验归一化一遍，而裁剪是"每次手势结束就可能算一次"的。 */
    const rawEmb = (node && node.data && node.data.embed
      && typeof node.data.embed === 'object' && !Array.isArray(node.data.embed)) ? node.data.embed : null;
    const sizeOf = MM.embedRenderSizeOf || MM.embedBlockSizeOf;
    const size = (rawEmb && sizeOf) ? sizeOf(rawEmb) : null;
    const hasEmbed = !!size;
    const vb = hasEmbed
      ? { left: nb.left + nb.w / 2 - size.w / 2, top: nb.top + nb.h / 2 - size.h / 2, w: size.w, h: size.h }
      : { left: nb.left, top: nb.top, w: nb.w, h: nb.h };
    const visible = (env && env.jm && env.jm.view && env.jm.view.layout
      && typeof env.jm.view.layout.is_visible === 'function')
      ? !!env.jm.view.layout.is_visible(node)
      : !(node && node._data && node._data.layout && node._data.layout.visible === false);
    return {
      id: String(node.id), node: node, el: el, expander: (v && v.expander) || null,
      nbox: nb, vbox: vb, visible: visible, embed: hasEmbed,
      mounted: !!(el && env && env.layer && el.parentNode === env.layer)
    };
  }

  /** 全树采集（**O(总数) 的纯读**：只读 style.left/top 与 `_data.view.width/height`，
   *  **不调 getBoundingClientRect** ⇒ 不触发排版，5429 个节点也只有几毫秒） */
  function collect(env) {
    const dict = (env && env.jm && env.jm.mind && env.jm.mind.nodes) || null;
    const out = [];
    if (!dict) return out;
    for (const id in dict) out.push(itemOf(env, dict[id]));
    return out;
  }

  /* ---------------- 纯判定（可单测：不碰 DOM） ---------------- */

  function rectHits(a, win) {
    return !(a.left + a.w <= win.x0 || a.left >= win.x1 || a.top + a.h <= win.y0 || a.top >= win.y1);
  }

  /** 视口 + 余量 的**裁剪窗口**（逻辑坐标）。屏幕 = 逻辑 × s + (x,y) 的逆用一次 */
  function viewportWindow(rect, pan, marginRatio) {
    const s = pan.s || 1;
    const x0 = (-pan.x) / s, y0 = (-pan.y) / s;
    const x1 = (rect.width - pan.x) / s, y1 = (rect.height - pan.y) / s;
    const mx = (x1 - x0) * marginRatio, my = (y1 - y0) * marginRatio;
    return { x0: x0 - mx, y0: y0 - my, x1: x1 + mx, y1: y1 + my };
  }

  /**
   * **该挂哪些 id**（纯函数，零 DOM）—— 判据①数的就是它的输出落地后的元素数。
   * 规则（顺序即优先级：容器根 → 窗口内 → 常挂三类）：
   *   · `root` **永远挂**：容器根的方框/角标是主题模式的锚（`applyRootModeVisual` 会点它），
   *     而且它只有 1 个元素，省它没有意义；
   *   · 布局不可见（折叠在里面的）⇒ **不挂** —— 它们本来就是 `display:none`，
   *     挂着一个看不见的元素纯属浪费（这类在 comnet 里占绝大多数）；
   *   · 窗口内 **或** 常挂集合 ⇒ 挂。
   * @param {Array<{id,visible,vbox}>} items
   * @param {{x0,y0,x1,y1}} win
   * @param {Set<string>} always
   * @returns {{mount:Array<string>, culled:Array<string>, inWindow:number, alwaysOn:number}}
   */
  function planCull(items, win, always, opt) {
    const rootId = (opt && opt.rootId) || ROOT_ID;
    const mount = [], culled = [];
    let inWindow = 0, alwaysOn = 0;
    (items || []).forEach((it) => {
      if (it.id === rootId) { mount.push(it.id); return; }
      const hit = it.visible && rectHits(it.vbox, win);
      if (hit) inWindow++;
      const keep = always && always.has(it.id);
      if (keep && !hit) alwaysOn++;
      if (hit || keep) mount.push(it.id); else culled.push(it.id);
    });
    return { mount: mount, culled: culled, inWindow: inWindow, alwaysOn: alwaysOn };
  }

  /* ---------------- 常挂三类（always-mount） ---------------- */

  /** 一个节点连同它的**后代**都加进常挂集（拖一棵树时，被拖的那一坨都得在）。
   *  用 `node.children` 走数据树，**不走 DOM**（子树里的节点可能本来就没挂）。
   *  @returns {Set<string>} 同一个 `out`（**必须返回**：`wrapView` 里要靠它拿"这棵子树有哪些 id"） */
  function addSubtree(id, out) {
    if (!id) return out;
    out.add(String(id));
    const jm = installed && installed.jm;
    const node = jm && jm.mind && jm.mind.nodes ? jm.mind.nodes[id] : null;
    if (!node) return out;
    (node.children || []).forEach((c) => addSubtree(c.id, out));
    return out;
  }

  /** **常挂三类**的唯一实现（判据②直接读它）。
   *  三个来源都是"别的模块的只读读数"，本文件不另存一份状态（两份必然漂）：
   *   · 拖拽中：`MM.selDragState()`（直接拖）/ `MM.dragModeActive()+getDragTreeRoot()`（拖动模式）
   *            / `MM.reorderState()/reparentState()`（同级重排、重挂父）；
   *   · 选中  ：`MM.getSelectionRaw()`（原命中集 = 画面上的虚线描边）**并上** `getSelection()`（树操作集）；
   *   · 待连线：`MM.edgePendingEndpoints()`（`renderer/edge-interact.js` 的 from / 当前压着的目标）。
   *  任一来源缺失（模块没加载 / 桩测）⇒ 直接跳过，不抛。 */
  /** 【tmwlhcj7t-always】带内嵌块（mermaid/layered）的节点：**一律常挂**。
   *  理由：块是绝对定位元素，节点盒只有"挂上 DOM 且块渲染完成"之后才量得准；
   *  被摘掉的块会让节点盒停在旧尺寸，重新挂回来就出现"线连在空处 / 块遮挡连线"（实测 badAlign=7）。
   *  comnet 只有 15 个，常挂的代价可以忽略。 */
  function embedIds() {
    const out = [];
    try {
      const jm = (installed && installed.jm) || (MM.state && MM.state.jm) || null;
      const dict = (jm && jm.mind && jm.mind.nodes) || null;
      if (dict) {
        for (const id in dict) {
          const dd = dict[id] && dict[id].data;
          if (dd && dd.embed && typeof dd.embed === 'object' && !Array.isArray(dd.embed)) out.push(id);
        }
      }
    } catch (e) { /* 读不到就不加，退回原行为 */ }
    return out;
  }
  function alwaysIds() {
    const out = new Set();
    const add = (id) => { if (id) out.add(String(id)); };
    try {
      const sd = MM.selDragState ? MM.selDragState() : null;
      if (sd) add(sd.offsetRoot);
    } catch (e) { /* 读数坏了不该让裁剪停摆 */ }
    try {
      if (MM.dragModeActive && MM.dragModeActive()) {
        addSubtree(MM.getDragTreeRoot ? MM.getDragTreeRoot() : null, out);
      }
    } catch (e) { /* 同上 */ }
    try {
      const ro = MM.reorderState ? MM.reorderState() : null;
      if (ro && ro.active) { add(ro.id); if (ro.drop) add(ro.drop.parent); }
      const rp = MM.reparentState ? MM.reparentState() : null;
      if (rp && rp.active) { add(rp.id); if (rp.drop) add(rp.drop.parent); }
    } catch (e) { /* 同上 */ }
    try {
      (MM.getSelectionRaw ? (MM.getSelectionRaw() || []) : []).forEach(add);
      const sel = MM.getSelection ? MM.getSelection() : null;
      ((sel && sel.ids) || []).forEach(add);
    } catch (e) { /* 同上 */ }
    try {
      const pend = MM.edgePendingEndpoints ? MM.edgePendingEndpoints() : null;
      if (pend) { add(pend.from); add(pend.to); }
    } catch (e) { /* 同上 */ }
    /* 【tmwlhcj7t-always】带块的节点全部常挂（见 embedIds 的说明） */
    try { embedIds().forEach(add); } catch (e) { /* 读不到就不加 */ }
    return out;
  }

  /* ---------------- DOM：挂 / 摘（只搬家，不重建） ---------------- */

  function attachEl(env, el, id) {
    if (!el || !env || !env.layer || !env.layer.appendChild) return 0;
    if (el.parentNode === env.layer) return 0;
    try { env.layer.appendChild(el); } catch (e) { return 0; }
    /* 树偏移是**我们写在元素上的**视图记账（jsMind 只写 left/top）⇒ 摘掉期间没人贴，挂回时补一次。
     * 唯一实现是 `app-view.js` 的 `applyTreeOffsetTo`（`applyTreeOffsets` 的循环体用的也是它）。 */
    if (MM.applyTreeOffsetTo) { try { MM.applyTreeOffsetTo(id, el); } catch (e) { /* 偏移贴不上只是少一次平移 */ } }
    /* 【tmwkt7tmz】形状也要补：节点框形状是**画在元素类上的**（mm-shape-*）；
     * 元素被摘掉期间若走过重建/换实例的路径，类就没了 ⇒ 挂回来时按数据重贴一次（幂等，零成本）。 */
    try {
      const jm = (MM.state && MM.state.jm) || null;
      const node = (jm && MM.adapter && MM.adapter.getNode) ? MM.adapter.getNode(jm, id) : null;
      if (node && MM.shapeOf && MM.applyShapeToEl) MM.applyShapeToEl(el, MM.shapeOf(node));
    } catch (e) { /* 贴不上只影响一个节点 */ }
    return 1;
  }

  function detachEl(env, el) {
    if (!el || !env || !env.layer || !env.layer.removeChild) return 0;
    if (el.parentNode !== env.layer) return 0;
    try { env.layer.removeChild(el); } catch (e) { return 0; }
    return 1;
  }

  function attachOne(env, it) {
    let n = 0;
    if (it.expander) n += attachEl(env, it.expander, it.id);   // 折叠圆钮：jsMind 建在节点**之前**
    n += attachEl(env, it.el, it.id);
    return n;
  }

  function detachOne(env, it) {
    let n = 0;
    n += detachEl(env, it.el);
    if (it.expander) n += detachEl(env, it.expander);
    return n;
  }

  /** 全部挂回来（关开关 / 小图 / 拿不到面板尺寸时用）。**幂等**。 */
  function mountAll(env, items) {
    const list = items || collect(env);
    let n = 0;
    list.forEach((it) => { if (!it.mounted) n += attachOne(env, it); });
    return n;
  }

  /* ---------------- 唯一的"算一次" ---------------- */

  /**
   * 算一次并落地（**唯一实现**）。所有入口最终都到这里。
   * @param {string} [reason] 读数用（不改行为）
   * @returns {object} 读数快照
   */
  function sweep(reason) {
    const env = installed;
    const t0 = nowMs();
    stat.lastReason = reason || 'manual';
    if (!env || !env.layer) { stat.why = '没有安装（没有节点层）'; stat.active = false; return snapshot(); }
    const items = collect(env);
    stat.nodeCount = items.length;
    const rect = panelRect(env);

    /* 三档"不裁"（每一档都有自己的理由，别合并）：
     *  · 开关关掉  ⇒ 一键回退（判据⑥）；
     *  · 节点太少  ⇒ 小图不值得冒风险（见 MIN_NODES）；
     *  · 面板量不到 ⇒ 没有视口就没有"看得见"，赌一个数只会把节点挂错地方。 */
    /* 【tmwlhcj7t】先把窗口算出来：下面"小图全量挂载"那一档要按**空间分布**再判一次 */
    const panEarly = rect ? panState() : null;
    const winEarly = (rect && panEarly) ? viewportWindow(rect, panEarly, MARGIN_RATIO) : null;
    let outsideEarly = 0;
    if (winEarly) {
      items.forEach((it) => {
        /* 与 rectHits 同一套判据：盒子与窗口不相交 ⇒ 视口外 */
        const b = it.vbox || it.nbox || it;
        const hit = !(b.left + b.w <= winEarly.x0 || b.left >= winEarly.x1
          || b.top + b.h <= winEarly.y0 || b.top >= winEarly.y1);
        if (!hit) outsideEarly += 1;
      });
    }
    const spreadOut = !!winEarly && outsideEarly > (items.length - outsideEarly);
    let why = '';
    if (!enabled) why = '已关闭（setViewportCulling(false)）';
    else if (items.length < MIN_NODES && !(adaptiveCulling && items.length >= ADAPTIVE_MIN && spreadOut)) {
      why = '节点数 < ' + MIN_NODES + '（小图全量挂载）';
    }
    else if (!rect) why = '面板尺寸量不到（面板未布局 / 桩测没给）';
    if (why) {
      /* 【2026-11-23 · `T-100` 第二步（逐拍读数定位后改）】实测打开 comnet 的九拍：
       *   第 5 拍 `d=10840`（摘掉全部）→ 第 6/7 拍稳定 → **第 8 拍 `why=面板尺寸量不到` ⇒ `a=10840`（全挂回来）**
       *   → 第 9 拍 `d=10840`（又全摘）。**一次打开白做两轮全挂全摘**，这是首屏 10 秒的可疑来源之一。
       *  ⇒ 只有 **`!rect`（面板尺寸量不到）** 这一档改成「**这一拍不做决定，保持上一拍结论**」：
       *    没有新几何信息时，上一拍的判定就是最好的近似；**不能把"量不到"当成"看得见全部"**。
       *  ⚠️ 但**从未裁过**（上一拍不是裁剪态 / 还没挂过任何节点）时仍然全挂 —— 否则会白屏。
       *  关开关 与 小图 两档语义**不变**（它们本来就该全量挂）。 */
      const rectMissing = why.indexOf('面板尺寸量不到') >= 0;
      const canHold = rectMissing && stat.active === true && stat.mounted > 0;
      if (canHold) {
        stat.lastAttach = 0;
        stat.lastDetach = 0;
        stat.sweeps++;
        stat.lastMs = Math.round((nowMs() - t0) * 10) / 10;
        stat.why = why + '（保持上一拍结论）';
        pushRecent({ r: reason || 'manual', w: 'hold', a: 0, d: 0, m: stat.mounted, c: stat.culled, ms: stat.lastMs });
        return snapshot();
      }
      const n = mountAll(env, items);
      stat.mounts += n;
      stat.lastAttach = n;
      stat.lastDetach = 0;
      pushRecent({ r: reason || 'manual', w: why, a: n, d: 0, m: items.length, ms: Math.round((nowMs() - t0) * 10) / 10 });
      stat.active = false;
      stat.why = why;
      stat.mounted = items.length;
      stat.culled = 0;
      stat.inWindow = 0;
      stat.always = 0;
      stat.sweeps++;
      stat.lastMs = Math.round((nowMs() - t0) * 10) / 10;
      return snapshot();
    }

    const pan = panState();
    const win = viewportWindow(rect, pan, MARGIN_RATIO);
    const always = alwaysIds();
    /* 【tmwlhcj7t-always】根节点 id 用**树的真根**（comnet 是 `md-root`，不是字面量 `root`）——
     * 用常量会把真根摘掉，容器根的方框/角标就没了。 */
    let realRootId = ROOT_ID;
    try { realRootId = (env.jm && env.jm.mind && env.jm.mind.root && env.jm.mind.root.id) || ROOT_ID; } catch (e) { }
    const plan = planCull(items, win, always, { rootId: realRootId });
    const byId = Object.create(null);
    items.forEach((it) => { byId[it.id] = it; });
    /* 先摘后挂：先摘能把"要摘的"与"要挂的"在同一次排版里做完；
     * 顺序反过来也不影响正确性（两个集合不相交），但先摘看一眼更少。 */
    let off = 0, on = 0;
    plan.culled.forEach((id) => { const it = byId[id]; if (it && it.mounted) off += detachOne(env, it); });
    plan.mount.forEach((id) => { const it = byId[id]; if (it && !it.mounted) on += attachOne(env, it); });

    stat.unmounts += off;
    stat.mounts += on;
    stat.lastAttach = on;
    stat.lastDetach = off;
    pushRecent({ r: reason || 'manual', w: '', a: on, d: off, m: plan.mount.length, c: plan.culled.length, ms: Math.round((nowMs() - t0) * 10) / 10 });
    /* 挂/摘真的变过 ⇒ 让"按 DOM 里查得到的节点画"的那些层补一次：
     * 关联层（`renderer/app-related.js` 的 `scheduleRelatedRedraw`：rAF 合并、只在展示中才动手，
     * 顺手把高亮类补到刚挂回来的新位置上）与关系线端点。刚挂回来的节点在上一轮里根本没被画到。 */
    if ((off || on) && MM.scheduleRelatedRedraw) {
      try { MM.scheduleRelatedRedraw(); } catch (e) { /* 纯视觉层：画不上不该让裁剪停摆 */ }
    }
    stat.active = true;
    stat.why = '';
    stat.mounted = plan.mount.length;
    stat.culled = plan.culled.length;
    stat.inWindow = plan.inWindow;
    stat.always = plan.alwaysOn;
    stat.sweeps++;
    stat.lastMs = Math.round((nowMs() - t0) * 10) / 10;
    /* 【tmwlhcj7t】自保护：单次 sweep 超过 200ms ⇒ 关掉"自适应档"（大图 800 那一档不受影响）
     * 宁可退回全量挂载，也不能让交互卡住。 会写明是它关的。 */
    if (adaptiveCulling && stat.lastMs > 200) {
      adaptiveCulling = false;
      stat.adaptiveDisabledByCost = true;
      stat.why = (stat.why || '') + '（自适应档已自动关闭：单次 sweep ' + stat.lastMs + 'ms > 200ms）';
    }
    return snapshot();
  }

  function snapshot() {
    return {
      enabled: enabled, active: stat.active, why: stat.why,
      nodeCount: stat.nodeCount, mounted: stat.mounted, culled: stat.culled,
      inWindow: stat.inWindow, always: stat.always, sweeps: stat.sweeps,
      mounts: stat.mounts, unmounts: stat.unmounts, estimated: stat.estimated,
      lastMs: stat.lastMs, lastReason: stat.lastReason,
      /* 逐拍增量读数（`T-100` 第一步）：最近 16 拍各自挂/摘了几个、为什么、挂完还剩几个。
       *  **只读**：任何判定都不读它（谁要拿它当判据，先想清楚"这是诊断还是契约"）。 */
      lastAttach: stat.lastAttach, lastDetach: stat.lastDetach, recent: stat.recent.slice(),
      marginRatio: MARGIN_RATIO, minNodes: MIN_NODES,
      viewDebounceMs: VIEW_DEBOUNCE_MS, structureDebounceMs: STRUCTURE_DEBOUNCE_MS
    };
  }

  /** 排一次（**唯一的调度点**，尾随：每次都把定时器重置）。
   *  为什么尾随而不是"保留最早"：本任务要的是"**停下来之后算一次**"（平移/拖动每帧都来），
   *  保留最早会变成"每 120ms 算一次"（节流），拖动过程里照样在算 —— 那正是要避免的。 */
  function schedule(delayMs, reason) {
    const d = (typeof delayMs === 'number' && isFinite(delayMs) && delayMs >= 0) ? delayMs : 0;
    if (!installed) return { queued: false, delayMs: d, reason: reason || 'layout' };  // 还没建树：不算、也不占定时器
    if (timer) clearTimeout(timer);
    schedReason = reason || 'layout';
    timer = setTimeout(() => { timer = 0; sweep(schedReason); }, d);
    return { queued: true, delayMs: d, reason: schedReason };
  }

  /** 停掉待办（取消调度，不执行） */
  function cancel() {
    if (timer) clearTimeout(timer);
    timer = 0;
  }

  /* ---------------- 库方法的两个包装（**必须**，理由写在这里） ----------------
   * 元素被摘掉之后，库有两个方法会**踩空**：
   *   ① `view.remove_node(node)` → `this.e_nodes.removeChild(element)`：
   *      元素不在文档里 ⇒ `NotFoundError` ⇒ **删节点直接抛错**（"删了没反应"还会误当成数据问题）；
   *   ② `view.update_node(node)` → `element.clientWidth/clientHeight`（并写回 `_data.view.width/height`）：
   *      脱离文档的元素 `clientWidth === 0` ⇒ **节点尺寸被改写成 0** ⇒ 布局把它当成一个点，
   *      整棵子树挤在一起（而且这是**静默**的：看起来只是"排得怪"）。
   *  两者的修法一样：**先把它挂回来再交给库**（下次 sweep 自然会再摘掉）。
   *  ⚠️ 只包这两个，别顺手把 `clear_nodes` / `reset` 也包上 —— 那两条本来就是"重建"，不需要。 */
  function wrapView(view) {
    if (!view || view.__cullWrapped) return false;
    const origRemove = view.remove_node;
    if (typeof origRemove === 'function') {
      view.remove_node = function (node) {
        try {
          if (installed && node) {
            addSubtree(node.id, new Set()).forEach((id) => {
              const n = installed.jm.mind.nodes[id];
              const it = n ? itemOf(installed, n) : null;
              if (it && !it.mounted) attachOne(installed, it);
            });
          }
        } catch (e) { /* 挂不回去也别拦着删除（那只会在 removeChild 上再抛一次） */ }
        return origRemove.apply(this, arguments);
      };
    }
    const origUpdate = view.update_node;
    if (typeof origUpdate === 'function') {
      view.update_node = function (node) {
        try {
          if (installed && node) {
            const it = itemOf(installed, node);
            if (!it.mounted) attachOne(installed, it);
          }
        } catch (e) { /* 同上：量不到只是尺寸估 */ }
        return origUpdate.apply(this, arguments);
      };
    }
    view.__cullWrapped = true;
    view.__unwrapCull = function () {
      if (typeof origRemove === 'function') view.remove_node = origRemove;
      if (typeof origUpdate === 'function') view.update_node = origUpdate;
      view.__cullWrapped = false;
    };
    return true;
  }

  /* ---------------- 对外：安装 / 重算 / 回退 / 读数 ---------------- */

  /**
   * 装一次（`renderMind` 末尾调；每棵新树一次）。**幂等但会重置**：
   * 新 jm 实例 ⇒ 旧记账（定时器/统计）作废，重新包 view、重新排首屏。
   * @param {object|{jm:object}} arg jsMind 实例（或 `{jm}`）
   * @returns {{ok:boolean, reason?:string}}
   */
  function install(arg) {
    const jm = (arg && arg.jm) ? arg.jm : arg;
    if (!jm || !jm.view) return { ok: false, reason: '没有 jm 实例' };
    const view = jm.view;
    const layer = view.e_nodes || (typeof document !== 'undefined' && document.querySelector('jmnodes')) || null;
    const panel = view.e_panel || (typeof document !== 'undefined' && document.getElementById('jsmind_container')) || null;
    cancel();
    installed = { jm: jm, layer: layer, panel: panel };
    stat.nodeCount = (jm.mind && jm.mind.nodes) ? Object.keys(jm.mind.nodes).length : 0;
    if (!layer) { stat.why = '没有节点层（jmnodes）'; return { ok: false, reason: '没有节点层' }; }
    wrapView(view);
    /* 首屏：下一拍算一次（那时 `renderMind` 末尾的 `centerOnRoot` 已经落位，视口是**最终**视口）。
     * 再补一次 120ms 后的（`renderMind` 里有一个 `setTimeout(…, 80)` 会再 `centerOnRoot()` 一次，
     * 视口会动 ⇒ 用同一个尾随定时器自然排到它之后）。 */
    schedule(STRUCTURE_DEBOUNCE_MS, 'render');
    schedule(VIEW_DEBOUNCE_MS, 'render-settle');
    return { ok: true };
  }

  /** 一键回退 / 重新打开（**判据⑥**）。关掉是**立刻**全量挂载，不是"下次再说"。 */
  function setEnabled(on) {
    enabled = on !== false;
    if (!installed) return { enabled: enabled, mounted: 0, culled: 0 };
    if (!enabled) cancel();
    const r = sweep(enabled ? 'enable' : 'disable');
    return { enabled: enabled, mounted: r.mounted, culled: r.culled };
  }

  /** 只读：全部节点里"当前该常挂"的 id（判据②/调试用；不参与业务） */
  function alwaysList() { return Array.from(alwaysIds()); }

  /** 元素（**挂没挂都给**）：给"按 id 找元素"的地方用（`document.querySelector` 找不到摘掉的）。 */
  function nodeEl(id) {
    const jm = installed && installed.jm;
    const n = (jm && jm.mind && jm.mind.nodes) ? jm.mind.nodes[id] : null;
    return (n && n._data && n._data.view && n._data.view.element) || null;
  }

  /** 节点盒子（**逻辑坐标**，与 `nodeBorderRect` 同空间）—— 摘掉的节点用它，
   *  唯一消费者是 `app-view.js` 的 `borderRectOfId`（连线端点不能因为没挂 DOM 就消失）。 */
  function borderRect(id) {
    const jm = installed && installed.jm;
    const n = (jm && jm.mind && jm.mind.nodes) ? jm.mind.nodes[id] : null;
    if (!n) return null;
    const nb = nodeBoxOf(n);
    return { left: nb.left, right: nb.left + nb.w, top: nb.top, bottom: nb.top + nb.h,
      cx: nb.left + nb.w / 2, cy: nb.top + nb.h / 2, w: nb.w, h: nb.h };
  }

  /** 未挂载且**布局可见**的节点，换算成 `measureNodes` 那套"容器内、已按 s 缩放"的像素。
   *  为什么必须给它们：路由与收据是按**全量**节点判的（"线不许穿第三方节点"要和加裁剪之前
   *  逐项相同）；少给一个节点，收据就会把"穿过它的线"判成通过 —— 那不是优化，是**判错**。
   *  ⚠️ 布局不可见（折叠在里面的）**不进这个集合**：它们本来就不显示，
   *     加进来只会凭着"布局坐标"报出肉眼不存在的重叠（假红）。
   *  @returns {Array<{id,x,y,w,h,shape,embed,virtual:boolean}>}
   */
  function virtualNodes() {
    const env = installed;
    if (!env || !enabled) return [];
    const list = collect(env);
    const pan = panState();
    const s = pan.s || 1;
    const out = [];
    list.forEach((it) => {
      if (it.mounted || !it.visible || it.id === ROOT_ID) return;
      const b = it.vbox;
      out.push({
        id: it.id,
        x: pan.x + (b.left + b.w / 2) * s,
        y: pan.y + (b.top + b.h / 2) * s,
        w: b.w * s, h: b.h * s,
        shape: it.embed ? 'rect' : (MM.shapeOf ? MM.shapeOf(it.node) : 'rect'),
        embed: it.embed,
        virtual: true
      });
    });
    return out;
  }

  MM.CULL_MIN_NODES = MIN_NODES;
  MM.CULL_MARGIN_RATIO = MARGIN_RATIO;
  MM.CULL_VIEW_DEBOUNCE_MS = VIEW_DEBOUNCE_MS;
  MM.CULL_STRUCTURE_DEBOUNCE_MS = STRUCTURE_DEBOUNCE_MS;
  MM.setAdaptiveCulling = function (on) { adaptiveCulling = !!on; return adaptiveCulling; };
  MM.cullAdaptiveOn = function () { return adaptiveCulling; };
  MM.cullInstall = install;
  MM.cullSweep = sweep;                 // 立刻算一次（判据/冒烟用；幂等）
  MM.cullSchedule = schedule;           // 唯一的排程入口（app-view 的三处钩子调它）
  MM.cullCancel = cancel;
  MM.setViewportCulling = setEnabled;   // 一键回退（判据⑥）
  MM.viewportCullingEnabled = () => enabled;
  MM.cullStats = snapshot;              // 只读读数
  MM.cullAlwaysIds = alwaysList;        // 常挂三类的现状（只读）
  MM.cullNodeEl = nodeEl;               // 按 id 取元素（摘掉的也给）
  MM.cullBorderRect = borderRect;       // 未挂载节点的逻辑边框（borderRectOfId 的兜底）
  MM.cullVirtualNodes = virtualNodes;   // 未挂载节点的测量补位（measureNodes 用）
  MM.cullPlan = planCull;               // 纯判定出口（性能读数 / 判据①可直接驱动它）
  MM.cullWindow = viewportWindow;       // 纯函数出口（判据可复算窗口）
})();
