/* renderer/mini-context.js —— 【tmwn6drpf】悬浮 AI 栏的**触发方式**（老板 2026-11-19 14:3x）：
 *   「悬浮 AI 栏是选择 aimindmap 里面的节点或者划词触发」
 *
 * 也就是说它是"**对当前选中的东西提问**"的工具，不是通用聊天窗。本文件只做一件事：
 *   · 选中节点  ⇒ 把该节点（标题 + 正文纯文本，多选时最多 3 个）作为上下文推给小窗；
 *   · 正文划词  ⇒ 把选中的那段文字作为上下文推给小窗。
 * 小窗那边的显示/并入提问是 `renderer/mini-tool.html` 已有的「附件条」路径（与拖拽投放共用），
 * 这里**不新造第二条显示通道**。
 *
 * 纪律：
 *   ① 不抢焦点、不弹原生框：只发一条 IPC，小窗自己决定显示；
 *   ② 不刷屏：同一份上下文（kind + nodeId + 文本前 80 字）只推一次；
 *   ③ 什么都不选时不推 —— 入口（热键 / 菜单）照旧能用，不强制"先选东西"；
 *   ④ 与拖拽投放并存：本条只负责"选中即带上下文"，投放那条（fdArmSynthetic / selDragStart）不动。
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.document) return;
  if (window.__mmMiniContextBound) return;
  window.__mmMiniContextBound = true;

  const MAX_TEXT = 800;
  const MAX_NODES = 3;
  let lastSig = '';
  let nodeTimer = null;
  let textTimer = null;

  function send(payload) {
    if (!payload || !payload.brief) return false;
    const sig = payload.kind + '|' + (payload.nodeId || '') + '|' + String(payload.brief).slice(0, 80);
    if (sig === lastSig) return false;
    lastSig = sig;
    try {
      const api = window.desktop && window.desktop.mini;
      if (api && typeof api.context === 'function') { api.context(payload); return true; }
    } catch (e) { /* 没有桥就安静降级：热键入口照旧 */ }
    return false;
  }

  function jmOf() {
    return (window.jsMind && window.jsMind.current)
      || (window.MM && window.MM.state && window.MM.state.jm)
      || null;
  }

  function plainText(html) {
    return String(html == null ? '' : html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function nodePayload(id) {
    const jm = jmOf();
    const n = jm && jm.mind && jm.mind.nodes ? jm.mind.nodes[id] : null;
    if (!n) return null;
    const topic = String(n.topic || id);
    const detail = plainText((n.data && n.data.detail) || n.detail).slice(0, MAX_TEXT);
    return {
      kind: 'node', nodeId: id, label: topic,
      brief: '【选中节点】' + topic + (detail ? ('\n' + detail) : '')
    };
  }

  /* ① 选中节点：DOM 层的"选中"事实在 app-view.js 的选区模型里（jsMind 只有单选游标），
   *    所以按点击命中 `jmnode` 之后读 `MM.getSelection()`（与工具条/提问同一口径）。 */
  document.addEventListener('click', function (e) {
    const t = e.target;
    const el = t && t.closest ? t.closest('jmnode') : null;
    if (!el) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;   // 加选/框选：等松手那一下再看（下面的 debounce 会读到合成结果）
    if (nodeTimer) clearTimeout(nodeTimer);
    nodeTimer = setTimeout(function () {
      nodeTimer = null;
      let ids = [];
      try {
        const sel = window.MM && window.MM.getSelection ? window.MM.getSelection() : null;
        if (sel && sel.ids && sel.ids.length) ids = sel.ids.slice(0, MAX_NODES);
      } catch (err) { /* 读不到就退回这一个 */ }
      if (!ids.length) {
        const one = el.getAttribute('nodeid');
        if (one) ids = [one];
      }
      if (!ids.length) return;
      if (ids.length === 1) {
        const p = nodePayload(ids[0]);
        if (p) send(p);
        return;
      }
      const parts = ids.map(nodePayload).filter(Boolean);
      if (!parts.length) return;
      send({
        kind: 'nodes', nodeId: ids[0], label: parts.length + ' 个节点',
        brief: parts.map(function (p) { return p.brief; }).join('\n\n')
      });
    }, 220);
  }, true);

  /* ② 正文划词：只在详情框 / 画布内划才有意义（页面别处的选中不打扰小窗）。 */
  document.addEventListener('selectionchange', function () {
    if (textTimer) clearTimeout(textTimer);
    textTimer = setTimeout(function () {
      textTimer = null;
      let sel = null;
      try { sel = window.getSelection && window.getSelection(); } catch (e) { return; }
      if (!sel || sel.isCollapsed) return;
      const text = String(sel.toString() || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 2) return;
      /* 只认"在笔记正文/详情框里"的划词 */
      let anchorEl = null;
      try { anchorEl = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement); } catch (e) { anchorEl = null; }
      const inDetail = !!(anchorEl && anchorEl.closest && anchorEl.closest('.float-detail, .fd-detail-content, #mindmap-container'));
      if (!inDetail) return;
      const cut = text.slice(0, MAX_TEXT);
      /* tmwnaj2c8：**内部划词必须带来源**（老板 2026-11-19 16:3x：
       * "内部划词不是说了要带上从哪个节点或者节点详情里划的词吗？"）。
       * 来源三档，按 DOM 就近取，取不到就**不猜**（不硬编一个节点）：
       *   · 详情框里划 ⇒ source=detail + 节点标题/id（框上由 app-detail.js 打了 data-node-id）；
       *   · 画布节点上划 ⇒ source=node + 该节点 id；
       *   · 其它就地划 ⇒ source=canvas（无节点）。 */
      let source = 'canvas', srcNodeId = '', srcTitle = '';
      try {
        const boxEl = anchorEl && anchorEl.closest ? anchorEl.closest('.float-detail') : null;
        if (boxEl && boxEl.dataset) {
          srcNodeId = String(boxEl.dataset.nodeId || '');
          srcTitle = String(boxEl.dataset.nodeTitle || '');
          source = boxEl.dataset.sourceKind === 'assoc' ? 'assoc' : 'detail';
        } else {
          const jn = anchorEl && anchorEl.closest ? anchorEl.closest('jmnode[nodeid]') : null;
          if (jn) { srcNodeId = String(jn.getAttribute('nodeid') || ''); source = 'node'; }
        }
      } catch (e) { /* 取不到就按 canvas */ }
      if (!srcTitle && srcNodeId) {
        const jm = jmOf();
        const n = jm && jm.mind && jm.mind.nodes ? jm.mind.nodes[srcNodeId] : null;
        if (n) srcTitle = String(n.topic || '');
      }
      const where = source === 'detail' ? ('节点《' + (srcTitle || srcNodeId) + '》的详情正文')
        : source === 'assoc' ? ('关联笔记《' + (srcTitle || srcNodeId) + '》')
        : source === 'node' ? ('画布节点《' + (srcTitle || srcNodeId) + '》')
        : '画布';
      send({
        kind: 'text', source: source, nodeId: srcNodeId || undefined,
        label: (srcTitle ? (srcTitle + ' · ') : '') + cut.slice(0, 20) + (cut.length > 20 ? '…' : ''),
        brief: '【来自 AI MindMap 的' + where + '里的一段】\n' + cut
      });
    }, 350);
  });

  /* 测试/诊断读数：最近一次推出去的上下文（只读；不参与判定） */
  window.__mmMiniContextLast = function () { return lastSig; };
})();
