/* ============================================================
 * renderer/overlay-view.js —— 节点浮层（**只管容器/遮罩/开关/焦点/Z 序**）
 * ------------------------------------------------------------
 * 口径（老板 2026-11-06 拍板）：
 *   · 浮层是**会话内的一块**，不是独立窗口（`draft-map.html` 是独立窗口，形态不同，别混）。
 *   · 本文件只做三件事：造容器、开关、把焦点还回去。**内容渲染不在这里**（步2 再挂 iframe/沙箱）。
 *   · 一个应用只存在**一个**浮层根：连开第二个节点是**换内容**，不是再叠一层（判据：浮层根数恒 1）。
 *   · 关闭四条路：ESC、点遮罩、显式 close()、再次 open 前先关旧的。
 *
 * 对外（挂到 `MM.overlayView`，唯一入口）：
 *   open({ nodeId, kind, payload }) → 显示浮层；返回 true
 *   close()                        → 隐藏；把焦点还给**打开它的那个元素**
 *   isOpen() / info()              → 读数（判据与排查用）
 *   attachBadge(nodeEl, nodeId)    → 节点右上角角标（点它 open）
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const CLS = { root: 'mm-overlay', mask: 'mm-overlay-mask', box: 'mm-overlay-box', close: 'mm-overlay-close', badge: 'mm-node-badge' };
  let root = null;          // 唯一浮层根
  let lastFocus = null;     // 打开前的焦点元素（关闭要还回去）
  let current = null;       // 当前 {nodeId,kind,payload}
  let keyBound = false;

  function build() {
    if (root && root.isConnected !== false) return root;
    const d = document;
    root = d.createElement('div');
    root.className = CLS.root;
    root.setAttribute('data-mm-overlay', '1');
    root.style.position = 'fixed';
    root.style.inset = '0';
    root.style.zIndex = '60';
    root.style.display = 'none';
    const mask = d.createElement('div');
    mask.className = CLS.mask;
    mask.style.position = 'absolute';
    mask.style.inset = '0';
    mask.style.background = 'rgba(0,0,0,.32)';
    const box = d.createElement('div');
    box.className = CLS.box;
    box.style.position = 'absolute';
    box.style.left = '50%';
    box.style.top = '50%';
    box.style.transform = 'translate(-50%,-50%)';
    box.style.maxWidth = 'min(880px, 88vw)';
    box.style.maxHeight = '78vh';
    box.style.overflow = 'auto';
    box.style.background = 'var(--surface, #fff)';
    box.style.borderRadius = '10px';
    box.style.boxShadow = '0 18px 60px rgba(0,0,0,.28)';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.tabIndex = -1;
    const closeBtn = d.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = CLS.close;
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '关闭浮层');
    closeBtn.addEventListener('click', function () { close(); });
    const body = d.createElement('div');
    body.className = 'mm-overlay-body';
    box.appendChild(closeBtn);
    box.appendChild(body);
    root.appendChild(mask);
    root.appendChild(box);
    d.body.appendChild(root);
    mask.addEventListener('click', function () { close(); });
    if (!keyBound) {
      d.addEventListener('keydown', function (ev) {
        if (ev && ev.key === 'Escape' && isOpen()) { ev.preventDefault(); close(); }
      });
      /* 沙箱 iframe 里的 ESC：焦点进了不透明源后宿主的 keydown 收不到 ⇒ 帧内用 postMessage 报上来
       * （壳脚本见 `renderer/embed-sandbox.js` 的 buildSrcdoc）。只认这一个标记，别的消息不理。 */
      if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('message', function (ev) {
          if (!isOpen()) return;
          const d2 = ev && ev.data;
          if (d2 && typeof d2 === 'object' && d2.mmSandbox === 'escape') close();
        });
      }
      keyBound = true;
    }
    return root;
  }

  function isOpen() { return !!(root && root.style.display !== 'none'); }

  function open(opts) {
    const o = opts || {};
    build();
    if (isOpen()) close({ keepFocus: true });
    lastFocus = (document.activeElement && document.activeElement.nodeType === 1) ? document.activeElement : null;
    current = { nodeId: o.nodeId == null ? null : String(o.nodeId), id: o.id == null ? '' : String(o.id), kind: o.kind || 'default', payload: o.payload };
    root.setAttribute('data-node-id', current.nodeId || '');
    root.setAttribute('data-id', current.id || '');
    root.setAttribute('data-kind', current.kind);
    root.style.display = '';
    // 内容留给步2：这里只把 payload 交给订阅者（没有订阅者也照样打开容器）
    try { (MM.overlayView && MM.overlayView._onOpen || []).forEach(function (fn) { fn(current); }); } catch (e) { /* 订阅者自己的错不挡开关 */ }
    const box = root.querySelector('.' + CLS.box);
    if (box && box.focus) box.focus();
    return true;
  }

  function close(opts) {
    const o = opts || {};
    if (!root) return false;
    const closing = current;
    root.style.display = 'none';
    current = null;
    /* 关闭钩子：**内容渲染方**（如 `overlay-sandbox.js`）在这里销毁自己的 iframe。
     * 先关钩子再还焦点：销毁 iframe 可能让 activeElement 变 body，顺序反了焦点就还错人。 */
    try { (MM.overlayView && MM.overlayView._onClose || []).forEach(function (fn) { fn(closing); }); } catch (e) { /* 订阅者自己的错不挡关闭 */ }
    if (!o.keepFocus && lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) { /* ignore */ } }
    return true;
  }

  function info() {
    /* `id` 是"这份内容是谁"（内容分派器 `overlay-content.js` 按它决定画什么）：
     * 节点 id / 关联笔记 id / 项目名。`nodeId` 保留给老的调用方（只有子树一类才等于 id）。 */
    return {
      open: isOpen(), nodeId: current ? current.nodeId : null, id: current ? (current.id || '') : '',
      kind: current ? current.kind : null
    };
  }

  /** 节点右上角角标：点它打开浮层（内容归订阅者，见 `overlay-sandbox.js`）
   *  `kind` 决定浮层收到什么（步2 的沙箱块用 `'sandbox'`；不传 = `'default'`）。 */
  function attachBadge(nodeEl, nodeId, kind) {
    if (!nodeEl) return null;
    if (nodeEl.querySelector && nodeEl.querySelector('.' + CLS.badge)) return nodeEl.querySelector('.' + CLS.badge);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = CLS.badge;
    b.setAttribute('data-node-id', nodeId == null ? '' : String(nodeId));
    b.setAttribute('data-kind', kind || 'default');
    b.setAttribute('aria-label', '打开节点浮层');
    b.textContent = '⤢';
    /* 【必踩的坑】画布容器上有 jsMind 的 mousedown/拖动处理：真鼠标点在角标上时，
     * 事件会先冒泡到容器 ⇒ 容器开始"拖画布"，按钮的 click 永远不触发（脚本 `.click()` 却能用，
     * 所以只测脚本点击会得到假绿）。这里**在按下阶段就断掉冒泡**（只 stopPropagation、
     * **不** preventDefault —— 后者会让按钮拿不到焦点，关闭时"焦点归还原节点"就验不出来）。 */
    const swallow = function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); };
    b.addEventListener('pointerdown', swallow);
    b.addEventListener('mousedown', swallow);
    b.addEventListener('click', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      open({ nodeId: nodeId, kind: kind || 'default' });
    });
    nodeEl.appendChild(b);
    return b;
  }

  MM.overlayView = { open: open, close: close, isOpen: isOpen, info: info, attachBadge: attachBadge, _onOpen: [], _onClose: [] };
})();
