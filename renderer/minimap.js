/* ============================================================
 * renderer/minimap.js —— 画布小地图（卡 tmw53z0zt）
 * ------------------------------------------------------------
 * 三件事，只做这三件：
 *   ① 右下角缩略图 + 视口框，可折叠/展开；**偏好存本机**（`localStorage['aimm.minimap']`），
 *      不进项目 JSON（换项目/导出都不带它）。
 *   ② 点/拖缩略图 ⇒ 主画布跳到对应世界坐标（走 `MM.setViewTransform` 这个**唯一**的视图入口）。
 *   ③ 数据只读既有布局：`jm.mind.nodes[*]._data.view` 的 `abs_x/abs_y/width/height`（与 app-core 同一个来源），
 *      不新建第二套坐标；5k 节点只在"树签名变了"时重画一次，平移/缩放只改视口框。
 *
 * 性能口径（判据在 `.review/20261107-minimap/`）：
 *   · 节点绘制 = 一次 `refreshTree()`（O(n)），不在每帧跑；
 *   · 平移/缩放 = 只重画视口框（O(1)），且 500ms 轮询只在面板打开时进行。
 * ============================================================ */
(function (root) {
  'use strict';
  const MM = root.MM = root.MM || {};
  const KEY = 'aimm.minimap';
  /* 【tmwbu1rru ⑤】位图尺寸必须**等于 CSS 显示尺寸**（200×144）。
   * 原来位图是 208×150、CSS 显示 200×144 ⇒ 浏览器把整幅图缩了 200/208，
   * 而蓝框是 DOM 元素、按 CSS 像素定位 ⇒ **框和缩略图内容比例对不上**（老板实测"对不上"就在这）。 */
  /* 【tmwipca86】尺寸可变：200×144 是默认值，不再是常量（右上/左下把手会改它）。 */
  let W = 200, H = 144;
  const REDUCE = () => {
    try { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  };

  let panel = null, canvas = null, ctx = null, boxEl = null;
  let open = true;
  let visible = true;      // 【tmw8uu9sv】整块显示与否（菜单开关）
  let scale = 1, offX = 0, offY = 0;         // 世界 → 画布
  let treeSig = '';
  let lastPaintedCount = -1;
  let lastPushedCount = -1;
  /* 【tmwe6gjea ③】fit() 的读数（原来只赋值、没声明 ⇒ strict 下取不到，getter 会 ReferenceError）。 */
  let lastFit = null;
  let lastTextCount = 0;
  let lastLineCount = 0;   /* 【tmweupaxv】上一次画了几条父子连线（读数用） */   /* 【tmwbu1rru ③】上一次画了几个文字（读数用） */
  let lastRects = [];      /* 【tmwbu1rru ①】上一次推送的矩形（判据据此算缩略坐标） */   /* 【tmwbiwxod】上次真正画进去的节点数（首帧空白自愈用） */
  let lastPan = '';
  let timer = null;

  /* 【tmw8uu9sv】同一个 key 升级成 JSON：{open, visible, xPct, yPct}
   * 兼容旧值：'0' ⇒ {open:false}；'1'/缺失 ⇒ 默认。**不新造 key**。 */
  const PREF_DEFAULT = { open: true, visible: true, xPct: null, yPct: null };
  function prefAll() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(KEY);
      if (raw === '0') return Object.assign({}, PREF_DEFAULT, { open: false });
      if (raw === '1' || raw == null) return Object.assign({}, PREF_DEFAULT);
      const j = JSON.parse(raw) || {};
      return Object.assign({}, PREF_DEFAULT, j);
    } catch (e) { return Object.assign({}, PREF_DEFAULT); }
  }
  /* 【tmwd6j21d/tmwd04qzo】面板固有尺寸（与 style.css 的 #mm-minimap 一致）：
   * applyPct 的首帧兜底与 startPanelDrag 的夹取都要用，所以提到模块级一处定义。 */
  const PANEL_W = 208, PANEL_H = 154;

  /* 【tmwdci9w8】能不能拖到 DSH 侧栏**上面**，看侧栏是什么：
   *   · inFlow（默认）：侧栏是页面里的 <webview>（OOPIF）⇒ DOM 抬 z-index 就能盖住（实测见
   *     .review/20261112-小地图覆盖侧栏/评估.md：红块 z-index 99999 截图盖住了侧栏、elementFromPoint 命中也对）
   *   · overlay（显式回退）：侧栏是主进程的 WebContentsView ⇒ 原生层永远在上面，抬 z-index 没用
   * ⇒ 只在 inFlow 下把小地图的水平夹取放开到**整窗**；overlay 模式仍夹在画布内（拖过去也是白拖）。
   * **只有小地图**这样放开，其它浮动元素不动。 */
  function inFlowOn() {
    try {
      if (window.MM && MM.dshInFlow && MM.dshInFlow.info) {
        var i = MM.dshInFlow.info();
        if (i && i.enabled) return true;
        if (i && i.enabled === false) return false;   /* 明确关着 ⇒ 走 overlay 口径 */
      }
      return !!document.getElementById('dsh-in-flow-col');
    } catch (e) { return false; }
  }
  /** 小地图的水平上限：inFlow 允许压到侧栏带上，overlay 只能停在画布内 */
  /* 【tmwk1gd8b】夹取上限统一按画布可用区（#mindmap-container），不用窗口宽：面板是 position:fixed，
   * style.left 本就是视口坐标（不欠 offsetParent），出错的只是上限用了 innerWidth(1600) ⇒ 拖到 1500 被夹到 1384。 */
  function paneRect() {
    var pane = document.getElementById('mindmap-container');
    if (pane) { var r = pane.getBoundingClientRect(); if (r && r.width) {
      /* 【tmwkel0ge】右/下边界再按**视口**夹一次：侧栏折叠时 #mindmap-container 可能比窗口还宽，
       * 用它的 right 当上限会把小地图放到视口外 ⇒ 窗口最右边闪出横向滚动条。 */
      var iw2 = (root.innerWidth || r.right), ih2 = (root.innerHeight || r.bottom);
      return { left: r.left, top: r.top, right: Math.min(r.right, iw2), bottom: Math.min(r.bottom, ih2) };
    } }
    var iw = (root.innerWidth || 0);
    return { left: 0, top: 0, right: (MM.pageWidth ? MM.pageWidth() : iw), bottom: (root.innerHeight || 0) };
  }
  function maxLeftFor(w) {
    var pr = paneRect();
    return Math.max(pr.left + 8, pr.right - w - 8);
  }
  /** xPct 的分母也要跟着走：inFlow 按整窗，overlay 按画布 */
  function spanX(w) {
    var iw = (root.innerWidth || 0);
    if (inFlowOn()) return Math.max(1, iw - w - 16);
    var pw = (MM.pageWidth ? MM.pageWidth() : iw);
    return Math.max(1, pw - w - 16);
  }

  function prefSave(patch) {
    const next = Object.assign(prefAll(), patch || {});
    try { if (root.localStorage) root.localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { /* 无痕模式：本次生效即可 */ }
    return next;
  }

  function jmOf() { try { return (MM.state && MM.state.jm) || null; } catch (e) { return null; } }

  /** 读一次全树：返回 {minX,minY,maxX,maxY,nodes:[{x,y,w,h}]}（只读既有布局）。 */
  /** 【tmwmx6fii】主画布此刻是否把根藏起来了？
   *  `visibility:hidden` 仍然有布局盒 ⇒ `getClientRects().length` 不为 0，
   *  所以只能按"那个类在不在场"来判（O(1) 查询，不改数据）。 */
  function rootHiddenNow() {
    try {
      const el = document.querySelector('jmnode.mm-container-root');
      if (!el) return false;
      /* 双重确认：真的不可见（class 在、但被别的规则改回可见时不算隐藏） */
      const cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (cs && cs.visibility !== 'hidden' && cs.display !== 'none') return false;
      return true;
    } catch (e) { return false; }
  }
  function treeOf(jm) {
    const out = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, nodes: [] };
    const map = (jm && jm.mind && jm.mind.nodes) || null;
    if (!map) return out;
    const __hideRoot = rootHiddenNow();    /* 【tmwmx6fii】主画布藏了根 ⇒ 缩略图也不画它 */
    for (const id in map) {
      const n = map[id];
      if (__hideRoot && n && n.isroot) continue;
      const v = n && n._data && n._data.view;
      if (!v || v.abs_x === undefined) continue;
      /* 【tmweupaxv】折叠/收起的节点在 DOM 里 display:none（getClientRects=0）⇒ 缩略图不该再画。
       * 必须放在 treeOf 里：draw()/refresh() 走的是这条，不只 mmMinimapSync。 */
      try { var _e = document.querySelector('jmnode[nodeid="' + id + '"]');
        if (_e && _e.getClientRects().length === 0) continue; } catch (e) { /* 查不到照画 */ }
      const x = v.abs_x, y = v.abs_y, w = v.width || 1, h = v.height || 1;
      /* 【tmweupaxv】这条路径也要带 id/parent：否则 draw()/refresh() 推出来的那批没有 pid，
       * 缩略图就一条连线都画不出来（实测 relayout 后 lines 从 6 变 0）。 */
      out.nodes.push({ id: id, x: x, y: y, w: w, h: h,
        label: String(n.topic || ''), depth: (function () { var d = 0, p = n; while (p && p.parent) { d++; p = p.parent; } return d; })() });
      if (x < out.minX) out.minX = x;
      if (y < out.minY) out.minY = y;
      if (x + w > out.maxX) out.maxX = x + w;
      if (y + h > out.maxY) out.maxY = y + h;
    }
    if (!out.nodes.length) { out.minX = out.minY = 0; out.maxX = out.maxY = 1; }
    return out;
  }

  /** 【tmwdq70ww · 第三版】小地图 = **整棵树** + 视口框 = **我实际看的范围**（两者都要）。
   * 根因（实测）：comnet 5956 节点里绝大多数在 state.pendingSubtrees（懒挂载）⇒ 只算已挂载节点时
   * 内容 bounds 只有 114×96，而视口 1049×876 ⇒ 框被夹到铺满（老板「框彻底失效」）。
   * 修法两步：
   *   ① **先把内容范围补全**：若 pendingSubtrees 非空，调 MM.lazyMaterialize() 一次性挂载（只做一次/项目），
   *      再按全部节点的 _data.view 求并集 ⇒ 缩略图才真的是「整棵树」；
   *   ② 定标取 **min(fitScale, wantScale)**：
   *      · 内容比视口大 ⇒ fitScale 更小 ⇒ 用 fitScale（整树铺进缩略图，框自然小且随缩放变小）；
   *      · 内容比视口小 ⇒ fitScale 更大 ⇒ 用 wantScale（框 = 视口×1.5 ≈ 0.67，不再虚大铺满）。
   * 几何夹取与拖动语义未动。 */
  function fit(treeArg) {
    /* 【tmwgi8vro】范围**必须和"实际画的那些矩形"一致**：原来一律用 boundsOfAll()（全树，含未实例化的估算），
     * 而 list 只含已实例化/可见的节点 ⇒ 162 节点项目里 7 个方块被挤进左侧一小条、框却按全树比例铺满
     * （老板 11-14 截图就是这个）。现在：调用方给 bounds 就用它，否则才回退全树。 */
    const tree = treeArg || boundsOfAll();
    const wRaw = Math.max(1, tree.maxX - tree.minX), hRaw = Math.max(1, tree.maxY - tree.minY);
    const pad = 6;
    const hostEl = document.getElementById('mindmap-container') || panel;
    /* 【tmwe6gjea】面板尺寸必须先兜底再算夹取：clientWidth 为 0 时 sMin = Infinity、sMax = 0，
     * 夹取会退化成 "不夹"（实测此时 stats().scale 变成 1、蓝框又铺满）。 */
    const panelW = Math.max(1, (hostEl && hostEl.clientWidth) || 0) || 1400;
    const panelH = Math.max(1, (hostEl && hostEl.clientHeight) || 0) || 800;
    const px = (MM.getPanState && MM.getPanState()) || { s: 1, x: 0, y: 0 };
    const zs = px.s || 1;
    const vwWorld = panelW / zs, vhWorld = panelH / zs;
    /* 【tmwe6gjea ②-A】内容包围盒**上界 = 已挂载范围 × 3**。
     * 为什么：未挂载节点是"推算"出来的，推算一旦发散就会给出世界级的范围
     * （实测 561 节点项目算出 ≈49,140px 宽 ⇒ scale 0.00407 ⇒ 蓝框只有 5.84px）。
     * 已挂载范围就用"当前视口对应的世界尺寸"（它是实打实量出来的），×3 既保留
     * "框随内容变"的语义，又能兜住极端估算。 */
    /* 【tmweld6m1】不再用 ×3 上界：它会把高树剪掉（实测 contentH 7810 → 2508，大量节点画到画布外）。
     * 只在"离谱"（超过视口 20 倍）时才兜底，避免真出现世界级估算。 */
    const w = Math.min(wRaw, 20 * vwWorld), h = Math.min(hRaw, 20 * vhWorld);
    const fitScale = Math.min((W - pad * 2) / w, (H - pad * 2) / h);
    const wantScale = Math.min(W / (1.5 * vwWorld), H / (1.5 * vhWorld));
    let s2 = Math.min(fitScale, wantScale > 0 && isFinite(wantScale) ? wantScale : fitScale);
    /* 【tmwe6gjea ②-B】安全网：把 scale 夹一次，保证"蓝框 ≥24×18、≤0.85 canvas"这两个观感下限/上限
     * （框宽 = panelW × scale、框高 = panelH × scale）。上界另一种等价写法是 24/panelW 与 18/panelH。 */
    /* containment 优先：最小框尺寸不许大于"把内容全部装进去"的那个比例，否则一定溢出画布。
     * （上一版 sMin=0.0215 > fitScale=0.0169 ⇒ 内容被放大 27% ⇒ 底部节点全在画布外。） */
    const sMinWant = Math.max(24 / panelW, 18 / panelH);
    const sMax = Math.min((0.85 * W) / panelW, (0.85 * H) / panelH);
    const sMin = Math.min(sMinWant, fitScale);
    const sClamped = Math.max(sMin, Math.min(sMax, Math.min(s2, fitScale)));
    scale = isFinite(sClamped) && sClamped > 0 ? sClamped : s2;
    lastFit = { fitScale: +fitScale.toFixed(5), wantScale: +wantScale.toFixed(5), scale: +scale.toFixed(5),
      clamped: scale !== s2, sMin: +sMin.toFixed(5), sMax: +sMax.toFixed(5),
      contentW: Math.round(w), contentHRaw: Math.round(hRaw), contentWraw: Math.round(wRaw), contentH: Math.round(h),
      vwWorld: Math.round(vwWorld), vhWorld: Math.round(vhWorld), zs: zs, W: W, H: H };
    /* 以「当前视口中心」为锚：off 只在 fit 时算 ⇒ 平移会带着框动 */
    /* 【tmweld6m1】比例已经"装得下整张图"（scale ≤ fitScale）时，锚点用**内容中心**而不是视口中心 ——
     * 否则视口若偏在一角，整张图会被推出画布（实测：底部节点画到 y=207 > 144）。 */
    const useContentAnchor = (s2 <= fitScale);
    const cxWorld = useContentAnchor ? ((tree.minX + tree.maxX) / 2) : ((-px.x / zs) + vwWorld / 2);
    const cyWorld = useContentAnchor ? ((tree.minY + tree.maxY) / 2) : ((-px.y / zs) + vhWorld / 2);
    offX = W / 2 - cxWorld * scale;
    offY = H / 2 - cyWorld * scale;
  }

  /** 内容范围：**全树优先**。pendingSubtrees 非空时先一次性挂载（每项目只做一次），再求并集。 */
  /* 【tmwdq70ww · 守卫】draw → fit → materialize → relayout → draw 会递归把主线程顶满
   * （实测：561 节点的项目一开，renderer 就卡到 CDP 都不响应）。两道闸：
   *   · materializeDone：**每个项目只补全一次**（按项目名记；先置位，抛错也不重试）；
   *   · fitting + lastBounds：重入时直接返回上一次结果，绝不再次触发挂载。 */
  var materializeDone = null, fitting = false, lastBounds = null;
  function boundsOfAll() {
    if (fitting && lastBounds) return lastBounds;
    fitting = true;
    try {
      const st = (MM.state || {});
      const projName = (st.project && st.project.name) || '';
      /* 【tmweld6m1 · 2026-11-13】**绝不为了画缩略图去挂节点**：
       * 旧实现这里调 MM.lazyMaterialize() 一次性挂 5955 个 pending ⇒ 55 轮 applyNodeShapes、42s+，
       * 实测直接把渲染主线程卡死（dev-data 分阶段表：applyNodeShapes 27,976ms / shapeClass 11,504ms）。
       * 缩略图只需要"范围"：pending 子树在 _data.view 里本来就有坐标，没有的用 EST_* 估算。 */
    const jm = jmOf();
    const all = (jm && jm.mind && jm.mind.nodes) ? jm.mind.nodes : {};
    const out = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, n: 0 };
    const __hideRoot2 = rootHiddenNow();   /* 【tmwmx6fii】取景框也不许被隐藏的根撑大 */
    Object.keys(all).forEach((id) => {
      const __n = all[id];
      if (__hideRoot2 && __n && __n.isroot) return;
      const v = __n && __n._data && __n._data.view;
      if (!v || v.abs_x === undefined) return;
      out.n += 1;
      const x = v.abs_x, y = v.abs_y, ww = v.width || 1, hh = v.height || 1;
      if (x < out.minX) out.minX = x; if (y < out.minY) out.minY = y;
      if (x + ww > out.maxX) out.maxX = x + ww; if (y + hh > out.maxY) out.maxY = y + hh;
    });
    /* 【tmweld6m1】把 pending 子树里**已带数据坐标**的节点也并进来（它们的 _data.view 在懒挂载时就有），
     * 这样不挂节点也能得到"整棵树的真实范围"。没有坐标的由 EST_* 在别处估算。 */
    try {
      const pend = (MM.state && MM.state.pendingSubtrees) || {};
      Object.keys(pend).forEach(function (k) {
        const arr = pend[k];
        (Array.isArray(arr) ? arr : [arr]).forEach(function (n2) {
          const v = n2 && n2._data && n2._data.view;
          if (!v || v.abs_x === undefined) return;
          out.n += 1;
          const x = v.abs_x, y = v.abs_y, ww = v.width || 1, hh = v.height || 1;
          if (x < out.minX) out.minX = x; if (y < out.minY) out.minY = y;
          if (x + ww > out.maxX) out.maxX = x + ww; if (y + hh > out.maxY) out.maxY = y + hh;
        });
      });
    } catch (e) { /* 没有 pending 数据就只算已挂载的 */ }
    if (!out.n) { out.minX = out.minY = 0; out.maxX = 1; out.maxY = 1; }
    lastBounds = out;
    return out;
    } finally { fitting = false; }
  }
  /** 纯绘制：给定矩形清单，等比缩放后画进 canvas */
  /** 【tmweupaxv】"矩形 → 带 pid 的矩形"**只有这一处**：两条 push 路径（mmMinimapSync 与 treeOf）
   *  都可能不带父 id，统一在这里补；谁产出都过它，别在各自那边再抄一遍。 */
  function fillParents(list) {
    var jm = jmOf();
    var map = (jm && jm.mind && jm.mind.nodes) || {};
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r || r.pid) continue;
      var n = r.id ? map[r.id] : null;
      r.pid = (n && n.parent && n.parent.id) ? n.parent.id : null;
    }
    return list;
  }

  function paintList(list) {
    try { fillParents(list); } catch (e) { /* 补不上就不画连线 */ }
    if (!ctx) return 0;
    if (!list.length) { ctx.clearRect(0, 0, W, H); return 0; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.x < minX) minX = n.x; if (n.y < minY) minY = n.y;
      if (n.x + n.w > maxX) maxX = n.x + n.w; if (n.y + n.h > maxY) maxY = n.y + n.h;
    }
    /* 【tmwj13hh9】取景跟**当前展开状态**走：用"这一次真正要画的矩形"的范围（收起的分支不在 list 里
     * ⇒ 不再撑大范围）。红框几何不变（仍 = 真实视野）。退化保护：范围不足 1px 时按 1px 处理，避免除零。 */
    if (!isFinite(minX) || maxX - minX < 1 || maxY - minY < 1) { minX = minX === Infinity ? 0 : minX; minY = minY === Infinity ? 0 : minY; maxX = minX + 1; maxY = minY + 1; }
    fit({ minX: minX, minY: minY, maxX: maxX, maxY: maxY });

    /* 【tmwe6gjea ①】paintTree 一抛，push() 就在写 lastPushedCount 之前中断 ⇒
     * 现象是 `pushed:0 / textCount:0` 但 `rects` 有内容。这里把原文打出来（只打一次）。 */
    try { paintTree({ nodes: list }); }
    catch (e) { window.__mmPaintErr = String((e && e.stack) || e); throw e; }
    /* 【tmwgi8vro】框必须在**同一拍**、用**刚算出来的 scale/offX/offY** 画一次：
     * 否则它会用上一帧的比例，出现"节点缩在一小块、框却快铺满"（老板 11-14 截图）。 */
    try { paintViewAt((MM.getPanState && MM.getPanState()) || { s: 1, x: 0, y: 0 }); } catch (e) { /* 框画不出不影响图 */ }
    return list.length;
  }

  /** 纯绘制：给定视口状态 {s,x,y}，画视口框（尺寸用主画布面板的实际像素换算） */
  /* 【tmwd0o20i】侧栏变化时**立刻**重画蓝框（之前只重算位置，蓝框要等下一次平移缩放才更新）。 */
  function repaintFrameNow() {
    try {
      lastPan = '';
      const px = (MM.getPanState && MM.getPanState()) || { s: 1, x: 0, y: 0 };
      paintViewAt(px);
    } catch (e) { /* 画不出来不影响位置重算 */ }
  }

  function paintViewAt(px) {
    if (!boxEl) return;
    const p0 = px || { s: 1, x: 0, y: 0 };
    /* 【tmwc2o87i ①】这里的 panelW 原来取的是**小地图自己的面板**（实测 206）⇒ 视口框被算成
     * 206×0.75=154.5px，而真实可视区是主画布面板 1599×740 ⇒ 蓝框永远比实际小一大截。
     * 改成和 paintViewport 同一个真值源：#mindmap-container。 */
    const hostEl = document.getElementById("mindmap-container") || panel;
    const panelW = (hostEl && hostEl.clientWidth) || 1400;
    const panelH = (hostEl && hostEl.clientHeight) || 800;
    const vw = panelW / (p0.s || 1), vh = panelH / (p0.s || 1);
    const x = (-p0.x / (p0.s || 1)) * scale + offX;
    const y = (-p0.y / (p0.s || 1)) * scale + offY;
    /* 【tmwbu1rru ②】视口框必须**夹在缩略图矩形内**：x/y ∈ [0, W/H]、宽高 ≤ W/H。 */
    /* ⚠️ 夹取用 **canvas 的实际显示尺寸**（200×144），不是 W/H 常量（208×150 是元素外框） */
    /* 框是定位在 **stage** 里的，而 stage 有 padding(4px) ⇒ 要把 padding 算进来，
     * 否则框的边框会跑到 canvas 外面（实测 l:-4/t:-4）。 */
    const cw = (canvas && canvas.clientWidth) || W;
    const ch = (canvas && canvas.clientHeight) || H;
    const pad = 4;   // .mm-minimap-stage { padding: 4px }
    const bw2 = Math.min(cw, Math.max(4, vw * scale));
    const bh2 = Math.min(ch, Math.max(4, vh * scale));
    const bx2 = Math.max(pad, Math.min(pad + cw - bw2, x));
    const by2 = Math.max(pad, Math.min(pad + ch - bh2, y));
    boxEl.style.left = bx2 + "px";
    boxEl.style.top = by2 + "px";
    boxEl.style.width = bw2 + "px";
    boxEl.style.height = bh2 + "px";
    /* 【tmwdigppa A 方案】"视口 ≥ 整张图"时框必然贴满整块 canvas（上限一夹就没了信息量）。
     * 这时**不改几何**，只换一种表达：给框打 data 标记 + 一句 title，样式改成虚线与更淡的填充，
     * 让用户读成"当前全部可见"，而不是"框卡住不动"。 */
    const full = (bw2 >= cw - 0.5) && (bh2 >= ch - 0.5);
    boxEl.setAttribute('data-mm-view-full', full ? '1' : '0');
    /* 【tmwfepznp】框太小（大项目里 11×7px）时**不改几何**（改了就不是真实视野了），
     * 只加两个东西：① 一个可见的描边（否则看不清在哪）；② 一个**最小 24×24 的抓取区**
     * （CSS `::after` 撑出来，事件冒泡回本元素，拖动逻辑不用改）。 */
    boxEl.setAttribute('data-mm-view-tiny', (bw2 < 12 || bh2 < 12) ? '1' : '0');
    boxEl.title = full ? '当前全部可见（缩放或平移后会出现视口框）' : '';
  }

  function draw() {
    if (!ctx) return;
    const jm = jmOf();
    const tree = treeOf(jm);
    const sig = tree.nodes.length + ':' + Math.round(tree.minX) + ':' + Math.round(tree.minY) + ':' + Math.round(tree.maxX) + ':' + Math.round(tree.maxY);
    /* 【tmwbiwxod】首帧空白自愈：abs_x/尺寸尚未就绪时 draw() 会先画一次空的，
     * 之后 sig 不变就不再重画（实测：手动 refresh() 才有 2444 像素）。
     * 这里除 sig 之外再按**节点数变化**触发重画 ⇒ 打开项目后无需任何人手动调用。 */
    if (sig !== treeSig || tree.nodes.length !== lastPaintedCount) {
      treeSig = sig;
      lastPaintedCount = tree.nodes.length;
      fit(tree);
      paintTree(tree);
    }
    paintViewport();
  }

  /** 层级配色（Canvas 不继承 CSS）：根 / 顶层主题 / 更深节点
   *  【tmwc1otj2】老板：小地图 = 画布的整体预览 + 等比缩略，**不做虚化**。
   *  原先 level ≥ 2 取 --rule（分隔线色），画在浅面板上**几乎等于白**，
   *  深层节点等于隐形（comnet 这种深树，绝大部分节点是白的 ⇒ 观感"又没了"）。
   *  现在：三层及以上统一用一个**够看的灰**（与白底对比度 ≈ 3.4:1），只保留轻微深浅差；
   *  不用 blur / opacity / filter 之类手段。 */
  /* 【tmwde0w9n】三档层级色**改读 token**（Canvas 不继承 CSS，但能 getComputedStyle 读变量）：
   *  --ink-3 —— 最浅一档（单字号层级的节点）
   *  --ink-2 —— 中间档
   *  --node-sel-ring —— 最亮一档（= 强调色，与选中环同源）
   * 读不到时保留原色做 fallback（与改前逐字节同观感）。 */
  /* Canvas 色兜底：**全部硬编码色值只在这里出现一次**（Canvas 不能吃 CSS 类，只能拿具体色值；
   * token 缺失时才落到这里 —— 收敛成一处便于替换与审查，卡 tmwdhxyd2）。 */
  var CANVAS_FALLBACK = Object.freeze({
    ink3: '#4e5969', ink2: '#6f7887', selRing: '#7f8794', surface: '#fff'
  });

  function mmToken(name, fallback) {
    try {
      var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    } catch (e) { return fallback; }
  }
  function levelColors() {
    /* 内联→CSS：原三处写死的十六进制色值 ⇒ 一律读 token（Canvas 不继承 CSS，
     * 只能取计算值；fallback 收敛到下面 CANVAS_FALLBACK 一处，卡 tmwdhxyd2）。 */
    return [mmToken('--ink-3', CANVAS_FALLBACK.ink3), mmToken('--ink-2', CANVAS_FALLBACK.ink2), mmToken('--node-sel-ring', CANVAS_FALLBACK.selRing)];
  }
  function fillColor(level) {
    var i = level <= 0 ? 0 : (level === 1 ? 1 : 2);
    return levelColors()[i];
  }
  /* 内联→CSS：原写死的白色 ⇒ 改读 token，兜底见 CANVAS_FALLBACK（Canvas 取不到类；卡 tmwdhxyd2） */
  function legendTextColor() { try { const v = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim(); return v || CANVAS_FALLBACK.surface; } catch (e) { return CANVAS_FALLBACK.surface; } }

  function paintTree(tree) {
    /* 【tmweld6m1】先铺底色：原来只 clearRect，一旦所有节点都画到画布外，整块 alpha=0
     * （实测 canvasHasPixels = 0 ⇒ 看起来"什么都没画"，连底色都没有）。 */
    try {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = (getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#fff');
      ctx.fillRect(0, 0, W, H);
    } catch (e) { ctx.clearRect(0, 0, W, H); }
    /* 节点颜色取 token（Canvas 不继承 CSS） */
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue('--ink-3').trim();
      /* 内联→CSS：原写死的灰蓝 ⇒ 读 token，兜底见 CANVAS_FALLBACK.ink3（Canvas 级；卡 tmwdhxyd2） */
      ctx.fillStyle = v || CANVAS_FALLBACK.ink3;
    } catch (e) { ctx.fillStyle = CANVAS_FALLBACK.ink3; }
    /* 【tmwbu1rru ③】色块 + 文字：字号随缩放自适应，块太小就不画字（避免糊成一团）。
     * 画了几个字记在 `lastTextCount`，供读数（判据不猜 DOM，Canvas 里数不出来）。 */
    /* 【tmweupaxv ①】先画父子连线（原来只有方块、没有连线）。端点取两方块中心。 */
    var lineCount = 0;
    try {
      var byId = {};
      tree.nodes.forEach(function (n3) { if (n3 && n3.id) byId[n3.id] = n3; });
      ctx.strokeStyle = (function () { try { var v = getComputedStyle(document.documentElement).getPropertyValue('--line').trim(); return v || CANVAS_FALLBACK.ink3; } catch (e) { return CANVAS_FALLBACK.ink3; } })();
      ctx.lineWidth = 1;
      tree.nodes.forEach(function (n3) {
        if (!n3 || !n3.pid) return;
        /* 只画骨架线（depth ≤ 2）：更深层的线在缩略图尺度上只会糊成一片。 */
        if ((n3.depth || 0) > 2) return;
        var p3 = byId[n3.pid];
        if (!p3) return;
        ctx.beginPath();
        ctx.moveTo(p3.x * scale + offX + (p3.w * scale) / 2, p3.y * scale + offY + (p3.h * scale) / 2);
        ctx.lineTo(n3.x * scale + offX + (n3.w * scale) / 2, n3.y * scale + offY + (n3.h * scale) / 2);
        ctx.stroke();
        lineCount++;
      });
    } catch (e) { window.__mmLineErr = String((e && e.message) || e); }
    lastLineCount = lineCount;
    let textCount = 0;
    for (let i = 0; i < tree.nodes.length; i++) {
      const n = tree.nodes[i];
      const bx = n.x * scale + offX, by = n.y * scale + offY;
      /* 【tmwgi8vro】可读性：块最小 2px 高（1px 在 561 节点档看起来就是噪点）。 */
      const bw = Math.max(1, n.w * scale), bh = Math.max(2, n.h * scale);
      if (n.depth === 0) ctx.fillStyle = fillColor();
      else if (n.depth === 1) ctx.fillStyle = fillColor(1);
      else ctx.fillStyle = fillColor(2);
      ctx.fillRect(bx, by, bw, bh);
      /* 文字：块宽 ≥ 14px、块高 ≥ 7px 才画；字号 = clamp(6, bh*0.62, 11) */
      /* 【tmweld6m1】文字阈值的**高度**这一半放低：缩略图本来就是"看形状"的尺度，
       * 318×38 的节点在 0.0526 倍下只有 ~16×2px ⇒ 旧的 `bh >= 7` 让**一个字都画不出来**
       * （实测 textCount 恒 0）。改成 `bh >= 2` 且字号下限 5px（块太窄仍不画，避免糊成一片）。 */
      if (n.label && bw >= 5 && bh >= 2) {
        const fs2 = Math.max(5, Math.min(11, bh * 0.62));
        ctx.font = fs2 + "px \"Microsoft YaHei\", system-ui, sans-serif";
        ctx.textBaseline = "middle";
        const maxChars = Math.max(2, Math.floor((bw - 3) / (fs2 * 0.92)));
        let txt = String(n.label);
        if (txt.length > maxChars) txt = txt.slice(0, Math.max(1, maxChars - 1)) + "…";
        ctx.fillStyle = legendTextColor();
        ctx.fillText(txt, bx + 2, by + bh / 2);
        textCount++;
      }
    }
    lastTextCount = textCount;
  }

  /* 【tmwfepznp】**框只有一个画手**：原来 `paintViewport()`（draw/refresh 路径）与 `paintViewAt()`
   * （push 路径）各算一套，实测同一状态下能给出 133×81 与 200×144 两个不同结果 ⇒ 观感上"框对不上/失效"。
   * 这里把它收敛成 paintViewAt 的别名，口径只留一处。 */
  function paintViewport() {
    const px = (MM.getPanState && MM.getPanState()) || { s: 1, x: 0, y: 0 };
    paintViewAt(px);
  }


  /** 点/拖缩略图 ⇒ 把该世界坐标移到画布中心（唯一视图入口） */
  function jumpAt(clientX, clientY) {
    if (!canvas || !MM.setViewTransform) return false;
    const r = canvas.getBoundingClientRect();
    const wx = (clientX - r.left - offX) / scale;
    const wy = (clientY - r.top - offY) / scale;
    const px = MM.getPanState() || { s: 1, x: 0, y: 0 };
    const view = document.getElementById('mindmap-container') || canvas.ownerDocument.body;
    const cw = view.clientWidth || 800, ch = view.clientHeight || 600;
    MM.setViewTransform({ s: px.s, x: cw / 2 - wx * px.s, y: ch / 2 - wy * px.s });
    return true;
  }

  function mount(doc) {
    window.__mmMountSteps = [];
    const step = (k, e) => { try { window.__mmMountSteps.push(e ? (k + " ERR:" + ((e && e.message) || e)) : k); } catch (_) {} };
    step("mount-start");
    const d = doc || document;
    if (panel) return panel;
    const wrap = d.createElement('div');
    wrap.className = 'mm-minimap';
    wrap.setAttribute('data-mm-minimap', '1');
    /* 【tmwdci9w8】必须高于 inFlow 的 <webview> 层：取 800（webview 宿主与折叠按钮都在 640 一档）。 */
    wrap.style.zIndex = '20';   /* 【tmwk5kqq8】改设计：不再跟 DSH 侧栏抢层级（webview 永远在上面）⇒ 只求"待在画布可用区内"。 */
    /* 【tmwc2o87i ②】容器**贴着内容**长：之前 .mm-minimap 被父容器拉满高度（实测 208×623），
     * 而画布只有 200×144 ⇒ 下面露出一大块白底，位置还与地图本体对不上。 */
    wrap.style.height = 'auto';
    wrap.style.alignSelf = 'flex-start';
    /* 【tmwd99ixg 改向】面板拖动的**唯一实现**：标题条与右下角把手都调它（不许两套）。
     * 老板口径：把手拖的是**小地图面板的位置**（不是拖动地图内容），画布 pan/zoom 一动都不动。
     * 夹取用 MM.pageRect() 的可用宽（右侧是 DSH 侧栏，不能用 innerWidth）。 */
    /* 【tmwn4ijml】面板能拖到哪：window = 整个应用窗口（默认，含侧栏上方）；canvas = 旧行为 */
    let dragBoundsMode = 'window';
    function panelBounds() {
      /* TMWN4IJML_Z：inFlow 才能压到侧栏上方（DOM 能盖住 webview）；overlay 原生层永远在上。
       * WINDOW_INNER_FIX：**必须用 window.innerWidth**，不能用 MM.pageWidth() ——
       * 后者是"画布右缘"（app-core 的 pageRect 从 #mindmap-container.right 推，见 tmwd4u32i），
       * 拿它当整窗上限等于又把面板夹回画布，真机就永远拖不过去。 */
      const pw = root.innerWidth || document.documentElement.clientWidth || 0;
      const ph = root.innerHeight || document.documentElement.clientHeight || 0;
      if (dragBoundsMode === 'canvas' || !inFlowOn()) {
        const pane = document.getElementById('mindmap-container');
        const pr = pane ? pane.getBoundingClientRect() : null;
        return pr ? { l: pr.left, t: pr.top, r: pr.right, b: pr.bottom } : { l: 0, t: 0, r: pw, b: ph };
      }
      return { l: 0, t: 0, r: pw, b: ph };
    }
    function startPanelDrag(e) {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('.mm-minimap-toggle')) return;
      e.preventDefault();
      /* 【tmwn84npa】拖动期间：①让侧栏 webview 不吃指针事件（否则 mousemove 断在边界）
       *              ②把面板抬到 99999（拖动过程就要盖住侧栏，松手后再交给 zByPosition）。 */
      try { document.body.classList.add('mm-minimap-dragging'); } catch (e) { }
      try { wrap.style.zIndex = '99999'; } catch (e) { }
      const r0 = wrap.getBoundingClientRect();
      const dx = e.clientX - r0.left, dy = e.clientY - r0.top;
      /* 【tmwk1gd8b】拖动落点换算：style.left/top 相对 offsetParent，不是相对视口。之前直接写视口坐标 ⇒
       * 整体偏移一个 offsetParent.left（实测 284px=侧栏宽，直接越界到侧栏）。夹取也用画布可用区。 */
      const opBox = () => { var op = wrap.offsetParent || document.body; var r = op.getBoundingClientRect();
        return { x: r.left + (op.clientLeft || 0), y: r.top + (op.clientTop || 0) }; };
      /* 【tmwn4ijml】夹取范围 = 窗口（默认）⇒ 可以拖到侧栏上方；仍不许拖出窗口外。 */
      const paneLocal = () => { var o = opBox(); var b = panelBounds();
        return { l: b.l - o.x, t: b.t - o.y, r: b.r - o.x, b: b.b - o.y }; };
      const move = (ev) => {
        var w = wrap.offsetWidth || PANEL_W, h = wrap.offsetHeight || PANEL_H;
        var o = opBox(), bd = paneLocal();
        var x = Math.max(bd.l + 8, Math.min(Math.round(ev.clientX - dx - o.x), Math.max(bd.l + 8, bd.r - w - 8)));
        var y = Math.max(bd.t + 8, Math.min(Math.round(ev.clientY - dy - o.y), Math.max(bd.t + 8, bd.b - h - 8)));
        wrap.style.left = x + 'px'; wrap.style.top = y + 'px';
        wrap.style.right = 'auto'; wrap.style.bottom = 'auto';
      };
      /* TMWN4IJML_Z：放下时按"有没有压到侧栏带"调层级（inFlow 才抬；overlay 不抬）。 */
      const zByPosition = () => {
        try {
          const pr = paneRect();
          const r = wrap.getBoundingClientRect();
          const overSidebar = !!(pr && r.left > pr.right - 1);
          wrap.style.zIndex = (window.MMMinimapBounds && window.MMMinimapBounds.panelZIndex)
            ? window.MMMinimapBounds.panelZIndex({ inFlow: inFlowOn(), overSidebar: overSidebar })
            : (inFlowOn() ? (overSidebar ? '99999' : '800') : '20');
        } catch (e) { /* 量不出来就不动层级 */ }
      };
      MM.minimap._zByPosition = zByPosition;
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        try { document.body.classList.remove('mm-minimap-dragging'); } catch (e) { }   /* 【tmwn84npa】恢复侧栏的事件 */
        try { zByPosition(); } catch (e) { /* 层级调不动不影响位置 */ }   /* TMWN4IJML_Z */
        const vw = (MM.pageWidth ? MM.pageWidth() : (root.innerWidth || 0)), vh = root.innerHeight || 0;
        const w = wrap.offsetWidth || PANEL_W, h = wrap.offsetHeight || PANEL_H;
        const rr = wrap.getBoundingClientRect();
        /* 【tmwipca86 ②】拖完必须重画一次：否则会看到"拖完内容不见"（旧画布残留/没重绘）。 */
        try { draw(); repaintFrameNow(); } catch (e) { /* 重画失败不影响位置 */ }
        /* 【tmwk1gd8b】存的百分比必须与 applyPct 的**同一套分母**（画布可用区），否则 resize 会按旧分母重算 ⇒ 跳。 */
        const _pz = paneRect();
        const _denX = Math.max(1, maxLeftFor(w) - _pz.left - 8);
        const _denY = Math.max(1, (_pz.bottom - h - 8) - _pz.top - 8);
        prefSave({ xPct: (rr.left - _pz.left - 8) / _denX,
                   yPct: (rr.top - _pz.top - 8) / _denY });
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    }
    const head = d.createElement('div');
    head.className = 'mm-minimap-head';
    const title = d.createElement('span');
    title.textContent = '';   /* 【tmwbu1rru ④】标题文字去掉（默认态小地图内可见文本 = 0） */
    title.style.display = 'none';
    const btn = d.createElement('button');
    btn.type = 'button';
    btn.className = 'mm-minimap-toggle';
    btn.textContent = '收起';
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      open = !open;
      prefSave({ open: open });
      wrap.setAttribute('data-mm-minimap-collapsed', open ? '0' : '1');
      step('after-AttrSet');
    btn.textContent = '';     /* ④ 按钮也不显示文字（仅保留可点击区域） */
    btn.style.display = 'none';
    });
    /* 【tmw8uu9sv】② 标题条拖动：只改元素位置（transform/left/top），**不碰树** ⇒ 不触发重绘；
     * 松手存百分比（窗口缩放不跑偏），并夹在可视区内（不许拖丢）。 */
    (function () {
      const pref = prefAll();
      visible = pref.visible !== false;
      if (!visible) wrap.style.display = 'none';
      /* 【tmwc90lbq ②】x 夹到侧栏覆盖带之外：侧栏是原生视图、永远盖在页面上；
       * 记忆的 xPct 按整窗算 ⇒ 侧栏一宽，小地图整块落进覆盖带（实测 x=1700 @870 ⇒ "不见了"）。
       * 区间 [8, innerWidth - sidebarWidth - 宽 - 8]。 */
      /* 【tmwd0grsp】可用宽度读 MM.pageWidth()（唯一真源），不再自己算一遍。 */
      const sidebarW = () => 0;
      const pageW = () => (MM.pageWidth ? MM.pageWidth() : (root.innerWidth || 0));
      /* 【tmwd04qzo】首帧陷阱：applyPct() 第一次跑时布局未定，wrap.offsetWidth 可能读到 0
       * ⇒ pct*(vw-0) 退化成 pct*vw（实测 x=1414 > maxX 1208，整个跑出窗口外），之后没人重算。
       * 三道保险：① 尺寸取可靠值（读不到用面板固有宽）② 首帧后再算一次（只一次，不轮询）
       * ③ 夹取无条件生效。 */
      const applyPct = () => {
        const pr = prefAll();
        const vw = (MM.pageWidth ? MM.pageWidth() : (root.innerWidth || 0)), vh = root.innerHeight || 0;
        const w = wrap.offsetWidth || PANEL_W;
        const h = wrap.offsetHeight || PANEL_H;
        const pct = (pr.xPct == null) ? 1 : pr.xPct;
        const py = (pr.yPct == null) ? 0.5 : pr.yPct;
        const maxX = maxLeftFor(w);   /* 【tmwdci9w8】inFlow 放开到整窗，overlay 仍夹在画布内 */
        const _pz = paneRect();
        const maxY = Math.max(_pz.top + 8, _pz.bottom - h - 8);
        const x = Math.max(8, Math.min(Math.round(pct * (maxX - 8) + 8), maxX));
        const y = Math.max(8, Math.min(Math.round(py * (vh - h)), maxY));
        wrap.style.left = x + 'px';
        wrap.style.top = y + 'px';
        wrap.style.right = 'auto'; wrap.style.bottom = 'auto';
      };
      head.addEventListener('mousedown', function (e) { startPanelDrag(e); });
      applyPct();
      root.addEventListener('resize', applyPct);
      /* 【tmwd04qzo ②】首帧重算：布局定下来后再对一次（只跑一次，不轮询）。 */
      if (root.requestAnimationFrame) root.requestAnimationFrame(function () { try { applyPct(); } catch (e) {} });
      setTimeout(function () { try { applyPct(); } catch (e) {} }, 0);
      document.addEventListener('dsh-sidebar:layout', function () { applyPct(); repaintFrameNow(); });
      /* 【tmwdci9w8】inFlow 的列是**后面才挂上**的（侧栏服务就绪之后）⇒ 首帧算夹取时还读不到 enabled，
       * 会把面板按 overlay 口径夹回画布内（实测 reload 后 left 从 1224 退回 710）。
       * 这里用一次性的 MutationObserver 等 `#dsh-in-flow-col` 出现，再重算一次并断开 —— 不是轮询。 */
      var inFlowWatch = null;
      try {
        if (!document.getElementById('dsh-in-flow-col') && window.MutationObserver) {
          inFlowWatch = new MutationObserver(function () {
            if (document.getElementById('dsh-in-flow-col')) {
              applyPct(); repaintFrameNow();
              inFlowWatch.disconnect(); inFlowWatch = null;
            }
          });
          inFlowWatch.observe(document.body, { childList: true, subtree: true });
        }
      } catch (e) { /* 无 MutationObserver：保持原行为 */ }
      root.addEventListener('resize', function () { applyPct(); repaintFrameNow(); });
      MM.minimapSetVisible = function (v) {
        visible = v !== false;
        prefSave({ visible: visible });
        wrap.style.display = visible ? '' : 'none';
        return visible;
      };
      MM.minimapVisible = function () { return visible; };
      try { if (root.desktop && root.desktop.minimapState) root.desktop.minimapState(visible); } catch (e) { }
      try { if (root.desktop && root.desktop.onMinimapVisible) root.desktop.onMinimapVisible(function (v) { MM.minimapSetVisible(v); }); } catch (e) { }
    })();
    head.appendChild(title); head.appendChild(btn);
    head.style.display = 'none';   /* 【tmwbu1rru ④】整条标题栏不占地方（默认只剩地图本体） */
    const stage = d.createElement('div');
    stage.className = 'mm-minimap-stage';
    const cv = d.createElement('canvas');
    cv.width = W; cv.height = H; cv.className = 'mm-minimap-canvas';
    const bx = d.createElement('div');
    bx.className = 'mm-minimap-view';
    stage.appendChild(cv); stage.appendChild(bx);
    /* 【tmwd99ixg 改向】右下角把手 = **第二个抓取点**：拖它 = 移动整块小地图面板。
     * 老板原话：「拖动小地图的位置」。实现**复用 startPanelDrag**（与标题条同一段），
     * 不再改画布 pan/zoom —— 旧版"按住拖 = 拖动地图、1:1 屏幕像素改 pan"的注释与实现已删。 */
    const grip = d.createElement('div');
    grip.id = 'mm-minimap-grip';
    grip.setAttribute('title', '拖动小地图');   /* 【tmwdcxlij】把手从右下角移到左上角 */
    grip.setAttribute('aria-label', '拖动小地图');
    grip.style.cssText = 'position:absolute;left:4px;top:4px;width:16px;height:16px;'
      + 'display:flex;align-items:center;justify-content:center;cursor:grab;'
      /* 内联→CSS：原 `border-radius:var(--r-chip);color:var(--ink-3,…);background:transparent`
       * 已由 `.mm-mini-grip` 给出（卡 tmwdfkitr）；这里只留几何与交互手感。 */
      + 'z-index:4;'
      + 'touch-action:none;user-select:none;';
    grip.className = 'mm-mini-grip';
    grip.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" '
      + 'style="pointer-events:none;display:block">'
      + '<path d="M2 3h8M2 6h8M2 9h8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>';
    /* 悬停底色原来靠 mouseenter/mouseleave 写内联 ⇒ 改成 `.mm-mini-grip:hover`（卡 tmwdfkitr） */
    grip.addEventListener('mousedown', function (ev) {
      grip.style.cursor = 'grabbing';
      grip.classList.add('is-drag');
      const done = function () { grip.style.cursor = 'grab'; grip.classList.remove('is-drag'); };
      document.addEventListener('mouseup', done, { once: true });
      startPanelDrag(ev);
    });
    /* 【tmwilychi】把手挂到 **wrap**（不是 stage）：折叠时 stage 被 display:none，把手会跟着消失
     * ⇒ 折起来就抓不动。挂 wrap 后折叠态仍能拖（绝对定位相对 wrap，位置不变）。 */
    wrap.appendChild(grip);

    wrap.appendChild(head); wrap.appendChild(stage);
    d.body.appendChild(wrap);
    panel = wrap; canvas = cv; ctx = cv.getContext('2d'); boxEl = bx;
    /* 【tmwipca86】右上 + 左下各一个缩放把手：拖动时**只改尺寸、不重画**（重画太重会卡主线程），
     * 松手后一次性重算并记住尺寸。 */
    (function addResizers() {
      var MIN_W = 160, MIN_H = 120, MAX_W = 640, MAX_H = 480;
      function applySize(nw, nh, save) {
        nw = Math.max(MIN_W, Math.min(MAX_W, Math.round(nw)));
        nh = Math.max(MIN_H, Math.min(MAX_H, Math.round(nh)));
        W = nw; H = nh;
        cv.width = nw; cv.height = nh;
        cv.style.width = nw + 'px'; cv.style.height = nh + 'px';
        wrap.style.width = (nw + 8) + 'px'; wrap.style.height = (nh + 10) + 'px';
        if (save) {
          try { lastPan = ''; draw(); repaintFrameNow(); } catch (e) { /* 重算失败保持原尺寸 */ }
          try { prefSave({ minimapW: nw, minimapH: nh }); } catch (e) {}
        }
        return { w: nw, h: nh };
      }
      function mk(id, corner, sx, sy) {
        var h = document.createElement('div');
        h.id = id; h.className = 'mm-minimap-resize mm-minimap-resize-' + corner;
        h.title = '拖动改变小地图大小';
        h.addEventListener('pointerdown', function (ev) {
          ev.preventDefault(); ev.stopPropagation();
          var x0 = ev.clientX, y0 = ev.clientY, w0 = W, h0 = H;
          try { h.setPointerCapture(ev.pointerId); } catch (e) {}
          var mv = function (e2) { applySize(w0 + sx * (e2.clientX - x0), h0 + sy * (e2.clientY - y0), false); };
          var up = function () {
            document.removeEventListener('pointermove', mv);
            document.removeEventListener('pointerup', up);
            applySize(W, H, true);
          };
          document.addEventListener('pointermove', mv);
          document.addEventListener('pointerup', up);
        });
        wrap.appendChild(h);
      }
      mk('mm-minimap-resize-tr', 'tr', 1, -1);
      mk('mm-minimap-resize-bl', 'bl', -1, 1);
      var pf = {}; try { pf = prefAll(); } catch (e) {}
      if (pf.minimapW || pf.minimapH) { applySize(pf.minimapW || W, pf.minimapH || H, false); }
      MM.minimap = MM.minimap || {};
      MM.minimap.applySize = applySize;
      /* 【tmwn4ijml】可拖范围开关：'window'（默认）| 'canvas'（旧行为） */
      MM.minimap.setDragBounds = function (mode) {
        dragBoundsMode = (mode === 'canvas') ? 'canvas' : 'window';
        try { applySidebarOffset(); } catch (e) { /* 夹一次即可 */ }
        return dragBoundsMode;
      };
      MM.minimap.dragBounds = function () { return dragBoundsMode; };
      MM.minimap.panelBounds = function () { return panelBounds(); };
      MM.minimap.reclamp = function () { try { applySidebarOffset(); } catch (e) { return false; } return true; };
    })();
    /* 【tmwilychi】**小地图上右键出菜单**（另两块悬浮面板都有）。菜单只做三件与面板自身相关的：
     * 折叠/展开、隐藏小地图、恢复默认位置 —— 不碰项目数据。 */
    (function addMiniContextMenu() {
      var menu = null;
      function close() { if (menu && menu.parentNode) menu.parentNode.removeChild(menu); menu = null; }
      function open(x, y) {
        close();
        menu = document.createElement('div');
        menu.className = 'mm-minimap-ctx';
        [
          ['刷新', function () { try { lastPan = ''; if (MM.minimapSync) MM.minimapSync(); draw(); repaintFrameNow(); } catch (e) {} }],
          ['关闭', function () { wrap.style.display = 'none'; try { prefSave({ visible: false }); } catch (e) {} }]
        ].forEach(function (it) {
          var d = document.createElement('div');
          d.className = 'mm-minimap-ctx-item';
          d.textContent = it[0];
          d.addEventListener('click', function (ev) { ev.stopPropagation(); close(); it[1](); });
          menu.appendChild(d);
        });
        document.body.appendChild(menu);
        var r = menu.getBoundingClientRect();
        menu.style.left = Math.min(x, (window.innerWidth || 0) - r.width - 8) + 'px';
        menu.style.top = Math.min(y, (window.innerHeight || 0) - r.height - 8) + 'px';
        setTimeout(function () {
          document.addEventListener('mousedown', function onDoc(ev) {
            if (!menu || (ev.target && menu.contains(ev.target))) return;
            document.removeEventListener('mousedown', onDoc); close();
          });
        }, 0);
      }
      wrap.addEventListener('contextmenu', function (e) {
        e.preventDefault(); e.stopPropagation(); open(e.clientX, e.clientY);
      });
      wrap.__openMiniCtx = open;
    })();
    /* 【tmwillear】右下角折叠按钮：与选项栏/画布工具栏同一范式（能折、能展、折叠态仍可拖动）。
     * 复用已有的折叠状态 `data-mm-minimap-collapsed`（标题条那个按钮置灰不显示，但语义是同一份）。 */
    (function addCornerToggle() {
      var b = document.createElement('button');
      b.type = 'button'; b.id = 'mm-minimap-collapse-br'; b.className = 'mm-minimap-collapse-br';
      var isCollapsed = function () { return wrap.getAttribute('data-mm-minimap-collapsed') === '1'; };
      /* 【tmwk1pmdn】尺寸/贴边取唯一常量（与选项栏、画布工具栏同一套），字形统一 ▾/▸ */
      var CS = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.collapseSize)
        ? window.MMFloatPanelMetrics.collapseSize() : { size: 22, inset: 2 };
      b.style.width = CS.size + 'px'; b.style.height = CS.size + 'px';
      b.style.right = CS.inset + 'px'; b.style.bottom = CS.inset + 'px';
      b.style.boxSizing = 'border-box'; b.style.lineHeight = '1';
      /* 【tmwk1pmdn】外观与另两处**同一组声明**（写在 JS 里而不是各自样式表，避免三处再漂） */
      b.style.minHeight = '0'; b.style.minWidth = '0';
      b.style.background = 'transparent';
      b.style.border = '1px solid var(--border)';
      b.style.color = 'var(--ink-3)';
      b.style.borderRadius = 'var(--r-chip)';   /* 兜底：根上没有 --r-chip 时 var() 无效 ⇒ 直角 */   /* 【tmwk1pmdn】与另两个同口径，别被行高撑高 */
      b.textContent = isCollapsed() ? '▾' : '▴';   /* 【tmwk1pmdn】箭头按实际方向：收起=下缘往上收 ⇒ ▴ / 展开 ⇒ ▾ */
      b.title = '折叠小地图（再点展开）';
      b.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        var on = !isCollapsed();
        wrap.setAttribute('data-mm-minimap-collapsed', on ? '1' : '0');
        b.textContent = on ? '▾' : '▴';
        b.title = on ? '展开小地图' : '折叠小地图（再点展开）';
        try { if (on) { draw(); } } catch (err) { /* 折叠不改内容 */ }
      });
      wrap.appendChild(b);
    })();
    /* 【tmwbu1rru ④】收起/展开 = **双击地图本体**（不占地方；标题与按钮都已隐藏）。
     * ⚠️ 必须放在 stage/panel 都已定义的**这里**：上一版插在 head 阶段 ⇒ 引用未定义变量 ⇒ mount 抛错、小地图整个挂不上（实测踩过）。 */
    stage.style.cursor = 'zoom-in';
    stage.addEventListener('dblclick', function (e) {
      e.preventDefault();
      open = !open;
      prefSave({ open: !!open });
      wrap.setAttribute('data-mm-minimap-collapsed', open ? '0' : '1');
      if (open) { try { draw(); } catch (err) { /* 忽略 */ } }
    });
    /* 【tmwbiwxod】侧栏让位必须写**内联**：拖动过标题条后位置改用 left/top 表达，
     * 内联 right 压过样式表（连 !important 也压）⇒ 只能在这里算。 */
    const sidebarOffsetPx = () => {
      return (MM.pageRect && MM.pageRect().sidebarWidth) || 0;   /* 【tmwd0grsp】统一真源 */
    };
    const applySidebarOffset = () => {
      /* 【tmwipca86 ①】去掉"盖住中央就强制收回角落"：老板实测"拖动反常识、拖完内容不见" ——
       * 一拖到中间就被弹回角落。现在只做安全区夹取：拖到哪就在哪，越界才往里推。 */
      if (wrap.dataset.mmDragged === '1') {
        try {
          /* 【tmwk1gd8b】夹取按**画布可用区**（#mindmap-container 的 rect，天然扣掉 DSH 侧栏），不按窗口算；
           * 可用区尺寸变化时位置按相对比例跟着走（缩放前在右下角 ⇒ 最大化后仍在右下角）。 */
/* 【tmwn4ijml】夹取范围改成窗口（原来按画布可用区 ⇒ 拖不到侧栏上方） */
          const __pb = panelBounds();
          const BL = __pb.l, BT = __pb.t, BR = __pb.r, BB = __pb.b;
          const r0 = wrap.getBoundingClientRect();
          let lx = r0.left, ly = r0.top;
          const availW = Math.max(1, BR - BL), availH = Math.max(1, BB - BT);
          if (applySidebarOffset.pw && applySidebarOffset.ph) {
            lx = BL + (r0.left - applySidebarOffset.pl) * (availW / applySidebarOffset.pw);
            ly = BT + (r0.top - applySidebarOffset.pt) * (availH / applySidebarOffset.ph);
          }
          applySidebarOffset.pw = availW; applySidebarOffset.ph = availH;
          applySidebarOffset.pl = BL; applySidebarOffset.pt = BT;
          const nx = Math.min(Math.max(BL + 8, Math.round(lx)), Math.max(BL + 8, BR - r0.width - 8));
          const ny = Math.min(Math.max(BT + 8, Math.round(ly)), Math.max(BT + 8, BB - r0.height - 8));
          wrap.style.left = nx + 'px'; wrap.style.top = ny + 'px';
        } catch (e) { /* 量不出来就不动 */ }
        return;
      }
      wrap.style.right = (sidebarOffsetPx() + 16) + 'px';
      wrap.style.bottom = '16px';
    };
    step('before-applySidebarOffset');
    try { applySidebarOffset(); step('after-applySidebarOffset'); } catch (e) { step('applySidebarOffset', e); }
    window.addEventListener('resize', applySidebarOffset);
    /* 【tmweld6m1 · 最大化/还原】窗口尺寸一变，"内容 vs 视口"的定标就该重算：
     * 只 repaintFrameNow 只挪蓝框、不重算 scale ⇒ 最大化后整张图的比例还是旧窗口的（老板实测对不上）。
     * 这里 resize 后重跑一次 draw()（= 重新 fit + 重画），并把蓝框跟上去。 */
    let maximizeFitTimer = 0;
    window.addEventListener('resize', function () {
      clearTimeout(maximizeFitTimer);
      maximizeFitTimer = setTimeout(function () {
        try { if (MM.minimapSync) MM.minimapSync(); draw(); repaintFrameNow(); } catch (e) { /* 重算失败保持原样 */ }
      }, 120);
    });
    document.addEventListener('dsh-sidebar:layout', function () { applySidebarOffset(); repaintFrameNow(); });
    /* 【tmwbiwxod】让位不再轮询：由 MM.minimapSync（布局变化时）与 resize/dsh-sidebar:layout 事件驱动 */
    step('before-prefRead');
    /* 【tmwbiwxod 根因】原来这里写的是 prefRead()，但本模块只有 prefAll()/prefSave() ⇒ 抛 ReferenceError ⇒ mount 在此中断、timer 与首帧 draw 都没装上。 */
    try { open = prefAll().open !== false; step('prefRead-ok'); } catch (e) { open = true; step('prefRead-fallback', e); }
    step('after-prefRead');
    wrap.setAttribute('data-mm-minimap-collapsed', open ? '0' : '1');
    btn.textContent = open ? '收起' : '展开';

    let dragging = false;
    const onMove = (e) => { if (dragging) { jumpAt(e.clientX, e.clientY); } };
    /* 【tmwilychi ③】移动视野**只认左键**（e.button === 0）：老板原话"右键的移动红框效果要去掉"。
     * 右键在 canvas 上只负责弹菜单（wrap 的 contextmenu 监听）。 */
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true; try { cv.setPointerCapture(e.pointerId); } catch (err) {}
      jumpAt(e.clientX, e.clientY);
    });
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', () => { dragging = false; });
    cv.addEventListener('pointercancel', () => { dragging = false; });

    /* 【tmwbiwxod · 单向数据流】这里**不再**轮询、不再 setTimeout 补画：
     * 小地图是**纯渲染器** —— 只吃 `push(rects, view)`；谁改布局谁推一次（唯一触发点 MM.minimapSync）。
     * 原来的 300ms 轮询与三次 setTimeout 已删（mount 中途一抛异常，它们会一起没了）。 */
    /* 【tmwe6gjea ①】mount 后立刻要一次数据：小地图是纯渲染器，没人 push 它就是白的
     * （实测 stats().pushed = -1 = 从未 push 过 ⇒ 缩略图里一个节点都没有）。
     * 这里主动向 app-view 要一次；拿不到（还没打开项目）也不报错，下一次布局变化会再推。 */
    try { if (MM.minimapSync) MM.minimapSync(); } catch (e) { step('sync-on-mount', e); }
    /* 【tmweld6m1】挂载后加一个**有界看门狗**：项目可能在本模块挂载之后才打开（走 #project-select 等
     * 不经过 MM.openProject 包装的路径），那种情况下没有任何人有义务再推一次 ⇒ 缩略图永远空白
     * （实测 pushed=0、canvas alpha 全 0）。这里每 400ms 试着要一次，拿到数据就停，最多 15 次。 */
    (function watchdog() {
      var n = 0;
      var iv = setInterval(function () {
        n++;
        try { if (lastPushedCount > 0 || n > 15) { clearInterval(iv); return; } MM.minimapSync && MM.minimapSync(); }
        catch (e) { if (n > 15) clearInterval(iv); }
      }, 400);
    })();    /* 【tmweupaxv ②】展开/折叠是 jsMind 自己改 DOM 可见性，**不会**走 relayout 那条通知链 ⇒
     * 缩略图会一直画着收起前的样子。这里挂一个 1s 的轻量看护：只要"屏上可见节点数"变了就补推一次，
     * 不变就什么都不做（成本≈一次 querySelectorAll 计数）。 */
    (function visWatch() {
      var lastVis = -1;
      setInterval(function () {
        try {
          var el = document.getElementById("mindmap-container") || document;
          var all = el.querySelectorAll ? el.querySelectorAll("jmnode[nodeid]") : [];
          var n = 0;
          for (var ii = 0; ii < all.length; ii++) { if (all[ii].getClientRects().length > 0) n++; }
          if (n !== lastVis) { lastVis = n; if (MM.minimapSync) MM.minimapSync(); }
        } catch (e) { /* 数不出来就算了 */ }
      }, 1000);
    })();

    step('mount-end');
    return wrap;
  }

  /** 【tmwbiwxod · 单向数据流】小地图的**唯一输入**：
   *   `rects` = [{x,y,w,h}] 世界坐标矩形清单（已物化节点，含屏幕外）；`view` = {s,x,y}。
   *  模块内**不查 jm、不算数据**，只负责等比缩小 + 画。
   *  返回 { painted: 布尔, count: 数量 } —— 便于断言"推一次就画出来了"。 */
  function push(rects, view) {
    if (!ctx) return { painted: false, count: 0, why: "no-ctx" };
    const list = Array.isArray(rects) ? rects : [];
    /* 【tmweld6m1】保留 id：读数时要能"按节点查它在缩略图上的绘制坐标"（stats 的样本原来不带 id）。 */
    lastRects = list.map(function (r) { return Object.assign({}, r); });
    paintList(list);
    try { paintViewAt(view || { s: 1, x: 0, y: 0 }); }
    catch (e) { window.__mmViewErr = String((e && e.stack) || e); }
    lastPushedCount = list.length;
    return { painted: list.length > 0, count: list.length };
  }

  /* 【tmwmx6fii】只读出口：判据用它数"小地图要画哪些节点"（含/不含隐藏的根） */
  MM.minimapTreeOf = function (jmArg) { return treeOf(jmArg || (MM.state && MM.state.jm)); };
  MM.minimapRootHidden = rootHiddenNow;
  MM.minimap = {
    KEY: KEY,
    mount: mount,
    refresh: draw,       // 兼容旧调用（会自己读一次树）；新代码请用 push
    /* 【tmwbu1rru ⑤】只更新蓝框（拖/缩放时高频调用；不重画整树） */
    updateView: function (view) { try { paintViewAt(view); return true; } catch (e) { return false; } },
    /* 【tmwe6gjea ③】lastFit 用 getter 暴露 —— fit() 可能在 MM.minimap 还不存在时先跑，
     * 那一刻赋值会抛（实测 lastFit 读到 null）。 */
    get lastFit() { return lastFit; },
    stats: function () { return { textCount: lastTextCount, lineCount: lastLineCount, pushed: lastPushedCount, rectCount: (lastRects || []).length,
      scale: scale, offX: offX, offY: offY, rects: (lastRects || []).slice(0, 40) }; },
    push: push,
    isOpen: function () { return open; },
    toggle: function (v) { if (panel) { open = v === undefined ? !open : !!v; prefSave({ open: !!open }); panel.setAttribute('data-mm-minimap-collapsed', open ? '0' : '1'); } return open; },
    jumpAt: jumpAt,
    _treeOf: treeOf,
    _prefersReduced: REDUCE
  };
})(typeof self !== 'undefined' ? self : this);
