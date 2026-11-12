/* renderer/app-drawbar.js — 画布左侧「绘画工具栏」（卡 tmwbggaq1）
 * ============================================================
 * 老板要的形态（2026-11-11 补充，Apple「无边记」/ 亿图画板那种）：
 *   · **平时只显示图标**（竖排、紧凑）；
 *   · **悬停某个工具 ⇒ 弹一条悬浮信息（tooltip）**，文案复用工具模型的 hint/label；
 *     工具条本身**不因悬停改变尺寸或显示文字**（卡 tmwc166qb：旧的"悬浮整条展开"已删除，宽度恒定 44px）；
 *   · **同类功能收进"角标展开"**：图标右下角一个小三角，点开列出同类项
 *     （形状类 → 矩形/菱形/圆角 + 连线；内嵌块类 → 分层/mermaid/图表…共 15 项）；
 *   · 图标**与功能匹配**（内联 SVG，不是通用方块）。
 *
 * 分工（别把两处入口做回去）：工具条 = "往画布上放东西"的入口；右键 = 针对当前对象/上下文。
 * 与工具条同义的插入项已从 `renderer/contextmenu.js` 移除（`【tmwbggaq1】` 段）。
 *
 * 纪律：只换入口位置，不改内嵌块数据结构与渲染；不落盘、不碰 main.js；
 * 所有动作调既有实现（`MM.embedMenu` / `MM.setNodeShape` / `MM.edgeConnectNodes` /
 * `MM.editNode` / `MM.addNode`），本文件不新造第二套。
 *
 * 读数出口（只读）：`MM.drawBar.metrics()` —— 含 collapsedWidth / expandedWidth / badgeCount / groups。
 */
