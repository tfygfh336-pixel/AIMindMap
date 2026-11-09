/* ============================================================
 * renderer/overlay-sandbox.js —— 浮层的**内容渲染方**（B+C 步2：浮层分派到沙箱块）
 * ------------------------------------------------------------
 * 分工（与 `overlay-view.js` 的契约）：
 *   · `overlay-view.js` 只管容器/遮罩/开关/焦点/Z 序，**不渲染内容**；
 *   · 本文件订阅它的 `_onOpen` / `_onClose`，只做一件事：**把节点的 `embed.kind:'sandbox'`
 *     渲进浮层**（复用 `renderer/embed-sandbox.js` 的唯一实现，不在这里再写一套 iframe/CSP）。
 *
 * 三条纪律：
 *   ① **换节点 = 换内容**（不是叠层）：每次 paint 先清空 body，浮层根数恒 1；
 *   ② **关闭即销毁 iframe**：`_onClose` 里清 body —— 否则沙箱页面的定时器/事件会一直挂着；
 *   ③ **不写盘**：只读节点数据，`projects/` 一个字节不动（判据 S5：点 10 次前后 sha256 一致）。
 *
 * 对外：`MM.overlaySandbox = { paint, reset }`（诊断/判据用；正常路径由订阅驱动）。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  const bodyOf = () => {
    const root = document.querySelector('.mm-overlay');
    return root ? root.querySelector('.mm-overlay-body') : null;
  };
  const nodeById = (id) => {
    const st = MM.getState ? MM.getState() : null;
    const jm = st && st.jm;
    const n = jm && jm.mind && jm.mind.nodes ? jm.mind.nodes[id] : null;
    return n || null;
  };
  const embedOfNode = (node) => (node && node.data && node.data.embed) || null;

  /** 渲染（唯一入口）。`current` = 浮层 open 时的 `{nodeId, kind, payload}` */
  function paint(current) {
    const b = bodyOf();
    if (!b) return false;
    reset();                                             // ① 换内容先清旧的
    if (!current || current.kind !== 'sandbox') return false;
    const SB = window.MMEmbedSandbox;
    const nodeId = String(current.nodeId || '');
    const node = nodeById(nodeId);
    const embed = embedOfNode(node);
    b.setAttribute('data-node-id', nodeId);
    if (!SB) {
      b.textContent = '沙箱模块没加载（renderer/embed-sandbox.js）';
      b.setAttribute('data-mm-overlay-sandbox', 'fail');
      return false;
    }
    if (!embed) {
      b.textContent = '这个节点没有可打开的内嵌内容';
      b.setAttribute('data-mm-overlay-sandbox', 'empty');
      return false;
    }
    const nm = SB.normalize(embed);
    if (!nm.ok) {
      b.textContent = '渲染失败：' + nm.reason;
      b.setAttribute('data-mm-overlay-sandbox', 'fail');
      return false;
    }
    const box = SB.render(document, nm, {});             // 复用唯一实现（sandbox 属性 + 帧级 CSP）
    b.appendChild(box);
    b.setAttribute('data-mm-overlay-sandbox', '1');
    b.setAttribute('data-mm-overlay-bytes', String(nm.bytes));
    return true;
  }

  /** 清空浮层内容（关闭 / 换节点 都走它）——**销毁 iframe** 是这里唯一的副作用 */
  function reset() {
    const b = bodyOf();
    if (!b) return false;
    const had = b.querySelector('iframe');
    b.innerHTML = '';
    b.removeAttribute('data-mm-overlay-sandbox');
    b.removeAttribute('data-mm-overlay-bytes');
    b.removeAttribute('data-node-id');
    return !!had;
  }

  function wire() {
    const ov = MM.overlayView;
    if (!ov) return false;
    if (ov.__sandboxWired) return true;
    ov.__sandboxWired = true;
    if (!ov._onOpen) ov._onOpen = [];
    if (ov._onOpen.indexOf(paint) < 0) ov._onOpen.push(paint);
    if (!ov._onClose) ov._onClose = [];
    if (ov._onClose.indexOf(reset) < 0) ov._onClose.push(reset);
    return true;
  }

  if (!wire() && typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('DOMContentLoaded', wire);  // overlay-view 可能后加载
  }

  MM.overlaySandbox = { paint: paint, reset: reset, wire: wire };
})();
