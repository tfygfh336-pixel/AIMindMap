/* renderer/mini-dropzone.js —— 【tmwbpvxtu】小窗内的**蓝色虚线投放区**（同窗口 DnD）。
 *
 * 为什么不再走原生 startDrag（老板 15:5x 拍板）：
 *   · 投放动作发生在**小窗自己的渲染进程**里 ⇒ 同窗口 DnD ⇒ 浏览器自带虚影、页面自绘高亮；
 *   · 不需要 startDrag、不需要屏幕坐标换算、不需要侧栏 bounds（那些正是之前卡住的地方）；
 *   · 主窗口最小化时侧栏看不见也没关系 —— 小窗自己就能完成投放。
 *
 * 纪律：投放后调的是**同一个送进函数** `MM.sendNodesToSidebar`（不许另写一套）。
 *       拖出/取消 ⇒ 投放区消失；落在区外松手 ⇒ 不发送。
 */
(function () {
  'use strict';
  if (!(window.MM_MINI && window.MM_MINI.on)) return;   // 只在画布小窗里生效

  var ZONE_ID = 'mini-dropzone';
  var zone = null;
  var dragId = null;

  function ensureZone() {
    if (zone && document.body.contains(zone)) return zone;
    zone = document.createElement('div');
    zone.id = ZONE_ID;
    zone.setAttribute('data-mini-dropzone', '1');
    zone.textContent = '松手送进对话';
    /* 样式内联：本工程 style.css 尾部追加的规则实测不进样式表（踩过），内联最稳 */
    var s = zone.style;
    s.position = 'fixed'; s.top = '0'; s.right = '0'; s.width = '168px'; s.height = '100%';
    s.display = 'none'; s.zIndex = '90';
    s.borderLeft = '2px dashed var(--accent, #2f6fdb)';
    s.background = 'rgba(47, 111, 219, 0.06)';
    s.color = 'var(--accent, #2f6fdb)';
    s.font = '13px "Microsoft YaHei", system-ui, sans-serif';
    s.display = 'none';
    s.alignItems = 'center'; s.justifyContent = 'center';
    s.pointerEvents = 'auto';
    document.body.appendChild(zone);
    return zone;
  }

  function show() {
    var z = ensureZone();
    z.style.display = 'flex';
    z.setAttribute('data-open', '1');
  }
  function hide() {
    if (!zone) return;
    zone.style.display = 'none';
    zone.removeAttribute('data-open');
    dragId = null;
  }

  /* 拖动源：画布小窗里的 jmnode（jsMind 的节点默认不可拖 ⇒ 这里补 draggable） */
  function makeNodesDraggable(root) {
    var nodes = (root || document).querySelectorAll('jmnode');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].setAttribute('draggable', 'true');
    }
  }

  document.addEventListener('dragstart', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('jmnode') : null;
    if (!el) return;
    dragId = el.getAttribute('nodeid') || '';
    try {
      e.dataTransfer.setData('text/plain', dragId);
      e.dataTransfer.setData('application/x-mm-node', dragId);
      e.dataTransfer.effectAllowed = 'copy';
    } catch (err) { /* 某些环境限制 setData，不影响主流程 */ }
    show();
  }, true);

  document.addEventListener('dragend', function () { hide(); }, true);

  document.addEventListener('dragover', function (e) {
    if (!zone || zone.style.display === 'none') return;
    e.preventDefault();                 // 允许投放
    try { e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* 忽略 */ }
  }, true);

  /* 落在投放区 ⇒ 走同一个送进函数 */
  var zoneBound = false;
  function bindZone() {
    var z = ensureZone();
    if (zoneBound) return;
    zoneBound = true;
    z.addEventListener('dragover', function (e) { e.preventDefault(); });
    z.addEventListener('drop', function (e) {
      e.preventDefault();
      var id = dragId;
      try { id = e.dataTransfer.getData('application/x-mm-node') || e.dataTransfer.getData('text/plain') || id; } catch (err) { /* 用 dragId */ }
      hide();
      if (!id) { if (window.MM && MM.setStatus) MM.setStatus('投放区：这次拖拽没有节点 id，未发送', true); return; }
      if (!(window.MM && MM.sendNodesToSidebar)) { if (window.MM && MM.setStatus) MM.setStatus('投放区：没有送进函数', true); return; }
      Promise.resolve(MM.sendNodesToSidebar([id])).then(function (r) {
        window.__miniDropLast = r || null;
      });
    });
  }

  /* 节点渲染是异步的 ⇒ 定时补 draggable（只在有节点时做，成本低） */
  function tick() {
    try { makeNodesDraggable(document); bindZone(); } catch (e) { /* 忽略 */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { tick(); setInterval(tick, 1500); });
  else { tick(); setInterval(tick, 1500); }

  window.MM_MINI_DROPZONE = {
    show: show, hide: hide,
    state: function () {
      var z = document.getElementById(ZONE_ID);
      return { present: !!z, open: !!(z && z.getAttribute('data-open') === '1'),
        display: z ? getComputedStyle(z).display : null,
        rect: z ? (function () { var r = z.getBoundingClientRect(); return { x: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) }; })() : null };
    }
  };
})();
