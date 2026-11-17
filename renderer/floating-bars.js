/* renderer/floating-bars.js —— 【tmwbw8xn7】顶部选项栏与画布工具栏：悬浮化 + 右下角折叠。
 *
 * 老板口径（2026-11-11 17:0x 逐字）：
 *   · 选项栏做成**悬浮条**，风格与画布工具栏一致（圆角/阴影/紧凑）；
 *   · 两条各自**右下角**一个小折叠按钮；
 *   · 选项栏折叠 ⇒ **向左收成一个块**：高度不变、**左边框位置不变**；点块展开；
 *   · 画布工具栏折叠 ⇒ **向上收成一个块**：宽度不变、**上边界位置不变**；点块展开；
 *   · 两条同一套视觉语言；折叠状态记在本机（localStorage），不写进项目数据。
 *
 * 纪律：不改按钮功能与顺序（只改容器定位与尺寸）、不碰折叠/连线/小地图等正在改的卡、不落盘到 projects/。
 */
(function () {
  'use strict';
  if (window.MM_MINI && window.MM_MINI.on) return;   // 小窗里不做（小窗是另一套布局）

  var KEY_TB = 'aimm.floatbar.toolbar';   // '1' = 折叠
  var KEY_DB = 'aimm.floatbar.drawbar';
  var COLLAPSED_PX = 44;

  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch (e) { /* 无痕模式：本次生效即可 */ }
    return null;
  }

  /** 【tmwdfkitr】面板壳的颜色改由样式表给（`.mm-fb-panel`）。
   *  原来这里写 4 条内联：`borderRadius` / `boxShadow` / `background` / `border`
   *  —— 内联优先级高于样式表 ⇒ 主题二期改 CSS 对这三个浮层完全不生效（实测踩过两次）。
   *  几何（left/top/width/height/transform）不在本函数里，一行没动。
   *  内联→CSS：原 `var(--r-card, 10px)` ⇒ `.mm-fb-panel { border-radius: var(--r-card) }`
   *  内联→CSS：原 `0 6px 20px var(--ink-a12, …)` ⇒ `box-shadow: 0 6px 20px var(--ink-a12)` */
  function radiusShadow(el) {
    el.classList.add('mm-fb-panel');
  }

  /* ---------------- 顶部选项栏 ---------------- */
  /* 【tmwc1fhlu ②】折叠动画**两条栏统一**：同一个常量，且 transition 里 width/height 都写上 ⇒
   * `getComputedStyle(el).transition` 两条栏是**逐字节相同**的字符串（只写自己那个方向会对不上）。 */
  var FB_TRANS = 'width 160ms ease, height 160ms ease';

  function setupToolbar() {
    var tb = document.getElementById('toolbar');
    if (!tb || tb.dataset.mmFloat === '1') return null;
    tb.dataset.mmFloat = '1';

    /* 悬浮：脱离文档流、贴左上，宽度按内容（不铺满） */
    tb.style.position = 'fixed';
    tb.style.left = '12px';
    tb.style.top = '44px';
    tb.style.right = 'auto';
    /* 【tmwbzyi9j ①】宽度**写死**（基准 920px），只受两个限制：窗口左边距 + DSH 侧栏左缘。 */
    /* 宽度在 JS 里算：`min(基准, 窗口可用宽 - 侧栏宽 - 左右边距)`。
     * 不用 CSS calc(侧栏宽度变量)：侧栏关着时那个变量是**空串**，calc 整体失效会退回 auto（实测宽度不跟侧栏变）。 */
    var BASE_W = 920;
    /* 【tmwemsexx】宽度口径（老板 5 条投诉的根）：
     *   · 旧实现里有一段"不许与折叠按钮相交"的夹取，但那个按钮是**面板自己的子元素**
     *     （`position:absolute; right:2px`）⇒ `room = tgL - 8 - tbL` 恒 ≈ `w - 28 < w`
     *     ⇒ **每次调用都把宽度再减 28px**：拖回原位不回宽（只有缩、没有恢复路径）、
     *     离边很远也缩（判据错），折叠按钮还可能被挤出去。
     *   · 新口径：userW（默认宽）是常量，**只有右缘真出界才临时缩**，缩窄量 = 出界量；
     *     拖回去 ⇒ 出界量归 0 ⇒ 宽度自动恢复。算法唯一实现处 = src/float-panel-metrics.js。 */
    function fpm() { return (typeof window !== 'undefined' && window.MMFloatPanelMetrics) || null; }
    /* 【tmwk1peg8】最小宽缓存：量宽要把元素临时置 auto（宽度会跳成整行宽），拖侧栏时每帧量一次
     * ⇒ 老板看到的"拖动时悬浮选项栏闪烁"。内容固定 ⇒ 量一次缓存住。 */
    var minWCache = 0;
    function applyWidth() {
      try {
      var avail = Math.max(240, (MM.pageWidth ? MM.pageWidth() : window.innerWidth) - 24);
      if (tb.dataset.mmCollapsed === '1') {
        tb.style.setProperty('width', COLLAPSED_PX + 'px', 'important');
        return COLLAPSED_PX;
      }
      var left = parseFloat(tb.style.left) || 0;
      var m = fpm();
      /* 内容最小宽：**只量一次**并缓存（见 minWCache 注释）。 */
      var minW = 320;
      if (!minWCache) {
        try {
          var keepW = tb.style.width, keepWrap = tb.style.flexWrap;
          tb.style.width = 'auto';
          tb.style.flexWrap = 'nowrap';   /* 【tmweupeia】量最小宽必须禁换行，否则读到的是折行后的窄值 ⇒ 展开会变两行 */
          var sw = Math.max(320, Math.round(tb.scrollWidth));
          tb.style.width = keepW;
          tb.style.flexWrap = keepWrap;
          minWCache = sw;
        } catch (e) { minWCache = 320; /* 量不到就用 320 */ }
      }
      minW = minWCache || 320;
      var r = m && m.panelWidth ? m.panelWidth({ userW: BASE_W, avail: avail, left: left, minW: minW })
        : { width: Math.min(BASE_W, avail), left: left };
      if (Math.round(r.left) !== Math.round(left)) { tb.style.left = Math.round(r.left) + 'px'; tb.style.right = 'auto'; }
      tb.style.setProperty('width', Math.round(r.width) + 'px', 'important');
      /* 左侧 52px 留给拖动块（只加横向，不加高 —— 选项栏对行数敏感） */
      tb.style.padding = '4px 8px 4px 40px';   /* 【tmweupeia】拖动块 32 宽 + 8 间距（原 52 是按 44 宽留的） */
      return Math.round(r.width);
      } catch (e) { window.__mmFloatBarErr = String(e).slice(0, 160); return 0; }
    }
    tb.style.flexWrap = 'wrap';

    applyWidth();
    window.addEventListener('resize', applyWidth);
    /* 【tmwd69inb】inFlow 改列宽只写 --dsh-sidebar-width（不派发窗口 resize）⇒ 这里盯变量本身：
     * MutationObserver 不是轮询，只在 body 的 style 属性真变时跑一次；值没变直接返回。 */
    try {
      var lastVar = null;
      var mo = new MutationObserver(function () {
        var v = getComputedStyle(document.body).getPropertyValue("--dsh-sidebar-width");
        if (v === lastVar) return;
        lastVar = v;
        applyWidth();
      });
      lastVar = getComputedStyle(document.body).getPropertyValue("--dsh-sidebar-width");
      mo.observe(document.body, { attributes: true, attributeFilter: ["style"] });
    } catch (e) { /* 无 MutationObserver：保持原行为 */ }
    document.addEventListener('dsh-sidebar:layout', applyWidth);
    tb.__applyWidth = applyWidth;
    /* 【tmwbw8xn7 追加】与 DSH 侧栏**互斥**：原生视图永远在页面之上 ⇒ 只能让位。
     * 右边界必须停在侧栏左缘之前（统一读 MM.pageWidth()，与 #dsh-frame / 小地图让位同一套）。 */
    /* 【tmwd0grsp】可用宽度读 MM.pageWidth()（唯一真源），不再用 CSS calc 自己算一遍。 */
    tb.style.maxWidth = (MM.pageWidth ? MM.pageWidth() : window.innerWidth) - 24 + 'px';
    tb.style.zIndex = '60';
    tb.style.padding = '4px 28px 4px 8px';   /* 右侧 28px 是折叠按钮的固定列 */
    /* 内联→CSS：原 `tb.style.borderBottom = '0'` ⇒ `.mm-fb-toolbar { border-bottom: 0 }`（卡 tmwdfkitr） */
    tb.classList.add('mm-fb-toolbar');
    radiusShadow(tb);
    tb.style.overflow = 'hidden';
    tb.style.transition = FB_TRANS;

    /* 右下角折叠按钮 */
    /* 【tmwbw8xn7 追加 ①】选项栏的折叠判定也是**一整条**：底部 16px 高的整条都能点。 */
    var strip = document.createElement('div');
    strip.id = 'mm-floatbar-tb-strip';
    strip.title = '点击折叠 / 展开选项栏';
    /* 内联→CSS：原 `background:transparent` ⇒ `.mm-fb-strip`（卡 tmwdfkitr） */
    strip.className = 'mm-fb-strip';
    strip.style.cssText = 'position:absolute;left:0;right:0;bottom:0;height:16px;cursor:pointer;z-index:1;';
    /* 【tmwc1fhlu ②】真正被改尺寸的**子元素**也必须带上同一个 transition，否则父元素有动画、子元素没有（实测 strip 是 'all'） */
    strip.style.transition = FB_TRANS;
    tb.appendChild(strip);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mm-floatbar-tb-toggle';
    btn.title = '折叠选项栏（再点展开）';
    btn.textContent = '◂';   /* 【tmwk1pmdn】箭头按**实际方向**：选项栏是横向条，收起是把右缘往左收 ⇒ ◂ */
    /* 内联→CSS：原 `padding:0;border:0;background:transparent;color:var(--ink-3,…);font-size:11px/10px`
     * 两段重复声明（后段 font-size 10px 生效）⇒ `.mm-fb-collapse`（卡 tmwdfkitr）；
     * 这里只留**几何**（right/bottom/width/height/line-height/z-index）与 cursor。 */
    btn.className = 'mm-fb-collapse';
    /* 【tmwk1pmdn】尺寸与贴边取自**唯一常量表**（src/float-panel-metrics.js 的 COLLAPSE）：
     * 22×22、右下内缘 2px —— 与画布工具栏、小地图同一套。 */
    var CS_TB = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.collapseSize)
      ? window.MMFloatPanelMetrics.collapseSize() : { size: 22, inset: 2 };
    btn.style.cssText = 'position:absolute;right:' + CS_TB.inset + 'px;bottom:' + CS_TB.inset + 'px;'
      + 'width:' + CS_TB.size + 'px;height:' + CS_TB.size + 'px;'
      + 'display:flex;align-items:center;justify-content:center;padding:0;z-index:6;cursor:pointer;'
      /* 【tmwk1pmdn】显式 line-height + border-box：只给 width/height 时按钮会被行高撑到 32 高（实测 22×32）。 */
      + 'box-sizing:border-box;line-height:1;'
      /* 【tmwk1pmdn】选项栏里那条更"重"的规则（面板自己的按钮样式）会把 min-height 顶到 32、底色刷白
       * ⇒ 与画布工具栏/小地图不是一个外观。这里把外观也用内联钉住，取值与另两处同一组 token。 */
      + 'min-height:0;min-width:0;background:transparent;border:1px solid var(--border);'
      + 'color:var(--ink-3);border-radius:var(--r-chip);';
    tb.appendChild(btn);
    strip.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); btn.click(); });
    tb.insertAdjacentHTML('beforeend', '<svg id=\"mm-floatbar-tb-icon\" viewBox=\"0 0 16 16\" width=\"14\" height=\"14\" aria-hidden=\"true\" style=\"position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round\"><path d=\"M2 3h12M2 8h7M2 13h12M11 6l3 2-3 2\"/></svg>');

    /* 折叠块：高度不变、left 不变（左对齐原地收缩） */
    /* 【tmweupeia】toolbar 拖动块尺寸（老板："拖动按钮太大" / "折叠态与原有 UI 重叠"）：
     *   展开 32×24（原 44×32）、折叠 24×24 —— 折叠面板只有 62px 宽，44 宽的手柄会压住
     *   右下角的折叠按钮（实测手柄右缘 57 > 按钮左缘 53）。尺寸只在这里定，且两个分支都写死。 */
    /* 台账以 src/float-panel-metrics.js 为准（drawbar 那行是别人的卡），本地只留兜底值，避免两处漂移 */
    var TB_HANDLE = { expanded: { w: 32, h: 24 }, collapsed: { w: 24, h: 24 } };
    function sizeHandle(collapsed) {
      var h0 = tb.querySelector('.mm-drag-handle');
      if (!h0) return;
      var ledger = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.handleSize)
        ? window.MMFloatPanelMetrics.handleSize('toolbar', !!collapsed) : null;
      var d = ledger || (collapsed ? TB_HANDLE.collapsed : TB_HANDLE.expanded);
      h0.style.width = d.w + 'px';
      h0.style.height = d.h + 'px';
    }
    function apply(collapsed) {
      sizeHandle(!!collapsed);
      if (collapsed) {
        if (!expandedH) expandedH = Math.round(tb.getBoundingClientRect().height);
        tb.dataset.mmCollapsed = '1';
        tb.style.width = COLLAPSED_PX + 'px';
        if (tb.__applyWidth) tb.__applyWidth();
        /* 【tmwbw8xn7】折叠块**高度必须不变**：禁掉换行（否则按钮竖着堆成 300+ 高） */
        tb.style.flexWrap = 'nowrap';
        tb.style.height = expandedH + 'px';
        /* 【tmwdia6oe ①】选项栏折叠态也留住拖动块 */
        [].forEach.call(tb.children, function (c) {
          if (c.id === 'mm-floatbar-tb-toggle' || c.id === 'mm-floatbar-tb-icon') return;
          if (c.classList && c.classList.contains('mm-drag-handle')) return;
          c.style.visibility = 'hidden';
        });
        var ic = document.getElementById('mm-floatbar-tb-icon'); if (ic) ic.style.display = 'block';
        /* 【tmweupeia】收尾再钉一次折叠宽：上面任何一步（含 __applyWidth 的异常路径）把宽度改回去，
         * 这里都以折叠态为准（幂等；实测出现过 collapsed=true 但 width 仍是 920 的半状态）。 */
        tb.style.setProperty('width', COLLAPSED_PX + 'px', 'important');
        btn.textContent = '▸';   /* 折叠态要往右长回去 ⇒ ▸ */
        btn.title = '展开选项栏';
      } else {
        delete tb.dataset.mmCollapsed;
        /* 【tmweupeia】先**恢复子元素可见**再算宽度：applyWidth 里要量 scrollWidth 求最小宽，
         * 子元素还 hidden 时量到 0 ⇒ 最小宽退化成 320 ⇒ 展开后挤成两行（实测 789×80）。 */
        [].forEach.call(tb.children, function (c) { c.style.visibility = ''; });
        tb.style.flexWrap = 'wrap';   /* 恢复换行（之前这里写 '' 把 :60 的 wrap 冲掉了，所以内联读到空串） */
        tb.style.height = '';
        if (tb.__applyWidth) tb.__applyWidth(); else tb.style.width = 'auto';
        var ic2 = document.getElementById('mm-floatbar-tb-icon'); if (ic2) ic2.style.display = 'none';
        btn.textContent = '◂';   /* 【tmwk1pmdn】选项栏横向：收起 = 右缘往左收 ⇒ ◂ */
        btn.title = '折叠选项栏（再点展开）';
      }
    }
    var expandedH = 0;
    var want = ls(KEY_TB) === '1';
    apply(want);
    /* 侧栏宽度变化（拖拽/切换）⇒ 重算一次（maxWidth 用的是 CSS 变量，重排即可生效）
     * 【tmwk1peg8】原实现是"把宽度置 1px、强制 reflow、再还原"来触发重排 —— 那一瞬页面真的只有
     * 1px 宽 ⇒ 拖动侧栏（60 次/秒的 layout 事件）时选项栏**直接闪**。改成走 applyWidth() 重算，
     * 并且用 rAF 合并同一帧里的多次事件（拖宽每帧最多重排一次）。 */
    var relayoutPending = false;
    var relayout = function () {
      if (relayoutPending) return;
      relayoutPending = true;
      var run = function () { relayoutPending = false; try { applyWidth(); } catch (e) { /* 单次失败不影响 */ } };
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
      else setTimeout(run, 16);
    };
    window.addEventListener('resize', relayout);
    document.addEventListener('dsh-sidebar:layout', relayout);
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var next = tb.dataset.mmCollapsed !== '1';
      apply(next);
      ls(KEY_TB, next ? '1' : '0');
    });
    /* 【tmweupeia】折叠态"点整块 = 展开"与"拖动手柄"撞车：拖动结束时 click 会冒泡到这里
     * ⇒ 老板看到"折叠状态下拖动位置，自动展开"。这里自己记一次按下到松开的位移，
     * 超过 3px 就当拖动、**吞掉这次展开**（只在 toolbar 分支，不动共用函数）。 */
    var dragDist = 0, downX = 0, downY = 0, tracking = false;
    tb.addEventListener('mousedown', function (e) {
      downX = e.clientX; downY = e.clientY; dragDist = 0; tracking = true;
    }, true);
    /* 位移必须盯 **document**：真拖动时指针会离开面板，挂在 tb 上的 mousemove 收不到 */
    document.addEventListener('mousemove', function (e) {
      if (!tracking) return;
      dragDist = Math.max(dragDist, Math.abs(e.clientX - downX), Math.abs(e.clientY - downY));
    }, true);
    document.addEventListener('mouseup', function () {
      if (!tracking) return;
      tracking = false;
      tb.__mmLastDragDist = dragDist;
    }, true);

    /* 折叠块上点整块 = 展开 */
    tb.addEventListener('click', function () {
      if (tb.dataset.mmCollapsed === '1') {
        if ((tb.__mmLastDragDist || 0) > 3) { tb.__mmLastDragDist = 0; return; }   /* 刚才是拖，不展开 */
        apply(false); ls(KEY_TB, '0');
      }
    });
    /* 手柄是在 setupToolbar() 返回之后才挂上的 ⇒ 下一拍补一次尺寸（展开态） */
    setTimeout(function () { sizeHandle(tb.dataset.mmCollapsed === '1'); }, 0);
    return { apply: apply };
  }

  /* ---------------- 画布工具栏（左侧竖条） ---------------- */
  function setupDrawbar() {
    var db = document.getElementById('draw-bar');
    if (!db || db.dataset.mmFloat === '1') return null;
    db.dataset.mmFloat = '1';
    radiusShadow(db);
    db.style.overflow = 'hidden';
    db.style.transition = FB_TRANS;

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mm-floatbar-db-toggle';
    btn.title = '折叠画布工具栏（再点展开）';
    btn.textContent = '▴';   /* 【tmwk1pmdn】竖向条：收起来是往下收 ⇒ ▴（展开 ▾） */
    /* 内联→CSS：原 `padding:0;border:0;background:transparent;color:var(--ink-3,…);font-size:10px`
     * ⇒ `.mm-fb-collapse`（卡 tmwdfkitr）；只留几何与 cursor。 */
    btn.className = 'mm-fb-collapse';
    btn.style.cssText = 'position:absolute;right:2px;bottom:2px;width:16px;height:14px;line-height:12px;padding:0;z-index:4;'
      + 'cursor:pointer;z-index:3;';
    /* 【tmwbw8xn7 追加】折叠按钮上方留一段短空白，避免与工具栏最下面的工具误触。
     * 取 10px：小于 8px 时鼠标/触摸仍容易点串；大于 16px 会明显拉长整条工具栏、破坏紧凑感。 */
    /* 【tmwbw8xn7 追加 ①】防误触的这块空白**整条都可点**（不是只有箭头）：
     * 高度 14px（防误触 + 够点），整条宽度 100% ⇒ 触发区远大于 16×16 的箭头。 */
    var spacer = document.createElement('div');
    spacer.id = 'mm-floatbar-db-spacer';
    spacer.title = '点击折叠 / 展开画布工具栏';
    /* 【tmwdcxlij ④】老板：折叠按钮离最下面的「添加子节点」太远 ⇒ 这段间隔**减半**（高度 20→10、上边距 6→3）。 */
    spacer.style.cssText = 'height:10px;flex:0 0 10px;width:calc(100% + 10px);margin:3px -5px 0;cursor:pointer;pointer-events:auto;';   /* 20px：实测 14px 时与最下方工具只剩 6px，加到 20px 后约 12px（落在 8–16 区间） */
    db.appendChild(spacer);
    db.appendChild(btn);
    /* 【tmwbw8xn7】spacer 整条可点（点它 = 点折叠按钮）——上一版这行被误删过，这里补回 */
    spacer.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); btn.click(); });
    db.insertAdjacentHTML('beforeend', '\u003csvg id="mm-floatbar-db-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round"\u003e\u003cpath d="M3 2v12M8 2v12M13 2v5M13 11v3M11 12l2 2 2-2"/\u003e\u003c/svg\u003e');

    function apply(collapsed) {
      /* 【tmwillmf3】先把"现在在哪"记下来：折叠/展开只该改尺寸，位置必须是同一个。 */
      var keepLeft = db.style.left || '';
      var keepTop = db.style.top || '';
      if (!keepLeft) {
        var rk = db.getBoundingClientRect();
        keepLeft = Math.round(rk.left) + 'px';
        keepTop = Math.round(rk.top) + 'px';
      }
      if (collapsed) {
        /* 【tmwbw8xn7】上边界必须不变：先钉住当前 top，再收高度（否则会因为对齐方式改而整体下移） */
        var r0 = db.getBoundingClientRect();
        db.style.top = Math.round(r0.top) + 'px';
        db.style.transform = 'none';   /* 原样式是 top:50% + translateY(-50%) 居中 ⇒ 钉 top 时必须去掉 transform */
        db.style.bottom = 'auto';
        db.dataset.mmCollapsed = '1';
        /* 折叠态锁宽：悬停不再加宽 */
        [].forEach.call(db.querySelectorAll('.mm-draw-btn'), function (x) { x.style.width = '44px'; });
        [].forEach.call(db.querySelectorAll('.mm-draw-label'), function (x) { x.style.opacity = '0'; });
        db.style.height = COLLAPSED_PX + 'px';
        /* 【tmwdcxlij ⑤】折叠态把下边整条钉在那 44px 里：不钉就会留在原布局位置（y 在条外），
         * 变成画布上一条看不见的点击带（实测命中 theme-primary）。 */
        spacer.style.position = 'absolute';
        spacer.style.left = '0'; spacer.style.right = '0'; spacer.style.bottom = '0';
        spacer.style.height = '14px'; spacer.style.margin = '0';
        btn.style.top = 'auto'; btn.style.bottom = '0';
        var dic = document.getElementById('mm-floatbar-db-icon'); if (dic) dic.style.display = 'block';
        /* 【tmwdcxlij ⑤】折叠态也要保留**下边整条**可点：上一版把 spacer 一起藏了 ⇒ 折叠态只有 16×14 的小按钮能点，
         * 与展开态（整条 20px 宽）判定范围不一致。这里把 spacer 列为例外（它本来就是透明的）。 */
        /* 【tmwdia6oe ①】折叠态也要留住**拖动块**（`.mm-drag-handle`）—— 它挂在折叠块上、在展开按钮左侧，
         * 两者不重叠。 */
        [].forEach.call(db.children, function (c) {
          if (c.id === 'mm-floatbar-db-toggle' || c.id === 'mm-floatbar-db-icon' || c.id === 'mm-floatbar-db-spacer') return;
          if (c.classList && c.classList.contains('mm-drag-handle')) return;
          c.style.visibility = 'hidden';
        });
        /* 【tmwdqls5h ④】折叠条只有 44–50 高，装不下 32×44 手柄 + 8 间距 + 14 按钮
         * ⇒ 折叠态把可点区缩到 **24×24**（仍比原来 16 大 50%），靠"手柄左上 / 按钮右下"拉开对角间距；
         * 不改折叠条高度，也不动折叠/展开动画。 */
        var gh = db.querySelector('.mm-drag-handle');
        var hcNow = { w: 20, h: 20 };
        if (gh) { var hc = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.handleSize)
          ? window.MMFloatPanelMetrics.handleSize('drawbar', true) : { w: 20, h: 20 };
          hcNow = hc;
          gh.style.width = hc.w + 'px'; gh.style.height = hc.h + 'px'; }
        /* 【tmwillmf3】折叠态**顶留白必须跟着折叠手柄收**：attachDragHandle 给的是"展开手柄 36 + 8 = 44"，
         * 折叠后条高只有 50 ⇒ 内容区只剩 6px，折叠按钮被挤成 16×14 贴着下边缘（老板：折叠按钮不见了）。
         * 这里改成"折叠手柄高 + 6"，并把折叠按钮做成 22×22 的可见方块。 */
        db.style.paddingTop = (hcNow.h + 6) + 'px';
        db.style.paddingBottom = '0px';   /* 【tmwk1pmdn】折叠态不需要给最下面的工具留净空 */
        var CS_DB = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.collapseSize)
          ? window.MMFloatPanelMetrics.collapseSize() : { size: 22, inset: 2 };
        btn.style.top = 'auto'; btn.style.bottom = CS_DB.inset + 'px'; btn.style.right = CS_DB.inset + 'px';
        btn.style.width = CS_DB.size + 'px'; btn.style.height = CS_DB.size + 'px';
        btn.style.lineHeight = (CS_DB.size - 2) + 'px'; btn.style.fontSize = '13px';
        /* 【tmwk1pmdn】外观与选项栏/小地图**同一组声明**（三处各写一处就必漂 ⇒ 这里钉死） */
        btn.style.minHeight = '0'; btn.style.minWidth = '0';
        btn.style.background = 'transparent';
        btn.style.border = '1px solid var(--border)';
        btn.style.color = 'var(--ink-3)';
        btn.style.borderRadius = 'var(--r-chip)';
        btn.style.boxSizing = 'border-box';
        btn.textContent = '▾';   /* 【tmwk1pmdn】展开 = 下缘往下长 ⇒ ▾ */
        btn.title = '展开画布工具栏';
      } else {
        delete db.dataset.mmCollapsed;
        var gh2 = db.querySelector('.mm-drag-handle');
        if (gh2) { /* 【tmwemsexx】展开必须写回**同一组常量**（原来写 '' ⇒ 回落到样式表值 ⇒ 变大） */
          var he = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.handleSize)
            ? window.MMFloatPanelMetrics.handleSize('drawbar', false) : { w: 32, h: 44 };
          gh2.style.width = he.w + 'px'; gh2.style.height = he.h + 'px'; }
        [].forEach.call(db.querySelectorAll('.mm-draw-btn'), function (x) { x.style.width = ''; });
        [].forEach.call(db.querySelectorAll('.mm-draw-label'), function (x) { x.style.opacity = ''; });
        db.style.height = '';
        /* 【tmwillmf3】展开态顶留白要还原成"展开手柄 + 8"（折叠时被我们压到了 26）。 */
        try {
          var heM = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.handleSize)
            ? window.MMFloatPanelMetrics.handleSize('drawbar', false) : { w: 26, h: 36 };
          db.style.paddingTop = (heM.h + 2) + 'px';   /* 【tmwk1pmdn】老板：留给拖动按钮的空间太大 ⇒ 8 → 2 */
          /* 【tmwillmf3】展开态同样要 22×22：原来这里写 '' ⇒ 回落到样式表 12×16，展开后
           * 折叠按钮只剩一个小三角（老板："折叠按钮不见了"）。两态统一成同一块可见按钮。 */
          var CS_DB2 = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.collapseSize)
            ? window.MMFloatPanelMetrics.collapseSize() : { size: 22, inset: 2 };
          btn.style.width = CS_DB2.size + 'px'; btn.style.height = CS_DB2.size + 'px';
          btn.style.lineHeight = (CS_DB2.size - 2) + 'px'; btn.style.fontSize = '13px';
          btn.style.minHeight = '0'; btn.style.minWidth = '0';
          btn.style.background = 'transparent';
          btn.style.border = '1px solid var(--border)';
          btn.style.color = 'var(--ink-3)';
          btn.style.borderRadius = 'var(--r-chip)';
          btn.style.boxSizing = 'border-box';
          /* 【tmwillmf3】**必须同时把 top 清成 auto**：样式表里给这颗按钮定了 top，
           * absolute 元素 top/bottom 同时有值时 top 赢 ⇒ 展开态按钮被钉在 44px 处
           * （混在工具图标中间、看着像"不见了"）。折叠分支清过 top，展开分支原来没清。 */
          btn.style.top = 'auto';
          btn.style.right = '2px'; btn.style.bottom = '2px';
        } catch (e) { }
        /* 【tmwk1pmdn】老板：折叠按钮与**最下面那个工具按钮**打架 ⇒ 展开态底部留按钮高 + 6 的净空
         * （放在重置之后写，否则会被上面那批''清掉）。折叠态改由折叠分支清空。 */
        db.style.paddingBottom = ((window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.collapseSize)
          ? window.MMFloatPanelMetrics.collapseSize().size : 22) + 6 + 'px';
        /* 【tmwdcxlij ⑤】展开时还原 spacer/按钮的原始布局 */
        spacer.style.position = ''; spacer.style.left = ''; spacer.style.right = '';
        spacer.style.bottom = ''; spacer.style.height = ''; spacer.style.margin = '';
        btn.style.top = ''; btn.style.bottom = '';
        /* 【tmwillmf3】上面这行会把折叠按钮的 top/bottom 一起清掉（它和 spacer 共用一次重置）⇒
         * 展开态按钮于是回落到样式表里的 top:44px，正好落在工具图标中间、看着像"不见了"。
         * 这里在重置**之后**重新钉一次：锚在条底、22×22。 */
        btn.style.top = 'auto';
        btn.style.bottom = CS_DB2.inset + 'px';
        btn.style.right = CS_DB2.inset + 'px';
        var dic2 = document.getElementById('mm-floatbar-db-icon'); if (dic2) dic2.style.display = 'none';
        [].forEach.call(db.children, function (c) { c.style.visibility = ''; });
        /* 【tmwdia6oe ②】位置是**用户偏好**：展开只还原尺寸，绝不把 left/top 抹回默认。
         * 有偏好就按偏好摆（没有才清空回默认）。 */
        db.style.transform = 'none';
        /* 【tmwdijn92】展开时也走同一套比例换算（不再直写像素）。 */
        try { if (window.MM_FLOATBAR && MM_FLOATBAR.drawbar && document.getElementById('draw-bar').__mmPlaceByPct) { document.getElementById('draw-bar').__mmPlaceByPct(); } } catch (e) { }
        /* 【tmwillmf3】"折叠再展开位置跳"的根因：这里原来回读 **localStorage 里的旧偏好** 写回 left/top，
         * 而折叠时钉住的是"当前实测位置"⇒ 两者一旦不同（用户上次拖过 / 位置被别处夹取过），
         * 展开就跳到旧地方（实测：折叠 488 → 展开 307）。改成**只在没有当前位置时才回退到偏好**。 */
        var curL = keepLeft, curT = keepTop;
        if (curL) {
          db.style.left = curL;
          db.style.top = curT || '';
        } else {
          var savedDb = readPos()['drawbar'];
          if (savedDb && typeof savedDb.x === 'number') {
            db.style.left = savedDb.x + 'px';
            db.style.top = savedDb.y + 'px';
          } else {
            db.style.top = '';
          }
        }
        btn.textContent = '▴';   /* 【tmwk1pmdn】竖向条：收起 = 下缘往上收 ⇒ ▴ */
        btn.title = '折叠画布工具栏（再点展开）';
      }
    }
    /* 【tmwipcfzl】老板 2026-11-16：**画布工具栏默认展开**（上一轮为了不挡内容把它改成默认折叠，方向错了）。
     * 难点：老 profile 的 localStorage 里可能留着 '1'（上一版默认折叠时写下的）⇒ 光改默认值他看到的还是折叠。
     * 做法：加一个**一次性迁移标记** —— 第一次跑到这里时，把遗留的 '1' 清成 '0'（= 展开），并写下标记；
     *   · 之后用户自己点折叠，值照常被记住（不会每次都弹开）；
     *   · 全新 profile 没有 '1' ⇒ 本来就是展开态，迁移对他 no-op。
     * "默认展开"与"选项栏默认展开"口径一致（选项栏那侧 want = ls(KEY_TB)==='1' 也是同一套）。 */
    var MIGRATED = 'aimm.floatbar.drawbar.expandedByDefault';
    try {
      if (ls(MIGRATED) !== '1') {
        if (ls(KEY_DB) === '1') ls(KEY_DB, '0');
        ls(MIGRATED, '1');
      }
    } catch (e) { /* 无痕模式：本次按"默认展开"走 */ }
    var want = ls(KEY_DB) === '1';
    apply(want);
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var next = db.dataset.mmCollapsed !== '1';
      apply(next);
      ls(KEY_DB, next ? '1' : '0');
    });
    db.addEventListener('click', function () {
      /* 【tmweupiag】刚拖过就不算点击：折叠态拖位置时不再「自己展开 + 位置跳回偏好值」。
       * 只拦这一次（拖完补出的那个 click），之后的正常点击照旧。 */
      if (db.__mmDragMoved) { db.__mmDragMoved = false; return; }
      if (db.dataset.mmCollapsed === '1') { apply(false); ls(KEY_DB, '0'); }
    });
    return { apply: apply };
  }

  /* 【tmwbw8xn7 追加 ②】把 #status-text 从选项栏里**移出来**：改成紧贴选项栏下方的渐隐浮层。
   *  · 有新信息才出现；显示 3s 后消失（最后 0.4s 渐隐，opacity 1 → 0）；
   *  · **没有关闭按钮**；
   *  · `position:fixed` 覆盖式 ⇒ 出现时**不顶动**选项栏布局（选项栏 rect 不变）。
   *  · 连续两条消息 ⇒ **替换 + 重新计时**（不排队）。 */
  function setupStatusToast() {
    var src = document.getElementById('status-text');
    if (!src) return null;
    /* 原位置清空、不占宽度 */
    src.style.display = 'none';
    var t = document.createElement('div');
    t.id = 'mm-status-toast';
    /* 【tmwdfkitr】圆角/背景/边框/阴影/字号/文字色全部收回样式表 `.mm-fb-toast`
     * （原来这些在下面这条内联 cssText 里 ⇒ 内联优先级高于样式表，主题二期改 CSS 不生效）。
     * 内联→CSS：原 `border-radius:8px;background:var(--surface,#fff);border:1px solid var(--border,…);
     *               box-shadow:0 6px 20px var(--ink-a12,…);font-size:12px;color:var(--ink-2,…)`
     *            ⇒ `.mm-fb-toast { … }`（值走 token）
     * 剩下的都是**几何/状态**（fixed/left/z-index/max-width/padding/display/opacity/transition），照旧内联。 */
    t.className = 'mm-fb-toast';
    t.style.cssText = 'position:fixed;left:12px;z-index:70;max-width:' + ((MM.pageWidth ? MM.pageWidth() : window.innerWidth) - 24) + 'px;'
      + 'padding:4px 10px;'
      + 'display:none;opacity:0;transition:opacity 400ms ease;pointer-events:none;';
    document.body.appendChild(t);
    var timer = null, fadeTimer = null;
    /* 【tmwdn47v7】记住上一条文案与错误态：**同一条重复下发不重启计时**。
     * 病根：MM.setStatus 是全局唯一出口，画布拖动 / 侧栏同步 / 小地图重排这类高频事件
     * 每帧都会把同一句话再报一次；旧实现每次 clearTimeout + setTimeout ⇒ 只要事件间隔 < 3s，
     * 计时器永远到不了 2600ms ⇒ 实测 0s / 1.5s / 3.5s 全是 opacity 1。
     * 口径：**文案变了才重新计时**（连续两条不同消息仍是"替换 + 重新计时"，不排队）。 */
    var lastText = null, lastErr = null;
    function place() {
      var tb = document.getElementById('toolbar');
      if (!tb) return;
      var r = tb.getBoundingClientRect();
      t.style.top = Math.round(r.bottom + 6) + 'px';
      t.style.left = Math.round(r.left) + 'px';
    }
    function show(text, isErr) {
      place();
      t.textContent = String(text || '');
      /* 内联→CSS：原用三元给浮层写内联文字色 ⇒ 类 `.mm-fb-toast` + `.is-err`（卡 tmwdfkitr）。 */
      t.classList.toggle('is-err', !!isErr);
      t.style.display = 'block';
      /* 【tmwdn47v7】同一条重复下发 ⇒ 只把透明度提回 1，**不动计时器**；文案变了才重来 */
      var same = (lastText === t.textContent) && (lastErr === !!isErr) && (t.style.display === 'block') && !!fadeTimer;
      if (same) {
        t.style.opacity = '1';
        try { window.__mmStatusToastDedup = (window.__mmStatusToastDedup || 0) + 1; } catch (e) { }
        return;
      }
      if (timer) clearTimeout(timer);
      if (fadeTimer) clearTimeout(fadeTimer);
      lastText = t.textContent; lastErr = !!isErr;
      /* 【tmwbw8xn7】**同步**把 opacity 提到 1：
       * 之前用 requestAnimationFrame 提升 —— 窗口不在前台时 rAF 会被浏览器节流/暂停，
       * 于是 1s 后读到 opacity=0、`lastShow` 还是 null（实测）。渐隐在**末尾**那段 CSS transition 里做就够了。 */
      t.style.opacity = '1';
      try { window.__mmStatusToastLastShow = Date.now(); } catch (e) {}
      window.__mmStatusToastCount = (window.__mmStatusToastCount || 0) + 1;
      /* 显示 3s：前 2600ms 全亮、最后 400ms 渐隐到 0（合计 3000ms） */
      fadeTimer = setTimeout(function () {
        t.style.opacity = '0';
        timer = setTimeout(function () {
          t.style.display = 'none';
          /* 【tmwdn47v7】隐藏后把"计时中"的状态清空：否则下一条**同样文案**会走进"同文案早退"分支
           * （display 已被设回 block、却没人在计时）⇒ 浮层亮着永不淡出。 */
          fadeTimer = null; timer = null; lastText = null; lastErr = null;
          try { window.__mmStatusToastLastHide = Date.now(); } catch (e) {}
        }, 400);
      }, 2600);
    }
    /* 接管 MM.setStatus（唯一出口） */
    var orig = MM.setStatus;
    MM.setStatus = function (text, isErr) {
      try { show(text, isErr); } catch (e) { /* 浮层失败不影响状态语义 */ }
      return orig ? orig(text, isErr) : undefined;
    };
    window.MM_STATUS_TOAST = { show: show, el: t, state: function () {
      var cs = getComputedStyle(t);
      var r = t.getBoundingClientRect();
      return { visible: cs.display !== 'none', opacity: cs.opacity,
        rect: { t: Math.round(r.top), l: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
        lastShow: window.__mmStatusToastLastShow || null, lastHide: window.__mmStatusToastLastHide || null,
        count: window.__mmStatusToastCount || 0, hasCloseBtn: !!t.querySelector('button') };
    } };
    return window.MM_STATUS_TOAST;
  }
  /* 【tmwbzl77b ⑤】菜单行上方加一条 1px 横线，**与 DSH 侧栏上边线同高**。
   * 侧栏视图的几何来自 src/panel-geometry.js：`rect(bandX, y=1, viewW, winHeight-2)`（我们为了四边框把上边内缩了 1px）
   * ⇒ 侧栏上边线就在 **y = 1**。所以这条线取 top:1px，右端停在侧栏左缘（宽度读 MM.pageWidth()）。 */
  function setupMenuTopLine() {
    if (document.getElementById('mm-menu-topline')) return true;
    var ln = document.createElement('div');
    ln.id = 'mm-menu-topline';
    /* 【tmwc202ti】top 由 1px 改成 **0**： 的上边框占 y 0..1，横线原来在 1..2 ⇒ 比面板顶边低 1px（量到就是 1px 台阶）。 */
    ln.style.cssText = 'position:fixed;left:0;top:0;height:1px;width:' + (MM.pageWidth ? MM.pageWidth() : window.innerWidth) + 'px;'
      + 'background:var(--border,#e4e7ec);pointer-events:none;z-index:70;';
    document.body.appendChild(ln);
    return true;
  }

  /* 【tmwdcxlij】左上角拖动块 + **独立位置偏好**。
   * 关键纪律：位置只进 localStorage（aimm.ui.floatPos.v1），**绝不碰项目数据** ——
   * 不进项目 json、不置脏标记、不触发"未保存"确认。拖个悬浮条不该问你要不要保存。
   * 跨项目、跨重启都保持（同一台机器同一份偏好）。
   * 夹取：仍夹在可视区内（右侧按 MM.pageWidth()，与其它浮动件同一套口径），无轮询。 */
  var POS_KEY = 'aimm.ui.floatPos.v1';
  /* 【tmwdijn92 / tmwdpct-test】位置换算的**纯函数**（不碰 DOM，可单测）。
   * 为什么分母用"拖动上限"而不是 pageWidth：
   *   面板可能几乎和可用区一样宽（选项栏 902 vs 画布 926），此时 pageWidth − 面板宽 = 24，
   *   一除就把 xPct 放大到 12.54（今天实测踩过）⇒ 分母必须取**可拖动范围**的上限。 */
  function pxToPct(px, max) {
    var m = Number(max);
    if (!isFinite(m) || m <= 0) return 0;
    var v = Number(px) / m;
    if (!isFinite(v)) return 0;
    return Math.max(0, Math.min(1, v));
  }
  function pctToPx(pct, max) {
    var m = Number(max);
    if (!isFinite(m) || m <= 0) return 0;
    var v = Number(pct) * m;
    if (!isFinite(v)) return 0;
    return Math.max(0, Math.min(Math.round(v), Math.round(m)));
  }
  MM.floatPos = { pxToPct: pxToPct, pctToPx: pctToPx };

  /** 【tmwdijn92】面板可拖动的水平/垂直上限 —— 比例存储的分母就是它，与拖动夹取**共用同一处定义**。 */
  function dragMaxX(el) {
    var vw = (MM.pageWidth ? MM.pageWidth() : window.innerWidth);
    return Math.max(1, vw - Math.min(el.offsetWidth, Math.max(80, Math.round(vw * 0.25))));
  }
  function dragMaxY(el) {
    return Math.max(1, window.innerHeight - Math.min(el.offsetHeight, 40));
  }
  function readPos() {
    try { return JSON.parse(localStorage.getItem(POS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function writePos(key, xy) {
    try {
      var all = readPos();
      all[key] = xy;
      localStorage.setItem(POS_KEY, JSON.stringify(all));
    } catch (e) { /* 无痕模式：本次生效 */ }
  }
  /** 给一个 fixed 面板装左上角拖动块（三横线，1.4px，currentColor） */
  function attachDragHandle(el, key) {
    if (!el || el.__mmDragHandle) return null;
    el.__mmDragHandle = true;
    var h = document.createElement('div');
    h.className = 'mm-drag-handle';
    h.setAttribute('title', '拖动位置');
    h.setAttribute('aria-label', '拖动位置');
    /* 【tmwdqls5h】可点区 16 → **32**：老板要的是"扩大拖动块可占范围"（上一位把 spacer 20→10，方向反了）。
     * 图标仍是 12px，靠 flex 居中 ⇒ 视觉不变、手感变大。 */
    /* 【tmweeadh7】手柄朝向要跟条走（老板：选项栏那颗是**横向**扩展、画布工具栏是**竖向**）：
     *   横条（#toolbar）⇒ 44×32（宽 > 高）；竖条（.mm-draw-bar）⇒ 32×44（高 > 宽）。
     * 尺寸只在这里定一次，让位 padding 按同一组数算（见下方 `data-mm-drag-handle-pad` 那段）。 */
    /* 【tmwemsexx】尺寸只由（面板类型, 折叠态）决定，台账在 src/float-panel-metrics.js；
     * 折叠/展开两个分支都写**显式**尺寸（旧实现展开写 '' ⇒ 回落到样式表值 ⇒ 折叠再展开就变大）。 */
    var HS = (window.MMFloatPanelMetrics && window.MMFloatPanelMetrics.handleSize)
      ? window.MMFloatPanelMetrics.handleSize(key === 'drawbar' ? 'drawbar' : 'toolbar', false)
      : { w: (key === 'drawbar' ? 32 : 44), h: (key === 'drawbar' ? 44 : 32) };
    var hw = HS.w, hh = HS.h;
    h.style.cssText = 'position:absolute;left:0;top:0;width:' + hw + 'px;height:' + hh + 'px;'
      + 'display:flex;align-items:center;justify-content:center;cursor:grab;z-index:6;'
      /* 内联→CSS：原 `border-radius:3px;color:var(--ink-3,…);background:transparent`
       * 已由 `.mm-drag-handle` 给出（卡 tmwdfkitr）；这里只留几何与交互手感。 */
      + 'touch-action:none;user-select:none;';
    h.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" style="pointer-events:none;display:block">'
      + '<path d="M2 3.5h8M2 6h8M2 8.5h8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>';
    /* 悬停底色原来靠 mouseenter/mouseleave 写内联 ⇒ 改成 `.mm-drag-handle:hover`
     * 与 `.is-drag` 两个类（拖动中保持透明，等价于原来的 `if (!h.__drag)` 判断）。 */
    h.addEventListener('mousedown', function (ev) {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      /* 【tmwdcxlij ②】抓取偏移必须"就着当前画面"算：画布工具栏原来靠 `top:50% + translateY(-50%)` 居中，
       * 一改 top 就会带着 -50% 平移 ⇒ 观感是"面板突然跳到指针中心"。这里先把 transform 归零、
       * 用**当前 rect** 钉回 left/top，再算 grabDX/grabDY —— 从此与按下点无关。 */
      var r0 = el.getBoundingClientRect();
      if (getComputedStyle(el).transform !== 'none') {
        el.style.left = Math.round(r0.left) + "px";
        el.style.top = Math.round(r0.top) + "px";
        el.style.transform = 'none';
        r0 = el.getBoundingClientRect();
      }
      var dx = ev.clientX - r0.left, dy = ev.clientY - r0.top;
      el.__mmDragMoved = false;   /* 【tmweupiag】每一拖从干净状态开始 */
      h.__drag = true;
      h.classList.add('is-drag');    /* 内联→CSS：拖动中保持透明（原 `if (!h.__drag)` 判断的等价物） */
      h.style.cursor = 'grabbing';
      var move = function (e2) {
        var vw = (MM.pageWidth ? MM.pageWidth() : window.innerWidth);
        var w = el.offsetWidth, hh = el.offsetHeight;
        /* 夹取：**至少留 80px 在可视区里**（面板可能比可用宽还宽 —— 侧栏开着时选项栏 920 > 画布 910，
         * 用 `vw - w` 会得到负上限，整套把 left 压成 0、拖不动）。 */
        var maxX = Math.max(0, vw - Math.min(w, Math.max(80, Math.round(vw * 0.25))));
        var maxY = Math.max(0, window.innerHeight - Math.min(hh, 40));
        var x = Math.max(0, Math.min(Math.round(e2.clientX - dx), maxX));
        var y = Math.max(0, Math.min(Math.round(e2.clientY - dy), maxY));
        /* 【tmweupiag】真动过（>3px）就打「刚拖过」标记：拖完浏览器会补一个 click
         * （mousedown/mouseup 同元素）⇒ 折叠态的「整块点一下=展开」会被误触发，
         * 面板随即展开、位置按偏好重摆 —— 这就是老板说的「自己展开 + 位置突然跳」。 */
        if (Math.abs(x - Math.round(r0.left)) > 3 || Math.abs(y - Math.round(r0.top)) > 3) el.__mmDragMoved = true;
        el.style.left = x + 'px';
        el.style.top = y + 'px';
        el.style.right = 'auto';
        /* 【tmwdqls5h】位置变了就按新位置重算宽度（夹取依赖 left，不重算会用拖动前的旧值）。 */
        if (el.__applyWidth) { try { el.__applyWidth(); } catch (e) {} }
      };
      var up = function () {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        h.__drag = false;
        h.classList.remove('is-drag');   /* 内联→CSS：原来这里写 `background='transparent'`（卡 tmwdfkitr） */
        h.style.cursor = 'grab';
        var r1 = el.getBoundingClientRect();
        /* **只写 localStorage**：不通知项目层、不置脏、不触发保存确认。 */
        /* 【tmwdijn92】位置按**比例**存（像素在窗口缩放后会让相对位置漂移 —— 1424→1920 时
         * left 不变，相对位置从 60% 掉到 45%，观感就是"跳太多"）。载体不变，仍是本机偏好。 */
        var maxX = dragMaxX(el), maxY = dragMaxY(el);
        writePos(key, { xPct: pxToPct(parseFloat(el.style.left) || 0, maxX),
                        yPct: pxToPct(parseFloat(el.style.top) || 0, maxY) });
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    /* 【tmwdcxlij 追加】拖动块占一条**左侧留白**，避免压到面板里既有的按钮：
     * 只加横向内边距（优先横向）—— 选项栏对"行数"敏感，加高会挤成两行。 */
    el.setAttribute('data-mm-drag-handle-pad', '1');
    try {
      var cs = getComputedStyle(el);
      /* 【tmwdcxlij ①】扩展方向跟着朝向走：
       *   横向条（选项栏 920×44）⇒ 留**左**边距，宽可变、高不变（行数不许变 2 行）；
       *   竖向条（画布工具栏）⇒ 留**顶**边带，高可变、宽不变（不给它加左内边距，否则会被横向撑宽）。 */
      /* 朝向按 key 判定（不能量尺寸：drawbar 刚创建时还没布局，offsetWidth/Height 都是 0 ⇒ 会被判成横条）。 */
      var vertical = (key === 'drawbar');
      if (vertical) {
        /* 【tmwdqls5h】手柄 32 + 间距 8 ⇒ 至少 40 的让位；**竖条留顶**（加左内边距会把 56 宽撑到 96，
         * 与"别把面板撑大"冲突），横条留左。 */
        var pt = parseFloat(cs.paddingTop) || 0;
        /* 【tmweupiag】让位跟着**手柄实际尺寸**走（原来写死 52）：手柄高 + 8 间距；
         * 手柄收小后留白同步收小，不再白白吃掉竖向条前 52px。 */
        var need = hh + 2;   /* 【tmwk1pmdn】老板：给拖动按钮留的空间太大 ⇒ 8px 间距收到 2px */
        if (pt < need) el.style.paddingTop = need + "px";
      } else {
        var pl = parseFloat(cs.paddingLeft) || 0;
        if (pl < 46) el.style.paddingLeft = (hw + 2) + "px";   /* 【tmwk1pmdn】同上：46 → 手柄宽 + 2 */
      }
    } catch (e) { /* 读不到就保持原样 */ }
    el.appendChild(h);
    /* 还原上一次的位置（若有） */
    var saved = readPos()[key];
    /* 【tmwdijn92】统一的"按比例摆"：窗口 resize / 侧栏变化 / 首次还原都只走这一处换算。 */
    function placeByPct() {
      var v = readPos()[key];
      if (!v) return false;
      var maxX = dragMaxX(el), maxY = dragMaxY(el);
      if (typeof v.xPct !== 'number') {
        /* 旧数据迁移：只有像素 {x,y}，按**当前**可用区折算成比例并存回（一次性）。 */
        if (typeof v.x !== 'number') return false;
        var mig = { xPct: pxToPct(v.x, maxX), yPct: pxToPct(v.y || 0, maxY) };
        writePos(key, mig);
        v = mig;
      }
      var x = pctToPx(v.xPct, maxX);
      var y = pctToPx(v.yPct, maxY);
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.style.right = 'auto';
      return true;
    }
    el.__mmPlaceByPct = placeByPct;
    placeByPct();
    window.addEventListener('resize', placeByPct);
    document.addEventListener('dsh-sidebar:layout', placeByPct);
    return h;
  }
  MM.attachDragHandle = attachDragHandle;

  function boot() {
    /* 【tmwbw8xn7】每个 setup 单独 try/catch，且**先**挂 API：
     * 之前 setupDrawbar 抛一次就把后面的 MM_FLOATBAR 赋值整段跳过（实测页面里 MM_FLOATBAR=undefined）。 */
    window.__mmFloatBarErr = [];
    function guard(name, fn) {
      try { return fn(); } catch (e) { window.__mmFloatBarErr.push(name + ": " + ((e && e.message) || e)); return null; }
    }
    var a = guard("toolbar", setupToolbar);
    /* 【tmwdcxlij】选项栏 / 画布工具栏各自的左上角拖动块（小地图在自己的文件里有把手） */
    guard('toolbar-handle', function () { attachDragHandle(document.getElementById('toolbar'), 'toolbar'); });
    guard('drawbar-handle', function () { attachDragHandle(document.getElementById('draw-bar'), 'drawbar'); });
    var b = guard("drawbar", setupDrawbar);
    var toast = guard("toast", setupStatusToast);
    guard("topline", setupMenuTopLine);
    /* #menu-row 由 app-menubar.js 稍后创建；这条线不依赖它，但若那时 body 还没准备好，用 MutationObserver 补一次（无轮询） */
    if (!document.getElementById('mm-menu-topline') && window.MutationObserver) {
      var mo2 = new MutationObserver(function () { if (setupMenuTopLine()) mo2.disconnect(); });
      mo2.observe(document.body, { childList: true, subtree: true });
    }
    window.MM_FLOATBAR = {
      toolbar: a, drawbar: b, toast: toast,
      boot: function () {
        var b2 = guard('drawbar', setupDrawbar);
        if (b2) window.MM_FLOATBAR.drawbar = b2;
        /* 【tmwdcxlij】画布工具栏是后建的 ⇒ 拖动块要在它出现之后再装一次 */
        guard('drawbar-handle', function () { attachDragHandle(document.getElementById('draw-bar'), 'drawbar'); });
        return !!b2;
      },
      state: function () {
        var tb = document.getElementById('toolbar');
        var db = document.getElementById('draw-bar');
        function rect(el) { if (!el) return null; var r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }
        var c = document.getElementById('mindmap-container');
        return {
          toolbar: rect(tb), toolbarCollapsed: !!(tb && tb.dataset.mmCollapsed === '1'),
          drawbar: rect(db), drawbarCollapsed: !!(db && db.dataset.mmCollapsed === '1'),
          canvas: c ? { w: c.clientWidth, h: c.clientHeight } : null,
          stored: { toolbar: ls(KEY_TB), drawbar: ls(KEY_DB) },
          errors: window.__mmFloatBarErr
        };
      },
      toggleToolbar: function () { var x = document.getElementById('mm-floatbar-tb-toggle'); if (x) x.click(); return !!x; },
      toggleDrawbar: function () { var x = document.getElementById('mm-floatbar-db-toggle'); if (x) x.click(); return !!x; }
    };
    /* 【tmwbw8xn7】画布工具栏晚于本文件创建 ⇒ 用 **MutationObserver** 兜底（不用 setInterval，
     * 本工程刚对小地图立了"不许轮询"的规矩）。app-drawbar 建完后也会主动调一次 MM_FLOATBAR.boot()。 */
    if (!b && window.MutationObserver) {
      var mo = new MutationObserver(function () {
        if (document.getElementById('draw-bar')) { mo.disconnect(); try { MM_FLOATBAR.boot(); } catch (e) { /* 忽略 */ } }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
