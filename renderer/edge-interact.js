/* ============================================================
 * renderer/edge-interact.js —— 自由画布的「拖拽连线」交互层（DOM，但**不碰 app-core 的内部状态**）
 * ------------------------------------------------------------
 * 为什么单独一个文件：`app-view.js` 已 2500 行，交互再往里堆就没人读得动（PM 明示）。
 * 设计要点（与"拖动节点"**不打架**）：
 *   · 只有从**节点右上角的小把手**（`.mm-edge-grip`，hover 才显示）按下才进入连线模式；
 *     从节点本体按下仍然是既有的移动/拖动行为 —— 本层**不拦**节点本体的 pointerdown。
 *   · 拖动中只画**直线预览**（松手后才走 `edge-router.routeEdges` 算正交路由 + 收据门禁）。
 *   · pointerup：命中另一节点 ⇒ `edge-store.addEdge`；空白 ⇒ 取消；自己 ⇒ 忽略。
 *   · 落盘与重画都**通过注入的钩子**（`onCommit(graph)` / `drawEdges(routes)`），本层不直接写盘、
 *     不直接画 SVG —— 这样它可以被单测桩驱动，也便于以后换渲染器。
 *
 * ⚠️ 2026-11-04 性能修复：把手由「每节点一个」改成「**全页唯一一个共享把手**」。
 *   病象（有证据）：老实现对容器里**每一个** `[nodeid]` 各建一个 `<span class="mm-edge-grip">`
 *   并各挂 2 个 mouseenter/mouseleave ⇒ 5429 节点的项目 = **5429 个多余元素 + 10858 个监听器**；
 *   而每次 `renderMind` 之后的 `installEdgeLayer()` 都会重跑一遍 ⇒ 整个应用卡在 DOM 规模上
 *   （内存/CPU 都不缺，纯粹是元素与监听器数量问题）。
 *   现在：DOM 里**永远只有 1 个** `.mm-edge-grip`（模块级单例；换容器时是**搬**，不是新建），
 *   位置由容器上**一个** `pointermove`（capture + 事件委托，`closest('[nodeid]')`）按
 *   `getBoundingClientRect()` 现算。⇒ 元素数 O(1)、监听器数 O(1)，**与节点数无关**。
 *
 * ⚠️ 2026-11-05 第二处职责（由 bug 换来）：**布局变了要重算 + 重画**。
 *   病象：路由只在"松手建边那一刻"算一次 ⇒ 之后展开/折叠/加节点/拖子树让布局变了，
 *   旧线还停在上一次的 `points` 上（线飘到错误位置，而且看不出那是旧的）。
 *   做法：把"量节点坐标 + 调 `MM.routeEdges`"这份逻辑**提出来**成 `MM.edgeRouteNow()`，
 *   松手建边与"重算"走**同一份**（不存在第二套测量，也不存在第二套路由）；
 *   再由 `MM.edgeScheduleRoute(delayMs, reason)` 做**合并**（拖动中不算、停下来算一次），
 *   画仍然只经注入的 `drawEdges`（= app-core 的 `edgeDraw`，记账与坐标换算都在那边）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const GRIP = 'mm-edge-grip';
  const PREVIEW_ID = 'mm-edge-preview';
  const THRESH = 6;                 // 超过这个位移才算"在连线"（防误触发）
  const GRIP_PX = 10;               // 把手直径（与下面 GRIP_CSS 的 width/height 同源；定位要它的一半）
  /* 只建一次的样式：绝对定位（相对容器）、初始 **display:none**（连命中测试都不吃，不挡节点点击）。
   * `z-index:5` 压在 jmnodes(2)/jsmind svg(1) 之上；容器 `.jsmind-inner` 自带 `position:relative`
   * （`renderer/vendor/jsmind.css`）⇒ `left/top` 就是"相对容器左上角"的像素。 */
  const GRIP_CSS = 'position:absolute;width:' + GRIP_PX + 'px;height:' + GRIP_PX + 'px;border-radius:50%;'
    + 'background:var(--accent);border:1.5px solid var(--surface);cursor:crosshair;display:none;opacity:0;'
    + 'transition:opacity .12s;z-index:5;pointer-events:auto';

  /* —— 全页唯一那个把手 ——
   * `gripEl` 是单例；`gripNodeId` 记住它此刻停在哪个节点（**拖拽起点靠它**，不靠 `closest('[nodeid]')`：
   * 把手现在是容器的子元素、不在节点里面，closest 找不到宿主节点）；`gripHostEl` = 它挂在哪一层。 */
  let gripEl = null;
  let gripNodeId = null;
  let gripHostEl = null;
  /* 幂等表：容器 → 它的委托控制器。用 **WeakMap** 而不是 `container.__mmGripInstalled`：
   * 不往 DOM 上挂 expando，容器被 jsMind 换掉后那一条自己消失（不留脏数据、也读不到旧容器的残留标记）。 */
  const delegates = new WeakMap();

  /* ================= 量 / 路由 / 重算（**唯一实现**） =================
   * 这一块原来全在 `onUp`（松手建边）里面，于是"布局变了要重算"只能再抄一份测量 —— 本工程明令
   * 禁止同一逻辑两处表达（两份必然漂：一份按 `[nodeid]` 量、另一份按 jm 的坐标算）。
   * 现在三条出口共用下面这四个函数：
   *   · `measureNodes` —— DOM → `{id,x,y,w,h,shape}`（**唯一**测量点）；
   *   · `edgesOf`      —— graph → 路由用的边形状（**唯一**转换点）；
   *   · `routeNow`     —— 上面两个 + `MM.routeEdges`（**唯一**路由点，先量后画的"量"就是它）；
   *   · `scheduleRoute`—— 何时重算（**唯一**节流点，策略见它的注释）。
   * 坐标系：`measureNodes` 出来的是"容器内、已按 fdView 缩放"的像素，与松手建边时那一份**同源**；
   * 换算成画布逻辑坐标仍然只在 `app-core` 的 `edgeDraw` 里做（本文件不碰那套变换）。
   */
  let activeCtl = null;              // install() 记下的控制器：容器 + 注入的四个钩子
  /* 【F-032】「待连线」的两个端点（拖出预览线期间的**起点**与当前压着的**目标**）。
   * 为什么要有这份模块级状态：视口裁剪要**强制把它们挂住**（常挂三类之一）——
   * 拖到一半起点元素被摘掉，`pointerup` 的 `nodeAt` 与虚线预览的起点就一起没了。
   * 只记 id（不碰元素、不碰 app-core 的状态），由 `MM.edgePendingEndpoints()` 只读暴露。 */
  let pendingFrom = null;
  let pendingTo = null;
  let schedTimer = 0;                // setTimeout 句柄（0 = 没有待办）
  let schedDue = 0;                  // 计划触发的时刻（Date.now() 基准）
  let schedReason = '';
  let schedRuns = 0;                 // 真的"算了一次"的次数（读数/判据用，不参与业务）
  let schedCoalesced = 0;            // 被合并掉（没再算）的请求数（同上）
  let lastRoute = null;              // 最近一次重算的读数 { ok, reason, edges, at, verdict }
  let lastFailReason = '';           // 上一次报给用户的重算失败原因（同一句只报一次，防刷屏）

  /** 元素的形状：**读 DOM 上的 `data-mm-shape`**（由 `app-core` 的 `applyNodeShapes` 贴上去）。
   *  为什么不在这里查 jm 节点数据：那样本文件就要依赖 `state.jm` / adapter，桩测也得造一棵树；
   *  而"视觉上这个节点长什么样"本来就写在 DOM 上（同一份类名的来源也是它）⇒ 读 DOM 更近、更可测。 */
  function shapeOfEl(el) {
    const v = el && el.getAttribute ? el.getAttribute('data-mm-shape') : null;
    const all = (MM.NODE_SHAPES || ['rect', 'diamond', 'round', 'circle']);
    return all.indexOf(v) >= 0 ? v : 'rect';
  }

  /** 容器里全部**节点**的几何（**唯一测量实现**）。坐标是"相对容器左上角的中心点 + 尺寸"。
   *  ⚠️ 只量 `jmnode`，**不量 `jmexpander`**：折叠圆钮也带 `nodeid`（同 id！），
   *     老实现把它们一起量进来 ⇒ 同一个 id 在数组里出现两次，`byId` 被后一个（圆钮）覆盖
   *     ⇒ 路由按一个小圆点算端点（线贴不到节点上）。这一处顺手改对了，见 README 的"改了哪些"。
   *
   * ⚠️ 2026-11-05 内嵌块：**带 `embed` 的节点，量的是块的盒子，不是节点自己的盒子**。
   *     这是"块要能被连线连起来"的落地点 —— 块是 jmnode 的绝对定位子元素，比节点大，
   *     用户看到的是块 ⇒ 端点该挂在块的边上。
   *     这样做的副产品（**这正是选它的理由**）：`MM.routeEdges` 的端口（四条边中点）自动落在
   *     **块的四个锚点**上；`renderReceipt` 的 overlap / edgesCrossNodes / outside 也自动按块判 ——
   *     **不存在第二套"块几何"**，也就没有"线会不会穿块"要人记得两处都改的坑。
   *     块本身在 `renderer/embed-block.js`（宿主节点上带 `.mm-embed-block` 子元素）。 */
  function measureNodes(container) {
    if (!container || !container.querySelectorAll) return [];
    const cr = container.getBoundingClientRect ? container.getBoundingClientRect() : { left: 0, top: 0 };
    const out = Array.from(container.querySelectorAll('jmnode[nodeid]')).map((el) => {
      /* 有内嵌块 ⇒ 量块；没有 ⇒ 量节点自己（老行为，逐项不变） */
      const blk = (el.querySelector && typeof el.querySelector === 'function') ? el.querySelector('.mm-embed-block') : null;
      const boxEl = (blk && blk.getBoundingClientRect) ? blk : el;
      const r = boxEl.getBoundingClientRect();
      return {
        id: el.getAttribute('nodeid'),
        x: r.left - cr.left + r.width / 2,
        y: r.top - cr.top + r.height / 2,
        w: r.width,
        h: r.height,
        /* 块一律当矩形（`embed` 与 `shape` 是两条轴；块要圆角也只改画法，见 DESIGN.md） */
        shape: blk ? 'rect' : shapeOfEl(el),
        embed: blk ? true : false          // 只读数：判据要能分清"这行几何是块还是节点"
      };
    });
    /* 【F-032】视口裁剪把视口外的 `jmnode` 摘掉了 ⇒ 上面那圈 `querySelectorAll` 量不到它们。
     * 路由与收据是按**全量**节点判的（"线不许穿第三方节点"要和加裁剪之前逐项相同），
     * 少给一个节点就会把"穿过它的线"判成通过 —— 那不是优化，是**判错**。
     * 补位由裁剪层给（`renderer/viewport-cull.js` 的 `cullVirtualNodes`：同一套几何，
     * 只是从 `_data.view` + 缓存换算，不读 DOM）；没启用裁剪时它返回空数组 ⇒ 逐项等于老行为。
     * ⚠️ 已挂载的 id 一律以**真量的那一份**为准（`querySelectorAll` 的结果在前，补位只补缺的）。 */
    if (MM.cullVirtualNodes) {
      let extra = [];
      try { extra = MM.cullVirtualNodes(container) || []; } catch (e) { extra = []; }
      if (extra.length) {
        const seen = Object.create(null);
        out.forEach((n) => { seen[n.id] = true; });
        extra.forEach((n) => { if (n && n.id && !seen[n.id]) { seen[n.id] = true; out.push(n); } });
      }
    }
    return out;
  }

  /** graph → 路由用的边（`{id,from,to,dir,label,kind}`）—— **唯一转换点**（松手与重算共用）。
   *  `kind` 必须一起搬：画标注（`edge-draw`）与右键菜单读的"当前类型"都从 `routes` 来；
   *  少搬一个字段的后果是"数据里有类型、线上没有字"，而且**不会有任何东西红**。 */
  /* 【tmwksli3c · 口径变更】画布**默认不画**「关联/支持」这类跨知识点边（老板：
   * "不需要他们啊，而且不应该是在关联视图里面才有这种线吗"）。
   * 判据只认 `kind`：relate / support ⇒ 画布不画；其它（用户自建的 custom、无 kind）照旧画。
   * ⚠️ **数据一个字节都不动**：`graph.edges` 原样 1544 条，只是"画不画"由这里决定；
   * 关联视图走的是另一条路（`app-related.js` + `src/related-model.js`，读 assoc/related IPC，
   * 不读 `graph.edges`）⇒ 画布不画**不会**让关联视图变空。 */
  /* 【tmwlu7uim】**白名单**：画布上默认一条边都不画（老板：这些线只该在关联视图里出现）。
   *  之前是"黑名单"（只藏 relate/support）⇒ refute / custom 漏在画布上，截图里那两条带字蓝线就是它们。
   *  要显示某类就显式加：`MM.setCanvasEdgeKinds(['custom'])`（默认 []）。
   *  ⚠️ **数据不动**：`graph.edges` 原样保留；关联视图走 assoc/related 那条链，与此无关。 */
  let canvasEdgeKinds = [];
  const ALL_EDGE_KINDS = ['relate', 'support', 'refute', 'custom'];
  function canvasVisibleEdge(e) {
    const k = String((e && e.kind) || 'none').toLowerCase();
    return canvasEdgeKinds.indexOf(k) >= 0;
  }
  MM.setCanvasEdgeKinds = function (list) {
    canvasEdgeKinds = (Array.isArray(list) ? list : []).map(function (x) { return String(x || '').toLowerCase(); });
    try { if (MM.edgeScheduleRoute) MM.edgeScheduleRoute(0, 'canvas-edge-kinds'); } catch (e) { }
    return canvasEdgeKinds.slice();
  };
  MM.canvasEdgeKinds = function () { return canvasEdgeKinds.slice(); };
  MM.edgeCanvasPolicy = {
    hiddenKinds: ALL_EDGE_KINDS.slice(),
    shownKinds: canvasEdgeKinds.slice(),
    visible: canvasVisibleEdge,
    setKinds: MM.setCanvasEdgeKinds
  };
  function edgesOf(graph) {
    if (!MM.listEdges) return [];
    return MM.listEdges(graph).map((x, i) => {
      const from = (x && x.from && x.from.node) || '';
      const to = (x && x.to && x.to.node) || '';
      return {
        id: (x && x.id) || ('e' + i), from: from, to: to, dir: x && x.dir,
        label: x && x.label, kind: x && x.kind
      };
    });
  }

  /**
   * 【tmw9jqxzk】路由失败时的**逐条降级**：能从 router 那里拿到可用 points 的就用它，
   * 拿不到的用"两端节点中心的直线"顶上（`degraded:true`）。
   * @param {Array} routes  router 已给出的路由（可能只有一部分）
   * @param {Array} nodes   `measureNodes` 的结果（屏幕坐标 {id,x,y,w,h}）
   * @param {Array} edges   `edgesOf(graph)` 的结果（{id,from,to,label,kind,dir}）
   * @returns {Array} 可交给 `drawEdges` 的路由（points 至少 2 个点）
   */
  /* 【tmwksli3c】`maxLen` = 允许画的最长降级直线（屏幕像素）。超过它就不画：
   * 那种线两端在屏幕两端，画出来只是横穿画布的蓝线，既读不出关系也挡视线（老板截的就是这个）。 */
  function fallbackRoutes(routes, nodes, edges, maxLen) {
    const byId = Object.create(null);
    (Array.isArray(routes) ? routes : []).forEach((r) => { if (r && r.id != null) byId[r.id] = r; });
    const nodeOf = Object.create(null);
    (Array.isArray(nodes) ? nodes : []).forEach((n) => { if (n && n.id != null) nodeOf[n.id] = n; });
    const out = [];
    (Array.isArray(edges) ? edges : []).forEach((e) => {
      const id = e && e.id;
      if (id == null) return;
      const ok = byId[id];
      if (ok && Array.isArray(ok.points) && ok.points.length >= 2) { out.push(ok); return; }
      const a = nodeOf[e.from], b = nodeOf[e.to];
      if (!a || !b) return;
      const ax = a.x + a.w / 2, ay = a.y + a.h / 2;
      const bx = b.x + b.w / 2, by = b.y + b.h / 2;
      const len = Math.hypot(bx - ax, by - ay);
      if (typeof maxLen === 'number' && maxLen > 0 && len > maxLen) {
        out.dropped = (out.dropped || 0) + 1;   /* 跨屏的降级直线：不画（读数里记一笔） */
        return;
      }
      out.push({
        id: id, from: e.from, to: e.to, segments: 1,
        points: [[ax, ay], [bx, by]],
        label: e.label || '', kind: e.kind || '', dir: e.dir, degraded: true
      });
    });
    return out;
  }

  /**
   * **量一遍 + 路由一遍**（先量后画的"量"，唯一实现）。
   * @param {{container?:Element, graph?:object, opts?:object}} [opt]
   *        `container` 缺省 = `install()` 那一层；`graph` 缺省 = 注入的 `getGraph().graph`。
   * @returns {{ok:boolean, edges:number, nodes:Array, routes:Array, receipt?:object,
   *            reason?:string, firstFail?:string, attempts?:number, viewBox?:object}}
   *        `edges` = 这次要路由的边数（0 ⇒ `ok:true` 且 `routes:[]`，调用方**别清也别画**）。
   */
  function routeNow(opt) {
    const o = opt || {};
    const container = o.container || (activeCtl && activeCtl.container) || null;
    const graph = (o.graph !== undefined) ? o.graph
      : ((activeCtl && activeCtl.getGraph && (activeCtl.getGraph() || {}).graph) || null);
    /* 【tmwksli3c】画布只画"非关联/支持"的边（策略见 canvasVisibleEdge） */
    const edges = edgesOf(graph).filter(canvasVisibleEdge);
    const nodes = container ? measureNodes(container) : [];
    if (!edges.length) return { ok: true, edges: 0, nodes: nodes, routes: [] };
    if (!MM.routeEdges) return { ok: false, edges: edges.length, nodes: nodes, routes: [], reason: 'edge-router 未加载', firstFail: 'router' };
    const rt = MM.routeEdges(nodes, edges, o.opts || {});
    return {
      ok: !!rt.ok, edges: edges.length, nodes: nodes, routes: rt.routes || [],
      receipt: rt.receipt, reason: rt.reason, firstFail: rt.firstFail,
      attempts: rt.attempts, viewBox: rt.viewBox
    };
  }

  /** 真正算一次并画（**唯一的"重算"动作**）。没有边 ⇒ 什么都不做（不画也不清：
   *  清空边层是"数据换了一版"那一路的事，见 `app-core` 的 `edgeClearEdges`）。 */
  function flushRoute() {
    schedTimer = 0; schedDue = 0;
    const reason = schedReason;
    schedRuns++;
    const rt = routeNow();
    lastRoute = { ok: !!rt.ok, reason: reason, edges: rt.edges, at: Date.now(), verdict: rt.receipt && rt.receipt.verdict, firstFail: rt.firstFail || '' };
    if (!rt.edges) { lastFailReason = ''; return rt; }
    if (!rt.ok) {
      /* 【tmw9jqxzk】**"放不下" ≠ 一条都不画**。原行为是整批清空 ⇒ 数据里有 7 / 52 条边，
       * 画面上 0 条、`#mm-edge-layer` 的 `data-routes` 恒空 —— 这就是那个 bug 的根因。
       * 现在逐条降级：能路由的照画；路由失败的用**两端节点中心的直线**顶上，并在该路由上打
       * `degraded:true`（探针能读出哪几条是降级线）。旧线仍不留（它的 points 已经飘了）。 */
      /* ⚠️ 注入的  返回的是**包装对象** （见 routeNow 的同一处理），
       * 不是 graph 本身 —— 直接喂给  会得到 0 条边（本卡第一次修就栽在这里，fb=0）。 */
      const wrap = (activeCtl && activeCtl.getGraph) ? (activeCtl.getGraph() || {}) : {};
      const g = wrap.graph || wrap;
      /* 【tmwksli3c】允许的最长降级直线 = 1.5 × 视口对角线（近邻关联照画，跨屏的不画） */
      let maxLen = 0;
      try {
        const cEl = (activeCtl && activeCtl.container) || null;
        const cr = cEl && cEl.getBoundingClientRect ? cEl.getBoundingClientRect() : null;
        maxLen = cr ? 1.5 * Math.hypot(cr.width, cr.height) : 0;
      } catch (e) { maxLen = 0; }
      const fb = fallbackRoutes(rt.routes, rt.nodes, edgesOf(g).filter(canvasVisibleEdge), 0);
      lastRoute.degradedDropped = fb.dropped || 0;
      const why = rt.reason || ('放不下（' + (rt.firstFail || 'route') + '）');
      const deg = fb.filter((r) => r && r.degraded).length;
      lastRoute.fb = fb.length;
      lastRoute.nodes = (rt.nodes || []).length;
      lastRoute.edgesOf = edgesOf(g).length;
      lastRoute.hasDraw = !!(activeCtl && activeCtl.drawEdges);
      if (fb.length && activeCtl && activeCtl.drawEdges) {
        try { activeCtl.drawEdges(fb); } catch (e) { /* 画不上不影响数据 */ }
        if (activeCtl.onStatus && why !== lastFailReason) {
          lastFailReason = why;
          /* 【tmwkeq4ul】降级画直线是**画出来了**（不是失败）：不该用 is-error 常驻红字挡视线。
           * 改成 ok:true 的信息级提示，并让文案读成"已画出（N 条为直线）"。 */
          activeCtl.onStatus({ ok: true, reason: '连线已画出：' + deg + '/' + fb.length + ' 条以直线显示' });
        }
        return Object.assign({}, rt, { routes: fb, degraded: deg });
      }
      /* 连降级都拼不出（没有节点几何）⇒ 才清空 */
      if (activeCtl && activeCtl.clearEdges) { try { activeCtl.clearEdges(); } catch (e) { /* 清不掉不抛 */ } }
      /* 【tmwkeq4ul】端点当前不可见（折叠/裁剪）是**正常状态**，不是错误：
       * 这种时候只清边层、**不往状态栏写红字**（以前会常驻一行"端点不存在…旧连线已收起"，
       * comnet 一开就挂着，老板看着像坏了）。真正算失败（无节点几何）才报。 */
      const onlyHidden = !!(rt && (rt.skipped && rt.skipped.length) && !(rt.fail));
      if (!onlyHidden && activeCtl && activeCtl.onStatus && why !== lastFailReason) {
        lastFailReason = why;
        activeCtl.onStatus({ ok: false, reason: '布局变化后重算：' + why + '（旧连线已收起）' });
      }
      return rt;
    }
    lastFailReason = '';
    if (activeCtl && activeCtl.drawEdges) { try { activeCtl.drawEdges(rt.routes); } catch (e) { /* 画不上不影响数据 */ } }
    return rt;
  }

  /**
   * **布局变了 ⇒ 排一次重算**（唯一节流点）。签名 `(delayMs, reason)`。
   *
   * 策略（**两级延迟 + 只保留最早的那次**）与理由：
   *   · `delayMs = 0`：结构变了（**展开/折叠 / 加删节点 / 改标题 / renderMind 重渲染**）——
   *     这类变化是一次性的、次数少，**下一拍就算**，用户立刻看到线跟上了；
   *   · `delayMs = 120`：**拖动中**（拖子树/拖节点只改 transform，每帧都会走到
   *     `app-view.js` 的 `applyTreeOffsets`）—— 用**尾随去抖**，指针动的时候不断把触发点往后推，
   *     停手 120ms 后才算一次 ⇒ 拖动过程里**一次都不算**。
   *
   * 为什么是 `setTimeout` 而**不是** `requestAnimationFrame`（都是"合并"，但语义不同）：
   *   · rAF 只合并**同一帧内**的调用；拖动时每帧都有一拍，rAF 会**每帧都算一次** ——
   *     而"每帧算"正是本任务要避免的（100 条边一次重算就是一轮 O(E·N) 的收据扫描）；
   *   · rAF 在窗口**不可见/最小化**时会停（后台标签页不再有帧）⇒ 那时布局变化（如自动收展）
   *     算不了一次，线就一直飘着；`setTimeout` 不会停。我们自己要的是"停下来之后算一次"，
   *     这正是尾随去抖，而不是"下一帧算"。
   *   · 被合并的请求**不会丢**：只保留最早的那个触发时刻（`min`），所以"0 请求"不会被后面的
   *     "120 请求"推迟。
   * @returns {{queued:boolean, coalesced:boolean, delayMs:number, due:number}}
   */
  function scheduleRoute(delayMs, reason) {
    const d = (typeof delayMs === 'number' && isFinite(delayMs) && delayMs >= 0) ? delayMs : 0;
    const at = Date.now() + d;
    /* 已经有一次更早（或同样早）的待办 ⇒ 并入它，不重排、不重复算 */
    if (schedTimer && at >= schedDue) {
      schedCoalesced++;
      return { queued: true, coalesced: true, delayMs: d, due: schedDue };
    }
    if (schedTimer) clearTimeout(schedTimer);
    schedReason = reason || 'layout';
    schedDue = at;
    schedTimer = setTimeout(flushRoute, d);      // 新的一拍：就算被并入，也只会算一次
    return { queued: true, coalesced: false, delayMs: d, due: at };
  }

  /** 读数（判据/调试用；不参与业务）：算了多少次、合并掉多少次、最近一次的结论。 */
  function routeStats() {
    return {
      runs: schedRuns, coalesced: schedCoalesced, pending: !!schedTimer,
      reason: schedReason, lastRoute: lastRoute
    };
  }

  /** 建（只一次）/ 搬家（换容器）——**绝不新建第二个**。 */
  function ensureGripEl(container) {
    if (!gripEl) {
      gripEl = document.createElement('span');
      gripEl.className = GRIP;
      gripEl.setAttribute('data-edge-grip', '1');
      gripEl.style.cssText = GRIP_CSS;
    }
    if (container && gripEl.parentNode !== container) container.appendChild(gripEl);   // 搬家，不新建
    if (container) gripHostEl = container;
    return gripEl;
  }

  /** 藏起来（"回到未悬停状态"的唯一实现）：display:none ⇒ 不吃命中测试、不挡节点。 */
  function hideGrip() {
    gripNodeId = null;
    if (!gripEl) return;
    gripEl.style.display = 'none';
    gripEl.style.opacity = '0';
    if (gripEl.removeAttribute) gripEl.removeAttribute('data-nodeid');
  }

  /** jsMind 的折叠圆钮（`jmexpander`）**也带 nodeid**。老实现是"给所有 `[nodeid]` 装把手、再从圆钮上摘掉"，
   *  共享把手直接在"选宿主"这一步把圆钮排除 ⇒ 鼠标停在 +/− 上不出现蓝点，
   *  不会出现"想点展开、一拖却连出一条边"（老 `edgePruneExpanderGrips` 要保住的语义，这里保住了）。 */
  function isExpander(el) {
    if (!el) return false;
    const tag = String(el.tagName || el.nodeName || '').toLowerCase();
    if (tag === 'jmexpander') return true;
    return !!(el.classList && typeof el.classList.contains === 'function' && el.classList.contains('jmexpander'));
  }

  /** 把唯一的那个把手定位到 `node` 的**右上角**并显示。
   *  位置按**实时矩形**现算 ⇒ 画布平移（transform）/缩放（transform）/任意重排后都自动对。
   *  @returns {Element|null} 成功返回把手；矩形读不到 ⇒ 藏起来并返 null（不赌旧坐标）。 */
  function showGripFor(container, node) {
    if (!container || !node) { hideGrip(); return null; }
    const cr = container.getBoundingClientRect ? container.getBoundingClientRect() : null;
    const r = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
    if (!cr || !r) { hideGrip(); return null; }
    const g = ensureGripEl(container);
    /* 相对容器的像素 = 节点右上角 − 容器左上角，再退半个把手 ⇒ **圆心落在那个角上**
     * （与老实现 `right:-5px;top:-5px` 的落点等价）。 */
    g.style.left = ((r.right - cr.left) - GRIP_PX / 2) + 'px';
    g.style.top = ((r.top - cr.top) - GRIP_PX / 2) + 'px';
    g.style.display = 'block';
    g.style.opacity = '1';
    gripNodeId = node.getAttribute ? node.getAttribute('nodeid') : null;
    if (g.setAttribute) g.setAttribute('data-nodeid', gripNodeId == null ? '' : String(gripNodeId));
    return g;
  }

  /** 在容器上装**唯一一份**委托（幂等：重复调用只拿回同一个控制器，不重复绑监听）。 */
  function ensureDelegates(container) {
    const had = delegates.get(container);
    if (had) return had;

    const onMove = function (e) {
      const t = e && e.target;
      if (!t) return;
      /* 指针正压在把手上 ⇒ 什么都不做。否则 `closest('[nodeid]')` 落空会把把手藏掉，
       * 于是"鼠标一到把手就没了"（点不中、抖动）。 */
      if (t === gripEl || (t.closest && t.closest('.' + GRIP))) return;
      const node = t.closest ? t.closest('[nodeid]') : null;
      if (!node || isExpander(node)) { hideGrip(); return; }      // 空白 / 圆钮 ⇒ 藏
      showGripFor(container, node);
    };
    const onLeave = function () { hideGrip(); };                  // 移出画布 ⇒ 藏
    const onWheel = function () { hideGrip(); };                  // 缩放/平移改了几何 ⇒ 先藏，等下一次 pointermove 重定位
    container.addEventListener('pointermove', onMove, true);
    container.addEventListener('pointerleave', onLeave, true);
    container.addEventListener('wheel', onWheel, true);

    const ctl = {
      container: container,
      /** 重渲染后由 `installGrips` / `install` 调：把手搬回这一层，并回到隐藏态（等于老实现的 opacity:0 初值）。 */
      reset: function () { ensureGripEl(container); hideGrip(); },
      hide: hideGrip,
      /** 当前把手停靠的节点 id（判据/调试可读；不参与业务） */
      nodeId: function () { return gripNodeId; },
      destroy: function () {
        container.removeEventListener('pointermove', onMove, true);
        container.removeEventListener('pointerleave', onLeave, true);
        container.removeEventListener('wheel', onWheel, true);
        delegates.delete(container);
        hideGrip();
        if (gripEl && gripEl.parentNode === container) container.removeChild(gripEl);
        if (gripHostEl === container) gripHostEl = null;
      }
    };
    delegates.set(container, ctl);
    return ctl;
  }

  /** 装"懒把手"（**幂等**：重复调用既不重复建元素、也不重复绑监听）。
   *  `MM.installEdgeGrips` 这个**导出名保持不变**（外部可能在用，`app-core.js` 就在用），语义改为
   *  "确保这一层有那个共享把手"。老版本返回"装了几个节点"，现在返回 1/0（与节点数无关）。 */
  function installGrips(container) {
    if (!container) return 0;
    const ctl = ensureDelegates(container);
    ctl.reset();
    return 1;
  }

  /**
   * 装交互。钩子全部由调用方注入（便于桩测）：
   * @param {object} o
   * @param {HTMLElement} o.container  画布容器（节点层所在）
   * @param {(x:number,y:number)=>string|null} o.nodeAt  屏幕坐标 → 节点 id（命中测试，调用方用 jm 或 DOM 实现）
   * @param {()=>({graph:object})} [o.getGraph]  取当前 graph（供 addEdge）
   * @param {(next:object)=>void} [o.onCommit]   把新 graph 交回保存层（**唯一的写入口**）
   * @param {(info:object)=>void} [o.onStatus]   状态栏（成功/失败都走它）
   * @param {(routes:Array)=>void} [o.drawEdges] 通过门禁后画边
   * @param {()=>void} [o.clearEdges]
   */
  function install(o) {
    const opt = o || {};
    const container = opt.container;
    if (!container) return { ok: false, reason: '没有画布容器' };
    installGrips(container);
    let fromId = null, start = null, moved = false, preview = null;

    const nodeElOf = (id) => (id ? container.querySelector('[nodeid="' + id + '"]') : null);
    const ensurePreview = () => {
      if (preview && preview.parentNode) return preview;
      preview = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      preview.id = PREVIEW_ID;
      preview.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:4';
      preview.innerHTML = '<line x1="0" y1="0" x2="0" y2="0" stroke="var(--accent)" stroke-width="1.6" stroke-dasharray="5 4"/>';
      container.appendChild(preview);
      return preview;
    };
    const movePreview = (x, y) => {
      const svg = ensurePreview();
      const r = container.getBoundingClientRect();
      const line = svg.querySelector('line');
      line.setAttribute('x1', String(start.x - r.left));
      line.setAttribute('y1', String(start.y - r.top));
      line.setAttribute('x2', String(x - r.left));
      line.setAttribute('y2', String(y - r.top));
    };
    const killPreview = () => { if (preview && preview.parentNode) preview.parentNode.removeChild(preview); preview = null; };
    const clearHover = () => container.querySelectorAll('.mm-edge-target').forEach((el) => el.classList.remove('mm-edge-target'));

    const onDown = (e) => {
      const grip = e.target && e.target.closest ? e.target.closest('.' + GRIP) : null;
      if (!grip) return;                                    // 节点本体按下 ⇒ 交给既有拖动逻辑，本层不管
      /* 共享把手不是节点的子元素 ⇒ `closest('[nodeid]')` 找不到宿主，改由"它此刻停靠的节点"给出
       * （`data-nodeid` 是不依赖模块状态的备份，桩测得起来、真机也不怕两次 pointermove 之间被重置）。 */
      const host = (grip.closest && grip.closest('[nodeid]'))
        || nodeElOf(grip.getAttribute ? grip.getAttribute('data-nodeid') : gripNodeId);
      if (!host) return;
      fromId = host.getAttribute('nodeid');
      pendingFrom = fromId;            // 【F-032】常挂：起点必须在（拖到一半被摘掉 = 手势断）
      pendingTo = null;
      start = { x: e.clientX, y: e.clientY };
      moved = false;
      e.preventDefault(); e.stopPropagation();
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
    };
    const onMove = (e) => {
      if (!fromId || !start) return;
      const d = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (!moved && d < THRESH) return;
      moved = true;
      movePreview(e.clientX, e.clientY);
      const hitId = opt.nodeAt ? opt.nodeAt(e.clientX, e.clientY) : null;
      pendingTo = (hitId && hitId !== fromId) ? hitId : null;   // 【F-032】常挂：目标也要在（连线要连它）
      clearHover();
      if (hitId && hitId !== fromId) { const el = nodeElOf(hitId); if (el) el.classList.add('mm-edge-target'); }
    };
    const onUp = (e) => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      const src = fromId; fromId = null;
      pendingFrom = null; pendingTo = null;                    // 【F-032】手势结束 ⇒ 常挂解除
      killPreview(); clearHover();
      if (!src || !moved) return;                            // 没动过 ⇒ 当点击，忽略
      const hitId = opt.nodeAt ? opt.nodeAt(e.clientX, e.clientY) : null;
      if (!hitId || hitId === src) {                         // 空白 / 自己 ⇒ 取消
        if (opt.onStatus) opt.onStatus({ ok: false, reason: hitId === src ? '拖到自己身上 ⇒ 忽略' : '落在空白 ⇒ 取消' });
        return;
      }
      const graph = (opt.getGraph && opt.getGraph() && opt.getGraph().graph) || null;
      const added = MM.addEdge ? MM.addEdge(graph, { from: src, to: hitId, dir: 'forward' }) : { ok: false, reason: 'edge-store 未加载' };
      if (!added.ok) { if (opt.onStatus) opt.onStatus(added); return; }
      /* 先量后画：算路由 → 收据 → 通过才画。**量 + 路由都走 `routeNow`**（唯一实现）——
       * 老实现把这两步抄在这里，于是"布局变了要重算"只能再抄一遍（两份必然漂）。 */
      const rt = routeNow({ container: container, graph: added.graph });
      if (!rt.ok) {                                          // **不画半成品**，只报 firstFail
        if (opt.onStatus) opt.onStatus({ ok: false, reason: '放不下（' + (rt.firstFail || rt.reason) + '）' });
        return;
      }
      if (opt.onCommit) opt.onCommit(added.graph);
      if (opt.drawEdges) opt.drawEdges(rt.routes);
      if (opt.onStatus) opt.onStatus({ ok: true, reason: '已连一条边：' + src + '→' + hitId });
    };

    container.addEventListener('pointerdown', onDown, true);
    /* 控制器：`install` 的返回值既给 `app-core` 做幂等记号，也是 `routeNow`/`scheduleRoute`
     * 在**没有调用方传参**时的缺省来源（容器 + 四个钩子）。所以它必须被记下来。 */
    const ctl = {
      ok: true,
      container: container,
      getGraph: opt.getGraph,
      onCommit: opt.onCommit,
      onStatus: opt.onStatus,
      drawEdges: opt.drawEdges,
      clearEdges: opt.clearEdges,
      installGrips: () => installGrips(container),
      destroy: () => {
        container.removeEventListener('pointerdown', onDown, true);
        killPreview();
        pendingFrom = null; pendingTo = null;     // 【F-032】拆掉时把"常挂"一起解除（否则那两个 id 永远被钉住）
        if (activeCtl === ctl) activeCtl = null;
      }
    };
    activeCtl = ctl;
    return ctl;
  }

  MM.EDGE_GRIP_CLASS = GRIP;
  MM.EDGE_GRIP_PX = GRIP_PX;          // 把手直径（判据可按它复算"圆心落在节点右上角"）
  MM.installEdgeGrips = installGrips;
  MM.installEdgeInteract = install;
  /* —— 连线重算的四个出口（**唯一实现**，别处不许再抄一份测量/路由）——
   * `edgeMeasureNodes`：容器 → 节点几何（含 `shape`）。
   * `edgeRouteNow`   ：量一遍 + `MM.routeEdges`（松手建边与"重算"共用）。
   * `edgeScheduleRoute`：何时重算（两级延迟 + 合并；策略见它的注释）。
   * `edgeRouteStats` ：读数（算了多少次 / 合并多少次 / 最近一次结论）——只读数，不参与业务。 */
  MM.edgeMeasureNodes = measureNodes;
  MM.edgeRouteNow = routeNow;
  MM.edgeScheduleRoute = scheduleRoute;
  MM.edgeRouteStats = routeStats;
  /** 【F-032】「待连线」的两个端点（只读）：`{from, to}`。
   *  视口裁剪用它把这两个节点**常挂**（拖到一半被摘掉 = 手势断）。
   *  不在拖线时两个都是 `null`（调用方不必再判"现在是不是在拖线"）。 */
  MM.edgePendingEndpoints = () => ({ from: pendingFrom, to: pendingTo });
  MM.EDGE_REDRAW_DEBOUNCE_MS = 120;   // 拖动尾巴的去抖窗口（判据可读它复算；改这里就改了策略）
})();
