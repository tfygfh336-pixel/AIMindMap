/* ============================================================
 * src/minimap-bounds.js —— 小地图的**内容范围**与**定标**（纯函数，零 DOM / 零 I/O）
 * ------------------------------------------------------------
 * 为什么单独抽出来（卡 tmwdq70ww）：小地图的"内容范围"原来是**在渲染层里现算**的，
 * 只吃已挂载节点 ⇒ 在懒挂载项目（`state.pendingSubtrees` 非空）上范围被饿小到只剩几个节点，
 * 于是"视口 ≥ 内容"恒成立、视口框被夹到铺满（老板原话「小地图那个框已经彻底失效了」）。
 * 这种"必须在真机上才看得见"的错，最该用单测钉住 —— 所以算法脱离 DOM 变成纯函数。
 *
 * 两个函数：
 *   · computeContentBounds(nodes, pending) —— nodes: [{x,y,w,h}]（已挂载节点的布局矩形）；
 *     pending: { 父id: [子节点…] }（懒挂载里还没布局的子树）。**未挂载节点没有几何**，
 *     所以按"估算脚印"把它们摊到现有范围的右侧/下方，宁可**高估**也不低估 —— 低估会让框虚大。
 *   · computeScale({ W, H, content, vwWorld, vhWorld, pad }) —— 返回 fitScale / wantScale / scale，
 *     口径：scale = min(fitScale, wantScale)（内容大 ⇒ 整树铺进缩略图；内容小 ⇒ 框 = 视口×1.5）。
 *
 * 确定性：只吃入参、只用整数与同序遍历 ⇒ 两跑逐字节相同（可直接写进单测）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMMinimapBounds = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* 未挂载节点的估算脚印：宽度取常见节点宽，高度取一行。
   * 为什么不是 0：0 会让 pending 完全不影响范围 ⇒ 又回到"范围被饿小"。 */
  const EST_NODE_W = 160;
  const EST_NODE_H = 48;
  /* 估算排布：每行放多少列（与画布常见布局同量级） */
  const EST_COLS = 6;

  function countPendingNodes(pending) {
    let n = 0;
    if (!pending) return 0;
    const walk = (list) => {
      if (!Array.isArray(list)) return;
      list.forEach((c) => {
        n += 1;
        if (c && Array.isArray(c.children) && c.children.length) walk(c.children);
      });
    };
    Object.keys(pending).forEach((k) => walk(pending[k]));
    return n;
  }

  /**
   * @param {Array<{x:number,y:number,w:number,h:number}>} nodes 已挂载节点的布局矩形
   * @param {Object} pending 懒挂载子树（父 id → 子节点数组）
   * @returns {{minX,minY,maxX,maxY,width,height,mountedCount,pendingCount,estimated}}
   */
  function computeContentBounds(nodes, pending) {
    const list = Array.isArray(nodes) ? nodes : [];
    const pendingCount = countPendingNodes(pending);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    list.forEach((n) => {
      if (!n) return;
      const x = Number(n.x) || 0, y = Number(n.y) || 0;
      const w = Number(n.w) > 0 ? Number(n.w) : 1;
      const h = Number(n.h) > 0 ? Number(n.h) : 1;
      if (x < minX) minX = x; if (y < minY) minY = y;
      if (x + w > maxX) maxX = x + w; if (y + h > maxY) maxY = y + h;
    });
    if (!list.length) { minX = 0; minY = 0; maxX = 1; maxY = 1; }

    if (pendingCount > 0) {
      /* 把 pending 节点摊在现有范围**右侧、从顶对齐**的一块网格里，再并入范围。
       * 这样：① 只要还有未挂载节点，范围一定被撑大；② 撑大量随 pending 数增长（可断言）。 */
      const rows = Math.ceil(pendingCount / EST_COLS);
      const estW = Math.min(pendingCount, EST_COLS) * EST_NODE_W;
      const estH = rows * EST_NODE_H;
      const startX = maxX + EST_NODE_W;         // 与已有内容留一格间距，避免重叠
      if (startX + estW > maxX) maxX = startX + estW;
      if (minY + estH > maxY) maxY = minY + estH;
    }

    return {
      minX: minX, minY: minY, maxX: maxX, maxY: maxY,
      width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY),
      mountedCount: list.length, pendingCount: pendingCount,
      estimated: pendingCount > 0
    };
  }

  /**
   * 定标：fitScale = 整树铺进缩略图；wantScale = 视口×1.5 铺进缩略图；scale 取两者较小。
   * @param {{W:number,H:number,content:{width:number,height:number},vwWorld:number,vhWorld:number,pad?:number,ratio?:number}} o
   */
  function computeScale(o) {
    const W = Number(o && o.W) || 208;
    const H = Number(o && o.H) || 150;
    const pad = Number(o && o.pad) || 6;
    const ratio = Number(o && o.ratio) || 1.5;
    const cw = Math.max(1, Number(o && o.content && o.content.width) || 1);
    const ch = Math.max(1, Number(o && o.content && o.content.height) || 1);
    const vw = Math.max(1, Number(o && o.vwWorld) || 1);
    const vh = Math.max(1, Number(o && o.vhWorld) || 1);
    const fitScale = Math.min((W - pad * 2) / cw, (H - pad * 2) / ch);
    const wantScale = Math.min(W / (ratio * vw), H / (ratio * vh));
    const useWant = !(fitScale <= wantScale);   // fitScale > wantScale ⇒ 内容小于视口 ⇒ 用 want
    const scale = useWant ? wantScale : fitScale;
    return { fitScale: fitScale, wantScale: wantScale, scale: scale,
      source: useWant ? 'want(内容<视口)' : 'fit(内容≥视口)' };
  }

  /** 视口框在缩略图里的占比（宽/高），按 canvas 显示尺寸夹取 —— 与渲染层同一个式子 */
  function viewportBoxRatio(o) {
    const W = Number(o && o.W) || 208;
    const H = Number(o && o.H) || 150;
    const cw = Number(o && o.canvasW) || 200;
    const ch = Number(o && o.canvasH) || 144;
    const s = computeScale(o);
    const vw = Math.max(1, Number(o && o.vwWorld) || 1);
    const vh = Math.max(1, Number(o && o.vhWorld) || 1);
    const boxW = Math.min(cw, Math.max(4, vw * s.scale));
    const boxH = Math.min(ch, Math.max(4, vh * s.scale));
    return { ratioW: boxW / cw, ratioH: boxH / ch, boxW: boxW, boxH: boxH, scale: s.scale, source: s.source };
  }

  /** 【tmwn4eko1】这个节点要不要推给小地图？（判据跟着**主画布真实状态**走，不看数据里的 expanded）
   *  @param {{hasEl:boolean, display?:string, attached?:boolean, rectCount?:number}} s
   *  @returns {boolean} true = 画布上它此刻存在（含被视口裁剪临时摘掉的那些） */
  function pushVisible(s) {
    const o = s || {};
    if (!o.hasEl) return false;                                  /* 没建过 ⇒ 不在画布上 */
    if (String(o.display || '') === 'none') return false;         /* 折叠 ⇒ 主画布不画 */
    if (o.attached && !(Number(o.rectCount) > 0)) return false;   /* 有盒子但不可见 */
    return true;                                                 /* 含"被裁剪摘掉"的：逻辑上还在画布上 */
  }
  /** 【tmwn4ijml】面板该用哪档 z-index？
   *  · overlay（原生 WebContentsView）：抬多高都盖不住 ⇒ 永远用普通档；
   *  · inFlow 且压到侧栏带上：用 99999（评估稿里实测这个值能盖住页面内的 webview）；
   *  · inFlow 但还在画布内：用 800（与既有样式一致，不跟别的浮层抢）。
   *  @param {{inFlow:boolean, overSidebar:boolean}} s
   *  @returns {string} 写进 style.zIndex 的字符串 */
  function panelZIndex(s) {
    const o = s || {};
    if (!o.inFlow) return '20';
    return o.overSidebar ? '99999' : '800';
  }
  return { computeContentBounds, computeScale, viewportBoxRatio, countPendingNodes, pushVisible, panelZIndex,
    EST_NODE_W, EST_NODE_H, EST_COLS };
});
