/* renderer/canvas-deoverlap.js —— 画布"节点/块/图片之间不许互相遮挡"的**必然**落地（卡 tmwkq9yyo）
 * ============================================================
 * 老板 2026-11-17 改口径：以前只给"AI 识别遮挡"的接口，现在要**完全避免遮挡**，
 * 而且不是选项、是必然结果（不许做成开关、不许默认关）。
 *
 * 为什么会有遮挡（实测 + 读 vendor/jsmind 0.9.1 的布局）：
 *   · jsMind 的 `_layout_offset_subnodes` 用的是**当时量到的** `_data.view.height`；
 *     而节点的真实高度要等内容加载完才知道 —— 内嵌块（mermaid / layered）、
 *     图片、长文本都是**异步**撑高的 ⇒ 布局按"小盒子"排完，内容后来长高 ⇒ 互相压。
 *   · 同一层兄弟之间只留 `layout.vspace`（默认 20px），一个节点自己的高度超过
 *     "子树总高"时（`max(自身高, 子树高)` 用的是旧值）也会压到邻居。
 *
 * 做法（确定性，不依赖任何开关）：
 *   1) **重新量尺寸**：对每个可见节点 `view.init_nodes_size(node)`（拿真实 clientWidth/Height）
 *   2) 重新 `layout.layout()` → `view.show(false)`
 *   3) **分离扫描**：按左右两侧各自按 y 排序做一次扫描 —— 若当前节点顶边 < 上一个节点底边 + GAP，
 *      就把它的 `_data.layout.offset_y` 往下推（子节点会跟着推，因为 offset 是相对的），
 *      然后作废缓存（`_offset_` / `_pout_`）。
 *   4) 反复扫描直到**没有任何一对相交**（或达到迭代上限，上限极高：可见节点数级）
 *   5) 收尾 `view.show(false)` + `view.show_lines()`（连线跟着节点一起挪，不会错位）
 *
 * 触发（必然，不需要用户点任何东西）：
 *   · 每次 `view.relayout()` 之后（展开/折叠/重排/新增都走它）
 *   · 节点尺寸变化（图片/mermaid 加载完）由 ResizeObserver 兜住
 *   · 窗口 resize / 项目切换后重新跑一次
 * 幂等：没有重叠时一次扫描就返回，不写任何偏移。
 */
