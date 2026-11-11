/* ============================================================
 * renderer/edge-draw.js —— 自由画布的「边」：把 route.points 真的画成 SVG 折线（DOM 层）
 * ------------------------------------------------------------
 * 与 `edge-*` 三件的分工（**别再添第四套**）：
 *   · `edge-store.js`  —— 边的**落盘形状**（纯函数）；
 *   · `edge-router.js` —— **正交路由 + 收据门禁**（纯函数，出 `points`）；
 *   · `edge-interact.js` —— **手势**（把手 → 拖 → 松手），松手后把 `routes` 交给 `drawEdges`；
 *   · **本文件** —— 只做一件事：`points` → `<path d>`。**不查全局状态、不建容器**（层由调用方递进来）。
 *   · `app-core.js` 的 `edgeDraw(routes)` 是**接线**：记账（`edgeRoutes`）+ 把屏幕像素换算成画布逻辑坐标 + 调本文件。
 *
 * 为什么单独一个文件（而不是塞进 app-core）：
 *   ① 画是**纯 DOM 变换**（points → d 字符串 → 元素），可以拿假 DOM 桩在 node 里逐条断言，
 *      不必起 Electron（验收脚本见 `.review/<日期>-画线/selftest.js`）；
 *   ② `app-core.js` 已 1900 行，再堆 SVG 细节没人读得动 —— 与 `edge-*` 三件的拆法一致。
 *
 * 四条纪律（每条都对应一个会被判据抓住的坏结果）：
 *   ① **幂等**：`drawInto` 先把层清空再画 ⇒ 同一条边重复画不会越画越多（清空是整层清，箭头 defs 一起重建）；
 *   ② **色不硬编码**：描边/箭头取 `renderer/tokens.css` 的 CSS 变量（`--axis-rel` = "关联层：线 + 节点描边"那一档），
 *      并且**写内联 style 而不是 presentation attribute** —— 后者（`stroke="var(--x)"`）不吃 `var()` ✗；
 *   ③ **`pointer-events: none`**：边层只给人看，绝不挡节点点击 / 拖动 / 右上角把手；
 *   ④ **不画半成品**：`points` 少于 2 个点的 route 直接跳过（画一条退化线比不画更误导）。
 *
 * ⚠️ 坐标系：本文件**原样使用**收到的 `points`，不做任何换算 —— "屏幕像素 → 画布逻辑坐标"那一跳
 *    在 `app-core.js` 的 `edgeToLogical`（它读的是 `fdApplyView` 用的**同一个** `fdView`）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const LAYER_ID = 'mm-edge-layer';
  const ARROW_ID = 'mm-edge-arrow';
  const CLS_LINE = 'mm-edge-line';
  const CLS_LABEL = 'mm-edge-label';       // 边上的**语义类型**标注（老板 2026-11-06「边带含义」）

  /* 层的样式（与 `app-related.js` 的关系层同款：绝对定位在原点、`overflow:visible` 才画得到负坐标）。
   * `z-index:0` + 作为宿主的**第一个子元素** ⇒ 按树序先画 ⇒ 永远在节点之下（节点层没有 z-index）。 */
  const LAYER_CSS = 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none;z-index:0';

  /* 线色/线宽：只认 tokens.css 的变量（改主题时线跟着变，不在这里抄色值）。 */
  const STROKE = 'var(--axis-rel)';
  const STROKE_WIDTH = '1.6';

  /** `points` 归一成 `[[x,y], …]`：只留**两个数都是有限数**的点（NaN/字符串一律踢掉，免得出现 "MNaN"）。 */
  function pointsOf(route) {
    const pts = (route && Array.isArray(route.points)) ? route.points
      : (Array.isArray(route) ? route : []);
    const out = [];
    for (const p of pts) {
      if (!p || typeof p.length !== 'number' || p.length < 2) continue;
      const x = Number(p[0]), y = Number(p[1]);
      if (!isFinite(x) || !isFinite(y)) continue;
      out.push([x, y]);
    }
    return out;
  }

  /** 折线点 → `d`：`M x y L x y L x y`（**只画折线**，不做贝塞尔 —— 路由本来就是正交折线）。 */
  function edgePathD(points) {
    const pts = pointsOf({ points: points });
    if (!pts.length) return '';
    let d = 'M' + pts[0][0] + ' ' + pts[0][1];
    for (let i = 1; i < pts.length; i++) d += ' L' + pts[i][0] + ' ' + pts[i][1];
    return d;
  }

  /** 折线的**中点**（标注就摆这儿）：取中间那一小段的中点，不按长度积分 —— 正交折线等长段居多，
   *  积分版在拐角处会飘到线上看不见的地方，反而更难读。 */
  function midOf(pts) {
    if (!pts || !pts.length) return null;
    if (pts.length === 1) return [pts[0][0], pts[0][1]];
    const i = Math.floor((pts.length - 1) / 2);
    const a = pts[i], b = pts[i + 1];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }

  /** 一条边的标注文字（**唯一的拼法**）：
   *  · 有语义类型 ⇒ 中文名（`支持/反驳/关联/自定义说明`），`custom` 后面再跟用户写的那句说明；
   *  · 没有类型但有 `label` ⇒ 只画 label（老数据里可能已经有人写了说明，别把它藏掉）；
   *  · 两样都没有 ⇒ 空串（不画空 `<text>`，免得留下一个看不见的元素骗判据）。 */
  function edgeLabelTextOf(route) {
    const r = route || {};
    const kindZh = (MM.edgeKindLabel && r.kind) ? String(MM.edgeKindLabel(r.kind) || '') : '';
    const label = (typeof r.label === 'string' && r.label) ? r.label : '';
    /* 【tmwc4n6gt】幂等保护：数据里的 label 有些**自带类型前缀**（如 '关联：扇出分支 1。'），
     * 再拼一次就变成 '关联：关联：…'（实测 9 条边标签全是这样）。
     * 只看文本、**不改数据**：已经以前缀开头就原样返回。
     * 只认两种分隔符：全角 '：' 与半角 ':'（数据里两种都可能出现）。 */
    if (kindZh && label) {
      var pre1 = kindZh + '：', pre2 = kindZh + ':';
      if (label.indexOf(pre1) === 0 || label.indexOf(pre2) === 0) return label;
      return pre1 + label;
    }
    if (kindZh) return kindZh;
    return label;
  }

  /** 清空边层：把子元素逐个摘掉（`innerHTML=''` 在 SVG 上不通用，且这里不依赖 innerHTML 的解析）。 */
  function clearInto(layer) {
    if (!layer) return 0;
    let n = 0;
    while (layer.firstChild) { layer.removeChild(layer.firstChild); n++; }
    try { layer.setAttribute('data-count', '0'); } catch (e) { /* 桩/老引擎没有 setAttribute：不算失败 */ }
    return n;
  }

  /** 箭头：`<defs><marker>`。`orient="auto"` ⇒ 箭头顺着线尾方向；`markerUnits="strokeWidth"` ⇒ 跟着线宽缩放。
   *  ⚠️ 箭头**用 `<polygon>` 而不是 `<path>`**：边层里的 `<path>` 只该是"边"本身，
   *  判据（冒烟 / 复核脚本）数 `path` 时才不会把箭头也算进去（数错了会把"2 条边"读成 3 ✗）。 */
  function buildArrowDefs(doc) {
    const defs = doc.createElementNS(SVG_NS, 'defs');
    const marker = doc.createElementNS(SVG_NS, 'marker');
    marker.setAttribute('id', ARROW_ID);
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '9');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '6');
    marker.setAttribute('markerHeight', '6');
    marker.setAttribute('markerUnits', 'strokeWidth');
    marker.setAttribute('orient', 'auto');
    const tip = doc.createElementNS(SVG_NS, 'polygon');
    tip.setAttribute('points', '0,0 10,5 0,10');
    tip.setAttribute('data-role', 'edge-arrow');
    tip.style.fill = STROKE;          // 箭头不吃 marker 的继承 ⇒ 自带同一个变量色
    marker.appendChild(tip);
    defs.appendChild(marker);
    return defs;
  }

  /**
   * 把 routes **画进**给定层（幂等：先清空再画）。
   * @param {Element} layer  `#mm-edge-layer`（由调用方保证是本模块建的那一个）
   * @param {Array<{id?:string, from?:string, to?:string, points:Array<number[]>}>} routes
   * @returns {number} 真正画出的 `<path>` 条数（`points` 不足 2 个的 route 不计）
   */
  function edgeDrawInto(layer, routes) {
    if (!layer) return 0;
    const doc = layer.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return 0;
    clearInto(layer);                          // ① 幂等：整层清空（含上一轮的箭头 defs）
    layer.appendChild(buildArrowDefs(doc));
    const list = Array.isArray(routes) ? routes : [];
    let drawn = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i] || {};
      const pts = pointsOf(r);
      if (pts.length < 2) continue;            // ④ 画不出线 ⇒ 跳过，不画半成品
      const p = doc.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', edgePathD(pts));
      p.setAttribute('class', CLS_LINE);
      p.setAttribute('data-role', 'edge-line');
      p.setAttribute('data-edge-id', String(r.id == null ? ('e' + i) : r.id));
      p.setAttribute('data-from', String(r.from == null ? '' : r.from));
      p.setAttribute('data-to', String(r.to == null ? '' : r.to));
      /* 判据（冒烟 / 复核脚本）只吃 SVG 上的几何：把**换算后**的点原样挂出来，
       * 这样"线画在哪儿"可以用与产品无关的方式独立复算（与 `src/diagram` 的 data-points 同一手法）。 */
      p.setAttribute('data-points', JSON.stringify(pts));
      p.setAttribute('data-edge-kind', String(r.kind == null ? '' : r.kind));
      p.setAttribute('marker-end', 'url(#' + ARROW_ID + ')');
      p.setAttribute('fill', 'none');
      p.style.stroke = STROKE;
      p.style.strokeWidth = STROKE_WIDTH;
      p.style.strokeLinejoin = 'round';
      p.style.strokeLinecap = 'round';
      p.style.vectorEffect = 'non-scaling-stroke';   // 放大/缩小后线的粗细观感一致（同关系层）
      layer.appendChild(p);

      /* ---- 边带含义（2026-11-06）：把**类型的名字**画在中点（`custom` 再跟上用户那句说明）----
       * 纪律：① 只画文字，**不挡指针**（`pointer-events:none`）—— 右键命中仍靠 `data-edge-id`；
       *      ② 文字**不旋转**（正交折线横竖都有，一转就有一半读不了）；
       *      ③ 白描一圈（`paint-order:stroke` + 白描边）让字压在线上也读得清，且不改线色；
       *      ④ 没有类型、也没有 label ⇒ **不建元素**（空 `<text>` 会让"有没有含义"这件事变得不可判）。 */
      const txt = edgeLabelTextOf(r);
      if (txt) {
        const mid = midOf(pts);
        if (mid) {
          const t = doc.createElementNS(SVG_NS, 'text');
          t.setAttribute('class', CLS_LABEL);
          t.setAttribute('data-role', 'edge-label');
          t.setAttribute('data-edge-id', String(r.id == null ? ('e' + i) : r.id));
          t.setAttribute('data-edge-kind', String(r.kind == null ? '' : r.kind));
          t.setAttribute('x', String(mid[0]));
          t.setAttribute('y', String(mid[1]));
          t.setAttribute('text-anchor', 'middle');
          t.setAttribute('dominant-baseline', 'middle');
          t.setAttribute('font-size', '12');
          t.setAttribute('font-weight', '600');
          t.setAttribute('fill', 'var(--ink-2)');
          t.setAttribute('stroke', 'var(--surface)');
          t.setAttribute('stroke-width', '3');
          t.setAttribute('paint-order', 'stroke');
          t.style.pointerEvents = 'none';
          t.textContent = txt;
          layer.appendChild(t);
        }
      }
      drawn++;
    }
    try { layer.setAttribute('data-count', String(drawn)); } catch (e) { /* 同上：挂不上不影响画 */ }
    return drawn;
  }

  /**
   * 建 / 补 / **搬运**边层（幂等）：返回挂在 `host` 里的 `#mm-edge-layer`。
   * · 页面上已有那个 id（`index.html` 里声明的那一个）⇒ **搬**进 host，不另建 —— 同一个 id 永远只有一份；
   * · 没有 ⇒ 新建。
   * @param {Element} host 唯一带画布 translate+scale 的那一层（jsMind 的 `<jmnodes>`）
   */
  function edgeEnsureLayer(host) {
    if (!host) return null;
    const doc = host.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    let svg = (typeof doc.getElementById === 'function') ? doc.getElementById(LAYER_ID) : null;
    if (!svg) svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('id', LAYER_ID);
    svg.setAttribute('data-role', 'edge-layer');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = LAYER_CSS;
    if (svg.parentNode !== host) {
      // 插成**第一个子元素**：DOM 顺序在全部 jmnode 之前 ⇒ 线在节点之下（不靠 z-index 赌）
      if (host.firstChild) host.insertBefore(svg, host.firstChild);
      else host.appendChild(svg);
    }
    return svg;
  }

  /** 便利口：按 id 找层再画（= `app-core.js` 里 `edgeDraw(routes)` 的"画"那一半，桩测直接驱动它）。 */
  function edgeDraw(routes) {
    if (typeof document === 'undefined' || !document.getElementById) return 0;
    const layer = document.getElementById(LAYER_ID);
    if (!layer) return 0;
    return edgeDrawInto(layer, routes);
  }

  /** 便利口：按 id 找层再清空（= `app-core.js` 里 `edgeClearEdges()` 的"清"那一半；只清视图，不碰 `edgeGraph`）。 */
  function edgeClear() {
    if (typeof document === 'undefined' || !document.getElementById) return 0;
    const layer = document.getElementById(LAYER_ID);
    if (!layer) return 0;
    try { layer.removeAttribute('data-routes'); } catch (e) { /* 桩/老引擎：没有 removeAttribute 不算失败 */ }
    return clearInto(layer);
  }

  MM.EDGE_LAYER_ID = LAYER_ID;
  MM.EDGE_LINE_CLASS = CLS_LINE;
  MM.EDGE_ARROW_ID = ARROW_ID;
  MM.EDGE_LAYER_CSS = LAYER_CSS;
  MM.edgePathD = edgePathD;
  MM.edgeEnsureLayer = edgeEnsureLayer;
  MM.edgeDrawInto = edgeDrawInto;
  MM.edgeClearInto = clearInto;
  MM.edgeDraw = edgeDraw;
  MM.edgeClear = edgeClear;
})();
