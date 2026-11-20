/* ============================================================
 * AI MindMap — 画布视图（app-view.js）
 * ------------------------------------------------------------
 * 拆分自 renderer/app.js（拆分前所有函数同处一个 IIFE 闭包）。
 * 职责：
 *   1) 统一视图变换：只用**一个** CSS transform（translate + scale）承担平移与缩放
 *      —— fdView / fdApplyView / zoomViewAt / neutralizeScroll / setViewScale / getPanState
 *   2) 视口交互接线：滚轮缩放（指针锚点）+ 中键平移 + 吸收残留滚动（全局只绑一次）
 *   3) 面板锚定：根节点居中、还原视图
 *   4) 主题模式：容器根隐藏、根→顶层主题连线跳过（改写 jsMind 的 show_lines）
 *   5) 拖动树（v0.15）：右键顶层主题树根 → 拖动模式 → 左键拖动 = **只移动该棵树**
 *      （其他树不动）。实现 = 树偏移 treeOffsets：目标树 jmnode 加 transform: translate，
 *      连线在 show_lines override 里按所属树偏移坐标重画（canvas 整张重画）。
 *   6) 展开/收起全部
 * 边界（本文件不负责）：
 *   · 浮动详情框的创建/定位/拖动 → app-detail*.js（本文件只经 MM 转发调用）
 *   · 序列化与渲染入口 → app-core.js；编辑操作 → app-actions.js
 * 共享可变槽位 fdView / fdHideRootLinks 定义在 app-core.js（同名全局槽位，
 * 因此函数体里的裸名读写与拆分前完全一致）。
 * 所有搬迁的函数体与拆分前逐字相同；本文件只新增顶部转发声明与 MM.x 导出行。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  const state = MM.state;

  function fdPanel() {
    const jm = state.jm;
    return (jm && jm.view && jm.view.e_panel) || null;
  }
  function fdQ(box, sel) { return box.el.querySelector(sel); }

  /** 真正的滚动容器：jsMind 的 e_panel 并不包含节点，节点在 jsmind-inner（overflow:auto）里 */
  function fdScrollHost() {
    const nodesEl = document.querySelector('jmnodes');
    return (nodesEl && nodesEl.parentElement) || fdPanel();
  }

  /* ================= 统一视图变换（平移 + 缩放） =================
   * 只用**一个** CSS transform 作用在 jsMind 的 canvas 与节点层上：
   *     translate(x,y) scale(s)，transform-origin: 0 0
   * jsMind 原生用「e_panel 滚动 + 子元素 style.zoom」实现平移缩放；我们**完全不调用**
   * 它的 zoom/scroll（内部 zoom_current 恒置为 s 仅用于读数，scrollLeft/Top 恒为 0），
   * 从而只有一套坐标系 —— 放大后不会再因"滚动够不到"而显示不全。
   * 详情框在变换层之外，按所属节点的 getBoundingClientRect 跟随，自身再按 s 缩放。 */

  /** 变换作用对象：jsMind 的连线 canvas 与节点层（两者同变换，线与节点永不错位）
   *  ＋ 关联节点可视化层（app-related.js 的 SVG，`#mm-rel-layer`，按需创建）——
   *  挂进来它就跟着同一个 translate+scale 走 ⇒ 平移/缩放**零重算**（functional 2 的核心便利 ✓） */
  /** 【tmwloz0n6】缩放的锚点坐标系 = **被变换那一层**的原点（不是外层容器）。
   *  两者差一个常量偏移（工具栏/内边距/滚动），用错参考系会让锚点随缩放漂移 ——
   *  表现就是"滚轮缩放时画面突然跳一下"。依次尝试：变换层 → 面板 → 容器。 */
  let wheelAnchorMode = 'panel';   /* 【tmwloz0n6】'panel'（修后）|'container'（修前，对照用） */
  function anchorRefRect() {
    /* ⚠️ 必须用**未变换**的那层（面板）做参考：被变换的层  已经含
     * x/y/s，拿它换算等于把平移再算一遍（实测反而让锚点每格漂 ~20px）。 */
    if (wheelAnchorMode === 'container') {
      const c0 = document.getElementById('mindmap-container');
      if (c0 && c0.getBoundingClientRect) return c0.getBoundingClientRect();
    }
    const pn = fdPanel();
    if (pn && pn.getBoundingClientRect) return pn.getBoundingClientRect();
    const c = document.getElementById('mindmap-container');
    return c && c.getBoundingClientRect ? c.getBoundingClientRect() : null;
  }
  function fdViewEls() {
    const p = fdPanel();
    if (!p) return [];
    const out = [];
    const push = (el) => { if (el && out.indexOf(el) < 0) out.push(el); };
    ['canvas.jsmind', '#mm-rel-layer', 'jmnodes', '#mm-rel-hit-layer']
      .forEach((sel) => push(p.querySelector(sel)));
    /* 【2026-11-11 · 冒烟域 01 的"只缩放不平移"】**身份兜底**：
     * 上面那四个是**选择器**。选择器找不到元素时（元素被包到别的层级 / 还没建 / 同名元素有两个而先命中了别的），
     * 这一层就**永远不会**被写 transform，而且**没有声音** —— 表现正是"缩放了、但没跟着平移"。
     * 所以：凡是"jsMind 视图对象上直接拿得到的那一层"，选择器漏了就按**对象身份**补上：
     *   · `jm.view.e_nodes`   ↔ `jmnodes`（节点层；本工程本来就独占它的 transform）；
     *   · `jm.view.graph.element()` ↔ `canvas.jsmind`（连线层；**只认 canvas** ——
     *     图档里它是 `<svg>`，那一层有它自己的变换，不能在这里再叠一次）。
     * 正常 DOM 下两个选择器都命中 ⇒ 这里一个都不加，行为与从前逐项相同（幂等）。 */
    const jm = state.jm;
    const v = jm && jm.view;
    if (v && !p.querySelector('jmnodes') && v.e_nodes) push(v.e_nodes);
    if (v && !p.querySelector('canvas.jsmind') && typeof v.graph === 'object' && v.graph
      && typeof v.graph.element === 'function') {
      let g = null;
      try { g = v.graph.element(); } catch (e) { g = null; }
      if (g && String(g.tagName || '').toUpperCase() === 'CANVAS') push(g);
    }
    return out;
  }

  /** 只读读数（给冒烟/诊断用）：**这一层到底落在哪些元素上**、以及页面上同名元素有几个。
   *  为什么必须有：`fdApplyView` 写的是 `style.transform`，写错了/根本没写都看不出来 ——
   *  2026-11-11 域 01「只缩放不平移」就是这一类：断言只说 alignOk=false，说不出哪一半、也说不出
   *  "是不是页面上有两个 jmnodes/canvas.jsmind 而断言读的是另一个"。 */
  function fdViewState() {
    const p = fdPanel();
    const sels = ['canvas.jsmind', '#mm-rel-layer', 'jmnodes', '#mm-rel-hit-layer'];
    const resolved = {};
    sels.forEach((sel) => { const el = p ? p.querySelector(sel) : null; resolved[sel] = el || null; });
    const jm = state.jm;
    const v = jm && jm.view;
    let graphEl = null;
    try { graphEl = (v && v.graph && typeof v.graph.element === 'function') ? v.graph.element() : null; } catch (e) { graphEl = null; }
    const applied = fdViewEls();
    return {
      pan: getPanState(),
      applied: applied.map((el) => ({
        tag: String(el.tagName || '').toLowerCase(),
        cls: el.className || '', id: (el.getAttribute && el.getAttribute('id')) || '',
        tf: (el.style && el.style.transform) || '',
        /* 这一层是**哪个选择器**捞到的（或 view 兜底捞到的） */
        from: (function () {
          const hit = sels.filter((sel) => p && p.querySelector(sel) === el)[0];
          if (hit) return hit;
          if (v && el === v.e_nodes) return 'view.e_nodes(兜底)';
          if (graphEl && el === graphEl) return 'view.graph.element(兜底)';
          return '?';
        })()
      })),
      selectors: sels.map((sel) => ({ sel: sel, found: !!resolved[sel] })),
      /* 页面上同名元素的个数：>1 = 有两棵/两个画布，断言读到的可能不是被变换的那一个 */
      counts: {
        jmnodes: document.querySelectorAll('jmnodes').length,
        'canvas.jsmind': document.querySelectorAll('canvas.jsmind').length
      },
      view: {
        hasENodes: !!(v && v.e_nodes),
        eNodesSameAsSel: !!(v && v.e_nodes && p && p.querySelector('jmnodes') === v.e_nodes),
        graphTag: graphEl ? String(graphEl.tagName || '').toLowerCase() : '',
        graphSameAsSel: !!(graphEl && p && p.querySelector('canvas.jsmind') === graphEl)
      }
    };
  }

  /* 【tmwloz0n6】缩放手势中**推迟平移夹取**：夹取会把光标锚点算好的 x/y 直接按到边界，
   * 表现就是"用滚轮缩放时画面突然跳一下"。手势结束后再夹一次即可。 */
  let zoomClampDeferred = true;
  let zoomGestureTimer = 0;
  function zoomGestureMark() {
    if (!zoomClampDeferred) return;
    fdView.__zooming = true;
    if (zoomGestureTimer) clearTimeout(zoomGestureTimer);
    zoomGestureTimer = setTimeout(function () {
      zoomGestureTimer = 0;
      fdView.__zooming = false;
      try { fdApplyView(); } catch (e) { /* 收尾夹取失败不影响画面 */ }
    }, 260);
  }
  MM.setZoomClampDeferred = function (on) { zoomClampDeferred = !!on; if (!on) { fdView.__zooming = false; MM.zoomGestureOn = function () { return false; }; } return zoomClampDeferred; };
  MM.zoomGestureOn = function () { return !!fdView.__zooming; };
  /* 【tmwloz0n6】缩放取证：**只记录**，不改任何行为 */
  let zoomTrace = null;
  MM.zoomTraceStart = function () { zoomTrace = []; return true; };
  MM.zoomTraceStop = function () { const out = zoomTrace || []; zoomTrace = null; return out; };
  MM.zoomTraceOn = function () { return !!zoomTrace; };
  function zoomTracePush(tag) {
    if (!zoomTrace) return;
    try {
      const st = (typeof getPanState === 'function') ? getPanState() : null;
      const last = zoomTrace[zoomTrace.length - 1] || null;
      const now = Date.now();
      const row = { tag: tag, s: st ? Math.round(st.s * 10000) / 10000 : null,
        x: st ? Math.round(st.x * 10) / 10 : null, y: st ? Math.round(st.y * 10) / 10 : null,
        dt: last ? now - last.at : 0, at: now };
      row.dx = last && row.x !== null && last.x !== null ? Math.round(row.x - last.x) : 0;
      row.dy = last && row.y !== null && last.y !== null ? Math.round(row.y - last.y) : 0;
      const prev = zoomTrace.slice(-5).map(function (r) { return Math.abs(r.dx) + Math.abs(r.dy); });
      if (prev.length >= 3) {
        const sorted = prev.slice().sort(function (a, b) { return a - b; });
        const med = sorted[Math.floor(sorted.length / 2)] || 0;
        const mag = Math.abs(row.dx) + Math.abs(row.dy);
        row.jump = mag > Math.max(8, med * 2.5);
      } else { row.jump = false; }
      zoomTrace.push(row);
      if (zoomTrace.length > 200) zoomTrace.shift();
    } catch (e) { /* 取证失败不影响缩放 */ }
  }
  MM.zoomTracePush = zoomTracePush;
  MM.setWheelAnchorMode = function (m) { wheelAnchorMode = (m === 'container') ? 'container' : 'panel'; return wheelAnchorMode; };

  function fdApplyView() {
    /* 【tmwbjbkuk】视图变换（拖/缩放/复位）之后，按 rAF 把 ➕➖ 再摆一遍 ——
     * 这类路径不会走 `show_nodes()`，圆钮本来会留在旧坐标。一帧最多一次，5k 节点也扛得住。 */
    if (!fdApplyView.__syncQueued) {
      fdApplyView.__syncQueued = true;
      const run = () => { fdApplyView.__syncQueued = false; try { if (MM.syncExpanders) MM.syncExpanders(); } catch (e) { /* 同步失败不影响变换 */ } try { var pan2 = (MM.getPanState && MM.getPanState()) || { s: 1, x: 0, y: 0 }; if (MM.minimap && MM.minimap.updateView) MM.minimap.updateView({ s: pan2.s, x: pan2.x, y: pan2.y }); } catch (e) { /* 蓝框单独失败不影响变换 */ } };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else setTimeout(run, 16);
    }
    /* 【tmw58opkh】平移边界：内容至少保留 50% 在视口内（数学在 renderer/view-bounds.js，纯函数）。
     * 放在"唯一出口"这里 ⇒ 拖拽/缩放/复位/外部 API 走的都是同一道夹取。 */
    if (!fdView.__zooming && MM.viewBounds && MM.exportTreeBounds) {   /* 【tmwloz0n6】手势中不夹，见 zoomGestureMark */
      try {
        const p = fdPanel();
        const r = (p && p.getBoundingClientRect) ? p.getBoundingClientRect() : null;
        const bb = r ? MM.exportTreeBounds() : null;
        if (r && bb) {
          const c = MM.viewBounds.clampTranslate(fdView, bb, r.width, r.height);
          /* ⚠️【2026-11-07 真帧抓到】夹取结果**必须先验是有限数**再写回：
           *  包围盒一旦有非有限字段（`bbox.x`/`w` 是 undefined 或 NaN），`clampTranslate` 里
           *  `Math.max(lo, Math.min(hi, NaN))` 就是 NaN ⇒ 写回 `fdView.x = NaN` ⇒ 下面的
           *  `translate(NaNpx,NaNpx) scale(s)` 是**非法 CSS**，浏览器静默丢弃这次赋值 ⇒
           *  元素上 `style.transform` 读回空串，表现是"缩放/平移完全没落到 DOM"（域 01 那条红）。
           *  NaN 在 JSON 里又显示成 null，所以读数看着像"x 是 null"。夹不了就不夹，别把好值写坏。 */
          if (Number.isFinite(c.x) && Number.isFinite(c.y)) { fdView.x = c.x; fdView.y = c.y; }
          else if (Number.isFinite(fdView.x) && Number.isFinite(fdView.y)) { /* 保留原值 */ }
          else { fdView.x = 0; fdView.y = 0; }
        }
      } catch (e) { /* 夹取失败不挡绘制（宁可这次不夹，也不能白屏） */ }
    }
    fdViewEls().forEach((el) => {
      el.style.transformOrigin = '0 0';
      // 连线层可能为覆盖负坐标而整体平移原点（dataset.ox/oy = 逻辑原点，s=1 空间）。
      // 该平移必须**随 fdView.s 缩放**并并入 transform；若用 style.left/top（布局值，
      // 不随 scale），zoom 后会与节点错位 ox*(1-s)。
      let ex = 0, ey = 0;
      if (el.dataset && el.dataset.ox !== undefined && el.dataset.ox !== '') {
        ex = Number(el.dataset.ox) * fdView.s;
        ey = Number(el.dataset.oy) * fdView.s;
      }
      el.style.transform = 'translate(' + (fdView.x + ex) + 'px,' + (fdView.y + ey) + 'px) scale(' + fdView.s + ')';
    });
    /* 【F-032 视口裁剪】这里是**平移与缩放的唯一出口**（所有平移/缩放都落在这一个 transform 上）
     * ⇒ 也是"视口变了 ⇒ 该挂哪些节点要重算"的唯一钩子。用**尾随去抖**：
     * 拖动/滚轮期间每帧都会进来一次，不断把触发点往后推，**停手 120ms 后才算一次**
     * （"拖动中不重算、结束时算一次"因此是构造性的，不是靠记得别算）。
     * 重算本身在 `renderer/viewport-cull.js`（唯一实现：量窗口 → 决定挂谁 → 搬家元素）。 */
    if (MM.cullSchedule) MM.cullSchedule(MM.CULL_VIEW_DEBOUNCE_MS || 120, 'view');
    /* 【视图态旁路·卡 tmw386o43】这里是**平移与缩放的唯一出口** ⇒ 也是"视野变了"的唯一钩子。
     * 视野不是编辑（不置脏、不进撤销栈），但必须被记住 ⇒ 尾随落一次旁路文件。
     * 拖动/滚轮期间每帧都会进来，`scheduleViewStateSave` 自带去抖 + "内容没变就不写"。 */
    if (MM.scheduleViewStateSave) MM.scheduleViewStateSave();
  }

  /** 吸收 jsMind 的任何滚动：平移只允许走 transform，杜绝双坐标系 */
  function neutralizeScroll() {
    const p = fdPanel();
    if (p && (p.scrollLeft || p.scrollTop)) { p.scrollLeft = 0; p.scrollTop = 0; }
  }

  /* ================= 重排时钉住"你点的那个节点"（展开/收起不再跳） =================
   * 病象（用户反馈"展开折叠导致页面跳来跳去"，已量化）：探针实测收起一个大子树时，
   * 节点**布局坐标**位移 −564.5px、屏幕位移 −565px；真实项目里更大的子树能到 −6757px。
   *
   * 机制（vendor/jsmind.js 读出来的）：jsMind 的布局是"**每个父节点把自己的子节点栈居中**"
   *   `layout_offset(){ … r.offset_y = a - s/2 … ; for (… ) o._data.layout.offset_y += l; }`
   * 再叠加原点 `get_view_offset(){ x:(面板宽-bounds.e-bounds.w)/2, y:面板高/2 }`。
   * ⇒ 展开/收起改变包围盒与各层子栈高度 ⇒ **每个父节点的子节点都要重新居中** ⇒ 位移是
   *   **非等量**的（实测：主题A 位移 −565px、主题B −1406px）。所以"钉住原点"无效（试过），
   *   "整棵树会等量平移"也是错的（我最初的判断）—— 只有**钉住具体某个节点**才对。
   *
   * 做法：包住 `view.relayout()`（jsMind 重排的**唯一入口**），在**调用前后**量同一个节点的
   * 布局坐标（`style.left/top`，天然不含变换），把差值按当前缩放换算成屏幕位移补进 fdView。
   * 为什么这次能避开上一版的坑：
   *   · 上一版在节点层 MutationObserver 里做，**分不清**"布局变了"和"用户在平移/缩放"，
   *     于是把用户的平移当成布局位移纠正掉（实测位移 = −平移×缩放）。
   *   · 本版只在**重排函数被调用的那一刻**测量 ⇒ 用户平移/缩放根本不经过这里，不可能被误判。
   * 锚点：本次操作的那个节点（`expand_node/collapse_node` 的入参，由 wrapLayoutAnchor 记录），
   *   退化到"第一个可见顶层主题"（主题模式下容器根是隐藏的，不能用它）。 */
  let layoutAnchorId = '';

  function layoutPos(el) {
    const lx = parseFloat(el.style && el.style.left);
    const ly = parseFloat(el.style && el.style.top);
    if (!isFinite(lx) || !isFinite(ly)) return null;
    return [lx, ly];
  }

  function anchorNodeEl(jm) {
    const panel = fdPanel();
    if (!panel) return null;
    const byId = (id) => (id ? panel.querySelector('jmnode[nodeid="' + id + '"]') : null);
    const visible = (el) => !!el && getComputedStyle(el).display !== 'none';
    const picked = byId(layoutAnchorId);
    if (visible(picked)) return picked;
    const tops = (jm && jm.mind && jm.mind.root && jm.mind.root.children) || [];
    for (const t of tops) { const el = byId(t.id); if (visible(el)) return el; }
    return null;
  }

  /* —— 「布局变了」的**唯一通知口**（2026-11-05）——
   * 这里**只通知、不算**：连线重算的唯一实现在 `renderer/edge-interact.js`（`MM.edgeScheduleRoute`），
   * 量节点坐标、调路由、决定画不画，全在那一处。本文件**不许**自己量节点、也不许自己算路由
   * （那样就是第二套测量 —— 两份必然漂，本工程已栽过多次）。
   * 三类调用点，各有各的必要性（漏一个就有一类"线飘在旧位置"）：
   *   ① `view.relayout`   —— 展开 / 折叠（jsMind 重排的**唯一入口**）；
   *   ② `view.show`       —— 加节点 / 删节点 / 改标题 / 拖到同级重排：库里那条
   *                          `layout.layout() + view.show(false)` 的路子**不经过** relayout
   *                          （`renderer/vendor/jsmind.js` 读出来的）⇒ 只包 ① 会漏这一类；
   *   ③ `applyTreeOffsets` —— 拖子树 / 拖节点只改节点的 `transform`，jsMind 根本不知道
   *                          （它不重排）⇒ 只能在这里通知，而且必须**去抖**：
   *                          拖动时每帧都会进来一次，每帧重算 100 条边是不可接受的。 */
  function notifyLayoutChanged(reason, delayMs) {
    if (MM.edgeScheduleRoute) MM.edgeScheduleRoute(typeof delayMs === 'number' ? delayMs : 0, reason);
  }

  /** 安装"重排锚点保持"。每个 jm 实例一次；`__unwrapAnchor` 供断言做判别力证明 */
  function wrapLayoutAnchor(jm) {
    const view = jm && jm.view;
    if (!view || typeof view.relayout !== 'function' || view.__anchorWrapped) return false;
    const origRelayout = view.relayout;
    view.relayout = function () {
      const el = anchorNodeEl(jm);
      const before = el ? layoutPos(el) : null;
      const r = origRelayout.apply(this, arguments);
      if (el && before) {
        const after = layoutPos(el);
        if (after) {
          const dx = after[0] - before[0], dy = after[1] - before[1];
          if (dx || dy) {
            // 屏幕位移 = 布局位移 × 当前缩放（视图变换只负责平移缩放，不参与布局）
            fdView.x -= dx * fdView.s;
            fdView.y -= dy * fdView.s;
            fdApplyView();
            // 诊断留痕（供断言取证）：最近 8 次补偿 —— **只放数字**，避免 JSON 轮转炸掉
            //（曾把 DOM/数组塞进来，冒烟直接 "Converting circular structure to JSON"）
            window.__anchorLog = (window.__anchorLog || [])
              .concat([[dx, dy, fdView.s, Math.round(fdView.x), Math.round(fdView.y)]])
              .slice(-8);
          }
        }
      }
      // ⚠️ 重排会**重建节点元素**（折叠/展开时 jsMind 为新可见节点建 DOM）⇒ 元素上的
      // 「树偏移」transform 随旧元素一起丢 ⇒ 那棵树看着散架。relayout 是 jsMind 重排的
      // **唯一入口**，在这里补一次重施即可（无偏移时是空跑，零成本 ✓）。
      applyTreeOffsets();
      /* ① 重排之后：节点形状要重贴（重排会重建节点元素，新元素上不会有 `mm-shape-*` 类），
       * 连线要重算（布局变了，旧 `points` 已经飘了）。两个都只是**通知**，实现在别处。 */
      if (MM.applyNodeShapes) MM.applyNodeShapes();
      if (MM.embedSyncBlocks) MM.embedSyncBlocks();      // 内嵌块跟着新元素补/摘（幂等：签名没变就不碰 DOM）
      notifyLayoutChanged('relayout');
      /* ④【F-032】展开/折叠 ⇒ **可见集变了**（新露出来的兄弟/子节点要挂上，收进去的要摘掉）。
       * 延迟取下一拍而不是 120ms：展开是**一次性**动作，用户必须当场看见新节点
       * （延迟 120ms 会读成"点了没反应"）；批量折叠（如「收起所选」N 个）会在同一批里排 N 次，
       * 尾随定时器被反复重置 ⇒ 真正只算 **1 次**。 */
      if (MM.cullSchedule) MM.cullSchedule(MM.CULL_STRUCTURE_DEBOUNCE_MS || 0, 'relayout');
      return r;
    };
    view.__anchorWrapped = true;
    view.__unwrapAnchor = function () { view.relayout = origRelayout; view.__anchorWrapped = false; };
    /* ② 同一个观测点顺手包住 `view.show` —— 加/删节点、改标题走的是
     * `layout.layout() + view.show(false)`，**不经过 relayout**（见上面 `notifyLayoutChanged` 的说明）。
     * 包在"装锚点"这一处（每个 jm 实例只装一次）而不是每次渲染都包：重复包会叠出多层通知。 */
    if (typeof view.show === 'function' && !view.__edgeShowWrapped) {
      const origShow = view.show;
      view.show = function () {
        const r = origShow.apply(this, arguments);
        if (MM.applyNodeShapes) MM.applyNodeShapes();     // 新元素上补形状类（幂等）
        if (MM.embedSyncBlocks) MM.embedSyncBlocks();     // 新元素上补内嵌块（幂等）
        notifyLayoutChanged('view.show');
        // 【F-032】加/删节点、改标题也可能改了可见集与几何 ⇒ 同一条结构变化的口径（下一拍算一次）
        if (MM.cullSchedule) MM.cullSchedule(MM.CULL_STRUCTURE_DEBOUNCE_MS || 0, 'view.show');
        return r;
      };
      view.__edgeShowWrapped = true;
    }
    // 记录"这次操作的是哪个节点"，让锚点＝用户刚点的那个（jsMind 自己的 +/- 按钮也走这里）
    ['expand_node', 'collapse_node'].forEach((m) => {
      const orig = jm[m];
      if (typeof orig !== 'function') return;
      jm[m] = function (id) {
        if (id) layoutAnchorId = id;
        return orig.apply(this, arguments);
      };
    });
    return true;
  }

  /** 重建/切换项目时调用：新树换了元素，锚点作废 */
  function resetLayoutAnchor() { layoutAnchorId = ''; }

  /** 离散视图命令（居中 / 跳转 / 精确设变换）⇒ **当场**把视口该挂的节点挂好。
   *
   *  为什么不能等 `fdApplyView` 里排的那个 120ms 尾随去抖：
   *   ① 这类命令是**一次性**的（用户点「还原视图」/站内链接跳转），点完就要看见那个节点 ——
   *      等 120ms 才挂，用户看到的是"跳过去一瞬间是空的"；
   *   ② 更要紧的是**外部同步读**：冒烟、截图、`getBoundingClientRect()`、`elementFromPoint`
   *      都在**同一个 tick** 里量。元素那时还摘着 ⇒ 量到的是 **0×0 / (0,0)**
   *      （域 01「根节点不居中」那条真红就是这么来的：`centered=false`，而 pan 其实是对的）。
   *  ⚠️ 只给**离散命令**用；滚轮/拖动仍走尾随去抖（连续手势每帧算一次才是浪费）。 */
  function flushCull(reason) {
    if (MM.cullCancel) { try { MM.cullCancel(); } catch (e) { /* 没装裁剪层 */ } }
    if (MM.cullSweep) { try { MM.cullSweep(reason || 'view-command'); } catch (e) { /* 同上 */ } }
  }

  /** 修 `fdView` 里的坏值（NaN / 0 / 负数）。
   *  `k = s2 / fdView.s` 遇上 `fdView.s === 0` 会变 Infinity，紧接着
   *  `px - (px - fdView.x) * k` 在 `px === fdView.x` 时是 **0 × Infinity = NaN** ⇒
   *  pan 直接变 NaN ⇒ transform 写成 `translate(NaNpx,NaNpx)` ⇒ **整块画布消失**，
   *  而且之后每次缩放都还是 NaN（自己修不回来）。这类"静默变 NaN"最值得在入口处堵死。
   *  ⚠️ 必须在**算倍率之前**修（调用方用的是 `fdView.s`）：否则 `factor = 3 / 0 = Infinity`
   *  会让"这一次缩放"整个失效（表现：点了缩放没反应）。
   *  @returns {boolean} 修过没有（只用于读数/诊断） */
  function fixFdView() {
    let fixed = false;
    /* ⚠️【2026-11-07 真帧抓到】`isFinite(null) === true`（null 会隐式转成 0）⇒ 只写 `!isFinite(...)`
     *  时 **null 修不掉**。而 `fdView.x/y` 一旦是 null，`fdApplyView` 拼出的
     *  `translate(nullpx,nullpx) scale(3)` 是**非法 CSS**，浏览器会**静默丢弃这次赋值**
     *  ⇒ 元素上 `style.transform` 读回来是空串 ⇒ 表现正是"缩放/平移完全没落到 DOM"，
     *  而 `fdView.s`、`zoom_current` 都变了（域 01 那条红就是这么来的：zoom=3 但两层 tf 全空）。
     *  所以这里必须按**类型**判：只接受真的有限数字。 */
    const okNum = (v) => (typeof v === 'number' && isFinite(v));
    if (!okNum(fdView.x)) { fdView.x = 0; fixed = true; }
    if (!okNum(fdView.y)) { fdView.y = 0; fixed = true; }
    if (!okNum(fdView.s) || fdView.s <= 0) { fdView.s = 1; fixed = true; }
    return fixed;
  }

  /** 以容器内点 (px,py) 为不动点缩放；factor 为缩放倍数 */
  function zoomViewAt(px, py, factor, min, max) {
    fixFdView();
    if (!isFinite(px) || !isFinite(py)) {
      const p2 = fdPanel();
      const r2 = (p2 && p2.getBoundingClientRect) ? p2.getBoundingClientRect() : null;
      px = r2 ? r2.width / 2 : 0; py = r2 ? r2.height / 2 : 0;
    }
    if (!isFinite(factor) || factor <= 0) factor = 1;
    const s2 = Math.max(min, Math.min(max, fdView.s * factor));
    const k = s2 / fdView.s;
    fdView.x = px - (px - fdView.x) * k;
    fdView.y = py - (py - fdView.y) * k;
    fdView.s = s2;
    const jm = state.jm;
    if (jm && jm.view) jm.view.zoom_current = s2; // 仅用于读数
    neutralizeScroll();
    zoomGestureMark();                /* 【tmwloz0n6】先标手势：这一拍的 fdApplyView 不夹取 */
    fdApplyView();
    try { zoomTracePush('zoomViewAt'); } catch (e) { /* 取证失败不影响缩放 */ }
  }

  /** 直接设置缩放（围绕面板中心），供外部/自检使用 */
  function setViewScale(s) {
    fixFdView();               // 先修坏值：`s / fdView.s` 的除数是它 ⇒ 必须在算倍率之前
    const p = fdPanel();
    if (!p) return;
    const r = p.getBoundingClientRect();
    zoomViewAt(r.width / 2, r.height / 2, (Number(s) || 0) / fdView.s, 0.0001, 99);
  }

  /** **精确**设置整个视图变换（缩放 + 平移），供"缩放到刚好框住这些节点"这类需求用。
   *  为什么必须有它：既有的 `setViewScale` 只围绕面板中心按倍率缩放，`zoomViewAt` 只做锚点缩放
   *  —— 两者都表达不了"我要 (s,x,y) 这**一个**目标值"（功能 2 的 fit 需要的正是后者）。
   *  语义：屏幕坐标 = 逻辑坐标 × s + (x,y)，与 fdApplyView 完全一致；范围夹取 **0.1–4**（view-bounds.js 是唯一口径）。 */
  function setViewTransform(t) {
    if (!t) return getPanState();
    const s = MM.viewBounds ? MM.viewBounds.clampScale(Number(t.s) || fdView.s) : Math.max(0.1, Math.min(4, Number(t.s) || fdView.s));
    if (typeof t.x === 'number' && isFinite(t.x)) fdView.x = t.x;
    if (typeof t.y === 'number' && isFinite(t.y)) fdView.y = t.y;
    fdView.s = s;
    const jm = state.jm;
    if (jm && jm.view) jm.view.zoom_current = s; // 仅用于读数（同 setViewScale）
    neutralizeScroll();
    fdApplyView();
    flushCull('setViewTransform');   // 同 centerOnNode：一次性的"框住这些节点"，当场挂好
    return getPanState();
  }

  /** 当前平移量（供外部/自检读取） */
  function getPanState() { return { x: fdView.x, y: fdView.y, s: fdView.s }; }

  let fdViewportBound = false;
  let fdPanning = null;

  /* —— 拖动树 / 拖动子树（右键菜单入口，v0.15 起；R2 期 1 扩到节点级）——
   * 语义：**只移动目标子树**（顶层主题树，或某个更深的节点及其后代），其他节点不动。
   * 实现：
   *   · 子树偏移 treeOffsets[**任意节点id**] = {x, y}（逻辑画布坐标，与 fdView 同一坐标空间；
   *     经 fdView 父层 scale 放大成屏幕位移 → 缩放时相对位置保持）。
   *     ⚠️ 键域是"**偏移根**"：顶层主题（如「802.11 无线网络」）与更深的节点都能当根；
   *     一个节点最多有一个偏移根（它自己 or 某个祖先），累计值见 treeOffsetFor。
   *   · 节点：目标子树全部 jmnode 设 style.transform = translate(累计偏移)
   *     （jsMind 只写 left/top、不设 transform，故无冲突；重布局/缩放后保留）。
   *     jsMind 的节点是**平铺的兄弟元素**（不相嵌套）⇒ 每个元素各带自己的 transform，
   *     祖先的偏移不会自动传给后代 —— 所以"累计"这件事必须由我们自己算（treeOffsetFor）。
   *   · 连线：canvas 整张重画，show_lines override 里按**同一个**累计偏移改线两端
   *     （其他节点的线坐标不变 → 视觉上只有目标子树移动）。
   * 纯视图操作：不产生脏数据、不进撤销栈；偏移本身**会随项目保存**（meta.themeOffsets /
   * meta.nodeOffsets，见 serializeTree），renderMind 重建时清空再按数据恢复。 */
  const treeOffsets = {};        // { [偏移根 id]: {x, y} }（键域 = 任意节点，root 除外）
  let fdDragMode = false;
  let fdDragTreeRoot = null;     // 拖动模式锁定的目标子树根（顶层主题 id，或任意节点 id）
  let fdTreeDragStart = null;
  /* 【R2 期 3 · e】同级重排拖动：`fdReorderRoot` 非空 ⇒ 这一次拖动改的是**同级上下序**，
   *  **不动偏移桶一点**（所以"拖动期间序列化文本逐字节不变 + 盘上零写入"是构造性的，
   *  不是靠"记得别写"）—— 拖动期间只有**副本元素**（`#tree-reorder-ghost`）跟着指针走。 */
  let fdDragKind = 'move';       // 'move'（动位置，写 meta.*Offsets）/ 'reorder'（改同级上下序）/ 'reparent'（期 4 · f，改父子关系）
  let fdReorderRoot = null;      // 重排拖动锁定的节点 id（空 = 不是重排档）
  let fdReorderStart = null;     // { x, y, parentId } 按下时的屏幕坐标与父节点
  let fdReorderDrop = null;      // 松手要写回的那一位：{ index, parent }（**等于**落位预览算出来的那一个）
  /* 【R2 期 4 · f】重挂父拖动：`fdReparentRoot` 非空 ⇒ 这一次拖动改的是**父子关系**
   *  （把锁定的节点连同子树挂到松手时压着的那个节点下）。与 reorder 共用同一个副本元素
   *  `#tree-reorder-ghost`（不新造视觉 ✓）；**没有**插入横线 —— 落点是"压着的节点"，
   *  不是兄弟之间的缝隙。松手只把 (id, 目标父) 交出去，写盘由 app-actions 的
   *  reparentNode 经三道闸（落位预览 / --dry-run 预检 / 回读重建）走。 */
  let fdReparentRoot = null;     // 重挂拖动锁定的节点 id（空 = 不是重挂档）
  let fdReparentStart = null;    // { x, y } 按下时的屏幕坐标
  let fdReparentDrop = null;     // 松手要交给写通道的那一对：{ parent }（当前压着的节点 id）
  let fdSelDrag = null;          // P4：从"已选中的节点"上按下开始的拖拽（起点坐标 ✓）    // {x, y, ox, oy} 拖动起点（屏幕）与起始偏移（逻辑）
  /* D4（用户 2026-10-38 真机：「松开会自动打开节点详情，这个是 bug」）：
   * 拖拽本身**不产生 click**，但浏览器会**为同一次手势补发一次 click**（mousedown 与 mouseup 落在
   * 同一个节点上时 target 就是那个节点）⇒ 而"点击 → 开详情"的唯一入口是
   * `renderer/app-detail-content.js` 的容器 click 处理器 → `noteNodeClick` → 300ms 后 `MM.showDetail`。
   * ⇒ 拖完一松手，详情框就自己弹出来。
   * 这里只做一件事：**把这一次由拖拽手势补发出来的 click 吞掉**（且只吞**一次**）。
   * 三条纪律（少了任何一条就会变成"用开关盖住症状"）：
   *   ① 位置在**捕获阶段**、作用在**同一个 click 事件**上 ⇒ `noteNodeClick` 一次都不会被调到
   *      （不是"开了详情再关掉"，那种做法会留下访问日志与状态抖动 ✗）；
   *   ② **只在 `armed` 的拖拽松手那一拍才置位**（`selDragDrop` 是唯一置位点）⇒ 不拖动而单击
   *      的那条路一个字节都不受影响（对照组判据守着）；
   *   ③ 下一次 `mousedown` 无条件清零 ⇒ 它不可能吃掉后来的任何一次真实点击。
   * `swallowed` 是只读读数（给断言判"这一次 click 真的被吞掉了"）—— 不参与任何判定。 */
  let fdSelDragClickSwallow = 0; // >0 ⇒ 下一次 click 是拖拽手势的补发，吞掉
  const fdSelDragClickCounts = { armed: 0, swallowed: 0 };
  let fdDragModePan = null;      // 兜底：无目标树时的画布平移（中键同款）

  /* —— P7 跨视图投喂的**计数**（给冒烟断言用 ✓ 先例：MM.paintRawSelection 的注释就是这么写的）——
   * 只读计数，不参与任何判定（不改变行为 ✓）。为什么必须存在：①-A 的验收判据是"进侧栏松手
   * **恰好投 1 次** / 导图页松手 **0 次**"，没有计数就只能读状态栏文字猜 —— 那正是"看起来对"的假绿 ✗。
   * `feeds` = 真的调了 sendNodesToSidebar 的次数（三条入口共用这一个出口 ⇒ 数得准）；
   * `verdicts` = 向主进程要过几次落点回执（证明"乐观提前结束"那条路走到过 ✓）。 */
  const fdSelDropCounts = { feeds: 0, verdicts: 0 };
  /* tmwnfbux5：**一次拖拽只投一次**。原来两条终点（面板右缘 24px 兜底 / 主进程回执）
   * 各自调一次 `sendNodesToSidebar` ⇒ 同一次拖拽出现两个一样的 chip（老板报的正是这条，
   * 且只有节点有这条兜底、详情没有 —— 所以"拖详情不会"）。闸在**投喂出口**，
   * 不在各终点各判一次（那样又是两处表达同一件事）。 */
  let selDropFedOnce = false;
  function resetSelDropFed() { selDropFedOnce = false; }
  function feedSelDrop(ids) {
    if (selDropFedOnce) {
      fdSelDropCounts.skipped = (fdSelDropCounts.skipped || 0) + 1;
      return null;                      // 已经投过 ⇒ 第二次直接丢（不产生第二个 chip）
    }
    selDropFedOnce = true;
    fdSelDropCounts.feeds++;
    if (MM.sendNodesToSidebar) return MM.sendNodesToSidebar(ids);
    return null;
  }
  MM.selDropStats = () => ({ feeds: fdSelDropCounts.feeds, verdicts: fdSelDropCounts.verdicts });

  /* —— 框选节点（v0.16.3）——
   * 交互（用户最终语义）：
   *   · 主界面空白处**左键拖拽** = 框选（虚线橡皮筋实时跟随）；
   *   · 松开后与框相交的**可见**节点被选中：虚线框包裹（与拖动树同款虚线视觉）；
   *   · 选中态**持久**，直到下一次左键点击框外区域才清除；
   *   · 右键框内 → 专属菜单：「拖动所选」「收起所选」「展开所选」；
   *     每次操作只作用于**同一父节点**的一组（框选可能跨父，按父分组取最大组），
   *     收起/展开对选中节点里"有子节点"的逐个执行，拖动按树偏移机制整体平移
   *     其所属顶层树（拖动单位是树，与既有拖动树一致）。
   * 纯视图操作：不产生脏数据、不落盘；renderMind 重建时清除。 */
  let fdRubber = null;           // 框选中：{x0,y0,x1,y1}（面板内坐标）
  let fdRubberAdditive = false;  // 本次框选是不是"加选"（Ctrl/Cmd 按住 → 与已有选区并集 ✓）
  let fdRubberBase = null;       // 加选时要保留的原选区 id 列表
  let fdRubberEl = null;         // 橡皮筋 DOM
  let fdSelection = [];          // 选中的节点 id（持久到点击框外）
  let fdSelectionRaw = [];       // 原始命中共（未做"同父裁剪"）—— 见 applySelection 的说明 ✓
  /** 大虚线框是否可见：**只有框选才画它** ✓（Ctrl+点击加选不画 —— 用户 2026-10-08："按住 Ctrl 选的时候不要出现那个大的虚线框，它的逻辑和框选不一样" ✓） */
  let fdSelectionBoxVisible = true;
  const RUBBER_ID = 'dsh-rubber-band';
  const SEL_OUTLINE_ID = 'dsh-selection-outline';

  /** 节点逻辑坐标（含树偏移——与连线端点同一真源语义） */
  function nodeLogicalPos(el) {
    const id = el.getAttribute('nodeid');
    const to = id ? treeOffsetFor(id) : null;
    return {
      x: parseFloat(el.style.left || '0') + (to ? to.x : 0),
      y: parseFloat(el.style.top || '0') + (to ? to.y : 0)
    };
  }

  /** 面板内坐标（e_panel 逻辑坐标，与节点 style.left/top 同一空间） */
  function panelPoint(clientX, clientY) {
    const p = fdPanel();
    const r = p.getBoundingClientRect();
    const s = fdView.s || 1;
    return {
      x: (clientX - r.left - fdView.x) / s,
      y: (clientY - r.top - fdView.y) / s
    };
  }

  function ensureRubberEl() {
    let el = document.getElementById(RUBBER_ID);
    if (el) return el;
    el = document.createElement('div');
    el.id = RUBBER_ID;
    el.style.cssText = 'position:absolute;display:none;pointer-events:none;z-index:998;'
      + 'border:1px dashed var(--accent);background:var(--accent-a06);box-sizing:border-box;';
    const jmnodes = document.querySelector('jmnodes');
    if (jmnodes) jmnodes.appendChild(el);
    return el;
  }

  function ensureSelOutline() {
    let el = document.getElementById(SEL_OUTLINE_ID);
    if (el) return el;
    el = document.createElement('div');
    el.id = SEL_OUTLINE_ID;
    // 与拖动树虚线框同款视觉（tree-drag-outline）
    el.style.cssText = 'position:absolute;display:none;pointer-events:none;z-index:999;'
      + 'box-sizing:border-box;border:2px dashed var(--accent);border-radius:12px;'
      + 'background:var(--accent-a06);';
    const jmnodes = document.querySelector('jmnodes');
    if (jmnodes) jmnodes.appendChild(el);
    return el;
  }

  /** 可见节点（jmnode 有实际尺寸）与其逻辑包围盒 */
  function visibleNodeRects() {
    const out = [];
    document.querySelectorAll('jmnode[nodeid]').forEach((el) => {
      if (el.offsetWidth === 0 && el.offsetHeight === 0) return;
      const id = el.getAttribute('nodeid');
      if (!id || id === 'root') return;
      const p = nodeLogicalPos(el);
      out.push({ id, x: p.x, y: p.y, w: el.offsetWidth, h: el.offsetHeight });
    });
    return out;
  }

  /** 当前橡皮筋的 band（规范化 x0<x1 / y0<y1） */
  function rubberBand() {
    if (!fdRubber) return null;
    return {
      x0: Math.min(fdRubber.x0, fdRubber.x1), x1: Math.max(fdRubber.x0, fdRubber.x1),
      y0: Math.min(fdRubber.y0, fdRubber.y1), y1: Math.max(fdRubber.y0, fdRubber.y1)
    };
  }

  /* ================= 画布「鼠标拖拽残留状态」：唯一读数 + 唯一复位口（2026-11-05） =================
   * 为什么要有它：拖**浮框**（节点详情 / 关联笔记）到右侧 DSH 侧栏之后，画布可能留在"手势没结束"
   * 的状态里 —— 虚线框还画着、`body.mm-dragging` 让整页光标停在 grabbing、手势标志没清。
   * 用户看得见的三样症状，恰好就是这三条判据（`scripts/smoke/61-fd-drop-sidebar.js` 逐条量）。
   *
   * 口径（别改成"看起来没有了"）：
   *   · **虚线框元素数**只数**可见**的那两个（`display:none` 的不算 —— 元素本身留着复用，
   *     删掉再加会与"框选期间每帧复用同一个 DOM"的既有做法打架）；
   *   · 光标读 `getComputedStyle(document.body).cursor`（`mm-dragging` 那条 CSS 就在 body 上）；
   *   · 两个手势标志：选区拖拽（`fdSelDrag`）与橡皮筋（`fdRubber`）。
   * ⚠️ 复位**不替拖拽收尾**：选区拖拽的偏移还原只有一个入口（`restoreSelDragOffset`，在它自己的
   *   收尾路径里调）。这里若也还原一次，就变成"两处表达同一件事"，删掉任何一处都还能绿 ——
   *   那种恒绿正是本工程反复治的病。所以这里只调 `abortSelDrag`（它会清标志并让主进程知道这次拖拽结束了）。 */
  function canvasMouseState() {
    const vis = (id) => {
      const el = document.getElementById(id);
      if (!el || el.style.display === 'none') return false;
      const r = (typeof el.getBoundingClientRect === 'function') ? el.getBoundingClientRect() : null;
      return !!(r && r.width > 0 && r.height > 0);
    };
    const rubberVisible = vis(RUBBER_ID);
    const outlineVisible = vis(SEL_OUTLINE_ID);
    return {
      rubberVisible: rubberVisible,
      outlineVisible: outlineVisible,
      dashedCount: (rubberVisible ? 1 : 0) + (outlineVisible ? 1 : 0),
      draggingClass: !!(document.body && document.body.classList && document.body.classList.contains('mm-dragging')),
      cursor: (typeof getComputedStyle === 'function' && document.body)
        ? String(getComputedStyle(document.body).cursor || '') : '',
      selectionDrag: !!fdSelDrag,
      rubber: !!fdRubber
    };
  }

  /** 把上面那三样**一次清干净**（幂等；没有残留时是空操作）。返回复位后的读数。 */
  function resetCanvasMouseState() {
    if (document.body && document.body.classList) document.body.classList.remove('mm-dragging');
    [RUBBER_ID, SEL_OUTLINE_ID].forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.style) el.style.display = 'none';
    });
    fdRubber = null; fdRubberAdditive = false; fdRubberBase = null;
    if (fdSelDrag) { try { abortSelDrag('画布鼠标状态复位'); } catch (e) { fdSelDrag = null; } }
    return canvasMouseState();
  }

  /** 实时命中预览：拖动中给当前会命中的节点加临时视觉（outline 样式，
   *  松手 applySelection 后由选区虚线框接管；取消框选时清除）。
   *  **与落选同口径**：命中集先做范围筛选（剔父冗余 + 同父组），预览即结果。 */
  function previewRubberHits() {
    const band = rubberBand();
    if (!band) return;
    if (band.x1 - band.x0 < 8 || band.y1 - band.y0 < 8) return; // 误触量级不预览
    const hit = visibleNodeRects()
      .filter((r) => nodeSelectedBy(r, band))
      .map((r) => r.id);
    const res = trimSelection(hit); // 预览口径 = 落选口径
    const kept = new Set(res.kept);
    document.querySelectorAll('jmnode.mm-rubber-hit').forEach((el) => {
      const id = el.getAttribute('nodeid');
      if (!kept.has(id)) el.classList.remove('mm-rubber-hit');
    });
    kept.forEach((id) => {
      document.querySelectorAll('jmnode[nodeid="' + id + '"]').forEach((el) => {
        el.classList.add('mm-rubber-hit');
      });
    });
  }

  function clearRubberPreview() {
    document.querySelectorAll('jmnode.mm-rubber-hit').forEach((el) => {
      el.classList.remove('mm-rubber-hit');
    });
  }

  /** 矩形相交测试（框选命中） */
  function rectsIntersect(a, b) {
    return !(a.x + a.w < b.x0 || a.x > b.x1 || a.y + a.h < b.y0 || a.y > b.y1);
  }

  /** 框选命中判定（v0.16.4 参照业界口径修正）：
   *  通行做法（React Flow partialInclusion / draw.io Partial / GoJS）是
   *  "节点与选框任意重叠即选"，但思维导图节点密集、连线穿插，蹭边全选
   *  反而难用。采用 **中心点命中 + 过半面积命中** 双口径（draw.io 与
   *  Inkscape rubber band 的折中）：
   *    · 节点中心在框内 → 选（小框套节点主体的场景，手感最直接）；
   *    · 或节点被框覆盖的面积 ≥ 50% → 选（从边缘圈一大片的场景）。
   *  仅擦到一点边缘（<50% 且中心在外）→ 不选。 */
  function nodeSelectedBy(r, band) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const centerIn = cx >= band.x0 && cx <= band.x1 && cy >= band.y0 && cy <= band.y1;
    if (centerIn) return true;
    const ix = Math.max(0, Math.min(r.x + r.w, band.x1) - Math.max(r.x, band.x0));
    const iy = Math.max(0, Math.min(r.y + r.h, band.y1) - Math.max(r.y, band.y0));
    return (ix * iy) * 2 >= r.w * r.h; // 交集面积 ≥ 一半
  }

  /** 应用框选结果：选中集先做**范围筛选**（v0.16.5 语义），虚线框只包筛选后的
   *  实际生效集——虚线框、右键菜单、收起/展开从此基于同一口径。
   *  筛选两步（用户设计）：
   *    ① 剔父冗余：父节点也在选区的子节点剔除（父收起时它们本来就会折进去）；
   *    ② 同父约束：一次操作只针对同一父节点的节点 → 按组取**最浅层**一组
   *       （收起范围的外沿；例：[主题A, A的子, 跨主题的STA] → 只留 A）。
   *  返回 { kept, dropped } 供状态栏说明。 */
  function trimSelection(ids) {
    const jm = state.jm;
    if (!jm || !ids || !ids.length) return { kept: [], dropped: 0 };
    const set = new Set(ids);
    // ① 剔父冗余
    const eff = ids.filter((id) => {
      const n = MM.adapter.getNode(jm, id);
      return n && n.parent && !set.has(n.parent.id);
    });
    // ② 按**直接父节点**分组（不是按树根！用户实测 bug 根因：wlan-01 与
    //    wlan-sta 同属一棵主题树，按树根分组会把跨主题节点错误并入一组）；
    //    组间取**平均深度最浅**的组（深度 = 到根的跳数，即收起范围的外沿）。
    //    例：[wlan-01(父wlan-book,深1), wlan-sta(父wlan-02,深2), …叶子们已剔]
    //    → 两组不同父 → 取 wlan-01 组（更浅）→ STA 被过滤。
    const groups = {};
    eff.forEach((id) => {
      const n = MM.adapter.getNode(jm, id);
      const pid = n.parent.id;
      let depth = 0;
      let w = n;
      while (w && w.parent && !w.parent.isroot) { depth++; w = w.parent; }
      (groups[pid] = groups[pid] || { parentId: pid, ids: [], depthSum: 0 });
      groups[pid].ids.push(id);
      groups[pid].depthSum += depth;
    });
    const list = Object.values(groups).sort((a, b) =>
      (a.depthSum / a.ids.length) - (b.depthSum / b.ids.length)
      || b.ids.length - a.ids.length);
    const kept = list.length ? list[0].ids : eff;
    return { kept, dropped: ids.length - kept.length };
  }

  /** 应用框选结果：先筛选，再由虚线框包裹（含可见子树 = 折叠范围预告）。 */
  function applySelection(ids, rawIds, opts) {   // opts.hideBox：Ctrl+加选不画大框 ✓
    const res = trimSelection(ids || []);
    fdSelection = res.kept;
    // ④ 原始的命中共（未裁剪）单独留一份：**问 AI 要看到全部被框选的节点**
    //（`trimSelection` 的同父/父冗余裁剪是给"收起/拖动"这类树操作定义的，用它来筛 AI 的上下文
    //  会把用户明明框住的节点悄悄丢掉 ✗）。
    fdSelectionRaw = (rawIds || ids || []).filter(Boolean);
    // 大框只在**框选**时出现 ✓：opts.hideBox（Ctrl+点击加选 ✓）传 true 就把它藏起来 ✓
    fdSelectionBoxVisible = !(opts && opts.hideBox);
    refreshSelectionOutline();
    /* 【本批 ③】选中的**块**靠这一条钩子上色：`data-selected` 只由 `embed-block.js` 写
     * （它只读本文件的选区，不存第二份）⇒ 选中状态变了必须通知它一次（幂等、没有变化零写入）。
     * 为什么钩在这里而不是在 `toggleNodeSelection`：本函数是**选区变更的唯一落点**
     * （框选 / Ctrl 加选 / 点块 / 程序化设选区全都经过它）。 */
    if (MM.embedPaintSelection) { try { MM.embedPaintSelection(); } catch (e) { /* 纯视觉，画不上不拦选区 */ } }
    if (MM.showNodeToolbar) MM.showNodeToolbar(null);   // 选区一变 ⇒ 工具条按**整批**刷新/出现 ✓
    return { kept: res.kept, dropped: res.dropped };
  }

  /** 选区的**原始命中集**（未裁剪）—— 给 AI 上下文用 ✓ 与 `getSelection()`（裁剪后，给树操作用）区分开 */
  MM.getSelectionRaw = () => fdSelectionRaw.slice();

  /** P5：给**真正被框选**的节点画虚线描边（用户要的"框了 a 和 b 就把 a、b 的边框变虚线"✓）。
   *  · 数据源是 `fdSelectionRaw`（原始命中共 ✓）—— 它**不受同父/父冗余裁剪**影响 ✓
   *    （那套裁剪是"收起/拖动"这类树操作的口径 ✓ 与"我框住了什么"是两回事 ✓ 用户明确说这两者要分开 ✓）；
   *  · 只写 CSS 类（jsMind 会重置内联样式，类不受影响 ✓ 与本工程既有高亮同款做法 ✓）；
   *  · 幂等：先清后加；raw 为空时把类清干净（不在 DOM 里留残影 ✓） */
  const CLS_SEL_RAW = 'mm-sel-raw';
  function paintRawSelection() {
    const panelEl = fdPanel();
    if (!panelEl) return 0;
    const want = new Set(fdSelectionRaw);
    let n = 0;
    panelEl.querySelectorAll('jmnode').forEach((el) => {
      const on = want.has(el.getAttribute('nodeid'));
      el.classList.toggle(CLS_SEL_RAW, on);
      if (on) n++;
    });
    return n;
  }
  MM.paintRawSelection = paintRawSelection;            // 给冒烟断言用：手动刷一次并拿条数 ✓
  MM.rawSelectionClass = () => CLS_SEL_RAW;             // 只读：断言里别写死类名字符串 ✓

  /** 重算选区虚线框：跟随节点当前位置、大小自适应（不可见节点除外）。
   *  语义（v0.16.5）：框标注的范围 = **实际会被收起的范围** = 选中节点
   *  ∪ 它们**可见的子节点**（收起动作藏的正是这些子节点）。这样框选父节点
   *  时框就预告折叠范围，收起后收缩到父节点，展开再涨回（大小自适应）。 */
  function refreshSelectionOutline() {
    paintRawSelection();   // P5：先给"真正被框选"的节点上色（不受同父裁剪限制 ✓ 数据是 fdSelectionRaw ✓）
    const el = ensureSelOutline();
    if (!fdSelectionBoxVisible || !fdSelection.length) { el.style.display = 'none'; return; }   // Ctrl+加选 ⇒ 不画大框 ✓
    const jm = state.jm;
    const scope = new Set(fdSelection);
    // 把选中节点的**可见子节点**并入范围（折叠动作影响的就是它们）
    const addVisibleChildren = (id) => {
      const n = jm ? MM.adapter.getNode(jm, id) : null;
      (n && n.children ? n.children : []).forEach((c) => {
        const cel = document.querySelector('jmnode[nodeid="' + c.id + '"]');
        if (cel && cel.offsetWidth > 0) {
          scope.add(c.id);
          addVisibleChildren(c.id); // 展开状态下子树整体可见 → 整棵都在折叠范围内
        }
      });
    };
    fdSelection.forEach(addVisibleChildren);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    scope.forEach((id) => {
      document.querySelectorAll('jmnode[nodeid="' + id + '"]').forEach((node) => {
        if (node.offsetWidth === 0 && node.offsetHeight === 0) return; // 不可见的不进框
        const p = nodeLogicalPos(node);
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x + node.offsetWidth);
        maxY = Math.max(maxY, p.y + node.offsetHeight);
      });
    });
    if (minX === Infinity) { el.style.display = 'none'; return; }
    const pad = 14;
    el.style.left = (minX - pad) + 'px';
    el.style.top = (minY - pad) + 'px';
    el.style.width = (maxX - minX + pad * 2) + 'px';
    el.style.height = (maxY - minY + pad * 2) + 'px';
    el.style.display = 'block';
  }

  /** 清空选区（点空白处、切项目重建、右键「清除框选」都走它）。
   *  ⚠️ **原始命中集与描边类必须一起清**（本轮真机缺陷的第二个根因）：原先只清裁剪集 + 把大框藏起来，
   *  而描边画的是 `fdSelectionRaw` ⇒ **节点上的虚线描边留在画面上**（点空白也擦不掉，直到重排/重开）✗；
   *  顺带还会让"工具条 N / 问 AI 的集合"与画面上的描边对不上（一个说 0，一个还画着 3 个 ✗）。
   *  真机复现见 `scripts/smoke/36-real-input.js` ⑤（真鼠标点空白 ⇒ raw 与像素判据都仍在 ✗）。 */
  function clearSelection() {
    fdSelectionBoxVisible = true;   // 复位 ✓（下一次框选照常画框 ✓）
    fdSelection = [];
    fdSelectionRaw = [];            // ★ 原始命中集也清（"我点过谁"这件事必须真的归零 ✓）
    const el = document.getElementById(SEL_OUTLINE_ID);
    if (el) el.style.display = 'none';
    clearRubberPreview(); // 预览残留一并清
    paintRawSelection();  // ★ 把 mm-sel-raw 类从节点上摘掉（不是只把大框藏起来 ✓）
    /* 【本批 ③】同上：选中的块那圈高亮（宿主上的 `data-selected`）必须跟着一起摘掉，
     * 否则"点别处已清除选中"在画面上还留着一个亮着的块（静默的假状态）。 */
    if (MM.embedPaintSelection) { try { MM.embedPaintSelection(); } catch (e) { /* 纯视觉 */ } }
  }

  /** 选中集按父分组；取最大组（框选设计：一次操作只针对同一父节点的节点）。
   *  可传入 ids（默认用完整选区）。 */
  function selectionByParent(ids) {
    const jm = state.jm;
    if (!jm) return [];
    const list = ids || fdSelection;
    const groups = {};
    list.forEach((id) => {
      const n = MM.adapter.getNode(jm, id);
      if (!n || !n.parent) return;
      const pid = n.parent.id;
      (groups[pid] = groups[pid] || []).push(id);
    });
    return Object.keys(groups)
      .map((pid) => ({ parentId: pid, ids: groups[pid] }))
      .sort((a, b) => b.ids.length - a.ids.length);
  }

  /* —— 框选右键菜单的操作实现 ——
   * 选区已在 applySelection 时做过范围筛选（剔父冗余 + 同父组），
   * fdSelection 即**实际生效集**，这里直接分组执行即可。 */

  /** 命中测试：屏幕坐标是否落在选区虚线框内（供 contextmenu 路由） */
  function selectionHitTest(clientX, clientY) {
    if (!fdSelection.length) return false;
    const el = document.getElementById(SEL_OUTLINE_ID);
    if (!el || el.style.display === 'none') return false;
    const r = el.getBoundingClientRect();
    return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  }

  /** 拖动所选：选区即生效集（同父同树已由筛选保证——同父必同树），
   *  把它们所属的顶层树整体拖动（与"拖动树"同一机制）。 */
  function dragSelection() {
    const groups = selectionByParent();
    if (!groups.length) { setStatus('框选为空'); return; }
    const g = groups[0];
    const jm = state.jm;
    const trees = Array.from(new Set(g.ids.map((id) => treeRootOf(id)).filter(Boolean)));
    if (trees.length !== 1) {
      setStatus('所选节点跨 ' + trees.length + ' 棵主题树，拖动只支持同一棵树内的一组（已取消）', true);
      return;
    }
    setDragMode(true, trees[0]);
  }

  /** 收起所选：**只作用于被框选的节点**（jsMind 语义：收起 = 藏起它们的子节点）。
   *  fdSelection 已是筛选后的生效集，直接逐个折叠。 */
  function collapseSelection() {
    const jm = state.jm;
    if (!jm) return;
    const groups = selectionByParent();
    if (!groups.length) { setStatus('框选为空'); return; }
    const g = groups[0];
    let n = 0;
    g.ids.forEach((id) => {
      const node = MM.adapter.getNode(jm, id);
      if (node && node.children && node.children.length) { MM.adapter.collapseNode(jm, id); n++; }
    });
    refreshSelectionOutline();
    if (MM.scheduleViewStateSave) MM.scheduleViewStateSave();
    setStatus(n ? '已收起所选 ' + n + ' 个节点' : '所选节点没有可收起的子节点');
  }

  /** 展开所选：与收起同语义（**逐个展开一层**），展开后虚线框重算跟随。
   *  ⚠️ 2026-11-05：这里原来直接调 `MM.adapter.expandNode`（裸 expand_node）—— 与本函数自己
   *  声称的"展开一层"不符，也和 2026-11-02 的裁决（展开 = 只展开一级）不符。
   *  裸 `expand_node` 走 `set_visible(children,true)`，会**递归穿过所有 `expanded` 的后代**
   *  ⇒ 框选一串"预展开"过的节点再展开，等于把整片子树摊开（与圆钮漏网同一条成因）。
   *  ⇒ 改走 `MM.expandOneLevelCore`（双击/右键/圆钮/跳转的同一个实现）；取不到时才退回库的
   *  裸展开（不静默变成"点了没反应"）。 */
  function expandSelection() {
    const jm = state.jm;
    if (!jm) return;
    const groups = selectionByParent();
    if (!groups.length) { setStatus('框选为空'); return; }
    const g = groups[0];
    const oneLevel = MM.expandOneLevelCore;
    let n = 0;
    g.ids.forEach((id) => {
      const node = MM.adapter.getNode(jm, id);
      if (!node || !node.children || !node.children.length) return;
      if (typeof oneLevel === 'function') { if (oneLevel(jm, id)) n++; }
      else { MM.adapter.expandNode(jm, id); n++; }
    });
    refreshSelectionOutline();
    setStatus(n ? '已展开所选 ' + n + ' 个节点' : '所选节点没有可展开的子节点');
  }

  /** nodeId 所在顶层主题树根（root 的直接子节点）；root 自身返回 null */
  function treeRootOf(nodeId) {
    const jm = state.jm;
    if (!jm) return null;
    let n = MM.adapter.getNode(jm, nodeId);
    while (n && n.parent && !n.parent.isroot) n = n.parent;
    return (n && n.parent && n.parent.isroot && !n.isroot) ? n.id : null;
  }

  /** 节点到根这条路上**所有偏移根的和**；一个都没有（或全是零）时返回 null。
   *
   *  为什么是"和"而不是"最上面那个"：jsMind 的节点是**平铺的兄弟元素**（jmnodes 的直接子元素，
   *  相互不嵌套）⇒ 给某个节点设 transform **不会**传给它的后代 —— 后代的屏幕位置要由我们**自己**
   *  把祖先链上的偏移加起来（含它自己）。这也正是"只移动目标子树、别的一动不动"能成立的原因：
   *  每个元素的 transform 互相独立。
   *  既有语义（只有顶层主题有偏移时）逐项不变：那时链上只有一个非零项，和 == 那一项 ✓。
   *  root 自身不参与（它是容器：jsMind 不把 root 的 transform 传给谁，给它偏移没有意义）。 */
  function treeOffsetFor(id) {
    const jm = state.jm;
    if (!jm) return null;
    let n = MM.adapter.getNode(jm, id);
    if (!n) return null;
    let x = 0, y = 0, hit = false;
    while (n && !n.isroot) {
      const o = treeOffsets[n.id];
      if (o && (o.x !== 0 || o.y !== 0)) { x += o.x; y += o.y; hit = true; }
      n = n.parent;
    }
    return hit ? { x: x, y: y } : null;
  }

  /** 这个节点**自己**那一项偏移（不含祖先的）；没有或为零时返回 null。
   *  用途：右键菜单「把这个子树移回自动布局」的显示条件 —— 该清的是**它自己那一项**，
   *  祖先（如顶层主题）的偏移不是它的事（那条路由祖先自己的那一条菜单项负责）✓ */
  function ownOffsetFor(id) {
    const o = id ? treeOffsets[id] : null;
    return (o && (o.x !== 0 || o.y !== 0)) ? o : null;
  }

  /** 把**某一个**元素的树偏移落上去（`transform`）。
   *  **唯一实现**：`applyTreeOffsets` 的循环体与视口裁剪的"挂回"（`renderer/viewport-cull.js` 的
   *  `attachEl`）共用这一份 —— 元素摘掉期间没人贴 transform，挂回时必须补一次，
   *  否则"那棵树看着散架"（这条注释所解释的记账在 F-032 之前只发生在重排时）。 */
  function applyTreeOffsetTo(id, el) {
    if (!id || !el || !el.style) return;
    const o = treeOffsetFor(id);
    el.style.transform = o ? 'translate(' + o.x + 'px,' + o.y + 'px)' : '';
  }

  /** 把全部偏移落到 DOM（节点 transform）；没有偏移的节点清空 transform 防残留。
   *  遍历整棵树（不是只遍历顶层主题）—— 键域扩到任意子树根之后，跳过深层节点就会漏掉它们。 */
  function applyTreeOffsets() {
    const jm = state.jm;
    if (!jm) return;
    const rootNode = MM.adapter.getNode(jm, 'root');
    if (!rootNode) return;
    /* 【2026-11-26 · 性能：读数指着这里】实测（打开 comnet 当时 5429 节点）打开 6.0 s 中
     *  **`setTreeOffsets` 占 4.05 s**、`loadTree` 1.86 s、其余各段合计 0.1 s 量级。
     *  原因就是下面这一处：**每个节点各发一次 `querySelectorAll('jmnode[nodeid=…], jmexpander[…]')`**
     *  ⇒ 5429 次全量选择器查询压在 5429 个元素的 DOM 上，**O(n²)**。
     *  改法：**先扫一次**建 `nodeid → 元素` 索引，再按索引贴。语义不变 —— 贴的还是同一批元素
     *  （jmnode + jmexpander）、同一个 `applyTreeOffsetTo`、同样的遍历顺序；只是"每节点各查一遍"
     *  换成"查一遍给所有节点用"。附带好处：不再把 id 拼进选择器 ⇒ id 含引号/特殊字符也不会选不到。 */
    const layer = (jm.view && jm.view.e_nodes) || document.getElementById('mindmap-container') || document;
    const index = new Map();
    if (layer.querySelectorAll) {
      layer.querySelectorAll('jmnode, jmexpander').forEach((el) => {
        const id = el.getAttribute ? el.getAttribute('nodeid') : null;
        if (!id) return;
        const arr = index.get(id);
        if (arr) arr.push(el); else index.set(id, [el]);
      });
    }
    const paint = (id) => {
      const list = index.get(id);
      if (list) list.forEach((el) => applyTreeOffsetTo(id, el));
    };
    (rootNode.children || []).forEach(function walk(tp) {
      // jmexpander（折叠时的 +/− 号，nodeid 同为该节点）必须一起偏移，
      // 否则加减号留在原地、节点走了（用户反馈①）。jsMind 不写 expander 的
      // transform，relayout 后保留，无冲突。
      paint(tp.id);
      (tp.children || []).forEach(walk);
    });
    // 树被拖动/重排后**关系线的端点也变了** ⇒ 通知关联层重画（rAF 合并，拖动时每帧只画一次 ✓；
    // 关联层没在展示时是空操作，零成本）
    if (MM.scheduleRelatedRedraw) MM.scheduleRelatedRedraw();
    /* ③ 连线同理（自由画布的边也按节点矩形量端点）：拖动时这一行**每帧**都会走到 ⇒
     * 必须用**去抖**（`EDGE_REDRAW_DEBOUNCE_MS`，缺省 120ms），指针停下来才算一次；
     * 结构变化那两处（relayout / view.show）走的是 `delayMs=0`，两者在同一个调度器里取**最早**的那次。 */
    notifyLayoutChanged('tree-offset', MM.EDGE_REDRAW_DEBOUNCE_MS || 120);
    /* 【F-032】拖动中的节点/子树**每帧都会换位置** ⇒ 该挂哪些节点也跟着变（拖出视口就该摘、
     * 拖进来的该挂）—— 但拖动过程里一次都**不**算：同一个 120ms 尾随去抖，
     * 指针停下才算一次（与上面那条连线重算同一档理由）。 */
    if (MM.cullSchedule) MM.cullSchedule(MM.CULL_VIEW_DEBOUNCE_MS || 120, 'tree-offset');
  }

  /** 清空树偏移（切换项目/撤销重做重建由 renderMind 调；还原视图也复位）。
   *  传 treeId ⇒ 只清那一棵（右键菜单"回到自动布局"用）；不传 ⇒ 全清。 */
  function clearTreeOffsets(treeId) {
    /* 项目重建/切项目会走这里 ⇒ 顺带收掉**正在进行的直接拖**：否则主进程那边跟着一个永不结束的
     * 拖拽，虚影要等 30s 兜底才收、而且渲染层的偏移快照指向一棵已经不存在的树 ✗ */
    abortSelDrag('项目重建');
    if (treeId && treeOffsets[treeId]) delete treeOffsets[treeId];
    else if (!treeId) for (const k in treeOffsets) delete treeOffsets[k];
    applyTreeOffsets();
  }

  /* —— 树偏移的对外读写口（功能：框选后拖动可**保存永久化**，2026-10-08；R2 期 1 扩到节点级）——
   * 单一真源：偏移只活在**这一层**（treeOffsets），序列化时向这里取
   * （`MM.getTreeOffsets` / `MM.getNodeOffsets`），绝不在数据层再存一份 —— 两份就会漂移
   * （本工程修过多次同类问题）。
   * 数据形状（两个键**共用一套形状与上下界**，只差键域）：
   *   · `meta.themeOffsets = { "<顶层主题id>": { x, y } }`（2026-10-08 起）
   *   · `meta.nodeOffsets  = { "<更深的子树根id>": { x, y } }`（2026-10-14 / R2 期 1 起）
   * 都是逻辑画布坐标、相对该根的自动布局位置；缺省 = 自动布局。
   * 契约见 docs/DATA-FORMAT.md，校验见 src/schema.js（`validateOffsetMap`，一处实现）。 */

  /** 偏移的**唯一收集实现**：按遍历现树分成两个桶（顶层主题 / 更深的子树根）。
   *  为什么分桶放在这里而不是序列化那一处：只有这一层知道"当前树长什么样"，
   *  而两个数据键的键域差别**就是树结构**（root 的直接子节点 vs 更深的节点）。
   *  只回**当前树里真实存在的节点**（脏 id 一律丢弃，绝不写回数据）；
   *  只回非零项、坐标取整（与既有 `themeOffsets` 写回口径逐项相同）。 */
  function collectOffsets() {
    const themes = {}, nodes = {};
    const jm = state.jm;
    if (!jm) return { themes: themes, nodes: nodes };
    const rootNode = MM.adapter.getNode(jm, 'root');
    if (!rootNode) return { themes: themes, nodes: nodes };
    const put = (id, isTop) => {
      const o = treeOffsets[id];
      if (!o || (o.x === 0 && o.y === 0)) return;                 // 零偏移 = 无偏移，不写
      const rec = { x: Math.round(o.x), y: Math.round(o.y) };
      if (isTop) themes[id] = rec; else nodes[id] = rec;
    };
    const walk = (n, isTop) => {
      put(n.id, isTop);
      (n.children || []).forEach((c) => walk(c, false));
    };
    (rootNode.children || []).forEach((tp) => walk(tp, true));
    return { themes: themes, nodes: nodes };
  }

  /** 读出全部非零偏移里**顶层主题**那一桶（序列化写 `meta.themeOffsets` 的唯一入口） */
  function getTreeOffsets() { return collectOffsets().themes; }

  /** 读出全部非零偏移里**更深的子树根**那一桶（序列化写 `meta.nodeOffsets` 的唯一入口）。
   *  ⚠️ 与 getTreeOffsets 共用上面那一个收集实现 —— 别在这里再遍历一遍树（第二份必然与第一份漂）。 */
  function getNodeOffsets() { return collectOffsets().nodes; }

  /** 从数据恢复偏移（打开项目 / undo 之后调用 —— **节点 DOM 必须已建好**）。
   *  `themeMap` = `meta.themeOffsets`、`nodeMap` = `meta.nodeOffsets`（都可缺省 ⇒ 与从前逐项相同）。
   *  一次清空 + 一次落盘 + **一次** applyTreeOffsets（两桶一起落，避免"先落主题再落节点"两次重排）。
   *  返回真正落下的条数，供断言与诊断用（0 = 没有偏移或全被丢弃）。 */
  function setTreeOffsets(themeMap, nodeMap) {
    clearTreeOffsets();
    const jm = state.jm;
    if (!jm) return 0;
    const has = (m) => !!(m && typeof m === 'object');
    if (!has(themeMap) && !has(nodeMap)) return 0;
    const rootNode = MM.adapter.getNode(jm, 'root');
    const topics = (rootNode && rootNode.children) || [];
    /* 两条**键域判据**（校验只管形状，见 src/schema.js 的取值表；这里判"这个 id 在当前树里算哪一桶"）：
     *   · 顶层主题桶：id 必须是 root 的**直接**子节点（既有口径，一字未改）；
     *   · 节点桶：id 必须存在、且**不是 root 的直接子节点**（属于顶层主题的 id 归上面那一桶 ——
     *     同一个 id 只允许住在**一个**键里，否则"哪个键说了算"要靠调用顺序决定 ✗）。
     * 两条都是"命中才落"，不命中一律丢弃（数据里有、当前树里没有 ⇒ 不写回）。 */
    const topIds = new Set(topics.map((tp) => tp.id));
    const accept = (map, ok) => {
      let m = 0;
      if (!has(map)) return m;
      Object.keys(map).forEach((id) => {
        if (!ok(id)) return;
        const o = map[id];
        if (!o || typeof o !== 'object') return;
        const x = Number(o.x), y = Number(o.y);
        if (!isFinite(x) || !isFinite(y)) return;          // 坏数据一律忽略（schema 已拦，这里兜底）
        if (x === 0 && y === 0) return;                   // 零偏移 = 无偏移，不落
        treeOffsets[id] = { x: x, y: y };
        m++;
      });
      return m;
    };
    const n = accept(themeMap, (id) => topIds.has(id))
      + accept(nodeMap, (id) => !topIds.has(id) && !!MM.adapter.getNode(jm, id) && id !== 'root');
    applyTreeOffsets();
    /* 【tmwbu1rru ①】偏移应用完 ⇒ 立刻同步小地图（拖节点/恢复偏移都走这条） */
    try { if (MM.queueMinimapSync) MM.queueMinimapSync(); } catch (e) { /* 忽略 */ }
    return n;
  }

  /* —— 拖动模式虚线框：用虚线框框住被选中的整棵树（用户反馈②）——
   * 框作为 jmnodes 子元素（jmnodes 在 fdView 变换层内 → 画布平移/缩放自动跟随）：
   *   · left/top/width/height = 树**未偏移**的可见包围盒（进入时算一次，折叠状态
   *     在拖动中不会变，避免 mousemove 每帧重算）；
   *   · transform = 当前树偏移 translate（syncTreeOutline，拖动中更新）
   *     → 视觉上始终框住移动后的树。
   * pointer-events:none：纯视觉，不拦截任何鼠标事件。 */
  const TREE_OUTLINE_ID = 'tree-drag-outline';
  const OUTLINE_PAD = 14;

  function collectTreeIds(tp) {
    const ids = [];
    const walk = (n) => { ids.push(n.id); (n.children || []).forEach(walk); };
    walk(tp);
    return ids;
  }

  /** 目标树可见元素（jmnode + jmexpander）的未偏移逻辑包围盒 {left,top,width,height} */
  function computeTreeBounds(treeRootId) {
    const jm = state.jm;
    if (!jm) return null;
    const tp = MM.adapter.getNode(jm, treeRootId);
    if (!tp) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let found = false;
    collectTreeIds(tp).forEach((id) => {
      document.querySelectorAll('jmnode[nodeid="' + id + '"], jmexpander[nodeid="' + id + '"]')
        .forEach((el) => {
          // 折叠/隐藏元素：display:none 时 offsetWidth/Height 为 0，跳过（不污染包围盒）
          if (el.offsetWidth === 0 && el.offsetHeight === 0) return;
          const x = parseFloat(el.style.left || '0');
          const y = parseFloat(el.style.top || '0');
          found = true;
          minX = Math.min(minX, x); minY = Math.min(minY, y);
          maxX = Math.max(maxX, x + el.offsetWidth);
          maxY = Math.max(maxY, y + el.offsetHeight);
        });
    });
    if (!found) return null;
    return {
      left: minX - OUTLINE_PAD, top: minY - OUTLINE_PAD,
      width: maxX - minX + OUTLINE_PAD * 2, height: maxY - minY + OUTLINE_PAD * 2
    };
  }

  function ensureTreeOutline() {
    let box = document.getElementById(TREE_OUTLINE_ID);
    if (box) return box;
    const jmnodes = document.querySelector('jmnodes');
    if (!jmnodes) return null;
    box = document.createElement('div');
    box.id = TREE_OUTLINE_ID;
    jmnodes.appendChild(box);
    return box;
  }

  /** 进入拖动模式：按当前布局计算包围盒并显示（每次进入重算，覆盖折叠状态变化） */
  function showTreeOutline(treeRootId) {
    const box = ensureTreeOutline();
    if (!box) return;
    const b = computeTreeBounds(treeRootId);
    if (!b) { box.style.display = 'none'; return; }
    box.style.left = b.left + 'px';
    box.style.top = b.top + 'px';
    box.style.width = b.width + 'px';
    box.style.height = b.height + 'px';
    box.style.display = 'block';
    syncTreeOutline();
  }

  /** 拖动中：框 transform 跟随子树**累计**偏移（包围盒不变，只更新 transform）。
   *  用累计值而不是"子树根自己那一项"：拖动一个**深层**子树时，祖先（如顶层主题）也带偏移 ——
   *  框要落在它**看上去**所在的位置，否则框与子树当场脱开。既有语义（只有顶层主题有偏移）
   *  下两者恒等 ✓。 */
  function syncTreeOutline() {
    const box = document.getElementById(TREE_OUTLINE_ID);
    if (!box || !fdDragTreeRoot) return;
    const o = treeOffsetFor(fdDragTreeRoot);
    box.style.transform = o ? 'translate(' + o.x + 'px,' + o.y + 'px)' : '';
  }

  function hideTreeOutline() {
    const box = document.getElementById(TREE_OUTLINE_ID);
    if (box) box.style.display = 'none';
  }

  /** 进入/退出拖动模式（toggle 由菜单项调用）。treeRootId 为锁定的**目标子树根**：
   *  顶层主题（既有语义，「拖动树」入口）或更深的任意节点（R2 期 1，「拖动此子树」入口）。
   *  `opts.mode`：`'move'`（默认，动位置 ⇒ 写 `meta.*Offsets`）/ `'reorder'`（R2 期 3 · e，
   *  改**同级上下序** ⇒ 走既有 CLI `move --index` 写 `children` 顺序）/ `'reparent'`（R2 期 4 · f，
   *  改**父子关系** ⇒ 走既有 CLI move 语义 + 三道闸）。
   *  三档共用同一套"按住左键拖"的手势与虚线框，只在按下之后分岔（见 mousedown/mousemove）——
   *  所以没有第二份拖动外壳；而"写回"这条路三档各自只有一处实现（见文件头的不变式②）。 */
  function setDragMode(on, treeRootId, opts) {
    const mode = (opts && opts.mode === 'reorder') ? 'reorder'
      : ((opts && opts.mode === 'reparent') ? 'reparent' : 'move');
    if (!on) {
      clearReorderArtifacts();
      fdReorderStart = null; fdReorderDrop = null; fdReorderRoot = null; fdDragKind = 'move';
      fdReparentStart = null; fdReparentDrop = null; fdReparentRoot = null;
    }
    fdDragMode = !!on;
    fdDragTreeRoot = fdDragMode ? (treeRootId || null) : null;
    fdDragKind = fdDragMode ? mode : 'move';
    fdReorderRoot = (fdDragMode && mode === 'reorder') ? fdDragTreeRoot : null;
    fdReparentRoot = (fdDragMode && mode === 'reparent') ? fdDragTreeRoot : null;
    const panel = fdPanel();
    if (panel) panel.style.cursor = fdDragMode ? 'grab' : '';
    document.body.classList.toggle('mm-dragmode', fdDragMode);
    let topic = '';
    let isTopTree = false;
    if (fdDragTreeRoot) {
      const jm = state.jm;
      const n = jm && MM.adapter.getNode(jm, fdDragTreeRoot);
      topic = n ? n.topic : '';
      isTopTree = !!(n && n.parent && n.parent.isroot && !n.isroot);
    }
    setStatus(fdDragMode
      ? (fdDragTreeRoot
          ? (mode === 'reorder'
              ? '同级重排：按住左键拖动「' + topic + '」到目标位置（松手才写盘；Esc / 右键退出）'
              : (mode === 'reparent'
                  ? '重挂父：按住左键把「' + topic + '」拖到**目标父节点上**松手（先落位预览、确认后才写盘；Esc / 右键退出）'
                  : (isTopTree
                      ? '拖动模式：按住左键拖动移动「' + topic + '」树，其他树不动（右键 / Esc 退出）'
                      : '拖动模式：按住左键拖动移动「' + topic + '」子树（只动它和它的后代），其他节点不动（右键 / Esc 退出）')))
          : '拖动模式：按住左键拖动平移画布（Esc 退出）')
      : '已退出拖动模式');
    /* 【tmweupm0o · 老板 2026-11-13 验收原话】「已经在拖动节点的时候，就不需要那个虚线框了；
     * 虚线框应该是鼠标从画布空白处开始去框选节点的时候出现的。」
     * ⇒ **拖动模式一律不画虚线框**（原来这里会对锁定的目标树 `showTreeOutline`，于是"拖节点"与
     *   "空白处框选"共用同一种虚线视觉，两件事混在一起）。框选的虚线（`#dsh-rubber-band` 实时橡皮筋
     *   与松手后的 `#dsh-selection-outline`）**完全不动** —— 那才是虚线框该出现的地方。
     * 同时把**已存在的**两支虚线都收掉：拖动前若刚框选过，`#dsh-selection-outline` 还挂在画布上，
     *   不收起的话"拖节点时仍有虚线框"这条仍然不成立（本卡只处理视觉，不改选区语义）。 */
    hideTreeOutline();
    if (fdDragMode) {
      fdSelectionBoxVisible = false;
      try { refreshSelectionOutline(); } catch (e) { /* 纯视觉：失败不阻断进入拖动模式 */ }
    } else if (!fdSelectionBoxVisible) {
      fdSelectionBoxVisible = true;                    // 退出拖动模式 ⇒ 选区虚线恢复（框选视觉原样）
      try { refreshSelectionOutline(); } catch (e) { /* 同上 */ }
    }
    return fdDragMode;
  }

  /** 当前是否处于拖动模式（供菜单项切换文案与冒烟断言读取） */
  function dragModeActive() { return fdDragMode; }

  /** 拖动模式锁定的目标树根 id（无目标时为 null，供冒烟断言读取） */
  function getDragTreeRoot() { return fdDragTreeRoot; }

  /** 本次拖动是哪一档：`'move'`（动位置）/ `'reorder'`（改同级上下序）。 */
  function dragModeKind() { return fdDragKind; }

  /* ================= 【R2 期 3 · e】同级重排：拖动 + 落位预览 + clamp =================
   * 语义（`--index` 契约的渲染层一侧，**与 CLI 的判定分工不同**）：
   *   · CLI `move <项目> <id> <新父id> --index k` 的 `k` = **移动完成后**在新父 `children`
   *     里的下标（0 基）；合法范围 `0…L'`，`L'` = **目标父移除该节点之后**的子节点数
   *     （唯一实现 `cli/commands/edit.js` 的 `moveIndexUpperBound`，P3 那批落地 ✓）。
   *   · 渲染层这里只做**体验**：把"指针拖到哪儿"翻译成一个**永远合法**的 k（拖出列表 ⇒ 贴到
   *     首/末）。非法档**响亮失败**仍然由 CLI 负责（它才是契约校验）—— 渲染层永远发 clamp 后的值，
   *     既不是替 CLI 判、也不是绕过它。
   *   · ⚠️ **不许在这里写第二份 move 实现** ✗：算出来的 k 只经
   *     `MMApp.reorderNodeChild` → IPC → **CLI `move`** → 回读重建（不变式②）。
   * 判据（冒烟域 48 的乙/丁）：拖动期间**盘上零写入、序列化文本逐字节不变**（构造性：
   *   这一档一个偏移桶都不写）；松手才落盘，且盘上顺序 == 期望、其余字节白名单为空。 */

  /** 同一父下的全部**兄弟**（不含自己）按数据顺序；取不到父 ⇒ null */
  function reorderSiblings() {
    const jm = state.jm;
    if (!jm || !fdReorderRoot) return null;
    const n = MM.adapter.getNode(jm, fdReorderRoot);
    if (!n || !n.parent) return null;
    return { parentId: n.parent.id, list: (n.parent.children || []).filter((c) => c && c.id !== n.id) };
  }

  /** 指针停在某个屏幕坐标时，**应该在的**下标 k。
   *  口径（与 `moveNode` 的"先摘后插"逐项对齐）：k = 在**摘掉自己之后**的兄弟序列里插到第几位。
   *  取法 = 数"**原始位置**里在自己上面（cy 更小）的兄弟个数"：
   *    · 往上拖过头 / 原本就是第 1 个 ⇒ 0（贴到最前）
   *    · 往下拖出头 / 原本就是最后一个 ⇒ k（贴到最后，k = 兄弟数 = 合法上界）
   *  ⚠️ 判据里"其余兄弟用的是**新位置**（拖动中）"这条正是这一处的依据：拖动中节点会挪开
   *    （jsMind 重排），所以拿"原始 cy"当可分辨的阈值是稳的；拿新位置会把阈值自己也挪走 ✗。 */
  function reorderIndexAt(y) {
    const sib = reorderSiblings();
    if (!sib) return null;
    let above = 0;
    const sibRect = [];
    sib.list.forEach((c) => {
      const el = document.querySelector('jmnode[nodeid="' + c.id + '"]');
      if (!el) return;
      const r = el.getBoundingClientRect();
      const cy = r.top + r.height / 2;
      const cs = { id: c.id, cy: cy };
      sibRect.push(cs);
      if (y > cy) above++;
    });
    const upper = sib.list.length;                 // = L'（合法上界，见 moveIndexUpperBound）
    const k = Math.max(0, Math.min(upper, above)); // **渲染层 clamp**：拖出列表就贴到首/末
    return { index: k, parent: sib.parentId, upper: upper, siblings: sib.list.length,
      siblingRects: sibRect, raw: above, clamped: above !== k };
  }

  const REORDER_GHOST_ID = 'tree-reorder-ghost';
  const REORDER_MARK_ID = 'tree-reorder-mark';

  /** 清掉重排/重挂拖动留下的 DOM、并把被拖节点的透明度还原（域之间不留状态） */
  function clearReorderArtifacts() {
    [REORDER_GHOST_ID, REORDER_MARK_ID].forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    });
    [fdReorderRoot, fdReparentRoot].forEach((dimRoot) => {
      if (dimRoot) {
        document.querySelectorAll('jmnode[nodeid="' + dimRoot + '"]')
          .forEach((el) => { if (el.dataset.mmDimmed === '1') el.style.opacity = ''; delete el.dataset.mmDimmed; });
      }
    });
    /* 【tmwbu1rru ①】偏移应用完 ⇒ 同步一次小地图（拖节点/恢复偏移都走这里） */
    try { if (MM.queueMinimapSync) MM.queueMinimapSync(); } catch (e) { /* 忽略 */ }
  }

  /** 进入重排拖动：把被拖节点**复制**成一个跟指针走的副本（源节点留在原地当锚点）。
   *  为什么是副本而不是"把真元素拽走"：源节点留在原位，落位预览与"插到第几位"的判定
   *  才有稳定的参照物；真元素一旦走了，"拖动期间序列化/盘上零变化"也就无从谈起（那是 DOM 状态）。 */
  function spawnDragGhost(n, src) {
    const ghost = document.createElement('div');
    ghost.id = REORDER_GHOST_ID;
    ghost.textContent = String(n.topic == null ? '' : n.topic);
    const sr = src.getBoundingClientRect();
    ghost.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:1000;'
      + 'width:' + Math.round(sr.width) + 'px;height:' + Math.round(sr.height) + 'px;'
      + 'line-height:' + Math.round(sr.height) + 'px;text-align:center;'
      + 'background:var(--accent-a10);border:1px dashed var(--accent);border-radius:6px;'
      + 'font:inherit;color:inherit;opacity:.85;';
    ghost.style.transform = 'translate(' + Math.round(sr.left) + 'px,' + Math.round(sr.top) + 'px)';
    document.body.appendChild(ghost);
    src.dataset.mmDimmed = '1';
    src.style.opacity = '.45';
    return ghost;
  }

  function reorderBegin(x, y) {
    clearReorderArtifacts();
    const jm = state.jm;
    const n = fdReorderRoot && MM.adapter.getNode(jm, fdReorderRoot);
    if (!n) return false;
    const src = document.querySelector('jmnode[nodeid="' + fdReorderRoot + '"]');
    if (!src) return false;
    fdReorderStart = { x: x, y: y, parentId: n.parent.id };
    spawnDragGhost(n, src);
    const mark = document.createElement('div');
    mark.id = REORDER_MARK_ID;
    mark.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:1000;display:none;'
      + 'height:0;border-top:2px dashed var(--accent);';
    document.body.appendChild(mark);
    return true;
  }

  /** 拖动中：副本跟指针走 + 落位预览（那条横线画在**将要插进的那个缝隙**上）。
   *  返回**就是**松手会写下去的那一位（`{index,parent,upper,...}`）—— 预览与写回**同一个读数**，
   *  不许两处各算一套（本工程明令"同一逻辑两处表达 ⇒ 必然漂"）。 */
  function reorderUpdate(x, y) {
    if (!fdReorderStart || !fdReorderRoot) return null;
    const ghost = document.getElementById(REORDER_GHOST_ID);
    if (ghost) {
      const sr = ghost.getBoundingClientRect();
      ghost.style.transform = 'translate(' + Math.round(x - sr.width / 2) + 'px,'
        + Math.round(y - sr.height / 2) + 'px)';
    }
    const at = reorderIndexAt(y);
    fdReorderDrop = at ? { index: at.index, parent: at.parent, upper: at.upper, siblings: at.siblings } : null;
    const mark = document.getElementById(REORDER_MARK_ID);
    if (mark) {
      if (!at || !at.siblingRects.length) {
        mark.style.display = 'none';
      } else {
        const order = at.siblingRects.slice().sort((a, b) => a.cy - b.cy);
        let lineY;
        if (at.index <= 0) lineY = order[0].cy - 14;
        else if (at.index >= order.length) lineY = order[order.length - 1].cy + 14;
        else lineY = (order[at.index - 1].cy + order[at.index].cy) / 2;
        const rects = order.map((o) => {
          const el = document.querySelector('jmnode[nodeid="' + o.id + '"]');
          return el ? el.getBoundingClientRect() : null;
        }).filter(Boolean);
        if (rects.length) {
          const left = Math.min.apply(null, rects.map((r) => r.left));
          const right = Math.max.apply(null, rects.map((r) => r.right));
          mark.style.left = Math.round(left - 6) + 'px';
          mark.style.top = Math.round(lineY) + 'px';
          mark.style.width = Math.round(right - left + 12) + 'px';
          mark.style.display = 'block';
        }
      }
    }
    return fdReorderDrop;
  }

  /** 松手：把落位读数交出去（自己**不写盘** —— 写盘由 app-actions 的 reorderNodeChild 经 CLI 走）。
   *  返回 `{ok, drop}` / `{ok:false, reason}`（不静默）；清理 DOM 把状态交还给界面。 */
  function reorderEnd() {
    if (!fdReorderStart || !fdReorderRoot) return { ok: false, reason: '没有正在进行中的同级重排拖动' };
    const id = fdReorderRoot;
    const drop = fdReorderDrop;
    clearReorderArtifacts();
    fdReorderStart = null;
    fdReorderDrop = null;
    fdReorderRoot = null;
    fdDragKind = 'move';
    if (!drop) return { ok: false, reason: '拖动的这一段没有算出落位（没移动过指针？）', id: id };
    return { ok: true, id: id, parent: drop.parent, index: drop.index, upper: drop.upper, siblings: drop.siblings };
  }

  /** 取消：清 DOM + 复位状态（Esc / 右键 / 收尾都用它，不拆成两份） */
  function reorderCancel() {
    const id = fdReorderRoot;
    clearReorderArtifacts();
    fdReorderStart = null;
    fdReorderDrop = null;
    fdReorderRoot = null;
    fdDragKind = 'move';
    return !!id;
  }

  /** 现状读数（断言用）：当前是不是重排档、目标是谁、当前落位是第几位。 */
  function reorderState() {
    return { active: !!fdReorderRoot, kind: fdDragKind, id: fdReorderRoot,
      parent: fdReorderStart ? fdReorderStart.parentId : null,
      drop: fdReorderDrop ? { index: fdReorderDrop.index, parent: fdReorderDrop.parent,
        upper: fdReorderDrop.upper, siblings: fdReorderDrop.siblings } : null };
  }

  /* ================= 【R2 期 4 · f】重挂父：拖动 + 落点（压着的节点） =================
   * 语义：松手时**压着哪个节点**，就把锁定的节点（连同子树）挂到它下面（末尾）。
   *  · 与 reorder 共用同一个副本元素（`#tree-reorder-ghost`，spawnDragGhost 一处实现）⇒ 不新造视觉 ✓；
   *  · **没有**插入横线：落点是节点，不是兄弟之间的缝隙；压着空白 = 取消（零写入）；
   *  · 成环（落到自己的子孙上）**不在这里拦**：那一条判据要的是 CLI 的**具体理由**
   *    + 盘上 sha256 不变，拦截只能发生在唯一实现里（预览/预检会带原话回来）；
   *  · 松手只把 (id, 目标父) 交出去 —— 写盘走 app-actions 的 `reparentNode`（三道闸），
   *    这里**不写盘、不改内存树**（不变式②）。 */
  function reparentBegin(x, y) {
    clearReorderArtifacts();
    const jm = state.jm;
    const n = fdReparentRoot && MM.adapter.getNode(jm, fdReparentRoot);
    if (!n) return false;
    const src = document.querySelector('jmnode[nodeid="' + fdReparentRoot + '"]');
    if (!src) return false;
    fdReparentStart = { x: x, y: y };
    spawnDragGhost(n, src);
    return true;
  }

  /** 拖动中：副本跟指针走 + 落点预览（当前压着的节点 id）。ghost 是 pointer-events:none
   *  ⇒ elementFromPoint 看得穿它；压着非节点（空白/画布）⇒ null（松手即取消）。 */
  function reparentUpdate(x, y) {
    if (!fdReparentStart || !fdReparentRoot) return null;
    const ghost = document.getElementById(REORDER_GHOST_ID);
    if (ghost) {
      const sr = ghost.getBoundingClientRect();
      ghost.style.transform = 'translate(' + Math.round(x - sr.width / 2) + 'px,'
        + Math.round(y - sr.height / 2) + 'px)';
    }
    let hitId = null;
    const el = document.elementFromPoint(x, y);
    const nodeEl = el && el.closest ? el.closest('jmnode[nodeid]') : null;
    if (nodeEl) hitId = nodeEl.getAttribute('nodeid');
    fdReparentDrop = hitId ? { parent: hitId } : null;
    return fdReparentDrop;
  }

  /** 松手：把 (id, 目标父) 交出去（自己**不写盘** —— 写盘由 app-actions 的 reparentNode
   *  经三道闸走）。压着空白/没有拖动 ⇒ {ok:false, reason}（不静默）；清理 DOM 还状态。 */
  function reparentEnd() {
    if (!fdReparentStart || !fdReparentRoot) return { ok: false, reason: '没有正在进行中的重挂拖动' };
    const id = fdReparentRoot;
    const drop = fdReparentDrop;
    clearReorderArtifacts();
    fdReparentStart = null;
    fdReparentDrop = null;
    fdReparentRoot = null;
    fdDragKind = 'move';
    if (!drop || !drop.parent) return { ok: false, reason: '松手时没有落在任何节点上（落到空白 = 取消，零写入）', id: id };
    return { ok: true, id: id, parent: drop.parent };
  }

  /** 取消：清 DOM + 复位状态（Esc / 右键 / 收尾都用它，不拆成两份） */
  function reparentCancel() {
    const id = fdReparentRoot;
    clearReorderArtifacts();
    fdReparentStart = null;
    fdReparentDrop = null;
    fdReparentRoot = null;
    fdDragKind = 'move';
    return !!id;
  }

  /** 现状读数（断言用）：当前是不是重挂档、目标是谁、当前压着谁。 */
  function reparentState() {
    return { active: !!fdReparentRoot, kind: fdDragKind, id: fdReparentRoot,
      drop: fdReparentDrop ? { parent: fdReparentDrop.parent } : null };
  }

  /* —— 鼠标**直接拖**（2026-10-33 批3）——
   * 用户要的：**不用先进右键菜单的拖动模式**，按住节点（或那个大虚线框）就能拖；
   * 拖动中旁边有一块虚影（载体在主进程，见 main-dsh-sidebar.js 的"拖动虚影"整节）。
   *
   * 手势的**语义分工**（用户 2026-10-31 逐字规格，一个字都不许口头约定）：
   *   · 单一节点 / 大虚线框 ⇒ 松在**导图页** = 移动位置（只写 `treeOffsets`，不动数据）；
   *   · 单一节点 / 大虚线框 ⇒ 松在**DSh 侧栏** = **取消**（位置恢复，且不投喂）；
   *   · 多选（>1）           ⇒ 松在**导图页** = 什么都不发生（不实时移动）；松在 DSH = 拖给 DSH。
   * "移动位置"只做 **move**：`reorder`（改 children 顺序）/ `reparent`（改父子）**不混进这个手势**
   *   —— 那两档改的是**数据**，风险面完全不同，它们仍留在右键菜单里（`setDragMode` 那套 API 一个字节没删 ✓）。
   *
   * 拖拽中**实时写 treeOffsets**（只改内存 + 重绘）；松手才让既有的保存路径去落盘
   *   （偏移本来就在 `serializeTree` 的载荷里 ⇒ **不新开写盘口**）。取消/不生效必须把偏移
   *   **恢复成拖拽前的值**（因为实时改过）⇒ 起势时先快照。 */

  /** 【2026-11-02 用户重新拍板，替换 2026-10-31 那条】**单选也可以拖给 DSH**：
   *   用户原话：「为什么出现了什么单个节点啥的不能拖进 dsh 侧边栏的限制？删除这些限制」。
   *   ⇒ 单选 / 大虚线框 松在 DSH = **投喂**（与多选同一条路径、同一处实现），不再"取消"。
   *   ⚠️ 这条只去掉"几个才算能投"的限制；**投喂本身的护栏一条不动**：
   *      `@` 改写护栏、追加不覆盖、seq 幂等、目标闸（必须落在面板右缘）全部照旧。
   *   改这一行等于改用户拍板的规格 ⇒ 需要重新拍板，不许顺手改。 */
  const SINGLE_SELECT_CAN_DROP_TO_DSH = true;
  /** 只读读取口（给冒烟断言用；照 `MM.paintRawSelection` 的"给冒烟断言用"先例） */
  MM.singleSelectCanDropToDsh = () => SINGLE_SELECT_CAN_DROP_TO_DSH;

  /** 位移阈值：按下后移动超过它才算"真的在拖"。
   *  为什么需要：没有它，**点一下**就会被当成"移动 0px"并走一次保存 ⇒ 用户只是想点开详情 ✗ */
  const SEL_DRAG_THRESHOLD_PX = 4;
  /* 【tmwn84kon】最近一次按下的 pointerId：**只在真过了阈值时才拿它捕获指针**（见 selDragArm）。
   * 为什么必须捕获：inFlow 下侧栏是页面里的 <webview>，指针一进去宿主页就收不到 mouseup
   * ⇒ 松手没有终点（实测：主进程 probe `active:true`、松手后 `ended` 仍 null）。 */
  let fdSelPointerId = null;

  /** 这一次按下要拖的是"什么"（虚影文字与"能不能投给 DSH"都看它）。
   *  · `nodeEl` 有值 ⇒ 按在节点上：多选（>1）里按其中任何一个 = 拖**那批**；
   *                    否则 = 拖**这一个**（M1：**单个节点不在选区里也要能拖** ✓）；
   *  · 按在**大虚线框矩形内**（非节点上）⇒ 拖"框内那批"（M4：复用 `selectionHitTest` 与
   *    `dragSelection` 的同父组判定 —— 那个组跨树就不给拖，与右键"拖动所选"同一条纪律）；
   *  · 其余 ⇒ null（不接管，行为与从前逐项相同）。
   *  `offsetRoot` = 这一次拖要写哪个偏移桶：单一节点写**它自己**（键域已扩到任意子树根 ✓），
   *  大虚线框写**那批所属的顶层树**（与 `dragSelection` 的"拖动单位是树"逐项相同 ✓）；
   *  多选 ⇒ null（规格：多选不实时移动）。 */
  function selDragSubjectAt(clientX, clientY, nodeEl) {
    const raw = fdSelectionRaw;
    if (nodeEl) {
      const id = nodeEl.getAttribute('nodeid');
      if (!id) return null;
      if (raw.length > 1 && raw.indexOf(id) >= 0) {
        return { kind: 'multi', count: raw.length, label: '', ids: raw.slice(), offsetRoot: null };
      }
      const jm = state.jm;
      const n = jm && MM.adapter.getNode(jm, id);
      return { kind: 'single', count: 1, label: n ? String(n.topic || '') : '', ids: [id], offsetRoot: id };
    }
    if (!selectionHitTest(clientX, clientY)) return null;
    const groups = selectionByParent();
    if (!groups.length) return null;
    const g = groups[0];
    const trees = Array.from(new Set(g.ids.map((id) => treeRootOf(id)).filter(Boolean)));
    if (trees.length !== 1) return null;   // 跨树 ⇒ 与 dragSelection 同一条判据：不给拖（那条会说出来）
    return { kind: 'outline', count: g.ids.length, label: '', ids: g.ids.slice(), offsetRoot: trees[0] };
  }

  /** 这一批能不能**投给 DSH** —— 全工程**唯一**判据（主进程只照它报的 `toDsh` 办，
   *  见 main.js 的 `selDragFeed`；改规格只改这一处 + 上面那个常量）。 */
  function canDropToDsh(subject) {
    if (!subject) return false;
    /* 【2026-11-02 用户第二次拍板】「还有其他什么节点不能拖进侧边栏的限制一并删除」：
     *   框选出来的**大虚线框（outline）**也允许投给 DSH —— 它原来固定返回 false，是最后一条
     *   "某类节点不许拖进侧栏"的限制。
     *   现在**不再按"这是哪种拖拽形状"分流**：只要能起势（subject 存在）就能投；
     *   能否落地仍由**位置闸**（松在面板右缘 24px 内）与投喂护栏（追加不覆盖 / @ 改写拒绝 / seq 幂等）决定。 */
    if (subject.kind === 'multi') return true;
    if (subject.kind === 'single') return SINGLE_SELECT_CAN_DROP_TO_DSH;
    if (subject.kind === 'outline') return true;
    return false;                                     // 未知形状（防御性兜底）
  }

  /* ================= 「拖的那个东西长什么样」（2026-10-38 用户真机反馈）=================
   * 用户原话：「我要的效果是外观和节点一模一样，除了有虚化效果」。
   * ⇒ 起势那一刻从 DOM **现读**一份外观，随起点一起报给主进程；主进程的虚影页
   *   （`main.js` 的 `ghostPageHtml`）拿它逐项赋值 —— 那边是 `data:` URL（**opaque origin**），
   *   引不进任何外部 CSS/字体，所以外观**只能**以 inline style 搬。
   *
   * ⚠️ 这份白名单必须与主进程 `main.js` 的 `GHOST_STYLE_KEYS` **逐项同源**：
   *   这里多搬一个键、那边不收 = 白搬（而且"为什么虚影少一样东西"会查不出来）；
   *   这里少搬一个键 = 虚影少一样外观。**两处一起改**（冒烟域 30 的 D2 判据会红）。
   * ⚠️ 不搬 position/left/top/width/height：几何由主进程 setBounds 决定，搬进来会与它打架。 */
  const SEL_LOOK_CSS_KEYS = [
    'backgroundColor', 'color', 'borderColor', 'borderWidth', 'borderStyle', 'borderRadius',
    'boxShadow', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing',
    'textAlign', 'textShadow', 'padding', 'whiteSpace', 'wordBreak', 'boxSizing'
  ];

  /** 读一个元素的外观（尺寸 + 文字 + computed style 白名单）。null = 没有元素 / 读崩了。
   *  ⚠️ 必须在**起势之后**读（`selDragArm`）：jsMind 在 mousedown 时会先给节点上 `.selected`，
   *     而用户拖动时看到的就是选中样式 —— 早读会拿"没选中"的样式去比"选中"的虚影（D2 会误红）。 */
  function selDragLook(el) {
    if (!el || !el.getBoundingClientRect) return null;
    try {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return null;
      const cs = window.getComputedStyle(el);
      const css = {};
      SEL_LOOK_CSS_KEYS.forEach((k) => {
        const v = cs[k];
        if (v && typeof v === 'string') css[k] = v;
      });
      /* tmwmxjhv8 虚影对齐用：源元素在屏幕上的左上角 */
      return { w: Math.round(r.width), h: Math.round(r.height),
        sx: Math.round((window.screenX || 0) + r.left), sy: Math.round((window.screenY || 0) + r.top),
        text: String(el.textContent || '').trim(), css: css };
    } catch (err) { return null; }
  }

  /* 一次拖拽最多往虚影里放几张卡（与 `main.js` 的 `GHOST_MAX_CARDS` 同一个上限）。 */
  const SEL_LOOK_MAX_CARDS = 8;

  /** 这一拖的**整组外观**（用户 2026-10-38 第二轮真机：「多选的时候只显示其中之一的虚影，这不对，
   *  要显示全部被选中节点的」）。
   *  · 单选 ⇒ 1 张卡、view 尺寸 = 那个节点的矩形（与改前逐项相同）；
   *  · 多选 / 大虚线框 ⇒ 每个被拖的节点各 1 张卡，**各自尺寸 + 纵向堆叠**，view 宽度取最宽那张。
   *  ⚠️ 为什么不按它们在画布上的相对布局排：那会得到一个可能比面板还大的外接框 ⇒
   *     主进程 `ghostRectFor` 找不到合规位置（它**不许盖住光标**）⇒ 虚影整个不显示
   *     （比"只显示一个"更糟）。父级明确允许"或整齐排列"⇒ 取堆叠。
   *  @returns {{w:number,h:number,cards:Array}|null} */
  function selDragLooks(ids) {
    const list = Array.isArray(ids) ? ids.slice(0, SEL_LOOK_MAX_CARDS) : [];
    const cards = [];
    list.forEach((id) => {
      const el = document.querySelector('jmnode[nodeid="' + id + '"]');
      const one = selDragLook(el);
      if (one) cards.push(one);
    });
    if (!cards.length) return null;
    if (cards.length === 1) {
      return { w: cards[0].w, h: cards[0].h,
        cards: [{ x: 0, y: 0, w: cards[0].w, h: cards[0].h, text: cards[0].text, css: cards[0].css }] };
    }
    const out = [];
    let w = 0, y = 0;
    cards.forEach((c) => {
      out.push({ x: 0, y: y, w: c.w, h: c.h, text: c.text, css: c.css });
      y += c.h + 4;
      if (c.w > w) w = c.w;
    });
    return { w: w, h: Math.max(1, y - 4), sx: cards[0] ? cards[0].sx : undefined, sy: cards[0] ? cards[0].sy : undefined, cards: out };
  }

  /** 偏移变化后的一次性重绘（推着走 / 恢复 / 落定**共用**这一份 —— 三处各写一遍必漂）。
   *  顺序照既有拖动模式那一段：先落 transform，再让虚线框与连线跟上。 */
  function refreshAfterOffsetChange() {
    applyTreeOffsets();
    /* 【tmwemsang】位置一变就让缩略图跟上：此前只有拖动路径（nudgeOffsetRoot 里的
     * queueMinimapSync）会同步，程序化设偏移（setTreeOffsets → 这里）不会 ⇒
     * 实测"移动节点后缩略图不动"（dxi = 0）。挂这一处即可同时覆盖两条路径（幂等、有重入闸）。 */
    try { if (MM.minimapSync) MM.minimapSync(); } catch (e) { /* 缩略图失败不影响画布 */ }
    syncTreeOutline();
    refreshSelectionOutline();
    const jm = state.jm;
    if (jm && jm.view && typeof jm.view.show_lines === 'function') {
      try { jm.view.show_lines(); } catch (err) { /* 忽略重画异常 */ }
    }
    syncFdBoxes();
    if (MM.minimapSync) MM.minimapSync();   /* 【tmwbiwxod】重排后推一次（唯一触发点） */
  }

  /** 把某个偏移根按**屏幕位移**推着走（拖动模式与"直接拖"共用这一份实现）。
   *  `base` = 起势那一刻的偏移（拖动模式叫 fdTreeDragStart.ox/oy）。 */
  function nudgeOffsetRoot(rootId, base, dxScreen, dyScreen) {
    if (!rootId) return null;
    const scale = fdView.s || 1;
    const o = treeOffsets[rootId] || (treeOffsets[rootId] = { x: 0, y: 0 });
    o.x = (base ? base.x : 0) + dxScreen / scale;
    /* 【tmwbu1rru ①】拖节点改的是偏移（不走 fdApplyView）⇒ 这里补一次小地图同步（rAF 合并）。 */
    queueMinimapSync();
    o.y = (base ? base.y : 0) + dyScreen / scale;
    refreshAfterOffsetChange();
    return o;
  }

  /** 恢复成拖拽前的偏移（取消 / 不生效时**必须**走它：拖拽中实时改过内存） */
  function restoreSelDragOffset(d) {
    const s = d && d.subject;
    if (!s || !s.offsetRoot) return false;
    const snap = d.snap || { had: false, x: 0, y: 0 };
    if (snap.had) treeOffsets[s.offsetRoot] = { x: snap.x, y: snap.y };
    else delete treeOffsets[s.offsetRoot];
    refreshAfterOffsetChange();
    return true;
  }

  /** 收掉一次进行中的直接拖（项目重建/切项目时用：否则主进程那边会跟着一个永不结束的拖拽，
   *  虚影要等 30s 兜底才收 ✗）。这里**不投喂**：中止不是"送进侧栏"。 */
  /* 【tmweupm0o · 二次】拖动节点期间**把选区虚线框收起来**（老板 2026-11-13：「已经在拖动节点的时候，
   * 就不需要那个虚线框了」）。这是 QA 推翻我那版之后补的第二条路径：第一条是"按下在节点上却起了框选
   * 橡皮筋"（72px 那种，已修在 mousedown 的 `onEmptyCanvas` 判据）；这一条是"先有选区、再拖节点"时
   * `#dsh-selection-outline` 还挂在画布上（实测 283px），视觉上仍是"拖着节点还带个虚线框"。
   * 只动**视觉开关**（`fdSelectionBoxVisible`）—— 选区数据一个字不改，松手后原样长回来。 */
  function hideSelOutlineForDrag() {
    if (!fdSelectionBoxVisible) return;
    fdSelectionBoxVisible = false;
    try { refreshSelectionOutline(); } catch (e) { /* 纯视觉：失败不阻断拖动 */ }
  }
  function restoreSelOutlineAfterDrag() {
    if (fdSelectionBoxVisible) return;
    fdSelectionBoxVisible = true;
    try { refreshSelectionOutline(); } catch (e) { /* 同上 */ }
  }

  function abortSelDrag(why) {
    const d = fdSelDrag;
    fdSelDrag = null;
    restoreSelOutlineAfterDrag();          // 【tmweupm0o】中止也要把虚线框长回来
    if (!d || !d.armed) return false;
    try {
      if (window.desktop && desktop.dsh && desktop.dsh.selDragEnd) desktop.dsh.selDragEnd({ x: d.x, y: d.y });
    } catch (e) { /* 中止路径不额外弹错：主进程有 30s 兜底 ✓ */ }
    if (MM.setStatus) MM.setStatus('拖动已中止（' + (why || '?') + '）', false);
    return true;
  }

  /** 起势（**过了 4px 阈值**才调）：快照偏移 + 上报起点 + 提示一次。
   *  为什么起点要等到这一刻才上报：主进程一见起点就起 40ms 轮询并**显示虚影** ——
   *  一次点击不该长出虚影，也不该让主进程为一个点击等 30s 兜底。 */
  function selDragArm(d, e) {
    d.armed = true;
    /* 【tmwn84kon】真的开始拖了 ⇒ 把指针捕获住：这样指针滑进侧栏 <webview> 之后，
     * 宿主页仍然收得到 mouseup ⇒ `selDragDrop` 会跑 ⇒ 主进程按 inFlow 矩形判命中并投喂。
     * 详情框那条路一直是这么做的（`app-detail-drag.js`）；画布节点这条路以前没有。 */
    try {
      if (fdSelPointerId !== null && document.documentElement.setPointerCapture) {
        document.documentElement.setPointerCapture(fdSelPointerId);
      }
    } catch (err) { /* 捕获失败回到旧行为（不影响拖动本身） */ }
    hideSelOutlineForDrag();            // 【tmweupm0o】真的开始拖了 ⇒ 选区虚线框收起（松手再长回来）
    e.preventDefault();                 // 从这一刻起才是"真的在拖"：吞掉文本选择等默认动作（M2）
    const s = d.subject;
    if (!s) return;
    // 快照：取消/不生效时必须逐项恢复（拖拽中实时改过内存里的 treeOffsets ✓）
    if (s.offsetRoot) {
      const cur = treeOffsets[s.offsetRoot];
      d.snap = cur ? { had: true, x: cur.x, y: cur.y } : { had: false, x: 0, y: 0 };
    }
    /* 「拖的那个东西长什么样」（2026-10-38）：**在起势这一拍现读**，随起点一起报给主进程。
     * 为什么不在 mousedown 读：那一刻 jsMind 还没把 `.selected` 加上去，读到的是"没选中"的样式
     * （用户拖动时看到的是选中样式）⇒ 虚影会比节点差一个底色，看起来就是"不像"。
     * ⚠️ 读的是**整组**（`s.ids`）而不是只读第一个：用户 2026-10-38 第二轮真机
     *   「多选的时候只显示其中之一的虚影，这不对，要显示全部被选中节点的」。 */
    try {
      s.look = selDragLooks(s.ids);
    } catch (err) { s.look = null; }
    /* 起点上报（M5）：第二个参数 = **拖的是什么**（虚影外观 + "能不能投给 DSH"都要它）。
     * `toDsh` 由 `canDropToDsh`（唯一判据）算出来 —— 主进程只照它办，不自己再判一次"几个才算多选"。 */
    try {
      if (window.desktop && desktop.dsh && desktop.dsh.selDragStart) {
        desktop.dsh.selDragStart(s.ids.slice(), {
          kind: s.kind, count: s.count, label: s.label, toDsh: canDropToDsh(s), look: s.look,
        });
      }
    } catch (err) {
      if (MM.setStatus) MM.setStatus('侧栏拖放：起点上报失败（' + ((err && err.message) || err) + '）', true);
    }
  }

  /** 一次直接拖的**落定**：只做播报与收尾（几何/偏移在 mousemove 与下面的分支里已处理完）。 */
  function settleSelDrag(d, why) {
    const s = d && d.subject;
    if (!s) return why;
    if (why === 'moved') {
      const label = s.label || ('(' + s.count + ' 个节点)');
      setStatus('已移动「' + label + '」（只改画布位置；保存时随 meta.themeOffsets / meta.nodeOffsets 落盘）');
    } else if (why === 'multi-on-map') {
      // 规格：多选松在导图页 = **什么都不发生**。这里只说一句"为什么不生效"，不动任何数据/布局。
      setStatus('多选（' + s.count + ' 个）只能拖到右侧 DSH 侧栏：松在导图页不改任何位置', false);
    } else if (why === 'cancel-on-dsh') {
      setStatus('这项不能拖给 DSH，已取消拖动', false);
    }
    return why;
  }

  /** 松手（真的拖过阈值才走到这里）：报终点给主进程 → 按**判定表**落定。
   *  判定表（用户 2026-10-31）：
   *    单一 / 大虚线框 + 导图页 ⇒ 移动位置（偏移已经在内存里，什么都不用做）；
   *    单一 / 大虚线框 + DSH    ⇒ 取消（**恢复偏移**、不投喂）；
   *    多选         + 导图页 ⇒ 什么都不发生；
   *    多选         + DSH    ⇒ 投喂（走同一条 sendNodesToSidebar ⇒ 文本只有一处实现 ✓）。
   *  ⚠️ 「能不能投」只有一个判据：`canDropToDsh`（M6）—— 下面两处投喂口都先过它。 */
  function selDragDrop(d, e) {
    const s = d.subject;
    const droppable = canDropToDsh(s);
    /* ★ D4：这一次松手之后浏览器会为**同一次手势**补发一次 click ⇒ 武装"吞一次"的闸。
     * 置位点只有这一处（= 只有 `armed` 的拖拽会置位）；清零点是下一次 mousedown 与吞掉那一次本身。 */
    fdSelDragClickSwallow = 1;
    fdSelDragClickCounts.armed++;
    const pnel = fdPanel();
    const pr = pnel ? pnel.getBoundingClientRect() : null;
    // 终点上报：主进程拿的是**屏幕坐标 + 原生侧栏真实几何**，比渲染层这份可信 ✓
    let verdictP = null;
    try {
      if (MM.requestSelDropVerdict) {
        fdSelDropCounts.verdicts++;
        verdictP = MM.requestSelDropVerdict({ x: e.clientX, y: e.clientY });
      }
    } catch (err) {
      if (MM.setStatus) MM.setStatus('侧栏拖放：终点判定失败（' + ((err && err.message) || err) + '）', true);
    }
    // ① 面板右缘 24px 兜底（既有手势，已验过 ✓ 保留）—— **只有可投的那批**才算投喂（M6）
    if (pr && droppable && s && s.ids.length && e.clientX >= pr.right - 24) {
      e.preventDefault();
      e.stopPropagation();                                   // 吞掉这次点击 ⇒ 不再额外弹详情 ✓
      feedSelDrop(s.ids);
      /* 【2026-11-02】单选/大虚线框现在也能投喂 ⇒ **投喂不等于移动**：把拖拽期间实时写下的偏移
       * 恢复成拖拽前的值（原来是"可投的那批"才不恢复，因为那时可投的只有多选、而多选不实时移动）。
       * 不恢复的后果实测到过：节点既被送进侧栏、又被挪了位置（域 30 G5-a 的 `Δ变=true`）。 */
      restoreSelDragOffset(d);
      settleSelDrag(d, 'edge');
      return;
    }
    // ② 回执驱动（主进程是权威判定）
    if (verdictP && s) {
      Promise.resolve(verdictP).then((v) => {
        const hit = !!(v && v.ok && v.hit);
        if (hit) {
          if (droppable) {
            feedSelDrop(s.ids);
            /* 【2026-11-02】投喂 ≠ 移动：单选/大虚线框拖到侧栏后，位置必须回到拖拽前。
             * 多选本来就不实时移动 ⇒ 这一步对它是空操作（同一处实现，不分叉）。 */
            restoreSelDragOffset(d);
            settleSelDrag(d, 'sidebar');
          }
          else { restoreSelDragOffset(d); settleSelDrag(d, 'cancel-on-dsh'); }   // 规格：取消 = 位置不变
          return;
        }
        /* ⚠️ ①-A：`already-ended` = 主进程**已经**把这次拖拽结束了（侧栏页那条路先到并已投喂）
         * ⇒ 这里**绝对不许再投**（否则同一次拖拽投两次 ✗）。它不属于"需要用户知道"的原因 ⇒ 静默。
         * 但"不可投的那批"若中途已实时移动过，位置照样要恢复（主进程那边不会替我们恢复视图）。 */
        if (v && v.reason === 'already-ended') {
          if (!droppable) restoreSelDragOffset(d);
          return;
        }
        if (droppable) settleSelDrag(d, 'multi-on-map');   // 多选 + 导图页 ⇒ 什么都不发生
        else settleSelDrag(d, 'moved');                    // 单一/大虚线框 + 导图页 ⇒ 移动位置
        // 只说**需要用户知道**的原因 ✓：point-not-over-sidebar = 在别处松手 ⇒ 正常操作，不该弹失败文案 ✗
        //（实测：这条正是被 P4 ② 对照组抓出来才收窄的 ✓ —— 对照组存在的意义 ✓）
        if (v && v.reason && v.reason !== 'point-not-over-sidebar' && v.reason !== 'no-active-drag') {
          MM.setStatus('没送进侧栏：' + v.reason + (v.reason === 'sidebar-closed' ? ' —— 先打开侧栏再拖 ✓' : ''), true);
        }
      }).catch(() => { /* 失败已在上面的状态栏里说过 ✗ */ });
      return;
    }
    // ③ 没有回执（纯浏览器里跑）⇒ 按"松在导图页"落定
    settleSelDrag(d, droppable ? 'multi-on-map' : 'moved');
  }

  /** 视口交互：滚轮缩放（指针锚点）+ 中键平移（无界）+ 拖动模式左键平移 +
   *  吸收残留滚动。全局只绑一次，每次操作都通过 state.jm / fdPanel() 取当前实例，
   *  避免重复建图时重复注册。 */
  function bindViewportControls() {
    if (fdViewportBound) return;
    fdViewportBound = true;
    /* ⚠️【2026-11-07 · qa 报的 P0】双击复位那条监听写在**函数体**里，却用了 `cont` ——
     *  而 `cont` 原本只在下面那个 wheel 回调内部 `const` 声明（出回调即未定义）
     *  ⇒ `bindViewportControls()` 一执行就抛 `cont is not defined` ⇒ 整个视图绑定链断掉，
     *  真帧表现是「打开失败: cont is not defined」，连带 zoom/缩放全废（scaledCount=0）。
     *  修法：容器在**函数级**取一次（用 `contEl` 这个名字，避免和回调里那次实时取值混淆）；
     *  取不到就整段不绑（没有容器时绑出来的监听全是空转）。 */
    const contEl = document.getElementById('mindmap-container');
    if (!contEl) return;

    document.addEventListener('wheel', (e) => {
      const cont = document.getElementById('mindmap-container');
      if (!cont || !cont.contains(e.target)) return;
      const route = MM.wheelRouteOf ? MM.wheelRouteOf({ ctrlKey: e.ctrlKey || e.metaKey, deltaY: e.deltaY, target: e.target, container: cont }) : 'zoom';
      if (route === 'scroll') return;           // 块内还能滚 ⇒ 交给浏览器默认（不 preventDefault）
      if (route === 'swallow') {                // 块内已到边 ⇒ 吞掉，不穿透成缩放
        e.preventDefault(); e.stopPropagation(); return;
      }
      if (e.target.closest && e.target.closest('.float-detail')) return; // 详情框内滚轮归详情框
      /* 【2026-11-05 · 图形档缩放复活】这一条是**捕获阶段**的监听，且下面会 preventDefault + stopPropagation。
       * 后果（实测，不是推测）：图形档画布宿主 `#diagram-host` 是 `#mindmap-container` 的子元素
       * （`renderer/index.html:212/235`）⇒ 轮子先被这里吞掉，`renderer/app-core.js:2140` 那条
       * 「Ctrl/⌘+滚轮 ⇒ diagramZoomAt」**永远收不到**。
       * 症状：页脚两颗缩放按钮删掉之后，图形档**一个缩放入口都没有**（冒烟 59 己⑦ 读数 s=1）。
       * 口径：图形档开着时这里**只看不管**（不吞、也不缩放树）—— 缩放任交图形档自己那一套；
       * 判据用 `MM.diagramActive()`（唯一读数，`renderer/app-core.js:2535`），不另造状态。 */
      if (MM.diagramActive && MM.diagramActive()) return;
      e.preventDefault();
      e.stopPropagation();
      /* 【tmwloz0n6】锚点用**变换层**的 rect 换算（原来用外层容器 ⇒ 常量偏移 ⇒ 缩放时走位） */
      const cr = anchorRefRect() || cont.getBoundingClientRect();
      const px = e.clientX - cr.left, py = e.clientY - cr.top;
      // 步长 0.1（与 jsMind 语义一致），但锚点/位置全由统一 transform 承担
      const target = MM.viewBounds ? MM.viewBounds.clampScale(fdView.s + (e.deltaY < 0 ? 0.1 : -0.1)) : Math.max(0.1, Math.min(4, fdView.s + (e.deltaY < 0 ? 0.1 : -0.1)));
      zoomViewAt(px, py, target / fdView.s, 0.1, 4);
      positionFloatDetail();
    }, { capture: true, passive: false });

    /* 【tmw58opkh】双击空白处 = 复位：scale 回 1、根居中。
     * 只认"空白"：点到节点 / 块 / 详情框都不算（那些有各自的双击语义）。 */
    contEl.addEventListener('dblclick', (e) => {
      const t = e.target;
      if (t && t.closest && (t.closest('jmnode') || t.closest('.mm-embed-block') || t.closest('.float-detail'))) return;
      if (MM.diagramActive && MM.diagramActive()) return;   // 图形档有自己的复位
      if (typeof setViewScale === 'function') setViewScale(1);
      centerOnRoot();
    });

    /* 鼠标**直接拖**（P4 起；2026-10-33 批3 扩成"任何节点都能拖 + 大虚线框也能拖 + 4px 阈值"）。
     * 三个捕获监听，**不阻断**其它行为 ✓：
     *  · 只有按下点落在**当前选区里的节点** / **任何一个节点** / **大虚线框矩形内** 才算起点 ✓
     *    （按在别处/空白 ⇒ 与原来一模一样 ✓）；
     *  · ⚠️ **mousedown 时绝不 preventDefault**（M2）：那会弄死 jsMind 自己的选中/点击
     *    （用户点一下节点该弹详情 ⇒ 那条路必须留着）。过了 4px 阈值才算"真的在拖"，那时才吞默认动作；
     *  · 松手点落在面板右缘 24px 内 ⇒ 投喂（**只有多选**才允许，见 canDropToDsh）；
     *  · 不搞拖动模式：那条路径是"移动树的位置"（fdDragMode）✓ 两者互不干扰 ✓ 用户明确要求分开 ✓ */
    document.addEventListener('pointerdown', (e) => {
      /* 【tmwn84kon】只记 pointerId，不在这里捕获（捕获放到过了阈值那一刻 —— 见 selDragArm）。
       * 条件与下面 mousedown 逐条一致 ⇒ 正常点击/划选/块拖动都不受影响。 */
      fdSelPointerId = null;
      try {
        if (e.button !== 0 || e.altKey || fdDragMode) return;
        const cont = document.getElementById('mindmap-container');
        if (!cont || !cont.contains(e.target)) return;
        if (e.target.closest && (e.target.closest('.float-detail') || e.target.closest('#mm-node-toolbar'))) return;
        if (MM.fdIsSatelliteTarget && MM.fdIsSatelliteTarget(e.target)) return;
        if (MM.embedPressOwnsGesture && MM.embedPressOwnsGesture(e.target)) return;
        const nodeEl = e.target.closest && e.target.closest('jmnode[nodeid]');
        const subject = selDragSubjectAt(e.clientX, e.clientY, nodeEl);
        if (!subject) return;
        fdSelPointerId = (e.pointerId === undefined) ? null : e.pointerId;
      } catch (err) { fdSelPointerId = null; }
    }, true);

    document.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || fdDragMode) {
        /* 别的键/拖动模式也要清一次：拖拽手势补发的那次 click 可能压根不会来（松在原生视图上），
         * 不清就会把**下一次**真实点击吃掉（那是比 D4 更糟的缺陷）。 */
        fdSelDragClickSwallow = 0;
        return;
      }
      fdSelDragClickSwallow = 0;     // 任何一次新按下 ⇒ 上一次的"要吞"作废（一次性语义，见声明处③）
      /* 【tmwca4oy6】**按住 Alt 的按下 = 划选文字，不是拖节点**（"不破拖拽"的放开方式）。
       * 只看 `e.altKey`：为真就**不挂拖拽**、也不 preventDefault ⇒ 浏览器自己做选区；
       * 不按 Alt 时这一行什么都不做 ⇒ 默认拖拽手感与从前逐字节一致。 */
      if (e.altKey) return;
      const cont = document.getElementById('mindmap-container');
      if (!cont || !cont.contains(e.target)) return;
      if ((e.target.closest && (e.target.closest('.float-detail') || e.target.closest('#mm-node-toolbar')))
        || (MM.fdIsSatelliteTarget && MM.fdIsSatelliteTarget(e.target))) return;
      /* 【2026-11-24 块本体拖动】按在**块的空白处 / 块的改尺寸把手**上 ⇒ 这次按下属于块的手势
       * （`renderer/embed-block.js` 的 `MM.embedPressOwnsGesture`），这里**不**挂"拖节点"：
       * 两边推的是**同一份**树偏移（块 = 宿主节点的视觉替身）⇒ 都接管就是双倍位移。
       * ⚠️ 摘要文字与「展开」按钮**不**接管（判据在 embed-block 那一处，与"点块本体"的排除项同源）：
       *    按在它们上面仍旧是原来的行为（拖节点）—— 一行都没变。
       * ⚠️ 这里只 `return`（不 `preventDefault`）：块的 mousedown 走自己的监听器，
       *    点击语义（开详情 / 选中 / 展开）一个字节不动。 */
      if (MM.embedPressOwnsGesture && MM.embedPressOwnsGesture(e.target)) return;
      const nodeEl = e.target.closest && e.target.closest('jmnode[nodeid]');
      // M1：多选里任一节点 / 单选（不在选区里也行）；M4：大虚线框内（非节点上）
      const subject = selDragSubjectAt(e.clientX, e.clientY, nodeEl);
      if (!subject) return;
      /* 只记起点，**不 preventDefault、不上报起点**：是不是一次真的拖动，要等过了 4px 才知道
       * （否则"点一下 = 移动 0px + 一次保存"✗，而且主进程会为一个点击起一条拖拽）。 */
      resetSelDropFed();   // tmwnfbux5：新一次拖拽 ⇒ 投喂闸复位
    fdSelDrag = {
        x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
        armed: false, subject: subject, snap: null, pendingClear: false
      };
    }, true);
    document.addEventListener('mousemove', (e) => {
      const d = fdSelDrag;
      if (!d) return;
      d.x = e.clientX; d.y = e.clientY;
      if (!d.armed) {
        // M2：**过阈值才算真的在拖**（阈值以下既不动位置、也不起主进程拖拽 ⇒ 点击照常）
        if (Math.abs(e.clientX - d.x0) < SEL_DRAG_THRESHOLD_PX
          && Math.abs(e.clientY - d.y0) < SEL_DRAG_THRESHOLD_PX) return;
        selDragArm(d, e);
        return;                       // 这一拍只起势（位置从下一拍跟上，避免抖动）
      }
      e.preventDefault();             // 真的在拖了：吞掉文本选择等默认动作
      const s = d.subject;
      if (!s || s.kind === 'multi' || !s.offsetRoot) return;   // 多选：**不实时移动**（只显示虚影）
      nudgeOffsetRoot(s.offsetRoot, { x: d.snap ? d.snap.x : 0, y: d.snap ? d.snap.y : 0 },
        e.clientX - d.x0, e.clientY - d.y0);
    }, true);
    document.addEventListener('mouseup', (e) => {
      const d = fdSelDrag;
      if (!d) return;
      fdSelDrag = null;
      if (!d.armed) {
        /* 没过阈值 = 一次普通点击 ⇒ 行为与从前逐项相同。
         * M3：唯一差别 —— "点框外清选区"从 mousedown 挪到**这里**（那时还不知道是点击还是拖拽；
         * 在 mousedown 就清会把"正要拖的那批"提前弄没 ✗）。
         * ⚠️ 只认**落点就在按下点附近**的那一次松手：`!armed` 的松手若发生在远处，它不可能是
         *    "这一按"的释放（迟到的 mouseup / 别的窗口传来的一次松手）⇒ 拿它清选区就是误伤。
         *    本批实测的后果：按在大虚线框里那一格永远拖不动 —— 选区被清空、框当场消失 ✗。 */
        const near = Math.abs(e.clientX - d.x0) <= SEL_DRAG_THRESHOLD_PX * 2
          && Math.abs(e.clientY - d.y0) <= SEL_DRAG_THRESHOLD_PX * 2;
        if (d.pendingClear && near) clearSelection();
        return;
      }
      selDragDrop(d, e);
      restoreSelOutlineAfterDrag();     // 【tmweupm0o】松手 ⇒ 选区虚线框长回来（拖拽期间它被收起）
    }, true);

    /* ★ D4 闸：拖拽手势的**补发 click** 在这里被吞掉（捕获阶段 ⇒ 早于 `app-detail-content.js`
     * 那条容器 click 处理器，于是 `noteNodeClick` 一次都不会被调到）。
     * 为什么必须在这个阶段、这个位置：那条"点击 → 开详情"的处理器绑在 `#mindmap-container` 上，
     * 冒泡阶段跑 ⇒ 在 `document` 的捕获阶段 stopPropagation 就已经把它挡在门外了。
     * 吞的条件只有一条：上一次松手是 **armed 的拖拽**（`fdSelDragClickSwallow`，一次性）。
     * ⇒ 不拖动而单击的那条路**一个字节都不受影响**（域 30 的 D4 对照组守着）。 */
    document.addEventListener('click', (e) => {
      if (!fdSelDragClickSwallow) return;   // 不是拖拽手势补发的 click ⇒ 一切照旧
      fdSelDragClickSwallow = 0;      // 只吞一次（补发的 click 只有一次）
      fdSelDragClickCounts.swallowed++;
      e.preventDefault();
      e.stopPropagation();
      /* 不静默：这是**修法的证据**，也是"到底有没有人把它当点击"的现场读数。
       * 只打一行，不带任何用户可见文案（用户不该看到这条）。 */
      try {
        console.log('[sel-drag] 吞掉拖拽手势补发的那一次 click（target='
          + String((e.target && (e.target.tagName || e.target.nodeName)) || '?') + '）'
          + ' ⇒ 详情框不会被这次松手打开');
      } catch (err) { /* ignore */ }
    }, true);

    /* ⑥ Ctrl/Cmd+点击节点 = 加选/减选。**必须在捕获阶段**：
     * jsMind 对节点（尤其**根节点**）的 mousedown 会 stopPropagation ✗ ⇒ 冒泡阶段收不到，
     * 表现为"Ctrl 点根节点没反应"（实测踩到 ✓）。捕获阶段先于 jsMind ✓ */
    /* 【tmwksdzq7】右键在画布节点上**只出菜单**，不许被 jsMind 当左键（选中/进入编辑/开始拖拽）。
     * 捕获阶段拦住 jmnode 上的右键 mousedown 并阻止冒泡：jsMind 收不到 ⇒ 不会选中；contextmenu 照常。 */
    document.addEventListener('mousedown', (e) => {
      if (e.button === 2 && e.target && e.target.closest && e.target.closest('jmnode[nodeid]')) {
        e.stopPropagation();
      }
    }, true);
    document.addEventListener('mousedown', (e) => {
      const additive = !!(e.ctrlKey || e.metaKey);
      if (!additive || e.button !== 0 || fdDragMode) return;
      const cont = document.getElementById('mindmap-container');
      if (!cont || !cont.contains(e.target)) return;
      if ((e.target.closest && (e.target.closest('.float-detail') || e.target.closest('#mm-node-toolbar')))
        || (MM.fdIsSatelliteTarget && MM.fdIsSatelliteTarget(e.target))) return;
      const nodeEl = e.target.closest && e.target.closest('jmnode[nodeid]');
      if (!nodeEl) return;
      e.preventDefault();
      e.stopPropagation();
      if (MM.toggleNodeSelection) MM.toggleNodeSelection(nodeEl.getAttribute('nodeid'));
    }, true);

    document.addEventListener('mousedown', (e) => {
      const cont = document.getElementById('mindmap-container');
      if (!cont || !cont.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.float-detail')) return;
      // 卫星浮层同样不算"点框外" —— 否则点一下圆钮会顺手把选区清掉 ✗（圆钮原先在框里，靠上面那条挡住）
      if (MM.fdIsSatelliteTarget && MM.fdIsSatelliteTarget(e.target)) return;
      // ⑥ 多选：Ctrl（或 Mac 的 Cmd）按住时——**加选**语义（用户反馈⑥）：
      //   · Ctrl+点击节点 ⇒ 捕获阶段已处理（见上）✓；
      //   · Ctrl+框选 ⇒ 在**已有选区**上继续加（普通框选是"重新选"）。
      const additive = !!(e.ctrlKey || e.metaKey);
      // 框选：主界面空白处左键按下 = 开始框选（节点上按下不算——那是选中/详情）。
      // 已有选区时点击**框外**（空白或节点）→ 先清除选区再按普通逻辑走（加选时**不清** ✓）。
      /* 【tmweupm0o 二次修复 · QA 真机推翻我那版】病根在**下面这个条件**：
       * 旧的末尾那句 `e.target.closest('jmnodes, canvas.jsmind')` —— `jmnode` 就是 `jmnodes` 的**子元素**，
       * 于是"在节点上按下"也命中 ⇒ **普通模式里拖一个节点**就起了框选橡皮筋，画出一个 72px 的虚线框
       * （QA 在 f4fa872 / 学习链路-7书 561 节点上实测：拖动节点时 dashed 元素 **1 个、宽 72px**）。
       * 上一轮我只改了拖动模式那条路径（`setDragMode`），**没覆盖"鼠标直接拖节点"这条真实路径**——这正是被推翻的原因。
       * 现在改成**只认背景本身**：目标必须是 `JMNODES`/`CANVAS` 容器元素，且不在任何节点/展开钮里。 */
      const onEmptyCanvas = (() => {
        const t = e.target;
        if (!t || !t.tagName) return false;
        if (t.closest && t.closest('jmnode, jmexpander')) return false;     // 节点/展开钮上按下 ≠ 空白
        if (t.tagName === 'JMNODES' || t.tagName === 'CANVAS') return true;  // 容器本身
        return !!(t.closest && t.closest('canvas.jsmind'));
      })();
      if (e.button === 0 && !fdDragMode && (!fdSelection.length || additive) && onEmptyCanvas) {
        const pt = panelPoint(e.clientX, e.clientY);
        fdRubber = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
        fdRubberAdditive = additive;
        // ⚠️ 并集的**基**必须是"原始命中共"（fdSelectionRaw），不是裁剪后的 fdSelection：
        //    裁剪（同父/父冗余）是给树操作定义的口径 ⇒ 用它当基会把用户明明框住的节点**悄悄丢掉** ✗
        //    （实测：加选一次，选区从 2 个变 1 个 ✓ 这条是断言抓出来的真缺陷）
        fdRubberBase = additive ? fdSelectionRaw.slice() : [];
        const el = ensureRubberEl();
        el.style.display = 'block';
        e.preventDefault();
        return;
      }
      if (e.button === 0 && fdSelection.length && !fdDragMode && !additive) {
        // 点击框外（空白/其他节点）→ 清除选区（点击框内节点不清，供右键菜单用）
        const inside = fdSelection.some((id) => {
          const n = document.querySelector('jmnode[nodeid="' + id + '"]');
          return n && n.contains(e.target);
        });
        /* M3：这一下**可能是个拖拽**（fdSelDrag 已挂 = 按在节点上或按在大虚线框里）⇒ 先别清。
         * 在按下就清会把"正要拖的那批"提前弄没（从大虚线框边缘按下去就判成点框外 ✗）。
         * 真是一次点击的话，mouseup 那边会补上清除（`pendingClear`）⇒ 行为与从前逐项相同 ✓ */
        if (!inside) {
          if (fdSelDrag) fdSelDrag.pendingClear = true;
          else clearSelection();
        }
      }
      // 拖动模式：左键按住 = 拖动目标树（有 fdDragTreeRoot 时）或平移画布（兜底）。
      // preventDefault+stopPropagation 阻止 jsMind select / 后续 click，
      // 纯视图工具语义；Esc 退出后恢复正常点击
      if (e.button === 0 && fdDragMode) {
        e.preventDefault();
        e.stopPropagation();
        const panel = fdPanel();
        if (fdDragTreeRoot) {
          if (fdDragKind === 'reorder') {
            // 【R2 期 3 · e】同级重排：按在锁定的那个节点上才开始（按别处什么都不做 —— 与"拖动此子树"
            // 只认目标子树同一条纪律）；拖动期间**一个偏移桶都不写**，只有副本跟指针走。
            const hitEl = e.target && e.target.closest && e.target.closest('jmnode[nodeid]');
            const hitId = hitEl ? hitEl.getAttribute('nodeid') : null;
            if (hitId === fdDragTreeRoot) reorderBegin(e.clientX, e.clientY);
          } else if (fdDragKind === 'reparent') {
            // 【R2 期 4 · f】重挂父：同一条纪律（按在锁定的节点上才开始）；副本跟指针走，
            // 松手把 (id, 压着的节点) 交给写通道 —— 拖动期间不写盘、不动内存树。
            const hitEl = e.target && e.target.closest && e.target.closest('jmnode[nodeid]');
            const hitId = hitEl ? hitEl.getAttribute('nodeid') : null;
            if (hitId === fdDragTreeRoot) reparentBegin(e.clientX, e.clientY);
          } else {
            const o = treeOffsets[fdDragTreeRoot] || (treeOffsets[fdDragTreeRoot] = { x: 0, y: 0 });
            fdTreeDragStart = { x: e.clientX, y: e.clientY, ox: o.x, oy: o.y };
          }
        } else {
          fdDragModePan = { x: e.clientX, y: e.clientY, px: fdView.x, py: fdView.y };
        }
        if (panel) panel.style.cursor = 'grabbing';
        document.body.classList.add('mm-dragging'); // CSS: 全画布 cursor:grabbing
        return;
      }
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      const panel = fdPanel();
      fdPanning = { x: e.clientX, y: e.clientY, px: fdView.x, py: fdView.y };
      panGestureMark(600);   /* 【tmwnfc3z7】中键平移开始 ⇒ 挂起布局漂移检查 */
      if (panel) panel.style.cursor = 'grabbing';
      document.body.classList.add('panning');
    }, true);

    document.addEventListener('mousemove', (e) => {
      // 框选拖拽：橡皮筋实时跟随 + **实时命中预览**（业界 realtime:true 口径）：
      // 拖动过程中即时计算当前会命中的节点并临时加虚线视觉，松手才真正落选。
      if (fdRubber) {
        e.preventDefault();
        const pt = panelPoint(e.clientX, e.clientY);
        fdRubber.x1 = pt.x; fdRubber.y1 = pt.y;
        const el = ensureRubberEl();
        if (el) {
          const x = Math.min(fdRubber.x0, fdRubber.x1);
          const y = Math.min(fdRubber.y0, fdRubber.y1);
          el.style.left = x + 'px';
          el.style.top = y + 'px';
          el.style.width = Math.abs(fdRubber.x1 - fdRubber.x0) + 'px';
          el.style.height = Math.abs(fdRubber.y1 - fdRubber.y0) + 'px';
        }
        previewRubberHits();
        return;
      }
      if (fdTreeDragStart) {
        e.preventDefault();
        // 偏移推进的**唯一实现** = nudgeOffsetRoot（"直接拖"那条路用的是同一个 —— 两处各写一遍必漂）
        nudgeOffsetRoot(fdDragTreeRoot, { x: fdTreeDragStart.ox, y: fdTreeDragStart.oy },
          e.clientX - fdTreeDragStart.x, e.clientY - fdTreeDragStart.y);
        return;
      }
      if (fdReorderStart) {              // 【R2 期 3 · e】同级重排：副本跟指针 + 落位预览
        e.preventDefault();
        reorderUpdate(e.clientX, e.clientY);
        return;
      }
      if (fdReparentStart) {             // 【R2 期 4 · f】重挂父：副本跟指针 + 落点（压着的节点）
        e.preventDefault();
        reparentUpdate(e.clientX, e.clientY);
        return;
      }
      if (fdDragModePan) {
        e.preventDefault();
        fdView.x = fdDragModePan.px + (e.clientX - fdDragModePan.x);
        fdView.y = fdDragModePan.py + (e.clientY - fdDragModePan.y);
        fdApplyView();
        syncFdBoxes();
        return;
      }
      if (!fdPanning) return;
      e.preventDefault();
      panGestureMark(400);   /* 【tmwnfc3z7】平移进行中：一直挂着 */
        fdView.x = fdPanning.px + (e.clientX - fdPanning.x);
        fdView.y = fdPanning.py + (e.clientY - fdPanning.y);
      fdApplyView();
      syncFdBoxes();
    });

    document.addEventListener('mouseup', (e) => {
      /* 【视图态旁路·卡 tmw386o43】任何一次拖动都在这里收尾（拖动树 / 拖动子树 / 平移），
       * 而"拖动位置不是编辑，但必须被记住" ⇒ 松手后尾随落一次旁路。
       * 去抖与"内容没变就不写"都在 `scheduleViewStateSave` 里 ⇒ 这里的代价≈0（普通点击也只排一个定时器）。 */
      if (MM.scheduleViewStateSave) MM.scheduleViewStateSave();
      // 【R2 期 3 · e】同级重排：**松手才写盘**（拖动期间盘上零写入由构造保证 —— 这一档
      // 一个偏移桶都不写、序列化文本也一个字不变）。写盘只经 MMApp.reorderNodeChild → CLI move。
      if (fdReorderStart) {
        e.preventDefault();
        const r = reorderEnd();
        if (!r.ok) {
          setStatus('没有重排：' + r.reason, true);          // 不静默 ✗
        } else {
          const p = (window.MMApp && window.MMApp.reorderNodeChild)
            ? window.MMApp.reorderNodeChild(r.id, r.parent, r.index) : null;
          if (!p) { /* 已删红字（tmwcwt6vv） */; }
          else {
            Promise.resolve(p).then((res) => {
              if (res && res.ok) {
                setStatus('已把「' + (res.topic || r.id) + '」移到第 ' + (r.index + 1) + ' 位（盘上顺序已更新）');
              } else {
                setStatus('重排没生效：' + ((res && res.text) || '未知原因'), true);
              }
            }).catch((err) => setStatus('重排失败：' + ((err && err.message) || err), true));
          }
        }
        document.body.classList.remove('mm-dragging');
        const pnl = fdPanel();
        if (pnl) pnl.style.cursor = fdDragMode ? 'grab' : '';
        return;
      }
      // 【R2 期 4 · f】重挂父：**松手才进入三道闸**（拖动期间盘上零写入由构造保证 —— 这一档
      // 一个偏移桶都不写、序列化文本也一个字不变）。写盘只经 MMApp.reparentNode →
      // 落位预览（演练副本）→ 确认 → IPC → CLI apply（--dry-run 预检 + move op 唯一实现）→ 回读重建。
      if (fdReparentStart) {
        e.preventDefault();
        const rr = reparentEnd();
        if (!rr.ok) {
          setStatus('没有重挂：' + rr.reason, true);          // 不静默 ✗
        } else {
          const p = (window.MMApp && window.MMApp.reparentNode)
            ? window.MMApp.reparentNode(rr.id, rr.parent) : null;
          if (!p) { /* 已删红字（tmwcwt6vv） */; }
          else {
            Promise.resolve(p).then((res) => {
              if (res && res.ok) {
                setStatus('已把「' + (res.topic || rr.id) + '」挂到新的父节点下（盘上父子关系已更新）');
              } else {
                setStatus('重挂没生效：' + ((res && res.text) || '未知原因'), true);
              }
            }).catch((err) => setStatus('重挂失败：' + ((err && err.message) || err), true));
          }
        }
        document.body.classList.remove('mm-dragging');
        const pnlR = fdPanel();
        if (pnlR) pnlR.style.cursor = fdDragMode ? 'grab' : '';
        return;
      }
      // 框选收尾：中心点/过半面积命中的可见节点入选（与预览同口径）
      if (fdRubber) {
        const band = rubberBand();
        const additive = fdRubberAdditive;
        const base = fdRubberBase || [];
        fdRubber = null; fdRubberAdditive = false; fdRubberBase = null;
        const el = ensureRubberEl();
        if (el) el.style.display = 'none';
        clearRubberPreview();
        // 太小的拖拽（<8px）视为误触/点击 → 清选区不框（加选时不清：那会把人已有的选区弄没 ✗）
        if (!band || band.x1 - band.x0 < 8 || band.y1 - band.y0 < 8) { if (!additive) clearSelection(); return; }
        const hit = visibleNodeRects()
          .filter((r) => nodeSelectedBy(r, band))
          .map((r) => r.id);
        // Ctrl+框选 = **加选**（用户反馈⑥）：在原选区基础上并集，而不是替换 ✓
        const merged = additive ? Array.from(new Set(base.concat(hit))) : hit;
        const res = applySelection(merged, merged);
        if (!merged.length) setStatus('框选为空');
        else if (res.dropped > 0) {
          setStatus('已框选 ' + res.kept + ' 个节点' + (additive ? '（加选，共 ' + res.kept + '）' : '')
            + '（另有 ' + res.dropped + ' 个跨父/已被包含的节点被过滤；右键框内可拖动/收起/展开）');
        } else {
          setStatus('已框选 ' + res.kept + ' 个节点' + (additive ? '（加选）' : '') + '（右键框内可拖动/收起/展开）');
        }
        return;
      }
      if (fdTreeDragStart) {
        fdTreeDragStart = null;
        // ⑨「拖进侧栏」：**在面板最右侧松手** = 把这棵树交给右侧 DSH 侧栏 ✓。
        // 为什么是"最右侧"而不是"真落在侧栏上"：侧栏是主进程的**原生 WebContentsView**，
        // 指针一进去渲染层就收不到事件（连 mouseup 都收不到 ⇒ 拖动会卡住 ✗）⇒ 跨视图协调得由主进程做
        // （下一步再做）。取"距面板右缘 ≤ 24px 松手"是**渲染层自己就能判定**的边界手势 ✓
        const pnl9 = fdPanel();
        const pr9 = pnl9 ? pnl9.getBoundingClientRect() : null;
        if (pr9 && e && e.clientX >= pr9.right - 24 && fdDragTreeRoot && MM.sendNodesToSidebar) {
          MM.sendNodesToSidebar([fdDragTreeRoot]);
          if (pnl9 && fdDragMode) pnl9.style.cursor = 'grab';
          document.body.classList.remove('mm-dragging');
          return;
        }
        const panel = fdPanel();
        if (panel && fdDragMode) panel.style.cursor = 'grab'; // 拖完回到可拖动光标
        document.body.classList.remove('mm-dragging');
        /* 【tmwdqvcgo · 05-12】松手后再贴一次树偏移（**幂等**）。
         * 拖动期间只在 `mousemove` 里推（nudgeOffsetRoot → refreshAfterOffsetChange）；
         * 松手这一拍若别处清了 offset（取消/收尾/投递），就没人再贴回去 ——
         * 现象正是 `jmexpander` 与 `jmnode` **一起**丢掉 `translate()`，域 05-12 的断言因此必红。
         * 没有偏移时 applyTreeOffsets() 只是把 transform 清成 ''（空跑，零成本）。 */
        applyTreeOffsets();
        return;
      }
      if (fdDragModePan) {
        fdDragModePan = null;
        const panel = fdPanel();
        if (panel && fdDragMode) panel.style.cursor = 'grab'; // 拖完回到可拖动光标
        document.body.classList.remove('mm-dragging');
        return;
      }
      if (!fdPanning) return;
      fdPanning = null;
      panGestureMark(300);   /* 【tmwnfc3z7】松手后 300ms 内也不补纠偏 */
      const panel = fdPanel();
      if (panel) panel.style.cursor = '';
      document.body.classList.remove('panning');
    });

    // Esc 退出拖动模式（capture + stopImmediatePropagation，优先于命令面板/审计的 Esc）
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && fdDragMode) {
        e.preventDefault();
        e.stopImmediatePropagation();
        clearReorderArtifacts();     // 重排档：连副本/落位线一起收掉（退出拖动模式即取消这次拖动）
        setDragMode(false);
      }
    }, true);

    // 拖动模式下左键点击节点/空白不产生 jsMind 选中与详情副作用（纯平移工具）。
    // 精确限定目标为导图节点层，不误伤菜单/面板/详情框内的点击。
    document.addEventListener('click', (e) => {
      if (!fdDragMode) return;
      const t = e.target;
      if (!t) return;
      if (t.closest && t.closest('.float-detail, #ctx-menu, #palette, #audit-panel, .overlay, .lightbox')) return;
      if (t.tagName === 'JMNODES' || t.tagName === 'JMNODE' || t.tagName === 'CANVAS'
        || (t.closest && t.closest('jmnodes, jmnode, canvas.jsmind'))) {
        e.stopPropagation();
      }
    }, true);

    // jsMind 内部动作残留的滚动一律归零（平移只由 transform 负责）
    document.addEventListener('scroll', () => {
      neutralizeScroll();
      if (!fdDrag && !fdResize) syncFdBoxes();
    }, true);
  }

  /** 用平移把**某个节点**摆到面板正中（先应用当前缩放/平移，再据真实矩形测量）。
   *
   * 这是本工程**唯一**一处"把某个节点摆进视口"的实现（`R7-0` 起把原先只认 `'root'` 的那一版
   * 节点级化）：点站内链接跳到目标节点、以及打开项目时把根摆正，都走它 —— 别在调用点各算一套
   * 平移（同一件事两处表达 ⇒ 必然漂，本工程反复治过的病）。
   *
   * @param {string} id 节点 id（`'root'` 就是原来的行为）
   * @param {{always?:boolean}} [opts] `always:true` ⇒ **无条件**摆到正中（打开项目/还原视图用，
   *   与改动前逐字节相同）；默认 `false` ⇒ 目标**已完整落在面板内**时**不动视野**
   *   （点链接跳到眼前这个节点时，不该把整张图挪一下 —— 那是用户没要求的副作用 ✗）。
   * @returns {boolean} 真的发生了平移 ⇒ true；没动（已可见 / 找不到节点或面板）⇒ false
   */
  function centerOnNode(id, opts) {
    if (!state.jm || !id) return false;
    neutralizeScroll();
    fdApplyView(); // 先让当前 fdView（含最新 s）落到 DOM，否则测量的是旧缩放下的矩形
    const p = fdPanel();
    if (!p) return false;
    const pr = p.getBoundingClientRect();
    /* 【F-032】按 **id** 取边框（挂载/未挂载同源），而不是"先查元素、查不到就放弃"：
     * 视口裁剪把视口外的节点摘掉之后，"把某个节点摆进视口"这件事（站内链接跳转、搜索定位、
     * AI 落盘后定位、详情框锚定）**必须照旧成立** —— 否则 5429 节点的图里绝大多数节点都点不过去。
     * 逻辑坐标 → 屏幕：屏幕 = 面板左上 + fdView + 逻辑 × s（与 `panelPoint` 的逆变换同一套）。 */
    const br = borderRectOfId(id);
    if (!br) return false;
    const sc = fdView.s || 1;
    const left = pr.left + fdView.x + br.left * sc;
    const top = pr.top + fdView.y + br.top * sc;
    /* 盒子宽高：**两条来源都必须给**，但这里再做一次"缺了就从边上算"的兜底 ——
     * 少这个兜底，缺 `w` 的来源会让 `w = NaN` 一路把 pan 变成 NaN（见 `nodeBorderRect` 的注释）。 */
    const bw = (typeof br.w === 'number' && isFinite(br.w)) ? br.w
      : ((isFinite(br.right) && isFinite(br.left)) ? br.right - br.left : 0);
    const bh = (typeof br.h === 'number' && isFinite(br.h)) ? br.h
      : ((isFinite(br.bottom) && isFinite(br.top)) ? br.bottom - br.top : 0);
    const w = bw * sc, h = bh * sc;
    if (!(w > 0) || !(h > 0)) return false;      // 折叠/未渲染的节点：几何是 0×0，挪了也没用
    const inside = left >= pr.left && top >= pr.top && left + w <= pr.right && top + h <= pr.bottom;
    if (inside && !(opts && opts.always)) return false;   // 已经完整看得见 ⇒ 不动视野（见 @param）
    /* 折叠分支里的节点**不该**被"摆进视口"（旧实现靠 `display:none ⇒ 0×0` 天然挡住这一档，
     * 而现在宽度来自缓存、不会是 0）⇒ 这里显式补一次可见性判定，语义与从前逐项相同。 */
    const jm = state.jm;
    const node = MM.adapter.getNode(jm, id);
    const vis = (jm.view && jm.view.layout && typeof jm.view.layout.is_visible === 'function' && node)
      ? !!jm.view.layout.is_visible(node) : true;
    if (!vis) return false;
    fdView.x += (pr.left + pr.width / 2) - (left + w / 2);
    fdView.y += (pr.top + pr.height / 2) - (top + h / 2);
    fdApplyView();
    /* 摆好了 ⇒ **当场**挂上该挂的（否则同步量 `getBoundingClientRect` 会读到 0×0：
     * 域 01 的 `centered=false` 正是这一条，见 `flushCull` 的注释）。 */
    flushCull('centerOnNode');
    return true;
  }

  /** 打开项目 / 还原视图时把根节点摆到面板正中（= `centerOnNode('root')` 的**无条件**那一档） */
  function centerOnRoot() { return centerOnNode('root', { always: true }); }

  /* 【tmwgi8p27】悬浮画布工具栏**不许压住画布内容**（老板反复提过的那条）。
   * 病根：这栏是 position:fixed 的浮层，位置是用户偏好（会跨会话保留）⇒ 它和"根节点居中"
   * 两件事各算各的，谁也不知道谁 ⇒ 打开窗口就可能正好压在根节点那一行上（老板实测：根节点
   * 「AI产品经理（6门视频课）」被切掉左半）。
   * 做法：把它当成**画布的安全区**——还原视图/打开项目之后，若可见节点的包围盒与它相交，
   * 就把视图整体右移，直到内容完全落在它右侧 8px 之外。只推一次、只改 fdView.x，不动布局。
   * @returns {number} 实际的位移量（0 = 本来就不相交）
   */
  function clearOfFloatingBar() {
    try {
      const db = document.getElementById('draw-bar');
      const p = fdPanel();
      if (!db || !p) return 0;
      const cs = getComputedStyle(db);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return 0;
      const dr = db.getBoundingClientRect();
      if (!(dr.width > 0 && dr.height > 0)) return 0;
      const pr = p.getBoundingClientRect();
      /* 只看"和这栏同侧"的情况：把栏拖到右边时不该推画布（否则会推错方向） */
      if (dr.left > pr.left + pr.width / 2) return 0;
      let minLeft = Infinity, minRight = -Infinity, minTop = Infinity, minBottom = -Infinity;
      const nodes = document.querySelectorAll('jmnode');
      for (let i = 0; i < nodes.length; i++) {
        const r = nodes[i].getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) continue;      // 被裁剪/折叠的不算
        if (r.left < minLeft) minLeft = r.left;
        if (r.right > minRight) minRight = r.right;
        if (r.top < minTop) minTop = r.top;
        if (r.bottom > minBottom) minBottom = r.bottom;
      }
      if (!isFinite(minLeft)) return 0;
      const ovX = Math.min(dr.right, minRight) - Math.max(dr.left, minLeft);
      const ovY = Math.min(dr.bottom, minBottom) - Math.max(dr.top, minTop);
      if (ovX <= 0 || ovY <= 0) return 0;                 // 垂直方向都没碰 ⇒ 不算遮挡
      const dx = Math.ceil(dr.right + 8 - minLeft);
      if (!(dx > 0)) return 0;
      fdView.x += dx;
      fdApplyView();
      flushCull('clearDrawBar');
      return dx;
    } catch (e) { return 0; }
  }
  MM.clearOfFloatingBar = clearOfFloatingBar;

  /* —— 主题模式：让顶层主题互相独立 ——
   * 数据仍是单根树，但把根当「容器」：隐藏其方框、标题转角标，并在绘制连线时
   * 精确跳过「父节点是根」的那些线（按节点父子关系判定，不猜坐标）。 */

  function fdIsThemeMode(data) {
    return !!(data && data.meta && data.meta.rootMode === 'themes');
  }

  /** 当前是否处于主题模式（供外部/自检读取） */
  function isThemeMode() { return fdHideRootLinks; }

  /**
   * 节点**实际边框**（e_panel 逻辑坐标，已含 view offset 与所属树偏移）——连线端点的唯一真源。
   * 直接读 jmnode 的 style.left/top（jsMind 写的左上角、含 view offset）+ offsetWidth/Height
   * （transform 不影响布局尺寸，树偏移走 transform，故拖动时读取不触发 reflow），
   * **不依赖** get_node_point_in/out 的布局 pin 缓存。
   * 因而节点被任意移动（改 left/top 或 transform）后，show_lines 重算即精确跟随，
   * 为后续「移动单个 / 所有节点」功能奠基。
   * 返回 {left,right,top,bottom,cx,cy}；cx/cy 为边框中心。
   */
  /* 【tmwkr5y9t】节点尺寸缓存（见 nodeBorderRect 的说明）：relayout 之后由 app-core 调 invalidateNodeSizes() 作废。 */
  let nodeSizeEpoch = 0;
  const nodeSizeCache = new WeakMap();
  function sizeOfNode(el) {
    if (!el) return { w: 0, h: 0 };
    const hit = nodeSizeCache.get(el);
    if (hit && hit.epoch === nodeSizeEpoch) return hit;
    const rec = { w: el.offsetWidth || 0, h: el.offsetHeight || 0, epoch: nodeSizeEpoch };
    try { nodeSizeCache.set(el, rec); } catch (e) { /* 非对象键忽略 */ }
    return rec;
  }
  MM.invalidateNodeSizes = function () {
    nodeSizeEpoch += 1;
    /* 【tmwobo2hm】尺寸真的可能变了 ⇒ 让去重叠的"无变化就跳过"闸放行一次 */
    try { if (MM.deoverlapMarkDirty) MM.deoverlapMarkDirty(); } catch (e) { }
  };
  /* ================= 【tmwlhih7p】布局漂移看门狗 =================
   * 背景：树线画在 canvas 上，坐标来自 `_data.view`（布局时刻的 x/y/w/h）。
   *      **没有任何东西**保证"DOM 实际尺寸 == _data.view"：字体晚落定、图片/块撑高、
   *      元素重建……都会让两者偏离，而 canvas 不会自己重画 ⇒ 线头偏/连在空处。
   * 做法：观察已挂载节点元素的尺寸变化，**只比大小**（不比位置：位置由布局决定），
   *      真的偏离 > 1px 才重排一次；重排本身会写回 `_data.view`，所以下一轮就不再触发。
   * 护栏：重排期间不响应、3 秒内最多 5 次、超限自停（`MM.layoutDriftState()` 可读）。 */
  const driftStat = { on: false, stopped: false, checks: 0, relayouts: 0, lastMs: 0,
    strikes: 0, windowStart: 0, watched: 0, lastDrift: 0 };
  let driftObs = null;
  let driftTimer = 0;
  let driftInLayout = false;

  /** 量一遍：已挂载节点里"DOM 尺寸与 _data.view 不一致"的个数（只读，判据也用它） */
  function layoutDriftCount(jmArg) {
    const jm = jmArg || state.jm;
    if (!jm || !jm.view || !jm.mind) return 0;
    const nodes = jm.mind.nodes || {};
    let bad = 0;
    for (const id in nodes) {
      const n = nodes[id];
      const v = n && n._data && n._data.view;
      if (!v || !v.element) continue;
      const el = v.element;
      if (!el.isConnected) continue;              /* 被裁剪摘掉的不算 */
      const w = el.offsetWidth || 0, h = el.offsetHeight || 0;
      if (!w || !h) continue;
      if (Math.abs(w - (v.width || 0)) > 1 || Math.abs(h - (v.height || 0)) > 1) bad += 1;
    }
    return bad;
  }

  /** 合并调度一次"查 + 需要就重排" */
  /* 【tmwnfc3z7】中键平移手势标记：**平移只是整体位移，一次布局重算都不许有**。
   *  为什么要挡：平移时裁剪会挂/摘节点，被挂上的元素触发 ResizeObserver ⇒ `driftSchedule()`
   *  400ms 后跑一次"元素尺寸与缓存是否一致"的检查 ⇒ 一有误差就 relayout ⇒ 老板看到的
   *  "中键拖视口时节点在重新计算"。平移本身不改相对位置，跳过检查不会漏掉真实漂移
   *  （真实尺寸漂移在非手势期间照样会被查到）。 */
  let panGestureUntil = 0;
  function panGestureMark(ms) { panGestureUntil = Date.now() + (ms || 300); }
  function panGestureOn() { return Date.now() < panGestureUntil; }
  MM.panGestureMark = panGestureMark;
  MM.panGestureOn = panGestureOn;
  function driftSchedule() {
    if (!driftStat.on || driftStat.stopped) return;
    if (panGestureOn()) return;            /* 【tmwnfc3z7】平移期间不查、不重排 */
    if (driftTimer) return;
    driftTimer = setTimeout(function () {
      driftTimer = 0;
      if (!driftStat.on || driftStat.stopped) return;
      if (panGestureOn()) return;                    /* 【tmwnfc3z7】那一刻正在平移 ⇒ 跳过 */
      if (driftInLayout) return;                     /* ① 重排中不响应 */
      const jm = state.jm;
      if (!jm) return;
      driftStat.checks += 1;
      const bad = layoutDriftCount(jm);
      driftStat.lastDrift = bad;
      if (!bad) return;
      /* ② 熔断：3 秒窗口内最多 5 次 */
      const now = Date.now();
      if (!driftStat.windowStart || now - driftStat.windowStart > 5000) {
        driftStat.windowStart = now; driftStat.strikes = 0;
      }
      if (driftStat.strikes >= 2) {
        /* 冷却 10 秒再放开：宁可短暂错位，也不能把主线程卡死 */
        driftStat.stopped = true;
        setTimeout(function () { driftStat.stopped = false; driftStat.strikes = 0; driftStat.windowStart = 0; }, 10000);
        return;
      }
      driftStat.strikes += 1;
      driftStat.relayouts += 1;
      driftInLayout = true;
      try {
        if (MM.invalidateNodeSizes) MM.invalidateNodeSizes();
        if (MM.adapter && MM.adapter.relayout) MM.adapter.relayout(jm);
      } catch (e) { /* 重排失败就等下一次机会 */ } finally {
        driftInLayout = false;
        driftStat.lastMs = Date.now() - now;
      }
    }, 400);
  }

  /** 观察/取消观察一个节点元素（幂等） */
  function driftWatchEl(el) {
    if (!driftObs || !el) return;
    try { driftObs.observe(el); driftStat.watched += 1; } catch (e) { }
  }

  /** 开/关看门狗；开的时候把当前已挂载节点全部纳入观察 */
  function layoutDriftWatch(on) {
    const want = (on === undefined) ? !driftStat.on : !!on;
    /* 【tmwlhih7p】幂等：**已经开着就不要再"重新开"** ——
     * 重开会把 stopped/strikes 清空，而重排又会调用本函数（钩子里每次都调）⇒
     * 熔断被反复重置 ⇒ 自激成死循环（实测把打开 comnet 卡到 CDP 超时）。 */
    const wasOn = driftStat.on;
    if (want && wasOn && !driftStat.stopped) {
      const jm0 = state.jm;
      const nodes0 = (jm0 && jm0.mind && jm0.mind.nodes) || {};
      for (const id0 in nodes0) {
        const v0 = nodes0[id0] && nodes0[id0]._data && nodes0[id0]._data.view;
        if (v0 && v0.element) driftWatchEl(v0.element);
      }
      return driftStat.on;
    }
    driftStat.on = want;
    if (!want) { driftStat.stopped = false; }
    else if (!wasOn) { driftStat.stopped = false; }
    driftStat.strikes = 0;
    driftStat.windowStart = 0;
    if (!want) {
      if (driftObs) { try { driftObs.disconnect(); } catch (e) { } driftObs = null; }
      if (driftTimer) { clearTimeout(driftTimer); driftTimer = 0; }
      driftStat.watched = 0;
      return driftStat.on;
    }
    if (!driftObs && typeof ResizeObserver === 'function') {
      driftObs = new ResizeObserver(function () { driftSchedule(); });
    }
    const jm = state.jm;
    const nodes = (jm && jm.mind && jm.mind.nodes) || {};
    for (const id in nodes) {
      const v = nodes[id] && nodes[id]._data && nodes[id]._data.view;
      if (v && v.element) driftWatchEl(v.element);
    }
    return driftStat.on;
  }

  MM.layoutDriftCount = layoutDriftCount;
  MM.layoutDriftWatch = layoutDriftWatch;
  MM.layoutDriftState = function () {
    return { on: driftStat.on, stopped: driftStat.stopped, checks: driftStat.checks,
      relayouts: driftStat.relayouts, lastMs: driftStat.lastMs, strikes: driftStat.strikes,
      watched: driftStat.watched, lastDrift: driftStat.lastDrift };
  };

  function nodeBorderRect(el, treeId) {
    const to = treeOffsetFor(treeId);
    const tx = to ? to.x : 0, ty = to ? to.y : 0;
    const x = parseFloat(el.style.left || '0') + tx;
    const y = parseFloat(el.style.top || '0') + ty;
    /* 【tmwkr5y9t】尺寸走**按元素缓存的弱表**：`offsetWidth/Height` 在布局脏的时候会把整篇文档强制排一遍，
     * 而这段对**每个节点**都要跑（连线端点）⇒ trace 里 Layout 681 次的主要来源之一。
     * 失效口径：jsMind 每次 relayout 之后尺寸才可能变 ⇒ 由 app-core 的 relayout 钩子调 `MM.invalidateNodeSizes()`；
     * 取不到缓存时仍读 offset*（= 旧行为，不会因为缓存失效而算错，只是慢一次）。 */
    const sz = sizeOfNode(el);
    const w = sz.w, h = sz.h;
    /* ⚠️ `w`/`h` **必须一起给**（2026-11-11 修）：这里原来只给 left/right/top/bottom/cx/cy，
     * 而**未挂载**那条路（`MM.cullBorderRect`）是带 `w/h` 的 —— 两个"同一口径"的盒子形状不一致，
     * 于是 `centerOnNode` 里的 `br.w` 对**挂载中**的节点是 `undefined`：
     *   `w = undefined * s = NaN` ⇒ `w <= 0` 判不出（NaN 比较恒 false）⇒ `fdView.x += 400 - NaN`
     *   ⇒ **pan 直接变 NaN** ⇒ `translate(NaNpx,NaNpx)` 被浏览器当非法值丢弃 ⇒ 根节点根本没被居中
     *   （域 01 的 `centered=false` 就是这么来的；而且它只在"节点挂着"时才发生，
     *   摘掉的节点反而正常 —— 典型的"两条路形状不一致"事故）。 */
    return { left: x, right: x + w, top: y, bottom: y + h, cx: x + w / 2, cy: y + h / 2, w: w, h: h };
  }

  /** 按 id 取节点边框（**挂载/未挂载都能给**）—— 连线端点的"按 id 取值"入口。
   *
   *  为什么必须有它（F-032）：视口裁剪会把视口外的 `jmnode` 摘掉，而**线不能跟着消失** ——
   *  "从视口内连到视口外"的那条线，两端必须都还能算出坐标。两条来源**口径完全一致**：
   *    · 挂载中 ⇒ `nodeBorderRect(el, id)`（既有唯一真源，一个字节没改）；
   *    · 未挂载 ⇒ `MM.cullBorderRect(id)`（裁剪层用 `style.left/top + _data.view.width/height`
   *      + 树偏移复算的**同一个**盒子；jsMind 的 `show_nodes` 对脱离文档的元素照样写 left/top ⇒ 它是最新的）。
   *  两者都拿不到 ⇒ `null`（调用方按"这条线这一帧画不出来"处理，计数进 `__mmLinesNoRect`，不静默）。 */
  function borderRectOfId(id) {
    if (!id) return null;
    const panel = fdPanel();
    const el = panel && panel.querySelector ? panel.querySelector('jmnode[nodeid="' + id + '"]') : null;
    if (el) return nodeBorderRect(el, id);
    return (MM.cullBorderRect ? MM.cullBorderRect(id) : null);
  }

  /* ================= 【R2 期 3 · d】线端**按子序分散**（连线不打架） =================
   * 问题（**已实测**，不是"读源码推断"）：一个父节点有 N 个子节点时，N 条线**共用父的同一个
   * 侧边中点**。真读数（`comnet`，2026-10-16：
   * `.review/20261014-导图交互重构/probe-line-endpoints.js` 现量）：
   *   · 135 个"扇出 ≥ 3"的父，**每一个都只有 1 个不同的父端点**；
   *   · 766 条线的父端落在同一个点上；最大扇出 13 个孩子的父端**全部重合**于
   *     `(2194, 5927)` = 父矩形 `[1923,5908,2194,5946]` 的右边框中点。
   * ⇒ 视觉上是"一团线从一个点炸开"，看不出哪条线接哪个孩子。
   *
   * 打法（**只改几何、不改节点位置、不改数据**）：把同一个父的**同一侧**的 N 个孩子按
   * **上下序**排个名次，父端落到该侧边框上的等分点；子端仍是孩子自己的侧边中点。
   *
   * 为什么是"上下序"而不是别的顺序（这条决定了"交叉数不增"能不能成立）：
   *   `children` 数组的顺序**就是**上下序（要求 e 的语义），而 jsMind 把父子纵向居中
   *   ⇒ 孩子 i 的屏幕 cy 随 i 单调。于是"名次 i ⇒ 边框上第 i 个等分点"的两条序列
   *   （父端 y 名次递增、子端 y 名次递增）**同时单调** ⇒ 同一组里任意两条线段
   *   **不可能相交**（`min(p_i,p_j) > max(c_i,c_j)` 一类的不相交判据恒成立 —— 与
   *   手工偏移无关：偏移只改 cy 的值、不改"按 cy 排名"这件事）。
   *   实测：真 comnet 的 13 个孩子一组上，现状 0 交叉、本口径 0 交叉；把口径换成
   *   "按 id 字典序分散"同一组立刻 **34 交叉**（同一次现算，见 `probe-crossings.js`）
   *   ⇒ 这条判据不是恒真的（判别力证明见冒烟域 48 的断言②）。
   *
   * ⚠️ 端点真源**仍然只有 `nodeBorderRect` 一处**：本函数只决定"父端在这条边框上的**哪个点**"，
   *   坐标本身一律来自 `nodeBorderRect(parentEl, …)`；子端直接用它的侧边中点。
   *   绝不再算第二份边框（本工程修过的缺陷："端点真源被 get_node_point_in/out 的布局缓存污染"）。 */
  const LINE_ENDPOINT_SCHEMES = ['order', 'reverse'];
  let fdLineEndpointScheme = 'order';   // 'order' = 上下序（默认，正确口径）；'reverse' = 只给判别力证明用

  /** 线端分散口径开关。**只有冒烟域 48 的判别力证明会切它**：切到 `'reverse'`（把名次整个**反过来**）
   *  是为了让"交叉数不增"那条判据**当场变红**，证明它不是恒真；默认值就是产品口径。
   *  ⚠️ 为什么不是"按 id 字典序"（第一版那样写，实测**没能变红** ✗）：字典序在具体夹具上可能与
   *  上下序**恰好一致**（`f1..f8` 排在 `n1..n4` 之后、而它们的 y 也更大 ⇒ 一交叉都没有）⇒
   *  注入形同虚设。把名次**倒过来**则**必然**与上下序相反 ⇒ 任何扇出 ≥ 2 的父都会立刻相交 ✓。 */
  function setLineEndpointScheme(name) {
    if (LINE_ENDPOINT_SCHEMES.indexOf(name) < 0) return null;
    fdLineEndpointScheme = name;
    return fdLineEndpointScheme;
  }

  /** 父→子 的**组**（同一侧、同一个父的孩子）与它们的父端落点。
   *  分组按"孩子在父的左/右"判（与既有的相邻侧判定逐字同源：`childRect.cx < parentRect.cx`）。
   *  返回 `{ [childId]: {x, y} }`；`x` 恒等于父的那条侧边（端点**仍在边框上** ✓）。
   *  `unknown` = 取不到节点边框的孩子数（采不到真值 ⇒ 调用方如实报出来，不装作零）。
   *
   *  `rectOf`（F-032 新增的**第 4 个可选形参**，缺省行为与从前**逐项相同**）：
   *  按 id 取边框的函数。给了它，孩子边框就由它取 —— 于是**未挂载**的节点也能参与分散判定
   *  （`show_lines` 传的是 `borderRectOfId`）。不给 ⇒ 仍按 `document.querySelector(...)` + 
   *  `nodeBorderRect`（老口径），既有调用点/冒烟一个字节都不用改。 */
  function lineParentPoints(parentEl, parentId, children, rectOf) {
    const getRect = (typeof rectOf === 'function') ? rectOf
      : function (id) {
        const el = document.querySelector('jmnode[nodeid="' + id + '"]');
        return el ? nodeBorderRect(el, id) : null;
      };
    const pb = parentEl ? nodeBorderRect(parentEl, parentId) : getRect(parentId);
    const groups = { left: [], right: [] };
    const unknown = [];
    if (!pb) {                                   // 父都量不到 ⇒ 全部如实报 unknown（不假装零）
      (children || []).forEach((t) => unknown.push(t.id));
      return { points: {}, unknown: unknown, groups: { left: 0, right: 0 } };
    }
    (children || []).forEach((t) => {
      const cb = getRect(t.id);
      if (!cb) { unknown.push(t.id); return; }
      (cb.cx < pb.cx ? groups.left : groups.right).push({ id: t.id, cy: cb.cy, index: t.index });
    });
    const out = {};
    ['left', 'right'].forEach((side) => {
      const list = groups[side];
      list.sort((a, b) => (a.cy - b.cy)
        || ((fdLineEndpointScheme === 'reverse' && String(a.id) < String(b.id)) ? -1 : 0)
        || ((fdLineEndpointScheme === 'reverse' && String(a.id) > String(b.id)) ? 1 : 0)
        || ((typeof a.index === 'number' && typeof b.index === 'number') ? (a.index - b.index) : 0));
      if (fdLineEndpointScheme === 'reverse') list.reverse();   // 判别力注入：把名次整个反过来
      const n = list.length;
      list.forEach((it, rank) => {
        out[it.id] = n > 1
          ? { x: side === 'left' ? pb.left : pb.right, y: pb.top + (pb.bottom - pb.top) * (rank + 1) / (n + 1) }
          : { x: side === 'left' ? pb.left : pb.right, y: pb.cy };   // 独子 ⇒ 与改动前逐字节相同
      });
    });
    return { points: out, unknown: unknown, groups: { left: groups.left.length, right: groups.right.length } };
  }

  /** 重写 jsMind 的连线绘制：复刻其原实现，仅额外跳过 parent 为根的线，
   *  并按「所属顶层主题树」的树偏移移动线两端（拖动树：只移目标树，其他树不动）。
   *  只重画 canvas 上的线、绝不触碰节点 DOM（区别于曾导致节点全消失的 view.reset()）。
   *  注意：get_node_point_in/out 返回带 _offset_/_pout_ 缓存的复用对象，
   *  改坐标前必须拷贝，否则会污染布局缓存导致后续布局错乱。 */
  /** 【tmwdgnd53】连线色跟皮肤。
   *  jsMind 的 canvas 连线只认 draw_line 的第 4 个参数，CSS 管不到它 ⇒
   *  在既有 override 里注入：读 CSS 变量 --node-line（skins 是唯一真源），取不到退回 jsMind 默认。
   *  缓存按 data-skin + data-theme 键控 ⇒ 切皮肤后下一次取色自动重读（不用重载页面）。 */
  const __lineColorCache = { key: null, value: "" };
  function skinLineColor(fallback) {
    try {
      const el = document.documentElement;
      const key = (el.dataset.skin || "") + "|" + (el.dataset.theme || "");
      if (__lineColorCache.key !== key) {
        const v = getComputedStyle(el).getPropertyValue("--node-line").trim();
        __lineColorCache.key = key;
        __lineColorCache.value = v || "";
      }
      return __lineColorCache.value || fallback;
    } catch (e) { return fallback; }
  }
  MM.skinLineColor = skinLineColor;

  function installRootLineOverride(jm) {
    const view = jm.view;
    window.__mmSkippedLines = 0;
    view.show_lines = function () {
      // 【tmwdgnd53】切皮肤后重画：属性变化 ⇒ 颜色缓存键变 ⇒ 重新取色（见 skinLineColor）
      const nodes = this.jm.mind.nodes;
      const HM = this.opts.hmargin, VM = this.opts.vmargin;
      window.__mmSkippedLines = 0;
      // 第一遍：线端 = 父子节点**相邻侧边框上的点**。边框一律走 `borderRectOfId`（挂载中 ⇒ `nodeBorderRect`
      // 真量，已含 view offset 与树偏移；未挂载 ⇒ 裁剪层缓存的同一套盒子），
      // **不再用** get_node_point_in/out 布局缓存、也不再加 off。
      // 【R2 期 3 · d】父端**按子序分散**（见 lineParentPoints 的头注释）：同一父同一侧的孩子
      // 各自落在这条边框的一个等分点上，不再共用同一个中点。子端仍是孩子的侧边中点。
      const lines = [];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      window.__mmEndpointUnknown = [];
      window.__mmLinesNoRect = 0;       // 两端都取不到边框的线数（只读数；0 = 没有线因未挂载而丢）
      const parents = [];
      for (const id in nodes) {
        const t = nodes[id];
        if (t.isroot) continue;
        if (!this.layout.is_visible(t)) continue;
        if (fdHideRootLinks && t.parent && t.parent.isroot) { window.__mmSkippedLines += 1; continue; }
        if (!t.parent) continue;
        /* 【F-032】按 **id** 取边框，而不是"先查元素、查不到就跳过"：
         * 视口裁剪会把视口外的 `jmnode` 摘掉，而"从视口内连到视口外"的那条线必须照画
         * （否则屏幕中间会凭空断一截）。`borderRectOfId` 对挂载/未挂载给**同一套**盒子
         * （未挂载那份来自裁剪层缓存的 left/top/宽高 + 树偏移，见 viewport-cull.js 的 nodeBoxOf）。 */
        const pb = borderRectOfId(t.parent.id);
        const cb = borderRectOfId(t.id);
        if (!pb || !cb) { window.__mmLinesNoRect += 1; continue; }
        parents.push({ t: t, pb: pb, cb: cb });
      }
      // 同一父只算一次分组（分组要"这个父的**全部**可见孩子"，不是逐条各算各的）
      const byParent = {};
      parents.forEach((p) => { (byParent[p.t.parent.id] = byParent[p.t.parent.id] || []).push(p); });
      for (const pid in byParent) {
        const group = byParent[pid];
        // 第 4 个实参 = 按 id 取边框（挂载/未挂载同源）；缺它时 lineParentPoints 会退回老口径。
        const pts = lineParentPoints(null, pid, group.map((p, i) => ({
          id: p.t.id, index: (typeof p.t.index === 'number' ? p.t.index : i)
        })), borderRectOfId);
        window.__mmEndpointUnknown = window.__mmEndpointUnknown.concat(pts.unknown);
        group.forEach((p) => {
          const pb = p.pb;
          const cb = p.cb;
          const pt = pts.points[p.t.id];
          // 采不到落点（理论上不会：上一遍已经确认这个父与这个孩子的边框都取得到）⇒ 退回**改动前的口径**
          //（父端 = 侧边中点）。这不是"兜底假装成功"：它让"偶发取不到"与"取到了"可分辨，
          // 且退回的那一支与改动前逐字节相同（域 48 的断言①能看出条数变少）。
          const px = pt ? pt.x : (cb.cx < pb.cx ? pb.left : pb.right);
          const py = pt ? pt.y : pb.cy;
          const cx = cb.cx < pb.cx ? cb.right : cb.left;
          const cy = cb.cy;
          lines.push({ parent: pid, child: p.t.id, px: px, py: py, cx: cx, cy: cy,
            color: (p.t.data && p.t.data['leading-line-color']) || skinLineColor(null) });
          if (px < minX) minX = px; if (cx < minX) minX = cx;
          if (py < minY) minY = py; if (cy < minY) minY = cy;
          if (px > maxX) maxX = px; if (cx > maxX) maxX = cx;
          if (py > maxY) maxY = py; if (cy > maxY) maxY = cy;
        });
      }
      // 暴露线端真源（e_panel 逻辑坐标）：供 AI/断言核对「线端 == 节点边框中点」、移动后跟随
      window.__mmLineEndpoints = lines.map((L) => ({ parent: L.parent, child: L.child,
        p: { x: L.px, y: L.py }, c: { x: L.cx, y: L.cy } }));
      const gel = this.graph.element();
      if (!lines.length) {
        /* 【tmwahsexf · 症状 B】**别在这一拍把画布擦白**。
         * `lines` 只算"可见 + 两端边框取得到"的父子对；补节点/重排的**中间帧**里会出现一瞬
         * `is_visible(t) === false` 或边框取不到的节点 ⇒ 这一帧算出 0 条线 ⇒ 原实现 clear 并 return
         * ⇒ 用户看到"线突然没了"，下一次重排又画回来 = **闪断**。
         * 现在：有前一帧、且**按数据本该有线**（存在可见的非根节点，主题模式下不算被跳过的 root 连线）
         * ⇒ 保留上一帧位图（不清空）；真没有线可画（例如主题模式只显示顶层主题）⇒ 照旧清空。
         * `__mmLinesStaleKept` 只是读数（这一档发生过几次）。 */
        const want = [];
        for (const id2 in nodes) {
          const t2 = nodes[id2];
          if (t2.isroot || !t2.parent) continue;
          if (!this.layout.is_visible(t2)) continue;
          if (fdHideRootLinks && t2.parent.isroot) continue;
          want.push(id2);
        }
        const hadPrev = !!(window.__mmLineEndpoints && window.__mmLineEndpoints.length);
        if (hadPrev && want.length > 0) {
          window.__mmLinesStaleKept = (window.__mmLinesStaleKept || 0) + 1;
          try { fdApplyView(); } catch (e) { /* 变换失败不影响这一帧 */ }
          return;
        }
        gel.dataset.ox = ''; gel.dataset.oy = '';
        gel.style.left = '0px'; gel.style.top = '0px';
        this.clear_lines();
        fdApplyView();
        return;
      }
      // 连线层（canvas/svg）逻辑原点（s=1 空间，可为负）与位图尺寸包住包围盒。
      // 原点**不**用 style.left/top（布局值不随 scale，zoom 会与节点错位 ox*(1-s)），
      // 而是存入 dataset.ox/oy，由 fdApplyView 并入 transform 的 translate 并随 s 缩放：
      // 线屏幕 = ox*s + (e_panel-ox)*s + fdView.x = e_panel*s + fdView.x，与节点恒对齐。
      // 位图尺寸量化 20px 网格：拖动中多数帧只重画、不重设位图（canvas 重设 width 开销大）。
      const GRID = 20;
      const ox = Math.floor((minX - HM) / GRID) * GRID;
      const oy = Math.floor((minY - VM) / GRID) * GRID;
      const cw = Math.ceil((maxX - minX + 2 * HM) / GRID) * GRID;
      const ch = Math.ceil((maxY - minY + 2 * VM) / GRID) * GRID;
      gel.dataset.ox = ox; gel.dataset.oy = oy;
      gel.style.left = '0px'; gel.style.top = '0px';
      if (this.graph.size.w !== cw || this.graph.size.h !== ch) this.graph.set_size(cw, ch);
      this.clear_lines(); // canvas: 清新位图；svg: 移除旧 path（set_size 不清 svg）
      // 内部坐标 = e_panel 坐标 - 逻辑原点；屏幕对齐由 fdApplyView 的 transform 保证。
      for (const L of lines) {
        /* 【tmwdhyexf 设计决定】**四级连线（父子/跨项目/关联/二级虚线）同宽 2px** —— 不是漏了分化：
         * 设计稿各主题的 07-nodes.html 里四类线本来就同宽，只有颜色不同（颜色已由 --node-line 注入）。
         * 若将来要分级，先在三份 tokens.json 加 --node-line-width 再在这里读，别直接写死数字。 */
        this.graph.draw_line( // draw_line(父端, 子端, offset, color)
          { x: L.px - ox, y: L.py - oy },
          { x: L.cx - ox, y: L.cy - oy },
          { x: 0, y: 0 }, L.color
        );
      }
      fdApplyView();
    };
      /* 【tmwdgnd53】切皮肤/明暗后主动重画一次连线（不必等下一次布局）：
       * 只监听 html 的 data-skin / data-theme 两个属性，不碰任何交互逻辑。 */
      if (!window.__mmLineSkinObserver && typeof MutationObserver === "function") {
        window.__mmLineSkinObserver = new MutationObserver(function () {
          try { if (jm && jm.view && typeof jm.view.show_lines === "function") jm.view.show_lines(); } catch (e) { }
        });
        window.__mmLineSkinObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "data-theme"] });
      }
  }

  /** 隐藏/显示容器根方框 + 角标，并重绘连线（安全，只动 canvas） */
  /* 【tmwbjhzvv · 虚拟根】**themes 模式下根不占布局**。
   * 改前只有 `visibility: hidden`：看不见但仍占 `parent.view.width`，而 jsMind 的
   * `_layout_offset_subnodes` 用父宽算子节点偏移 ⇒ 左侧留一块看不见的空隙、连线起点也跟着偏。
   * 现在把根的 `_data.view.width/height` 置 0 并同步元素尺寸，再 `layout.layout()` + `view.relayout()`：
   * 子节点回到根的位置，根自己不占任何像素。切回 tree 时按记录的原值恢复。 */
  function applyVirtualRoot(jm, themed) {
    if (!jm || !jm.mind || !jm.mind.nodes) return false;
    const root = MM.adapter.getNode(jm, 'root');
    const v = root && root._data && root._data.view;
    const el = v && v.element;
    if (!v || !el) return false;
    if (themed) {
      if (!root.__origSize) root.__origSize = { w: v.width || 0, h: v.height || 0,
        cw: el.style.width || '', ch: el.style.height || '', cp: el.style.padding || '', cb: el.style.borderWidth || '' };
      v.width = 0; v.height = 0;
      el.style.width = '0px'; el.style.height = '0px';
      el.style.padding = '0px'; el.style.borderWidth = '0px';
    } else if (root.__origSize) {
      v.width = root.__origSize.w; v.height = root.__origSize.h;
      el.style.width = root.__origSize.cw; el.style.height = root.__origSize.ch;
      el.style.padding = root.__origSize.cp; el.style.borderWidth = root.__origSize.cb;
      delete root.__origSize;
    } else return false;
    try { if (jm.layout && typeof jm.layout.layout === 'function') jm.layout.layout(); } catch (e) { /* 重排失败不阻断 */ }
    try { if (jm.view && typeof jm.view.relayout === 'function') jm.view.relayout(); } catch (e) { /* 同上 */ }
    return true;
  }

  function applyRootModeVisual(jm, themed) {
    fdHideRootLinks = themed;
    window.__mmSkippedLines = 0;
    const rootEl = document.querySelector('#jsmind_container jmnode[nodeid="root"]');
    if (rootEl) rootEl.classList.toggle('mm-container-root', themed);
    /* 【tmwbxplhz】画布左上角那个"项目名/根名"角标（#mm-root-label）**整段删掉**（老板：不需要显示）。
     * 删的是**代码**不是 display:none —— 藏着的代码以后会被误以为还在用。
     * 主题模式的核心行为（根节点隐藏 mm-container-root、虚拟根不占位、连线跳过根）一行没动。 */
    /* 【tmwbjhzvv】虚拟根：themes 下根不占布局（含切回 tree 的恢复） */
    try { applyVirtualRoot(jm, themed); } catch (e) { /* 虚拟根失败不影响显隐本身 */ }
    if (jm && jm.view && typeof jm.view.show_lines === 'function') {
      try { jm.view.show_lines(); } catch (e) { /* 忽略 */ }
    }
  }
  MM.applyVirtualRoot = applyVirtualRoot;

  /** 依项目 meta.layout 应用顶层主题左右分侧（渲染时、jm.show 之前调用）。
   *  jsMind 原生从数据读「root 直接子节点」的 direction 字段（left/right）做左右分侧
   *  （见 _extract_subnode：root 的孩子 direction==='left' 走左布局，其余默认右）。
   *  meta.layout 只记「哪些主题在左/右」，未列出的主题保持 jsMind 默认（右侧）。
   *  序列化走 serializeTree 的自建 walk，不携带 direction —— 方向以 meta.layout 为唯一真源。 */
  function applyThemeLayout(data) {
    const layout = data && data.meta && data.meta.layout;
    if (!layout || !data.data || !Array.isArray(data.data.children)) return;
    const left = new Set(Array.isArray(layout.left) ? layout.left : []);
    const right = new Set(Array.isArray(layout.right) ? layout.right : []);
    data.data.children.forEach((c) => {
      if (left.has(c.id)) c.direction = 'left';
      else if (right.has(c.id)) c.direction = 'right';
    });
  }

  /* —— （a）「方向」的界面入口（R2 期 1）——
   * **只把已有的顶层分侧语义变成可点**，不新增任何方向能力：
   *   · 底层语义 = `meta.layout` + `applyThemeLayout`（jsMind **只认 root 直接子节点的 direction**，
   *     更深的节点声明会被库忽略并改写成 right —— 已由实测探针钉住，
   *     见 `.review/20261014-导图交互重构/probe-direction-nonroot.js` 与设计稿 §2.2.1）；
   *   · 所以这一条**只对顶层主题开放**，给深层节点用是骗人（库根本不理）⇒ 非顶层主题一律拒绝；
   *   · 落地方式**不是**改库、也不是给节点写 direction，而是改 `meta.layout` 后
   *     **走"打开项目"那一套重渲染**（`MM.rebuildFromJson` ⇒ renderMind 里 `applyThemeLayout`
   *     在 `jm.show` **之前**打 direction）—— 与"改数据文件里那一行"完全同一条路，
   *     零新契约、零新语义。
   * 返回值给断言与菜单用（`ok:false` 必带 `reason`，不静默）。 */

  /** 顶层主题分侧现状（`'left'` / `'right'` / `null` = 数据里没列 ⇒ 库默认右侧） */
  function themeSideOf(nodeId) {
    const layout = state.metaLayout || {};
    if ((layout.left || []).indexOf(nodeId) >= 0) return 'left';
    if ((layout.right || []).indexOf(nodeId) >= 0) return 'right';
    return null;
  }

  /** 把一个**顶层主题**摆到左侧/右侧：改 meta.layout（唯一真源）→ 重渲染 → 落盘。
   *  ⚠️ 重渲染 = `rebuildFromJson`（与撤销/重做同一个入口，`collapseToRoot:false`）：
   *  它**会**丢掉视图态（平移/缩放复位、详情框关闭、选区清空）—— 这是"改了分侧就得重新布局"
   *  的必然代价，故在状态栏如实说出来，别让用户以为界面抖了一下是故障。
   *  偏移不丢：`renderMind` 从数据恢复两个偏移键（meta.themeOffsets / meta.nodeOffsets）✓。 */
  async function setThemeSide(nodeId, side) {
    const jm = state.jm;
    if (!jm) return { ok: false, reason: '导图尚未就绪' };
    const n = MM.adapter.getNode(jm, nodeId);
    if (!n || n.isroot) return { ok: false, reason: '根节点没有分侧（它是容器）' };
    if (!n.parent || !n.parent.isroot) {
      return { ok: false, reason: '只有顶层主题能分侧（jsMind 只认 root 直接子节点的 direction）' };
    }
    const want = side === 'left' ? 'left' : 'right';
    const old = state.metaLayout || {};
    const other = want === 'left' ? 'right' : 'left';
    const pick = (k) => (Array.isArray(old[k]) ? old[k] : []).filter((id) => id !== nodeId);
    const layout = {};
    layout.left = want === 'left' ? pick('left').concat([nodeId]) : pick('left');
    layout.right = want === 'right' ? pick('right').concat([nodeId]) : pick('right');
    // 两侧都空 ⇒ 不写空数组（数据形状与从前一致：没分过侧的项目就是没有 layout 键）
    if (!layout.left.length) delete layout.left;
    if (!layout.right.length) delete layout.right;
    const data = MM.serializeTree();
    if (!data) return { ok: false, reason: '序列化失败（没有当前树？）' };
    data.meta.layout = layout;
    MM.rebuildFromJson(data);            // ← 唯一入口：方向在"载入时"生效（见本段抬头）
    const saved = await save();          // 落盘（判据要的是"盘上 meta.layout 里有它"）
    setStatus('已把「' + n.topic + '」摆到' + (want === 'left' ? '左' : '右') + '侧'
      + (saved ? '（已保存）' : '（**保存失败**，盘上还没变 ✗）')
      + ' —— 分侧是顶层主题级语义，视图已按新布局重建');
    return { ok: true, side: want, layout: layout, saved: !!saved };
  }

  /** 依项目 meta 应用主题模式（渲染时调用） */
  function applyRootMode(jm, data) {
    const themed = fdIsThemeMode(data);
    state.rootMode = themed ? 'themes' : 'tree';
    applyRootModeVisual(jm, themed);
  }

  /** 切换主题模式（立即生效：方框显隐 + 连线重画） */
  function setRootMode(mode) {    const jm = state.jm;
    if (!jm) { setStatus('稍等，正在准备…'); return; }
    const want = mode === 'themes' ? 'themes' : 'tree';
    if (state.rootMode === want) { setStatus('已是该模式'); return; }
    state.rootMode = want;
    applyRootModeVisual(jm, want === 'themes');
    save(); // 持久化 meta.rootMode（serializeTree 会带上它）
    setStatus(want === 'themes'
      ? '已开启主题模式：容器根已隐藏，各顶层主题互相独立'
      : '已恢复单中心模式：中心节点重新显示');
  }

  /* ================= 【R5 · R2 期 5】结构轴 = 树结构 / 复杂结构 =================
   * 用户 2026-10-14 插入的 R5：显示逻辑要分**两条轴** —— 树结构（既有父子树）与复杂结构
   * （节点之间的连接关系不限于父子；边来自既有 `links[]` / `assoc[]` 两处表达，不新造字段）。
   *
   * ⚠️ **这不是**上面那条 `setRootMode` 轴：那条管的是「容器根显隐 + 根→顶层主题连线」、
   *   持久化在 `meta.rootMode`；本条管的是「**边从哪来**」。两件事塞进一个键 = 一次改动写两件事 ✗
   *   ⇒ 两条轴各自一个状态、各自一个入口，互不读写对方（域 51 有"两条轴正交"的判据）。
   *
   * 口径（用户 2026-10-16 拍板，本文件是它的**唯一实现**）：
   *   · **会话级内存**：不写项目、不写 `meta`、不写应用偏好 —— 切模式**零序列化写入**；
   *   · **默认 = 树结构**；**启动 / 切项目 ⇒ 回树结构**（不跨会话记忆，见 resetStructureMode）；
   *   · 开放 `MM.structureMode()` 读数出口给菜单文案与冒烟断言（域 51）。
   *
   * 复杂档的呈现**不重写任何取舍**：直接复用关系层的**唯一入口** `MM.showRelated`
   * （`renderer/app-related.js`）⇒「跨项目只标不画」「同一篇关联笔记成员之间不超过既有
   * `CLIQUE_MAX` 才画团边、超过就不画」这些既有口径**一个字都没有第二份**（线数由域 51 与
   * 既有模型现算对拍）。代价如实写在这里：它同时会开「关联信息」编辑条并把视图缩放到刚好
   * 框住 —— 那正是点 🔗 的同一套呈现（换来的是一条不重复的实现 ✓）。
   */
  let fdStructureMode = 'tree';        // 'tree' | 'complex'（会话级；不进任何序列化产物）

  /** 当前结构轴模式（菜单文案与冒烟断言读它） */
  function structureMode() { return fdStructureMode; }

  /** 会话级复位：**启动 / 切项目**回树结构（调用点在 app-actions.js 的 openProject）。
   *  只动这一个内存读数：不碰关系层状态、不写盘、不改 `meta.rootMode` 那条旧轴。 */
  function resetStructureMode() { fdStructureMode = 'tree'; return fdStructureMode; }

  /** 切结构轴模式（菜单项的 action）。返回 Promise<{ok, mode, related, reason?}>；拿不到真值时
   *  必带 reason 且**响亮说**（不静默 ✗）：
   *   · `'tree'`    ⇒ 关系层走既有唯一出口 `MM.clearRelated()`（幂等）；
   *   · `'complex'` ⇒ 对**当前选中节点**调既有 `MM.showRelated`；**没选中就响亮说**，层保持原样；
   *   切档途中又被切回去（showRelated 内部有两次 IPC ⇒ 是异步的）⇒ 不把过期那一层留在屏上。 */
  async function setStructureMode(mode) {
    const want = mode === 'complex' ? 'complex' : 'tree';
    if (fdStructureMode === want) { setStatus('已是该模式'); return { ok: true, mode: want, related: null }; }
    fdStructureMode = want;
    if (want === 'tree') {
      if (MM.clearRelated) MM.clearRelated();
      setStatus('已回到树结构模式：只画父子骨架');
      return { ok: true, mode: want, related: null };
    }
    if (typeof MM.showRelated !== 'function') {
      /* 已删红字（tmwcwt6vv） */;   // 不静默 ✗
      return { ok: false, mode: want, related: null, reason: '缺 MM.showRelated' };
    }
    const jm = state.jm;
    const sel = (jm && MM.adapter && MM.adapter.available(jm)) ? MM.adapter.getSelected(jm) : null;
    if (!sel || !sel.id) {
      setStatus('已切复杂结构模式：选个节点看自由边', true);
      return { ok: true, mode: want, related: null, reason: '没有选中节点' };
    }
    const related = await MM.showRelated(sel.id);      // 它自己会报"画了几条线"（不重复报）
    if (fdStructureMode !== 'complex') {               // 等待期间被切回树结构 ⇒ 别留过期的一层
      if (MM.clearRelated) MM.clearRelated();
      return { ok: true, mode: fdStructureMode, related: related, reason: '切换期间已切回树结构' };
    }
    return { ok: true, mode: want, related: related };
  }

  /** 还原视图：把根节点重新居中（纯平移，不依赖滚动范围），并复位所有树偏移 */
  function resetView() {
    if (!state.jm) { setStatus('稍等，正在准备…'); return; }
    fdView.s = 1;                       // 缩放回到 100%
    const jm = state.jm;
    if (jm && jm.view) jm.view.zoom_current = 1;
    neutralizeScroll();
    clearTreeOffsets();                 // 拖动树造成的树偏移一并复位（还原 = 回到初始）
    /* 【tmwdm85ca】原来这里不看返回值：视口被拖到很远时**所有节点都被裁剪掉**、几何量到 0×0
     * ⇒ centerOnNode 早退返回 false，而状态栏照样报"已还原" —— 老板实测到的"提示成功但 pan 没变"。
     * 这里补一条兜底：拿 jsMind 自身的布局坐标（_data.view.abs_x/abs_y，不依赖 DOM）把根摆到面板中心；
     * 连布局坐标都拿不到才报失败（不再无条件说"已还原"）。 */
    let centered = centerOnRoot();
    if (!centered) {
      const jm2 = state.jm;
      const rootNode = jm2 && jm2.mind && jm2.mind.nodes && jm2.mind.nodes.root;
      const rv = rootNode && rootNode._data && rootNode._data.view;
      const p2 = fdPanel();
      const ax = rv && Number(rv.abs_x), ay = rv && Number(rv.abs_y);
      if (p2 && isFinite(ax) && isFinite(ay)) {
        const pr2 = p2.getBoundingClientRect();
        fdView.x = pr2.width / 2 - ax;      /* 布局坐标已是"逻辑坐标 + 缩放前"，s=1 */
        fdView.y = pr2.height / 2 - ay;
        fdApplyView();
        flushCull('resetView-fallback');
        centered = true;
      }
    }
    syncFdBoxes();
    /* 【tmwgi8p27】还原之后把内容推出悬浮工具栏的覆盖区（老板口径：默认状态就不许遮挡内容）。 */
    const pushed = clearOfFloatingBar();
    setStatus(centered ? ('已还原视图：100% 缩放，根节点居中' + (pushed ? '（已让开左侧工具栏 ' + pushed + 'px）' : '')) : '还原视图没成功：找不到根节点的位置');
  }

  /** 全部展开。⚠️ 【MS3】图形档的画布是 SVG（节点可见性由 `expanded` 现算）⇒ 展开/收起之后要
   *  让图渲染层重画一次（树形档 `MM.refreshDiagram` 是 no-op：它先按能力判）。
   *  这一句**不写盘**（只读序列化产物）；`expanded` 的落盘仍走既有保存路径，语义一个字没变。 */
  /** 【tmw9avlu9】平树「收起到树根」的视觉开关（样式在 style.css 的 mm-folded-root）。
   *  为什么必须再加这一层：只改库的 layout.visible 会**被重绘吃掉** —— 实测 set_visible+relayout 后
   *  DOM 上 display=none 只维持一拍，refreshDiagram()/重绘又把 560 个节点点亮（老板真帧为证）。
   *  类名挂在容器上不会被库动，CSS 的 !important 压过库写在元素上的 inline style。 */
  function foldRootClass(on) {
    const c = document.getElementById('mindmap-container');
    if (!c || !c.classList) return false;
    if (on) c.classList.add('mm-folded-root'); else c.classList.remove('mm-folded-root');
    return c.classList.contains('mm-folded-root');
  }

  /* 【tmw9jqxyt】把「平树兜底的收起」解开 —— **唯一实现**。
   * 为什么单独抽出来：`collapseAll()` 对平树（root + N 个叶子，如 `学习链路-7书` 560 步）走的是
   * **兜底路径**（`layout.set_visible(root.children,false)` + 容器类 `mm-folded-root`），
   * 那条路径**没有**写任何节点的 `expanded`；于是"搜索 → 点结果 → 跳到被收起的叶子"时：
   *   `expandAncestors` 只对祖先调 `expand_node`，而库的 `expand_node(root)` 对 `isroot` **直接 return**
   *   ⇒ 没人把 `set_visible(...,false)` 与那个 CSS 类解掉 ⇒ 目标 `offsetParent === null`，
   *   点了等于没反应（dev-renderer 真帧复现的就是这一条）。
   * 所以跳转前必须先解锁，且**只在上次确实藏过时才做**（否则大图白跑一次 set_visible+relayout）。 */
  function unfoldRootIfHidden() {
    const jm = state.jm;
    let did = false;
    try { if (foldRootClass(false)) did = true; } catch (e) { /* 容器还没建 */ }
    try {
      if (jm && state._rootChildrenHidden) {
        const root = MM.adapter.getNode(jm, 'root');
        if (root && root.children && root.children.length) {
          jm.layout.set_visible(root.children, true);
          jm.view.relayout();
        }
        state._rootChildrenHidden = false;
        did = true;
      }
    } catch (e) { state._rootChildrenHidden = false; }
    return did;
  }

  function expandAll() {
    const jm = state.jm;
    if (jm) {
      MM.adapter.expandAll(jm);
      /* 【tmw9avlu9】平树兜底：收起时我们把根的孩子整片藏了（见 collapseAll 的注释），
       * 库的 `expand_all()` 只认 `expanded`，不会把我们藏掉的那批重新点亮 ⇒ 这里再点一次。
       * 【tmw9jqxyt】这段已抽成 `unfoldRootIfHidden()`（跳转走同一份，避免两处各写一遍）。 */
      unfoldRootIfHidden();
      if (MM.scheduleViewStateSave) MM.scheduleViewStateSave();
      setStatus('已全部展开');
    }
    if (MM.refreshDiagram) MM.refreshDiagram();
  }
  /** 收起（v0.16.2 修复）：jm.collapse_all() 会把 root 也折叠 → 容器根隐藏后
   *  什么都看不到（用户实测）。改为只收起**顶层主题**（root 保持展开），
   *  即"收起到树根"：主题的孙辈及以下全部收进主题节点。
   *
   *  【tmw9avlu9】**平树兜底**（老板实测"点了没反应"的真因）：
   *  `学习链路-7书` 这类项目的结构是 **root + 560 个叶子**（只有 root 有孩子）。
   *  本库的 `collapse_node` 对 `isroot` **直接 return**（见 vendor/jsmind.js 的
   *  `collapse_node(e){ ... if(e.isroot) return; ... }`）⇒ 顶层主题全是叶子、又没有可折的根，
   *  于是 `n` 恒为 0、界面文案"没有可收起的主题"、**画面一个像素都不变**。
   *  兜底：直接把 root 的孩子整片置为不可见（`layout.set_visible(children,false)` + 重排），
   *  这就是人眼里的"收起到树根：只剩根节点"。`expandAll()` 里对应地再点亮回来。 */
  function collapseAll() {
    const jm = state.jm;
    if (!jm) return;
    const root = MM.adapter.getNode(jm, 'root');
    let n = 0;
    (root.children || []).forEach((tp) => {
      if (MM.adapter.getNode(jm, tp.id).children && MM.adapter.getNode(jm, tp.id).children.length) {
        MM.adapter.collapseNode(jm, tp.id);
        n++;
      }
    });
    if (!n && root && root.children && root.children.length) {
      try {
        jm.layout.set_visible(root.children, false);
        jm.view.relayout();
        /* 库那套只会「一拍有效」：refreshDiagram/重绘会把它点亮（老板真帧证明）⇒
         * 再挂一个容器类名，用 CSS !important 兜住，保证截图里真的只剩根。 */
        foldRootClass(true);
        state._rootChildrenHidden = true;
        n = root.children.length;
      } catch (e) { n = 0; }
    }
    if (MM.scheduleViewStateSave) MM.scheduleViewStateSave();
    setStatus(n ? '已收起到树根（' + n + ' 个主题）' : '没有可收起的主题');
    if (MM.refreshDiagram) MM.refreshDiagram();   // 【MS3】图形档跟着收起（见 expandAll 的注释）
  }

  /* —— 只转发「定义在其他文件」的函数（其他模块后加载，故用包装函数而非解构）—— */
  const setStatus = (text, isErr) => MM.setStatus(text, isErr);
  const save = () => MM.save();
  const positionFloatDetail = () => MM.positionFloatDetail();
  const syncFdBoxes = () => MM.syncFdBoxes();

  /* —— 本文件定义的东西挂到共享命名空间 —— */
  MM.fdPanel = fdPanel;
  MM.fdQ = fdQ;
  MM.fdScrollHost = fdScrollHost;
  MM.fdViewEls = fdViewEls;
  MM.fdViewState = fdViewState;   // 只读：这一层落在哪些元素上 / 页面上同名元素几个 / 各自的 transform
  MM.fdApplyView = fdApplyView;
  MM.pinViewOffset = wrapLayoutAnchor;           // 兼容旧名（实为"重排锚点保持"，见函数头注释）
  MM.wrapLayoutAnchor = wrapLayoutAnchor;
  MM.resetLayoutAnchor = resetLayoutAnchor;
  MM.neutralizeScroll = neutralizeScroll;
  MM.zoomViewAt = zoomViewAt;
  MM.setViewScale = setViewScale;
  MM.setViewTransform = setViewTransform;   // 精确设 (s,x,y)：fit「刚好框住这些节点」用（app-related.js）
  MM.centerOnNode = centerOnNode;           // 把某个节点摆进视口（**唯一**实现；站内链接跳转用它）
  MM.getPanState = getPanState;
  /* ================= 导出用「整棵树占地」的唯一实现（2026-11-06 / tmw4x7y4s） =================
   * 为什么要有它：`--export-image` 原来在 main.js 里自己拿 `jmnode` 的 rect 求并集 ——
   * 而**内嵌块不在 jmnode 的盒子里**：`jmnode.mm-embed-host` 是 `overflow: visible`，
   * 块 `.mm-embed-block` 是 `position:absolute; left/top:50%; translate(-50%,-50%)`
   * ⇒ `jmnode.getBoundingClientRect()` **量不到块伸出去的那部分**。
   * 实测症状（老板给的读数）：893×250，右边被切。
   * 口径：取并集的元素 = `jmnode` **并上**它内部的 `.mm-embed-block`（chart/svg/layered/ui 四类块
   * 都是这一个类名，所以一处就够）。
   * 返回形状与 main.js 原来的脚本**逐字段相同**（`inner/panel/bbox/n/zoom`），再补两个读数
   * `blocks`（并进来几个块）与 `oversize`（是否已经超出导出上限，供上层给警告而不是静默裁）。
   */
  function exportTreeBounds() {
    const jm = state.jm;
    if (!jm || !jm.view || !jm.view.e_panel) return { ok: false, reason: '导图还没渲染（jm/e_panel 缺失）' };
    const panel = jm.view.e_panel;
    const pr = panel.getBoundingClientRect();
    const SEL = 'jmnode, .mm-embed-block';
    const all = panel.querySelectorAll(SEL);
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    let n = 0, blocks = 0;
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el.getClientRects().length === 0) continue;          // 主题模式里被隐藏的容器根不算
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      n += 1;
      if (el.classList && el.classList.contains('mm-embed-block')) blocks += 1;
      if (r.left < x1) x1 = r.left;
      if (r.top < y1) y1 = r.top;
      if (r.right > x2) x2 = r.right;
      if (r.bottom > y2) y2 = r.bottom;
    }
    if (!n) return { ok: false, reason: '面板里没有可见节点' };
    const pan = getPanState();
    return {
      ok: true,
      inner: { w: window.innerWidth, h: window.innerHeight },
      panel: { x: pr.left, y: pr.top, w: pr.width, h: pr.height },
      bbox: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 },
      n: n, blocks: blocks, zoom: pan ? pan.s : 1
    };
  }

  /* ================= 画布键盘可达性（2026-11-06 / tmw4yy6yt） =================
   * 用户口径：层级操作**不能只靠鼠标**。键位（全部只在"焦点在画布节点上"时生效）：
   *   · `↑` / `↓` —— 在本节点的**兄弟**之间移动焦点（到头停住，不环绕：环绕会让人失去方位感）
   *   · `Home` / `End` —— 跳到第一个 / 最后一个兄弟
   *   · `←` —— **收起到父**：先折叠当前节点（若展开着），焦点交给父节点
   *   · `→` —— **展开**：当前折叠就展开；已经展开了就走向第一个子节点（等于"往里走一层"）
   * 为什么要一个**纯函数** `keyboardNavTarget()`：键位语义是"从当前节点算下一个节点"，
   * 与 DOM 焦点无关 ⇒ 可以脱离 Electron 用假树跑单测（本卡环境起不了应用，读数靠它）。
   * 返回 `{ id, action }`：`action` ∈ focus / collapse-to-parent / expand / expand-then-focus-child。
   */
  const KEY_NAV = { ArrowUp: 1, ArrowDown: 1, Home: 1, End: 1, ArrowLeft: 1, ArrowRight: 1 };

  function keyboardNavTarget(jm, curId, key) {
    const ad = MM.adapter;
    if (!ad || !jm || !ad.getRoot) return null;
    const root = ad.getRoot(jm);
    if (!root) return null;
    const cur = (curId && ad.getNode) ? ad.getNode(jm, curId) : null;
    const base = cur || root;
    const kids = (n) => (n && Array.isArray(n.children)) ? n.children.filter(Boolean) : [];
    const parentOf = (n) => (n && n.parent && n.parent.id) ? n.parent : null;

    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'Home' || key === 'End') {
      const par = parentOf(base);
      if (!par) return null;                       // 根没有兄弟 ⇒ 不动
      const sibs = kids(par);
      const i = sibs.findIndex((x) => String(x.id) === String(base.id));
      if (i < 0) return null;
      let j = i;
      if (key === 'ArrowUp') j = Math.max(0, i - 1);
      else if (key === 'ArrowDown') j = Math.min(sibs.length - 1, i + 1);
      else if (key === 'Home') j = 0;
      else j = sibs.length - 1;
      return (j >= 0 && sibs[j]) ? { id: String(sibs[j].id), action: 'focus' } : null;
    }
    if (key === 'ArrowLeft') {
      const par = parentOf(base);
      if (!par) return null;
      return { id: String(par.id), action: 'collapse-to-parent' };
    }
    if (key === 'ArrowRight') {
      const ch = kids(base);
      if (base.expanded === false) return { id: String(base.id), action: 'expand' };
      if (ch.length) return { id: String(ch[0].id), action: 'expand-then-focus-child' };
      return null;                                 // 叶子且已展开 ⇒ 不动
    }
    return null;
  }

  /** 把挂载着的节点标成可聚焦 + 带上 `data-node-id`（视口裁剪后挂载数是个位数~几十，代价可忽略） */
  function markFocusableNodes() {
    const nodes = document.querySelectorAll('jmnode[nodeid]');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const id = el.getAttribute('nodeid');
      if (id && el.getAttribute('data-node-id') !== id) el.setAttribute('data-node-id', id);
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    }
    return nodes.length;
  }

  /** 焦点落到某个节点元素上（找不到就什么都不做：被裁剪掉的节点等它挂回来） */
  function focusNodeEl(id) {
    const el = document.querySelector('jmnode[nodeid="' + String(id).replace(/"/g, '\\"') + '"]');
    if (!el || typeof el.focus !== 'function') return false;
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    return document.activeElement === el;
  }

  /** 键盘 → 动作（DOM 侧控制器）。**只在焦点在画布节点上时接管**，绝不抢输入框/对话框的键。 */
  function onCanvasKeydown(e) {
    if (!e || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key;
    if (!KEY_NAV[key]) return;
    const t = e.target;
    const host = (t && t.closest) ? t.closest('jmnode[nodeid]') : null;
    if (!host) return;                                // 焦点不在画布节点上 ⇒ 不管
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || (t.isContentEditable === true)) return;
    const jm = state.jm;
    const curId = host.getAttribute('nodeid');
    const next = keyboardNavTarget(jm, curId, key);
    if (!next) { e.preventDefault(); return; }        // 到头了：吃掉键，别让页面滚动
    e.preventDefault();
    if (next.action === 'collapse-to-parent') {
      if (MM.adapter && MM.adapter.collapseNode) { try { MM.adapter.collapseNode(jm, curId); } catch (err) { /* 已是折叠态 */ } }
    } else if (next.action === 'expand' || next.action === 'expand-then-focus-child') {
      if (MM.adapter && MM.adapter.expandNode) { try { MM.adapter.expandNode(jm, next.action === 'expand' ? curId : curId); } catch (err) { /* 已是展开态 */ } }
    }
    if (MM.adapter && MM.adapter.selectNode) { try { MM.adapter.selectNode(jm, next.id); } catch (err) { /* 选中失败不阻断焦点 */ } }
    focusNodeEl(next.id);
  }

  function bindCanvasKeyboard() {
    if (typeof document === 'undefined') return;
    markFocusableNodes();
    if (bindCanvasKeyboard.bound) return;
    bindCanvasKeyboard.bound = true;
    document.addEventListener('keydown', onCanvasKeydown);   // 冒泡段：先让输入框/对话框自己处理
    /* 渲染/裁剪会换掉元素 ⇒ 每次挂载后补一次属性（幂等，代价与挂载数同阶） */
    if (typeof MutationObserver === 'function' && document.body) {
      const mo = new MutationObserver(() => { markFocusableNodes(); });
      try { mo.observe(document.body, { childList: true, subtree: true }); } catch (e) { /* 观察失败不影响键位 */ }
    }
  }

  MM.keyboardNavTarget = keyboardNavTarget;   // 纯函数：唯一实现（单测从源文件抠出来跑）
  MM.markFocusableNodes = markFocusableNodes;
  MM.bindCanvasKeyboard = bindCanvasKeyboard;
  MM.exportTreeBounds = exportTreeBounds;   // 唯一实现；main.js 的导出量尺优先用它
  /* 滚轮路由的唯一实现搬到了 `renderer/wheel-routing.js`（纯判定、可单测）；这里不再另存一份。 */
  MM.setDragMode = setDragMode;
  MM.dragModeActive = dragModeActive;
  MM.getDragTreeRoot = getDragTreeRoot;
  MM.dragModeKind = dragModeKind;            // 'move' / 'reorder' / 'reparent'（断言用它分辨三档）
  MM.reorderState = reorderState;            // 重排拖动的现状读数（目标 / 落位 / 上界）
  MM.reorderCancel = reorderCancel;          // 收尾/取消（清 DOM + 复位，不拆成两份）
  MM.reparentState = reparentState;          // 【R2 期 4 · f】重挂拖动的现状读数（目标 / 压着的节点）
  MM.reparentCancel = reparentCancel;        // 收尾/取消（与 reorderCancel 同一份清理，不拆成两份）
  MM.treeRootOf = treeRootOf;
  MM.applyTreeOffsets = applyTreeOffsets;
  MM.applyTreeOffsetTo = applyTreeOffsetTo;   // 单个元素的偏移（F-032：元素"挂回"时补 transform 的唯一实现）
  MM.treeOffsetOf = treeOffsetFor;            // 某个节点的累计树偏移（只读；视口裁剪判窗口要用它）
  /* 【2026-11-24】两个补充出口，都是**既有实现**的直接转发（没有新逻辑、没有第二份记账）：
   *   · `nudgeOffsetRoot` —— 偏移推进的唯一实现；块本体拖动（`renderer/embed-block.js`）
   *     松手时用它把"这一次的屏幕位移"一次性记进同一格树偏移（内部 `/fdView.s` ⇒ 缩放正确）；
   *   · `ownOffsetOf`    —— 那一格**自己**的偏移（不含祖先），拖动起势的快照要用它；
   *     `treeOffsetOf` 是"到根这条路上的和"，拿它当 base 会把祖先那一段吃掉。 */
  MM.nudgeOffsetRoot = nudgeOffsetRoot;
  MM.ownOffsetOf = ownOffsetFor;
  MM.clearTreeOffsets = clearTreeOffsets;
  MM.getTreeOffsets = getTreeOffsets;   // 序列化取偏移的唯一入口（app-core.js 的 serializeTree）
  MM.getNodeOffsets = getNodeOffsets;   // 同上，另一桶（更深子树根 ⇒ meta.nodeOffsets）
  MM.hasOwnOffset = (id) => !!ownOffsetFor(id);   // 右键菜单「移回自动布局」的显示条件
  /* 【tmwbiwxod · 单向数据流】小地图的**唯一触发点**：谁改了布局，谁在改完之后调它一次。
   * 它把"当前树 + 当前视口"读成数据，push 给纯渲染的小地图（模块内不再自己找数据、不再轮询/补画）。
   * 调用点：fdApplyView（拖/缩放）、重排（syncFdBoxes 之后）、展开收起、懒补层、侧栏宽度变化。
   * 不读 jm 的时候返回 {count:0} —— 便于断言。 */
  let mmMinimapSyncCount = 0;
  function mmMinimapSync() {
    try {
      if (!MM.minimap || !MM.minimap.push) return { count: 0, why: "no-minimap" };
      const jm = state.jm;
      const rects = [];
      if (jm && jm.mind && jm.mind.nodes) {
        const ns = jm.mind.nodes;
        for (const k in ns) {
          const v = ns[k] && ns[k]._data && ns[k]._data.view;
          if (!v || v.abs_x === undefined) continue;
          /* 【tmwbu1rru ③】带 label 与层级：小地图据此在色块上画文字、按层级配色 */
          let depth = 0;
          let pn = ns[k];
          while (pn && pn.parent) { depth++; pn = pn.parent; }
          /* 【tmwbu1rru ①】abs_x/abs_y 是**自动布局**坐标，拖动只改偏移（CSS transform）⇒ 要把偏移加上，
           * 否则拖完节点小地图纹丝不动（实测：canvas 像素签名前后完全相同）。
           * 【tmwbyn9r0】必须加**整条祖先链的和**（`treeOffsetFor`），不是"自己那一格"：
           *   画布上每个节点的 transform 是 `treeOffsetFor(id)`（祖先偏移相加，见 applyTreeOffsetTo），
           *   而 `ownOffsetOf` 只回自己那一项 ⇒ 拖**带子树的根**时，子节点在画布上跟着走了、
           *   在小地图里却原地不动（"拖动后小地图不更新"的另一半）。两处用同一份真值，别再各算一套。 */
          /* 【tmweupaxv ②】折叠态要能在缩略图上看出来：**不可见的节点不推**。
           * 否则被收起的子树仍在 mind.nodes 里、abs_x 还是旧值 ⇒ 缩略图"永远展开"。 */
          /* 【tmweupaxv】可见性**按 DOM 判**：折叠走的是 `layout.set_visible(children,false)`，
           * 实测 `layout.is_visible` 仍返 true（expanded 7 → folded 7），而 DOM 里那些 jmnode 已经没盒子了。 */
          try {
            /* 【tmwn4eko1 · collapseTruth】判"画布上它现在是不是真看得见"：
             *   ① 在 DOM 里（未被裁剪摘掉）⇒ 看有没有布局盒（折叠 = display:none ⇒ 0 盒）；
             *   ② 被裁剪摘掉了 ⇒ 向裁剪模块要那个暂存元素，看它自己的 style.display（折叠时是 none）。
             *   ⚠️ 原来"查不到就照推"会把**收起且被摘掉**的子树全推给小地图 ⇒ 缩略图永远"全部展开"。 */
            var domEl = document.querySelector('jmnode[nodeid="' + ns[k].id + '"]');
            if (!domEl && MM.cullNodeEl) { try { domEl = MM.cullNodeEl(ns[k].id) || null; } catch (e) { domEl = null; } }
            /* 【tmwn4eko1】判据走纯函数 `MMMinimapBounds.pushVisible()`（与单测同一实现）：
             * 折叠(display:none) / 没建过 ⇒ 不推；被视口裁剪摘掉但逻辑可见 ⇒ 照推。 */
            if (!window.MMMinimapBounds || !window.MMMinimapBounds.pushVisible) {
              if (domEl && domEl.parentNode && domEl.getClientRects().length === 0) continue;
            } else {
              var __ok = window.MMMinimapBounds.pushVisible({
                hasEl: !!domEl,
                display: domEl && domEl.style ? String(domEl.style.display || '') : '',
                attached: !!(domEl && domEl.parentNode),
                rectCount: domEl && domEl.getClientRects ? domEl.getClientRects().length : 0
              });
              if (!__ok) continue;
            }
          } catch (e) { /* 判不出来就照推（宁可多画，不可白屏） */ }
          const off = treeOffsetFor(ns[k].id) || { x: 0, y: 0 };
          /* 【tmweupaxv】parent 不在这里算：`minimap.js` 的 fillParents() 统一补（一处实现）。 */
          rects.push({ id: ns[k].id, x: v.abs_x + (off.x || 0), y: v.abs_y + (off.y || 0), w: v.width || 1, h: v.height || 1,
            label: String(ns[k].topic || ''), depth: depth });
        }
      }
      const pan = (MM.getPanState && MM.getPanState()) || { s: 1, x: 0, y: 0 };
      mmMinimapSyncCount++;
      const r = MM.minimap.push(rects, { s: pan.s, x: pan.x, y: pan.y });
      /* 【tmweld6m1】自愈补推：打开项目时布局是**分批**完成的 —— 首次 push 可能只拿到几个坐标
       * （实测 162 节点项目只推了 **7** 条，之后再没人推 ⇒ 缩略图等于空白）。
       * 这里比较"推出去的条数"与"节点总数"：不足 80% 就排一次补推（最多 8 次、每次 200ms），
       * 布局补齐后自然停下（条数够了就不再排）。 */
      var totalNodes = 0;
      if (jm && jm.mind && jm.mind.nodes) { for (var _k in jm.mind.nodes) totalNodes++; }
      var pushedCount = (r && r.count) || 0;
      /* 【tmweld6m1 · 整树口径】未实例化节点（pendingSubtrees）没有 DOM 坐标 ⇒ 用共享估算器
       * （`src/minimap-bounds.js` 的 EST_NODE_W/H/COLS，与纯函数单测**同一套常量**）把它们按网格
       * 补在已实例化内容的右侧，并入 rects。这样缩略图显示的是整棵树，而不是"已铺开的几个"。 */
      try {
        if (pendingN > 0 && window.MMMinimapBounds && typeof window.MMMinimapBounds.EST_NODE_W === 'number') {
          var B = window.MMMinimapBounds;
          var maxY = 0, maxX = 0;
          rects.forEach(function (q) { if (q.y + q.h > maxY) maxY = q.y + q.h; if (q.x + q.w > maxX) maxX = q.x + q.w; });
          var i2 = 0;
          for (var _pid in (MM.getState().pendingSubtrees || {})) {
            var col = i2 % B.EST_COLS, row = Math.floor(i2 / B.EST_COLS);
            rects.push({ x: maxX + B.EST_NODE_W + col * B.EST_NODE_W, y: row * B.EST_NODE_H,
              w: B.EST_NODE_W, h: B.EST_NODE_H, label: '', depth: 2, estimated: true });
            i2++;
          }
        }
      } catch (e) { /* 估算失败就用已实例化的那批 */ }
      /* 【tmweld6m1 · 口径 A】条数明显少于**整棵树**时，改走"整树口径"：
       * `MM.minimap.refresh()` 内部用 boundsOfAll()（带 pending 估算），能把未实例化节点也画进去。
       * 只用 jm.mind.nodes（已实例化）会让缩略图只剩 7 个节点 ⇒ 用户以为树就这么点。 */
      var pendingN = 0;
      try { var _st = MM.getState && MM.getState(); pendingN = (_st && _st.pendingSubtrees) ? Object.keys(_st.pendingSubtrees).length : 0; } catch (e) {}
      /* 【tmweld6m1】这里**不再**调 MM.minimap.refresh()：它走 fit→boundsOfAll→lazyMaterialize→relayout
       * → 又回到 mmMinimapSync ⇒ 首帧无限递归，渲染主线程卡死、整页空白（2026-11-13 实测）。
       * 整树口径改由上面的"补估算矩形"承担，不重入画布。 */
      /* 【tmweld6m1】不只盯大项目：只要"推出去的条数"明显少于已实例化节点数（或干脆 0），就补推。 */
      if (totalNodes > 0 && pushedCount < totalNodes * 0.8) {
        mmMinimapSync.retry = (mmMinimapSync.retry || 0) + 1;
        if (mmMinimapSync.retry <= 12) {
          setTimeout(function () { try { mmMinimapSync(); } catch (e) { /* 补推失败不影响画布 */ } }, 200);
        }
      } else { mmMinimapSync.retry = 0; }
      return { count: pushedCount, calls: mmMinimapSyncCount, total: totalNodes };
    } catch (e) { return { count: 0, why: "throw:" + ((e && e.message) || e) }; }
  }
  /* 【tmwbu1rru ①】给"高频改动"用的节流同步：一帧最多一次 */
  function queueMinimapSync() {
    if (queueMinimapSync.q) return;
    queueMinimapSync.q = true;
    const run = () => {
      if (!queueMinimapSync.q) return;      // 另一条路已经跑掉了
      queueMinimapSync.q = false;
      try { mmMinimapSync(); } catch (e) { /* 忽略 */ }
    };
    /* 【tmweld6m1】只挂 rAF 有个坑：窗口不可见/被遮挡时 rAF 会被暂停 ⇒ 排队那次永不执行
     * ⇒ 表现是"位置变了、缩略图没跟上"（实测 setTreeOffsets 后 700ms，push 里的 x 还是旧值）。
     * 加一个定时器兜底，哪个先到算哪个（run 内有幂等判断，不会跑两次）。 */
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    setTimeout(run, 120);
  }
  MM.minimapSync = mmMinimapSync;
  MM.queueMinimapSync = queueMinimapSync;
  MM.minimapSyncCalls = () => mmMinimapSyncCount;
  MM.mmMinimapKick = mmMinimapSync;   /* 兼容上一轮的调用名 */

  /* 【tmwbu1rru ①】拖节点/恢复偏移都会走 setTreeOffsets ⇒ 末尾同步一次小地图 */
  MM.setTreeOffsets = function () { const r = setTreeOffsets.apply(null, arguments); try { if (MM.queueMinimapSync) MM.queueMinimapSync(); } catch (e) { /* 忽略 */ } return r; };   // 打开项目/undo 后从 meta.themeOffsets + meta.nodeOffsets 恢复
  MM.themeSideOf = themeSideOf;         // 顶层主题分侧现状（右键菜单文案 + 断言）
  MM.setThemeSide = setThemeSide;       // （a）方向入口：只对顶层主题开放（见函数头）
  MM.computeTreeBounds = computeTreeBounds;
  MM.showTreeOutline = showTreeOutline;
  MM.syncTreeOutline = syncTreeOutline;
  MM.hideTreeOutline = hideTreeOutline;
  /** ⑥ Ctrl+点击：把一个节点**加入/移出**选区（不打开详情框 ✓ 用户反馈⑥的多选入口之一）。
   *  与框选共用同一个选区模型（`applySelection`）⇒ 虚线框、右键菜单、AI 提问看到的都是同一份 ✓
   *
   *  ⚠️ **判据与并集的基都必须是「原始命中集」`fdSelectionRaw`（本轮真机缺陷的根因）**：
   *  原先用裁剪集 `fdSelection` 判"这个节点在不在选区里"，而裁剪集是**给树操作定义的口径**
   *  （剔父冗余 + 同父只留一组）—— 父节点也在选区时，它的**子节点会被整个剔出去**
   *  ⇒ 于是：① 再 Ctrl 点一次那个子节点**取消不掉**（判"不在选区"⇒ 又加一遍）；
   *          ② 下一次点别的节点时，`fdSelection.concat([id])` 会把它**冲掉**（描边凭空消失）✗。
   *  真机复现（`scripts/smoke/36-real-input.js` ②③，真鼠标事件 + 像素判据）：
   *    Ctrl 点 wlan-book → wlan-01（它的子）→ comp-net ⇒ raw 变成 [wlan-book,comp-net]，
   *    **wlan-01 的虚线描边消失**、工具条 N=2（用户点了 3 个）；
   *    再 Ctrl 点 wlan-01 ⇒ raw 仍是 [wlan-book,wlan-01]（取消不掉）。
   *  ⇒ 用户要的是"我点过谁，谁就带描边"（"全部都包住"）⇒ **唯一真源只能是 raw** ✓ */
  function toggleNodeSelection(id) {
    if (!id) return { kept: 0, added: false };
    const has = fdSelectionRaw.indexOf(id) >= 0;
    const next = has ? fdSelectionRaw.filter((x) => x !== id) : fdSelectionRaw.concat([id]);
    // raw = next（未裁剪 ✓）⇒ paintRawSelection 会给**每一个**被选中节点描边（"全部都包住" ✓）；
    // hideBox：Ctrl 加选不画大虚线框 ✓（大框是框选的概念 ✓）
    const res = applySelection(next, next, { hideBox: true });
    // 状态里报**原始命中数**（= 用户看到的描边数 ✓）；批量操作作用几个也如实说 ✓
    setStatus(has ? ('已从选区移除（剩 ' + fdSelectionRaw.length + ' 个）')
      : ('已加入选区（共 ' + fdSelectionRaw.length + ' 个已描边' + (res.kept !== fdSelectionRaw.length ? '；批量操作按其所属树取 ' + res.kept + ' 个' : '') + '；Ctrl+点击可加/减、右键可批量操作）'));
    return Object.assign({ added: !has }, res);
  }

  /** P7：向主进程要"落点回执"（抽成 MM 上的小函数 ⇒ 冒烟可替换它来判"回执驱动投喂"这条接线 ✓）。
   *  没有桌面 API（纯浏览器里跑）⇒ 返回 null（= 没有回执 ⇒ 不投喂 ✓ 不静默假成功 ✗）。 */
  function requestSelDropVerdict(pt) {
    if (window.desktop && window.desktop.dsh && window.desktop.dsh.selDragEnd) return window.desktop.dsh.selDragEnd(pt);
    return null;
  }
  MM.requestSelDropVerdict = requestSelDropVerdict;
  /* 主进程 → 渲染层的**终点通知**（`dsh-sidebar:sel-drop`，通道与 key 一个都没新增）。
   * 两种载荷，语义不同：
   *   · `ids` 非空 ⇒ **投喂**（把这一批送进侧栏输入框，走同一条 sendNodesToSidebar ✓）；
   *   · `ids` 为空 ⇒ **"这次拖拽结束了，但没有投喂"**（2026-10-38 加）：
   *     松手发生在原生视图上（DSH 内容页 / 控制栏页）时渲染层收不到 mouseup，而拖动期间它**已经
   *     实时改过**内存里的偏移 ⇒ 不还原的话，规格"松在内置 dsh 相当于不修改位置"就是假的
   *     （节点会停在半路）。空载荷因此必须**先取走拖拽状态再还原偏移**。
   * 注册在 IIFE 顶层：只绑一次 ✓ 且与 fdSelDrag 同作用域 ✓。preload 老版本没这个 key 时退化为
   * 「只有页面内松手才送」✓，并留一句日志（不静默 ✗）。
   * ⚠️ 上游**只有一个**了：侧栏带上那两张原生页报的 mouseup（2026-10-38 删掉了 dwell 那条"悬停当松手"）。
   *    上游是"只投一次"的闸所在（main.js 的 st.ended / st.fired）⇒ 这边收到就投，不再去重
   *    （再叠一层去重会让"到底谁负责"变成两处判断 —— 那种"两处表达同一件事"正是本工程反复治的病）。 */
  if (window.desktop && window.desktop.dsh && window.desktop.dsh.onSelDrop) {
    try {
      window.desktop.dsh.onSelDrop((ids) => {
        /* 【2026-11-05】浮框（节点详情 / 关联笔记）拖到原生侧栏：上报的是一个**合成 id**
         * （`fdbox:node:<id>` / `fdbox:assoc:<id>`）—— 先交给浮框那一路认领；
         * 认领了就直接返回，**不许**掉进下面的 `feedSelDrop`（那不是节点 id，送过去只会得到空文本）。
         * 判据/投喂的实现在 `renderer/app-detail-drag.js` 的 `fdDropFromSidebarIds`（一处）。 */
        if (ids && ids.length && MM.fdDropFromSidebarIds && MM.fdDropFromSidebarIds(ids)) return;
        /* 空载荷 = "这次拖拽结束了，但没投喂"（松在原生视图上 / 主进程 30s 兜底都会发它）。
         * 浮框那条路**也必须**收掉自己：否则 `fdDrag` 与 `dragging` 类会一直挂着，
         * 用户回来一点就"粘住"（这条是"只处理投喂那一半"的漏，2026-11-05 补）。 */
        if ((!ids || !ids.length) && MM.fdEndDragIfArmed && MM.fdEndDragIfArmed()) return;
        const d = fdSelDrag;          // ★ 先取走：还原偏移要用它（含 snap）
        fdSelDrag = null;
        /* 「投喂守卫」：**空 ids 绝不是一次投喂**（它是"结束但没投喂"）。这个字面量是判据的锚
         * （`tests/sel-drag-ghost-mirror.test.js` 用它证明"空批不许进侧栏输入框"），别改写形状。 */
        if (ids && ids.length) feedSelDrop(ids);
        const willFeed = !!(ids && ids.length);
        /* 【2026-11-02 规格反转的**跨视图那一半**】"投喂 ≠ 移动"在**页面内**收尾
         * （`selDragDrop` ② 那条页面内收尾：先投喂、再把偏移还原）已经成立；
         * 但松手落在原生视图上时渲染层**收不到 mouseup** ⇒ 这条通知是它唯一的机会。
         * 漏掉的后果实测（域 30 D3-b 第 3 格）：节点既被送进侧栏、又停在了半路
         * （偏移 125,-437 → 拖到 1085,-414 不回来）。
         * ⇒ **还原只保留下面这一处调用**：投喂与不投喂两条路都要还原，只是原因不同。一处调用点既是
         *   "同一份规则不分叉"，也保住了判据的判别力 —— 两处调用（或**注释里也写着那个函数名**）时，
         *   判据替换掉一处、另一处还在，"删掉还原必然变红"这条自检就失效了（实测：本文件因此红过一条单测）。 */
        if (d && d.armed) {
          const back = restoreSelDragOffset(d);
          console.log(willFeed
            ? '[sel-drag] 主进程报"投喂 ' + ids.length + ' 个"（终点在原生视图上）⇒ 偏移已还原'
              + (back ? '' : '（这一拖没有偏移根 ⇒ 本来就不移动：多选）')
            : '[sel-drag] 主进程报"结束但没投喂" ⇒ 还原偏移' + (back ? '已执行' : '（这一拖没有偏移根）'));
        }
      });
    } catch (e) { console.log("P7 跨视图兜底接线失败：" + ((e && e.message) || e)); }
  }
  /* 「圆钮贴哪边」的判定**已搬走**：它属于圆钮自己 —— 见 app-assoc.js 的 MM.layoutRelShowBtn，
   * 由 MM.syncFdSatellites 一处调用（一份事实一处实现 ✓）。
   * 搬走的理由（实测）：圆钮原先写在详情框里、位置"交回 CSS"（left:-54px），于是被**框自己的**
   * overflow:hidden 裁掉 —— 而 getBoundingClientRect() 看不出被裁，断言一直绿。
   * 现在它挂在卫星浮层里、位置**显式**由框的 frame 算出（.review/20261009-圆钮工具栏绑定/probe-clip.js）。 */
  MM.toggleNodeSelection = toggleNodeSelection;
  MM.clearSelection = clearSelection;
  /* 画布「鼠标拖拽残留状态」的读数与复位（2026-11-05）：判据与调用点写在函数头注释里。 */
  MM.canvasMouseState = canvasMouseState;
  MM.resetCanvasMouseState = resetCanvasMouseState;
  MM.applySelection = applySelection;
  MM.refreshSelectionOutline = refreshSelectionOutline;
  MM.nodeSelectedBy = nodeSelectedBy; // 冒烟断言用（纯几何判定）
  MM.getSelection = () => ({
    count: fdSelection.length,
    ids: fdSelection.slice(),
    groups: selectionByParent()
  });
  /** 「现在有没有选区」= **有没有节点被描边** ⇒ 真源是原始命中集（`fdSelectionRaw`）。
   *  原先读裁剪集：父与子一起选中时子会被剔掉 ⇒ 某些组合下"画面明明有描边、这里说没有"
   *  ⇒ 工具条 `barTargets()` 会退回单节点分支（N 与实际参与提问的集合对不上 ✗）。
   *  （`fdSelection` 仍是**树操作**的口径 —— 收起/拖动/右键批量都按它 ✓ 两者分工不同，别合并 ✗） */
  MM.hasSelection = () => fdSelectionRaw.length > 0;
  MM.selectionHitTest = selectionHitTest;
  MM.dragSelection = dragSelection;
  /* 「直接拖」的现状读数（给冒烟断言用；只读，不参与任何判定 —— 先例：MM.selDropStats）。
   * 为什么必须有：这一批的真缺陷是"按下去了却什么都没发生"，而那件事在 DOM 上完全看不出来
   * （既没有异常、也没有状态栏）。没有这个读数就只能靠猜是哪一段没接上 ✗。 */
  MM.selDragState = () => (fdSelDrag ? {
    armed: !!fdSelDrag.armed,
    from: { x: fdSelDrag.x0, y: fdSelDrag.y0 },
    at: { x: fdSelDrag.x, y: fdSelDrag.y },
    kind: fdSelDrag.subject ? fdSelDrag.subject.kind : null,
    count: fdSelDrag.subject ? fdSelDrag.subject.count : 0,
    offsetRoot: fdSelDrag.subject ? fdSelDrag.subject.offsetRoot : null,
    toDsh: fdSelDrag.subject ? canDropToDsh(fdSelDrag.subject) : null,
    /* 虚影外观有没有报上去 / 报的是什么（D2 的读数：证明"起势那一刻真的读了节点外观"） */
    look: fdSelDrag.subject && fdSelDrag.subject.look ? {
      w: fdSelDrag.subject.look.w, h: fdSelDrag.subject.look.h,
      n: (fdSelDrag.subject.look.cards || []).length,
      texts: (fdSelDrag.subject.look.cards || []).map((c) => c.text),
      cssKeys: (fdSelDrag.subject.look.cards && fdSelDrag.subject.look.cards.length)
        ? Object.keys(fdSelDrag.subject.look.cards[0].css || {}).length : 0
    } : null,
    snap: fdSelDrag.snap, pendingClear: !!fdSelDrag.pendingClear
  } : null);
  /* ★ D4 的读数（只读，不参与判定）：拖拽结束了几次、补发的那次 click 被吞掉几次。
   * 为什么必须可读：D4 的判据是"详情面板开合不变"，而"没开"也可能只是"开了又关" ——
   * 只有这个计数能分开"它压根没到那条处理器"与"它到了、被别人关掉了"。 */
  MM.selDragClickState = () => ({
    pending: fdSelDragClickSwallow, armed: fdSelDragClickCounts.armed, swallowed: fdSelDragClickCounts.swallowed
  });
  MM.collapseSelection = collapseSelection;
  MM.expandSelection = expandSelection;
  MM.bindViewportControls = bindViewportControls;
  MM.centerOnRoot = centerOnRoot;
  MM.fdIsThemeMode = fdIsThemeMode;
  MM.isThemeMode = isThemeMode;
  MM.nodeBorderRect = nodeBorderRect;
  MM.nodeBorderRectOf = borderRectOfId;     // 按 id 取边框（挂载 ⇒ 真量；未挂载 ⇒ 裁剪层缓存，同一口径）
  MM.lineParentPoints = lineParentPoints;   // 线端分散的**唯一实现**（断言用它算一份独立读数对照产品）
  MM.setLineEndpointScheme = setLineEndpointScheme;   // 只给判别力证明切口径（默认就是产品口径）
  MM.getLineEndpointScheme = () => fdLineEndpointScheme;
  MM.installRootLineOverride = installRootLineOverride;
  MM.applyRootModeVisual = applyRootModeVisual;
  MM.applyThemeLayout = applyThemeLayout;  MM.applyRootMode = applyRootMode;
  MM.setRootMode = setRootMode;
  MM.structureMode = structureMode;             // 【R5 · R2 期 5】结构轴（树 / 复杂）读数出口
  MM.setStructureMode = setStructureMode;
  MM.resetStructureMode = resetStructureMode;
  MM.resetView = resetView;
  MM.expandAll = expandAll;
  MM.collapseAll = collapseAll;
  /* 【tmw9jqxyt】跳转前要用的"解锁平树收起"唯一实现（jumpToNode 调它；expandAll 内部也用它） */
  MM.unfoldRootIfHidden = unfoldRootIfHidden;
})();
