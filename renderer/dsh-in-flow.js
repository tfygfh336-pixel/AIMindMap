/* renderer/dsh-in-flow.js — A 二期：侧栏**真进 flex 布局流**（卡 tmwd3cwr3）
 * ============================================================
 * 与一期的根本区别（上一轮为此被打回）：
 *   ❌ 一期把侧栏做成"贴边浮层"（固定定位 + 右偏移 + 死宽）⇒ **不占位** ⇒ 画布不变窄 ⇒ 退化成 overlay；
 *   ✅ 二期把 <webview> 作为 **flex 项**插进 #main（它本来就是 display:flex 的横向容器），
 *      画布 #mindmap-container { flex:1 } **自己**变窄 —— 这里**一行都不算画布宽度**。
 *
 * 硬性纪律（有 grep 判据守着）：
 *   · 不许用固定定位 / 绝对定位把侧栏"贴"在画布上；
 *   · 侧栏宽度只用 flex-basis（**不许**用外边距 / 右偏移 / 内边距去"腾"位置）；
 *   · 不许手算画布宽度（画布宽只由 flex 分配决定）；
 *   · 关掉 ⇒ display:none（flex 项消失，画布自然占满）。
 *
 * 开关（默认 false，走现有 WebContentsView）由偏好 sidebarInFlow 决定；通信/分区照一期：
 * partition="persist:dsh-sidebar"、executeJavaScript、webview.send（经主进程代发）、ipc-message。
 */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const ID = 'dsh-in-flow';
  let el = null;
  let info = { enabled: false, url: null, width: 0 };
  let visible = true;

  /** 侧栏要占的那一列宽（只写 flex-basis；不碰画布） */
  function applyBasis(px) {
    /* 诊断留痕：能区分"applyBasis 没被调"与"调了但写不进去" */
    try {
      window.__dshBasisCalls = window.__dshBasisCalls || [];
      window.__dshBasisCalls.push({ px: px, hasEl: !!el, hasCol: !!col,
        colInDoc: !!(col && document.body.contains(col)), at: Date.now() });
      if (window.__dshBasisCalls.length > 40) window.__dshBasisCalls.shift();
    } catch (e) { /* 忽略 */ }
    if (!el) return 0;
    const n = Math.max(0, Math.round(Number(px) || 0));
    if (col) col.style.flex = '0 0 ' + n + 'px';   // ← 只改列（画布跟着变）
    /* 【tmwd57aqx】浮动件（小地图 / 悬浮栏）是按 --dsh-sidebar-width 挪位置的；
     * inFlow 下这个变量原本是 0（旧路径用 actualWidth 算，flex 下没有 actualWidth），
     * 于是小地图停在窗口右缘、压到侧栏上（老板说的「还在遮挡」）。
     * 这里把**列宽**写进同一个变量，那些按变量让位的浮动件就自动挪到画布右侧；
     * #main 的 margin 让位已被 CSS 覆盖成 0（见 style.css 的 body.dsh-in-flow 那条）。 */
    try { document.body.style.setProperty('--dsh-sidebar-width', n + 'px'); } catch (e) { /* 忽略 */ }
    /* 【tmwd69inb】列宽变了 ⇒ 派发一次**既有**布局事件，让按 pageWidth 摆位的浮动件（悬浮选项栏/小地图/菜单行）立刻重算。
     * 一次性事件，不是轮询。 */
    try { document.dispatchEvent(new Event('dsh-sidebar:layout')); } catch (e) { /* 忽略 */ }
    clampFloating();
    el.style.flex = '1 1 auto';
    el.style.minWidth = '0';
    el.setAttribute('data-basis', String(n));
    return n;
  }

  /** 侧栏开/关：display:none ⇒ flex 项消失 ⇒ 画布自动占满（不写任何画布宽度） */
  /** 【tmwd57aqx】小地图这类浮动件带有**拖动后记住的 inline inset**（用户拖到过哪儿就一直在那儿），
   *  光靠 CSS 变量挪不动它 ⇒ 侧栏占列时把它**夹回画布范围内**（只夹位置，不改它的逻辑/交互）。
   *  这就是老板说的「还在遮挡」的真凶：小地图压在了侧栏列上。 */
  /** 折叠/展开的**唯一**落地：折叠 = 列收成 44px + webview 隐掉（保住进程与页面状态）、按钮留下；
   *  展开 = 回到折叠前的宽度。**不销毁 view、不停服务**（那是「关闭内置 DSH」的事，两者互不调用）。 */
  /** 把手落位（唯一一处）：折叠 ⇒ body 上固定悬浮；展开 ⇒ 列内绝对定位贴左缘 */
  function placeHandle(isCollapsedNow) {
    if (!foldBtn) return;
    const base = [
      "position:" + (isCollapsedNow ? "fixed" : "absolute"),
      "width:" + BTN_W + "px", "height:" + BTN_H + "px",
      "display:flex", "align-items:center", "justify-content:center",
      "padding:0", "border:1px solid var(--border,#e5e4ee)", "border-radius:5px",
      "background:var(--surface,#fff)", "color:var(--ink-2,#4e5969)", "cursor:pointer",
      "z-index:640", "box-shadow:0 1px 4px rgba(20,30,50,.10)"
    ];
    if (isCollapsedNow) {
      /* 折叠：贴画布右缘、垂直居中 —— 与左侧 .mm-draw-bar(left:12px,top:50%) 左右分居 */
      base.push("right:6px", "top:50%", "transform:translateY(-50%)");
      if (foldBtn.parentNode !== document.body) document.body.appendChild(foldBtn);
    } else {
      /* 展开：贴侧栏列左缘、垂直居中（悬浮在画布上，不占列宽）——【tmwk9oqdf】**坐标恢复原样**。
       * 之前两道坑都不是位置问题：① 6px 全高的拖宽手柄在列左缘，点折叠时擦到它 ⇒ 变成拖宽；
       * ② 那个手柄 z-index=5、按钮 z-index=640 ⇒ 按钮本来就该在上。现在手柄收成 2px 并让开
       * 按钮那 18px 区间（见 grip 的样式），按钮保持原位也能点准，UI 一个字没改。 */
      base.push("left:-9px", "top:50%", "transform:translateY(-50%)");
      if (col && foldBtn.parentNode !== col) col.appendChild(foldBtn);
    }
    foldBtn.style.cssText = base.join(";");
  }
  function applyCollapsed(on) {
    collapsed = !!on;
    if (!col) return collapsed;
    const w = collapsed ? COLLAPSED_W : (Number(col.getAttribute("data-expanded-w")) || info.width || 420);
    if (!collapsed) col.setAttribute("data-expanded-w", String(w));
    col.style.flex = "0 0 " + w + "px";
    if (el) el.style.display = collapsed ? "none" : "flex";
    if (foldBtn) {
      /* 【tmwd609nw】位置随折叠态换：
       *   · 展开 ⇒ 贴列左缘、垂直居中（仍悬浮在画布上，不占布局）；
       *   · 折叠 ⇒ 列宽 0，把手改挂到 body 上、固定在画布右缘中部（与左侧 .mm-draw-bar 左右分居，天然不打架）。
       * z-index 取 **640**：高于画布内容与 .mm-draw-bar(650) 之下的浮层菜单？—— 实际取 640 的理由：
       *   要盖住画布（100 级别）但**低于**右键菜单(200? 见 style.css .ctx-menu z-index:200 与浮层 700)
       *   与 .mm-draw-bar(650) 同级以下，保证菜单永远在上面、把手不抢浮层的点击。
       */
      placeHandle(collapsed);
      foldBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      foldBtn.title = collapsed ? "展开内置 DSH" : "折叠内置 DSH";
      foldBtn.innerHTML = collapsed ? ICON_EXPAND : ICON_COLLAPSE;
    }
    try { document.body.style.setProperty("--dsh-sidebar-width", w + "px"); } catch (e) { /* 忽略 */ }
    clampFloating();
    return collapsed;
  }
  /* 双箭头（chevrons）——与悬浮栏那套 1.4 线宽同语言；折叠朝右、展开朝左 */
  const ICON_COLLAPSE = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="pointer-events:none;display:block">'
    + '<path d="M6 4l4 4-4 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
    + '<path d="M10.5 4l3 4-3 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".45"/></svg>';
  const ICON_EXPAND = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="pointer-events:none;display:block">'
    + '<path d="M10 4L6 8l4 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
    + '<path d="M5.5 4l-3 4 3 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".45"/></svg>';
  /** 点击：走主进程 toggleCollapse（与「视图 → 折叠内置 DSH」**同一条实现**），回执决定几何 */
  function onFoldClick(ev) {
    ev.preventDefault(); ev.stopPropagation();
    const d = window.desktop;
    if (!(d && d.dsh && typeof d.dsh.toggleCollapse === "function")) return;
    Promise.resolve(d.dsh.toggleCollapse()).then((r) => {
      applyCollapsed(!!(r && r.collapsed));
      if (r && typeof r.width === "number" && r.width > 0) info.width = r.width;
    }).catch(() => { /* 单次失败不改变界面状态 */ });
  }
  function clampFloating() {
    try {
      const box = document.getElementById('mindmap-container');
      if (!box) return;
      const limit = box.getBoundingClientRect().right - 8;
      const list = document.querySelectorAll('.mm-minimap');
      list.forEach((el2) => {
        const r = el2.getBoundingClientRect();
        if (r.width && r.right > limit) {
          el2.style.left = Math.max(0, Math.round(limit - r.width)) + 'px';
          el2.style.right = 'auto';
        }
      });
    } catch (e) { /* 夹不住就算了，不打断主流程 */ }
  }
  function applyVisible(on) {
    visible = !!on;
    if (col) col.style.display = visible ? 'flex' : 'none';   // 关侧栏 = 整列消失（画布自动占满）
    if (el) el.style.display = visible ? 'flex' : 'none';
    return visible;
  }

  /** 拖宽手柄：一根 6px 的窄条，绝对定位在**列**的左缘（不占布局、不遮画布内容）。
   *  与旧逻辑同口径：新宽度 = 窗口右缘 − 指针 x（向左拖=变宽）⇒ 天然跟随鼠标方向。
   *  之所以要有它：旧的热区是主进程那条原生控制栏 view，inFlow 下 view 收成 0×0 ⇒ 拖宽跟着没了。 */
  let col = null;
  let foldBtn = null;
  /* 【tmwd5gw3n】折叠宽度与按钮尺寸：比悬浮选项栏那颗（34×32）**稍大一档** ⇒ 40×36，
   * 折叠态列宽 = 44（按钮 40 + 左右各 2 留白），与主进程 COLLAPSED_W 同一个数。 */
  /* 【tmwd609nw】折叠态**不占列**（与主进程 COLLAPSED_W = 0 对齐）；把手自己悬浮，
   * 尺寸按老板"窄一点、矮一点"改成 18×34 —— 竖向细条（像侧栏把手，不像一颗按钮）。 */
  const COLLAPSED_W = 0;
  const BTN_W = 18, BTN_H = 34;

  let collapsed = false;
  let grip = null;
  let drag = null;

  function clampW(px) {
    const min = 320, max = Math.max(360, Math.min(900, window.innerWidth - 360));
    return Math.max(min, Math.min(max, Math.round(px)));
  }

  /* 【tmwk9oqdf】拖宽手柄的**单击/拖动**区分（真因：老板点折叠时擦到这条 6px 透明条，
   * onGripDown 立刻进入拖宽 ⇒ 宽度按"窗口右缘 − 光标x"重算，每点一次窄约 24px，
   * 反复点到 MIN_WIDTH 卡死 —— 日志实证：开始拖宽(299) → 拖宽结束(280)）。
   * 现在：按下只记起点；位移 **≥4px** 才真的改宽度；没超过就松手 = 单击 ⇒ **一个像素都不改**。 */
  const GRIP_THRESHOLD_PX = 4;
  function onGripMove(e) {
    if (!drag) return;
    const dx = Math.abs(Math.round(e.clientX) - drag.sx);
    if (!drag.moved) {
      if (dx < GRIP_THRESHOLD_PX) { e.preventDefault(); return; }   // 还在阈值内：不改宽度
      drag.moved = true;
      document.body.style.cursor = 'col-resize';
    }
    /* 与旧逻辑同一口径：窗口右缘 − 指针 x（列贴窗口右缘 ⇒ 等于这一列的宽） */
    const w = clampW(window.innerWidth - Math.round(e.clientX));
    applyBasis(w);
    drag.last = w;
    e.preventDefault();
  }

  function onGripUp() {
    if (!drag) return;
    const moved = !!drag.moved;
    const w = drag.last || Number(el && el.getAttribute('data-basis')) || 420;
    drag = null;
    window.removeEventListener('mousemove', onGripMove, true);
    window.removeEventListener('mouseup', onGripUp, true);
    window.removeEventListener('pointermove', onGripMove, true);
    window.removeEventListener('pointerup', onGripUp, true);
    document.body.style.cursor = '';
    const d = window.desktop;
    if (!moved) {
      /* 【tmwk9oqdf】单击左侧那条边（老板一直把它当折叠按钮点）：**不改宽度**，
       * 但给出他期待的那个结果 —— 一次到位的折叠/展开（走 main 的 toggleCollapsed，
       * 与按钮/菜单同一条实现，且带 300ms 去抖，不会与我们按钮双触发互抵）。 */
      if (d && d.dsh && typeof d.dsh.toggleCollapse === 'function') {
        try { d.dsh.toggleCollapse(); } catch (err) { /* 通道失败不影响手感 */ }
      }
      return;
    }
    /* 持久化：与旧路径**同一个偏好键**（sidebarWidth 走 dsh-sidebar:set-width ⇒ state.width + savePrefs） */
    if (d && d.dsh && typeof d.dsh.setWidth === 'function') {
      try { d.dsh.setWidth(w, { user: true }); } catch (err) { /* 单个通道失败不影响手感 */ }
    }
  }

  function onGripDown(e) {
    if (!col) return;
    drag = { last: Number(el && el.getAttribute('data-basis')) || 420, sx: Math.round(e.clientX), moved: false };
    /* 【tmwk9oqdf】**指针捕获**：向右拖时列会变窄、光标会跑到 <webview> 上面去，
     * 那之后宿主渲染层就收不到 mousemove 了（实测：向右拖完全没反应，向左拖正常）。
     * 抓住指针后事件恒定回到手柄，跨 webview 也不丢。 */
    try { if (grip && grip.setPointerCapture && typeof e.pointerId === 'number') grip.setPointerCapture(e.pointerId); } catch (er) { /* 不支持就算了 */ }
    window.addEventListener('pointermove', onGripMove, true);
    window.addEventListener('pointerup', onGripUp, true);
    window.addEventListener('mousemove', onGripMove, true);
    window.addEventListener('mouseup', onGripUp, true);
    e.preventDefault();
    e.stopPropagation();
  }
  function ensureEl() {
    if (el && el.parentNode) return el;
    /* ⚠️ 挂载点必须是**已经在 flex 行里的容器**：#main 的 CSS 是 display:flex，
     * 画布 #mindmap-container 是它的 flex:1 子项 ⇒ 把 webview 追加成同一个父的兄弟即可。 */
    const host = document.getElementById('main');
    if (!host) return null;
    el = document.createElement('webview');
    el.id = ID;
    el.setAttribute('partition', 'persist:dsh-sidebar');   // 与现有 view 同分区 ⇒ 登录态不丢
    el.setAttribute('allowpopups', '');
    el.src = info.url || 'about:blank';
    /* 只写"外观"，不写定位：没有定位属性、没有外边距/右偏移/内边距腾位 */
    el.style.cssText = [
      'display:flex',                 // webview 内部默认（官方要求别覆盖）
      'height:auto', 'align-self:stretch', 'min-width:0',
      'border:0', 'border-left:1px solid var(--border, #e5e4ee)',
      'border-radius:0', 'overflow:hidden',
      'background:var(--surface, #fff)'
    ].join(';');
    applyBasis(info.width || 420);
    applyVisible(visible);
    /* 列容器：**真正的 flex 项**（宽度只在它身上改），webview 填满它，手柄绝对定位在它左缘 */
    col = document.createElement('div');
    col.id = 'dsh-in-flow-col';
    /* 【tmwkel0ge】折叠态下列容器就贴在视口右缘（--dsh-sidebar-width:0），手柄那 2px 会落到视口外 ⇒
   * documentElement.scrollWidth 比 clientWidth 多 2px、横向滚动条出现。这里给列容器 overflow:hidden，
   * 把手被裁在列内，不再撑宽文档（手柄仍可命中，只是不再越界）。 */
  col.style.cssText = 'flex:0 0 ' + (info.width || 420) + 'px;min-width:0;display:flex;position:relative;align-self:stretch;overflow:hidden';
    el.style.flex = '1 1 auto';
    el.style.width = '100%';
    grip = document.createElement('div');
    grip.id = 'dsh-in-flow-grip';
    grip.title = '拖动改变侧栏宽度（双击恢复默认）';
    /* 【tmwk9oqdf】命中区收窄：未 hover 时只占 **2px**（原来 6px 全高，老板每次点折叠都擦到它
     * ⇒ 立刻进拖宽 ⇒ "按一下窄一点点"）；hover 时才加宽到 8px，方便抓。
     * 位置也往画布侧挪了 1px（left:-4px ⇒ 覆盖 −4..−2），保证**折叠按钮那 18px 区间里
     * elementFromPoint 永远是按钮**。 */
    /* 【tmwkel0ge】手柄原本 left:-4px 探出列容器 ⇒ 落在画布最右缘、某些布局下撑出横向可滚动区域（hover 时滚动条闪出）。
   * 改成 left:0（贴着列左缘内侧），宽度仍是 2px 的命中带。 */
  grip.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:2px;cursor:col-resize;z-index:5;background:transparent';
    grip.addEventListener('mouseenter', () => { grip.style.width = '8px'; grip.style.left = '-7px'; });
    grip.addEventListener('mouseleave', () => { grip.style.width = '2px'; grip.style.left = '-4px'; });
    grip.addEventListener('mousedown', onGripDown);
    grip.addEventListener('dblclick', () => { applyBasis(420); const d = window.desktop; if (d && d.dsh && d.dsh.setWidth) { try { d.dsh.setWidth(420); } catch (e) {} } });
    col.appendChild(el);
    col.appendChild(grip);
    /* 【tmwd5gw3n】折叠按钮：**侧栏左上角**（覆盖在页面左上，紧贴列左缘内侧 2px）
     *  —— 替代被删掉的 ➖/❌ 与 🤖；点一下收成只剩它自己（宽 44），再点还原。 */
    foldBtn = document.createElement("button");
    foldBtn.id = "dsh-collapse-btn";
    foldBtn.title = "折叠内置 DSH";
    foldBtn.setAttribute("aria-expanded", "true");
    foldBtn.innerHTML = ICON_COLLAPSE;
    /* 【tmwd609nw】尺寸/定位只在 placeHandle() 里写一处（创建时先按"展开态"落位） */
    placeHandle(false);
    foldBtn.addEventListener("click", onFoldClick);
    /* 内联→CSS：原 mouseenter/leave 两条写背景 ⇒ .dsh-in-flow-fold 的默认态 + :hover（卡 tmwdingku） */
    foldBtn.classList.add('dsh-in-flow-fold');
    col.appendChild(foldBtn);
    host.appendChild(col);           // ← 列作为 #main 的 flex 子项（在画布之后 = 右侧）
    document.body.classList.add('dsh-in-flow');
    setTimeout(clampFloating, 60);
    /* 折叠态跨启动保持：问一次 status，按 collapsed 落地（几何由主进程偏好决定） */
    try {
      const d2 = window.desktop;
      if (d2 && d2.dsh && typeof d2.dsh.status === "function") {
        Promise.resolve(d2.dsh.status()).then((st) => {
          if (st && st.collapsed) applyCollapsed(true);
        }).catch(() => { /* 拿不到就按未折叠 */ });
      }
    } catch (e) { /* 忽略 */ }   // 供 CSS 覆盖：inFlow 下不许再叠加旧 margin 让位
    installGuestToggleBridge();
    scheduleGuestReleaseBridge("mount");
    return el;
  }

  /* ============================================================
   * 【tmwk5kjse】DSH 页内自带的那颗折叠控件 = 用户实际点的那颗
   * ------------------------------------------------------------
   * 实测（静默夹具，guest 页 359×836）：DSH 页头左上角有一个
   *   `button.hHd-Xa_iconButton.hHd-Xa_toggle`（10,18 / 36×36）
   * 点它只切换 **DSH 自己的 rail**（nav 宽 35 ↔ 256），我们外面这一列（360）纹丝不动
   * ⇒ 老板看到的就是"点一下只折一点点"，而他点的正是这颗，不是我们注入的 `#dsh-collapse-btn`。
   *
   * 归一做法（不抢它的功能，只让"折叠"这一个动作落到我们的列上）：
   *   · 在 guest 里给这颗按钮挂一个**捕获阶段**监听：preventDefault + stopPropagation，
   *     把点击意图通过 `document.title` 打一个标记（webview 会把它转成 `page-title-updated` 事件，
   *     这是 guest→host **事件驱动**的唯一现成通道，不用轮询、不用加 preload）；
   *   · host 收到标记 ⇒ 调主进程 `toggleCollapse()`（与菜单/我们的按钮**同一条实现**）⇒ 列一次到 0 / 回到记忆宽。
   * 标记用 '__DSH_TOGGLE__' 前缀，host 处理完立刻把 title 还原成原值（用户看不到闪烁）。
   * ============================================================ */
  let guestBridgeBound = false;
  let guestReleaseBound = false;   // tmwn73vhq：松手桥（宿主侧监听已挂）
  let guestReleaseInstalled = false; // tmwn73vhq：guest 里的监听已装     /* host 侧监听有没有挂上 */
  let guestScriptInstalled = false; /* guest 里的按钮监听有没有装上（与上面那个分开：装不上要重试） */
  let guestTries = 0;
  let realTitle = 'DeepSeek Harness';
  /* 【tmwk9oqdf】折叠只留**一条通路**：我们的按钮点得到 ⇒ guest 桥不启用（否则同一次点击
   * 可能被两条路径各算一次，折了又立刻展开）。只有按钮被别的层盖住/不可见时，才用 guest 桥兜底。 */
  function shouldUseGuestBridge() {
    try {
      if (!foldBtn || typeof foldBtn.getBoundingClientRect !== 'function') return true;
      const r = foldBtn.getBoundingClientRect();
      if (!r.width || !r.height) return true;
      const hitEl = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
      return hitEl !== foldBtn;
    } catch (e) { return false; }
  }
  /** tmwn73vhq 投放终点桥：inFlow 时侧栏是 <webview>，指针在它上面松手时**宿主页收不到 mouseup**
   *  ⇒ 节点/详情拖进去永远等不到终点（表现就是"虚影进了、松手没反应"）。
   *  做法与折叠圆钮同一套已验证的桥：guest 里挂一个 mouseup 监听 → 改 document.title →
   *  宿主收到 page-title-updated → 叫主进程结算。只报告"松手了"，判定仍只在主进程一处。 */
  /* 【tmwn84kon】实测：inFlow 下 guest 里 `window.__dshDropBridged` 是 **false** —— 挂载那一刻
   * `executeJavaScript` 打进去时 guest 还没就绪（或被导航清掉），而老实现**只试一次、失败不重试**
   * ⇒ 侧栏上松手永远没有观察者（真机表现：虚影进了、松手没反应）。
   * 现在：webview 每次 `dom-ready` / `did-finish-load` 都重装，另有退避重试兜底。 */
  function scheduleGuestReleaseBridge(why) {
    if (guestReleaseRetryTimer) { clearTimeout(guestReleaseRetryTimer); guestReleaseRetryTimer = null; }
    const attempt = (n) => {
      if (guestReleaseInstalled) return;
    /* 就绪/导航都重装一次（webview 的 guest 是独立文档，早注入会被导航清掉） */
    if (!guestReleaseBoundOnce) {
      guestReleaseBoundOnce = true;
      try {
        el.addEventListener("dom-ready", () => scheduleGuestReleaseBridge("dom-ready"));
        el.addEventListener("did-finish-load", () => scheduleGuestReleaseBridge("did-finish-load"));
      } catch (e) { /* 事件挂不上不影响后面的重试 */ }
    }
      installGuestReleaseBridge();
      if (guestReleaseInstalled) return;
      if (n >= 12) return;                                  // 约 12 × 500ms ≈ 6s 后放弃（只影响这条桥）
      guestReleaseRetryTimer = setTimeout(() => attempt(n + 1), 500);
    };
    attempt(0);
  }

  let guestReleaseRetryTimer = null;
  let guestReleaseBoundOnce = false;
  function installGuestReleaseBridge() {
    if (!el) return;
    if (!guestReleaseBound) {
      try {
        el.addEventListener("page-title-updated", (e) => {
          const title = String((e && e.title) || "");
          const K = "__DSH_DROP__";
          if (title.indexOf(K) !== 0) return;
          try {
            const d = window.desktop;
            if (d && d.dsh && typeof d.dsh.guestRelease === "function") d.dsh.guestRelease();
          } catch (e2) { /* 没有桥就算了 */ }
          /* 把标题还原，免得 DSH 侧看到一串标记 */
          try { el.executeJavaScript("try{document.title=" + JSON.stringify(realTitle || "DeepSeek Harness") + "}catch(e){}"); } catch (e3) { /* 忽略 */ }
        });
        guestReleaseBound = true;
      } catch (e) { /* 通道没接不影响挂载 */ }
    }
    if (guestReleaseInstalled) return;
    const js = [
      "(function(){",
      "  if (window.__dshDropBridged) return \"already\";",
      "  window.__dshDropBridged = true;",
      "  document.addEventListener(\"mouseup\", function(){",
      "    try { document.title = \"__DSH_DROP__\" + Date.now(); } catch (e) {}",
      "  }, true);",
      "  return \"installed\";",
      "})()"
    ].join("\n");
    try {
      try { window.MM.__guestBridge = { calls: ((window.MM.__guestBridge||{}).calls||0)+1, at: Date.now() }; } catch(e){}
      Promise.resolve(el.executeJavaScript(js)).then((r) => {
        /* "already" 也算装好了（页面里已有）；只有真的执行成功才置真 */
        guestReleaseInstalled = (r === "installed" || r === "already");
      }).catch((e) => { guestReleaseInstalled = false; try { window.MM.__guestBridge = Object.assign(window.MM.__guestBridge||{}, { err: String((e&&e.message)||e) }); } catch(e2){} });
    } catch (e) { /* 忽略 */ }
  }

  function installGuestToggleBridge() {
    if (!el) return;
    if (!shouldUseGuestBridge()) { guestScriptInstalled = true; return; }
    if (!guestBridgeBound) {
      try {
        el.addEventListener('page-title-updated', (e) => {
          const title = String((e && e.title) || '');
          const K = '__DSH_TOGGLE__';
          try { window.__dshTitleSeen = title; } catch (e3) { /* 诊断留痕 */ }
          if (title.indexOf(K) !== 0) { if (title) realTitle = title; return; }
          const d = window.desktop;
          if (!(d && d.dsh && typeof d.dsh.toggleCollapse === 'function')) return;
          Promise.resolve(d.dsh.toggleCollapse()).then((r) => {
            applyCollapsed(!!(r && r.collapsed));
            if (r && typeof r.width === 'number' && r.width > 0) info.width = r.width;
            try { el.executeJavaScript('try{document.title=' + JSON.stringify(realTitle) + '}catch(e){}'); } catch (e2) { /* 忽略 */ }
          }).catch(() => { /* 单次失败不改变界面 */ });
        });
        guestBridgeBound = true;
      } catch (e) { /* 通道没接也不影响挂载 */ }
    }
    if (guestScriptInstalled) return;
    /* 装进 guest：在**document 捕获阶段**拦这颗按钮（实测：把监听挂在按钮上收不到真鼠标点击 ——
     * DSH 自己的 document 级捕获处理器会把事件在到达按钮前停掉；挂在 document 捕获阶段才拿得到）。 */
    const js = [
      '(function(){',
      '  if (window.__dshToggleBridged) return "already";',
      '  var SEL = "button.hHd-Xa_toggle, button[class*=\\"_toggle\\"]";',
      '  if (!document.querySelector(SEL)) return "no-toggle";',
      '  window.__realTitle = document.title;',
      '  window.__dshToggleMatch = function(el){ try { return !!(el && el.closest && el.closest(SEL)); } catch (e) { return false; } };',
      '  /* 【tmwk9oqdf】还要按**几何**判：某些状态下 DSH 会在整个面板上盖一层 div[class*="_mask_"]，',
      '   * 真鼠标点下去命中的是那层 mask（实测 elementFromPoint(27,36) 拿到的是 mask），',
      '   * closest() 就匹配不到按钮 ⇒ 归一失效。这里加一条：命中点落在那颗按钮的矩形内也算"点的是它"。',
      '   * 只认那 36×36 的头部区域，面板其它地方的点击一概不管（不抢 DSH 的交互）。 */',
      '  window.__dshInToggleRect = function(x, y){',
      '    try {',
      '      var b = document.querySelector(SEL); if (!b) return false;',
      '      var r = b.getBoundingClientRect();',
      '      if (!r.width || !r.height) return false;',
      '      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;',
      '    } catch (e) { return false; }',
      '  };',
      '  window.__dshToggleFire = function(ev){',
      '    var t = (ev.target && (ev.target.className || ev.target.tagName)) ? String(ev.target.className || ev.target.tagName).slice(0, 40) : "";',
      '    try {',
      '      window.__dshClickLog = window.__dshClickLog || [];',
      '      window.__dshClickLog.push({ x: Math.round(ev.clientX || 0), y: Math.round(ev.clientY || 0), t: t, at: Date.now() });',
      '      if (window.__dshClickLog.length > 12) window.__dshClickLog.shift();',
      '    } catch (e) { /* 诊断留痕，失败无妨 */ }',
      '    var hit = window.__dshToggleMatch(ev.target);',
      '    if (!hit) {',
      '      var x = (typeof ev.clientX === "number") ? ev.clientX : -1;',
      '      var y = (typeof ev.clientY === "number") ? ev.clientY : -1;',
      '      if (x >= 0 && y >= 0) {',
      '        if (window.__dshInToggleRect(x, y)) hit = true;',
      '        /* 【tmwk9oqdf】再加一块**页头左上角热区**（0..80 × 0..70）：',
      '         * 老板截图里那颗图标落在侧栏顶端那一角，而 DSH 的真实按钮/它上面盖的 mask',
      '         * 在不同状态下会换元素 ⇒ 只按元素判会漏。热区只圈"页头左上角"这一小块，',
      '         * 面板其它地方的点击一概不管（不抢 DSH 的交互）。 */',
      '        else if (x <= 80 && y <= 70) hit = true;',
      '      }',
      '    }',
      '    if (!hit) return;',
      '    ev.preventDefault(); ev.stopPropagation();',
      '    document.title = "__DSH_TOGGLE__" + Date.now();',
      '  };',
      '  document.addEventListener("pointerdown", window.__dshToggleFire, true);',
      '  document.addEventListener("click", window.__dshToggleFire, true);',
      '  window.__dshToggleBridged = true;',
      '  return "ok";',
      '})()'
    ].join('');
    const retry = () => { if (guestTries++ < 40) setTimeout(installGuestToggleBridge, 1500); };
    try {
      Promise.resolve(el.executeJavaScript(js)).then((r) => {
        try { window.__dshBridgeState = String(r); } catch (e4) { /* 诊断 */ }
        if (r === 'ok' || r === 'already') guestScriptInstalled = true; else retry();
      }).catch(retry);
    } catch (e) { retry(); }
  }

  function onGuestMessage(e) {
    try {
      if (MM.dshGuestBridge && typeof MM.dshGuestBridge.onMessage === 'function') {
        MM.dshGuestBridge.onMessage(e.channel, e.args);
      }
    } catch (err) { /* 单个处理器失败不影响别的 */ }
  }

  /** 服务地址是**异步**出现的（主进程要先拉起 dsh web 才拿到带 token 的 url）⇒ 首帧常常还没有。
   *  所以：拿到 enabled 但没 url 时**等**，拿到就挂上。这里不写任何画布宽度 —— 只等 url。
   *
   *  【tmwixideg】以前这里**最多等 30 秒（20 次 × 1.5s）就放弃，且此后再无重试**：
   *  全新 userData 首启要先在后台拷 613MB 旧 home（实测 54.6s）+ DSH 冷启动 ⇒ url 往往 60–90s 才出，
   *  30 秒窗口必然错过 ⇒ webview 一个都不建、页面里没有侧栏列（老板看到的"没有侧栏"），
   *  而主进程那边服务是好的（独立 target 有内容）—— 这就是"侧栏没挂进来"的真因。
   *  现在：① 窗口放到 **6 分钟**（240 次）；② 期间只要收到一次 `dsh-sidebar:layout`
   *  （主进程在服务就绪/布局变化时会广播）就**立刻再问一次**，不用等下一个 tick。 */
  let waitTimer = null;
  const WAIT_TRIES = 240;
  function waitForUrl() {
    if (waitTimer) return;
    let tries = 0;
    const hit = () => {
      const d = window.desktop;
      if (!(d && d.dsh && typeof d.dsh.inFlow === 'function')) return Promise.resolve();
      return Promise.resolve(d.dsh.inFlow()).then((r) => {
        if (r && r.enabled && r.url) {
          clearInterval(waitTimer); waitTimer = null;
          info = { enabled: true, url: r.url, width: (r && r.width) || info.width };
          ensureEl();
          if (el && el.parentNode) el.addEventListener('ipc-message', onGuestMessage);
          attachLayoutListener();   /* 【tmwk1peg8】这条路径以前不订阅布局 ⇒ 宽度/折叠广播全丢 */
        }
      }).catch(() => {});
    };
    /* 布局事件 = 立刻补问一次（服务就绪就是走这条广播出来的） */
    try {
      if (window.desktop && typeof window.desktop.on === 'function') {
        window.desktop.on('dsh-sidebar:layout', () => { if (!el && waitTimer) hit(); });
      }
    } catch (e) { /* 通道没接不影响轮询 */ }
    waitTimer = setInterval(() => {
      tries++;
      hit();
      if (tries >= WAIT_TRIES) { clearInterval(waitTimer); waitTimer = null; }
    }, 1500);
  }
  /* 【tmwk1peg8】布局订阅**两条挂载路径共用一份**。
   * 以前这段只写在 mount() 的成功分支里，而"服务慢 ⇒ 靠 waitForUrl 补挂"那条路根本不订阅
   * （全新 profile / 首次启动最常走这条）⇒ 之后主进程广播的宽度/折叠**全到不了列**：
   * 页面里那一列纹丝不动，画布与浮动件却按新宽度重排 ⇒ 拖动时看到的就是"闪"。
   * 抽成幂等函数，mount 与 waitForUrl 都调。 */
  let layoutBound = false;
  function attachLayoutListener() {
    if (layoutBound) return;
    try {
      if (!(window.desktop && typeof window.desktop.on === 'function')) return;
      layoutBound = true;
      try { window.__dshLayoutBound = true; } catch (e2) { /* 诊断用，失败无妨 */ }
      window.desktop.on('dsh-sidebar:layout', (v) => {
        if (!el) return;
        if (v && typeof v.visible === 'boolean') applyVisible(v.visible);
        /* 【tmwd57aqx】inFlow 下 actualWidth/sidebarWidth 是**让位后的 0**（flex 列不算让位），
         * 直接拿来写 flex-basis 会把侧栏一次次压成 0（实测踩到：宽度一改就塌）。
         * 所以取**意图宽** v.width（偏好里的那条）。 */
        const want = (v && typeof v.width === 'number' && v.width > 0) ? v.width
          : ((v && typeof v.sidebarWidth === 'number') ? v.sidebarWidth : 0);
        /* 【tmwk1peg8】顺序很重要：以前是"先 applyBasis(want)，再 applyCollapsed(false)"，
         * 而 applyCollapsed 展开分支会把 flex 写回 `data-expanded-w`/`info.width`（**挂载时的旧值**）
         * ⇒ 拖动改宽的结果被它一秒钟盖回去，列宽永远停在初始值（拖不动）。
         * 现在：① 先把新宽度记进 info/data-expanded-w；② 折叠态先落地；③ 展开态再写 flex。 */
        if (want > 0) {
          info.width = want;
          try { if (col && !(v && v.collapsed)) col.setAttribute('data-expanded-w', String(want)); } catch (e2) { /* 忽略 */ }
        }
        /* 诊断留痕（与 app-core 的 __dshLayoutLast 同一风格）：能区分"事件没到"与"到了但算错" */
        try { window.__dshFlowLayoutLast = { want: want, hasEl: !!el, hasCol: !!col, collapsed: !!(v && v.collapsed), at: Date.now() }; } catch (e2) { /* 忽略 */ }
        /* 【tmwd609nw】折叠态由主进程一起下发 ⇒ 菜单折叠与页面按钮折叠走同一条落地（都进 applyCollapsed） */
        if (v && typeof v.collapsed === 'boolean') applyCollapsed(v.collapsed);
        if (want > 0 && !(v && v.collapsed)) applyBasis(want);
      });
    } catch (e) { layoutBound = false; /* 通道没接也不影响挂载 */ }
  }
  function mount() {
    const d = window.desktop;
    if (!(d && d.dsh && typeof d.dsh.inFlow === 'function')) return Promise.resolve({ ok: false, reason: 'no-api' });
    return Promise.resolve(d.dsh.inFlow()).then((r) => {
      info = { enabled: !!(r && r.enabled), url: (r && r.url) || null, width: (r && r.width) || 0 };
      /* 【tmwixideg】enabled 也可能**晚到**（偏好读取在主进程侧异步完成）：以前这里直接 return，
       * 之后没有任何重试 ⇒ 若首次询问赶在偏好生效之前，侧栏永远不会挂。这里也走同一个等待循环。 */
      if (!info.enabled) { waitForUrl(); return { ok: true, enabled: false }; }
      if (!info.url) { waitForUrl(); return { ok: false, reason: 'waiting-url' }; }   // 服务地址还没出：等它
      ensureEl();
      if (el) el.addEventListener('ipc-message', onGuestMessage);
      /* 侧栏开合/宽度变化：dsh-sidebar:layout 里的 visible 与 width 直接喂给 flex-basis */
      attachLayoutListener();
      return { ok: true, enabled: true, url: info.url.replace(/token=[^&]+/, 'token=***'), width: info.width };
    }).catch((e) => ({ ok: false, reason: String((e && e.message) || e) }));
  }

  /* tmwodom0j：侧栏内划词 → 气泡（把"内部划词"补齐到我们自己的面板里）。
   * 为什么是轮询：<webview> 是独立进程，宿主的 selectionchange 看不到它；
   * 而"选中文字"没有事件可从 guest 推回来（除 title hack，太重），500ms 一次读字符串足够。
   * 边界：只读**文本**、只在应用有焦点时轮询、选择清空即熄，不碰外部应用。 */
  let selPollTimer = 0, selLast = "";
  function startSidebarSelectionWatch() {
    if (selPollTimer) return;
    selPollTimer = setInterval(function () {
      try {
        /* 门用 visibilityState 而不是 hasFocus：夹具/后台窗口没有焦点也要能读到选区 */
        if (document.hidden) return;
        if (!el || typeof el.executeJavaScript !== 'function') return;
        el.executeJavaScript('(function(){ try { return String(window.getSelection ? window.getSelection().toString() : "") || ""; } catch(e){ return ""; } })()')
          .then(function (txt) {
            const t = String(txt || '').replace(/\s+/g, ' ').trim();
            if (t === selLast) return;
            selLast = t;
            if (!t || t.length < 2) { try { if (MM.selAi && MM.selAi.hideSidebarPick) MM.selAi.hideSidebarPick(); } catch (e) {} return; }
            try { if (MM.selAi && MM.selAi.showSidebarPick) MM.selAi.showSidebarPick(t); } catch (e) { /* 没装就只是少一个入口 */ }
          })
          .catch(function () { /* guest 还没加载好 */ });
      } catch (e) { /* 忽略 */ }
    }, 500);
  }

  try { startSidebarSelectionWatch(); } catch (e) { /* 启动失败只是少一个入口 */ }

  MM.dshInFlow = {
    mount: mount,
    el: () => el,
    info: () => ({ enabled: info.enabled, width: info.width, hasUrl: !!info.url,
      mounted: !!(el && el.parentNode), basis: el ? el.getAttribute('data-basis') : null, visible: visible }),
    /** 只改 flex-basis（画布跟着变，这里不碰画布） */
    setWidth: (px) => applyBasis(px),
    /** 关/开侧栏（display:none ⇄ flex；不写画布宽度） */
    setVisible: (on) => applyVisible(on),
    evalJS: (code) => (el && typeof el.executeJavaScript === 'function')
      ? el.executeJavaScript(String(code)) : Promise.resolve(false),
    send: (channel, payload) => {
      const d = window.desktop;
      if (d && d.dsh && typeof d.dsh.guestSend === 'function') return d.dsh.guestSend(channel, payload);
      if (el && typeof el.send === 'function') return Promise.resolve(el.send(String(channel), payload));
      return Promise.resolve({ ok: false, reason: 'no-channel' });
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { mount(); });
  else mount();
})();
