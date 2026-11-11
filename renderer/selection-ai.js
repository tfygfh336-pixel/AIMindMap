/* renderer/selection-ai.js — 全局划词 AI 工具条（卡 tmwc90xvz）
 * ============================================================
 * 老板原话：「我的全局悬浮划词AI工具栏呢？」—— 之前**从来没有**这个 UI（阶段一结论：
 * 全仓 `划词` / `selectionToolbar` / `mm-ai-toolbar` 均 0 命中，`git log -S 划词` 也是空）。
 *
 * 本文件只做三件事，**问答一律复用既有入口**（`MM.showAskBox` ⇒ `desktop.app.ask` ⇒ `cli ask`）：
 *   ① 在主画布里**选中文字**（节点文字 / 详情正文）⇒ 选区上方 8px 浮出小工具条；
 *   ② 两个动作：「解释」（`MM.showAskBox(id,{kind:'explain'})`）、「问一下」（同一个框，把选中的
 *      那段预填进输入框并聚焦 —— 仍然走框里那个既有的 `send`，不新写问答）；
 *   ③ 选区没了 / Esc / 点到别处 / 滚动 ⇒ 工具条消失（`display:none`）。
 *
 * 与「带去问」的区别：**这是划词级**（选中的那一段），不是整节点摘要。
 * ⚠️ 不碰节点详情框、右键菜单、小窗；也不改 ask 的实现。
 */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const MAX_CHARS = 500;          // 选区太长就不弹（那时该用"问整节点"，不是划词）
  const GAP = 8;                  // 工具条在选区**上方 8px**（老板口径）

  let bar = null;
  let hideTimer = 0;

  function ensureBar() {
    if (bar && bar.parentNode) return bar;
    bar = document.createElement('div');
    bar.id = 'mm-sel-ai';
    bar.className = 'mm-sel-ai';
    bar.style.display = 'none';
    bar.innerHTML =
      '<button type="button" data-act="explain" title="让 AI 解释选中的这段">解释</button>'
      + '<button type="button" data-act="ask" title="就选中的这段向 AI 提问">问一下</button>';
    bar.addEventListener('mousedown', (e) => { e.preventDefault(); });   // 点按钮**别清掉选区**
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest ? e.target.closest('button[data-act]') : null;
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      run(btn.getAttribute('data-act'));
    });
    document.body.appendChild(bar);
    return bar;
  }

  /** 当前选区（只在**主画布**里认：节点文字或详情正文；别处不弹） */
  function currentPick() {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = String(sel.toString() || '').trim();
    if (text.length < 2 || text.length > MAX_CHARS) return null;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || !el.closest) return null;
    const jmEl = el.closest('jmnode[nodeid]');
    const inDetail = !!el.closest('.fd-detail-content, .assoc-note');
    if (!jmEl && !inDetail) return null;              // 别处（侧栏/输入框）一律不弹
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return null;
    let id = jmEl ? jmEl.getAttribute('nodeid') : '';
    if (!id && inDetail) {                            // 详情正文：用当前查看的节点
      const st = (MM.getState && MM.getState()) || {};
      const sel2 = (MM.getSelection && MM.getSelection()) || {};
      id = (sel2.ids && sel2.ids[0]) || (st.selId || '') || '';
    }
    return { text: text, rect: rect, nodeId: id };
  }

  function place(pick) {
    const b = ensureBar();
    /* 先显示再量（否则量不到宽度）：只测宽，不改显示位置 */
    b.style.display = 'flex';
    b.style.visibility = 'hidden';
    const bw = b.offsetWidth || 120;
    const bh = b.offsetHeight || 28;
    const left = Math.max(8, Math.min((window.innerWidth || 1200) - bw - 8, pick.rect.left + pick.rect.width / 2 - bw / 2));
    const top = Math.max(8, pick.rect.top - bh - GAP);
    b.style.left = Math.round(left) + 'px';
    b.style.top = Math.round(top) + 'px';
    b.style.visibility = 'visible';
    b.__pick = pick;
    return { left: Math.round(left), top: Math.round(top), width: bw, height: bh };
  }

  function hide() {
    if (bar) { bar.style.display = 'none'; bar.__pick = null; }
  }

  function run(act) {
    const pick = bar && bar.__pick;
    if (!pick) { hide(); return; }
    const st = (MM.getState && MM.getState()) || {};
    const project = (st.project && st.project.name) || '';
    if (!project) { if (MM.setStatus) MM.setStatus('没有打开的项目，问不了', true); return; }
    if (typeof MM.showAskBox !== 'function') {
      if (MM.setStatus) MM.setStatus('问答入口还没接线（缺 MM.showAskBox）', true);
      return;
    }
    const id = pick.nodeId || '';
    const box = MM.showAskBox(id || null, act === 'explain' ? { kind: 'explain' } : { kind: 'ask', focus: true });
    /* 「问一下」把选中的那段**预填**进既有输入框（仍由框里的 send 发，不新写问答） */
    if (act === 'ask' && box && box.el) {
      const input = box.el.querySelector('.ask-input');
      if (input) { input.value = pick.text; }
    }
    hide();
  }

  function refresh() {
    const pick = currentPick();
    if (!pick) { hide(); return null; }
    return place(pick);
  }

  function schedule() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { hideTimer = 0; try { refresh(); } catch (e) { hide(); } }, 10);
  }

  document.addEventListener('mouseup', (e) => {
    if (bar && e.target && e.target.closest && e.target.closest('#mm-sel-ai')) return;
    schedule();
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (bar && e.target && e.target.closest && e.target.closest('#mm-sel-ai')) return;
    hide();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); }, true);
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !String(sel.toString() || '').trim()) hide();
  });
  window.addEventListener('scroll', () => hide(), true);

  MM.selAi = {
    refresh: refresh,
    hide: hide,
    where: () => (bar ? { display: bar.style.display, left: bar.style.left, top: bar.style.top } : null),
    text: () => (bar && bar.__pick ? bar.__pick.text : ''),
    GAP: GAP
  };
})();
