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
    /* 【tmwef9z88】根因已在 style.css 修掉（那条注释没闭合，把后面 ~100 行规则全吞了），
     * 这里不再需要内联 position：`.mm-sel-ai` 的 position:fixed 现在已能命中。 */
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
  /* tmwodom0j：判定"为什么没出"（只记一行，供读数区分「没触发 / 触发了没显示」） */
  let lastReason = "init";
  function noteReason(r) { lastReason = r; }

  function currentPick() {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !sel.rangeCount) { noteReason('no-selection'); return null; }
    const text = String(sel.toString() || '').trim();
    /* tmwodom0j：**长选区也要出气泡**（老板：内部划词必须能出）。
     * 原来 >MAX_CHARS 直接 return null ⇒ 划一大段就整条消失，且没有任何提示。
     * 现在只把**送出去的上下文**截断（pick.text 仍是原文，调用方按 MAX_CHARS 取用）。 */
    if (text.length < 2) { noteReason('too-short(' + text.length + ')'); return null; }
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || !el.closest) return null;
    const jmEl = el.closest('jmnode[nodeid]');
    const inDetail = !!el.closest('.fd-detail-content, .assoc-note');
    if (!jmEl && !inDetail) { noteReason('outside-canvas'); return null; }   // 画布/详情之外（侧栏由 dsh-in-flow 那条桥负责）
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) { noteReason('no-rect'); return null; }
    let id = jmEl ? jmEl.getAttribute('nodeid') : '';
    if (!id && inDetail) {                            // 详情正文：用当前查看的节点
      const st = (MM.getState && MM.getState()) || {};
      const sel2 = (MM.getSelection && MM.getSelection()) || {};
      id = (sel2.ids && sel2.ids[0]) || (st.selId || '') || '';
    }
    return { text: text, clip: text.slice(0, MAX_CHARS), tooLong: text.length > MAX_CHARS,
      rect: rect, nodeId: id };
  }

  /* 【tmwnaiy9s】上一帧落在哪一侧：用于**防抖**（同一锚点反复定位不许一会儿上一会儿下） */
  let lastSide = null;

  function place(pick) {
    const b = ensureBar();
    /* 先显示再量（否则量不到宽度）：只测宽，不改显示位置 */
    b.style.display = 'flex';
    b.style.visibility = 'hidden';
    const bw = b.offsetWidth || 120;
    const bh = b.offsetHeight || 28;
    /* 【tmwnaiy9s】定位交给纯函数 ：上方优先、撞边翻面、左右夹进窗口、
     * 并按  防抖（尺寸变大时会自动重新避让）。 */
    const VW = window.innerWidth || 1200, VH = window.innerHeight || 800;
    /* 【tmwncza51】取模块时兼容两种挂载：浏览器走 window.MMFloatPlace（UMD 用 self），
     * 桩环境（vm，无 self）会挂到全局对象上 —— 两处都查，避免"模块在、却用退化路径"。 */
    const FP = (window.MMFloatPlace && window.MMFloatPlace.placeFloat) ? window.MMFloatPlace
      : ((typeof MMFloatPlace !== 'undefined' && MMFloatPlace && MMFloatPlace.placeFloat) ? MMFloatPlace : null);
    const fp = FP ? FP.placeFloat({
      anchor: { x: pick.rect.left + (window.scrollX || 0), y: pick.rect.top + (window.scrollY || 0),
        w: pick.rect.width || 0, h: pick.rect.height || 0 },
      size: { w: bw, h: bh },
      viewport: { top: 0, left: 0, right: VW, bottom: VH },
      /* 【tmwnfbpiu】老板口径：默认位置再整体**上移 1.5 × 自身高度**（原来贴得太近、挡住上方内容）。
       * 上移后撞到顶边仍由 placeFloat 的翻面逻辑接管（翻到下方）⇒ 既有避让不丢。 */
      gap: 8 + Math.round(bh * 1.5),
      prevSide: lastSide
    }) : null;
    const left = fp ? fp.left : Math.max(8, Math.min(VW - bw - 8, Math.round(pick.rect.left)));
    const top = fp ? fp.top : Math.max(8, pick.rect.top - bh - 8);
    if (fp) lastSide = fp.side;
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
    /* 【tmwnczk25】划词不再塞进输入框：改成**输入框上方的引用条**（可展开/收起），
     * 下面那排快捷指令点了就用这句发出去（引用随提问一起走）。 */
    const box = MM.showAskBox(id || null, act === 'explain'
      ? { kind: 'explain' }
      : { kind: 'ask', focus: true, quote: (pick.clip || pick.text) });
    hide();
  }

  /** 【tmwnaiy9s】锚到**被选中的节点**上方（老板口径："之前那个工具栏是出现在被选中节点上面的"）。
   *  与划词条共用同一个 DOM 与同一套定位（float-place）+ 同一套动作（解释 / 问一下）。
   *  @returns {object|null} 定位结果；节点不在画布上 ⇒ null（不弹，不报错） */
  function showForNode(nodeId) {
    if (!nodeId) return null;
    const el = document.querySelector('jmnode[nodeid="' + nodeId + '"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r || !r.width) return null;
    const b = ensureBar();
    b.style.display = 'flex';
    b.style.visibility = 'hidden';
    /* 锚点 = 整个节点盒（不是某段文字） */
    return place({ text: '', nodeId: nodeId, rect: r });
  }
  MM.selAiShowForNode = showForNode;

  /* 窗口尺寸变了 ⇒ 重新避让（展开/缩放都可能让原来的位置不再合适） */
  window.addEventListener('resize', () => {
    if (bar && bar.__pick && bar.style.display !== 'none') {
      try { place(bar.__pick); } catch (e) { /* 量不到就保持原样 */ }
    }
  });
  /* 【tmwobntfa】UNIFY_TMWOBNTFA —— **点节点不再弹这个气泡**。
   * 之前（tmwnaiy9s）我把"点节点就弹"挂在 `MM.showDetail` 上，结果点一个节点同时出现
   *   ① 节点上方的气泡「解释 / 问一下」（本文件）
   *   ② 画布底部的工具条「💡解释 / 💬问问AI / ✕关闭 / ⇥送侧栏」（`#mm-node-toolbar`，app-ask.js）
   * 老板："怎么出现了两个入口？应该全局统一"。
   * **统一规则（唯一口径）**：
   *   · **点 / 框选 / 键盘选中节点** ⇒ 只出**底部条**（它比气泡多「关闭」「送侧栏」两个动作，
   *     位置固定、不遮节点内容）；
   *   · **划词**（在主画布里选中一段文字）⇒ 只出**气泡**（贴着那段文字，动作「解释 / 问一下」）。
   * 两条路互不重叠：气泡由 `currentPick()` 驱动（必须有非空选区），点节点时没有选区 ⇒ 不会弹。
   * `MM.selAiShowForNode(id)` 仍保留为**显式 API**（AI/脚本想单独调可以，但不再自动触发）。 */
  function refresh() {
    const pick = currentPick();
    if (!pick) { hide(); return null; }
    noteReason('shown');   // tmwodom0j：成功也记一句，读数能区分「没触发」与「触发了」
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

  /* tmwodom0j：侧栏（内置 DSH 面板）里划词的气泡入口。
   * 位置取侧栏左缘往里 16px、纵向取视口中部（侧栏里的选区坐标拿不到，硬编一个纵向中点比不显示强）。
   * 动作与内部划词完全一样（解释 / 问一下），只是来源不同 ⇒ 不新造一套 UI。 */
  MM.selAi = {
    lastReason: () => lastReason,   /* tmwodom0j：只读，判断"没触发"用 */
    showSidebarPick: (text) => {
      try {
        const t = String(text || '').trim();
        if (t.length < 2) return null;
        const host = (typeof MM.dshInFlow === 'object' && MM.dshInFlow && MM.dshInFlow.rect) ? MM.dshInFlow.rect() : null;
        const left = host ? Math.max(8, Math.round(host.left) - 8) : Math.max(8, window.innerWidth - 420);
        const midY = host ? Math.round(host.top + host.height / 2) : Math.round(window.innerHeight / 2);
        const rect = { left: left, top: midY, width: 1, height: 1, right: left + 1, bottom: midY + 1 };
        return place({ text: t, clip: t.slice(0, MAX_CHARS), nodeId: '', rect: rect, fromSidebar: true });
      } catch (e) { return null; }
    },
    hideSidebarPick: () => { try { hide(); } catch (e) { /* 忽略 */ } },
    refresh: refresh,
    hide: hide,
    where: () => (bar ? { display: bar.style.display, left: bar.style.left, top: bar.style.top } : null),
    text: () => (bar && bar.__pick ? bar.__pick.text : ''),
    GAP: GAP,
    altSelect: (on) => setAltSelect(!!on),
    altOn: () => !!(document.body && document.body.classList.contains('mm-alt-select'))
  };
})();