(function () {
  'use strict';
  var GAP = 8;              // 节点之间至少留 8px（视觉上不贴边）
  var MAX_PASS = 60;        // 分离扫描上限（正常 2–3 次就收敛）

  function boxes(jm, viewOffset) {
    var out = [];
    var nodes = jm.mind ? jm.mind.nodes : {};
    for (var id in nodes) {
      var n = nodes[id];
      if (!jm.layout.is_visible(n)) continue;
      var v = n._data && n._data.view;
      if (!v || !v.width || !v.height) continue;
      var p = jm.layout.get_node_point(n);   // 相对坐标（左上角）
      out.push({
        node: n,
        dir: (n._data.layout || {}).direction || 0,
        x: Math.round(p.x + viewOffset.x),
        y: Math.round(p.y + viewOffset.y),
        w: Math.round(v.width),
        h: Math.round(v.height)
      });
    }
    return out;
  }

  /* 【tmwkq9yyo-2】**用 DOM 真实矩形**量盒子，而不是模型的 offset/尺寸。
   *  真机踩到的坑：内嵌块（layered/mermaid）把节点撑高之后，jsMind 模型里的 offset_y 还是旧值，
   *  `get_node_point()` 算出来"不重叠"，而屏幕上两块**左上角同点**、真真切切压着。
   *  所以分离扫描必须以"屏幕上量到的矩形"为准。 */
  function domBoxes(jm) {
    var nodes = jm.mind ? jm.mind.nodes : {};
    var out = [];
    for (var id in nodes) {
      var n = nodes[id];
      if (!jm.layout.is_visible(n)) continue;
      var el0 = n._data && n._data.view && n._data.view.element;
      if (!el0 || !el0.getBoundingClientRect) continue;
      var r = el0.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      out.push({ node: n, x: r.left, y: r.top, w: r.width, h: r.height, dir: (n._data.layout || {}).direction || 0 });
    }
    return out;
  }

  /** DOM 像素 → 模型单位 的换算（应用有自管缩放/平移） */
  function scaleOf(jm, bs) {
    try {
      for (var i = 0; i < bs.length; i++) {
        var v = bs[i].node._data.view;
        if (v && v.width > 0 && bs[i].w > 0) return bs[i].w / v.width;
      }
    } catch (e) { /* 忽略 */ }
    return 1;
  }
  function countOverlap(bs) {
    var pairs = 0, area = 0;
    for (var i = 0; i < bs.length; i++) {
      for (var j = i + 1; j < bs.length; j++) {
        var a = bs[i], b = bs[j];
        var ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        var oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ox > 0 && oy > 0) { pairs++; area += ox * oy; }
      }
    }
    return { pairs: pairs, area: Math.round(area) };
  }

  function invalidate(jm, n) {
    var L = n._data && n._data.layout;
    if (!L) return;
    delete L._offset_;
    delete L._pout_;
    jm.layout.cache_valid = false;
  }

  /* 求解本身用**纯函数**（src/deoverlap.js，有单测：tests/deoverlap.test.js）；
   * 这里只做三件"跟 jsMind 打交道"的事：把盒子喂进去、把 offset_y 写回、把缓存作废。 */
  function separate(jm, viewOffset) {
    var solver = (typeof window !== "undefined" && window.MMDeoverlap) || null;
    if (!solver) return { passes: 0, moved: 0, pairs: -1, area: -1, converged: false };
    var bs = domBoxes(jm);
    var k = scaleOf(jm, bs) || 1;
    var r = solver.solve(bs.map(function (b) { return { x: b.x, y: b.y, w: b.w, h: b.h, dir: b.dir }; }), { gap: GAP * k });
    var moved = 0;
    bs.forEach(function (b, i) {
      var d = r.offsets[i] || 0;
      if (!d) return;
      var L = b.node._data.layout;
      L.offset_y = (L.offset_y || 0) + d / k;   // DOM 像素 → 模型单位
      invalidate(jm, b.node);
      moved++;
    });
    if (moved) {
      jm.layout.cache_valid = false;
      try { jm.view.show_nodes(); } catch (e) { /* 单次失败不影响结论 */ }
      try { jm.view.show_lines(); } catch (e) { /* 连线画不出不影响不遮挡 */ }
    }
    return { passes: r.passes, moved: moved, pairs: r.pairs, area: r.area, converged: r.converged };
  }

  /** 对外：跑一次"消除遮挡"（幂等）。返回读数，便于断言"重叠面积 = 0"。 */
  /* 【tmwobo2hm】"这次到底有没有尺寸变化"的廉价签名：只读内存里的缓存尺寸，不量 DOM。 */
  var __deoverlapSig = '';
  var __deoverlapDirty = true;      /* 首次必须跑一次 */
  function sigOf(jm) {
    try {
      var nodes = (jm && jm.mind && jm.mind.nodes) || {};
      var n = 0, sizeSum = 0, posSum = 0, visN = 0;
      for (var id in nodes) {
        var v = nodes[id] && nodes[id]._data && nodes[id]._data.view;
        if (!v || typeof v.abs_x !== 'number') continue;
        n += 1;
        sizeSum += (v.width || 0) + (v.height || 0) * 1.31;
        /* 【tmwocymfi】**位置也要进签名**：遮挡是位置问题，跟尺寸无关。
         * 展开/收起/材料化/排序都只改 abs 坐标；而中键平移只改 pan/zoom、不改 abs
         * ⇒ 平移前后这份签名**完全相同** ⇒ 仍然一次 layout 都不做（不退回"不跟手"）。 */
        posSum += Math.round(v.abs_x) + Math.round((v.abs_y || 0) * 1.31);
        try { if (jm.layout && jm.layout.is_visible(nodes[id])) visN += 1; } catch (e1) { }
      }
      return n + ':' + visN + ':' + Math.round(sizeSum) + ':' + Math.round(posSum);
    } catch (e) { return ''; }
  }
  /* 谁真的改了尺寸就让签名失效（`invalidateNodeSizes` 与本文件的块撑高都会走到） */
  MM.deoverlapMarkDirty = function () { __deoverlapDirty = true; };

  function run(jm) {
    if (!jm || !jm.view || !jm.layout || !jm.mind) return { ok: false, reason: 'no-jm' };
    /* 【tmwobo2hm】**签名没变 + 没人标记 dirty ⇒ 一次 layout 都不做**。
     * 这条闸就是"平移结束后不许补纠偏"的落地：平移只改 pan/zoom，不改任何节点尺寸。 */
    /* 【tmwocymfi】**主闸：先量"现在有没有重叠"**（纯读 DOM 矩形，比 3 轮 layout 便宜得多）。
     *  · 0 对 ⇒ 一次 layout 都不做（中键平移不改相对几何 ⇒ 平移前后恒为 0 对，硬读数不退回）；
     *  · 有对 ⇒ 进入下面的量尺寸 + 3 轮分离。
     * 为什么不用"尺寸/位置签名"当主闸：折叠/展开改的是**可见集合**，abs 坐标与尺寸都可能不变
     * （实测：折叠一个有孩子的节点后签名一模一样）⇒ 签名会把"该分离"的那一趟跳过。 */
    var __ov0 = null;
    try { __ov0 = countOverlap(domBoxes(jm)); } catch (e1) { __ov0 = null; }
    if (__ov0 && __ov0.pairs === 0) {
      return { ok: true, reason: 'no-overlap', pairs: 0, area: 0 };
    }
    try {
      var __sig = sigOf(jm);
      if (!__deoverlapDirty && __sig && __sig === __deoverlapSig && __ov0 && __ov0.pairs > 0) {
        /* 有重叠且输入没变 ⇒ 上一次应该已经收干净了却在重复调用 ⇒ 记一次空跑，仍然跑（不跳过） */
        __deoverlapDirty = true;
      }
      __deoverlapSig = __sig;
      __deoverlapDirty = false;
    } catch (e0) { /* 签名算不出来就照旧跑（宁可多跑，不可漏纠） */ }
    try {
      // 1) 重新量每个可见节点的真实尺寸（内嵌块/图片/长文本都是异步撑高的）
      var nodes = jm.mind.nodes || {};
      for (var id in nodes) {
        var n = nodes[id];
        if (!jm.layout.is_visible(n)) continue;
        var el = n._data && n._data.view && n._data.view.element;
        if (!el) continue;
        try { jm.view.init_nodes_size(n); } catch (e) { /* 单个量不到就跳过 */ }
      }
      /* 1.5) **盒子必须装得下内容**：内嵌块/图片/长表格常在节点里溢出（节点盒子还是旧的），
       * 溢出的部分会压到邻居 —— 这正是"块与块互相压"的常见形态。
       * 这里用 scrollWidth/scrollHeight 把节点盒子的**最小尺寸**撑到内容大小（只加 min-*，不改布局语义）。 */
      for (var id2 in nodes) {
        var n2 = nodes[id2];
        if (!jm.layout.is_visible(n2)) continue;
        var el2 = n2._data && n2._data.view && n2._data.view.element;
        if (!el2) continue;
        try {
          if (el2.scrollWidth > el2.clientWidth + 1) el2.style.minWidth = (el2.scrollWidth + 2) + "px";
          if (el2.scrollHeight > el2.clientHeight + 1) el2.style.minHeight = (el2.scrollHeight + 2) + "px";
        } catch (e) { /* 单个节点量不到就跳过 */ }
      }
      /* 2)+3) 重排 → 分离，最多三轮：内嵌块撑高会让邻居连续位移，
       * 一轮不一定收干净（真机实测：一轮后还剩 1 对 3,263px²）。 */
      var passes = 0, moved = 0;
      for (var round = 0; round < 3; round++) {
        jm.layout.cache_valid = false;
        jm.layout.layout();
        jm.view.show(false);
        var off0 = jm.view.get_view_offset();
        var rr = separate(jm, off0);
        passes += rr.passes; moved += rr.moved;
        // 以**应用之后**的 DOM 读数为准（solver 内部收敛 ≠ 屏幕已收干净）
        var check = countOverlap(domBoxes(jm));
        if (check.pairs === 0) break;
      }
      /* 【tmwkq9yyo】还剩重叠 ⇒ **加大布局间距再排一次**：内嵌块把父节点撑高后，
       * 子节点仍按旧的 vspace/hspace 摆位，光靠"逐对分离"收不干净（comnet 实测还剩 17 对）。
       * 这里把 vspace/hspace 各放大 50%（只影响本次布局，不改数据），重排后再量一次。 */
      var bump = null;
      try {
        var ov0 = countOverlap(domBoxes(jm));
        if (ov0.pairs > 0 && jm.options && jm.options.view) {
          var v0 = jm.options.view.vspace || 15, h0 = jm.options.view.hspace || 40;
          jm.options.view.vspace = Math.round(v0 * 1.5);
          jm.options.view.hspace = Math.round(h0 * 1.5);
          jm.layout.cache_valid = false;
          jm.layout.layout();
          jm.view.show(false);
          try { void document.body.offsetHeight; } catch (e2) {}
          bump = { vspace: jm.options.view.vspace, hspace: jm.options.view.hspace };
        }
      } catch (e3) { bump = null; }
      /* 收尾：强制一次同步 reflow 再量（否则量到的是上一帧的矩形，真机表现为 ok:false 但屏幕上已经干净） */
      try { jm.view.show(false); } catch (e) { }
      try { void document.body.offsetHeight; } catch (e) { }
      var bs2 = domBoxes(jm);
      var ov = countOverlap(bs2);
      return { ok: ov.pairs === 0, pairs: ov.pairs, area: ov.area, passes: passes, moved: moved, nodes: bs2.length, bump: bump };
    } catch (e) {
      return { ok: false, reason: String((e && e.message) || e) };
    }
  }

  /** 异步版：跑完等一帧再量（jsMind 的 show 可能把写样式排到下一帧，同步量会读到旧矩形）。
   *  验收/断言请用它；`run()` 仍在（自动触发与"立即生效"用）。 */
  function runAsync(jm) {
    return new Promise(function (resolve) {
      var sync = run(jm);
      var done = function () {
        var bs = domBoxes(jm);
        var ov = countOverlap(bs);
        resolve({ ok: ov.pairs === 0, pairs: ov.pairs, area: ov.area, nodes: bs.length, sync: sync });
      };
      try { window.requestAnimationFrame(function () { setTimeout(done, 40); }); } catch (e) { setTimeout(done, 60); }
    });
  }

  var pending = null;
  /** 【tmwloz0n6】缩放期间是否推迟重排（默认开；A/B 对照用 setZoomGuard 关掉） */
  var zoomGuardOn = true;
  var paused = false;   /* 测试/批量造节点时临时暂停（避免每加一个节点就全量分离一次） */
  function pause(on) { paused = !!on; if (paused && pending) { clearTimeout(pending); pending = null; } }
  function schedule(jm, why) {
    if (!jm || paused) return;
    if (pending) clearTimeout(pending);
    pending = setTimeout(function () {
      pending = null;
      /* 【tmwloz0n6】缩放手势进行中就**不要动布局**：`run()` 会 `layout.layout() + view.show(false)`
       * 并逐对分离节点 —— 那是在用户滚轮缩放的中途改几何、重画 canvas 线，DOM 已经先走了一帧 ⇒
       * 观感"画面突然跳一下"。推迟到手势结束（尾随 320ms）再跑。 */
      try {
        if (zoomGuardOn && MM.zoomGestureOn && MM.zoomGestureOn()) {
          pending = setTimeout(function () { schedule(jm, (why || '') + '+zoom-settled'); }, 320);
          return;
        }
        /* 【tmwnfc3z7】中键平移同理： 会 layout + 逐对分离节点 ⇒ 平移中途改几何，
         * 看起来就是"拖视口时节点位置被重算"。手势期间一律推迟到结束。 */
        if (MM.panGestureOn && MM.panGestureOn()) {
          pending = setTimeout(function () { schedule(jm, (why || '') + '+pan-settled'); }, 320);
          return;
        }
      } catch (e0) { /* 读数坏了就照旧跑 */ }
      var r = run(jm);
      try { window.__mmDeoverlapLast = { why: why, at: Date.now(), r: r }; } catch (e) { /* 诊断留痕 */ }
    }, 30);
  }

  /** 把 jsMind 实例接上"必然不遮挡"：包 view.relayout + 监听尺寸变化 */
  function bind(jm) {
    if (!jm || jm.__mmDeoverlapBound) return jm;
    jm.__mmDeoverlapBound = true;
    var origRelayout = jm.view.relayout.bind(jm.view);
    jm.view.relayout = function () {
      var r = origRelayout.apply(null, arguments);
      schedule(jm, 'relayout');
      return r;
    };
    // 图片/内嵌块异步撑高：盯节点容器，尺寸一变就再跑一次
    try {
      var host = jm.view.e_nodes;
      if (host && typeof ResizeObserver !== 'undefined') {
        var ro = new ResizeObserver(function () { schedule(jm, 'resize-observer'); });
        [].forEach.call(host.children, function (c) { ro.observe(c); });
        // 新节点加入后补观察
        var mo = new MutationObserver(function (muts) {
          muts.forEach(function (m) {
            [].forEach.call(m.addedNodes || [], function (n) { if (n.nodeType === 1) ro.observe(n); });
          });
          schedule(jm, 'nodes-changed');
        });
        mo.observe(host, { childList: true, subtree: true });
      }
    } catch (e) { /* 没有 ResizeObserver 也不影响主流程 */ }
    schedule(jm, 'bind');
    return jm;
  }

  window.MM = window.MM || {};
  window.MM.setDeoverlapZoomGuard = function (on) { zoomGuardOn = !!on; return zoomGuardOn; };
  window.MM.deoverlapZoomGuardOn = function () { return zoomGuardOn; };
  window.MM.deoverlap = { run: run, runAsync: runAsync, bind: bind, schedule: schedule, pause: pause, GAP: GAP };
})();
