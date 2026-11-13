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
    /* 【tmweegivc】定位不靠样式表：实测线上 `getComputedStyle(bar).position` 是 **static**
     * （`.mm-sel-ai` 那条规则没被解析/没生效）⇒ 内联的 left/top 全部被忽略，
     * 元素退化成块级流式布局 ⇒ rect = [0, 837, 1440, 23]（拉满整宽、贴左缘）。
     * 这里把定位三件套直接写内联，样式表在不在都能摆对。 */
    bar.style.position = 'fixed';
    bar.style.zIndex = '60';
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
    const left = Math.max(8, Math.min(((MM.pageWidth ? MM.pageWidth() : window.innerWidth) || 1200) - bw - 8, pick.rect.left + pick.rect.width / 2 - bw / 2));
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
    if (!project) { if (MM.setStatus) /* 前置条件：没打开项目（静默） */; return; }
    if (typeof MM.showAskBox !== 'function') {
      if (MM.setStatus) /* 已删红字 */;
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

  /* 【tmwca4oy6】Alt 划选开关：**只在按住 Alt 时**把节点文字放开成可选。
   * 两件事一起做：
   *   ① body 加/去 `mm-alt-select` 类（CSS 那条规则的入口）；
   *   ② 再把**可见的** jmnode 逐个写内联 `user-select:text` —— 因为实测（同一台机器、同一份
   *      style.css）光靠类那条规则不够：`getComputedStyle(jmnode).userSelect` 仍是 `none`
   *      （vendor `.jsmind-inner` 的 none 压住了子元素的普通声明；只有内联/!important 才翻过来）。
   *      内联是最确定的一份：松开 Alt 时逐条清空，节点不会带残留样式。
   * 代价：只遍历**已物化**的节点（视口裁剪下就是屏幕上那几十个），与 5k 节点规模无关。 */
  function applySelectable(on) {
    const list = document.querySelectorAll('#jsmind_container jmnode');
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (!el || !el.style) continue;
      el.style.webkitUserSelect = on ? 'text' : '';
      el.style.userSelect = on ? 'text' : '';
    }
    return list.length;
  }

  function setAltSelect(on) {
    const b = document.body;
    if (!b) return 0;
    if (on) b.classList.add('mm-alt-select'); else b.classList.remove('mm-alt-select');
    return applySelectable(!!on);
  }
  window.addEventListener('keydown', (e) => { if (e.key === 'Alt') setAltSelect(true); }, true);
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt') setAltSelect(false); }, true);
  window.addEventListener('blur', () => setAltSelect(false));

  MM.selAi = {
    refresh: refresh,
    hide: hide,
    where: () => (bar ? { display: bar.style.display, left: bar.style.left, top: bar.style.top } : null),
    text: () => (bar && bar.__pick ? bar.__pick.text : ''),
    GAP: GAP,
    altSelect: (on) => setAltSelect(!!on),
    altOn: () => !!(document.body && document.body.classList.contains('mm-alt-select'))
  };
})();
