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
    var bs = boxes(jm, viewOffset);
    var solver = (typeof window !== "undefined" && window.MMDeoverlap) || null;
    if (!solver) return { passes: 0, moved: 0, pairs: -1, area: -1, converged: false };
    var r = solver.solve(bs.map(function (b) { return { x: b.x, y: b.y, w: b.w, h: b.h, dir: b.dir }; }), { gap: GAP });
    var moved = 0;
    bs.forEach(function (b, i) {
      var d = r.offsets[i] || 0;
      if (!d) return;
      var L = b.node._data.layout;
      L.offset_y = (L.offset_y || 0) + d;
      invalidate(jm, b.node);
      moved++;
    });
    if (moved) {
      jm.layout.cache_valid = false;
      try { jm.view.show(false); } catch (e) { /* 单次失败不影响结论 */ }
    }
    return { passes: r.passes, moved: moved, pairs: r.pairs, area: r.area, converged: r.converged };
  }

  /** 对外：跑一次"消除遮挡"（幂等）。返回读数，便于断言"重叠面积 = 0"。 */
  function run(jm) {
    if (!jm || !jm.view || !jm.layout || !jm.mind) return { ok: false, reason: 'no-jm' };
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
      // 2) 用真实尺寸重排一次
      jm.layout.cache_valid = false;
      jm.layout.layout();
      jm.view.show(false);
      // 3) 分离扫描
      var off = jm.view.get_view_offset();
      var r = separate(jm, off);
      // 4) 收尾：节点 + 连线一起落到新位置
      jm.view.show(false);
      try { jm.view.show_lines(); } catch (e) { /* 连线画不出不影响不遮挡本身 */ }
      var bs = boxes(jm, off);
      var ov = countOverlap(bs);
      return { ok: ov.pairs === 0, pairs: ov.pairs, area: ov.area, passes: r.passes, moved: r.moved, nodes: bs.length };
    } catch (e) {
      return { ok: false, reason: String((e && e.message) || e) };
    }
  }

  var pending = null;
  var paused = false;   /* 测试/批量造节点时临时暂停（避免每加一个节点就全量分离一次） */
  function pause(on) { paused = !!on; if (paused && pending) { clearTimeout(pending); pending = null; } }
  function schedule(jm, why) {
    if (!jm || paused) return;
    if (pending) clearTimeout(pending);
    pending = setTimeout(function () {
      pending = null;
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
  window.MM.deoverlap = { run: run, bind: bind, schedule: schedule, pause: pause, GAP: GAP };
})();