(function () {
  'use strict';
  const root = typeof self !== 'undefined' ? self : this;
  const MM = root.MM = root.MM || {};

  /* ---------- 图标：与功能匹配的内联 SVG（24×24 viewBox，stroke=currentColor） ---------- */
  const SVG = (d) => '<svg class="mm-draw-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" '
    + 'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + d + '</svg>';
  const ICONS = {
    /* 选择：鼠标指针 */
    select: SVG('<path d="M5 3l6.5 16 2.2-6.3 6.3-2.2z"/>'),
    /* 内嵌块：一个"块 + 分区线"的画框（分层/图表/mermaid 都是往画布放一个块） */
    embed: SVG('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>'),
    /* 形状：菱形（节点形状里最不像默认矩形的那一个） */
    shape: SVG('<path d="M12 3l9 9-9 9-9-9z"/>'),
    /* 连线：一段曲线 + 箭头 */
    edge: SVG('<path d="M4 19c6 0 6-14 12-14"/><path d="M13 5h4v4"/>'),
    /* 文本：大写 T + 基线 */
    text: SVG('<path d="M5 5h14M12 5v15M8 20h8"/>'),
    /* 便签：贴纸（折角 + 横线） */
    note: SVG('<path d="M4 4h11l5 5v11H4z"/><path d="M15 4v5h5M8 13h8M8 17h5"/>')
  };

  /* 【tmwbq26ss ③】角标里的**子项图标**（老板 14:1x：展开后也要有图标）。
   * 键 = 形状值 / 内嵌块 kind / 图表类型；缺键时退回主按钮那套 ICONS，再退回"选择"图标。 */
  const KIND_ICONS = {
    /* —— 形状 —— */
    rect: SVG('<rect x="4" y="6" width="16" height="12" rx="1"/>'),
    round: SVG('<rect x="4" y="6" width="16" height="12" rx="5"/>'),
    diamond: SVG('<path d="M12 3l9 9-9 9-9-9z"/>'),
    circle: SVG('<circle cx="12" cy="12" r="8"/>'),
    /* —— 内嵌块 kinds —— */
    svg: SVG('<path d="M4 18l5-9 4 6 3-4 4 7z"/><circle cx="8" cy="6" r="2"/>'),
    mermaid: SVG('<rect x="3" y="4" width="7" height="5" rx="1"/><rect x="14" y="15" width="7" height="5" rx="1"/><path d="M10 6.5h4v11h-4"/><path d="M14 12l-3 0"/>'),
    layered: SVG('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
    chart: SVG('<path d="M4 20V6M4 20h16"/><rect x="7" y="12" width="3" height="6"/><rect x="12" y="8" width="3" height="10"/><rect x="17" y="14" width="3" height="4"/>'),
    ui: SVG('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 12h4M14 12h3"/>'),
    sandbox: SVG('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M9 5v14"/>'),
    frame: SVG('<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 10h18M3 15h18M9 4v16"/>'),
    /* —— 图表类型 —— */
    bar: SVG('<path d="M4 20h16"/><rect x="6" y="10" width="3" height="8"/><rect x="11" y="6" width="3" height="12"/><rect x="16" y="13" width="3" height="5"/>'),
    line: SVG('<path d="M4 19l5-6 4 3 7-9"/>'),
    area: SVG('<path d="M4 19l5-7 4 3 7-8v11z"/>'),
    pie: SVG('<circle cx="12" cy="12" r="8"/><path d="M12 12V4M12 12l7 4"/>'),
    scatter: SVG('<circle cx="7" cy="15" r="1.6"/><circle cx="11" cy="9" r="1.6"/><circle cx="16" cy="13" r="1.6"/><circle cx="18" cy="6" r="1.6"/>'),
    radar: SVG('<path d="M12 3l8 6-3 9H7L4 9z"/><path d="M12 7l4 3-1.5 4.5h-5L8 10z"/>'),
    gauge: SVG('<path d="M4 17a8 8 0 0116 0"/><path d="M12 17l4-5"/>'),
    sankey: SVG('<path d="M3 6h6l4 4h8M3 18h6l4-4"/>'),
    /* —— 兜底 —— */
    edge: SVG('<path d="M4 19c6 0 6-14 12-14"/><path d="M13 5h4v4"/>')
  };

  const TOOLS = [
    { id: 'select', label: '选择', hint: '选择或框选节点' },
    { id: 'embed', label: '内嵌块', hint: '插入内嵌块', group: 'embed' },
    { id: 'shape', label: '形状', hint: '修改节点形状', group: 'shape' },
    { id: 'edge', label: '连线', hint: '连接两个节点' },
    { id: 'text', label: '文本', hint: '编辑节点标题' },
    { id: 'note', label: '便签', hint: '添加子节点' }
  ];
  /* 工具条上**显示的**按钮：连线收进形状类的角标里，不单独占一格（老板要的"同类收进角标"） */
  /* 【tmwbq26ss】连线**独立成一项**（老板 14:1x：不该塞在形状角标里）；形状角标只剩形状类 */
  const BAR_IDS = ['select', 'embed', 'shape', 'edge', 'text', 'note'];
  const SHAPES = [
    { id: 'rect', label: '矩形（缺省）' },
    { id: 'diamond', label: '菱形' },
    { id: 'round', label: '圆角' },
    { id: 'circle', label: '圆形' }
  ];

  let bar = null, pop = null;
  let active = 'select';
  let edgeFrom = null;
  let lastAction = '';
  const expanded = { on: false };

  function doc() { return (bar && bar.ownerDocument) || (typeof document !== 'undefined' ? document : null); }
  function toolOf(id) { return TOOLS.find((t) => t.id === id) || null; }

  /** 「现在对着哪个节点」—— 与命令面板同一条口径。 */
  function targetId() {
    try { if (MM.selectedNodeId) { const a = MM.selectedNodeId(); if (a) return a; } } catch (e) { /* 忽略 */ }
    try {
      if (MM.getSelection) { const s = MM.getSelection(); if (s && s.ids && s.ids.length) return s.ids[0]; }
    } catch (e) { /* 忽略 */ }
    try {
      const st = MM.getState ? MM.getState() : null;
      if (st && st.selectedNode && st.selectedNode.id) return st.selectedNode.id;
    } catch (e) { /* 忽略 */ }
    return null;
  }

  function status(msg, bad) { lastAction = msg; if (MM.setStatus) MM.setStatus(msg, !!bad); }

  /* ---------------- 展开 / 高亮 ---------------- */

  /* 【tmwc166qb】悬停不再展开整条工具条（旧 setExpanded 那套已整体删除）。 */

  function setActive(id) {
    active = toolOf(id) ? id : 'select';
    if (id !== 'edge') { edgeFrom = null; if (bar) bar.removeAttribute('data-edge-from'); }
    if (!bar) return active;
    Array.prototype.forEach.call(bar.querySelectorAll('[data-role="draw-tool"]'), (b) => {
      const on = b.getAttribute('data-tool') === active;
      b.setAttribute('data-active', on ? 'true' : 'false');
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    bar.setAttribute('data-active-tool', active);
    if (active !== 'embed' && active !== 'shape') closePop();
    return active;
  }

  /* ---------------- 弹层 ---------------- */

  function closePop() {
    if (!pop) return;
    pop.setAttribute('hidden', '');
    pop.innerHTML = '';
    pop.removeAttribute('data-open');
  }

  function openPop(title, entries) {
    const d = doc();
    if (!pop || !d) return;
    const r = bar.getBoundingClientRect();
    pop.innerHTML = '';
    pop.removeAttribute('hidden');
    pop.setAttribute('data-open', title);
    pop.style.top = Math.round(r.top) + 'px';
    pop.style.left = Math.round(r.right + 8) + 'px';
    const head = d.createElement('div');
    head.className = 'mm-draw-pop-head';
    head.textContent = title;
    pop.appendChild(head);
    entries.forEach((e) => {
      const b = d.createElement('button');
      b.type = 'button';
      b.className = 'mm-draw-pop-item';
      b.setAttribute('data-role', 'draw-pop-item');
      b.setAttribute('data-id', e.id);
      /* 【tmwbq26ss ③】子项也带图标（老板 14:1x）：与主按钮同一套内联 SVG 风格。
       * `e.icon` 给图标键时用它，否则按 id 猜（形状/图表类型都有对应图标）。 */
      const iconKey = e.icon || e.id;
      const svg = ICONS[iconKey] || KIND_ICONS[iconKey] || ICONS.select;
      const gi = d.createElement('span');
      gi.className = 'mm-draw-pop-icon';
      gi.setAttribute('aria-hidden', 'true');
      gi.innerHTML = svg;
      const tx = d.createElement('span');
      tx.className = 'mm-draw-pop-label';
      tx.textContent = e.label;
      b.appendChild(gi);
      b.appendChild(tx);
      /* 【tmwc166qb】不再写原生 title：改用页面内 tooltip（样式可控） */
      b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); closePop(); e.run(); });
      pop.appendChild(b);
    });
  }

  /* ---------------- 各组内容 ---------------- */

  function embedEntries() {
    let items = [];
    try { items = (MM.embedMenu && MM.embedMenu.items) ? MM.embedMenu.items() : []; } catch (e) { items = []; }
    return items.map((it) => ({
      id: it.id, label: it.label, hint: it.hint,
      run: () => {
        const id = targetId();
        if (!id) { status('先选中一个节点，再插入内嵌块', true); return; }
        const r = (MM.embedMenu && MM.embedMenu.insert) ? MM.embedMenu.insert(it, id) : { ok: false, reason: 'MM.embedMenu.insert 没载入' };
        if (r && r.ok === false) status('插入内嵌块失败：' + (r.reason || '未知原因'), true);
        else status('已插入内嵌块：' + it.label);
      }
    }));
  }

  /** 形状类角标：矩形 / 菱形 / 圆角 **+ 连线**（老板点名同类放一起） */
  function shapeEntries() {
    const list = SHAPES.map((s) => ({
      id: s.id, label: s.label,
      run: () => {
        const id = targetId();
        if (!id) { status('先选中一个节点，再改形状', true); return; }
        const r = MM.setNodeShape ? MM.setNodeShape(id, s.id) : { ok: false, reason: 'MM.setNodeShape 没载入' };
        if (r && r.ok === false) status('改形状失败：' + (r.reason || '未知原因'), true);
        else status('节点形状 → ' + s.label);
      }
    }));
    return list;   /* 【tmwbq26ss】连线已独立成一项，形状角标只放形状 */
  }

  function runEdge() {
    const id = targetId();
    if (!edgeFrom) {
      if (!id) { status('连线：先选中/点一个节点作为起点', true); return; }
      edgeFrom = id;
      if (bar) bar.setAttribute('data-edge-from', id);
      status('已记起点：' + id + ' ⇒ 再选一个节点作为终点（Esc 取消）');
      return;
    }
    if (!id) { status('连线：再选一个节点作为终点', true); return; }
    const from = edgeFrom;
    edgeFrom = null;
    if (bar) bar.removeAttribute('data-edge-from');
    const r = MM.edgeConnectNodes ? MM.edgeConnectNodes(from, id) : { ok: false, reason: 'MM.edgeConnectNodes 没载入' };
    if (r && r.ok === false) status('连线失败：' + (r.reason || '未知原因'), true);
    else status('已连线：' + from + ' → ' + id);
  }

  function runTool(id) {
    if (id === 'select') { setActive('select'); status('工具：选择'); return; }
    if (id === 'embed') { setActive('embed'); const e = embedEntries(); openPop('内嵌块（同类 ' + e.length + ' 项）', e); return; }
    if (id === 'shape') { setActive('shape'); openPop('形状（' + shapeEntries().length + ' 项）', shapeEntries()); return; }
    if (id === 'edge') { setActive('edge'); runEdge(); return; }
    if (id === 'text') {
      const t = targetId();
      setActive('select');
      if (!t) { status('先选中一个节点，再编辑标题', true); return; }
      if (MM.editNode) { MM.editNode(t); status('编辑标题：' + t); } else status('MM.editNode 没载入', true);
      return;
    }
    if (id === 'note') {
      const t = targetId();
      setActive('select');
      if (!t) { status('先选中一个节点，再加便签', true); return; }
      if (MM.addNode) { MM.addNode(t); status('已加子节点（便签）：父 ' + t); } else status('MM.addNode 没载入', true);
    }
  }

  /* ---------------- 挂载 ---------------- */

  function mount(d) {
    if (bar) return bar;
    d = d || (typeof document !== 'undefined' ? document : null);
    if (!d || !d.body) return null;

    bar = d.createElement('div');
    bar.id = 'draw-bar';
    bar.className = 'mm-draw-bar';
    bar.setAttribute('data-mm-draw-bar', '1');
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-orientation', 'vertical');
    bar.setAttribute('aria-label', '绘画工具栏');
    bar.setAttribute('data-active-tool', 'select');
    bar.setAttribute('data-expanded', '0');

    TOOLS.filter((t) => BAR_IDS.indexOf(t.id) >= 0).forEach((t) => {
      const b = d.createElement('button');
      b.type = 'button';
      b.className = 'mm-draw-btn';
      b.setAttribute('data-role', 'draw-tool');
      b.setAttribute('data-tool', t.id);
      b.setAttribute('data-active', t.id === 'select' ? 'true' : 'false');
      b.setAttribute('aria-pressed', t.id === 'select' ? 'true' : 'false');
      /* 【tmwc1fhlu】只留 aria-label（无障碍），**删掉原生 title** —— 否则浏览器自己弹一个、
       * 页面内 `#mm-draw-tooltip` 再弹一个，同一句话出现两次。 */
      b.setAttribute('aria-label', t.label + '：' + t.hint);
      if (t.id === 'select') b.classList.add('is-active');
      if (t.group) { b.setAttribute('data-group', t.group); b.setAttribute('aria-haspopup', 'menu'); }
      const g = d.createElement('span');
      g.className = 'mm-draw-glyph';
      g.setAttribute('aria-hidden', 'true');
      g.innerHTML = ICONS[t.id] || ICONS.select;
      const lb = d.createElement('span');
      lb.className = 'mm-draw-label';
      lb.textContent = t.label;
      b.appendChild(g);
      b.appendChild(lb);
      if (t.group) {                        /* 右下角小三角：告诉人"这里能展开同类" */
        const tag = d.createElement('span');
        tag.className = 'mm-draw-badge';
        tag.setAttribute('aria-hidden', 'true');
        b.appendChild(tag);
      }
      b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); runTool(t.id); });
      bar.appendChild(b);
    });
    d.body.appendChild(bar);
    /* 【tmwbw8xn7】#draw-bar 是**打开项目之后**才建的，而 floating-bars.js 更早执行 ⇒
     * 那时候它还是 null、浮条那边会 return（不重试）⇒ 画布栏折叠按钮永远不出现。
     * 这里建完立刻通知一次（事件驱动，不用轮询）。 */
    try { if (window.MM_FLOATBAR && window.MM_FLOATBAR.boot) window.MM_FLOATBAR.boot(); } catch (e) { /* 浮条失败不影响工具栏 */ }

    pop = d.createElement('div');
    pop.id = 'draw-pop';
    pop.className = 'mm-draw-pop';
    pop.hidden = true;
    pop.setAttribute('data-role', 'draw-pop');
    d.body.appendChild(pop);

    /* 【tmwc166qb】悬停某个工具 ⇒ 在它右侧弹一块悬浮信息（贴边翻左）。
     * 文案**复用工具模型里的 hint/label**，不另写一份；出现 120ms、消失 60ms（防划过闪）；
     * 折叠成块态不弹（块上只有一个"展开"图标）。 */
    let tipEl = null, tipShow = null, tipHide = null;
    function ensureTip() {
      if (tipEl) return tipEl;
      tipEl = d.createElement('div');
      tipEl.id = 'mm-draw-tooltip';
      tipEl.style.cssText = 'position:fixed;z-index:900;max-width:260px;padding:4px 8px;border-radius:6px;'
        + 'background:var(--surface,#fff);border:1px solid var(--border,#e4e7ec);'
        + 'box-shadow:0 4px 14px rgba(20,30,50,.14);font-size:12px;line-height:1.45;color:var(--ink-2,#4b5563);'
        + 'display:none;pointer-events:none;';
      d.body.appendChild(tipEl);
      return tipEl;
    }
    function placeTip(btn) {
      const t = ensureTip();
      const b = btn.getBoundingClientRect();
      t.style.display = 'block';
      const tw = t.offsetWidth, th = t.offsetHeight;
      let x = b.right + 8;
      if (x + tw > (MM.pageWidth ? MM.pageWidth() : window.innerWidth) - 4) x = b.left - tw - 8;   /* 【tmwd4q4ar】贴边判定按可用宽 */
      let y = b.top + (b.height - th) / 2;
      if (y < 4) y = 4;
      t.style.left = Math.round(x) + 'px';
      t.style.top = Math.round(y) + 'px';
    }
    function bindTooltip() {
      if (!bar) return;
      bar.addEventListener('mouseover', (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('.mm-draw-btn') : null;
        if (!btn || !bar.contains(btn)) return;
        if (bar.dataset && bar.dataset.mmCollapsed === '1') return;   /* 折叠块态不弹 */
        const id = btn.dataset.tool || '';
        const meta = TOOLS.find((t) => t.id === id) || {};
        const text = meta.hint || meta.label || '';
        if (!text) return;
        if (tipHide) { clearTimeout(tipHide); tipHide = null; }
        if (tipShow) clearTimeout(tipShow);
        tipShow = setTimeout(() => {
          const t = ensureTip();
          t.textContent = text;
          placeTip(btn);
          window.__mmTipShownAt = Date.now();
        }, 120);
      });
      bar.addEventListener('mouseout', (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('.mm-draw-btn') : null;
        if (!btn) return;
        if (tipShow) { clearTimeout(tipShow); tipShow = null; }
        if (tipHide) clearTimeout(tipHide);
        tipHide = setTimeout(() => {
          if (tipEl) tipEl.style.display = 'none';
          window.__mmTipHiddenAt = Date.now();
        }, 60);
      });
    }
    bindTooltip();

    /* 【tmwc166qb】悬停展开整条工具栏的行为**已删除**（老板 19:2x 口径：改为悬停某工具弹悬浮信息）。
     * 连 tmwbzyi9j ④a/④b 那套"来向/去向"判断一起删，不留开关。 */

    d.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      if (pop && !pop.hidden) { closePop(); setActive('select'); ev.stopPropagation(); return; }
      if (active !== 'select') { setActive('select'); ev.stopPropagation(); }
    }, true);

    d.addEventListener('pointerdown', (ev) => {
      if (!pop || pop.hidden) return;
      const t = ev.target;
      if (pop.contains(t) || bar.contains(t)) return;
      closePop();
    }, true);

    window.addEventListener('resize', () => { if (pop && !pop.hidden) closePop(); });

    setActive('select');
    return bar;
  }

  /* ---------------- 读数 ---------------- */

  function rectOf(el) {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r || (!r.width && !r.height)) return null;
    return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
  }
  function intersects(a, b) { return !!a && !!b && !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top); }

  function metrics() {
    const d = doc();
    if (bar) bar.classList.add('no-anim');
    /* 【tmwc166qb】只有一个尺寸了（不再有"收起/展开"两态） */
    const collapsed = rectOf(bar);
    const expandRect = collapsed;
    if (bar) bar.classList.remove('no-anim');
    const others = {
      toolbar: rectOf(d && d.getElementById('toolbar')),
      search: rectOf(d && d.getElementById('search-box')),
      minimap: rectOf(d && d.querySelector('.mm-minimap')),
      detail: rectOf(d && d.querySelector('.float-detail')),
      msgbar: rectOf(d && d.getElementById('msg-bar')),
      canvas: rectOf(d && d.getElementById('jsmind_container'))
    };
    const overlaps = {};
    Object.keys(others).forEach((k) => { overlaps[k] = intersects(expandRect, others[k]); });
    let embedCount = 0;
    try { embedCount = (MM.embedMenu && MM.embedMenu.items) ? MM.embedMenu.items().length : 0; } catch (e) { embedCount = 0; }
    const badges = bar ? bar.querySelectorAll('[data-group]').length : 0;
    return {
      mounted: !!bar,
      rect: expandRect,
      collapsedRect: collapsed,
      collapsedWidth: collapsed ? collapsed.width : null,
      expandedWidth: expandRect ? expandRect.width : null,
      expanded: expanded.on,
      tools: BAR_IDS.length,
      toolIds: BAR_IDS.slice(),
      groupIds: bar ? Array.prototype.map.call(bar.querySelectorAll('[data-group]'), (b) => b.getAttribute('data-tool')) : [],
      badgeCount: badges,
      groups: { embed: embedCount, shape: shapeEntries().length },
      activeTool: active,
      activeAttr: bar ? bar.getAttribute('data-active-tool') : null,
      edgeFrom: edgeFrom,
      popOpen: !!(pop && !pop.hidden),
      popItems: pop ? pop.querySelectorAll('[data-role="draw-pop-item"]').length : 0,
      sidebarOn: !!(d && d.body && d.body.classList.contains('dsh-sidebar-on')),
      overlaps: overlaps,
      lastAction: lastAction
    };
  }

  MM.drawBar = {
    TOOLS: TOOLS.map((t) => ({ id: t.id, label: t.label, group: t.group || null })),
    mount: mount,
    setActive: setActive,
    runTool: runTool,
    metrics: metrics,
    activeTool: () => active,
    closePop: closePop
  };

  if (typeof document !== 'undefined' && document.readyState !== 'loading') mount();
  else if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => mount());
})(typeof self !== 'undefined' ? self : this);
