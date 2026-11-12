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

  function radiusShadow(el) {
    el.style.borderRadius = 'var(--r-card, 10px)';
    el.style.boxShadow = '0 6px 20px var(--ink-a12, rgba(20,30,50,.12))';
    el.style.background = 'var(--surface, #fff)';
    el.style.border = '1px solid var(--border, #e4e7ec)';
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
    function applyWidth() {
      /* 【tmwd0grsp】可用宽度只认 MM.pageWidth()。 */
      var avail = Math.max(240, (MM.pageWidth ? MM.pageWidth() : window.innerWidth) - 24);
      var w = Math.min(BASE_W, avail);
      if (tb.dataset.mmCollapsed === '1') { tb.style.setProperty('width', COLLAPSED_PX + 'px', 'important'); return w; }
      tb.style.setProperty('width', w + 'px', 'important');
      /* 【tmwd69inb】宽度已按 pageWidth-24 夹过（夹取这一处单独负责"不与侧栏重叠"），
       * padding 只留固定小留白 —— 再按侧栏宽让一次 = 双重让位，内容会被挤成多行。 */
      tb.style.padding = '4px 8px';
      return w;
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
    tb.style.borderBottom = '0';
    radiusShadow(tb);
    tb.style.overflow = 'hidden';
    tb.style.transition = FB_TRANS;

    /* 右下角折叠按钮 */
    /* 【tmwbw8xn7 追加 ①】选项栏的折叠判定也是**一整条**：底部 16px 高的整条都能点。 */
    var strip = document.createElement('div');
    strip.id = 'mm-floatbar-tb-strip';
    strip.title = '点击折叠 / 展开选项栏';
    strip.style.cssText = 'position:absolute;left:0;right:0;bottom:0;height:16px;cursor:pointer;background:transparent;z-index:1;';
    /* 【tmwc1fhlu ②】真正被改尺寸的**子元素**也必须带上同一个 transition，否则父元素有动画、子元素没有（实测 strip 是 'all'） */
    strip.style.transition = FB_TRANS;
    tb.appendChild(strip);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mm-floatbar-tb-toggle';
    btn.title = '折叠选项栏（再点展开）';
    btn.textContent = '⏴';
    btn.style.cssText = 'position:absolute;right:2px;bottom:2px;width:18px;height:16px;line-height:14px;padding:0;border:0;background:transparent;color:var(--ink-3,#6b7280);cursor:pointer;font-size:11px;z-index:6;'
      + 'padding:0;border:0;background:transparent;color:var(--ink-3,#6b7280);cursor:pointer;font-size:10px;z-index:2;';
    tb.appendChild(btn);
    strip.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); btn.click(); });
    tb.insertAdjacentHTML('beforeend', '<svg id=\"mm-floatbar-tb-icon\" viewBox=\"0 0 16 16\" width=\"14\" height=\"14\" aria-hidden=\"true\" style=\"position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round\"><path d=\"M2 3h12M2 8h7M2 13h12M11 6l3 2-3 2\"/></svg>');

    /* 折叠块：高度不变、left 不变（左对齐原地收缩） */
    function apply(collapsed) {
      if (collapsed) {
        if (!expandedH) expandedH = Math.round(tb.getBoundingClientRect().height);
        tb.dataset.mmCollapsed = '1';
        tb.style.width = COLLAPSED_PX + 'px';
        if (tb.__applyWidth) tb.__applyWidth();
        /* 【tmwbw8xn7】折叠块**高度必须不变**：禁掉换行（否则按钮竖着堆成 300+ 高） */
        tb.style.flexWrap = 'nowrap';
        tb.style.height = expandedH + 'px';
        [].forEach.call(tb.children, function (c) { if (c.id !== 'mm-floatbar-tb-toggle' && c.id !== 'mm-floatbar-tb-icon') c.style.visibility = 'hidden'; });
        var ic = document.getElementById('mm-floatbar-tb-icon'); if (ic) ic.style.display = 'block';
        btn.textContent = '⏵';
        btn.title = '展开选项栏';
      } else {
        delete tb.dataset.mmCollapsed;
        if (tb.__applyWidth) tb.__applyWidth(); else tb.style.width = 'auto';
        tb.style.flexWrap = 'wrap';   /* 恢复换行（之前这里写 '' 把 :60 的 wrap 冲掉了，所以内联读到空串） */
        tb.style.height = '';
        [].forEach.call(tb.children, function (c) { c.style.visibility = ''; });
        var ic2 = document.getElementById('mm-floatbar-tb-icon'); if (ic2) ic2.style.display = 'none';
        btn.textContent = '⏴';
        btn.title = '折叠选项栏（再点展开）';
      }
    }
    var expandedH = 0;
    var want = ls(KEY_TB) === '1';
    apply(want);
    /* 侧栏宽度变化（拖拽/切换）⇒ 重算一次（maxWidth 用的是 CSS 变量，重排即可生效） */
    var relayout = function () { var w = tb.style.width; tb.style.width = '1px'; void tb.offsetWidth; tb.style.width = w; };
    window.addEventListener('resize', relayout);
    document.addEventListener('dsh-sidebar:layout', relayout);
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var next = tb.dataset.mmCollapsed !== '1';
      apply(next);
      ls(KEY_TB, next ? '1' : '0');
    });
    /* 折叠块上点整块 = 展开 */
    tb.addEventListener('click', function () {
      if (tb.dataset.mmCollapsed === '1') { apply(false); ls(KEY_TB, '0'); }
    });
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
    btn.textContent = '⏶';
    btn.style.cssText = 'position:absolute;right:2px;bottom:2px;width:16px;height:14px;line-height:12px;z-index:4;'
      + 'padding:0;border:0;background:transparent;color:var(--ink-3,#6b7280);cursor:pointer;font-size:10px;z-index:3;';
    /* 【tmwbw8xn7 追加】折叠按钮上方留一段短空白，避免与工具栏最下面的工具误触。
     * 取 10px：小于 8px 时鼠标/触摸仍容易点串；大于 16px 会明显拉长整条工具栏、破坏紧凑感。 */
    /* 【tmwbw8xn7 追加 ①】防误触的这块空白**整条都可点**（不是只有箭头）：
     * 高度 14px（防误触 + 够点），整条宽度 100% ⇒ 触发区远大于 16×16 的箭头。 */
    var spacer = document.createElement('div');
    spacer.id = 'mm-floatbar-db-spacer';
    spacer.title = '点击折叠 / 展开画布工具栏';
    spacer.style.cssText = 'height:20px;flex:0 0 20px;width:calc(100% + 10px);margin:6px -5px 0;cursor:pointer;pointer-events:auto;';   /* 20px：实测 14px 时与最下方工具只剩 6px，加到 20px 后约 12px（落在 8–16 区间） */
    db.appendChild(spacer);
    db.appendChild(btn);
    /* 【tmwbw8xn7】spacer 整条可点（点它 = 点折叠按钮）——上一版这行被误删过，这里补回 */
    spacer.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); btn.click(); });
    db.insertAdjacentHTML('beforeend', '\u003csvg id="mm-floatbar-db-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round"\u003e\u003cpath d="M3 2v12M8 2v12M13 2v5M13 11v3M11 12l2 2 2-2"/\u003e\u003c/svg\u003e');

    function apply(collapsed) {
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
        var dic = document.getElementById('mm-floatbar-db-icon'); if (dic) dic.style.display = 'block';
        [].forEach.call(db.children, function (c) { if (c.id !== 'mm-floatbar-db-toggle' && c.id !== 'mm-floatbar-db-icon') c.style.visibility = 'hidden'; });
        btn.textContent = '⏷';
        btn.title = '展开画布工具栏';
      } else {
        delete db.dataset.mmCollapsed;
        [].forEach.call(db.querySelectorAll('.mm-draw-btn'), function (x) { x.style.width = ''; });
        [].forEach.call(db.querySelectorAll('.mm-draw-label'), function (x) { x.style.opacity = ''; });
        db.style.height = '';
        var dic2 = document.getElementById('mm-floatbar-db-icon'); if (dic2) dic2.style.display = 'none';
        [].forEach.call(db.children, function (c) { c.style.visibility = ''; });
        db.style.top = '';
        db.style.transform = '';
        btn.textContent = '⏶';
        btn.title = '折叠画布工具栏（再点展开）';
      }
    }
    var want = ls(KEY_DB) === '1';
    apply(want);
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var next = db.dataset.mmCollapsed !== '1';
      apply(next);
      ls(KEY_DB, next ? '1' : '0');
    });
    db.addEventListener('click', function () {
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
    t.style.cssText = 'position:fixed;left:12px;z-index:70;max-width:' + ((MM.pageWidth ? MM.pageWidth() : window.innerWidth) - 24) + 'px;'
      + 'padding:4px 10px;border-radius:8px;background:var(--surface,#fff);border:1px solid var(--border,#e4e7ec);'
      + 'box-shadow:0 6px 20px var(--ink-a12,rgba(20,30,50,.12));font-size:12px;color:var(--ink-2,#4b5563);'
      + 'display:none;opacity:0;transition:opacity 400ms ease;pointer-events:none;';
    document.body.appendChild(t);
    var timer = null, fadeTimer = null;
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
      t.style.color = isErr ? 'var(--danger, #c0392b)' : 'var(--ink-2, #4b5563)';
      t.style.display = 'block';
      if (timer) clearTimeout(timer);
      if (fadeTimer) clearTimeout(fadeTimer);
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

  function boot() {
    /* 【tmwbw8xn7】每个 setup 单独 try/catch，且**先**挂 API：
     * 之前 setupDrawbar 抛一次就把后面的 MM_FLOATBAR 赋值整段跳过（实测页面里 MM_FLOATBAR=undefined）。 */
    window.__mmFloatBarErr = [];
    function guard(name, fn) {
      try { return fn(); } catch (e) { window.__mmFloatBarErr.push(name + ": " + ((e && e.message) || e)); return null; }
    }
    var a = guard("toolbar", setupToolbar);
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
      boot: function () { var b2 = guard("drawbar", setupDrawbar); if (b2) window.MM_FLOATBAR.drawbar = b2; return !!b2; },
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
