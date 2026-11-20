/* renderer/dsh-drop-hint.js —— 【tmwn8n1cj】拖节点/详情进侧栏：**画布右缘提示区**（不再跟虚影）
 *
 * 老板口径（2026-11-19 15:4x）：
 *   · 拖动时**不要跟随虚影**，改成画布右缘一块提示区；
 *   · **指针越过画布右缘**就算投放区（不是"必须落在色块里"）——色块只是视觉提示；
 *   · 侧栏只支持右侧 ⇒ 判定区 = 画布右缘往右那一片；
 *   · 松手/取消 ⇒ 提示区**立刻消失**；投放结果仍是内容进侧栏输入框；
 *   · 不许再拿"虚影显示"当投放判据。
 *
 * 为什么需要这个文件（而不是改主进程那套 ghost）：
 *   · 主进程 `selDragGhostTick` 的虚影是**跟手漂浮**的，正是老板不要的那个东西；
 *   · 这里用**渲染层自己的提示区**表达"可以松手了"，判定只认指针 x 与画布右缘的关系。
 *
 * 与主进程的分工（不新造通道）：
 *   · 起点仍是既有 `desktop.dsh.selDragStart(...)`（本文件只**包一层**记状态，不改参数语义）；
 *   · 终点仍是主进程既有松手判定（它把"是否在侧栏上"算完再决定投喂）——
 *     侧栏是贴着画布右缘的整列 ⇒ "越过画布右缘"与"在侧栏上"是同一片区域；
 *   · 本文件额外做一件事：越过右缘时给主进程补一次 `selDragEnd(screenPt)`，
 *     让"越过就算投放区"这条口径**真的能落地**（原生视图上收不到 mouseup 的那个老问题，
 *     与小地图拖动是同一类，见 tmwn84npa）。
 *
 * 纪律：不写死颜色（全走 token）；不改数据；不改主进程的投喂内容。
 */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  if (MM.dshDropHintInstalled) return;
  MM.dshDropHintInstalled = true;

  const ZONE_ID = 'mm-dsh-drop-hint';
  const DRAGGING_CLASS = 'mm-dsh-dragging';
  let zone = null;
  let active = false;
  let crossed = false;
  let canvasRight = 0;

  function ensureZone() {
    if (zone && document.body.contains(zone)) return zone;
    zone = document.createElement('div');
    zone.id = ZONE_ID;
    zone.setAttribute('data-mm-dsh-drop-hint', '1');
    /* tmwobo7z3：**没有文字**（老板：提示语删掉），只有一片光。
     * 视觉全靠 CSS（renderer/style.css 的 #mm-dsh-drop-hint）：径向光晕 + 线性衰减 + 无边框。 */
    const st = zone.style;
    st.position = 'fixed';
    st.display = 'none';
    st.zIndex = '99998';                       /* 与拖动期间的小地图同档思路：压在原生视图之上 */
    st.pointerEvents = 'none';                 /* 纯视觉：不吃指针，判定只看坐标 */
    document.body.appendChild(zone);
    return zone;
  }

  function measureCanvas() {
    const pane = document.getElementById('mindmap-container');
    const r = pane ? pane.getBoundingClientRect() : null;
    canvasRight = r ? Math.round(r.right) : Math.round(window.innerWidth);
    /* tmwobo7z3：光的几何 = **画布自己**的右缘那一条（宽由 CSS 定，这里只给锚点） */
    if (zone) {
      const w = 120;                                  /* 与 CSS 里同宽，双写一处说明见 CSS 注释 */
      const top = r ? Math.round(r.top) : 0;
      const h = r ? Math.round(r.height) : window.innerHeight;
      zone.style.top = top + 'px';
      zone.style.height = h + 'px';
      zone.style.left = Math.max(0, Math.round(canvasRight - w)) + 'px';
      zone.style.right = 'auto';
      zone.style.width = w + 'px';
    }
    return canvasRight;
  }

  /* tmwnfbux5-hot：armed=常亮（拖动中）/ hot=指针已越过右缘（更亮）——颜色全走 token */
  function showZone(on) {
    const z = ensureZone();
    if (on) { try { measureCanvas(); } catch (e) { /* 量不到就沿用上次几何 */ } }
    z.style.display = on ? 'block' : 'none';
    z.dataset.state = on ? (z.dataset.state === 'hot' ? 'hot' : 'armed') : 'idle';
    z.style.opacity = z.dataset.state === 'hot' ? '1' : '.55';
  }

  function begin() {
    if (active) return;
    active = true;
    crossed = false;
    measureCanvas();
    /* tmwnfbux5-arm：一开始拖就亮。原来只在"越过画布右缘"时亮，而指针一进侧栏的 <webview>，
     * 宿主页就收不到 mousemove ⇒ 永远不亮（老板说的"蓝光提示区没看到"就是这个）。
     * 越过右缘只是更亮一档（data-state: armed -> hot）。 */
    showZone(true);
    try { ensureZone().dataset.state = 'armed'; } catch (e) { /* 忽略 */ }
    /* 拖动期间让侧栏的 <webview> 不吃指针事件：否则指针一进侧栏，宿主页就收不到 mousemove
     * （与小地图拖动同一个坑，见 tmwn84npa） */
    try { document.body.classList.add(DRAGGING_CLASS); } catch (e) { /* 忽略 */ }
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    window.addEventListener('blur', onCancel, true);
  }

  function onMove(e) {
    if (!active) return;
    if (!canvasRight) measureCanvas();
    /* 口径：指针 x 越过画布右缘 ⇒ 就在投放区（不用"落在色块里"） */
    const next = e.clientX >= canvasRight;
    if (next !== crossed) {
      crossed = next;
      showZone(true);
      try { ensureZone().dataset.state = next ? 'hot' : 'armed'; } catch (e) { /* 忽略 */ }
    }
  }

  function onUp(e) {
    if (!active) return;
    const isCross = e.clientX >= canvasRight;
    end('mouseup');
    if (!isCross) return;
    /* 越过右缘松手：给主进程补一次"终点在侧栏上"（换算成屏幕坐标）。
     * 主进程仍会自己判"这一批能不能投"（单选/大虚线框 ⇒ 取消），这里不重新定义规则。 */
    try {
      const pt = { x: Math.round(e.screenX), y: Math.round(e.screenY) };
      if (window.desktop && desktop.dsh && desktop.dsh.selDragEnd) desktop.dsh.selDragEnd(pt);
    } catch (err) { /* 补给失败不影响画布状态 */ }
  }

  function onCancel() { if (active) end('cancel'); }

  function end() {
    active = false;
    crossed = false;
    showZone(false);
    try { document.body.classList.remove(DRAGGING_CLASS); } catch (e) { /* 忽略 */ }
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    window.removeEventListener('blur', onCancel, true);
  }

  /* tmwnfbux5：**原来那招做不到** —— `desktop.dsh` 是 contextBridge 暴露的对象（冻结），
   * `d.selDragStart = ...` 静默失败 ⇒ `begin()` 永远不执行 ⇒ 老板"蓝光提示区没看到"就是这个。
   * 改成订阅主进程的拖动状态（`dsh-sidebar:drag-state`），显隐由事件驱动。 */
  function hook() {
    try {
      const d = window.desktop && desktop.dsh;
      if (!d || typeof d.onDragState !== "function") return false;
      d.onDragState(function (on) { try { if (on) begin(); else end("drag-state"); } catch (e) { /* 忽略 */ } });
      return true;
    } catch (e) { return false; }
  }
  if (!hook()) {
    let n = 0;
    const iv = setInterval(() => { n += 1; if (hook() || n > 40) clearInterval(iv); }, 100);
  }
  MM.dshDropHint = {
    begin: begin,
    end: end,
    state: () => ({ active: active, crossed: crossed, canvasRight: canvasRight,
      zoneVisible: !!(zone && zone.style.display === 'flex') })
  };
})();
