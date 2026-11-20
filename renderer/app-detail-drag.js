/* ============================================================
 * AI MindMap — 浮动详情框：拖动 / 改大小 / 悬停提示（app-detail-drag.js）
 * ------------------------------------------------------------
 * 拆分自 renderer/app.js（拆分前所有函数同处一个 IIFE 闭包）。
 * 职责：
 *   1) 改大小：四边/四角把手（startFdResize / applyFdResize，最小尺寸约束）
 *   2) 拖动结束处理：拖出窗口即就地钉住并自动上小锁（fdEndDrag / fdEndResize）
 *   3) 全局拖动接线 bindFdGlobalDrag（全局只绑一次；鼠标移出窗口用 mouseout 兜底）
 *   4) 图片悬停提示 showFdImgTip / moveFdImgTip / hideFdImgTip
 * 边界（本文件不负责）：
 *   · 框池与定位算法 → app-detail.js；框内容渲染 → app-detail-content.js
 * 共享可变槽位 fdDrag / fdResize 定义在 app-core.js（同名全局槽位，
 * 因此函数体里的裸名读写与拆分前完全一致）。
 * 所有搬迁的函数体与拆分前逐字相同；本文件只新增顶部转发声明与 MM.x 导出行。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  const $ = MM.$;
  const FD_LOCK = MM.FD_LOCK;
  const FD_MIN_W = 200, FD_MIN_H = 120; // 改大小的最小尺寸（布局 px）

  /* —— 改大小：四边/四角拖动（与 Windows 窗口一致的交互） —— */
  function startFdResize(box, dir, e) {
    const el = box.el;
    fdResize = {
      box, dir, S: fdZoom() || 1,
      x: e.clientX, y: e.clientY,
      l: (function(){
        /* tmwnfbzff-safe：起拖坐标必须是**有限数**；否则第一帧会甩出去再纠回来（= 横跳） */
        const v = parseFloat(el.style.left);
        if (Number.isFinite(v)) return v;
        const r = el.getBoundingClientRect();
        const __panel = document.getElementById('mindmap-container');
        const host = __panel ? __panel.getBoundingClientRect() : { left: 0, top: 0 };   /* 与 style.left 同一原点 */
        return Math.round(r.left - host.left);
      })(), t: (function(){
        const v = parseFloat(el.style.top);
        if (Number.isFinite(v)) return v;
        const r = el.getBoundingClientRect();
        const __panel = document.getElementById('mindmap-container');
        const host = __panel ? __panel.getBoundingClientRect() : { left: 0, top: 0 };   /* 与 style.left 同一原点 */
        return Math.round(r.top - host.top);
      })(),
      w: el.offsetWidth, h: el.offsetHeight
    };
    el.style.maxWidth = 'none';   // 解除初始尺寸上限，允许自由改大小
    el.style.maxHeight = 'none';
    /* 【2026-11-05】人一动手改大小 ⇒ 这个框从此**不再**自动宽度（`app-detail-content.js` 的
     * `fitFdWidth` 读这个标记）。为什么是"整框一次"而不是"改到哪一侧就锁哪一侧"：
     * 宽度自适应是**默认表现**，人手改过就是人的显式意图 ⇒ 两者只能有一个说了算，人手优先。 */
    if (el.dataset) el.dataset.fdAutoOff = '1';
    el.classList.add('resizing');
    bringFdBoxToFront(box);
  }

  function applyFdResize(e) {
    const r = fdResize;
    const el = r.box.el;
    const S = r.S;
    const dx = (e.clientX - r.x) / S, dy = (e.clientY - r.y) / S;
    let l = r.l, t = r.t, w = r.w, h = r.h;
    if (r.dir.indexOf('e') >= 0) w = r.w + dx;
    if (r.dir.indexOf('w') >= 0) { w = r.w - dx; l = r.l + dx; }
    if (r.dir.indexOf('s') >= 0) h = r.h + dy;
    if (r.dir.indexOf('n') >= 0) { h = r.h - dy; t = r.t + dy; }
    if (w < FD_MIN_W) { if (r.dir.indexOf('w') >= 0) l = r.l + (r.w - FD_MIN_W); w = FD_MIN_W; }
    if (h < FD_MIN_H) { if (r.dir.indexOf('n') >= 0) t = r.t + (r.h - FD_MIN_H); h = FD_MIN_H; }
    // 允许超出导图容器（可只显示一部分），但不超出软件窗口
    const container = document.getElementById('mindmap-container');
    if (container) {
      const cr = container.getBoundingClientRect();
      const minL = -cr.left, maxL = (MM.pageWidth ? MM.pageWidth() : window.innerWidth) - cr.left - w * S;   /* 【tmwd4q4ar】拖拽右界按可用宽 */
      const minT = -cr.top, maxT = window.innerHeight - cr.top - h * S;
      l = Math.max(minL, Math.min(l, Math.max(minL, maxL)));
      t = Math.max(minT, Math.min(t, Math.max(minT, maxT)));
    }
    el.style.left = Math.round(l) + 'px';
    el.style.top = Math.round(t) + 'px';
    el.style.width = Math.round(w) + 'px';
    el.style.height = Math.round(h) + 'px';
  }

  /** 结束拖动：自动上小锁（原本是大锁的保持大锁），并刷新锚点 */
  function fdEndDrag() {
    if (!fdDrag) return;
    const box = fdDrag.box;
    box.el.classList.remove('dragging');
    fdDrag = null;
    // 拖动即自动上小锁
    if (box.lock === FD_LOCK.FOLLOW) {
      box.lock = FD_LOCK.MAP;
      updateFdBoxButtons(box);
      setStatus('详情框：已自动上小锁（锁定到导图位置）');
    }
    if (box.lock === FD_LOCK.MAP) box.anchor = fdComputeAnchor(box);
    positionFdBox(box);
  }

  /** 结束改大小：若为小锁则刷新锚点 */
  function fdEndResize() {
    if (!fdResize) return;
    const box = fdResize.box;
    fdResize = null;
    box.el.classList.remove('resizing');
    if (box.lock === FD_LOCK.MAP) box.anchor = fdComputeAnchor(box);
    positionFdBox(box);
  }

  /* ================= 拖浮框到侧栏（2026-11-05） =================
   * 手势：按住浮框**标题行**拖到右侧 DSH 侧栏上松手 ⇒ 把这块浮框的内容送进侧栏输入框
   *   （节点详情 ⇒ 那个节点；关联笔记 ⇒ 那条关联），**并且框回到拖拽前的位置**（投喂 ≠ 移动，
   *   与"把节点拖到侧栏"同一条规格），最后把画布鼠标状态复位（虚线框 0 / 光标默认 / 手势标志清）。
   *
   * 为什么借"选区拖拽"那条通道（`desktop.dsh.selDragStart` / `selDragEnd`）：
   *   侧栏是主进程的原生 WebContentsView，指针进它之后渲染层**收不到 mouseup/mousemove** ⇒
   *   "在哪松的手"只有主进程知道。那条通道已经带着 40ms 轮询 + 终点判定（`src/drop-target.js`）
   *   + 侧栏页 mouseup 上报 ⇒ **不新开第二套**。
   * 拖的是什么：用一个**合成 id**（`fdbox:node:<id>` / `fdbox:assoc:<id>`）上报；主进程不需要认识它，
   *   只把"在这批 id 上松手了 / 没松手"回执回来。渲染层见到带前缀的 id ⇒ 走 `fdDropFromSidebarIds`
   *   （**不许**进 `sendNodesToSidebar`：那不是节点 id）。
   * 两个终点都要能收：① 页面内松手 ⇒ `selDragEnd` 回执（本文件问）；② 松在原生侧栏上 ⇒ 主进程
   *   `dsh-sidebar:sel-drop`（`renderer/app-view.js` 收到后**先问本文件**）。两条路都只投一次（`fed` 闸）。 */
  /* 【tmwc913b9】拖详情框进侧栏时，虚影要**和详情框一样大**（原来 look=null ⇒ 主进程用兜底 240×40，
   *  进侧栏后看起来只剩「一小块」）。这里把详情框的**视觉矩形 + computed style 白名单**打包成 look，
   *  与选区拖拽（renderer/app-view.js 的 selDragLook）同一套形状：{w,h,cards:[{x,y,w,h,text,css}]}。
   *  ⚠️ 白名单与主进程 GHOST_STYLE_KEYS 同一份内容（主进程仍会再过滤一次）。 */
  const FD_LOOK_CSS_KEYS = [
    'backgroundColor', 'color', 'borderColor', 'borderWidth', 'borderStyle', 'borderRadius',
    'boxShadow', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing',
    'textAlign', 'textShadow', 'padding', 'whiteSpace', 'wordBreak', 'boxSizing'
  ];

  /** 详情框这一拖的虚影外观：尺寸取**视觉矩形**（含画布缩放后的真实大小）。null = 读不出来 ⇒ 主进程用兜底。 */
  function fdDragLook(box) {
    const el = box && box.el;
    if (!el || !el.getBoundingClientRect) return null;
    try {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return null;
      const cs = window.getComputedStyle(el);
      const css = {};
      FD_LOOK_CSS_KEYS.forEach(function (k) {
        const v = cs[k];
        if (v && typeof v === "string") css[k] = v;
      });
      const w = Math.round(r.width), h = Math.round(r.height);
      /* text 传空：虚影要的是"整块框"的形状与尺寸，不是把正文再画一遍（正文会溢出） */
      /* tmwmxjhv8 虚影要跟原框对齐，所以把源矩形在屏幕上的左上角一起带上。 */
      const sx = Math.round((window.screenX || 0) + r.left);
      const sy = Math.round((window.screenY || 0) + r.top);
      return { w: w, h: h, sx: sx, sy: sy, cards: [{ x: 0, y: 0, w: w, h: h, text: "", css: css }] };
    } catch (e) { return null; }
  }

  const FD_DROP_PREFIX = 'fdbox:';
  let fdDropArmed = null;      // { box, l, t, synthetic, fed }
  const fdDropCounts = { armed: 0, feeds: 0, normalEnds: 0, alreadyEnded: 0, feedsBy: { sidebar: 0, page: 0 } };

  /** 起势时调（`renderer/app-detail.js` 的 `createFdBox` 里、`fdDrag` 建好之后）：
   *  记下原位 + 上报起点。没有桌面通道（纯浏览器）⇒ 返回 null：框照旧能拖，只是拖不出去。 */
  function fdDragArm(box, pos) {
    fdDropArmed = null;
    if (!box || !window.desktop || !desktop.dsh || !desktop.dsh.selDragStart) return null;
    const synthetic = FD_DROP_PREFIX + (box.kind === 'assoc'
      ? ('assoc:' + String((box.assoc && box.assoc.id) || ''))
      : ('node:' + String((box.node && box.node.id) || '')));
    fdDropArmed = { box: box, l: Number(pos && pos.l) || 0, t: Number(pos && pos.t) || 0, synthetic: synthetic, fed: false };
    fdDropCounts.armed++;
    try {
      desktop.dsh.selDragStart([synthetic], {
        kind: 'single', count: 1,
        label: (box.kind === 'assoc' ? '关联笔记' : ((box.node && box.node.topic) || '节点详情')),
        toDsh: true, look: fdDragLook(box),
      });
    } catch (e) { /* 没有通道 ⇒ 退化：框照旧能拖（不静默报成功） */ }
    return synthetic;
  }

  /** 投喂一次（调用方负责 `fed` 闸）。节点详情走 `sendNodesToSidebar`、关联笔记走 `sendAssocToSidebar`
   *  —— 两条都已有唯一实现，这里只做**分发**，不重写文本。 */
  /** 【tmwcxz9zj】外部起势：链接长按后调它。
   *  复用**同一套**通道与虚影外观：`fdDropArmed` + `desktop.dsh.selDragStart(ids, {look})`
   *  （look 由 `MM.fdDragLook` 产出，与浮框拖动同源）⇒ 主进程那条 ghost 完全不用改。
   *  `feed()` 在真正落到侧栏时调用一次（由 `fdDropToSidebar` 统一收尾）。
   *  返回 synthetic id（认领用）；没有桌面通道 ⇒ 返回 null（不假装能拖）。 */
  function fdArmSynthetic(synthetic, look, feed, label) {
    fdDropArmed = null;
    if (!synthetic || !window.desktop || !desktop.dsh || !desktop.dsh.selDragStart) return null;
    fdDropArmed = { box: null, l: 0, t: 0, synthetic: String(synthetic), fed: false, feed: feed, label: String(label || '') };
    fdDropCounts.armed++;
    try {
      desktop.dsh.selDragStart([fdDropArmed.synthetic], {
        kind: 'single', count: 1, label: fdDropArmed.label, toDsh: true, look: look || null
      });
    } catch (e) { fdDropArmed = null; return null; }
    return fdDropArmed.synthetic;
  }

  /** 撤销（拖到非侧栏区域松手 / 中途放弃）⇒ 不发，也不留状态。 */
  function fdDisarmSynthetic() {
    const had = !!fdDropArmed;
    fdDropArmed = null;
    return had;
  }

  function fdFeedBox(box) {
    if (!box) return null;
    if (box.kind === 'assoc' && box.assoc && MM.sendAssocToSidebar) return MM.sendAssocToSidebar(box.assoc);
    if (box.node && box.node.id && MM.sendNodesToSidebar) return MM.sendNodesToSidebar([box.node.id]);
    return null;
  }

  /** 这一次拖拽以"投喂"收尾：位置回原位 → 正常收尾（上小锁 / 重锚 / 定位）→ 投喂 → 复位鼠标状态。 */
  function fdDropToSidebar(armed, why) {
    if (!armed || armed.fed) return false;
    armed.fed = true;
    const box = armed.box || null;
    /* 【tmwcxz9zj】链接长按拖动：没有浮框，投喂内容由 armed.feed 现算（不是节点 id） */
    const isExternal = typeof armed.feed === 'function';
    /* 投喂 ≠ 移动：先把框摆回拖拽前（松手瞬间它停在光标下面，不回来的话就像"被吞了"） */
    if (box && box.el && box.el.style) {
      box.el.style.left = Math.round(armed.l) + 'px';
      box.el.style.top = Math.round(armed.t) + 'px';
    }
    if (box && fdDrag && fdDrag.box === box) fdEndDrag();      // 用原位收尾：上锁 / 重锚 / 定位
    fdDropArmed = null;
    const p = isExternal ? armed.feed() : fdFeedBox(box);
    fdDropCounts.feeds++;
    if (why === 'sidebar') fdDropCounts.feedsBy.sidebar++; else fdDropCounts.feedsBy.page++;
    /* tmwn84kon：先等回执再报成功。旧版在投喂 promise 之前就写「已送进侧栏」⇒ 失败也显示成功，
     * 老板看到的「详情正常、节点不行」其实是一个说谎、一个说实话。 */
    const what = ((isExternal ? (armed.label || '链接') : null) || (box && (box.kind === 'assoc' ? '关联笔记' : (box.node && box.node.topic))) || '详情框');
    Promise.resolve(p).then((r) => {
      if (r && r.ok) setStatus('已把「' + what + '」送进侧栏输入框 —— 到右边按发送 ✓');
      else setStatus('没送进侧边栏：' + ((r && r.reason) || '未知原因'), true);
    }, (err) => { setStatus('没送进侧边栏：' + ((err && err.message) || err), true); });
    if (MM.resetCanvasMouseState) MM.resetCanvasMouseState();
    if (MM.syncFdSatellites) MM.syncFdSatellites();
    return p || true;
  }

  /** 松手（页面内这条）：先问主进程"是不是松在侧栏上"，再决定投喂还是普通收尾。
   *  ⚠️ 回执是异步的（P7 的既有做法）⇒ 收尾逻辑必须在 `.then` 里，不能在调用点同步收。 */
  /* 【tmwefvmoh：05-1】带**确定期限**的收尾器（纯函数，可单测）。
   * 语义：
   *   · promise 在 ms 内 settle ⇒ 用它的值调一次 onSettle（并清掉定时器）；
   *   · 到点还没回音 ⇒ 用 null 调一次 onSettle（= "按无投喂收尾"）；
   *   · 到点之后才回来的值 **一律忽略**（settled 旗），保证只有一次收尾。 */
  function fdSettleWithDeadline(promise, ms, onSettle) {
    let settled = false;
    const fire = (v) => {
      if (settled) return;
      settled = true;
      try { onSettle(v); } catch (e) { /* 收尾里抛错不该影响调用方 */ }
    };
    const timer = setTimeout(() => fire(null), ms);
    try {
      Promise.resolve(promise).then((v) => { clearTimeout(timer); fire(v); })
        .catch(() => { clearTimeout(timer); fire(null); });
    } catch (e) { clearTimeout(timer); fire(null); }
    return { cancel: () => { clearTimeout(timer); } };
  }
  MM.fdSettleWithDeadline = fdSettleWithDeadline;

  function fdEndDragSmart(e) {
    const d = fdDrag;
    const armed = fdDropArmed;
    if (!d) { fdDropArmed = null; return false; }
    /* 松手点：优先用**这次事件**的坐标（最准），没有就回落到拖拽过程中记下的最后一点。
     * ⚠️ 终点判定在主进程（屏幕坐标）⇐ 这里报的是**页面内坐标**，换算由主进程按客户区矩形做
     *    （与选区拖拽 `sel-drag-end` 的既有口径逐字相同，不另写一套）。 */
    const pt = (e && typeof e.clientX === 'number')
      ? { x: e.clientX, y: e.clientY }
      : { x: d.x, y: d.y };
    let p = null;
    try {
      if (armed && MM.requestSelDropVerdict) p = MM.requestSelDropVerdict(pt);
    } catch (err) { p = null; }
    const normal = () => {
      fdDropArmed = null;
      fdDropCounts.normalEnds++;
      fdEndDrag();
      if (MM.resetCanvasMouseState) MM.resetCanvasMouseState();
      return false;
    };
    if (!p || typeof p.then !== 'function') return normal();
    /* 【tmwefvmoh · 05-1】没有侧栏观察者时，主进程的判定可能迟迟不回（旧行为要等 30s 兜底）
     * ⇒ 渲染层的收尾（终点写回 + 偏移还原 + 解锁）就永远不到，冒烟 05-1 因此判红。
     * 这里给判定加一个**确定的收尾期限**：期限内没回音就按"普通结束"收尾（与有观察者时的
     * 无投喂分支逐项相同），到点后再回来的结果一律忽略（armed 已被清）。 */
    const settle = (v) => {
      if (v && v.ok && v.hit && armed) { fdDropToSidebar(armed, 'page'); return; }
      if (v && v.reason === 'already-ended' && armed && !armed.fed) fdDropCounts.alreadyEnded++;
      normal();
    };
    const verdictDeadlineMs = 600;   /* 远小于旧的 30s 兜底；正常机器判定 ~10ms 回来 */
    fdSettleWithDeadline(p, verdictDeadlineMs, settle);
    return true;
  }

  /** 主进程报"松手在原生侧栏上"（`sel-drop` 带合成 id）⇒ 投喂 + 收尾。
   *  只认**自己报上去的那一个** id（别把别人的拖拽认成自己的）。 */
  function fdDropFromSidebarIds(ids) {
    const first = (ids && ids.length) ? String(ids[0]) : '';
    if (first.indexOf(FD_DROP_PREFIX) !== 0) return false;
    const armed = fdDropArmed;
    if (!armed || armed.synthetic !== first) return true;   // 认领（不让它掉进"节点投喂"），但无框可投
    if (armed.fed) return true;
    fdDropToSidebar(armed, 'sidebar');
    return true;
  }

  /** **"这次拖拽结束了，但没有投喂"**（主进程的 `sel-drop` 空载荷 / 30s 兜底超时都会走到）。
   *  为什么必须有这一档：松手落在**原生视图**上时渲染层收不到 mouseup ⇒ 若只处理"投喂"那一半，
   *  没有投喂的收尾就永远不到，`fdDrag` 与 `dragging` 类会一直挂着（用户回来一点就"粘住"）。
   *  返回 true = 确实收掉了一次浮框拖拽（调用方据此不再走节点那一路的还原逻辑）。 */
  function fdEndDragIfArmed() {
    if (!fdDropArmed || !fdDrag) return false;
    fdDropArmed = null;
    fdDropCounts.normalEnds++;
    fdEndDrag();
    if (MM.resetCanvasMouseState) MM.resetCanvasMouseState();
    return true;
  }

  /** 详情框拖动 / 改大小（全局只绑一次）
   *  · 拖动**不夹取**：允许把框拖到导图容器之外（可以只显示一部分），
   *    这样不会因为"必须完整显示"而只能在上图画面范围内拖动；
   *  · 但指针一旦脱离软件窗口，立刻结束拖动并自动上小锁钉在当前位置，避免被"拖飞"。 */
  let fdGlobalDragBound = false;
  function bindFdGlobalDrag() {
    if (fdGlobalDragBound) return;   // 幂等：与 bindContainerControls 同规矩（防重复调用叠加监听）
    fdGlobalDragBound = true;
    document.addEventListener('mousemove', (e) => {
      // ⚠️ 拖动/改大小**不经过 positionFdBox**（下面直接写 style.left/top），而逐帧看护在拖动期间
      //    主动让位（fdStartWatch: `if (fdDrag || fdResize) return`）⇒ 卫星必须在这里同步一次，
      //    否则它们停在原地不动 = 用户报过的"圆钮会浮动 / 工具条滞后" ✗。
      //    同一批事件里更新 = 同一帧合成 ⇒ 相对坐标恒定 ✓（这是"框几何刚变过"的第三个触发时机）
      if (fdResize) {
        e.preventDefault();
        applyFdResize(e);
        if (MM.syncFdSatellites) MM.syncFdSatellites();
        return;
      }
      if (!fdDrag) return;
      fdDrag.x = e.clientX; fdDrag.y = e.clientY;    // 松手回执要"最后这一点"（终点判定的输入）
      if (e.clientX < 0 || e.clientY < 0
        || e.clientX > (MM.pageWidth ? MM.pageWidth() : window.innerWidth) || e.clientY > window.innerHeight) {
        fdEndDragSmart(e);       // 拖出软件界面 ⇒ 收尾；若正是"拖到侧栏"则走投喂（见 fdDropToSidebar）
        return;
      }
      e.preventDefault();
      fdDrag.box.el.style.left = Math.round(fdDrag.l + (e.clientX - fdDrag.x0)) + 'px';
      fdDrag.box.el.style.top = Math.round(fdDrag.t + (e.clientY - fdDrag.y0)) + 'px';
      if (MM.syncFdSatellites) MM.syncFdSatellites();
    });
    document.addEventListener('mouseup', (e) => { fdEndResize(); fdEndDragSmart(e); });
    // 真拖拽时指针移出窗口后浏览器可能不再派发 mousemove → 用 mouseout 兜底
    window.addEventListener('mouseout', (e) => {
      if (e.relatedTarget) return; // 仍是在窗口内元素间移动
      fdEndResize();
      fdEndDragSmart(null);
    });
  }

  /* —— 图片悬停提示（跟随鼠标显示"双击浏览"） —— */
  function showFdImgTip(e) {
    const tip = $('#fd-img-tip');
    if (!tip) return;
    tip.textContent = '双击浏览';
    tip.style.display = 'block';
    moveFdImgTip(e);
  }
  function moveFdImgTip(e) {
    const tip = $('#fd-img-tip');
    if (!tip || tip.style.display === 'none') return;
    tip.style.left = (e.clientX + 14) + 'px';
    tip.style.top = (e.clientY + 16) + 'px';
  }
  function hideFdImgTip() {
    const tip = $('#fd-img-tip');
    if (tip) tip.style.display = 'none';
  }

  /* —— 只转发「定义在其他文件」的函数（其他模块后加载，故用包装函数而非解构）—— */
  const fdZoom = () => MM.fdZoom();
  const bringFdBoxToFront = (box) => MM.bringFdBoxToFront(box);
  const updateFdBoxButtons = (box) => MM.updateFdBoxButtons(box);
  const fdComputeAnchor = (box) => MM.fdComputeAnchor(box);
  const positionFdBox = (box) => MM.positionFdBox(box);
  const setStatus = (text, isErr) => MM.setStatus(text, isErr);

  /* —— 本文件定义的东西挂到共享命名空间 —— */
  MM.startFdResize = startFdResize;
  MM.applyFdResize = applyFdResize;
  MM.fdEndDrag = fdEndDrag;
  MM.fdEndResize = fdEndResize;
  MM.fdArmSynthetic = fdArmSynthetic;             // 【tmwcxz9zj】链接长按：起势（同一套 ghost 通道）
  MM.fdDisarmSynthetic = fdDisarmSynthetic;       // 撤销（松在非侧栏 ⇒ 不发）
  MM.fdDragLook = fdDragLook;                   // 【tmwc913b9】虚影外观（判据可直接驱动：不必真拖）
  MM.fdDragArm = fdDragArm;                       // 起势：给"拖浮框到侧栏"上报起点（app-detail.js 调）
  MM.fdDropToSidebar = fdDropToSidebar;           // 投喂 + 回原位 + 复位（判据可单独驱动）
  MM.fdDropFromSidebarIds = fdDropFromSidebarIds; // app-view 的 sel-drop 收到后**先问它**（合成 id 前缀）
  MM.fdEndDragIfArmed = fdEndDragIfArmed;         // 空载荷（结束但没投喂）也要收掉浮框拖拽
  MM.fdDropState = () => ({                       // 只读读数（冒烟断言读它，别去猜内部变量）
    armed: !!fdDropArmed,
    fed: !!(fdDropArmed && fdDropArmed.fed),
    synthetic: fdDropArmed ? fdDropArmed.synthetic : null,
    counts: { armed: fdDropCounts.armed, feeds: fdDropCounts.feeds, normalEnds: fdDropCounts.normalEnds, alreadyEnded: fdDropCounts.alreadyEnded, by: fdDropCounts.feedsBy }
  });
  MM.FD_DROP_PREFIX = FD_DROP_PREFIX;
  MM.bindFdGlobalDrag = bindFdGlobalDrag;
  MM.showFdImgTip = showFdImgTip;
  MM.moveFdImgTip = moveFdImgTip;
  MM.hideFdImgTip = hideFdImgTip;
})();
