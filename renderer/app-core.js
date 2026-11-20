/* ============================================================
 * AI MindMap — 渲染层核心底座（app-core.js）
 * ------------------------------------------------------------
 * 拆分自 renderer/app.js（拆分前所有函数同处一个 IIFE 闭包）。
 * 职责：
 *   1) 初始化共享命名空间 window.MM（**本文件必须最先加载**）
 *   2) 共享状态底座：state、UndoStack 兜底、跨模块共享的可变槽位
 *   3) 序列化（jsMind → 工程 JSON）：serializeTree
 *   4) 导图渲染入口：renderMind / rebuildFromJson
 *   5) 详情与图片区共用纯函数：escHtml / nodeImages / nodeFiles
 *   6) 状态栏：setStatus
 * 边界（本文件不负责）：
 *   · 画布视图与平移缩放 → app-view.js
 *   · 浮动详情框 → app-detail.js / app-detail-drag.js / app-detail-content.js
 *   · 图片灯箱与文件预览 → app-media.js
 *   · 编辑操作与数据读写 → app-actions.js
 *   · UI 接线与对外 API → app.js
 * 所有搬迁的函数体与拆分前逐字相同（含缩进、注释、空行、中文）；
 * 本文件只新增顶部转发声明与 MM.x 导出行。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  /* —— 跨模块共享的可变槽位（拆分前是同一个 IIFE 闭包里的 let 变量）——
   * 这几个变量被多个文件读写、且会被整体重新赋值，无法用「同一引用」的别名共享，
   * 因此用与拆分前**同名**的全局槽位承载：函数体里仍是裸名读写，一个字符都不用改。
   * 读写只发生在事件回调与渲染时，不在模块求值时，故与脚本加载顺序无关。 */
  window.fdView = { x: 0, y: 0, s: 1 };
  window.fdHideRootLinks = false;
  window.fdDrag = null;  // 拖动中：{ box, x, y, l, t, cw, ch, w, h }
  window.fdResize = null; // 改大小中：{ box, dir, S, x, y, l, t, w, h }

  const $ = (sel) => document.querySelector(sel);
  const UndoStack = (window.MMHistory && window.MMHistory.UndoStack) || function () { return { push: function () {}, canUndo: function () { return false; }, canRedo: function () { return false; }, undo: function () { return null; }, redo: function () { return null; } }; };

  /* 载入时那份 `meta.formatVersion`（唯一真源 = 盘上/快照里读到的那份）。
   * 为什么不能写死 2：条目层（v3）把项目的 `formatVersion` 升成 3，而界面保存是**整份写回** ⇒
   * 写死 2 = 每次界面保存都把 v3 项目**降级**成 v2（`meta` 也是手挑字段的，见 serializeTree）。
   * 载入时没有这个键 ⇒ 仍按 v2 写（**不凭空造 3**）；`renderMind` 是打开项目与
   * undo/redo 的唯一入口 ⇒ 在这一处接管即可覆盖两者（快照里的 meta 也带着它回来 ✓）。 */
  let metaFormatVersion = 2;

  const state = {
    jm: null,                // jsMind 实例
    project: null,           // { name, file }
    history: new UndoStack(50),
    ready: false,
    selectedNode: null,      // 当前浮动详情对应的节点
    // 「关联笔记」是**项目级集合、不属于节点树**。它必须在这里被持有，
    // 并由 serializeTree 原样写回 —— 否则界面每次保存都会把它抹掉
    // （jsMind 只承载节点树，任何"不在树里的数据"都得靠这条通道存活）。
    assoc: [],
    // 主题布局（meta.layout：{ left:[主题id], right:[主题id] }）。renderMind 载入时
    // 持有，serializeTree 原样写回 —— 否则界面保存会把方向配置抹掉。
    metaLayout: null,
    /* 项目资源基址（`<img src>` 的根；`file://…/projects` 形式）。
     * 启动时由 `loadAssetBase()` 从主进程取**一次**（只读 IPC `app:asset-base`），
     * 之后 `rendererUrlOf()` 按"基址 + 项目 + 文件"拼。**空串 = 没取到** ⇒ 那里回落到
     * `MMPathChain.ASSET_BASE_FALLBACK`（改动前那一形态），并在控制台说明一句。
     * 为什么落在 `state` 而不是另开一个全局：它是"这个应用正在编辑什么"的同一类事实，
     * 而 `MM.state` 已经是那份事实的公开出口 —— 再开一个真源迟早与它漂一格。 */
    assetBase: ''
  };

  const getState = () => state;

  /* ================= 项目资源基址：启动时取一次（`T-093`） =================
   * 问题（已取证）：`rendererUrlOf()` 原来拼的是**相对 `renderer/index.html`** 的项目根前缀
   *   （`..` 上跳一级 + `projects/` + 项目名 + 文件）⇒ **永远指向仓库的 `projects/`**；
   *   而冒烟只把真项目**拷进**沙箱、`AI_MINDMAP_PROJECTS_DIR` 只对主进程/CLI 生效
   *   —— 渲染侧读不到它 ⇒ 夹具里放图，页面照样裂（域 02 因此不能自带夹具）。
   * 做法：**基址的唯一真源在主进程**（只读 IPC `app:asset-base`，只回一个字符串：非冒烟 =
   *   仓库 `projects/`、冒烟 = 沙箱项目根）。这里只取一次、存进 `state.assetBase`。
   * 取不到（纯静态打开 / 主进程通道不可用 / IPC 失败）⇒ 保持空串（`rendererUrlOf` 走回落支），
   *   并**打一行**说明 —— 判据 4 守这一行；**绝不静默变空串**（空串会让 `src` 解析成页面自己，
   *   看起来"什么都没变"，实际是坏图）。
   * ⚠️ 这里**不许**读环境变量、**不许**自己拼那个前缀：前缀的唯一定义在
   *   `src/path-chain.js`（`ASSET_BASE_FALLBACK`），本文件只读它来打日志。
   *   全文**只有下面这一行**会出现那个字面量（且在注释里）：它是"回落形态长什么样"的唯一说明，
   *   被 `.review/20261117-资源路径/verify-asset-base.js` 判据 ① 数着（renderer 侧命中数 == 1）；
   *   同一份判据还要求**剥掉注释后 renderer 侧命中数 == 0**（= 渲染层没有第二份解析）。
   *   回落形态 = `'../projects/' + 项目名 + '/' + 文件`（相对 renderer/index.html ⇒ 落在仓库 projects/）。
   */
  function loadAssetBase() {
    function warnFallback(why) {
      const fb = (window.MMPathChain && window.MMPathChain.ASSET_BASE_FALLBACK) || '（前缀未知）';
      console.warn('[asset-base] 取不到项目资源基址（' + why + '）⇒ 图片地址回落 '
        + fb + '<项目>/<文件>（相对 renderer/index.html；非冒烟态不受影响，沙箱里的图会裂）'
        + '｜来源：主进程只读 IPC app:asset-base');
    }
    const ch = window.desktop && window.desktop.app && window.desktop.app.assetBase;
    if (typeof ch !== 'function') { warnFallback('主进程通道不可用，例如纯静态打开页面'); return Promise.resolve(''); }
    return Promise.resolve(ch()).then((base) => {
      const b = (typeof base === 'string') ? base.replace(/\/+$/, '') : '';
      if (!b) { warnFallback('主进程返回了空基址'); return ''; }
      state.assetBase = b;
      return b;
    }, (err) => { warnFallback('IPC 失败：' + ((err && err.message) || err)); return ''; });
  }
  /* 启动时取一次（不等它：取不到就是回落，取到了后续渲染自然用上 ——
   * `loadProjects` 与用户开项目都在这个 Promise 落地之后）。 */
  loadAssetBase();

  /* ================= 自由画布·拖拽连线：本文件持有的四个**可变**槽位 =================
   * 为什么单独放这里、而不是塞进上面的 `state`：`state` 是公开出口（`MM.state`），
   * 里面装的是"这个应用正在编辑什么"；这四个是**连线这一层的中间态**，改它们的代码
   * 全文只有本文件末尾那一块接线函数 —— 单放一处，谁在动边就一眼能查到。
   */
  /* `edgeGraph`：**可写**的 `graph` 副本（= 盘上那份 + 界面上新连的边）。
   * 与下面 `capGraph`（载入时那份**只读**捕获）分工：那个只负责"说清楚项目带了什么"，
   * 这个才是 `serializeTree` 的写回源。没打开项目 / 盘上本来没有 `graph` ⇒ `null`。 */
  let edgeGraph = null;
  /* `edgeRoutes`：最近一次**过门禁**的路由结果（`{id,from,to,points,segments,dir}` 的数组）。
   * 只用于读数与边层重画；**不进盘**（盘上只存 from/to/dir/label/style）。 */
  let edgeRoutes = [];
  /* `edgeRoutesLogical`：与 `edgeRoutes` **一一对应**，`points` 已换算成"画布逻辑坐标"
   * （=`fdApplyView` 那次 translate+scale 之前的值）。**换算只做一次**：`renderMind` 会把 fdView
   * 复位成 `{0,0,1}`，重渲染时若再按"当前视图"换算一遍，旧点就会被搬错（见 edgeDraw 的注释）。 */
  let edgeRoutesLogical = [];
  /* `edgeDrawCount`：`edgeDraw` 被调用过几次（**只读数**，不参与任何判定）。
   * 为什么要有：本任务的核心判据是"布局变化后 `edgeDraw` 被**再次**调用" —— 没有这个计数
   * 就只能靠肉眼看线动没动（那正是"看起来对"的假绿）。 */
  let edgeDrawCount = 0;
  /* `edgeInteract`：`MM.installEdgeInteract` 的返回值（`{ok, installGrips, destroy, host?}`）；装不上 ⇒ `null`。 */
  let edgeInteract = null;
  /* `edgeWarned`：**只在第一次**说"连线模块没加载"。`renderMind` 每渲染一次都会尝试装一次，
   * 不设这道闸 ⇒ 状态栏被同一条错误刷屏，而持久错误条（`#err-toast`）会被它一直占着。 */
  let edgeWarned = false;
  /* 「打开这一刻」的视图读数（**只读**）：`{collapseToRoot, collapsedThemes, expected, visible}`。
     为什么要有它：老板报打开就是全展开，光靠代码分支分不清是归一没跑还是跳转把祖先链摊开了
     ⇒ 把打开那一刻的**可见节点数**与**定义值**都记下来，人和判据读同一份数（出口 `MM.openViewReport()`）。 */
  let lastOpenView = null;

  /* ================= 序列化（jsMind → 工程 JSON） =================
   * jsMind 的 get_data('node_tree') 会丢失节点自定义字段
   * （detail/images/links 存在 node.data 上），这里手动平铺。
   */

  /* ================= 懒建树工具箱（tmw503qph #4） =================
   * 三条纪律（上一版挂死在第三条上，笔记保留）：
   *   ① 剪：只把前两层喂 jsMind，其余按**父 id** 进 `state.pendingSubtrees`（内存，不落盘）；
   *   ② 读：`serializeTree` **不许**为了补全而 mutate jm（上一版这么干 ⇒ 打开时 baseline 快照触发
   *      4000 次 add_node、每次重排 ⇒ 直接挂死 >30s）。改为**在遍历里合并** pending（纯读）；
   *   ③ 展：用户展开/导出这类真的需要 DOM 时，才一次性把 pending `add_node` 上挂，并在末尾重排一次。
   */
  function lazyPrune(data, depth) {
    /* 【tmwkeq9sd】顺带记一份 id→父 id 映射：打开后要把"带内嵌块"的节点露出来，需要祖先链。
     * 只读、只多存一份 Map（comnet 3 万节点 ≈ 几 MB 内的瞬时对象），不改剪枝结果。 */
    const parentOf = Object.create(null);
    const maxDepth = (typeof depth === 'number' && depth >= 1) ? depth : 2;
    const pending = Object.create(null);
    let pendingCount = 0;
    function cut(node, level) {
      const kids = Array.isArray(node.children) ? node.children : [];
      kids.forEach(function (k) { if (k && k.id !== undefined) parentOf[String(k.id)] = String(node.id); });
      if (level >= maxDepth - 1 && kids.length) {   // 本节点是最后一层：孩子不喂，整棵子树进 pending
        pending[String(node.id)] = kids;
        pendingCount += 1;
        const bare = Object.assign({}, node);
        delete bare.children;
        /* 【tmwajkasq】**数据必须与画面一致**：子节点被剪到 pending 里 ⇒ 画面上它就是折叠的
         * （没有可展开的东西）。而存档里这些节点往往写着 expanded:true（用户上次确实展开过），
         * 于是"数据说展开、画面显示折叠" —— 第一次双击走的是**收起**分支（状态栏「已收起」、
         * 画面零变化），第二次才真正展开。老板 18:2x 报的就是这个。
         * 这里把它们的 expanded 直接置 false：首屏看到什么，数据就说什么；双击第一次就是"展开"。 */
        bare.expanded = false;
        return bare;
      }
      return Object.assign({}, node, { children: kids.map((c) => cut(c, level + 1)) });
    }
    const src = (data && data.data) ? data.data : data;
    /* 【tmwkeq9sd】parentOf 必须覆盖**整棵树**：剪枝只在边界记了一层，深层节点（内嵌块就在那里）
     * 拿不到父链 ⇒ 露出逻辑走不动。这里一次性把全树父链扫出来（5000 级节点实测毫秒级）。 */
    (function fill(n) {
      if (!n || typeof n !== "object") return;
      const ks = Array.isArray(n.children) ? n.children : [];
      for (let i = 0; i < ks.length; i += 1) {
        const c = ks[i];
        if (c && c.id !== undefined) parentOf[String(c.id)] = String(n.id);
        fill(c);
      }
    })(src);
    const shownData = cut(src, 0);
    const shown = Object.assign({}, data, { data: shownData });
    return { shown: shown, pending: pending, pendingCount: pendingCount, parentOf: parentOf };
  }
  /** pending 里的子节点（**纯读**：给遍历合并用） */
  function lazyPendingOf(id) {
    const p = state.pendingSubtrees;
    return (p && p[String(id)]) ? p[String(id)] : null;
  }
  /** 真需要 DOM 时（展开 / 导出）一次性补全：补完重排一次，返回补了几个父节点 */
  function lazyMaterialize(jm) {
    const pending = state.pendingSubtrees;
    if (!pending || !jm || !jm.get_node) return 0;
    let restored = 0, added = 0;
    let progressed = true, guard = 0;
    const batchRelayout = (fn) => {
      const view = jm.view;
      const orig = (view && typeof view.relayout === 'function') ? view.relayout : null;
      if (orig) view.relayout = function () { return true; };
      try { fn(); } finally { if (orig) view.relayout = orig; }
      if (orig) { try { orig.call(view); } catch (e) { /* 重排失败不阻断 */ } }
    };
    batchRelayout(() => {
      while (progressed && guard < 500) {
        progressed = false; guard += 1;
        Object.keys(pending).forEach((pid) => {
          const kids = pending[pid];
          if (!kids) return;
          if (!jm.get_node(pid)) return;
          /* 【tmw9g7zhl】必须**递归**补全：pending 里存的是整棵子树（`cut` 在截断层把 kids 原样存下），
           * 只挂直接子节点会把孙辈及以下全部丢掉 ⇒ 121 节点的项目补全后只有 12 个（老板实测"只展开一级"）。 */
          (function addDeep(parentId, list) {
            (list || []).forEach((child) => {
              if (!jm.get_node(child.id)) {
                /* 第 6 个参数 = **expanded**：不传的话库按 false 建（`new Node(..., a)` 里 `!!a`）⇒
                 * 补全出来的节点全是被折叠的，即使 expanded 存档说 true 也不显示。 */
                jm.add_node(parentId, child.id, child.topic, Object.assign({}, child, { children: [] }),
                  undefined, child.expanded !== false);
                added += 1;
              }
              if (Array.isArray(child.children) && child.children.length) addDeep(child.id, child.children);
            });
          })(pid, kids);
          delete pending[pid];
          restored += 1; progressed = true;
        });
      }
    });
    if (!Object.keys(pending).length) state.pendingSubtrees = null;
    return { parents: restored, nodes: added };
  }
  /** 【tmwah5e2w】**只补一个父节点的直接子节点**（双击展开时用），返回补了几个。
   *
   *  为什么需要它：`1fb6c78` 的 `toggleNodeExpanded` 要求 `node.children.length > 0`；懒建树把边界节点的
   *  子节点留在 `pendingSubtrees` 里 ⇒ 双击直接落到"没有子节点"。补**这一层**就够了：
   *  `expandNode` 随后按各子节点自己的 `expanded` 决定可见层数（= `1fb6c78` 的口径）。
   *
   *  为什么只补一层、不调 `lazyMaterialize()`：后者是整树补全（comnet 5848 节点实测分钟级），
   *  那正是 4ecbf10 之后"双击卡死"的来源。
   *
   *  重绘纪律（硬要求）：批量挂节点期间只把**重绘**这一跳临时让开，挂完**恢复并真排一次**。
   *  `layout.layout` **不许让开** —— 新节点的 `_data.layout` 就是那一次 layout 建出来的，
   *  让开会在收尾重排里抛 `Cannot set properties of undefined (setting 'outer_height')`。 */
  function lazyMaterializeOne(jm, pid) {
    const pending = state.pendingSubtrees;
    if (!pending || !jm || !pid) return 0;
    const kids = pending[String(pid)];
    if (!kids || !kids.length) return 0;
    if (!jm.get_node(pid)) return 0;
    const view = jm.view;
    const origShow = (view && typeof view.show === 'function') ? view.show : null;
    let added = 0;
    if (origShow) view.show = function () { return true; };
    try {
      (kids || []).forEach((child) => {
        if (jm.get_node(child.id)) return;
        /* 【tmwmx6cgg】**挂上来时 `expanded` 必须与画面一致**（判据单源在 `src/lazy-expander.js`）。
         * 原先这里照抄 `child.expanded !== false`：comnet 的 M1/M2/M3/M5 在数据里是 true，
         * 可它们的子树还留在 `pendingSubtrees` 里、画面上一个孩子都没有 ⇒ 节点成了
         * "按钮是 +、数据说已展开"。第一次点圆钮走 `toggle_node` 的**收起**分支，画面零变化
         * —— 老板报的"点了没反应"。同一层的 M4 恰好在视图态里是 false，所以只有它正常。
         * 规则：子树留 pending ⇒ 挂上来就是收起的（与 `lazyPrune` 在截断层同一条，只是补到这一层）。 */
        const hasGrand = Array.isArray(child.children) && child.children.length > 0;
        const expanded = (typeof MMLazyExpander !== 'undefined')
          ? MMLazyExpander.mountedExpanded(child)
          : (hasGrand ? false : child.expanded !== false);
        try {
          jm.add_node(String(pid), child.id, child.topic, Object.assign({}, child, { children: [] }),
            undefined, expanded);
          /* ⚠️ 本库的**公开** `add_node` 只认 5 个形参：第 6 个（expanded）被**静默丢弃**，
           * 新节点一律建成 `expanded:true`（实测：传 false，`get_node().expanded` 仍是 true）。
           * 所以判据必须在挂载后**显式写一次**，否则 `mountedExpanded()` 等于没接。
           * 判据本身只有一份（`src/lazy-expander.js`），这里只是把它落到节点上。 */
          const nn = jm.get_node(String(child.id));
          if (nn) nn.expanded = expanded;
          added += 1;
        } catch (e) { /* 单个挂不上不废整层 */ }
        if (hasGrand) {
          pending[String(child.id)] = child.children;   // 孙辈留到下次展开
        }
      });
    } finally {
      if (origShow) view.show = origShow;
    }
    delete pending[String(pid)];
    if (!Object.keys(pending).length) state.pendingSubtrees = null;
    try { if (view && typeof view.relayout === 'function') view.relayout(); } catch (e) { /* 排不上不阻断 */ }
    return added;
  }
  /* 【tmwkeq9sd】"打开就能看到内嵌块"：把带 embed 的节点连同祖先链物化 + 展开。
   * 为什么需要：懒建树只喂前两层（comnet 上必须这样，否则首屏分钟级），而 notekeeper 的
   * 15 个块在更深的层 ⇒ 打开时屏幕上一个都看不到，用户以为"画的功能没做完"。
   * 只做**这些节点**（≤ 40 个父节点），不动别人的展开态，不写盘。 */
  function revealEmbedNodes(jm, maxParents) {
    const pending = state.pendingSubtrees || null;
    const parentOf = state.__parentOf || null;
    if (!pending || !parentOf || !jm) return 0;

    /* 在 pending 的所有子树里找带 embed 的节点 id */
    const targets = [];
    const walk = function (node) {
      if (!node || typeof node !== "object") return;
      /* 两种形状都认：CLI 写节点级 node.embed；渲染层写 node.data.embed（见 mindmap-adapter.normalizeEmbeds） */
      if ((node.data && node.data.embed) || node.embed) targets.push(String(node.id));
      const kids = Array.isArray(node.children) ? node.children : [];
      kids.forEach(walk);
    };
    Object.keys(pending).forEach(function (pid) { (pending[pid] || []).forEach(walk); });
    if (!targets.length) return 0;
    /* 逐个目标：从根到它的父节点**逐层补+展开**（lazyMaterializeOne 只补一层，只补第一层不够） */
    const cappedTargets = targets.slice(0, 20);
    let revealed = 0;
    cappedTargets.forEach(function (tid) {
      const chain = [];
      let cur = parentOf[tid];
      let guard = 0;
      while (cur && guard++ < 64) { chain.unshift(cur); cur = parentOf[cur]; }
      chain.forEach(function (pid) {
        try {
          if (!jm.get_node(pid)) return;
          if (typeof MM.lazyMaterializeOne === "function") MM.lazyMaterializeOne(pid);
          else lazyMaterializeOne(jm, pid);
          const pn = jm.get_node(pid);
          if (pn && pn.expanded === false) jm.expand_node(pid);
        } catch (e) { /* 单个失败不影响其它 */ }
      });
      revealed += 1;
    });
    /* 【tmwkr5y9t】批量结束：恢复 relayout 并**只重排一次**（取代上面上百次） */
    if (__origRelayout) {
      __view.relayout = __origRelayout;
      try { __origRelayout.call(__view); } catch (e) { /* 重排失败不阻断打开 */ }
    }
    if (typeof MM.embedRequestLayout === "function") { try { MM.embedRequestLayout(jm); } catch (e) { /* 忽略 */ } }
    return revealed;
  }

  /* 【tmwkeq9sd】暴露给读数/复验（不改变行为） */
  MM.revealEmbedNodes = (jm) => revealEmbedNodes(jm || state.jm, 40);
  /* 【tmwmx6cgg】**边界节点的圆钮回到库的同一个判定点**（取代原先"relayout 之后再补一个"的补丁）。
   *
   *  根因：库的 `show_nodes()` 每轮对**每个可见节点**调 `_show_expander()`，而它头一句就是
   *   `if (0 == node.children.length) { display:none; visibility:hidden; return }`。
   *   懒建树下边界节点的子节点在 `pendingSubtrees` 里、`children` 为空 ⇒ 库每轮都把钮藏起来；
   *   补丁在 relayout 之后又把同一个元素点亮 ⇒ **两套逻辑抢同一个元素**，谁后跑谁赢。
   *   于是同层节点的按钮取决于"这一轮有没有走到补丁"（`el.style.display==='none'` 早退、
   *   `get_expander_point` 取不到就 return）—— 老板看到的"有的有、有的没有"就是这个。
   *
   *  现在在库判定点补一句：**子树还在 pending 里也算"有孩子"**，位置/文字仍用库的同一套
   *  （`_get_expander_text` + `layout.get_expander_point` + 同一个 view offset）
   *  ⇒ 与真圆钮同一个元素、同一份公式、同一个生命周期，零差异。
   *
   *  点击**不需要任何额外代码**：库的委托 → `jm.toggle_node` → `MM.toggleNodeExpanded`
   *  （产品实现，app-actions.js：先 `lazyMaterializeOne` 补这一层，再按 `expanded` 展开）。
   *  这也是"回到早期实现"的含义 —— 早期没有懒建树，钮本来就只有这一条路。
   *
   *  只在懒建树分支装（`lazyInstallHooks`）；非懒建树时 children 都是真的，库自己就对。 */
  function installPendingExpanders(jm) {
    const vw = jm && jm.view;
    if (!vw || typeof vw._show_expander !== 'function' || vw.__mmPendingExpanders) return false;
    vw.__mmPendingExpanders = true;
    const orig = vw._show_expander;
    vw._show_expander = function (node, offset) {
      if (!node || node.isroot) return orig.apply(this, arguments);
      /* 只要有真实孩子，就完全交回库（含 children>0 时的 +/− 文字与坐标） */
      if (node.children && node.children.length) return orig.apply(this, arguments);
      /* 子树还没挂上来（在 pendingSubtrees 里）⇒ 库的"0 个孩子"判据不成立，这里按"有孩子"摆 */
      const pend = state.pendingSubtrees;
      if (!pend || !pend[String(node.id)]) return orig.apply(this, arguments);
      const ex = node._data && node._data.view && node._data.view.expander;
      if (!ex) return orig.apply(this, arguments);
      try {
        const off = offset || this.get_view_offset();
        const pt = this.layout.get_expander_point(node);
        if (!pt) return orig.apply(this, arguments);
        /* 边界节点的**画面状态永远是"收起"**：子树还没挂上来 ⇒ 显示 `+`。
         * 即使 `expand_all` 之类把 `expanded` 改成了 true，这里也不跟着写成 `−`
         * （点了仍然是展开 —— 见 `app-actions.js` 的 `toggleNodeExpanded` 用同一条判据）。 */
        ex.textContent = (typeof MMLazyExpander !== 'undefined')
          ? MMLazyExpander.expanderText(false)
          : (typeof this._get_expander_text === 'function' ? this._get_expander_text(node) : '+');
        ex.style.left = (off.x + pt.x) + 'px';
        ex.style.top = (off.y + pt.y) + 'px';
        ex.style.display = '';
        ex.style.visibility = 'visible';
        return undefined;
      } catch (e) {
        /* 取不到坐标就交回库（宁可没钮，也不许把整轮 show_nodes 抛断） */
        return orig.apply(this, arguments);
      }
    };
    return true;
  }

  function lazyInstallHooks(jm) {
    if (!jm || jm.__lazyHooked) return;
    jm.__lazyHooked = true;
    /* 圆钮必须**在第一次 show_nodes 之前**就接上：否则首帧的边界节点右边是空的，
     * 要等一次 relayout 才出现（这正是"打开时有的有、有的没有"的一半来源）。 */
    installPendingExpanders(jm);
    /* 【tmwa1j57y】收起的节点必须**真的看不见**：`style.css` 有一条 `jmnode { display:-webkit-box !important }`，
     * 而库收起时只写内联 `display:none`（不带 !important）⇒ 被那条规则顶回 `flow-root`，
     * 于是"`expanded=false`、存档也写了 false，但画面上 121 个节点一个没少"（老板实测）。
     * 修法：把不可见节点的内联 display 设成 **!important**（内联 !important 压得过样式表 !important），
     * 可见的再把这条内联去掉、交回样式表。只动 DOM，不碰数据。 */
    function syncNodeDisplay() {
      try {
        const nodes = jm.mind.nodes || {};
        Object.keys(nodes).forEach((id) => {
          const n = nodes[id];
          const v = n && n._data && n._data.view;
          const el = v && v.element;
          if (!el || !el.style) return;
          let vis = true;
          try { vis = jm.layout.is_visible(n); } catch (e) { vis = true; }
          if (vis) {
            if (el.style.getPropertyValue('display') === 'none') el.style.removeProperty('display');
          } else {
            el.style.setProperty('display', 'none', 'important');
          }
        });
      } catch (e) { /* 同步失败不影响收起状态本身 */ }
    }
    MM.__syncNodeDisplay = syncNodeDisplay;
    /* 【tmwah5e2w · 回归修复】**这里原先的三个包装全部撤掉**（2026-11-10 17:xx）：
     *   · `jm.expand_node` / `jm.toggle_node` 里先 `lazyMaterialize(jm)` —— 那是**整树补全**，
     *     双击一次就把 5848 节点全挂上（comnet 实测分钟级）；而且它是在**库里那次重排的中途**加节点，
     *     加完没有再排一次 ⇒ 新节点停在旧坐标上 ⇒ 老板截图里"M1–M4 标签压在节点框上"的**重叠**。
     *   · `jm.collapse_node` 里补 `jm.view.relayout()` —— 库自己已经排过一次 ⇒ 双倍重排。
     *   · `view.relayout` 钩子里再 `syncNodeDisplay()`（全量扫所有节点改写内联 display）——
     *     把库里"不可见"的节点重新显示出来，但它们的位置还是上一次排版的坐标 ⇒ 同样造成重叠。
     * 现在：库怎么排就是怎么排（一次 `show` 一次 `relayout`）；边界节点的圆钮由
     * `installPendingExpanders` 在库的 `_show_expander` 里一并摆好 ⇒ 这里不需要再"贴回去"。 */
    const vw = jm.view;
    if (vw && typeof vw.relayout === 'function' && !vw.__lazyRelayoutHooked) {
      vw.__lazyRelayoutHooked = true;
      const orig = vw.relayout;
      vw.relayout = function () {
        const r = orig.apply(vw, arguments);
        try { if (MM.invalidateNodeSizes) MM.invalidateNodeSizes(); } catch (e) { /* 缓存作废失败就用旧的 */ }
        try { placeExpandersSoon(jm); } catch (e) { /* 圆钮摆不上不影响重排结果 */ }
        return r;
      };
    }
  }

  /** 【tmwaiwozw】**所有节点的圆钮用同一个公式摆**：贴在节点右侧、竖直居中、留一道白缝。
   *
   *  为什么要盖掉库自己的位置：jsMind 的 `_show_expander` 算的是"节点右缘**零间隙**"，
   *  实测 `dx = -2.4px` —— 圆钮压进节点边框里（截图里那个 `−` 半截盖在蓝框上，正是老板说的
   *  "圆钮贴得不对"）。参考图（老板给的对照）里圆钮在节点**右侧外面**、留一道白缝。
   *
   *  为什么必须"所有节点一个公式"：以前只有懒建树的边界节点用我们自己的 `+`（另一套算法），
   *  一旦补出子节点就换回库的位置 ⇒ 同一位置在两套公式间跳 1–2px = 老板报的**圆钮移位**。
   *  现在库的 `_show_expander` 照跑（它管 `+`/`−` 文字与显示/隐藏），我们在**重排之后统一重摆一次坐标**。
   *
   *  不改的：不碰 `display/visibility`（那是库的 `_show_expander` 的事：真节点看 children，
   *  边界节点由 `installPendingExpanders` 按 pending 补同一句）、
   *  不改节点位置、不碰数据；取不到元素的节点跳过。 */
  const EXPANDER_GAP = 4;          // 圆钮与节点右缘之间的白缝（e_panel 逻辑像素）
  /* 【tmwkq1qul】placeExpanders 原来对**每个** expander 都：读 getComputedStyle → 写 2 个坐标 →
   * 读 2 次 getBoundingClientRect（做屏幕残差校正）。每次 rect 读都会强制一次全文档重排 ⇒
   * 145 个节点 × 每次 relayout × N 次 relayout = **comnet 打开 19.5s 里的 5s**（CPU profile：
   * placeExpanders 自身 3400ms + getBoundingClientRect 1617ms）。
   *
   * 改法（结果不变，读写分离）：
   *   ① 只用**一次** getBoundingClientRect 采一个可见节点，算出 屏幕↔e_panel 的 scale 与偏移；
   *   ② 其余节点全部用**布局数据**（ + 那个仿射）解析出屏幕位置，
   *      **不再逐个量**；可见性只看内联 display（jsMind 隐藏节点就是写内联 display:none）。
   *   ③ 一次写 pass，中间不夹任何读 ⇒ 整轮只有 1 次强制重排（原来 2×N 次）。 */
  /* 【tmwkr5y9t】第二刀：这一版**完全不读 DOM 尺寸**。
   * 上一版虽然读写分了 pass，但读 pass 里每个节点都要  —— 而我们刚刚
   * 写过样式、布局是脏的 ⇒ **每次 offset 读都会强制执行一次 Layout**（trace 实测：一次 renderMind
   * 里  被强制 **1015 次 = 145 节点 × 7 轮**， 9449 次 / 2988ms）。
   *
   * 现在：位置一律由**布局数据**算（，jsMind 排版后就有），
   * 再用**整批一次采样**校正系统性偏差（量第一个圆钮与它节点的屏幕残差，换算成 e_panel 像素整批平移）
   * ⇒ 每轮只有 2 次 rect 读（不是 2×N），Layout 次数从 145/轮 降到 1/轮。 */
  const EXPANDER_H = 19;   /* 圆钮直径（样式表 .mm-fd-expander 19px；数据侧算 y 用它定心） */
  function placeExpanders(jm) {
    const layer = document.querySelector('jmnodes');
    if (!layer || !jm) return 0;
    const list = layer.querySelectorAll('jmexpander');
    if (!list.length) return 0;
    const items = [];
    for (let i = 0; i < list.length; i++) {
      const ex = list[i];
      const id = ex.getAttribute('nodeid');
      if (!id) continue;
      const node = jm.get_node(id);
      const v = node && node._data && node._data.view;
      if (!v || v.abs_x === undefined) continue;
      const w = v.width || 0, h = v.height || 0;
      if (!w || !h) continue;
      items.push({ ex: ex, el: v.element,
        x: v.abs_x + w + EXPANDER_GAP,
        y: v.abs_y + (h - EXPANDER_H) / 2 });
    }
    if (!items.length) return 0;
    function writeAll(ddx, ddy) {
      for (let i = 0; i < items.length; i++) {
        items[i].ex.style.left = Math.round(items[i].x + ddx) + 'px';
        items[i].ex.style.top = Math.round(items[i].y + ddy) + 'px';
      }
    }
    writeAll(0, 0);
    /* 整批一次闭环校正（只有这一处读 rect） */
    try {
      const it = items[0];
      if (it.el) {
        const nr = it.el.getBoundingClientRect();
        const er = it.ex.getBoundingClientRect();
        const sc = (it.el.offsetWidth ? nr.width / it.el.offsetWidth : 1) || 1;
        const ddx = ((nr.right + EXPANDER_GAP * sc) - er.left) / sc;
        const ddy = ((nr.top + nr.height / 2) - (er.top + er.height / 2)) / sc;
        if (isFinite(ddx) && isFinite(ddy) && (Math.abs(ddx) > 0.5 || Math.abs(ddy) > 0.5)) writeAll(ddx, ddy);
      }
    } catch (e) { /* 量不到就保留上面那一版 */ }
    return items.length;
  }
  /* 【tmwkr5y9t】同一帧内的多次重排只摆一次：relayout 钩子在一次 renderMind 里会被调 7 次左右，
   * 每次都全量摆圆钮纯属浪费（而且每次都要强制一次布局）。rAF 合并 ⇒ 一帧一次。 */
  let placeExpandersPending = 0;
  function placeExpandersSoon(jm) {
    /* 取证用开关（只影响本轮：给 bench 脚本做 A/B 对比，不改变正常行为） */
    if (window.__mmSkipExpanders) return 0;
    if (placeExpandersPending) return placeExpandersPending;
    placeExpandersPending = requestAnimationFrame(function () {
      placeExpandersPending = 0;
      try { placeExpanders(jm); } catch (e) { /* 摆不上不影响重排 */ }
    });
    return placeExpandersPending;
  }
  MM.lazyPrune = lazyPrune;
  MM.lazyMaterialize = () => lazyMaterialize(state.jm);
  /* 【tmwah5e2w】只补一层（双击展开用）；见 lazyMaterializeOne 的头注释 */
  MM.lazyMaterializeOne = (pid) => lazyMaterializeOne(state.jm, pid);

  /* 【tmwlhcc4w】分片接收：主进程把"前两层之后"的子树按父 id 一块块推过来，这里塞进
   * `state.pendingSubtrees`（渲染层原本就按这个表做懒物化），并补全 `__parentOf`（跳转要用）。
   * 为什么不改同步 API：块到之前，展开该父节点就是"暂时没孩子"（最多晚几十毫秒），
   * 到了之后如果那个节点已被展开，就地补挂一层。 */
  function installShardReceiver() {
    const P = (typeof window !== "undefined" && window.desktop && window.desktop.project) || null;
    if (!P || typeof P.onChunk !== "function" || MM.__shardInstalled) return;
    MM.__shardInstalled = true;

    const fillParents = function (pid, kids) {
      if (!state.__parentOf) state.__parentOf = Object.create(null);
      const walk = function (n) {
        if (!n || typeof n !== "object") return;
        const ks = Array.isArray(n.children) ? n.children : [];
        for (let i = 0; i < ks.length; i += 1) {
          const c = ks[i];
          if (c && c.id !== undefined) state.__parentOf[String(c.id)] = String(n.id);
          walk(c);
        }
      };
      for (let i = 0; i < (kids || []).length; i += 1) {
        const k = kids[i];
        if (k && k.id !== undefined) state.__parentOf[String(k.id)] = String(pid);
        walk(k);
      }
    };

    /* 一块到底怎么落地（实时与"领养缓冲"共用这一份，别写两遍） */
    const applyChunk = function (msg) {
      const pid = String((msg && msg.pid) || "");
      const kids = (msg && Array.isArray(msg.kids)) ? msg.kids : [];
      if (!pid) return 0;
      /* 【tmwlsac5q-apply】把这批子树的 `expanded` 按**打开时读到的视图态**改回来：
       * 分片补进来的 kids 来自盘上 JSON（默认 true），不套用就会把用户上次的折叠覆盖掉。 */
      try {
        const __vs = MM.__savedViewState;
        const __exp = (__vs && __vs.expanded) || null;
        if (__exp) {
          (function walkVs(list) {
            (list || []).forEach((c) => {
              if (!c || !c.id) return;
              if (Object.prototype.hasOwnProperty.call(__exp, c.id)) c.expanded = __exp[c.id] !== false;
              if (Array.isArray(c.children) && c.children.length) walkVs(c.children);
            });
          })(kids);
        }
      } catch (e) { /* 套不上就退回盘上值 */ }
      if (!state.pendingSubtrees) state.pendingSubtrees = Object.create(null);
      if (!state.pendingSubtrees[pid] || !state.pendingSubtrees[pid].length) state.pendingSubtrees[pid] = kids;
      fillParents(pid, kids);
      MM.__shardStats = MM.__shardStats || { chunks: 0, nodes: 0 };
      MM.__shardStats.chunks += 1;
      MM.__shardStats.nodes += kids.length;
      const jm = state.jm;
      const pn = jm && jm.get_node ? jm.get_node(pid) : null;
      if (pn && pn.expanded !== false) {
        if (typeof MM.lazyMaterializeOne === "function") MM.lazyMaterializeOne(pid);
        if (typeof MM.embedRequestLayout === "function") MM.embedRequestLayout(jm);
      }
      return 1;
    };
    MM.__shardApplyOne = applyChunk;

    /* 到齐收尾：重设"已与盘上一致"的基线 + 重新露出内嵌块 + 放行保存 */
    const finishChunks = function (msg) {
      const hist = state.history;
      /* 「没被动过」= 撤销栈深度与打开那一刻相同（用户编辑过就会多一帧） */
      console.log("[shard-core] finishChunks start");
      const untouched = !hist || typeof hist.length !== "number" || hist.length === (MM.__histAtPullStart === undefined ? hist.length : MM.__histAtPullStart);
      MM.__shardDone = (MM.__shardDone || 0) + 1;
      MM.__shardComplete = true;
      try {
        console.log("[shard-core] reveal start");
        if (typeof MM.revealEmbedNodes === "function") MM.revealEmbedNodes();
        console.log("[shard-core] reveal done");
        if (typeof MM.embedRequestLayout === "function") MM.embedRequestLayout(state.jm);
      } catch (e) { /* 露不出来不影响载入 */ }
      /* 【tmwlsac5q-finish】分片到齐后再压一遍折叠态，并把存档里的视野**重新落一次**：
       * 到这一步树才是最终形状；否则打开那一刻的"根可见复查/避让浮栏"会把存档视野带偏。 */
      try {
        const __vs2 = MM.__savedViewState;
        const __jm2 = state.jm;
        /* tmwlsac5q-materialize：分片到齐后，把存档里 expanded=true 的那批子树真正建出来
         * （否则只有前两层可见：实测存档 686 个 true，界面只剩 7 个节点）。 */
        try { if (__vs2 && __vs2.expanded && MM.lazyMaterialize) MM.lazyMaterialize(); } catch (e) { }
        /* tmwlsac5q-guard ①：压完收起态之后**再**露出内嵌块 —— 顺序反了会出现
         * "块祖先被压成收起 ⇒ 块永远不建"，老板看到的就是"块又坏了"。 */
        try { if (MM.revealEmbedNodes) MM.revealEmbedNodes(); } catch (e) { }
        try { if (MM.embedRequestLayout && state.jm) MM.embedRequestLayout(state.jm); } catch (e) { }
        if (__vs2 && __vs2.expanded && __jm2) {
          Object.keys(__vs2.expanded).forEach((id) => {
            const n = __jm2.get_node ? __jm2.get_node(id) : null;
            if (!n || n.isroot) return;
            if (__vs2.expanded[id] === false && n.expanded !== false) {
              try { __jm2.collapse_node(id); } catch (e) { /* 单个失败不影响其它 */ }
            }
          });
          if (typeof MM.__syncNodeDisplay === "function") MM.__syncNodeDisplay();
          if (__jm2.view && typeof __jm2.view.relayout === "function") __jm2.view.relayout();
        }
        if (__vs2 && __vs2.view && MM.setViewTransform) {
          MM.setViewTransform({ x: Number(__vs2.view.x) || 0, y: Number(__vs2.view.y) || 0, s: Number(__vs2.view.s) || 1 });
        }
        /* 【tmwlsac5q-visibility】树形状到这一刻才定稿 ⇒ 复查视野里有没有内容。
         * 实测 comnet：存档视野下视口里只有 1 个节点、根还被挤出边界 ⇒ 用户看到"空画布"。
         * 用唯一那处实现把根摆进视口：always:false ⇒ 根已可见时一个像素都不动。 */
        /* tmwlsac5q-fallback：存档视野若落在空地（视口里少于 2 个节点），退回归中。
         * 宁可没记住视野，也不能让用户打开后面对一张空画布。 */
        var __seen = 0;
        try {
          var __live = state.jm;
          var __host = document.getElementById('mindmap-container');
          var __hr = __host ? __host.getBoundingClientRect() : null;
          if (__live && __hr && __live.view && __live.view.layout) {
            Object.keys(__live.mind.nodes).forEach(function (nid) {
              var __n = __live.mind.nodes[nid];
              var __v = __n && __n._data && __n._data.view;
              if (!__v || !__v.element) return;
              if (!__live.view.layout.is_visible(__n)) return;
              var __r = __v.element.getBoundingClientRect();
              if (__r.width > 0 && __r.right > __hr.left && __r.left < __hr.right && __r.bottom > __hr.top && __r.top < __hr.bottom) __seen += 1;
            });
          }
        } catch (e) { /* 数不出来就按旧行为 */ }
        if (MM.centerOnNode) {
          try { MM.centerOnNode('root', { always: __seen < 2 }); } catch (e) { /* 居中失败就保持原视野 */ }
        }
        /* 【tmwn72rnv】分片到齐时布局可能仍未算完 ⇒ 再排一次带重试的兜底 */
        try { ensureViewportHasContentUntilVisible(); } catch (e) { }
        try { refreshVisibleExpansion(); } catch (e) { /* 视口内展开失败不阻断打开 */ }
      } catch (e) { /* 收尾失败不阻断载入 */ }
      if (untouched && typeof MM.markAlignedBaseline === "function") MM.markAlignedBaseline();
    };

    MM.finishShard = finishChunks;
    /* 项目名对不上 ⇒ 先缓冲（块往往比 `state.project` 到得早，主进程回包后立刻推） */
    const stash = function (msg) {
      MM.__shardBuf = MM.__shardBuf || Object.create(null);
      (MM.__shardBuf[String(msg.name)] = MM.__shardBuf[String(msg.name)] || []).push(msg);
    };
    const isMine = function (msg) {
      const cur = (state.project && state.project.name) || null;
      return !cur || !msg || !msg.name || String(msg.name) === String(cur);
    };

    P.onChunk(function (msg) {
      try {
        if (!isMine(msg)) { stash(msg); return; }
        applyChunk(msg);
      } catch (e) { MM.__shardErr = String((e && e.stack) || e); }
    });

    if (typeof P.onChunksDone === "function") {
      P.onChunksDone(function (msg) {
        try {
          if (!isMine(msg)) { stash(Object.assign({}, msg, { __done: true })); return; }
          finishChunks(msg);
        } catch (e) { MM.__shardDoneErr = String((e && e.stack) || e); }
      });
    }

    /* 领养：打开流程设好 state.project 之后，把早到的块按顺序补进来 */
    MM.adoptShardBuffer = function (name) {
      const key = String(name || "");
      const buf = MM.__shardBuf && MM.__shardBuf[key];
      if (!buf || !buf.length) return 0;
      let n = 0;
      while (buf.length) {
        const msg = buf.shift();
        try { if (msg.__done) finishChunks(msg); else { applyChunk(msg); n += 1; } } catch (e) { /* 单块失败不影响其余 */ }
      }
      return n;
    };
  }
  MM.installShardReceiver = installShardReceiver;
  /* 【tmwlhcc4w】分片是否到齐（保存闸门用它挡"半截树写盘"）；打开时置 false、块到齐置 true */
  MM.__shardComplete = true;
  /* 【tmwlhcc4w】分片是否到齐（保存闸门用它挡"半截树写盘"）；打开时置 false、块到齐置 true */
  MM.__shardComplete = true;
  MM.lazyPendingOf = lazyPendingOf;
  MM.lazyInstallHooks = lazyInstallHooks;
  MM.setLazyOpen = (on) => { MM.lazyOpen = !!on; return MM.lazyOpen; };
  /* 【tmwbjbkuk】**➕➖ 只由 `show_nodes()` 摆**（`_show_expander` 只在 show/relayout 里跑）⇒
   * 任何"没走 show_nodes 的位置变化"（拖画布、缩放、懒补层局部重排）都会让圆钮停在旧坐标。
   * 这里给一个**唯一的同步出口**：`placeExpanders()`（同一份公式），由视图变换路径按 rAF 节流调用。 */
  MM.syncExpanders = () => { try { return placeExpanders(state.jm); } catch (e) { return 0; } };

  /** 【tmwalesph】**遮挡读数（只读）** —— 让 AI 在开发渲染 / 在画布上绘制时能自查"我遮挡了没有"。
   *
   *  为什么需要：现有断言里没有"遮挡"这一项，节点大面积重叠只有人眼看得出来；AI 改完布局/绘制
   *  拿不到任何反馈 ⇒ 只能等老板截图。这个函数**只读、不改 DOM、不改数据、不阻断任何东西**：
   *  不抛错、不做门禁、不提供自动避让 —— 改不改、怎么改由人和 AI 判断（老板明确要求）。
   *
   *  口径：
   *    · 只算**可见**节点：display/visibility 正常、rect 宽高 ≥ 2px；被收起/被摘掉的不参与。
   *    · "互相遮挡" = 两个 rect **严格相交**（宽高都 > 0）；边贴边不算。
   *    · `overlapPx2` = 相交矩形面积（屏幕 CSS 像素²，已含缩放）；
   *    · `ratio` = overlapPx2 / min(areaA, areaB) —— **占较小那个节点的比例**（0–1）。
   *    · 性能：按 left 排序的扫描线（只比"左边界 < 当前右边界"的候选），5848 节点也不退化。
   */
  function occlusionReport(opts) {
    const o = opts || {};
    const minRatio = (typeof o.minRatio === 'number' && o.minRatio > 0) ? o.minRatio : 0;
    const minOverlap = (typeof o.minOverlapPx2 === 'number' && o.minOverlapPx2 > 0) ? o.minOverlapPx2 : 1;
    const topN = (typeof o.top === 'number' && o.top > 0) ? Math.floor(o.top) : 5;
    const includeBlocks = o.includeBlocks !== false;   // 默认把节点内嵌块也算进来
    const jm = state.jm;
    const empty = { project: (state.project && state.project.name) || '', visibleNodes: 0,
      pairCount: 0, involvedNodes: 0, worstRatio: 0,
      threshold: { minRatio: minRatio, minOverlapPx2: minOverlap }, top: [] };
    if (!jm || !jm.mind || !jm.mind.nodes) return empty;

    /* ① 收集可见节点的屏幕矩形（只读一次 rect，后面全算数） */
    const items = [];
    const nodes = jm.mind.nodes;
    for (const id in nodes) {
      const n = nodes[id];
      const el = n && n._data && n._data.view && n._data.view.element;
      if (!el || !el.getBoundingClientRect) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      items.push({ id: id, title: String(n.topic || '').slice(0, 40), kind: 'node', owner: null,
        l: r.left, t: r.top, r: r.right, b: r.bottom, area: r.width * r.height });
      /* 块级对象：节点里内嵌的块（图表 / mermaid / SVG / 沙箱 / 交互块…）**比标题条大得多**，
       * 老板说的"画布上大面积遮挡"多半是它们盖住了别的东西 ⇒ 一起参与判定；
       * 宿主节点与它自己的块天然相交，判据里跳过这一对（见下面 owner 过滤）。 */
      if (includeBlocks) {
        const blocks = el.querySelectorAll('.mm-embed-block');
        for (let bi = 0; bi < blocks.length; bi++) {
          const be = blocks[bi];
          const bcs = getComputedStyle(be);
          if (bcs.display === 'none' || bcs.visibility === 'hidden') continue;
          const br = be.getBoundingClientRect();
          if (br.width < 2 || br.height < 2) continue;
          items.push({ id: id + '::block' + (bi ? '#' + bi : ''),
            title: (String(n.topic || '') + '（内嵌块）').slice(0, 40), kind: 'block', owner: id,
            l: br.left, t: br.top, r: br.right, b: br.bottom, area: br.width * br.height });
        }
      }
    }
    if (items.length < 2) return Object.assign({}, empty, { visibleNodes: items.length });

    /* ② 扫描线：按左边界排序，只在"左 < 当前右"的候选里判相交（避免 n² 全量比较） */
    items.sort((a, b) => a.l - b.l);
    const pairs = [];
    const involved = Object.create(null);
    let worst = 0;
    for (let i = 0; i < items.length; i++) {
      const A = items[i];
      for (let k = i + 1; k < items.length; k++) {
        const B = items[k];
        if (B.l >= A.r) break;                       // 后面更靠右：不可能再和 A 相交
        const ox = Math.min(A.r, B.r) - Math.max(A.l, B.l);
        if (ox <= 0) continue;
        const oy = Math.min(A.b, B.b) - Math.max(A.t, B.t);
        if (oy <= 0) continue;
        const ov = ox * oy;
        if (ov < minOverlap) continue;
        /* 宿主节点 vs 它自己的块：天然相交，不算遮挡 */
        if ((A.kind === 'block' && A.owner === B.id) || (B.kind === 'block' && B.owner === A.id)) continue;
        const ratio = ov / Math.min(A.area, B.area);
        if (ratio < minRatio) continue;
        if (ratio > worst) worst = ratio;
        involved[A.id] = 1; involved[B.id] = 1;
        pairs.push({ a: A.id, aKind: A.kind, aTitle: A.title, b: B.id, bKind: B.kind, bTitle: B.title,
          overlapPx2: Math.round(ov), ratio: Math.round(ratio * 1000) / 1000,
          areaA: Math.round(A.area), areaB: Math.round(B.area) });
      }
    }
    /* ③ 按 ratio 降序（同分按面积降序 ⇒ 两次跑结果稳定） */
    pairs.sort((x, y) => (y.ratio - x.ratio) || (y.overlapPx2 - x.overlapPx2));
    return { project: (state.project && state.project.name) || '',
      visibleNodes: items.length, pairCount: pairs.length,
      involvedNodes: Object.keys(involved).length,
      worstRatio: Math.round(worst * 1000) / 1000,
      threshold: { minRatio: minRatio, minOverlapPx2: minOverlap },
      top: pairs.slice(0, topN) };
  }
  MM.occlusionReport = occlusionReport;

  /* ================= 【tmwaloe2g】AI 可"带老板看"：移动视角 + 打开面板（只读、不落盘） =================
   * 老板要的是：AI 想让老板看哪里，就直接把画布带到那里。四个动作都在这里；
   * **一律复用既有实现**（`MM.centerOnNode` / `MM.showDetail` / `MM.showAssocPage` / `MM.openFilePreview`），
   * 不写第二份定位/渲染逻辑 —— 否则"AI 打开的样子"和"用户点开的样子"会慢慢分叉。
   *
   * 三条纪律：
   *  1) **不打断用户**：用户正在拖动（画布 `mm-dragging` / 详情框 `dragging`）时，请求先**排队**
   *     （默认最多等 1200ms，每 100ms 看一次）；期间用户只要按下鼠标（pointerdown）就**放弃**这一拍，
   *     返回 `{deferred:true}`，用户继续操作不受影响。AI 想再来一次就再调一次。
   *  2) **不落盘**：视角变化只是 transform / 滚动位置，`aiView` 里**不调** scheduleViewStateSave，
   *     也不碰项目 JSON（`.view-state.json` 都不写）。
   *  3) **每个动作都给读数**：视口中心（client 坐标）与节点中心的前后值、面板 id/标题/可见性。
   */
  const AI_VIEW_WAIT_MS = 1200;
  let aiViewAborted = false;
  function aiUserBusy() {
    try {
      if (document.body && document.body.classList.contains('mm-dragging')) return true;
      if (document.querySelector('.fd-box.dragging, .draft-box.dragging')) return true;
      return false;
    } catch (e) { return false; }
  }
  /** 当前缩放（从任一节点的 rect/offset 比值得出；没有节点就按 1 算） */
  function aiScale() {
    const el = document.querySelector('jmnodes jmnode');
    if (!el || !el.offsetWidth) return 1;
    return Math.round((el.getBoundingClientRect().width / el.offsetWidth) * 1000) / 1000;
  }
  function aiNodeWidth(id) {
    const jm = state.jm;
    const n = jm && MM.adapter.available(jm) ? MM.adapter.getNode(jm, id) : null;
    const el = n && n._data && n._data.view && n._data.view.element;
    return el ? Math.round(el.getBoundingClientRect().width) : null;
  }
  /* 定位标记：黄色虚线框。样式照蓝色 mm-rubber-hit 的写法（outline + 外发光，**不改背景色**），
   * 但用**独立类名** `mm-ai-locate`，绝不与框选预览混用。
   * 何时消失：①下一次定位替换它；②6s 自动超时；③用户按下鼠标 / 敲键盘（用户接管即刻让位）。 */
  let aiLocateTimer = null;
  function aiLocateOff() {
    if (aiLocateTimer) { clearTimeout(aiLocateTimer); aiLocateTimer = null; }
    const el = document.querySelector('jmnode.mm-ai-locate');
    if (el) el.classList.remove('mm-ai-locate');
  }
  function aiLocateOn(id, ms) {
    aiLocateOff();
    const el = document.querySelector('jmnode[nodeid="' + id + '"]');
    if (!el) return { marked: false, reason: 'no-element' };
    el.classList.add('mm-ai-locate');
    const cs = getComputedStyle(el);
    aiLocateTimer = setTimeout(aiLocateOff, (typeof ms === 'number' && ms > 0) ? ms : 6000);
    document.addEventListener('pointerdown', aiLocateOff, { capture: true, once: true });
    document.addEventListener('keydown', aiLocateOff, { capture: true, once: true });
    return { marked: true, outlineColor: cs.outlineColor, outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth, boxShadow: cs.boxShadow, autoOffMs: ms || 6000 };
  }

  /** 懒建树下"深层节点可能还没挂到 jsMind"（子树在 pendingSubtrees 里）。
   *  做法：先在 pending 的**原始子树**里找出到目标的祖先链，再逐层 `lazyMaterializeOne` 补出来
   *  （每次只补一层、只重排一次 —— 与双击展开同一条路，不会把整棵树挂上来）。 */
  async function aiEnsureNode(id) {
    const get = () => { const j = state.jm; return (j && MM.adapter.available(j)) ? MM.adapter.getNode(j, id) : null; };
    if (get()) return get();
    const pending = state.pendingSubtrees || {};
    const chain = [];
    const walk = (node, path) => {
      if (!node || chain.length) return;
      if (String(node.id) === String(id)) { chain.push.apply(chain, path); return; }
      const kids = Array.isArray(node.children) ? node.children : [];
      for (let i = 0; i < kids.length; i++) walk(kids[i], path.concat([String(node.id)]));
    };
    Object.keys(pending).forEach((pid) => { if (!chain.length) walk({ id: pid, children: pending[pid] }, [pid]); });
    if (!chain.length) return get();                      // 连原始数据里都没有：如实报"没有这个节点"
    for (let i = 0; i < chain.length; i++) {
      const pid = chain[i];
      try { if (MM.lazyMaterializeOne) MM.lazyMaterializeOne(pid); } catch (e) { /* 补不动就停在这一层 */ }
      await new Promise((r) => setTimeout(r, 60));
    }
    return get();
  }

  function aiViewCenter() {
    const p = document.getElementById('mindmap-container');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }
  function aiNodeCenter(id) {
    const jm = state.jm;
    const n = jm && MM.adapter.available(jm) ? MM.adapter.getNode(jm, id) : null;
    const el = n && n._data && n._data.view && n._data.view.element;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2) return null;
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }
  /** 排队等用户空闲；用户中途按下鼠标 ⇒ 放弃（返回 false） */
  async function aiWaitIdle(ms) {
    aiViewAborted = false;
    const until = Date.now() + (typeof ms === 'number' ? ms : AI_VIEW_WAIT_MS);
    const onDown = () => { aiViewAborted = true; };
    document.addEventListener('pointerdown', onDown, true);
    try {
      while (aiUserBusy()) {
        if (aiViewAborted || Date.now() >= until) return false;
        await new Promise((r) => setTimeout(r, 100));
      }
      return !aiViewAborted;
    } finally {
      document.removeEventListener('pointerdown', onDown, true);
    }
  }

  const aiView = {
    /** 当前视角读数（不改任何东西） */
    state() {
      const c = aiViewCenter();
      const jm = state.jm;
      return { project: (state.project && state.project.name) || '', viewportCenter: c,
        zoom: (typeof MM.getZoom === 'function' ? MM.getZoom() : null),
        visibleNodes: [].filter.call(document.querySelectorAll('jmnode'), (e) => {
          const cs = getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden'; }).length,
        busy: aiUserBusy() };
    },
    /** 把某节点带到视口中央。opts.always=true 时即使已完整可见也居中（默认 true：AI 说了算） */
    async focusNode(id, opts) {
      const before = { viewportCenter: aiViewCenter(), nodeCenter: aiNodeCenter(id) };
      const ok0 = await aiWaitIdle(opts && opts.waitMs);
      if (!ok0) return { ok: false, deferred: true, reason: 'user-busy', before, after: aiViewCenter() };
      if (typeof MM.centerOnNode !== 'function') return { ok: false, reason: 'no-centerOnNode', before };
      const ensured = await aiEnsureNode(id);
      if (!ensured) return { ok: false, reason: 'no-node', node: id, before, after: aiViewCenter() };
      MM.centerOnNode(id, { always: !(opts && opts.always === false) });
      await new Promise((r) => setTimeout(r, 60));     // 等一拍 transform 落 DOM 再量
      /* 【tmwaokuut · 症状①】"定位后缩得太小"：centerOnNode 会把整个子树塞进视口 ⇒ 节点被缩成一条。
       * 口径：节点屏幕宽 ≥ max(120px, 视口宽 × 8%) 才算"看得清"；不够就**放大**（最多 3×，不无限放大），
       * 放大后再居中一次（绕中心缩放会带走位置）。 */
      const panel = document.getElementById('mindmap-container');
      const vw = panel ? panel.getBoundingClientRect().width : 0;
      const minW = Math.max(120, Math.round(vw * 0.08));
      const w0 = aiNodeWidth(id);
      let factor = 1;
      /* 上限 6x：极端缩小(缩到 0.3)时要放大约 3.3x 才够 120px，卡在 3x 会差 13px。 */
      if (w0 && w0 < minW) factor = Math.min(6, Math.max(1, Math.round(((minW + 2) / w0) * 100) / 100));
      if (factor > 1 && typeof MM.zoomViewAt === 'function') {
        MM.zoomViewAt(NaN, NaN, factor, 0.15, 4);      // px/py 传非有限值 ⇒ 以视口中心为锚点缩放
        await new Promise((r) => setTimeout(r, 60));
        MM.centerOnNode(id, { always: true });
        await new Promise((r) => setTimeout(r, 60));
      }
      const mark = aiLocateOn(id, opts && opts.markMs);
      return { ok: true, node: id, moved: true,
        before: before,
        after: { viewportCenter: aiViewCenter(), nodeCenter: aiNodeCenter(id) },
        zoom: { scale: aiScale(), factorApplied: factor },
        nodeWidth: { before: w0, after: aiNodeWidth(id), minAcceptable: minW },
        mark: mark,
        note: factor > 1 ? ('视野已移动并放大 ' + factor + '×') : '视野已移动' };
    },
    /** 打开节点详情框（复用用户点节点的那条路） */
    async openDetail(id, opts) {
      const before = aiViewCenter();
      const ok0 = await aiWaitIdle(opts && opts.waitMs);
      if (!ok0) return { ok: false, deferred: true, reason: 'user-busy', before };
      const node = await aiEnsureNode(id);
      if (!node) return { ok: false, reason: 'no-node', id: id };
      if (typeof MM.showDetail !== 'function') return { ok: false, reason: 'no-showDetail' };
      MM.showDetail(node);
      await new Promise((r) => setTimeout(r, 80));
      const box = document.querySelector('.float-detail:not([style*="display: none"])');
      /* 【tmwaokuut · 症状②】"详情与节点都要看得清"：
       *  ① 先把节点带进视口中心（不放大——放大是 focus 的事，详情这里只需要"看得见"）；
       *  ② 量两者矩形：若相交或详情框出界 ⇒ 把框挪到**空间更大的那一侧**并夹进视口。
       * 只动框的 style.left/top（界面位置，不写数据、不落盘）。 */
      let laidOut = false;
      const panel = document.getElementById('mindmap-container');
      const pr = panel ? panel.getBoundingClientRect() : null;
      const nodeEl = node._data && node._data.view && node._data.view.element;
      /* 框比视口还大时（用户之前拉过大）根本没法"两者都在视口内" ⇒ 先把它夹到能放下的尺寸。
       * 只改这一次打开时的内联尺寸，不写数据。 */
      if (pr && box) {
        const br0 = box.getBoundingClientRect();
        /* 收窄到 0.32/0.55：节点居中时（视口 916 宽、节点 249 宽）再宽的框没有地方放 ——
         * 只会和节点重叠，读数就是 intersects=true。 */
        const maxW = Math.round(pr.width * 0.32);
        const maxH = Math.round(pr.height * 0.38);   // box height clamp: keep it below the node inside the viewport
        if (br0.width > maxW || br0.height > maxH) {
          box.style.width = Math.min(br0.width, maxW) + 'px';
          box.style.height = Math.min(br0.height, maxH) + 'px';
          await new Promise((r) => setTimeout(r, 60));
        }
      }
      /** 不相交且都在视口内才算"看得清"：先按侧边可用空间收窄框宽，再与节点**横向并排**。
       *  为什么横向：竖直方向放不下（节点在视口中段、框一高就顶出视口底部），横向一定能放
       *  —— 视口宽 > 节点宽 + 最小可读框宽。位移用 transform（框子自己的定位逻辑不碰它）。 */
      const tryLayout = () => {
        if (!pr || !box || !nodeEl) return false;
        box.style.removeProperty('transform');
        let nr = nodeEl.getBoundingClientRect();
        let br = box.getBoundingClientRect();
        const spaceRight = pr.right - nr.right;
        const spaceLeft = nr.left - pr.left;
        const toRight = spaceRight >= spaceLeft;
        const avail = Math.max(240, (toRight ? spaceRight : spaceLeft) - 20);
        if (br.width > avail) {
          box.style.setProperty('width', Math.round(avail) + 'px', 'important');
          box.style.removeProperty('transform');
          br = box.getBoundingClientRect();
        }
        const inter0 = Math.min(nr.right, br.right) - Math.max(nr.left, br.left) > 0
          && Math.min(nr.bottom, br.bottom) - Math.max(nr.top, br.top) > 0;
        const out0 = br.left < pr.left + 4 || br.top < pr.top + 4
          || br.right > pr.right - 4 || br.bottom > pr.bottom - 4;
        if (!inter0 && !out0) return false;
        let targetLeft = toRight ? (nr.right + 12) : (nr.left - 12 - br.width);
        targetLeft = Math.max(pr.left + 8, Math.min(targetLeft, pr.right - br.width - 8));
        const targetTop = Math.max(pr.top + 8, Math.min(nr.top, pr.bottom - br.height - 8));
        const dx = Math.round(targetLeft - br.left);
        const dy = Math.round(targetTop - br.top);
        box.style.setProperty('transform', 'translate(' + dx + 'px,' + dy + 'px)', 'important');
        return true;
      };
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!tryLayout()) break;
        laidOut = true;
        await new Promise((r) => setTimeout(r, 140));   // 让框自己的 40ms 重定位跑完再量
      }
      const nr2 = node._data && node._data.view && node._data.view.element
        ? node._data.view.element.getBoundingClientRect() : null;
      const br2 = box ? box.getBoundingClientRect() : null;
      const intersects = !!(nr2 && br2
        && Math.min(nr2.right, br2.right) - Math.max(nr2.left, br2.left) > 0
        && Math.min(nr2.bottom, br2.bottom) - Math.max(nr2.top, br2.top) > 0);
      const inView = (r) => !!(r && pr && r.left >= pr.left - 1 && r.top >= pr.top - 1
        && r.right <= pr.right + 1 && r.bottom <= pr.bottom + 1);
      const rectOf = (r) => r ? { x: Math.round(r.left), y: Math.round(r.top),
        w: Math.round(r.width), h: Math.round(r.height) } : null;
      return { ok: true, panel: 'detail', nodeId: id, nodeTitle: String(node.topic || ''),
        boxId: box ? box.dataset.boxId || null : null,
        nodeRect: rectOf(nr2), boxRect: rectOf(br2),
        intersects: intersects, bothInViewport: inView(nr2) && inView(br2),
        laidOut: laidOut,
        viewportCenter: aiViewCenter() };
    },
    /** 打开关联笔记（给 assocId 直接开；给 nodeId 则取该节点的第一篇关联笔记） */
    async openAssoc(assocId, anchorNodeId, opts) {
      const ok0 = await aiWaitIdle(opts && opts.waitMs);
      if (!ok0) return { ok: false, deferred: true, reason: 'user-busy' };
      if (typeof MM.showAssocPage !== 'function') return { ok: false, reason: 'no-showAssocPage' };
      let assoc = null;
      let list = [];
      try {
        const pname = (state.project && state.project.name) || '';
        if (window.desktop && window.desktop.app && window.desktop.app.assoc && pname) {
          const res = await window.desktop.app.assoc(pname, anchorNodeId || null);
          list = (res && res.items) || [];
        }
      } catch (e) { /* 取不到就当没有 */ }
      if (list.length) assoc = list.filter((a) => a.id === assocId)[0] || (assocId ? null : list[0]);
      /* 这个节点上没有 → 再按 id 在**全项目**的关联笔记里找一次（AI 通常手里只有 assocId） */
      if (!assoc && assocId) {
        try {
          const pname2 = (state.project && state.project.name) || '';
          if (window.desktop && window.desktop.app && window.desktop.app.assoc && pname2) {
            const res2 = await window.desktop.app.assoc(pname2, null);
            const all = (res2 && res2.items) || [];
            assoc = all.filter((a) => a.id === assocId)[0] || null;
            if (assoc) list = all;
          }
        } catch (e) { /* 忽略 */ }
      }
      if (!assoc && assocId) return { ok: false, reason: 'assoc-not-found', assocId: assocId, listed: list.length };
      if (!assoc) return { ok: false, reason: 'no-assoc-on-node', anchorNodeId: anchorNodeId };
      const anchor = anchorNodeId ? await aiEnsureNode(anchorNodeId) : null;
      const box = MM.showAssocPage(assoc, anchor);
      await new Promise((r) => setTimeout(r, 80));
      return { ok: !!box, panel: 'assoc', assocId: assoc.id,
        title: assoc.effectiveTitle || assoc.title || assoc.id,
        boxId: box && box.el ? (box.el.dataset.boxId || null) : null,
        listedOnNode: list.length };
    },
    /** 打开节点的附件 / 图片预览 */
    async openFilePreview(nodeId, rel, opts) {
      const ok0 = await aiWaitIdle(opts && opts.waitMs);
      if (!ok0) return { ok: false, deferred: true, reason: 'user-busy' };
      const node = await aiEnsureNode(nodeId);
      if (!node) return { ok: false, reason: 'no-node', nodeId: nodeId };
      if (typeof MM.openFilePreview !== 'function') return { ok: false, reason: 'no-openFilePreview' };
      const files = (node.files || (node.data && node.data.files) || []).map((f) => f.file);
      let target = rel;
      if (!target && files.length) target = files[0];
      if (!target) return { ok: false, reason: 'no-attachment', nodeId: nodeId, files: files };
      MM.openFilePreview(node, target);
      await new Promise((r) => setTimeout(r, 120));
      const panel = document.querySelector('#file-preview, .fp-box, #fp-title');
      const title = document.getElementById('fp-title');
      const shown = !!(panel && (panel.offsetWidth || panel.offsetHeight
        || (panel.closest && panel.closest('[style*="display: none"]') === null)));
      return { ok: true, panel: 'file-preview', nodeId: nodeId, file: target,
        title: title ? String(title.textContent || '') : null, visible: shown,
        available: files };
    }
  };
  aiView.locateOff = () => { aiLocateOff(); return true; };
  MM.aiView = aiView;


  function serializeTree() {
    const jm = state.jm;
    if (!jm) return null;
    /* 原生（raw）节点的遍历：只用于"没喂给 jsMind 的那层"——它们没有 jsMind 的 `_data` 包装，
     * 字段直接平铺在对象上。字段白名单与下面 walk 的**同一套**（少一个就是保存丢字段）。 */
    const rawWalk = (r) => {
      const o = { id: r.id, topic: r.topic, expanded: r.expanded !== false };
      ['detail', 'tags', 'images', 'files', 'links', 'background',
        'localPath', 'qa', 'origin', 'items'].forEach(function (k) {
        if (r[k] !== undefined && r[k] !== null) o[k] = r[k];
      });
      const kids = (Array.isArray(r.children) ? r.children : []).map(rawWalk);
      if (kids.length) o.children = kids;
      return o;
    };
    const walk = (n) => {
      const out = { id: n.id, topic: n.topic, expanded: n.expanded !== false };
      if (n.data) {
        if (n.data.detail) out.detail = n.data.detail;
        if (Array.isArray(n.data.tags) && n.data.tags.length) out.tags = n.data.tags;
        if (Array.isArray(n.data.images) && n.data.images.length) out.images = n.data.images;
        if (Array.isArray(n.data.files) && n.data.files.length) out.files = n.data.files;
        if (Array.isArray(n.data.links) && n.data.links.length) out.links = n.data.links;
        if (n.data.background) out.background = n.data.background;
        // 本机文件夹路径：**必须在这里平铺**，否则界面保存（整树写回）会把这个字段丢掉 ——
        // 与曾经"保存不丢 assoc"是同一类静默数据丢失（有专门的冒烟断言守着）。
        if (n.data.localPath) out.localPath = n.data.localPath;
        // AI 问答记录（可选字段，见 docs/DATA-FORMAT.md §2.7）：**同理必须平铺**。
        // 漏了它的后果比 localPath 更重：`qa` 是"这段结论是哪次 AI 交流得来的"，而 AI 问答落盘
        // 走的是 CLI（外部写盘）—— 只要用户随后在界面上按一次保存（整树写回），刚落盘的问答记录
        // 就会被**静默抹掉**，而界面上一切正常（`scripts/smoke/38-ai-落盘.js` 断言⑤专治这一条）。
        if (Array.isArray(n.data.qa) && n.data.qa.length) out.qa = n.data.qa;
        // 来源指纹（可选字段，见 docs/DATA-FORMAT.md §2.8）：**同理必须平铺**。
        // 它是"这份文档导过没有"的唯一判据（导入幂等闸门靠它），而导入走的是 CLI（外部写盘）——
        // 只要用户随后在界面上按一次保存（整树写回），import-project/import-md 留下的 origin
        // 就会被**静默抹掉** ⇒ 同一份文档又能被导入第二遍（正是本批要治的那个缺陷）。
        // 与 qa / localPath 同一类，判据在 `scripts/smoke/27-import-doc.js`。
        // 只在有值时写（保持旧形状：没导入过的节点与老文件零差异）。
        if (n.data.origin && typeof n.data.origin === 'object') out.origin = n.data.origin;
        // 条目层（v3）：**原样平铺，一个字节都不改**。
        // 为什么必须在这里（同一处漏字段的三个先例：qa / localPath / origin）：
        //   条目层的**真源就是 `items`**，`detail` 只是它的落盘派生缓存（docs/ITEM-MODEL.md §2）；
        //   界面保存是**整树写回**（`serializeTree` 手挑字段）—— 漏掉这一行，用户按一次保存
        //   （或 Ctrl+Z/重做走同一份快照）就会把整层条目**静默抹掉**：节点退回 v2、detail 还在
        //   ⇒ **没有任何门禁会红**，而条目级 id/src/verified/tags 永久丢失。
        // ⚠️ 下划线键（`_container`/`_groupStart`/`_gap`/`_tail`）**一并原样带回去**：它们是
        //   解析期事实、由 CLI 写入，界面**只负责搬运**，不许自己决定删或补（去留是契约问题）。
        // ⚠️ 判据是 `Array.isArray`：空数组 `[]` 也是"有 items"（= 已条目化，见契约 §2），
        //   必须写回；不是数组/不在场 ⇒ **一个字节都不写**（v2 项目与旧文件逐字节零差异）。
        if (Array.isArray(n.data.items)) out.items = n.data.items;
        if (n.data.detailMode) out.detailMode = n.data.detailMode;
        /* 节点形状（可选字段，`rect | diamond | round`；缺省 `rect`）：**只在非 rect 时才写这个键**。
         * 为什么条件写回（与 rootMode / layout / themeOffsets 同一套手法）：
         *   "缺省档逐字节不变"是本工程的老判据 —— 无条件写会让**每一个旧项目**保存一次就多出
         *   `shape:"rect"`（旧文件被改写、diff 全红），而它们的语义其实一点没变。
         * 形状只影响**视觉与包围盒估算**，不改布局算法（见 `renderer/render-receipt.js` 的
         * 「节点形状的几何口径」）。类名/写回的取值口径也只那一处（`MM.NODE_SHAPES`）。 */
        if (n.data.shape && n.data.shape !== 'rect') out.shape = n.data.shape;
        /* 内嵌块（可选字段 `embed`，形状见 `renderer/embed-block.js` 的头注释）：**有才写、原样平铺**。
         * 漏了它 = "界面保存一次，块全没了" —— 正是本工程栽过五次的形态（qa / localPath / origin /
         * items / detailMode）。反过来无条件写会让每个旧项目多出一个 `embed` 空壳
         * ⇒ 破"缺省档逐字节不变"，所以判据是"**在场且是对象**"。 */
        if (n.data.embed && typeof n.data.embed === 'object' && !Array.isArray(n.data.embed)) out.embed = n.data.embed;
      }
      /* 【懒建树】遍历时把**没喂给 jsMind 的那层**合并回来（纯读，不 mutate jm —— 上一版就在这挂死）。 */
      const pend = (typeof lazyPendingOf === 'function') ? lazyPendingOf(n.id) : null;
      const kids = (n.children || []).map(walk).concat(pend ? pend.map(rawWalk) : []);
      if (kids.length) out.children = kids;
      return out;
    };
    const root = MM.adapter.getRoot(jm);
    // 树偏移（框选后拖动 / 拖动子树的结果）：**向视图层要**（唯一真源在 app-view.js 的 treeOffsets），
    // 只写非零项 ⇒ 没拖过的项目与旧文件零差异（与 rootMode / layout 同一套"条件写回"手法）。
    // 两个键**同一处实现、按树结构分桶**（顶层主题 / 更深的子树根，见 app-view.js 的 collectOffsets）：
    //   · themeOffsets（2026-10-08 起）：顶层主题的偏移；
    //   · nodeOffsets （2026-10-14 起，R2 期 1）：更深的节点/子树根的偏移。
    // ⚠️ 两个都必须**条件写回**（非空才写）：无条件写会让每个项目保存一次就多出一个空键
    //   ⇒ 破"默认档逐字节不变"（这正是本期注入②要判红的那一处）。
    const themeOffsets = (MM.getTreeOffsets && MM.getTreeOffsets()) || {};
    const nodeOffsets = (MM.getNodeOffsets && MM.getNodeOffsets()) || {};
    /* 视图平移缩放（2026-11-05 · 卡 tmw386o43）：**只在非初始档时写**（与 rootMode / layout /
     * offsets 同一套"条件写回"手法 ⇒ 没动过视图的项目逐字节不变）。
     * 它是**旁路文件缺位时的兜底**：视图态的界面真源是 `projects/<项目>/.view-state.json`，
     * 但"换台机器/旁路被删"时，项目 JSON 里这一份至少还能把视野还原回来。 */
    const vp = window.fdView || { x: 0, y: 0, s: 1 };
    const viewX = Number(vp.x) || 0, viewY = Number(vp.y) || 0, viewS = Number(vp.s) || 1;
    const viewKey = (viewX || viewY || viewS !== 1) ? { view: { x: viewX, y: viewY, s: viewS } } : {};
    const out = {
      meta: {
        name: state.project ? state.project.name : '未命名项目',
        author: '',
        // 版本号单源：读共享核心 src/config.js 的 APP_VERSION（index.html 已先加载）。
        // 历史上此处硬编码 '0.13.0'，导致界面每次保存都把 meta.version 回写成陈旧版本。
        version: (window.MMConfig && window.MMConfig.APP_VERSION) || '0.0.0',
        // 版本号**继承载入时那一份**（见 metaFormatVersion 的说明）：写死 2 ⇒ 界面保存会把
        // v3（条目层）项目静默降级成 v2。载入时没有这个键 ⇒ 仍是 2（不凭空造 3）。
        formatVersion: metaFormatVersion,
        // 主题模式（顶层主题互相独立）需持久化，否则重新打开会退回单中心
        ...(state.rootMode === 'themes' ? { rootMode: 'themes' } : {}),
        // 主题布局（左右分侧）需持久化，否则重新打开会退回全右侧堆叠
        ...(state.metaLayout ? { layout: state.metaLayout } : {}),
        ...(state.metaReadOnly ? { readOnly: true } : {}),   /* 【tmwc7l2gb】只读标记必须写回 */
        // 树偏移同理：不写回就等于"拖了白拖"（用户报的正是"框选后的移动无法保存"）
        ...(Object.keys(themeOffsets).length ? { themeOffsets } : {}),
        ...(Object.keys(nodeOffsets).length ? { nodeOffsets } : {}),
        ...viewKey
      },
      format: 'node_tree',
      data: walk(root)
    };
    // 关联笔记不属于节点树，必须在这里原样带出；否则保存即丢（仅在非空时写，保持旧形状）
    if (Array.isArray(state.assoc) && state.assoc.length) out.assoc = state.assoc;
    /* 自由画布·拖拽连线（`graph.edges`）：**只在真有边时才写 `graph` 这个键**。
     * 判据是 `MM.listEdges(edgeGraph).length`（真值即"有边"），**不是**"edgeGraph 非空"：
     * `graph` 里还可能带着层带 / 容器 / 标注（那些由导入侧写、本界面只负责搬运），
     * 而**没有边**的项目序列化后必须与旧文件**逐字节相同**（"默认档零噪声"那条判据）。
     * `stripEmptyGraph` 再兜一次：空数组的 `edges` 连键都去掉；整张图没有实义内容 ⇒ 返回 `null` ⇒ 不写。
     * ⚠️ 这里只判 `MM.listEdges` **存在**：`listEdges` 与 `stripEmptyGraph` 同在 `edge-store.js` 里，
     * 有前者就必有后者（该文件在 index.html 里先于本文件加载），所以不必再逐个探一遍。 */
    if (MM.listEdges && MM.listEdges(edgeGraph).length) {
      const sg = MM.stripEmptyGraph(edgeGraph);
      if (sg) out.graph = sg;
    }
    return out;
  }

  /* ================= 渲染 ================= */
  /* ================= 节点标题的行内 Markdown =================
   * 源笔记的标题常带 `**加粗**`（如 `## **sysfs文件系统**`），导入后 topic 里就是**字面量** ——
   * 直接显示成 `**sysfs文件系统**` 既难看又占宽。这里做**渲染期**的行内转换（加粗 / 行内代码）。
   *
   * ⚠️ 转换只发生在 DOM 层，**绝不写回数据**：
   *   `serializeTree()` 读的是 jsMind 节点的 topic（原文）—— 若把 `<strong>` 塞进 jsMind 数据，
   *   界面一保存就会把 HTML 写进 topic（静默污染数据）。所以这里改的是渲染出来的 `jmnode` 元素。
   * 幂等：转换后再读 `textContent` 已不含标记（`<strong>x</strong>` 的 textContent 是 `x`），
   *   重复调用不会二次转义；jsMind 重建该节点元素时会重新写回原文，下次调用再转一次。
   * 顺带修好一类老问题：topic 里含 `<`/`&` 的字面文本（支持 HTML 的模式下本来会被当标签解析），
   *   现在统一先整体转义再还原两种行内语法。 */
  const TOPIC_INLINE_RE = /\*\*[^*\n]+\*\*|`[^`\n]+`/;
  function topicMarkup(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`\n]+)`/g, '<code>$1</code>');
  }

  /* 全工程**唯一**的两处 Markdown 渲染口（用户反馈「很多地方**字面量**没渲染成粗体」）——
   *   · `mdInline`：**一行**里的加粗/行内代码（标题、列表项、标签）⇒ 只做行内替换，先整体转义 ✓；
   *   · `mdBlock`：**整段** Markdown（AI 的回答、笔记正文）⇒ 走 `src/convert.js` 的 markdownToHtml ✓
   *     （与 `--note-md` 导入走的是同一个转换器 ⇒ 一份实现、两种来源表现一致 ✓）。
   * ⚠️ 两者都**只作用于 DOM**，绝不写回数据（`serializeTree` 读的是原文 ✓，见上面 topic 的说明）。 */
  function mdInline(text) { return topicMarkup(text); }
  function mdBlock(text) {
    const s = String(text == null ? '' : text);
    if (window.MMConvert && window.MMConvert.markdownToHtml) {
      try {
        const html = window.MMConvert.markdownToHtml(s);
        if (html) return html;
      } catch (e) { /* 转换失败退回行内渲染 —— 宁可少渲染，不可整段丢失 ✗ */ }
    }
    return topicMarkup(s).replace(/\n/g, '<br>');
  }

  function applyTopicMarkup(jm) {    const host = (jm && jm.view && jm.view.e_panel) || document.getElementById('jsmind_container');
    if (!host) return 0;
    let n = 0;
    host.querySelectorAll('jmnode').forEach((el) => {
      const plain = el.textContent;
      if (!plain || !TOPIC_INLINE_RE.test(plain)) return;
      el.innerHTML = topicMarkup(plain);
      n++;
    });
    return n;
  }

  /* ================= 节点形状（`rect | diamond | round`）的**界面侧** =================
   * 分工（一份事实只写一处，别在第二处拼字符串）：
   *   · 「形状有哪些 / 形状 → 类名 / 形状 → 视觉多边形」→ `renderer/render-receipt.js`
   *     （**几何单源**；本文件只用 `MM.NODE_SHAPES` / `MM.shapeClass` / `MM.shapeOf`）；
   *   · 「贴到 DOM」→ **`renderer/node-shape.js`**（类 + `data-mm-shape`，量节点那一侧读后者）。
   *     抽出去的理由：草稿页 `renderer/draft-map.html` 按设计不加载本文件，却也要贴形状
   *     ⇒ 那是**两个窗口共用的一份**实现，不是主窗独占的能力。本文件**不再保留贴类逻辑**
   *     （同一件事只有一处实现；本文件里出现第二份就是回归）；
   *   · 「改哪个节点」→ `MM.setNodeShape`（**唯一写入口**，右键菜单调它）；
   *   · 「写回数据」→ `serializeTree` 里那一条（**非 rect 才写键**）。
   * 为什么形状**不改布局**：jsMind 量的是 clientWidth/Height，而两种形状都只用 paint 级别手段
   * （`clip-path` / `border-radius`，见 `renderer/style.css`）⇒ 盒子尺寸一个像素不变 ⇒
   * 节点位置、连线端点、拖拽热区全都还是原来那套数（＝"只影响视觉与包围盒估算"）。
   */
  const NODE_SHAPES = MM.NODE_SHAPES || Object.freeze(['rect', 'diamond', 'round', 'circle']);

  /* 「当前导图」是**本窗**的态（`state.jm`），`renderer/node-shape.js` 不认识它（草稿窗没有 state）。
   * 在这里注册一次缺省实例 ⇒ `MM.applyNodeShapes()` **不带参数**时（`app-view.js` 每次布局之后
   * 就是这么调的）取的仍是 `state.jm`，与抽取前**逐字相同**。注册只存一个取值器，
   * 加载期不读 state（那时还没有树）。 */
  MM.nodeShape.setDefaultMind(function () { return state.jm; });

  /** 一个节点 / 节点 id 的形状（口径 = `MM.shapeOf`；模块没加载时退回 rect，不抛）。 */
  function nodeShapeOf(nodeOrId) {
    let data = null;
    if (typeof nodeOrId === 'string') {
      const n = state.jm && MM.adapter ? MM.adapter.getNode(state.jm, nodeOrId) : null;
      data = n && n.data;
    } else if (nodeOrId && typeof nodeOrId === 'object') {
      data = nodeOrId.data || nodeOrId;
    }
    const raw = data && data.shape;
    if (MM.shapeOf) return MM.shapeOf({ shape: raw });
    return NODE_SHAPES.indexOf(raw) >= 0 ? raw : 'rect';
  }

  /* 「把形状贴到 DOM」的**实现**不在这里 —— 在 `renderer/node-shape.js`（`MM.applyNodeShapes` /
   * `MM.applyShapeToEl`）。抽取前的两份函数体（applyShapeToEl / applyNodeShapes）**整体删除**，
   * 只留上面那次 `setDefaultMind` 注册（本文件对它的贡献只有"缺省实例 = state.jm"这一件事）。
   * 调用点一律写 `MM.applyNodeShapes(jm)` —— 形参、返回值、幂等语义与抽取前逐字相同。 */

  /** **唯一写入口**：改一个节点的形状并立刻落到 DOM（右键菜单 → 这里）。
   *  `rect` ⇒ **把键删掉**（缺省不写键 ⇒ "没设过形状"与"设回矩形"在盘上完全一样）。
   *  形状不改布局 ⇒ 不重排、不必重算连线（两种形状的端点都在矩形四条边的中点上，同一个点）。
   *  @returns {{ok:boolean, shape?:string, before?:string, reason?:string}} */
  function setNodeShape(nodeId, shape) {
    const want = String(shape == null ? '' : shape);
    if (NODE_SHAPES.indexOf(want) < 0) {
      return { ok: false, reason: '形状只认 ' + NODE_SHAPES.join(' / ') + '（收到 ' + JSON.stringify(shape) + '）' };
    }
    const jm = state.jm;
    const node = jm && MM.adapter ? MM.adapter.getNode(jm, nodeId) : null;
    if (!node) return { ok: false, reason: '找不到节点：' + nodeId };
    const before = nodeShapeOf(node);
    if (!node.data) node.data = {};                 // jsMind 的 node.data 一定是对象；防御性兜底
    if (want === 'rect') delete node.data.shape;
    else node.data.shape = want;
    MM.applyNodeShapes(jm);
    __rmArk('afterNodeShapes');
    /* 判脏不必另外动手：`serializeTree` 会把这个键带进快照 ⇒ `isDirty()` 自己就变 true
     * （与 `edgeCommit` 同一条口径：写数据 → 快照比较 → 脏）。 */
    const word = want === 'rect' ? '矩形（缺省）' : (want === 'diamond' ? '菱形' : '圆角');
    setStatus('「' + (node.topic || nodeId) + '」的形状：' + word + (before === want ? '（未变化）' : '（记得保存）'));
    return { ok: true, shape: want, before: before };
  }

  /* ================= 内嵌块（`node.data.embed`）的**唯一写入口** =================
   * 形状/消毒/渲染全在 `renderer/embed-block.js`（那个文件只管**画**，不写盘）；
   * 写数据只有这一个函数 —— 与 `edgeCommit`（写边）、`setNodeShape`（写形状）同一条纪律：
   * **一物一入口**，否则"谁把 embed 改坏了"永远查不出来。
   * 本轮**没有界面入口**（下一单接右键/详情面板），它是给"菜单/import/自检"用的。
   * @param {string} nodeId
   * @param {object|null} embed  `{kind,src,w,h}`；传 `null`/`undefined` ⇒ **删掉**这个键
   * @returns {{ok:boolean, embed?:object|null, reason?:string}}
   */
  function setNodeEmbed(nodeId, embed) {
    const jm = state.jm;
    const node = jm && MM.adapter ? MM.adapter.getNode(jm, nodeId) : null;
    if (!node) return { ok: false, reason: '找不到节点：' + nodeId };
    if (!node.data) node.data = {};
    if (embed === null || embed === undefined) {
      delete node.data.embed;
    /* 【tmw58zq8i】标题被 2 行封顶后，全文靠 hover：把 topic 写进节点元素的 title（jsMind 不写）。 */
    try {
      for (const nid in jm.mind.nodes) {
        const n = jm.mind.nodes[nid];
        const el = n && n._data && n._data.view && n._data.view.element;
        if (el && el.setAttribute) el.setAttribute('title', n.topic || '');
      }
    } catch (e) { /* 悬停提示失败不影响布局 */ }
      setStatus('已去掉「' + (node.topic || nodeId) + '」的内嵌块（记得保存）');
      return { ok: true, embed: null };
    }
    if (typeof embed !== 'object' || Array.isArray(embed)) {
      return { ok: false, reason: 'embed 必须是对像 {kind,src,w,h}（收到 ' + JSON.stringify(embed) + '）' };
    }
    /* 校验只认 `embed-block.js` 那一份（`embedOf`）—— 这里不重写一遍规则 */
    const info = MM.embedOf ? MM.embedOf({ embed: embed }) : { present: true, ok: true };
    if (info.present === false) return { ok: false, reason: 'embed 形状不对' };
    /* 字段白名单（**按 kind 各自带上正文**，别把整个 embed 平铺进来）：
     *   · `svg` / `mermaid` 的正文是 `src`；`layered` 是 `layers`；`chart` 是 `chart`+`data`（新三型还有
     *     `axes/series/min/max/value/nodes/links`）；`ui` 是 `ui`+`items`…；`sandbox` 是 `html`。
     *   ⚠️【2026-11-06 真帧抓到】原来这里只带 `src`/`layers` ⇒ **界面上「插入图表块（示例）」是坏的**：
     *     右键菜单调 `setNodeEmbed(nodeId,{kind:'chart',chart:'bar',data:[…]})`，而白名单把 `chart`/`data`
     *     **悄悄丢掉**，落盘成 `{kind:'chart', w, h}` ⇒ 块里显示「渲染失败：不认识的图表类型 ""」。
     *     `ui` / `sandbox` 两块同理（它们的正文更不在 src/layers 里）。
     *   正文一律**深拷贝**（直接存调用方那个数组 = 让外部还能改我们的数据）。 */
    const KIND_FIELDS = {
      svg: ['src'], mermaid: ['src'], layered: ['layers'],
      chart: ['chart', 'data', 'title', 'axes', 'series', 'min', 'max', 'value', 'step', 'label', 'nodes', 'links'],
      ui: ['ui', 'items', 'title', 'min', 'max', 'value', 'step', 'label'],
      sandbox: ['html', 'title'],
      frame: ['rows', 'cols', 'cells']
    };
    const next = { kind: embed.kind };
    (KIND_FIELDS[embed.kind] || ['src']).forEach((k) => {
      if (embed[k] === undefined) return;
      try { next[k] = JSON.parse(JSON.stringify(embed[k])); }
      catch (e) { /* 不可序列化的字段就跳过（下面 embedOf 会判它坏在哪） */ }
    });
    if (embed.w !== undefined) next.w = embed.w;
    if (embed.h !== undefined) next.h = embed.h;
    /* 收纳态（`collapsed:true`）：**只在为 true 时写这个键** —— 缺省不写键是数据契约
     * （`false` 与"没有这个键"必须逐字节相同，否则每个块都会多出一个 `collapsed:false`）。 */
    if (embed.collapsed === true) next.collapsed = true;
    node.data.embed = next;
    const r = MM.embedSyncBlocks ? MM.embedSyncBlocks(jm) : null;
    const bad = r && r.failures ? r.failures.filter((f) => f.id === nodeId)[0] : null;
    if (bad) setStatus('「' + (node.topic || nodeId) + '」的内嵌块渲染失败：' + bad.reason, true);   // 响亮
    else setStatus('已给「' + (node.topic || nodeId) + '」设内嵌块（' + (info.kind || '') + '；记得保存）');
    /* `ok` 的语义 = **数据写进去了、而且渲染没失败**（两道闸一起过才算成功）。
     * 只报"形状合法"是不够的：`src` 是合法 svg 还是"一段乱码"，只有渲染那一步知道 ——
     * 而调用方（菜单 / import / 自检）要的正是"这个块现在是不是好的"。
     * 两档读数分开给：`wrote`（数据已改，保存后即生效）、`renderOk`（画出来了）。 */
    return {
      ok: !bad,
      wrote: true,
      renderOk: !bad,
      embed: node.data.embed,
      render: r || null,
      reason: bad ? (bad.reason || '渲染失败') : ''
    };
  }

  /* —— 收纳态（`embed.collapsed`）的**唯一读写入口** ——
   * 为什么它有资格叫"入口"：块里的「展开」按钮、以后的右键项、判据都只经它——
   * 一切都落到 `setNodeEmbed`（唯一写盘口），这里只负责"算新的 collapsed 值"。
   * 语义：`collapsed` 只在**为 true 时写键**；展开 = **删掉这个键**（不是写 false）⇒
   *       "缺省不写键"这条契约在数据层是构造性的（不靠调用方记得别写 false）。 */
  function toggleEmbedCollapsed(nodeId, collapsed) {
    const jm = state.jm;
    const node = jm && MM.adapter ? MM.adapter.getNode(jm, nodeId) : null;
    if (!node) return { ok: false, reason: '找不到节点：' + nodeId };
    const cur = node.data && node.data.embed;
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return { ok: false, reason: '这个节点没有内嵌块' };
    const want = (collapsed === undefined || collapsed === null) ? (cur.collapsed !== true) : (collapsed === true);
    const next = {};
    Object.keys(cur).forEach((k) => { if (k !== 'collapsed') next[k] = cur[k]; });
    if (want) next.collapsed = true;
    const r = setNodeEmbed(nodeId, next);
    return Object.assign({ ok: !!(r && r.ok), collapsed: want }, r || {});
  }

  /* ================= 折叠默认 =================   * 打开项目后的**视图归一**：只展开根，其余一律收起（**不写数据**）。
   *
   *  为什么需要：用户反馈"新开的树 / 新编辑的子树应当是默认折叠"。数据里 `expanded:true` 可以有很多个
   *  （导入来的、历史留下的），而渲染层在 `1a06862` 之后是"**以数据为准**"⇒ 打开项目就是一片全展开、
   *  要滚很久才找到东西。本函数把**视图**收成"只展开根" —— 这是对 `1a06862` 那条"以数据为准"的
   *  **有意覆盖**（覆盖的是**显示**，不是数据 ✓）。
   *
   *  为什么只收起**根的直接子节点**（顶层主题），而不是逐节点收起：
   *  jsMind 的可见性是**从祖先往下传播**的（`set_visible(children,false)` 递归隐藏整棵子树，见
   *  `renderer/vendor/JSMIND-INTERNALS.md`）⇒ 收起顶层主题就等于把整棵树收进主题里，与库里
   *  "收起到树根"同一个手法（`renderer/app-view.js` 的 `collapseAll()` 已被用户实测过这一条 ✓）。
   *
   *  ⚠️ 三条边界（动这个函数之前先读；三条都是"改了就出事故"的形态）：
   *    ① **深层的 `expanded` 一个字节都不动** —— 那是用户自己的折叠/展开（裁决③：手动展开仍持久化在
   *       数据层）。"只展开根"落在**可见性**上：主题一收起，它的后代**全部不可见**，无论它们自己的
   *       `expanded` 说什么 ✓。若改成"逐节点收起"（`collapse_all` / `expand_to_depth(0)` 那一类），
   *       打开一次项目就把用户所有手动展开**在内存里抹平**，随后任何一次保存都会把它写回盘上
   *       ⇒ 那正是"我收起的节点下次打开又被强制展开、折叠白做了"这个老毛病。
   *    ② 顶层主题自身的 `expanded` **会**被置 false：这就是"只展开根"的定义。而且必须如此 ——
   *       圆钮的 +/− 与库的 `toggle_node` 都读 `node.expanded`（`renderer/vendor/jsmind.js`），
   *       只隐藏不改它的话，第一次点圆钮会**看起来没反应**（库判定"已展开 ⇒ 收起"，而画面上早收着了）。
   *    ③ 顺序：**必须**在 `wrapLayoutAnchor` 之前调用。那条"重排锚点保持"会为了让"被操作的那个节点
   *       原地不动"而补偿一次 transform，而打开项目时紧接着就要 `centerOnRoot()` 重新定位 ⇒ 两者叠算是白算。
   *       另外本函数**不写盘**：渲染层从不因为"打开项目"而保存；`openProject` 的"未保存基线"
   *       （`lastSavedSnapshot`）取自 `renderMind` 之后的 `snapshot()` ⇒ 归一不会被记成"有未保存改动" ✓。
   *
   *  @returns {number} 本次真正改写的顶层主题数（0 = 本来就只展开根 ⇒ 幂等）
   */
  /** 结构上**可见**的节点数：根 + 所有"祖先链都展开"的节点（= 屏上该有的 jmnode 数）。
   *  ⚠️ 从**模型**算，不从 DOM 数：视口裁剪会把看不见的节点摘出 DOM（`viewport-cull.js`）、
   *  jsMind 收起只是切 `display:none`（元素仍在）—— 两套机制都不该污染"展开了几层"这个读数。
   *  口径：根永远算 1（jsMind 没有"收起根"这回事，见函数体里那一段）；comnet 打开时
   *  "8 个顶层主题全收起" ⇒ 9 = 定义值。 */
  function countVisibleNodes(jm) {
    const j = jm || state.jm;
    if (!j || !MM.adapter || !MM.adapter.getRoot) return 0;
    const root = MM.adapter.getRoot(j);
    if (!root) return 0;
    let n = 0;
    (function walk(node, isRoot) {
      if (!node) return;
      n += 1;
      /* ⚠️ **根没有展开钮**：`layout.expand_node` / `toggle_node` 都是 `e.isroot||(…)`（vendor
       * @19178/@42227），可见性是从 `root.children` 开始算的 ⇒ 根自己的 `expanded` **不参与**
       * 后代可见性。旧写法在这里也读 `node.expanded === false`，于是"根写了 expanded:false"的
       * 项目会被读成"只看得见 1 个"，而 jsMind 实际照样显示 8 个主题 —— 读数与画面打架。 */
      if (!isRoot && node.expanded === false) return;          // 收起：它自己可见，子节点不可见
      (node.children || []).forEach((c) => walk(c, false));
    })(root, true);
    return n;
  }

  /* ================= 视图态：旁路文件的**渲染侧**（卡 tmw386o43） =================
   *
   * 老板口径：中键平移/缩放、折叠展开、拖动节点位置**不算编辑**（不弹未保存、不进撤销栈），
   * 但**必须被记住**。判脏只有一处（`isDirty()` 比快照），而快照里恰好有 `expanded` 与两个
   * offsets ⇒ 这三个动作以前既算编辑、又只能靠"保存"记住。本段把它们挪到
   * `projects/<项目>/.view-state.json`（契约与校验在 `src/view-state.js`，主进程负责落盘）：
   *   · 打开项目：`applyViewStateToData` 把旁路里的展开/偏移/视野**铺进这次要渲染的数据**
   *     （铺完打 `meta.__viewRestored` 标记 ⇒ `renderMind` **不再**做"只展开根"的归一，
   *      因为旁路里的展开态就是用户最后一次看到的视野）；
   *   · 视图变了：`scheduleViewStateSave()` 尾随 800ms 落一次（**不写项目 JSON**）；
   *   · 关页/切项目：`flushViewState()` 立刻落一次（不等尾随）。
   *
   * ⚠️ 三条边界（改之前先读）：
   *   ① **不写项目 JSON**：这里是视图，不是内容。旁路写失败只退回"项目 JSON 里那份"，
   *      绝不影响任何编辑/保存路径。
   *   ② **外部改盘优先**：旁路的 `baseVersion` ≠ 盘上版本 ⇒ 说明盘上被别的进程改过
   *      （AI 的 `expand-depth` / `node-offset` 必须能生效）⇒ 展开与偏移**改用 JSON 的**，
   *      只保留视野（平移缩放是纯界面事实，盘上那份表达不了）。
   *   ③ 撤销/重做**不经这里**（`rebuildFromJson` 传 `collapseToRoot:false`）—— 视图态不是编辑，
   *      不该被 Ctrl+Z 撤掉；那一路会重新按快照渲染，落盘由 `scheduleViewStateSave` 事后跟上。 */

  /** 把旁路里的视图态铺进"这次要渲染的数据"（**就地改** data；返回铺了哪些） */
  function applyViewStateToData(data, vs) {
    const out = { applied: false, expanded: 0, view: null, offsets: false };
    if (!data || !data.data || !vs || typeof vs !== 'object') return out;
    const meta = data.meta || (data.meta = {});
    /* baseVersion 规则（见上面边界②）：盘上版本与会话里那份不一致 ⇒ 展开/偏移以 JSON 为准 */
    const diskVersion = (state.project && state.project.version) || '';
    const externalChanged = !!(vs.baseVersion && diskVersion && vs.baseVersion !== diskVersion);
    if (!externalChanged) {
      const byId = new Map();
      (function walk(n) { byId.set(n.id, n); (n.children || []).forEach(walk); })(data.data);
      const exp = vs.expanded || {};
      Object.keys(exp).forEach((id) => {
        const nd = byId.get(id);
        if (!nd) return;                       // 盘上已经没有这个节点（外部删了）⇒ 忽略
        nd.expanded = exp[id] !== false;
        out.expanded++;
      });
      if (vs.themeOffsets && typeof vs.themeOffsets === 'object') { meta.themeOffsets = vs.themeOffsets; out.offsets = true; }
      if (vs.nodeOffsets && typeof vs.nodeOffsets === 'object') { meta.nodeOffsets = vs.nodeOffsets; out.offsets = true; }
      if (out.expanded || out.offsets) meta.__viewRestored = true;
    }
    if (vs.view && typeof vs.view === 'object') {
      meta.view = { x: Number(vs.view.x) || 0, y: Number(vs.view.y) || 0, s: Number(vs.view.s) || 1 };
      out.view = meta.view;
    }
    out.applied = true;
    return out;
  }

  /** 当前视图态的**唯一构造处**（旁路写盘与"外部改盘后保留视野"都用它） */
  function viewStateNow() {
    const jm = state.jm;
    const expanded = {};
    if (jm && MM.adapter && MM.adapter.getRoot) {
      const root = MM.adapter.getRoot(jm);
      if (root) (function walk(n) {
        expanded[n.id] = n.expanded !== false;
        (n.children || []).forEach(walk);
        /* 【tmwa1j57y】懒建树把收起的子树留在 `pendingSubtrees` 里 ⇒ 只遍历 DOM 里的节点会把存档写短
         * （实测 121 条变 2 条，剩下 119 个的展开态丢了）。这里**纯读**合并 pending（与 serializeTree 同一纪律）。 */
        const pend = (MM.lazyPendingOf && MM.lazyPendingOf(n.id)) || null;
        if (pend) (function walkPend(list) {
          (list || []).forEach((c) => {
            expanded[c.id] = c.expanded !== false;
            if (Array.isArray(c.children) && c.children.length) walkPend(c.children);
          });
        })(pend);
      })(root);
    }
    const vp = window.fdView || { x: 0, y: 0, s: 1 };
    return {
      project: state.project ? state.project.name : '',
      view: { x: Number(vp.x) || 0, y: Number(vp.y) || 0, s: Number(vp.s) || 1 },
      expanded: expanded,
      themeOffsets: (MM.getTreeOffsets && MM.getTreeOffsets()) || {},
      nodeOffsets: (MM.getNodeOffsets && MM.getNodeOffsets()) || {},
      /* 写的是"**界面所见的盘上版本**"：外部改盘后与盘上比较就能判"这份视图态是在哪一版上做的" */
      baseVersion: (state.project && state.project.version) || ''
    };
  }

  let viewSaveTimer = 0;
  let viewSaveInFlight = null;      // 最近一次已发出的 JSON（去抖：内容没变就不发）
  let viewSaveSuppressed = false;   // 渲染/撤销重建期间不落（那一路会把 expanded 临时改成中间态）
  const VIEW_SAVE_DEBOUNCE_MS = 800;

  function flushViewState() {
    if (viewSaveTimer) { clearTimeout(viewSaveTimer); viewSaveTimer = 0; }
    if (viewSaveSuppressed) return false;
    const api = window.desktop && window.desktop.project;
    if (!api || !api.writeViewState) return false;
    const vs = viewStateNow();
    if (!vs.project || !vs.project.length) return false;
    /* tmwlsac5q-guard ②：**防止把不完整状态写回去**。
     * 判据：打开后 OPEN_GRACE_MS 内，若这次统计到的 expanded=true 数量比"打开时读到的那份"
     * 缩水一半以上，就认为"还没恢复完/被分片覆盖了"，这次不写盘（下一拍自然还会再来）。
     * 为什么必须有：view-state 每次打开都会被重写，一次不完整的恢复会被永久固化。 */
    try {
      const __saved = MM.__savedViewState;
      const __t0 = MM.__viewStateLoadedAt || 0;
      const __inGrace = __t0 && (Date.now() - __t0) < 6000;
      /* 【tmwodou2j】**用户主动改过的就不拦**：这道闸本来防的是"恢复没完成就被固化"，
       * 用户自己折叠/拖完要关窗，拦掉就等于白改。 */
      if (MM.__viewUserEdited) { MM.__viewSaveSkipped = null; }
      else
      if (__inGrace && __saved && __saved.expanded) {
        let savedTrue = 0, nowTrue = 0;
        Object.keys(__saved.expanded).forEach((id) => { if (__saved.expanded[id] === true) savedTrue += 1; });
        Object.keys(vs.expanded || {}).forEach((id) => { if (vs.expanded[id] === true) nowTrue += 1; });
        if (savedTrue >= 20 && nowTrue < savedTrue * 0.5) {
          MM.__viewSaveSkipped = { at: Date.now(), savedTrue: savedTrue, nowTrue: nowTrue };
          return false;
        }
      }
    } catch (e) { /* 判不出来就按原逻辑写 */ }
    let sig;
    try { sig = JSON.stringify(vs); } catch (e) { return false; }
    if (sig === viewSaveInFlight) return false;   // 逐字节相同 ⇒ 不重复写盘
    viewSaveInFlight = sig;
    try { api.writeViewState({ project: vs.project, state: vs }); } catch (e) { return false; }
    return true;
  }

  function scheduleViewStateSave(delay) {
    if (viewSaveSuppressed) return;
    if (viewSaveTimer) clearTimeout(viewSaveTimer);
    viewSaveTimer = setTimeout(() => { viewSaveTimer = 0; flushViewState(); },
      typeof delay === 'number' ? delay : VIEW_SAVE_DEBOUNCE_MS);
  }

  function collapseBelowRoot(jm) {
    const root = MM.adapter.getRoot(jm);
    if (!root) return 0;
    /* 【F-017 候选 G】库**没有**"暂停渲染"开关（`suspend_rendering` / `resume_rendering` / `begin_editing` /
     * `end_editing` / `enable_rendering` / `apply_editing` 在 `renderer/vendor/jsmind.js` 里各 **0 处**），
     * 但重排只有一个出口：`view.relayout()`（`JSMIND-INTERNALS.md:36`；它的 `_show()` 会**全量遍历 N 个节点**
     * 写 style / display）。而 `collapse_node` 每次都会走
     * `view.save_location → layout.toggle_node → view.relayout() → view.restore_location`
     * （`layout.toggle_node` 里还有 `part_layout` + `set_visible`，各自递归该主题的整棵子树）
     * ⇒ 50 个顶层主题 = **50 次全量重排**（1 万节点实测 `collapseBelowRoot` 140 s ÷ 50 ≈ 2.8 s/次，吻合）。
     * 做法：循环期间把 `view.relayout` 临时换成空函数，循环后**恢复并只重排一次**。
     * 等价性：`_show()` 完全由 `node.expanded` / 可见性标志重算 ⇒ 最终一次重排得到的 DOM 与
     * "逐次重排后的最终态"相同；省掉的只是中间 49 次**中间态**的绘制。
     * ⚠️ 只在 `n > 0`（真的折叠过）时才补那一次重排；本来就只展开根时一次都不多做（幂等不变）。 */
    const view = jm && jm.view;
    const origRelayout = (view && typeof view.relayout === 'function') ? view.relayout : null;
    if (origRelayout) view.relayout = function () { return true; };
    let n = 0;
    try {
      (root.children || []).forEach((tp) => {
        const node = MM.adapter.getNode(jm, tp.id);
        if (!node || !node.children || !node.children.length) return;   // 没有子节点：没有可收的东西
        if (node.expanded === false) return;                            // 已经收起：不动它（少一次重排）
        MM.adapter.collapseNode(jm, tp.id);
        n++;
      });
    } finally {
      if (origRelayout) view.relayout = origRelayout;
    }
    if (origRelayout && n > 0) origRelayout.call(view);
    return n;
  }

  /* 【tmwkr5y9t】分段计时插桩（**只在 window.__mmProfileRender 为真时记账**，正常路径零成本）：
   * 用途是把「renderMind 那几秒花在哪一段」变成可复跑读数，而不是靠猜。 */
  function __rmArk(tag) {
    if (!window.__mmProfileRender) return;
    try { (window.__mmRenderMarks = window.__mmRenderMarks || []).push([tag, Math.round(performance.now() - window.__mmRenderT0)]); } catch (e) {}
  }
  function renderMind(data, opts) {
    // 【折叠默认】"只展开根"只属于**打开/重载项目的首屏**，不属于撤销/重做：
    //   · 打开项目（`app-actions.js` 的 openProject）与"外部改盘自动重读"都是"从盘上取一份新数据来渲染"
    //     ⇒ 归一 ✓（默认）；
    //   · `rebuildFromJson`（撤销/重做）是"把用户刚才看过的那一版原地装回去"，再折叠一次等于
    //     每按一次 Ctrl+Z 就把视野收一遍，而且会让 `snapshot()` 与撤销栈里那份**不再相等**
    //     ⇒ 判脏口径跟着漂 ✓ ⇒ 显式传 `{collapseToRoot:false}` 关掉它。
    const collapseToRoot = !opts || opts.collapseToRoot !== false;
    /* 渲染期间**不许**落视图态：中间态（建树 → 归一 → 还原视野）会被写成"用户的视野"。 */
    viewSaveSuppressed = true;
    /* 【视图态旁路】`applyViewStateToData` 已经把用户的展开态铺进这份数据 ⇒ **不再**做
     * "只展开根"的归一（那会把用户上次的折叠/展开收掉 —— 而"记住"正是本卡要的）。
     * 只有旁路缺位/外部改盘（见 applyViewStateToData 的边界②）时才走原归一。 */
    const viewRestored = !!(data && data.meta && data.meta.__viewRestored);
    // 「关联笔记」随项目数据一起进来，在这里统一接管（renderMind 是打开项目与
    // undo/redo 两条路径的唯一入口，故这一处即可覆盖两者）。
    // 它是项目级集合、不在节点树里，只有靠 state 持有 + serializeTree 写回才能存活。
    state.assoc = (data && Array.isArray(data.assoc)) ? data.assoc : [];
    // 主题布局随项目数据进来并持有（序列化时写回，防止界面保存丢失方向配置）
    state.metaLayout = (data && data.meta && data.meta.layout) || null;
    /* 【tmwc7l2gb】项目级只读：载入时捕获、序列化时写回（不写回的话界面保存一次就把标记丢了）。 */
    state.metaReadOnly = !!(data && data.meta && data.meta.readOnly === true);
    /* 图附加层（`graph`）：**只读**捕获一份（就为了在界面上说清"本项目带图附加层、本剖面不显示"）。
     * 两条口径：
     *   · **绝不写回** —— `serializeTree` 的字段白名单里没有它，盘上那份由主进程
     *     `prepareSavePayload`（载荷没带这个键才从磁盘取回）保住（§6.4 纪律②/§6.5 判据①）；
     *   · 只在"从盘上载入一份新数据"这一档更新（撤销/重做传的是 `{collapseToRoot:false}`）——
     *     快照里没有 `graph`（`serializeTree` 不产这个键）⇒ 不设这道闸，按一次 Ctrl+Z
     *     就会把"本项目带图附加层"那句提示抹掉，而盘上那份图一个字节都没变。 */
    if (collapseToRoot) {
      capGraph = (data && data.graph && typeof data.graph === 'object' && !Array.isArray(data.graph))
        ? data.graph : null;
    }
    /* 连线层（`edgeGraph`，**可写**副本）也在这里接管，但**判据不同**（别把两条合成一条）：
     *   · `collapseToRoot` = "从盘上载入一份新数据" ⇒ 无条件跟着盘上那份走（有就拷、没有就 null）；
     *   · 快照**自带 `graph` 键** = 撤销/重做带回来的那一版里就有图。`serializeTree` 只在有边时才产
     *     这个键 ⇒ 快照里带 `graph` 恰好等于"用户刚连过边"。若只认 `collapseToRoot`，
     *     按一次 Ctrl+Z（`collapseToRoot:false`）就会把刚连的边从内存里抹掉，而盘上还没保存 ⇒ 静默丢边；
     *   · 其余情况（快照里没有这个键）⇒ **保持不动**，不许无条件清空（清空 = 上面那条同样的丢边）。
     * 深拷贝是硬要求：`data.graph` 是 jsMind 数据对象里的一份引用，直接改它等于绕过
     * `serializeTree` 的字段白名单去污染数据，撤销栈里的快照也会跟着变。 */
    if (collapseToRoot || (data && Object.prototype.hasOwnProperty.call(data, 'graph'))) {
      edgeGraph = edgeCloneGraph(data && data.graph);
      /* 路由结果**跟着数据一起作废**：`edgeRoutes` 里的 `points` 是"上一次渲染按当时的节点几何量出来的
       * 屏幕像素"，换了项目（或撤销/重做换了一版树）就不再对应当前节点 ⇒ 留着只会画出**贴错节点**的旧线。
       * 清成空数组后，`installEdgeLayer` 末尾那次 `edgeSyncLayer()` 会把边层一起清空（"不留残影"）。
       * ⚠️ 这里清的是**视图侧记账**，`edgeGraph` 与盘上的 `graph.edges` 一个字节都不动。 */
      edgeRoutes = [];
      edgeRoutesLogical = [];
      /* 【tmw9g8jyv ⑦】**打开项目时也要把边画出来**：原先只有"连边/改含义"这两条路会路由+绘制，
       * 打开一个 `graph.edges` 里已经有边的项目时 `edgeRoutes` 是空的 ⇒ `edgeSyncLayer()` 走"清空"分支
       * ⇒ 数据里有 7 条边、画面上 `data-routes=null`、`path=0`（dev-embed 报的"数据有、画不出"）。
       * 这里在渲染完成后补一次"按当前节点几何路由 + 画"，**不写盘、不碰 graph.edges**。 */
      try {
        if (edgeGraph && Array.isArray(edgeGraph.edges) && edgeGraph.edges.length) {
          setTimeout(function () {
            try {
              if (edgeRoutes && edgeRoutes.length) return;          // 已经画过就别重复
              const container = (state.jm && state.jm.view && state.jm.view.e_panel)
                || document.getElementById('jsmind_container');
              const rt = MM.edgeRouteNow ? MM.edgeRouteNow({ container: container, graph: edgeGraph }) : null;
              if (rt && rt.ok !== false && rt.routes && rt.routes.length) edgeDraw(rt.routes);
            } catch (e) { /* 画不出不影响打开 */ }
          }, 300);
        }
      } catch (e) { /* 忽略 */ }
    }
    // 载入时那份 `meta.formatVersion`（载入时没有 ⇒ 2）—— serializeTree 据此写回，
    // 不许写死（见 metaFormatVersion 的说明）。这里是打开项目与 undo/redo 的共同入口 ✓。
    metaFormatVersion = (data && data.meta && Number.isInteger(data.meta.formatVersion))
      ? data.meta.formatVersion : 2;
    // 先清空容器：jsMind **不会**清理 container，重复建图会在同一容器里堆叠出多棵结构
    // 相同的 DOM 树（实测同一节点出现 2 份 jmnode），于是 document.querySelector 可能命中
    // 旧树 —— 详情框锚定、平移、滚动都会作用到错误的元素上。
    const jsmindHost = document.getElementById('jsmind_container');
    if (jsmindHost) jsmindHost.innerHTML = '';
    // —— 统一视图变换：只用一个 transform（translate + scale）作用在 canvas 与节点层 ——
    // 关键教训：jsMind 原生用「e_panel.scrollLeft/Top（滚动）+ 子元素 style.zoom」实现平移缩放，
    // 若我们再在外层叠一套 transform，就形成两套坐标系，放大后内容超出面板、滚动又够不到，
    // 于是"放大显示不全"。这里改为：**完全不调用 jsMind 的 zoom/scroll**（其内部 zoom_current
    // 恒为 1、滚动恒为 0），平移与缩放全部由 fdView 这一个 transform 承担。
    fdView = { x: 0, y: 0, s: 1 };
    fdHideRootLinks = fdIsThemeMode(data); // 主题模式标志（连线绘制前置位）
    // 树偏移随画布重建复位：renderMind 是切换项目与 undo/redo 的唯一入口，
    // 重建即回到"初始布局"（与 fdView 重置同一语义，避免残留偏移错位）。
    /* 【tmwemsang】但**折叠/展开**也会走这里（同名重建），那种情况必须保住用户摆的位置
     * （老板实测：摆好位置 → 折叠根 → 展开 ⇒ 位置全丢）。语义：
     *   · 切项目（项目名不同）⇒ 清（现状）
     *   · undo/redo（`opts.collapseToRoot === false`，见 rebuildFromJson）⇒ 清（现状）
     *   · 同名重建（折叠/展开/重排触发的重建）⇒ **快照后回填** */
    let __keepOffsets = null;
    try {
      const isUndoRedo = !!(opts && opts.collapseToRoot === false);
      const nextName = (data && data.meta && data.meta.name) || (data && data.name) || '';
      const curName = (typeof state !== 'undefined' && state && state.project && state.project.name) || '';
      if (!isUndoRedo && nextName && curName && nextName === curName) {
        __keepOffsets = {
          themes: (MM.getTreeOffsets && MM.getTreeOffsets()) || {},
          nodes: (MM.getNodeOffsets && MM.getNodeOffsets()) || {}
        };
      }
    } catch (e) { __keepOffsets = null; }
    if (MM.clearTreeOffsets) MM.clearTreeOffsets();
    if (MM.clearSelection) MM.clearSelection(); // 框选同理（纯视图状态，重建即清）
    if (MM.resetLayoutAnchor) MM.resetLayoutAnchor();   // 新树 = 新元素，重排锚点作废

    __rmArk('beforeNewJsMind');
    const jm = new jsMind({
      container: 'jsmind_container',
      theme: 'primary',
      editable: true,
      support_html: true,
      // 范围放宽到 0.15–4；但缩放由我们自管（jsMind 的 zoom/scroll 不再使用）
      view: { zoom: { min: 0.15, max: 4, step: 0.1, mask_key: 4096 } },
      // 双击与快捷键由本工程接管（editor.js / contextmenu.js），禁用 jsMind 内置行为避免冲突
      default_event_handle: { enable_dblclick_handle: false },
      shortcut: { enable: false }
    });

    // 主题模式：重写连线绘制，按「父节点是否为根」精确跳过根→顶层子女的连线
    // （只重画 canvas 上的线，绝不动节点 DOM —— 与曾导致节点全消失的 view.reset() 不同）。
    installRootLineOverride(jm);

    /* 【tmwkq9yyo】接上"必然不遮挡"：包住 view.relayout + 监听节点尺寸变化（内嵌块/图片异步撑高）。 */
    try { if (MM.deoverlap && MM.deoverlap.bind) MM.deoverlap.bind(jm); } catch (e) { /* 布局兜底失败不影响渲染 */ }

    // 兼容 jsMind 的 set_zoom(scale, point) 契约，但内部转到统一 transform，
    // 绝不使用其原生「style.zoom + 滚动」实现（否则又会形成双坐标系）。
    jm.view.set_zoom = function (scale, point) {
      const r = this.e_panel.getBoundingClientRect();
      const px = point ? point.x - r.left : r.width / 2;
      const py = point ? point.y - r.top : r.height / 2;
      zoomViewAt(px, py, scale / fdView.s, 0.0001, 99);
      return true;
    };
    jm.view.zoom_in = function (point) { this.set_zoom(fdView.s + 0.1, point); };
    jm.view.zoom_out = function (point) { this.set_zoom(fdView.s - 0.1, point); };

    /* 【默认只展开一层 · 2026-11-05 · 圆钮（`jmexpander`）这条漏网的路】
     * 现象：老板报「打开 comnet/课程笔记 一下子全部展开了」。实测口径（离线复述 jsMind 规则，
     * 见 `.review/20261105-默认只展开一层/probe-open-visible.js`）：打开 comnet 可见 9 个
     * （根 + 8 个顶层主题），点一下「课程笔记」的圆钮 ⇒ **可见 720 个**；而双击/右键同一节点
     * 只有 13 个。
     * 成因：圆钮的点击不经过本工程，走的是库自己的 `click_handle` → `toggle_node` →
     * `layout.expand_node` → `set_visible(children, true)`，而 `set_visible` **递归穿过所有
     * `expanded` 的后代**（vendor/jsmind.js @20618）⇒ 一棵"预展开"过的子树会整片亮出来。
     * 双击与右键早在 2026-11-02 就改成了"只展开一级"（app-actions.js 的 `expandOneLevel`），
     * **圆钮漏了** ⇒ 这里把库的 `toggle_node` 接到同一个产品实现上（单源），
     * 使「双击 / 右键 / 圆钮」三条入口同一语义：**一次只多出一层**。
     * 为什么覆盖库方法而不是自己绑 click：库的点击是 e_nodes 上的委托，绕开它就得复述
     * "命中 jmexpander 且取 nodeid"那一套判定（第二份实现）；覆盖 `toggle_node` 对**任何**
     * 调用者都成立（含将来若有快捷键/脚本调它）。
     * 边界：`MM.toggleNodeExpanded` 定义在 app-actions.js（本文件之后加载）⇒ 这里**惰性取**，
     * 不缓存函数引用；取不到时退回库的行为（不静默变成"点了没反应"）。 */
    jm.toggle_node = function (idOrNode) {
      const n = MM.adapter.getNode(jm, idOrNode);
      if (!n) return false;
      const fn = MM.toggleNodeExpanded;
      if (typeof fn === 'function') return fn(n.id);
      return false;
    };

    // 主题布局：依 meta.layout 在 show 前给顶层主题标 direction（jsMind 左右分侧），
    // 未列出的主题保持默认右侧。方向唯一真源是 meta.layout（序列化不带 direction）。
    applyThemeLayout(data);
    /* 【F-017 D′】**分段计时（零行为改变）**：只取时间戳，不动任何分支、不改顺序、不删调用。
     * 字段名固定：`{loadTree, collapseBelowRoot, applyTopicMarkup, setTreeOffsets, observeNodeLayer, centerOnRoot, total, unaccounted}`。
     * 为什么需要它：域 60 端到端显示**超线性**（1 万节点 194–213 s、每节点 19–21 ms，k≈1.6–2.6），
     * 但端到端只能证明"有东西在重复做无谓工作"，指不到是哪一段 ⇒ 先拆开，只对**最贵的那一段**动手。
     * ⚠️ `centerOnRoot` 只计**同步那一次**；`:341` 的 `setTimeout(…, 80)` 里那次是异步的，落在 `total` 之外（见 unaccounted 的说明）。 */
    const __f017Now = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
    const __f017T0 = __f017Now();
    const __f017Seg = {};
    const __f017Ms = (t) => Math.round((__f017Now() - t) * 10) / 10;
    let __f017T = __f017Now();
    /* 【懒建树 · tmw503qph #4】只把前两层交给 jsMind 建 DOM，其余进 `state.pendingSubtrees`（内存）。
     * 数据结构与文件格式一个字节都不变：serializeTree 在遍历里合并 pending（纯读）。
     * 开关 `MM.lazyOpen`；`MM.setLazyOpen(true/false)` 可随时切。
     *
     * ⚠️【tmwmx6cgg】默认**开**着，但边界节点必须有展开钮：
     *  懒建树让边界节点 `children` 为空 ⇒ 库的 `_show_expander` 会把钮藏起来（`display:none`）。
     *  解法不是关懒建树（comnet 关掉后首屏 6.7–9.3s，侧栏开着时更慢），也不是另造一个 DOM 圆钮，
     *  而是让库的同一处判定知道"子树还在 `pendingSubtrees` 里"——由 `installPendingExpanders` 接上，
     *  位置/文字/点击全部走库与产品原有的那一条路（见该函数的头注释）。 */
    const lazyOn = (typeof MM.lazyOpen === 'boolean') ? MM.lazyOpen : true;
    let prunedLazy = null;
    if (lazyOn && MM.lazyPrune) {
      prunedLazy = MM.lazyPrune(data, 2);
      if (prunedLazy && prunedLazy.pendingCount > 0) {
        state.pendingSubtrees = prunedLazy.pending;
        state.__parentOf = prunedLazy.parentOf || null;   /* 【tmwkeq9sd】给"露出内嵌块"用 */
        /* 【tmwmx6cgg】**先装 hook 再 loadTree**：圆钮由库的 `_show_expander` 在 show_nodes 里一并摆，
         * 装晚了首帧的边界节点右边就是空的（要等一次 relayout 才出现）。 */
        MM.lazyInstallHooks(jm);
        MM.adapter.loadTree(jm, prunedLazy.shown);
        /* 【tmw9g7zhl】**视图态优先于懒建树**：旁路里存着 expanded=true 的节点，如果它的子树还在
         * `pendingSubtrees` 里，就永远画不出来（存档说"全展开"、界面只有 2 个节点 —— 老板实测）。
         * 这种情况直接补全（materialize），因为"用户上次看到的视野"本来就包括这些后代。 */
        try {
          var __vsTotal = 0; try { (function c(n){ __vsTotal++; (n.children||[]).forEach(c); })(data && data.data ? data.data : (data||{})); } catch (e) { __vsTotal = 0; }
          if (data && data.meta && data.meta.__viewRestored && __vsTotal > 0 && __vsTotal <= 800) {
            /* 【tmwa1j57y】**只补"展开着的"父节点**：`jm.add_node` 把新节点挂到父节点上时，
             * 库会把父节点**撑开**（新节点得能看见）⇒ 若把收起节点的子树也补进来，等于用
             * "全展开"覆盖用户上次的收起（老板实测：重开后存档被写回全 true）。
             * 收起节点的子树**继续留在 pending 里**，展开入口由 A′ 的 `+` 占位提供。 */
            var __all = state.pendingSubtrees || {};
            var __expanded = Object.create(null), __collapsed = Object.create(null);
            Object.keys(__all).forEach(function (pid) {
              var pn = jm.get_node(pid);
              if (pn && pn.expanded === false) __collapsed[pid] = __all[pid];   // 收起：不补
              else __expanded[pid] = __all[pid];                                // 展开：照旧补
            });
            state.pendingSubtrees = (Object.keys(__expanded).length ? __expanded : null);
            lazyMaterialize(jm);
            state.pendingSubtrees = (Object.keys(__collapsed).length ? __collapsed : null);
          }
        } catch (e) { /* 补全失败不阻断打开 */ }
        /* 【tmwmx6cgg】这里原先要 "补一次 + 占位"；现在圆钮由 `_show_expander` 的包装在每次
         * show_nodes 里一并给出 ⇒ 打开这一刻就已经是对的，不需要额外补画。 */
        /* 【tmwkeq9sd】打开项目时，把**带内嵌块**的节点直接露出来（老板要"打开 comnet 就能看到画的东西"）。
         * 只露这些节点所在的祖先链，不做整树补全；上限 40 个父节点，超了就只露前 40 条并记一行。 */
        /* 【tmwkeq9sd】露出内嵌块改到 `state.jm = jm` 之后（见下面），此处不再调 */
      } else { state.pendingSubtrees = null; MM.adapter.loadTree(jm, data); }
    } else { state.pendingSubtrees = null; MM.adapter.loadTree(jm, data); }
    __f017Seg.loadTree = __f017Ms(__f017T);
    // 【折叠默认】打开项目 ⇒ **只展开根**（视图归一，不写数据）。改这里之前先读 collapseBelowRoot 的注释：
    // 它只收顶层主题、不碰深层的展开态 —— 那一条是"手动展开不许被打开动作抹掉"的判据所在。
    // 撤销/重做走 `rebuildFromJson`（`collapseToRoot:false`）⇒ 不会在这里被收一遍（见 renderMind 的 opts 说明）。
    __f017T = __f017Now();
    let __collapsedThemes = 0;
    if (collapseToRoot && !viewRestored) __collapsedThemes = collapseBelowRoot(jm);
    __f017Seg.collapseBelowRoot = __f017Ms(__f017T);
    /* 【2026-11-05 · "默认只展开一层"的**可程序判定读数**】
     * 老板报「comnet/课程笔记 我打开的时候怎么一下子全部展开了」—— 要分清是"打开没归一"还是
     * "跳转/手动展开把祖先链摊开了"，就必须有一个**打开这一刻**的读数，而不是靠人眼看。
     * 三样都记（只读，不改任何行为）：
     *   · `collapseToRoot`：这一次走的是不是"从盘上载入新数据"那一档（撤销/重做是 false）；
     *   · `collapsedThemes`：`collapseBelowRoot` 真正收掉了几个顶层主题（0 = 本来就只展开根）；
     *   · `visible`：**此刻**屏上可见的 jmnode 数 ⇒ "只展开根"的定义值 = `1 + 根的直接子节点数`。
     * ⚠️ 计数口径：`display !== 'none'`（jsMind 收起就是切 none，见 vendor 的 `_show()`）；
     *   不用 offsetParent（本页有滚动容器，会让口径漂）。
     * 读数出口：`MM.openViewReport()` —— 真帧/冒烟直接读，别去猜。 */
    lastOpenView = {
      collapseToRoot: !!collapseToRoot,
      viewRestored: viewRestored,
      collapsedThemes: __collapsedThemes,
      expected: 1 + (((MM.adapter.getRoot(jm) || {}).children) || []).length,
      /* ⚠️ 必须**显式把 jm 传进去**：`state.jm = jm` 在本行之后（见下面 `state.jm = jm;`），
       * 靠缺省参数会读到**上一个项目**的树（首开时是 null ⇒ 恒 0）。这不是口径问题，是读数取错对象。 */
      visible: countVisibleNodes(jm),
      definition: '根 + 根的全部直接子节点（其余层不可见）'
    };
    // 重排锚点保持：包住 view.relayout()，让"刚被展开/收起的那个节点"在屏幕上原地不动
    //（jsMind 会把每个父节点的子节点栈重新居中 ⇒ 不动手就是"页面跳来跳去"；见 app-view.js）。
    if (MM.wrapLayoutAnchor) MM.wrapLayoutAnchor(jm);
    // 展开状态**以数据为准**（节点的 `expanded` 字段）—— 即：数据说收起就收起、说展开就展开，
    // 渲染层**不做任何兜底展开**。原先这里是无条件 `expand_to_depth(3)`：后果一是"在界面收起的节点，
    // 下次打开又被强制展开"（用户的折叠白做了）；后果二是导入的大树一打开就是一片全展开、要滚很久
    // 才找到东西。这一条至今不变；**变的是"打开那一刻的初始视野"**：上面那次
    // `collapseBelowRoot(jm)` 把视图归一成"只展开根"（用户反馈：新开的树/新编辑的子树应当默认折叠），
    // 但它只改顶层的显示 + 顶层主题的 `expanded`，**深层的展开态与盘上数据都不动** ✓。
    __f017T = __f017Now();
    __rmArk('afterShow');
    applyTopicMarkup(jm);
    /* 节点形状贴到新 DOM 上（`data.shape` → 类 + `data-mm-shape`）。必须在节点 DOM 建好之后、
     * 且在 `installEdgeLayer()` 之前 —— 那条路会**量节点**，量的时候读的就是 `data-mm-shape`。 */
    MM.applyNodeShapes(jm);
    /* 【tmwlhih7p】渲染完成后**一次性**装"布局漂移"看门狗：任何让节点 DOM 尺寸偏离 _data.view 的事
     * （字体落定 / 块撑大 / 元素重建）都会让它补一次重排，树线跟着重画。
     * ⚠️ 只在渲染入口装一次；重排钩子里**不再调用**（否则熔断被反复重置 ⇒ 自激，实测启动卡到 33s）。 */
    if (MM.layoutDriftWatch) { try { MM.layoutDriftWatch(true); } catch (e) { /* 装不上不影响渲染 */ } }
    /* 内嵌块贴到新 DOM 上（`data.embed` → 宿主节点里一个绝对定位的块元素）。
     * 同样必须在 `installEdgeLayer()` 之前 —— 带 embed 的节点，`measureNodes` 量的是**块的盒子**，
     * 于是边的端点（四条边中点=锚点）与收据里的 overlap/edgesCrossNodes 自动按块算。 */
    /* 【tmwkr5y9t】大项目**只推迟「挂块」，不推迟「露块」**：
     * 分段计时实测 afterShow=18ms → afterRevealEmbed=10840ms ⇒ 十几秒几乎全在 15 个内嵌块的 DOM 挂载上；
     * 而  会**展开带块的祖先**（comnet 里 3 个节点 → 143 个），它是树才出现的关键，
     * 必须保持同步（第一版把它也推迟 ⇒ 打开瞬间只有 3 个节点，等于树没出来）。
     * 口径：节点数 > 800 的项目， 推到下一帧；小项目仍同步（既有判据不变）。
     * 块挂上后会走既有  重算边，端点在下一帧对齐。 */
    /* 判据不能只看「已挂载节点数」：comnet 打开时只挂 146 个（其余在 pendingSubtrees 里），
     * 而 15 个内嵌块就在这 146 个里面 ⇒ 按「节点数 > 800」永远不触发（实测确实没触发）。
     * 改成：**待补全的 pending 父节点数**也计入规模。 */
    const __deferBlocks = (function () {
      try {
        const mounted = Object.keys((jm && jm.mind && jm.mind.nodes) || {}).length;
        const pend = (state.pendingSubtrees && Object.keys(state.pendingSubtrees).length) || 0;
        return mounted > 800 || pend > 40;
      } catch (e) { return false; }
    })();
    if (MM.embedSyncBlocks) {
      if (__deferBlocks && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function () { try { MM.embedSyncBlocks(jm); } catch (e) { /* 块挂不上不阻断 */ } });
      } else {
        MM.embedSyncBlocks(jm);
      }
    }
    __f017Seg.applyTopicMarkup = __f017Ms(__f017T);
    state.jm = jm;
    /* 【tmwkeq9sd】到这里树才真正可查（`jm.get_node` 才拿得到节点）⇒ 此时把"带内嵌块"的祖先链逐层补出来。
     * 早一步调过（在 loadTree 之后、state.jm 之前），实测 revealed=15 但 dom 仍是 3 —— 因为那时拿不到节点。 */
    try { revealEmbedNodes(jm, 40); } catch (e) { /* 露不出来不阻断打开 */ }
    applyRootMode(jm, data);
    __rmArk('afterRootMode');
    // 树偏移：**数据 → 视图**。顺序有讲究：必须在 `state.jm` 就位、节点 DOM 建好之后
    // （setTreeOffsets 要按当前树筛掉不存在的主题/节点），且在 centerOnRoot 之前 ——
    // 偏移只动子树、不动根节点，先落偏移再定视口少闪一下 ✓。
    // 两个键一起交给**同一个**恢复入口（一次清空 + 一次应用；第二参缺省 ⇒ 与从前逐项相同）。
    __f017T = __f017Now();
    if (MM.setTreeOffsets) {
      MM.setTreeOffsets((data.meta && data.meta.themeOffsets) || null,
        (data.meta && data.meta.nodeOffsets) || null);
    }
    __f017Seg.setTreeOffsets = __f017Ms(__f017T);
    bindViewportControls(); // 视口滚轮缩放 / 中键平移 / 滚动吸收（全局只绑一次）
    // 打开即把根节点摆到视口正中；再延迟一次以覆盖 jsMind 的异步布局
    __f017T = __f017Now();
    centerOnRoot();
    __f017Seg.centerOnRoot = __f017Ms(__f017T);
    /* 【视图态旁路】视野（平移/缩放）也一并还原 —— 它**覆盖**刚才那次"打开即居中"。
     * 没有可还原的视野 ⇒ 保持原语义（居中 + 延迟一次以覆盖 jsMind 的异步布局）。 */
    const restoredView = (viewRestored && data.meta && data.meta.view) ? data.meta.view : null;
    if (restoredView && MM.setViewTransform) {
      try { MM.setViewTransform(restoredView); } catch (e) { /* 还原失败不阻断打开 */ }
      /* 【tmwgi8s7p】**还原的视野必须"根节点可见"才算有效**。
       * 病灶（老板 2026-11-14 截图）：`meta.view` 是上次会话记下的 pan/zoom，落盘时没记窗口几何；
       * 换窗口宽度 / 侧栏开合后照搬，整棵树就被推到画布左边界外 —— 「AI产品经理」实测
       * `meta.view={x:176.55,y:85.8,s:0.9}`，一打开根节点只剩右半截 "),见视频课)"。
       * 修法：还原之后用**唯一那处**"把节点摆进视口"的实现复查一次，`always:false` ⇒
       *   🔸 根已完整可见：**一个像素都不动**（"记住视野"这个能力原样保留）；
       *   🔸 根被挤出（部分或全部）：自动重摆到正中 —— 打开就能看到内容，而不是看到一半。
       * 不在这里改 `meta.view` 的值：下一次 `scheduleViewStateSave` 会把修正后的视野写回（自愈）。 */
      try {
        if (MM.centerOnNode) MM.centerOnNode('root', { always: false });
        /* 【tmwlzt7j0】首屏兜底：分片此刻只材料化了少数节点，若存档视野落在空地 ⇒ 摆回根。 */
        try { ensureViewportHasContentUntilVisible(); } catch (e) { /* 兜底失败不影响打开 */ }
      } catch (e) { /* 复查失败不阻断打开（下一拍仍会走延迟居中的兜底） */ }
    } else {
      setTimeout(() => { if (state.jm === jm) { neutralizeScroll(); centerOnRoot(); } }, 80);
    }
    /* 【tmwn72rnv 三次】兜底**不在任何一个分支里**：上面两条路（还原视野 / 居中）谁出岔子，
     * 都必须有人在"打开之后"确认"视口里真的有东西"。放在分支外 ⇒ 一条也不会漏。 */
    try { ensureViewportHasContentUntilVisible(); } catch (e) { /* 兜底失败不影响打开 */ }
    /* 【tmwgi8p27】打开项目后，等布局落定再让一次：**画布内容不许压在左侧悬浮工具栏下面**。
     * 两条分支（还原视野 / 居中）都走这里，避免各写一遍。幂等：不相交时位移为 0。 */
    setTimeout(() => {
      try { if (state.jm === jm && MM.clearOfFloatingBar) MM.clearOfFloatingBar(); } catch (e) { }
    }, 140);

    fdStartWatch();

    // 点击选中 / 空白处隐藏 / 窗口 resize / 节点层变化监听：
    // 统一交给「全局只绑一次」的接线函数，观察者则在每次重建时先 disconnect 再重挂。
    // 历史 bug：这三处原先直接内联在 renderMind 内，而 renderMind 每次 undo/redo /
    // 切换项目都会执行 → 监听器与 MutationObserver 无限累积（全工程 59 个
    // addEventListener 对应 0 个 removeEventListener），表现为点击一次触发 N 次
    // showDetail、详情框重复定位、内存持续增长。
    bindContainerControls();
    __f017T = __f017Now();
    observeNodeLayer(jm);
    __f017Seg.observeNodeLayer = __f017Ms(__f017T);

    window.__mindReady = true;
    /* 渲染结束 ⇒ 放开视图态落盘，并把"这一版视野"记一次（旁路缺位时，这就是下一回要还原的那份）。
     * 放在最后：渲染中间态（先建树、再归一、再还原视野）一次都不该被写进旁路。 */
    viewSaveSuppressed = false;
    viewSaveInFlight = null;          // 渲染后内容整体变了 ⇒ 不做"没变就不写"的判等
    scheduleViewStateSave(0);
    setStatus('已加载：' + (data.meta ? data.meta.name : ''));
    /* 载入之后重算"本项目带图附加层"那句（`graph` 只在这一刻刚被捕获）。
     * 剖面本身**不在这里改**：它是会话级的选择，切项目不重置（否则"两剖面交替打开同一个项目"
     * 这条判据根本没法验 —— 每次打开都被重置回缺省档）。 */
    /* 【MS3】画布渲染器跟着数据走：打开项目 / 撤销 / 重做都从这一处过 ⇒ 图形档要重画一次
     * （树形档这一跳是 no-op：`refreshDiagram` 先按能力判，判不是图就只清一层空壳）。
     * ⚠️ 它**只读** `serializeTree()`：派生结果不落盘，所以"重画"不会让 `isDirty()` 变 true。 */
    refreshDiagram();
    /* 【自由画布·拖拽连线】装手势层：位置放在 `state.jm` 就位、节点 DOM 建好**之后**
     * （`installGrips` 要按 `[nodeid]` 找元素），也因此必须在 `refreshDiagram()` 之后 ——
     * 图档会把树容器藏起来，但节点 DOM 还在，把手照样要补（切回树档立刻可见）。
     * ⚠️ 这一跳**不写盘、不动数据**；它顺手调 `edgeSyncLayer()` 把边层补回来（重画或清空）——
     * 重渲染会把挂在那里的 `<svg>` 连同 jmnode 一起清掉（jsMind 的 `clear_nodes`），所以必须每次补。
     * ⚠️ 每次渲染都调是**对的**：jsMind 会重建节点 DOM（旧把手随之消失），容器也是新的； */
    installEdgeLayer();
    __rmArk('afterEdgeLayer');
    /* 【F-032】视口裁剪：**每棵新树装一次**（换项目 / 撤销重做都从这里过）。
     * 位置必须在 `installEdgeLayer()` 之后 —— 那时节点 DOM、形状类（`applyNodeShapes`）、
     * 内嵌块（`embedSyncBlocks`）、边层都已就位，摘/挂都不会漏掉这三样东西。
     * 它只做三件事：① 重置记账（旧 jm 的定时器作废）② 包住 `view.remove_node/update_node`
     * （脱离文档的元素在那两处会踩空，见 `renderer/viewport-cull.js` 的 wrapView）
     * ③ 排一次首屏裁剪（下一拍）。布局、数据、绘制一个字节都不改。 */
    if (MM.cullInstall) MM.cullInstall(jm);
    /* 【tmwemsang】同名重建（折叠/展开）⇒ 把重建前快照的树偏移回填（clearTreeOffsets 已经清过一次）。
     * 放在这里的原因是：此刻节点 DOM 已就位，回填会立刻贴到元素上（内部走 applyTreeOffsets）。 */
    if (__keepOffsets && MM.setTreeOffsets) {
      try { MM.setTreeOffsets(__keepOffsets.themes, __keepOffsets.nodes); } catch (e) { /* 回填失败只是少一次平移 */ }
    }
    /* 【tmw4yy6yt】画布键盘可达性：每棵新树装一次（幂等）—— 给挂载着的节点补
     * `data-node-id` + `tabindex=-1`，并让方向键/Home/End 能在层级里移动焦点。
     * 位置在这里的理由与裁剪相同：节点 DOM 已就位；裁剪会换元素，那边挂载后会再补属性。 */
    if (MM.bindCanvasKeyboard) { try { MM.bindCanvasKeyboard(); } catch (e) { /* 键位装不上不影响渲染 */ } }
    /* 【F-017 D′】收口：`total` = 本函数整体（含未计时段），`unaccounted` = total − 六段之和。
     * 只挂一个全局对象、**不参与任何判定**（D′ 是测量件，不是功能）。 */
    const __f017Total = Math.round((__f017Now() - __f017T0) * 10) / 10;
    const __f017Sum = ['loadTree', 'collapseBelowRoot', 'applyTopicMarkup', 'setTreeOffsets', 'observeNodeLayer', 'centerOnRoot']
      .reduce((a, k) => a + (typeof __f017Seg[k] === 'number' ? __f017Seg[k] : 0), 0);
    const __f017Out = {
      loadTree: __f017Seg.loadTree, collapseBelowRoot: __f017Seg.collapseBelowRoot,
      applyTopicMarkup: __f017Seg.applyTopicMarkup, setTreeOffsets: __f017Seg.setTreeOffsets,
      observeNodeLayer: __f017Seg.observeNodeLayer, centerOnRoot: __f017Seg.centerOnRoot,
      total: __f017Total, unaccounted: Math.round((__f017Total - __f017Sum) * 10) / 10
    };
    if (typeof window !== 'undefined') window.__F017 = Object.assign(window.__F017 || {}, { segments: __f017Out, segmentsAt: new Date().toISOString() });
    /* 【tmwksvtur】首次渲染完成 ⇒ 撤掉骨架（它是纯装饰：没有它应用照常工作，忘了撤只是多一层盖布） */
    try {
      const bs = document.getElementById('boot-skeleton');
      if (bs) { bs.style.opacity = '0'; bs.style.transition = 'opacity .12s'; setTimeout(() => bs.remove(), 140); }
    } catch (e) { /* 忽略 */ }
  }

  function rebuildFromJson(json) {
    // 撤销/重做：装回的是**用户刚才看过的那一版**（内存快照）⇒ 不做"只展开根"的视图归一
    //（理由与判脏口径的影响见 renderMind 的 opts 说明）。
    renderMind(json, { collapseToRoot: false });
  }

  /** 在**工程 JSON**（`serializeTree` 产的那个形状 / 盘上读回来的那一份）里按 id 找节点。
   *  谁需要它：AI 落盘后把"盘上刚长出来的子节点"接进内存（app-ask.js 的 syncMemoryAfterWriteBack）
   *  —— 节点数据整份取自磁盘（id / 标题取回答首行 / 详情放全文这三条规则都在 CLI 那边，
   *  渲染层**不许**自己重算一遍 ✗）。
   *  ⚠️ 这是**唯一实现**：editor.js 里那份同型的小 findNode 是历史包袱，别再添第三份 ✗。
   *  容忍两种入参：整份工程 JSON（带 `data`）或已经是一棵节点子树。 */
  function findJsonNode(json, id) {
    if (!json || !id) return null;
    let hit = null;
    (function walk(n) {
      if (!n || hit) return;
      if (n.id === id) { hit = n; return; }
      (n.children || []).forEach(walk);
    })(json.data || json);
    return hit;
  }

  /* ================= 详情 / 图片面板 ================= */
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function nodeImages(node) {
    return (node && (node.images || (node.data && node.data.images))) || [];
  }
  function nodeFiles(node) {
    return (node && (node.files || (node.data && node.data.files))) || [];
  }

  /* ================= DSH 侧边栏让位（v0.16） =================
   * WebContentsView 是主窗口右侧的覆盖层（不参与 DOM 布局）。
   * 这里只做三件事：
   *   1) 监听 dsh-sidebar:layout → body class + margin 让位（导图与工具栏不被遮住）
   *   2) 状态栏提示 DSH 生命周期（启动中/就绪/失败）
   *   3) 拖宽分隔条：侧栏左缘 6px 热区内 mousedown → 通知主进程接管拖拽
   *      （主进程用 screen.getCursorScreenPoint 轮询改宽度，Escape 结束）
   * token/URL 永不进渲染层（toggle 走应用菜单 Ctrl+B）。 */
  function bindDshSidebar() {
    if (!window.desktop || !window.desktop.on) return;
    /* 【tmwd5gw3n】🤖「重展开」圆钮已删（老板原话：把机器人图标按钮删了）。
     * 现在的重展开/折叠入口是**侧栏左上角那个折叠按钮**（renderer/dsh-in-flow.js）+ 「视图 → 折叠内置 DSH」。 */
    /* 【tmwcx52u8】选项栏那颗「停靠面板」按钮的接线**不在这里**：它走独立文件
     * `renderer/dock-toggle.js`（自包含接线）。理由：本函数是**条件接线**（`desktop.on` 在才绑、
     * 小窗档不绑），实测过"页面上 `MM.bindDshSidebar` 不存在 ⇒ 监听器从没挂上"这一档；
     * 那颗按钮只负责"发一条既有通道 + 回读真值"，跟侧栏布局订阅没有关系，独立挂最稳。 */
    // 收到布局信息 → 应用（订阅与"主动问"共用同一段逻辑，避免两条路各写一份）
    let lastSidebarLayout = '';
    const applyLayout = (info) => {
      const visible = !!(info && info.visible);
      // ⚠️ 第 4 个原生面板（停靠面板）起，width 的语义 = **页面要让出的总量**
      //    （控制栏 + 侧栏 + 面板），不再恒等于"侧栏可见时的占宽"：面板开着而侧栏收起时，
      //    这个数**只含面板**。所以下面两件事要分开判：
      //      · 让位 CSS 的开关（body.dsh-sidebar-on）按 width > 0
      //      · 重开侧栏的圆钮（🤖）仍按 visible
      //    混用会让"侧栏收起、面板开着"这一档要么露出灰缝、要么把 🤖 入口藏掉。
      const width = (info && info.width) || 0;
      // 侧栏**那条带**（控制栏 + 内容）的宽 —— 拖宽热区必须用它（用总量会偏一整个面板宽）
      const sidebarWidth = (visible && info && info.sidebarWidth) || 0;
      const key = visible + ':' + width + ':' + sidebarWidth;
      // 诊断留痕：最后一次**收到**的布局信息（给断言/排查用：能区分"事件没送到"与"送到的是旧值"）
      window.__dshLayoutLast = { visible: visible, width: width, sidebarWidth: sidebarWidth, key: key,
        /* 【tmwcx52u8】把停靠面板开关也留痕：读数/断言要能区分"面板真开了"与"事件没送到" */
        dockOpen: !!(info && info.dockOpen), at: Date.now() };
      // ── 下面三件都是**纯 DOM 同步，每次必做**（幂等、代价极低）──
      // 教训：上一版把它们放进"状态没变就 return"的守卫里 ⇒ 一旦某条路径没触发状态变化，
      // 就让位变量/FAB 落空，用户看到"灰色背景"和"重开圆钮不见了"。守卫只该守住**扰动视图**的那件事。
      document.body.classList.toggle('dsh-sidebar-on', width > 0);
      // 侧栏宽度变量必须显式写：不写就回落到 style.css 的兜底值 420px，
      // 而侧栏实际可能只有 308 ⇒ 页面多留 112px ⇒ 就是用户看到的"侧栏隔壁灰色背景"。
      /* 【tmwebt3fc】inFlow 下主进程给的 `width` 是 occupiedWidth()=**0**（列由页面承载，它不知道列宽）；
       * 而 `renderer/dsh-in-flow.js` 的 applyBasis() 早已把**列宽**（如 390）写进同一个变量。
       * 这里无条件用 width 覆盖 ⇒ 变量被清零，与 #dsh-in-flow-col（390）打架 ⇒ 小地图 right 偏移算错。
       * 修：inFlow 时这个变量**以列的真实宽度为准**；overlay 模式仍照旧用主进程给的 width。 */
      var __inFlowW = (function () {
        try {
          if (!document.body.classList.contains('dsh-in-flow')) return null;
          var col = document.getElementById('dsh-in-flow-col');
          if (!col) return null;
          var cw = Math.round(col.getBoundingClientRect().width);
          return cw > 0 ? cw : null;
        } catch (e) { return null; }
      })();
      var __wVar = (__inFlowW !== null) ? __inFlowW : width;
      document.body.style.setProperty('--dsh-sidebar-width', __wVar + 'px');
      window.__dshSidebarW = __wVar;   /* 【tmwebt3fc】与变量同一口径 */
      // 侧栏那条带自己的宽 + 侧栏是否在屏上（拖宽热区那两个前提，见下面的 sidebarLeftEdge）
      window.__dshSidebarBandW = sidebarWidth;
      window.__dshSidebarVisible = visible;
      // 折叠圆钮（🤖 重开入口）：侧栏可见时藏、折叠时显示
      /* 【tmw8qhzxv】➖/❌ 浮按钮**已删除**：DSH 自己顶部就有 ➖/✕（老板实拍 x≈860–880），
       * 我们这对重复、落在画布区、点了没反应 ⇒ 不修，直接删。
       * 对应的两条 IPC 通道保留（DSH 自己的按钮还在用）。 */
      /* 【tmwd5gw3n】🤖 圆钮已删：可见性不再有第二个入口要同步。 */
      /* 【tmwcx52u8】「停靠面板」按钮的选中态同步**也搬去** `renderer/dock-toggle.js` 了
       * （它自己订阅同一个 `dsh-sidebar:layout`）—— 这里不再重复写第二份，避免两处各判一次。 */
      // ── 只有"扰动视图"这件事需要守卫 ──
      // resize 是告诉渲染层"导图区宽度变了"：若每次都派发，启动时那次主动询问会白白扰动一次视图
      // （浮动详情重定位、树偏移/居中重算 —— 实测把"拖动树后 Esc 保留偏移"的断言搞红）。
      if (key === lastSidebarLayout) return;
      lastSidebarLayout = key;
      window.dispatchEvent(new Event('resize'));
    };
    window.desktop.on('dsh-sidebar:layout', applyLayout);
    // ⚠️ 订阅完必须**主动问一次**当前布局：主进程首次发送发生在页面加载完成之前
    //（`init(win)` 里那次），订阅还不存在 ⇒ 消息丢掉 ⇒ body 上既没有 class 也没有 CSS 变量
    // ⇒ 工具栏右侧被原生侧栏盖住，直到用户拖一下侧栏（拖宽会再发一次）才恢复。
    // 用户实测症状："刚打开时菜单栏被侧栏遮盖，稍微拖一下就恢复"。
    try {
      const st = window.desktop.dsh && window.desktop.dsh.status && window.desktop.dsh.status();
      // 优先用**实际占宽**（status().actualWidth，来自原生 view 的 bounds）：
      // `width` 只是意图/偏好，页面按它预留、侧栏按实际绘制 ⇒ 不一致就多留一条（灰缝）。
      // actualWidth = **页面让位总量**（含停靠面板）；sidebarWidth = 侧栏那条带自己的宽
      const fromStatus = (s) => { if (s) applyLayout({ visible: s.visible, width: s.actualWidth || s.width, sidebarWidth: s.sidebarWidth }); };
      if (st && typeof st.then === 'function') {
        st.then(fromStatus).catch(() => {});
      } else if (st) {
        fromStatus(st);
      }
    } catch (e) { /* 问不到就等事件 */ }
    window.desktop.on('dsh-sidebar:status', (st) => {
      if (!st) return;
      if (st.status === 'starting') setStatus('DSH 启动中…');
      else if (st.status === 'running') setStatus('DSH 就绪（Ctrl+B 切换侧边栏）');
      else if (st.status === 'error') setStatus('DSH 侧边栏异常：' + (st.error || '未知'), true);
    });
    // 仅侧边栏模式：主界面隐藏（外部 AI 迭代主界面时用）；恢复时显示
    window.desktop.on('dsh-sidebar:dsh-only', (on) => {
      document.body.classList.toggle('dsh-only', !!on);
      window.dispatchEvent(new Event('resize'));
    });
    // 拖宽分隔条：当前侧栏左缘 x = 内容宽 - 侧栏宽；热区 ±6px。
    // mousedown 进入拖拽 → mouseup / Escape 结束（宽度计算与 setBounds 全在主进程）。
    if (window.desktop.dsh && window.desktop.dsh.beginDrag) {
      let dragging = false;
      // 侧栏左缘 = 窗口宽 − **侧栏带**宽（不是让位总量：面板开着时总量还含面板 ⇒ 热区偏一个面板宽）
      const sidebarLeftEdge = () => (window.__dshSidebarVisible
        ? window.innerWidth - (window.__dshSidebarBandW || 0) : -9999);
      window.addEventListener('mousemove', (e) => {
        if (dragging) return;
        const onEdge = Math.abs(e.clientX - sidebarLeftEdge()) <= 8;
        document.body.style.cursor = onEdge ? 'col-resize' : '';
      });
      window.addEventListener('mousedown', (e) => {
        if (window.__dshSidebarVisible && (window.__dshSidebarBandW || 0) > 0
            && Math.abs(e.clientX - sidebarLeftEdge()) <= 8) {
          dragging = true;
          window.desktop.dsh.beginDrag();
          e.preventDefault();
        }
      });
      window.addEventListener('mouseup', () => {
        if (dragging) { dragging = false; window.desktop.dsh.endDrag(); }
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && dragging) {
          dragging = false;
          window.desktop.dsh.endDrag();
        }
      });
    }
  }
  /* ================= 状态栏 + 持久错误条（本文件定义，其他模块经 MM 转发调用） =================
   *
   * 【2026-10-27 UI 优化】改版前这一档只有两行：写 textContent + 改 color。两个后果都实测过：
   *   ① **报错只活到"下一次状态写入"**（实测 35ms 就被 `已加载：…` 之类覆盖）——
   *      `app-screens.md` §11 要求错误留在屏幕上、说清什么失败了；
   *   ② `#status-text` 固定 280px + ellipsis ⇒ 长报文只剩前 ~23 个汉字。
   *
   * 修法（**并列第二个载体**，不是替换 —— 状态栏的语义与既有判据一个字都不动）：
   *   · 状态栏照旧只报"最近一次动作"（域 40 直接读 `style.color` 判失败态，见下面那条注释）；
   *   · 新加 `#err-toast`（`index.html` 里有一段长注释说明它为什么不在工具栏、为什么让位给侧栏）：
   *     报错写进去后**一直留着**，直到用户点 ✕ 或下一条报错替换它。不做"几秒后自动消失"——
   *     那只是把"被灰字盖掉"换成"被计时器删掉"，同样是静默。
   *   · 非报错状态把 color 交还给 CSS（`var(--ink-3)` = 4.62:1），不再写死 `var(--ink-3)`（3.24:1）。
   */
  function setStatus(text, isErr) {
    const el = $('#status-text');
    if (!el) return;
    const msg = (text === undefined || text === null) ? '' : String(text);
    el.textContent = msg;
    if (isErr) {
      /* ⚠️ 这个字面量**不许**换成 token / var()：域 40 按 `style.color` 判失败态
       * （`scripts/smoke/40-heat-bars.js` 用 /245,\s*63,\s*63|f53f3f/i 匹配读回来的值），
       * 换成 var(--danger-ink) 会读出 rgb(196,36,42) ⇒ 该域假红。理由与取舍见
       * （token-ok：域 40 按字面量匹配，改 token 会假红）
       * `.review/20261062-UI优化/诊断.md` §4「与三条硬约束的对照」。
       * 对比度补救在**持久载体**上：`#err-toast` 用的是 5.78:1 的 `--danger-ink`。 */
      /* 【tmwdjioiq】内联→CSS：原来用 style.color 直写颜色，改为语义类 .is-error
       * （值仍是 var(--danger-ink)）；类在 style.css 前段。域 40 的判据同步改成读**计算值**。 */
      el.classList.add('is-error');
      el.title = msg;                 // 状态栏会省略，原文挂 title（悬停可看全）
      showErrToast(msg);
    } else {
      el.classList.remove('is-error');   /* 交还 CSS：#status-text 默认 var(--ink-3)，4.62:1 */
      el.title = '最近操作状态';
    }
  }

  /** 把报错写进持久错误条（`#err-toast`）。缺元素时静默返回 —— 状态栏那一手已经报了，不许抛。 */
  function showErrToast(msg) {
    const box = $('#err-toast');
    const txt = $('#err-toast-text');
    if (!box || !txt) return;
    txt.textContent = msg;
    box.hidden = false;
  }

  /** 收起持久错误条（用户点 ✕）。报错原文仍留在状态栏 —— 收起的只是这条浮层。 */
  /* 【tmwlutd5e】跟踪目录有更新：**复用**同一条左下角提示（不新造组件、不弹模态、不抢焦点）。
   * 内容由主进程给（它已经按同一份签名只推一次去过重），这里只负责显示。 */
  (function bindFilesUpdated() {
    const P = (typeof window !== undefined && window.desktop && window.desktop.project) || null;
    if (!P || typeof P.onFilesUpdated !== "function") return;
    P.onFilesUpdated(function (p) {
      const msg = (p && p.message) || 跟踪的文件夹有更新;
      try { showErrToast(msg); } catch (e) { /* 显示不了不影响别的 */ }
    });
  })();

  function hideErrToast() {
    const box = $('#err-toast');
    if (box) box.hidden = true;
  }

  /* 持久错误条的 ✕（`#err-toast` 排在脚本之前 ⇒ 加载期就能取到，不需要等 DOMContentLoaded）。
   * 取不到就什么都不做：草稿窗有自己的一份（`draft-map.js`），主窗缺元素也不许抛。 */
  (function bindErrToastClose() {
    const btn = $('#err-toast-close');
    if (btn) btn.addEventListener('click', () => hideErrToast());
  })();

  /* ================= 剖面（profile）轴：**控件面由剖面生成**（MS4 · docs/DIAGRAM-MODES.md §4.3） =================
   *
   * 这条轴要回答的唯一问题：**这个剖面在界面上有哪些控件**。
   * 判据（§4.3 第 3 条，五个剖面各跑一次）：切成某剖面后
   *   `document.querySelectorAll('[data-cap]')` 的属性集合 **===** 该剖面展开的集合（双向：多一个少一个都红）。
   *
   * ⚠️ 三条"不许"（每一条都对应一次本工程踩过的坑）：
   *   ① **不许在渲染层按剖面名写分支**（形如"剖面变量 === 某个剖面名"的三元/switch）——
   *      那是把同一份矩阵抄第二遍，抄完必然漂。本文件里**一次剖面名都不出现**（判据见冒烟域 58 的
   *      静态扫描：五个剖面名在**剖面轴的两处代码**（本文件 + `app.js`）与 `index.html` 里
   *      作为字符串字面量的出现次数必须 **=== 0**；剖面名只从 `PROFILES` 里来）。
   *   ② **不许给每个控件写死"它在哪个剖面出现"**。清单只声明 `{id, cap}`（我是哪条能力），
   *      出不出**由 `controlsFor(profile, 清单)` 算**（唯一过滤点 ⇒ 想手写一份"恰好相等"的名单，
   *      就只能再加一个过滤点，而那会被"唯一过滤点"那条结构判据抓住）。
   *   ③ **不许把剖面写进数据**。它是**会话级**的视图选择（与 `app-view.js` 里那条"结构轴"的会话级
   *      读数同一条口径）：切剖面**零序列化写入**（盘上 sha256 不变、`isDirty()` 不变）——
   *      否则"窄剖面保存一次"就会顺手把 `meta` 改出一个新键，而那正是 §6.2 禁令要防的那类静默漂移。
   *      ⚠️ 这条注释刻意**不写那条结构轴的变量名**：域 51 的结构判据会数它在哪些文件里出现，
   *      而本工程的注释剥除器对**这个文件**会失步（见 `.review/20261064-MS4剖面开关/probe-strip.js`）
   *      ⇒ 注释里写它等于在代码里写它（实测：写了那条判据就红）。
   *
   * 两档记号怎么落到界面上（与数学矩阵的三档记号一一对应，见 `src/diagram/profiles.js`）：
   *   · ✓ = 支持且默认开 ⇒ 控件**在**、可交互（`data-cap` + `data-cap-on="1"`）；
   *   · ○ = 支持但默认关 ⇒ 控件**在**、**按不动**（`data-cap` + `data-cap-on="0"` + `disabled`，
   *     §3.5 给了"什么条件下才开"；条件由将来的产品路径触发，不由这里拍脑袋打开）；
   *   · ✗ = 本剖面不出现 ⇒ 控件**摘掉 `data-cap` 并藏起来**（`data-cap-off`）。
   *     ⚠️ 摘掉属性而不是只藏起来：判据读的是 `[data-cap]` 的**集合**，
   *     藏起来但属性还在 ⇒ 那一集合就不再等于剖面展开集合（判据当场变红，且红得对 ——
   *     因为"声明了却不在面上"与"在面上"在读数上分不开）。
   */

  /** 受剖面管的控件清单 —— **本工程唯一的控件面声明**（`docs/DIAGRAM-MODES.md` §4.3 第 1 条：
   *  每个控件必须说清自己是哪条能力；没有归属的控件 = 不受剖面管 = 一定会漏）。
   *
   *  两个字段就够：`id`（稳定标识，判据按它点名）+ `cap`（能力编号，**必须**在能力目录里，
   *  否则 `controlsFor` 会响亮抛 `E_PROFILE_CAP`）。
   *  两种挂载方式（区别只在"元素本来就有"还是"由本文件生成"）：
   *   · `target: '#…'` —— 界面上**既有**的控件（工具栏按钮/搜索框）：只给它挂/摘 `data-cap` 与禁用态，
   *     元素本身不动（它的点击行为早就接线在 `app.js`，这里**不重复接一遍**）；
   *   · `mount: true` + `label/run` —— 剖面控件面**自己生成**的控件（挂在 `#cap-bar`）：
   *     不显示时**从 DOM 移除**（不是藏起来）—— 生成物就该随剖面来去。
   *  ⚠️ 清单里**不许**出现"哪个剖面"这三个字以上的信息：出不出由 `controlsFor` 算。
   */
  const CAP_CONTROLS = Object.freeze([
    /* 折叠/展开（`C-F7-05`）：缺省 ✓ 于 complex / mindmap / path，✗ 于 logic / module
     *（那两处"隐藏节点会让路径/依赖断成一截且看不出来"，理由在文档 §3.3.4 / §3.3.5） */
    /* 【tmw6x0in6 裁决 A】**收起全部**与**径向/向日葵**额外打 `graphHidden`：
     * 它们作用的是树布局（`children[].expanded` / 树偏移表），而 `complex` / `logic` / `module`
     * 三档走的是**图渲染器** ⇒ 点了不产生可观察变化（域 71 ④b 实测：收起 45→45、径向 status 不变）。
     * 能力矩阵判 ✓ 说的是"树里支持"，这里判的是"**当前渲染器下点了有没有用**"——两条判据，别混。
     * 处置：图渲染器激活时把它们 `display:none`（复用 `[data-cap-off]`，不占位）；不改能力矩阵、不删功能。 */
    /* 搜索定位（`C-F7-04`）：mindmap 是 ○（"只有用户抱怨面板找不到树里的位置时才补画布内定位"）
     * ⇒ 那一档里搜索框**看得见但按不动**，不是消失。 */
    { id: 'search-locate', cap: 'C-F7-04', target: '#search-go' },   /* 【tmwboq4q5】原来是 '#search-box'：剖面一关就 el.disabled=true ⇒ 搜索框点不进去、打不了字 */
    /* 缩放与平移（`C-F7-01`）：五个剖面全 ✓（唯一的"哪一档都在"的那条）⇒ 这条是控件面判据的
     * **恒在项**：任何剖面里它都该在（少了它就说明过滤逻辑整个坏了，而不是某个剖面特别）。 */
    { id: 'view-reset', cap: 'C-F7-01', target: '#btn-reset-view' },
    /* 【2026-11-05】左下角那两颗「缩小 / 放大」按钮**已按老板要求删掉**（它们原先挂在这里，
     * 靠 `mount: true` 生成到 `#cap-bar`）。
     *   · 为什么可以直接删：**能力 `C-F7-01` 不是这两颗按钮**。缩放那套交互的唯一实现是
     *     树视图的 `zoomViewAt` / 图形档的 `diagramZoomAt`，滚轮手势两个渲染器都接了
     *     （`app-view.js` 的 document wheel 捕获 + 本文件图形宿主那条 Ctrl/⌘+wheel）；
     *   · 删掉按钮**不放松任何判据**：冒烟 59 己⑦ 仍判「缩放后两节点屏幕间距 === s × 原间距、
     *     容差 ≤1px、s>1.01」，只把**驱动**从"点按钮"换成"Ctrl+滚轮"（同一条手势，同一套读数），
     *     并**新增**一条「页脚不再有 `zoom-in/zoom-out` 按钮」的断言（删干净了才算过）；
     *   · `C-F7-01` 在控件面上仍由 `view-reset`（回到中心）代表 —— 恒在项没丢。 */
    /* 手工拖动写回 + 微调（`C-F4-05`）：✓ complex / module，○ logic，✗ mindmap / path
     *（那一档"位置是布局的输出，不是人的输入"⇒ 连"清掉手工位置"这件事都不该存在）。 */
    { id: 'offsets-clear', cap: 'C-F4-05', mount: true, label: '回到自动布局',
      title: '把所有手工拖动过的位置清掉，全部回到自动布局（保存后生效）',
      run: function () {
        const themes = (MM.getTreeOffsets && MM.getTreeOffsets()) || {};
        const nodes = (MM.getNodeOffsets && MM.getNodeOffsets()) || {};
        const n = Object.keys(themes).length + Object.keys(nodes).length;
        if (MM.clearTreeOffsets) MM.clearTreeOffsets();          // 不传参 = 全清（唯一实现，app-view.js）
        setStatus(n ? ('已回到自动布局：清掉 ' + n + ' 处手工位置（保存后生效）')
          : '本来就在自动布局上：没有手工位置要清');
      } },
    /* 【F-017 / C-F4-09】径向·向日葵：`complex` 是 ○（支持但默认关）⇒ 只在那一档出现、由能力算，
     * **本文件不写任何剖面名字面量**（剖面轴按能力判）。实现是纯函数 `renderer/radial-layout.js`
     * （同深度同半径 + 角距判据 + 放不下返回 ok:false），这里只做"取当前坐标 → 算目标 → 写偏移"。
     * 复用既有手工偏移机制（`MM.setTreeOffsets`）⇒ 连线会跟着重画（`app-view.js` 的 show_lines override），
     * 不新增第二条渲染路；"回到自动布局"按钮即可复原。 */
    { id: 'radial-sunflower', cap: 'C-F4-09', mount: true, label: '径向/向日葵', graphHidden: true,
      title: '把顶层主题排成一圈花瓣',
      run: function () {
        const jm = state.jm;
        if (!jm || typeof MM.radialLayout !== 'function') { console.warn('[径向布局] renderer/radial-layout.js 没加载'); /* 已删红字（tmwcwt6vv） */; return; }
        const root = MM.adapter.getRoot(jm);
        const groups = (root && root.children) ? root.children : [];
        const view = function (n) { const v = n && n._data && n._data.view; return v ? { x: v.abs_x, y: v.abs_y, w: v.width, h: v.height } : null; };
        const items = [];
        groups.forEach(function (g) {
          const a = view(g); if (!a) return;
          items.push({ id: g.id, depth: 1, parent: 'root', w: a.w, h: a.h, ax: a.x, ay: a.y });
          (g.children || []).forEach(function (c) { const b = view(c); if (b) items.push({ id: c.id, depth: 2, parent: g.id, w: b.w, h: b.h, ax: b.x, ay: b.y }); });
        });
        if (!items.length) { setStatus('径向布局：当前树没有可排的顶层主题（先展开一层）', true); return; }
        /* 【2026-11-25 · 第④项：把**展开层**接上】布局函数一直支持 `expandedGroups`（见 `radial-layout.js`
         *  第 56–75 行：被点开的那几组，叶子按扇区内的小束排到外环），但这里过去**没有传** ⇒ 用户只能看到概览层
         *  （根 + 花瓣），"点开一组看它的叶子"这条路**算得出来却没人接**。
         *  选择口径：**用户已经在树上展开的顶层主题** = 要排到外环的组（不新引入"选组"这种 UI 概念 ——
         *  用户本来就会用双击展开，那是现成的意图表达）。一个都没展开 ⇒ 只排概览层，与从前逐字节一致。 */
        const expandedGroups = groups.filter(function (g) { return g.expanded === true; }).map(function (g) { return g.id; });
        const res = MM.radialLayout(items, {
          widthOf: function (id) { const it = items.find(function (x) { return x.id === id; }); return it ? it.w : 0; },
          gap: 10, spanRatio: 0.7, expandedGroups: expandedGroups
        });
        if (!res.ok) { setStatus('径向布局放不下：' + res.reason, true); return; }   // **不画半成品**
        const offs = {};
        res.positions.forEach(function (p) {
          const it = items.find(function (x) { return x.id === p.id; });
          if (!it) return;
          const rad = p.thetaDeg * Math.PI / 180;
          offs[p.id] = { x: Math.round(Math.cos(rad) * p.r - it.ax), y: Math.round(Math.sin(rad) * p.r - it.ay) };
        });
        if (MM.setTreeOffsets) MM.setTreeOffsets(null, offs);
        setStatus('径向/向日葵已应用：' + Object.keys(offs).length + ' 个节点（保存后生效；"回到自动布局"可复原）');
      } }
  ]);

  /** 当前剖面（会话级；`null` = 还没应用过 ⇒ 用"全开剖面"当缺省）。**绝不进序列化产物**。 */
  let capProfileName = null;
  /** 载入时那份 `graph`（**只读**：只为了在界面上说清"本项目带图附加层、本剖面不显示"）。
   *  ⚠️ 它**不写回**：`serializeTree` 的字段白名单里没有 `graph`（§6.2 禁令），
   *  盘上那份由主进程 `prepareSavePayload`（载荷没带才取回）保住 —— 这正是 §6.5 判据①验的那条。 */
  let capGraph = null;

  /** 能力矩阵模块（`src/diagram/profiles.js`，UMD ⇒ 挂在 window 上） */
  function profilesModule() { return (typeof window !== 'undefined' && window.MMDiagramProfiles) || null; }

  /** **全开剖面** = 拒绝集为空的那一个（D1 的定义本身，不写死名字）。
   *  为什么按性质找而不是按名字找：① 本文件里一个剖面名都不许出现（见上面 ①）；
   *  ② "全开"这件事的判据就是"零 ✗"（`profileIssues()` 的不变量①），按性质找与按名字找同源同义。 */
  function fullProfile() {
    const P = profilesModule();
    if (!P) return null;
    for (let i = 0; i < P.PROFILES.length; i++) {
      if (P.expandProfile(P.PROFILES[i]).rejected.length === 0) return P.PROFILES[i];
    }
    return null;   // 数据本身坏了（没有零 ✗ 的剖面）⇒ 交给 applyCapSurface 响亮报
  }

  /** 当前剖面读数（没应用过 ⇒ **缺省剖面**）。
   *  ⚠️ 缺省**不是**"全开剖面"：全开剖面开的是**图渲染器**（MS3 起），而升级前每个人打开项目
   *  看到的是树 ⇒ 缺省取"第一个不用图渲染器的剖面"（`defaultCapProfile` 的函数注释里有全文）。
   *  `fullProfile()` 仍在用：它是「切到全开剖面」那个入口与提示文案的落点。 */
  function capProfile() { return capProfileName || defaultCapProfile(); }

  /** 摘掉一个既有控件身上的剖面痕迹（不见的时候走这一支） */
  function hideCapTarget(el) {
    el.removeAttribute('data-cap');
    el.removeAttribute('data-cap-on');
    el.setAttribute('data-cap-off', '1');
    // 只撤销**我们自己**加的禁用（`data-cap-disabled` 是"这一支是我按下去的"的记号）
    if (el.getAttribute('data-cap-disabled') === '1') {
      el.disabled = false;
      el.removeAttribute('data-cap-disabled');
    }
  }

  /** 给一个既有控件挂上剖面痕迹（在面上的时候走这一支） */
  function showCapTarget(el, entry, isOn) {
    /* 【tmwboq4q5】文本控件**不可禁用**：禁用它 = 用户点不进去、打不了字（实测就是这个 bug）。
     * 记号照挂（判据仍能读到 data-cap），但不动 `disabled`。 */
    const isText = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
    el.removeAttribute('data-cap-off');
    el.setAttribute('data-cap', entry.cap);          // ← 判据读的就是这一个属性
    el.setAttribute('data-cap-on', isOn ? '1' : '0');
    if (isOn) {
      if (el.getAttribute('data-cap-disabled') === '1') {
        el.disabled = false;
        el.removeAttribute('data-cap-disabled');
      }
    } else if (!el.disabled) {
      el.disabled = true;
      el.setAttribute('data-cap-disabled', '1');
    }
  }

  /** 生成式控件：挂到 `#cap-bar`（同一个 id 只挂一次；已被摘掉的会重建） */
  function mountCapControl(entry, isOn) {
    const bar = document.getElementById('cap-bar');
    if (!bar) return null;
    let el = bar.querySelector('[data-cap-ctl="' + entry.id + '"]');
    if (!el) {
      el = document.createElement('button');
      el.type = 'button';
      el.setAttribute('data-cap-ctl', entry.id);
      el.textContent = entry.label || entry.id;
      el.addEventListener('click', function () { if (entry.run) entry.run(); });
      bar.appendChild(el);
    }
    el.title = entry.title || '';
    showCapTarget(el, entry, isOn);
    return el;
  }

  /** 生成式控件：不显示就**从 DOM 移除**（生成物不留在面上，免得"看得见但没接线"） */
  function unmountCapControl(entry) {
    const bar = document.getElementById('cap-bar');
    if (!bar) return;
    const el = bar.querySelector('[data-cap-ctl="' + entry.id + '"]');
    if (el) el.remove();
  }

  /**
   * **把某个剖面落到界面上**（本批的核心动作；唯一过滤点就在下面那一次 `controlsFor` 调用）。
   * @param {string} profile 剖面标识符（必须 ∈ `PROFILES`；未知剖面**响亮拒绝**，不静默当全开）
   * @returns {{ok:boolean, profile:(string|null), shown:number, optional:number, reason:string}}
   */
  function applyCapSurface(profile) {
    const P = profilesModule();
    if (!P) {
      /* 已删红字（tmwcwt6vv） */;
      return { ok: false, profile: null, shown: 0, optional: 0, reason: '没有 MMDiagramProfiles 模块' };
    }
    if (P.PROFILES.indexOf(profile) < 0) {
      const why = '未知剖面 ' + JSON.stringify(profile) + '（合法取值：' + P.PROFILES.join(' / ') + '）'
        + ' —— 未知剖面**不静默当成全开剖面**';
      setStatus('切剖面失败：' + why, true);
      return { ok: false, profile: capProfileName, shown: 0, optional: 0, reason: why };
    }
    let res;
    try {
      res = P.controlsFor(profile, CAP_CONTROLS);   // ← 唯一的过滤点（别在别处再算一次）
    } catch (err) {
      /* 剖面数据坏了（能力编号不在目录里 / 控件没声明 cap）⇒ **整块清空**并响亮报。
       * 为什么清空而不是"跳过坏的那一条"：留一半会让界面看起来"剖面生效了"，
       * 而实际上面上少了一个控件、没人知道 —— 那正是"没做却看不出没做"。 */
      CAP_CONTROLS.forEach(function (c) { if (c.mount) unmountCapControl(c); });
      const targets = document.querySelectorAll('[data-cap]');
      Array.prototype.forEach.call(targets, hideCapTarget);
      setStatus('剖面数据有毛病（控件面已清空）：' + ((err && err.message) || err), true);
      return { ok: false, profile: capProfileName, shown: 0, optional: 0, reason: String((err && err.message) || err) };
    }
    capProfileName = profile;
    /* 【tmw6x0in6 裁决 A】当前渲染器是不是"图"：图渲染器下，标了 `graphHidden` 的树专属控件
     * （收起全部 / 径向）**点了没有可观察效果** ⇒ 一并藏掉（不占位）。这是**渲染器**这一层的判据，
     * 与能力矩阵（"树里支不支持"）是两件事 —— 只加这一处，不改矩阵、不删功能。 */
    const graphNow = capDrawsGraph(profile);
    const shownIds = new Set(res.shown.map(function (c) { return c.id; }));
    let nShown = 0, nOptional = 0;
    CAP_CONTROLS.forEach(function (c) {
      const inSurface = shownIds.has(c.id);
      const hiddenByRenderer = !!(c.graphHidden && graphNow);
      const isOn = inSurface && !hiddenByRenderer && P.markOf(profile, c.cap) === P.ENABLED;
      if (inSurface && !hiddenByRenderer) { nShown++; if (!isOn) nOptional++; }
      if (c.mount) {
        if (inSurface && !hiddenByRenderer) mountCapControl(c, isOn); else unmountCapControl(c);
        return;
      }
      const el = document.querySelector(c.target);
      if (!el) return;               // 这个窗口没有该控件（草稿窗等）⇒ 不是错误，也不是"漏了"
      if (inSurface && !hiddenByRenderer) showCapTarget(el, c, isOn); else hideCapTarget(el);
    });
    /* 换渲染器（MS3）：**唯一**的切换点 —— 上面那一次 `controlsFor` 决定"有哪些控件"，
     * 这里决定"画布用哪套渲染器"。判决**按能力**算（`capDrawsGraph`），不按剖面名。 */
    syncCanvasRenderer(profile);
    const sel = document.getElementById('profile-select');
    if (sel && sel.value !== profile) sel.value = profile;
    /* 【20261070】剖面落地的**最后一拍**：把这个剖面报给主进程。
     * 为什么在这里、而不是在各个切剖面入口：入口有四个（下拉框 / 「切到全开剖面」按钮 /
     * 启动缺省 / 将来的命令面），都调 `applyCapSurface` ⇒ 只挂在入口上必然漏一处；
     * 这里是"剖面真的落到界面上"的唯一位置。
     * 为什么是事件驱动而不是定时器/轮询：轮询会在"切完剖面"与"菜单变灰"之间留一拍，
     * 而那一拍正好是还能从原生菜单绕过剖面限制的窗口（本批要消灭的就是这个空窗）。
     * 发的内容是**剖面标识符**本身：哪条能力属于哪个剖面只在 `src/diagram/profiles.js` 说，
     * 这里与主进程都不许各自再算一份"哪些菜单项该灰"。
     * 失败**不阻断**：没接线（浏览器直开 / 老 preload）就静默跳过 —— 剖面已经落地了。 */
    try {
      if (window.desktop && window.desktop.app && window.desktop.app.capProfile) {
        window.desktop.app.capProfile(profile);
      }
    } catch (e) { /* 通知失败不改结论：界面上的剖面已经切好了 */ }
    return { ok: true, profile: profile, shown: nShown, optional: nOptional, reason: '' };
  }

  /** 读数出口（冒烟只拿它读"当前是什么"，判据本身一律读 DOM/盘上字节 —— 不拿这个自证） */
  function capSurfaceRead() {
    const on = [];
    const all = [];
    document.querySelectorAll('[data-cap]').forEach(function (el) {
      const rec = {
        cap: el.getAttribute('data-cap'),
        on: el.getAttribute('data-cap-on') === '1',
        id: el.id || el.getAttribute('data-cap-ctl') || '',
        rendered: el.getClientRects().length > 0
      };
      all.push(rec);
      if (rec.on) on.push(rec.cap);
    });
    return {
      profile: capProfile(),
      controls: all,
      enabledCaps: on,
      note: '',   /* 【tmwcvll6t】注记已删，读数保留字段以不破冒烟口径 */
      graph: capGraph ? {
        layers: countOf(capGraph.layers), containers: countOf(capGraph.containers),
        edges: countOf(capGraph.edges), annotations: countOf(capGraph.annotations)
      } : null
    };
  }

  function countOf(v) { return Array.isArray(v) ? v.length : 0; }

  /** 剖面条那一行提示（`docs/DIAGRAM-MODES.md` §6.5 判据①的可判形式之一：**看得见地说明**
   *  + 一个「切到全开剖面」的入口）。
   *
   *  **三档措辞，逐档都有出处，别在这里自由发挥**：
   *   · **画图档**（`capDrawsGraph` 真 —— 这一档真的把同一份树数据交给图渲染器）⇒
   *     报"画的是什么"（节点/边/层带/容器的**现算**读数）+ **逐个点名仍然缺的那一档导出**
   *     （PNG 今天没有光栅器，见 §10.3）。⚠️ 这一档**不许**只剩一句"支持图渲染" —— 没做的那条
   *     要能被读的人看见，含糊就是假。
   *   · 树形剖面 + 盘上**有** `graph` ⇒ 报四类计数 + "**本剖面不显示**" + "数据原样保留，保存不会抹掉"
   *     （后半句就是判据①验的那件事：窄剖面保存一次 `graph` 逐字节不变）；
   *   · 树形剖面 + 盘上**没有** `graph` ⇒ **一个字都不说**（默认档零噪声：与从前逐字节相同）。
   *
   *  ⚠️ 旧措辞里的那句「图形渲染尚未接界面」**已经删掉**：MS3 之后它是假的（三个图剖面真的在画）。
   *  说假话比不说更坏 —— 这条注释就是防下一个人把它写回去。
   */
  /* 【tmwcvll6t】refreshProfileNote() 整段删除：剖面的"有图但没画"提示不再出现在界面上。
   * 注意：**只删给人看的那一块** —— `capGraph` 的捕获/写回保护一行未动（保存要靠它）。 */

  /* ================= 图渲染层（MS3）：剖面决定"画布用哪套渲染器"，数据只有一份 =================
   *
   * 用户在界面上能看到的差别（结论在 `docs/DIAGRAM-MODES.md` §5.1）：
   *   · **树形剖面**（把 `C-F3-01` 判 ✗ 的那些）⇒ 画布仍是 jsMind 的节点树，一行都不动它；
   *   · **图形剖面**（`C-F3-01` 支持的）⇒ 把**同一份**节点树交给 `src/diagram/` 的 SVG 内核
   *     （层带 / 容器 / 六种形状 / 正交绕线 / 逐点 overpass / 双向箭头都在那边算）。
   * 两套渲染器**不同时显示**；数据**只有一份**（`serializeTree()` 现读现画，派生结果不落盘）。
   *
   * ⚠️ 六条纪律（每条都对应一个会被判据抓住的坏结果）：
   *   ① **不许在渲染层按剖面名分支**：选哪套渲染器由 `capDrawsGraph(profile)` **按能力**算
   *      （`C-F3-01` = "图"这件事的最小单元）。本文件 + `app.js` + `index.html` 里五个剖面名的
   *      字符串字面量 **=== 0**（域 58 的乙 静态扫描；本文件连注释里都不写）。
   *   ② **切剖面零写入**：这里**只读** `serializeTree()`；派生结果一个字节都不进盘
   *      ⇒ 切 N 次剖面 `isDirty()` 仍 false、盘上 sha256 不变（判据 5）。
   *   ③ **派生结果不落盘**：盘上 `graph` 只在导入/显式编辑时才有；这里是**现算**（§6.5 判据②）。
   *   ④ **jsMind 一个字节都不动**（判据 9）：只是把它的容器 `display:none`，不碰它的内部与样式。
   *   ⑤ **画不出就响亮说、并退回树视图**：内核的 `E_TEXT_OVERFLOW` 一类错误**不许**吞掉
   *      （"没画出来"与"画出来了"在屏幕上必须分得开）。
   *   ⑥ **id 过桥**：内核的 id 规范是 `/^[a-z0-9][a-z0-9-]*$/`（与 `src/schema.js` 同一套），而项目
   *      节点 id 是任意字符串 ⇒ 派生层做一次 `n000/n001/…` 映射，反向映射挂到 DOM 的 `data-tree-id`
   *      （点节点开详情、`meta.nodeOffsets` 都靠它）。零填充 ⇒ 字典序 == 数字序，与内核"按 id 排序"
   *      的确定性口径一致。
   */

  /** 缩放档（`C-F7-01`：80%–280%，到边界就夹住 —— 不给"再放大一点"） */
  const DIAGRAM_ZOOM = Object.freeze({ min: 0.8, max: 2.8 });
  /** 层带外扩 / 层带顶部留给标签的净空 / 容器外扩（都是渲染层的口径，不改内核） */
  const DIAGRAM_LAYER_PAD = 8;
  const DIAGRAM_LAYER_HEAD = 22;
  const DIAGRAM_CONTAINER_PAD = 12;
  /** 判据 1 要的"元素种类齐全"里，`subtitle` 那一档取详情正文的前若干字（纯预览，不改数据） */
  const DIAGRAM_SUBTITLE_MAX = 48;

  /** 图渲染内核（`src/diagram/index.js`，UMD ⇒ `window.MMDiagram`） */
  function diagramModule() { return (typeof window !== 'undefined' && window.MMDiagram) || null; }

  /** 这一档剖面要不要用**图渲染器** —— 按**能力**判，绝不按剖面名判（见纪律①）。
   *  判据：它支持"边端点"（`C-F3-01`）—— 那是"图"这件事的最小单元；树形剖面把
   *  `C-F3-01`…`C-F3-19` 整组判 ✗（`docs/DIAGRAM-MODES.md` §3.3.2 / §3.3.3）。 */
  function capDrawsGraph(profile) {
    const P = profilesModule();
    return !!P && !!profile && P.supports(profile, 'C-F3-01');
  }

  /** **缺省剖面** = `PROFILES` 里第一个**不用图渲染器**的（按性质找，不写死名字）。
   *
   *  为什么缺省不是"全开剖面"（MS4 当初的取值）：全开剖面开的是**图渲染器**，而升级前每个人
   *  打开项目看到的是**树**。把缺省留成全开剖面 ⇒ 升级后所有项目一打开就变成一张自动布局的图
   *  —— 那不是"把内核接进画布"，那是"换掉默认视图"（另需逐项重新验收，不是本批的事）。
   *  ⇒ **缺省取树**：升级前后默认体验一致；图由人主动切过去，而（**已删除**：卡 tmwcvll6t 把那条注记整块去掉了）原先那条提示里
   *  本来就带着「切到全开剖面」的入口（§6.5 判据①）。 */
  function defaultCapProfile() {
    const P = profilesModule();
    if (!P) return null;
    for (let i = 0; i < P.PROFILES.length; i++) {
      if (!capDrawsGraph(P.PROFILES[i])) return P.PROFILES[i];
    }
    return P.PROFILES[0];
  }

  /** 真测量（`C-F5-01`：同一串中文在两种字体下宽度不同 ⇒ 必须**按字体量**，不许按字数估）。
   *  内核的 `createMeasurer({ measureText })` 会按 (文本, 字号, 字体, 字重) 缓存（`C-F5-02`）——
   *  ⇒ 这里是唯一一处 canvas 调用，缓存不许在这里再写一份。 */
  let diagramMeasureCtx = null;
  function canvasMeasureText(text, o) {
    const opt = o || {};
    if (!diagramMeasureCtx) {
      const cv = document.createElement('canvas');
      diagramMeasureCtx = cv.getContext('2d');
    }
    if (!diagramMeasureCtx) throw new Error('画布拿不到 2D context ⇒ 量不出文字宽度（不许静默按字数估）');
    diagramMeasureCtx.font = (opt.fontWeight || 400) + ' ' + (opt.fontSize || 14) + 'px '
      + (opt.fontFamily || 'sans-serif');
    return diagramMeasureCtx.measureText(String(text === undefined || text === null ? '' : text)).width;
  }

  /** 图形档的画布状态（**会话级**：缩放/平移/派生读数 —— 一个字节都不进序列化产物） */
  let diagramState = { on: false, profile: null, zoom: 1, tx: 0, ty: 0, facts: null, reason: '' };
  let diagramBound = false;
  let diagramPan = null;
  let diagramPanMoved = false;

  const numOr = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

  function diagramHostEl() { return document.getElementById('diagram-host'); }
  function diagramStageEl() { return document.getElementById('diagram-stage'); }
  function diagramContainerEl() { return document.getElementById('mindmap-container'); }

  /** 节点标题 / 正文的**纯文本**：复用 `src/convert.js` 的 `stripHtml`（先剥标签后解实体，
   *  有单测守着；不许在这里写第二份）。 */
  function diagramPlainText(html) {
    const C = (typeof window !== 'undefined' && window.MMConvert) || null;
    if (C && typeof C.stripHtml === 'function') return C.stripHtml(html);
    return String(html === undefined || html === null ? '' : html).replace(/<[^>]*>/g, '').trim();
  }

  /** 一个树节点 ⇒ 图里的一行（三段式 + 形状）。
   *  **形状派生规则**（六种形状的唯一真源就在这里）：
   *    · 根                     ⇒ `cylinder`（汇总 / 数据源）
   *    · 有条目层（`items[]`）    ⇒ `row`（它本身就是"逐条清单"，画成行卡）
   *    · 带标签（`tags[]`）       ⇒ `pill`
   *    · 带 AI 问答（v2 的 `qa[]`，或 v3 条目层里 `type:'qa'` 的那一条） ⇒ `diamond`（"这里是个待判断的问题"）
   *    · 有子节点                ⇒ `round`
   *    · 其余（叶子）             ⇒ `rect`
   *  三段式（`C-F1-02`）：主标题 = 节点标题；副标题 = 详情正文的前几十字；徽标 = 子节点数。
   *
   *  ⚠️ `diamond` 的判据必须**排在 `items ⇒ row` 之前**：v3 把 `qa[]` 收敛成了
   *  `items[type:'qa']`，若先判 `Array.isArray(n.items)`，条目化的问答节点就永远被画成行卡
   *  —— 几何对、语义错（`docs/DIAGRAM-MODES.md` §2.1 的「端到端不可达」块记录过这次事故）。
   *  ⇒ 判据是"条目里有 qa"（`hasQaItem`），不是"有 items"。 */
  function hasQaItem(n) {
    if (!Array.isArray(n.items)) return false;
    for (let i = 0; i < n.items.length; i++) {
      if (n.items[i] && n.items[i].type === 'qa') return true;
    }
    return false;
  }
  function diagramNodeOf(n, depth) {
    const kids = Array.isArray(n.children) ? n.children : [];
    let type = 'rect';
    if (depth === 0) type = 'cylinder';
    else if (hasQaItem(n)) type = 'diamond';
    else if (Array.isArray(n.items)) type = 'row';
    else if (Array.isArray(n.tags) && n.tags.length) type = 'pill';
    else if (Array.isArray(n.qa) && n.qa.length) type = 'diamond';
    else if (kids.length) type = 'round';
    const row = { id: '', type: type, title: diagramPlainText(n.topic) };
    const sub = diagramPlainText(String(n.detail || '').slice(0, 400));
    if (sub) row.subtitle = sub.length > DIAGRAM_SUBTITLE_MAX ? (sub.slice(0, DIAGRAM_SUBTITLE_MAX) + '…') : sub;
    if (kids.length) row.badge = String(kids.length);
    return row;
  }

  /** 层带（`C-F2-04`）：**每个 rank 一条**，LR 时是竖带、TB 时是横带；标签在顶部预留的净空里。
   *  rank 由内核的 `assignRanks`（Sugiyama 第②步）从**边集**算 —— 而派生边集就是父子关系
   *  ⇒ 树的 rank == 深度。层带只是把"同一 rank"这件事画成背景分区，**不参与避障**。 */
  function diagramDeriveLayers(nodes, info, rects, direction, treeIdOf) {
    const depths = [];
    nodes.forEach(function (row) {
      const d = info.get(treeIdOf.get(row.id)).depth;
      if (depths.indexOf(d) < 0) depths.push(d);
    });
    depths.sort(function (a, b) { return a - b; });
    let subMin = Infinity, subMax = -Infinity;
    nodes.forEach(function (row) {
      const r = rects[row.id];
      if (!r) return;
      if (direction === 'LR') { subMin = Math.min(subMin, r.y); subMax = Math.max(subMax, r.y + r.h); }
      else { subMin = Math.min(subMin, r.x); subMax = Math.max(subMax, r.x + r.w); }
    });
    if (!isFinite(subMin) || !isFinite(subMax)) return [];
    const out = [];
    depths.forEach(function (d) {
      let mMin = Infinity, mMax = -Infinity;
      nodes.forEach(function (row) {
        if (info.get(treeIdOf.get(row.id)).depth !== d) return;
        const r = rects[row.id];
        if (!r) return;
        const a = direction === 'LR' ? r.x : r.y;
        const b = direction === 'LR' ? r.x + r.w : r.y + r.h;
        mMin = Math.min(mMin, a); mMax = Math.max(mMax, b);
      });
      if (!isFinite(mMin)) return;
      const subLen = subMax - subMin;
      out.push({
        id: 'layer-' + d,
        label: '第 ' + (d + 1) + ' 层',
        labelSide: 'top',
        rect: direction === 'LR'
          ? [mMin - DIAGRAM_LAYER_PAD, subMin - DIAGRAM_LAYER_PAD - DIAGRAM_LAYER_HEAD,
            (mMax - mMin) + 2 * DIAGRAM_LAYER_PAD, subLen + 2 * DIAGRAM_LAYER_PAD + DIAGRAM_LAYER_HEAD]
          : [subMin - DIAGRAM_LAYER_PAD, mMin - DIAGRAM_LAYER_PAD - DIAGRAM_LAYER_HEAD,
            subLen + 2 * DIAGRAM_LAYER_PAD, (mMax - mMin) + 2 * DIAGRAM_LAYER_PAD + DIAGRAM_LAYER_HEAD]
      });
    });
    return out;
  }

  /** 容器（`C-F2-01`）：**每个顶层主题的子树一个框**（`layout:'free'`，子项用自己的坐标）。
   *  这是"分组"在树上的自然对应物：分组 = 一棵子树（§3.3.2「关掉后它在哪表达」那一栏）。
   *  框 = 子项包围盒 + `CONTAINER_PAD`，顶部再留一点给标题（否则标题压在第一个子项上）。 */
  function diagramDeriveContainers(nodes, info, rects, treeIdOf, dIdOf) {
    const out = [];
    const isUnder = function (treeId, rootId) {
      let cur = treeId;
      while (cur) {
        const rec = info.get(cur);
        if (!rec) return false;
        if (rec.parent === rootId) return true;
        cur = rec.parent;
      }
      return false;
    };
    nodes.forEach(function (row) {
      const treeId = treeIdOf.get(row.id);
      const rec = info.get(treeId);
      if (!rec || rec.depth !== 1) return;
      const kids = [];
      nodes.forEach(function (other) {
        const ot = treeIdOf.get(other.id);
        if (ot === treeId) return;
        if (isUnder(ot, treeId)) kids.push(other.id);
      });
      if (!kids.length) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      kids.forEach(function (id) {
        const r = rects[id];
        if (!r) return;
        minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h);
      });
      if (!isFinite(minX)) return;
      const pad = DIAGRAM_CONTAINER_PAD;
      out.push({
        id: 'ct-' + treeId.replace(/[^a-z0-9-]/gi, '').slice(0, 24) || ('k' + out.length),
        label: diagramPlainText(row.title),
        layout: 'free',
        rect: [minX - pad, minY - pad - 14, (maxX - minX) + 2 * pad, (maxY - minY) + 2 * pad + 14],
        children: kids
      });
    });
    return out;
  }

  /** 数据里那份 `graph`（导入 / 显式编辑时才存在）⇒ 只挑**内核认的**字段（未知键会被响亮拒绝）。 */
  function diagramPickStoredParts(stored, dIdOf) {
    const parts = { edges: [], layers: [], containers: [], annotations: [], grid: null, gap: null };
    if (!stored) return parts;
    if (typeof stored.grid === 'number' && isFinite(stored.grid)) parts.grid = stored.grid;
    if (stored.gap && typeof stored.gap === 'object' && !Array.isArray(stored.gap)) {
      const g = {};
      if (numOr(stored.gap.node) !== null) g.node = stored.gap.node;
      if (numOr(stored.gap.rank) !== null) g.rank = stored.gap.rank;
      if (Object.keys(g).length) parts.gap = g;
    }
    (Array.isArray(stored.layers) ? stored.layers : []).forEach(function (l) {
      if (!l || !Array.isArray(l.rect) || l.rect.length !== 4) return;
      if (!l.rect.every(function (v) { return numOr(v) !== null; })) return;
      const one = { id: 'layer-s' + parts.layers.length, rect: l.rect.slice() };
      if (typeof l.label === 'string') one.label = l.label;
      if (l.labelSide === 'left' || l.labelSide === 'top') one.labelSide = l.labelSide;
      if (typeof l.fill === 'string' && l.fill) one.fill = l.fill;
      /* 水印（`C-F2-06` 第三档）：**必须搬**。内核的 schema 认 `watermark{text,rotate,opacity}`，
       * 但桥接不搬 ⇒ 数据里写了、画布上 0 条（`docs/DIAGRAM-MODES.md` §2.2 的「端到端不可达」块）。
       * 只搬合法的子字段（空 text 等于没写；rotate/opacity 走数值守卫，越界交给内核报错）。 */
      if (l.watermark && typeof l.watermark === 'object' && !Array.isArray(l.watermark)
        && typeof l.watermark.text === 'string' && l.watermark.text) {
        const wm = { text: l.watermark.text };
        if (numOr(l.watermark.rotate) !== null) wm.rotate = l.watermark.rotate;
        if (numOr(l.watermark.opacity) !== null) wm.opacity = l.watermark.opacity;
        one.watermark = wm;
      }
      parts.layers.push(one);
    });
    (Array.isArray(stored.containers) ? stored.containers : []).forEach(function (c) {
      if (!c || !Array.isArray(c.rect) || c.rect.length !== 4) return;
      if (!c.rect.every(function (v) { return numOr(v) !== null; })) return;
      const kids = (Array.isArray(c.children) ? c.children : [])
        .map(function (id) { return dIdOf.get(id); }).filter(Boolean);
      if (!kids.length) return;                     // 子项全被折叠掉 ⇒ 这个框没有对象
      const box = {
        id: 'ct-s' + parts.containers.length,
        label: typeof c.label === 'string' ? c.label : '',
        layout: c.layout === 'stack' ? 'stack' : 'free',
        rect: c.rect.slice(), children: kids
      };
      /* 容器的 `padding` / `gap`（`C-F2-02`）：内核与 schema 都认，桥接不搬 ⇒ 写多少行距都恒为
       * 内核缺省 8px（`docs/DIAGRAM-MODES.md` §2.2 的「端到端不可达」块）。范围交给内核 schema 判，
       * 这里只挡"不是数"的值（挡了就等于没写，而不是把 NaN 灌进几何）。 */
      if (numOr(c.padding) !== null) box.padding = c.padding;
      if (numOr(c.gap) !== null) box.gap = c.gap;
      parts.containers.push(box);
    });
    (Array.isArray(stored.annotations) ? stored.annotations : []).forEach(function (a) {
      if (!a || typeof a.text !== 'string' || !a.text) return;
      if (!Array.isArray(a.at) || a.at.length !== 2) return;
      if (numOr(a.at[0]) === null || numOr(a.at[1]) === null) return;
      const one = { id: 'note-' + parts.annotations.length, text: a.text, at: [a.at[0], a.at[1]] };
      if (typeof a.style === 'string' && a.style) one.style = a.style;
      parts.annotations.push(one);
    });
    return parts;
  }

  /**
   * **树 → 图**（派生规则的唯一实现；**纯读**，不写盘）。
   *
   * 七条规则（照着读就能自己复算一遍）：
   *   ① **节点集** = 树的前序；`expanded === false` 的后代**不进图**（与 jsMind 的可见性同一条语义
   *      ⇒ 切渲染器不会突然把 900 个节点全摊开）。
   *   ② **边** = 每条父子关系一条 `orthogonal` 边（父 `e`→子 `w`；TB 时 `s`→`n`），单向 end 箭头。
   *      盘上有 `graph.edges` ⇒ **按数据画**（导入/显式编辑的图；双向箭头 `arrow.start` 只从数据来）。
   *   ③ **分层** = 内核的 Sugiyama 四步（`layoutOfDoc` 的 `assignRanks`），输入就是②那张边集。
   *   ④ **层带** = 每个 rank 一条（仅当该剖面 `C-F2-04` ✓）；**容器** = 每个顶层主题的子树一个
   *      （仅当 `C-F2-01` ✓）—— 剖面判 ✗ 的那条**一条都不进 doc**（同一份数据、不同剖面看不同东西）。
   *   ⑤ **形状/三段式** 见 `diagramNodeOf`。
   *   ⑥ **人工位置**：`meta.themeOffsets` + `meta.nodeOffsets`（**同一份键域**，不新造坐标）
   *      叠加到自动布局的坐标上 —— 两个渲染器共用这一份偏移。
   *   ⑦ **一帧都不写盘**：返回的 doc 只活在内存里，下一个人要的就是这个。
   *
   * @param {object} json `serializeTree()` 的产物（`{meta, data, graph?}`）
   * @param {string} profile 剖面标识符
   * @returns {{graph:object, nodes:Array, rects:object, maps:object}|null}
   */
  function deriveDiagramDoc(json, profile) {
    const D = diagramModule();
    const P = profilesModule();
    if (!D) throw new Error('图渲染内核没加载（window.MMDiagram 缺 —— src/diagram/index.js 的 10 个 script）');
    const tree = json && json.data;
    if (!tree || typeof tree.id !== 'string' || !tree.id) return null;
    const meta = (json && json.meta) || {};
    const manual = {};
    [meta.themeOffsets, meta.nodeOffsets].forEach(function (bucket) {
      if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return;
      Object.keys(bucket).forEach(function (k) {
        const v = bucket[k];
        if (v && numOr(v.x) !== null && numOr(v.y) !== null) manual[k] = { x: v.x, y: v.y };
      });
    });
    /* 盘上那份 `graph`（导入 / 显式编辑时才存在）。
     * ⚠️ 它**不在** `serializeTree()` 的产物里（那是有意的：`graph` 不在字段白名单，§6.2 禁令），
     * 所以这里读的是 `renderMind` 在"载入一份新数据"那一刻捕获的**只读副本** `capGraph`
     * （`json.graph` 优先 —— 撤销/重做传进来的快照里若带了它也照用）。 */
    const storedSrc = (json.graph && typeof json.graph === 'object' && !Array.isArray(json.graph))
      ? json.graph : capGraph;
    const stored = (storedSrc && typeof storedSrc === 'object' && !Array.isArray(storedSrc)) ? storedSrc : null;
    const direction = (stored && stored.direction === 'TB') ? 'TB' : 'LR';

    /* ① 节点集 + id 过桥（见文件头纪律⑥） */
    const nodes = [];
    const info = new Map();       // 树 id → { depth, parent, kids: [树 id] }
    const dIdOf = new Map();      // 树 id → 图 id
    const treeIdOf = new Map();   // 图 id → 树 id
    (function walk(n, depth, parentTreeId) {
      if (!n || typeof n.id !== 'string' || !n.id) return;
      const treeId = n.id;
      if (dIdOf.has(treeId)) return;                     // 同一 id 出现两次：第一次为准（不重复画）
      const kids = Array.isArray(n.children)
        ? n.children.filter(function (k) { return k && typeof k.id === 'string' && k.id; }) : [];
      const did = 'n' + String(nodes.length).padStart(3, '0');
      const row = diagramNodeOf(n, depth);
      row.id = did;
      nodes.push(row);
      dIdOf.set(treeId, did);
      treeIdOf.set(did, treeId);
      info.set(treeId, { depth: depth, parent: parentTreeId, kids: [] });
      if (parentTreeId && info.has(parentTreeId)) info.get(parentTreeId).kids.push(treeId);
      if (n.expanded === false) return;                   // 折叠：后代不进图
      kids.forEach(function (k) { walk(k, depth + 1, treeId); });
    })(tree, 0, null);
    if (!nodes.length) return null;

    /* ② 边：数据优先，否则按父子关系派生 */
    const parts = diagramPickStoredParts(stored, dIdOf);
    const edges = [];
    if (parts.edges.length) {
      parts.edges.forEach(function (e, i) { edges.push(e); });
    } else if (stored && Array.isArray(stored.edges) && stored.edges.length) {
      stored.edges.forEach(function (e) {
        if (!e || !e.from || !e.to) return;
        const f = dIdOf.get(e.from.node);
        const t = dIdOf.get(e.to.node);
        if (!f || !t) return;                             // 端点被折叠掉 ⇒ 这条边不画（不静默补一条）
        const one = { id: 'e' + String(edges.length).padStart(3, '0'), from: { node: f }, to: { node: t },
          route: (e.route === 'straight' || e.route === 'curve') ? e.route : 'orthogonal' };
        if (e.from.port) one.from.port = e.from.port;
        if (e.to.port) one.to.port = e.to.port;
        if (e.style === 'dashed' || e.style === 'dotted' || e.style === 'solid') one.style = e.style;
        if (typeof e.color === 'string' && e.color) one.color = e.color;
        if (typeof e.label === 'string' && e.label) one.label = e.label;
        if (e.arrow && typeof e.arrow === 'object') {
          one.arrow = { start: !!e.arrow.start, end: e.arrow.end !== false };
        }
        edges.push(one);
      });
    } else {
      nodes.forEach(function (row) {
        const rec = info.get(treeIdOf.get(row.id));
        if (!rec || !rec.parent) return;
        const pid = dIdOf.get(rec.parent);
        if (!pid) return;
        edges.push({
          id: 'e' + String(edges.length).padStart(3, '0'),
          from: { node: pid, port: direction === 'LR' ? 'e' : 's' },
          to: { node: row.id, port: direction === 'LR' ? 'w' : 'n' },
          route: 'orthogonal',
          arrow: { start: false, end: true }
        });
      });
    }

    /* ③ 布局（Sugiyama 四步）—— 只算坐标，不画
     *
     * **`graph.pinned` 在这里第一次真的被读**（收口批 · 乙）：盘上的 `pinned[]`（树 id）过桥成图 id
     * 交给内核，并把「人工位置」当成 `offsets` 一起传下去 —— 于是"钉住"的语义在内核里成立：
     * 被钉住的节点坐标 = 自动布局位置 ⊕ 偏移，**且它不参与 `pinnedAvoid` 的推挤**
     * （原先的顺序是"先布局、布局器完全不知道 pinned，再在外面把偏移加上去" ⇒ pinned 一个字节都没被读）。
     * `offsets` 的键域 = `meta.themeOffsets` + `meta.nodeOffsets` 的同一份（§6.1：不新造坐标）。 */
    const pinnedTree = (stored && Array.isArray(stored.pinned)) ? stored.pinned : [];
    const pinnedDid = pinnedTree.map(function (id) { return dIdOf.get(id); }).filter(Boolean);
    const manualDid = {};
    nodes.forEach(function (row) {
      const off = manual[treeIdOf.get(row.id)];
      if (off) manualDid[row.id] = off;
    });
    const lay = D.layoutOfDoc({ graph: { direction: direction, edges: edges, pinned: pinnedDid }, nodes: nodes },
      { measureText: canvasMeasureText, offsets: manualDid });

    /* ⑥ 人工位置：**内核已经解过 pinned 的那些不再叠第二次**（否则双重叠加）；
     *    其余节点的偏移照旧在布局结果上叠加（既有行为，两个渲染器共用同一份偏移）。 */
    const resolved = {};
    ((lay.report && lay.report.explicit) || []).forEach(function (e) { resolved[e.id] = true; });
    const rects = {};
    nodes.forEach(function (row) {
      const r = lay.rects[row.id];
      if (!r) return;
      const off = resolved[row.id] ? null : manual[treeIdOf.get(row.id)];
      rects[row.id] = { x: r.x + (off ? off.x : 0), y: r.y + (off ? off.y : 0), w: r.w, h: r.h };
      row.rect = [rects[row.id].x, rects[row.id].y, rects[row.id].w, rects[row.id].h];
    });

    /* ④ 层带 / 容器：**能力开没开由剖面决定**（判 ✗ 的一条都不进 doc） */
    const supports = function (cap) { return !!P && P.markOf(profile, cap) === P.ENABLED; };
    const layers = supports('C-F2-04')
      ? (parts.layers.length ? parts.layers : diagramDeriveLayers(nodes, info, rects, direction, treeIdOf))
      : [];
    const containers = supports('C-F2-01')
      ? (parts.containers.length ? parts.containers
        : diagramDeriveContainers(nodes, info, rects, treeIdOf, dIdOf))
      : [];

    const graph = {
      version: 1,
      profile: profile,
      direction: direction,
      grid: parts.grid === null ? 8 : parts.grid,
      edges: edges,
      layers: layers,
      containers: containers
    };
    if (parts.gap) graph.gap = parts.gap;
    if (parts.annotations.length) graph.annotations = parts.annotations;
    return { graph: graph, nodes: nodes, rects: rects, maps: { dIdOf: dIdOf, treeIdOf: treeIdOf } };
  }

  /** 把 stage 的 transform 落到 DOM 上（**一个 transform** —— 与 jsMind 那套同一手法，
   *  两套坐标系是"放大后显示不全"的老病因），同时把读数挂成 `data-*` 供判据读取。 */
  function diagramApplyTransform() {
    const st = diagramStageEl();
    const host = diagramHostEl();
    if (!st) return;
    const s = diagramState.zoom;
    st.style.transform = 'translate(' + diagramState.tx + 'px,' + diagramState.ty + 'px) scale(' + s + ')';
    if (host) {
      host.setAttribute('data-zoom', String(s));
      host.setAttribute('data-tx', String(Math.round(diagramState.tx)));
      host.setAttribute('data-ty', String(Math.round(diagramState.ty)));
    }
  }

  /** 让整幅图**居中**进视口（只动平移，不改缩放） */
  function diagramCenter() {
    const host = diagramHostEl();
    const st = diagramStageEl();
    if (!host || !st) return;
    const svg = st.querySelector('svg');
    if (!svg) return;
    const hr = host.getBoundingClientRect();
    const w = svg.width && svg.width.baseVal ? svg.width.baseVal.value : st.offsetWidth;
    const h = svg.height && svg.height.baseVal ? svg.height.baseVal.value : st.offsetHeight;
    if (!w || !h || !hr.width || !hr.height) return;
    diagramState.tx = Math.round((hr.width - w * diagramState.zoom) / 2);
    diagramState.ty = Math.round((hr.height - h * diagramState.zoom) / 2);
    diagramApplyTransform();
  }

  /** 围绕视口内某点缩放（`C-F7-01`）：夹在 0.8–2.8；锚点下那一块内容不许动 */
  function diagramZoomAt(factor, px, py) {
    const s0 = diagramState.zoom;
    const s1 = Math.max(DIAGRAM_ZOOM.min, Math.min(DIAGRAM_ZOOM.max, s0 * factor));
    if (s1 === s0) return s1;
    const k = s1 / s0;
    diagramState.tx = px - (px - diagramState.tx) * k;
    diagramState.ty = py - (py - diagramState.ty) * k;
    diagramState.zoom = s1;
    diagramApplyTransform();
    return s1;
  }

  /** 缩一档（工具栏/页脚按钮的入口；树视图走既有 `zoomViewAt`，图形档走这里） */
  function diagramZoomBy(dir) {
    if (!diagramState.on) return null;
    const host = diagramHostEl();
    const hr = host ? host.getBoundingClientRect() : null;
    const f = dir > 0 ? 1.15 : (1 / 1.15);
    return diagramZoomAt(f, hr ? hr.width / 2 : 0, hr ? hr.height / 2 : 0);
  }

  /** 事实读数（**只给"提示文案"与调试用**；判据一律读 DOM 与 SVG 几何，不拿它自证） */
  function diagramRead() {
    return {
      on: !!diagramState.on, profile: diagramState.profile, zoom: diagramState.zoom,
      tx: Math.round(diagramState.tx), ty: Math.round(diagramState.ty),
      facts: diagramState.facts, reason: diagramState.reason,
      svg: !!(diagramHostEl() && diagramHostEl().querySelector('svg'))
    };
  }

  /** 把图**移除**（树视图那边原样恢复）——判据 2 的"不留残影"就是这一句：`innerHTML = ''` */
  function clearDiagramLayer() {
    const host = diagramHostEl();
    if (host) {
      host.hidden = true;
      host.innerHTML = '';
      host.removeAttribute('data-zoom');
      host.removeAttribute('data-tx');
      host.removeAttribute('data-ty');
      host.removeAttribute('data-nodes');
      host.removeAttribute('data-edges');
    }
    const cont = diagramContainerEl();
    if (cont) cont.classList.remove('mm-diagram-on');
    diagramState.on = false;
    diagramState.facts = null;
    diagramApplyTransform();
  }

  /** 树视图（jsMind）重新露出来：图形档挂上时把它自己藏起来的那一步撤回 */
  function showTreeCanvas() {
    const cont = diagramContainerEl();
    if (cont) cont.classList.remove('mm-diagram-on');
  }

  /**
   * 建图并挂进画布（**唯一**的挂载点）。失败 ⇒ 退回树视图 + 状态栏响亮说（纪律⑤）。
   * @returns {{ok:boolean, active:boolean, reason:string}}
   */
  function renderDiagramLayer(profile) {
    const D = diagramModule();
    const host = diagramHostEl();
    if (!D) {
      clearDiagramLayer();
      return { ok: false, active: false, reason: '图渲染内核没加载（window.MMDiagram）' };
    }
    if (!host) {
      return { ok: false, active: false, reason: '画布容器里没有 #diagram-host（index.html 缺）' };
    }
    let json = null;
    try { json = MM.serializeTree(); } catch (e) { json = null; }
    if (!json || !json.data) {                       // 没有项目 ⇒ 这一层不出现（零噪声）
      clearDiagramLayer();
      diagramState.reason = '没有打开的项目';
      return { ok: true, active: false, reason: diagramState.reason };
    }
    let doc = null;
    try {
      doc = deriveDiagramDoc(json, profile);
    } catch (err) {
      return diagramFail(err);
    }
    if (!doc) { clearDiagramLayer(); return { ok: true, active: false, reason: '树是空的' }; }
    let res = null;
    try {
      res = D.render(doc, {
        layout: function () { return doc.rects; },
        routing: 'orthogonal',
        theme: 'light',
        measureText: canvasMeasureText
      });
    } catch (err) {
      return diagramFail(err);
    }
    const alreadyOn = diagramState.on && diagramState.profile === profile;
    const zoom = alreadyOn ? diagramState.zoom : 1;
    const tx = alreadyOn ? diagramState.tx : 0;
    const ty = alreadyOn ? diagramState.ty : 0;
    host.innerHTML = '<div id="diagram-stage"></div>';
    const stage = host.firstChild;
    if (!stage) { return diagramFail(new Error('建不出 #diagram-stage（DOM 没插进去）')); }
    stage.innerHTML = res.svg;                       // 内核的产物：所有文本都过 esc()（属性里也转义引号）
    // id 过桥：`data-node` 是图 id，`data-tree-id` 是项目里的真 id（点节点开详情靠它）
    const gs = stage.querySelectorAll('g[data-node]');
    Array.prototype.forEach.call(gs, function (g) {
      const did = g.getAttribute('data-node');
      const treeId = doc.maps.treeIdOf.get(did);
      if (treeId) g.setAttribute('data-tree-id', treeId);
    });
    host.hidden = false;
    host.setAttribute('data-nodes', String(doc.nodes.length));
    host.setAttribute('data-edges', String(doc.graph.edges.length));
    const cont = diagramContainerEl();
    if (cont) cont.classList.add('mm-diagram-on');    // jsMind 那一层整个藏起来（不是"透明"）
    diagramState = {
      on: true, profile: profile, zoom: zoom, tx: tx, ty: ty,
      facts: {
        nodes: doc.nodes.length,
        edges: doc.graph.edges.length,
        layers: doc.graph.layers.length,
        containers: doc.graph.containers.length,
        shapes: (function () {
          const m = {};
          doc.nodes.forEach(function (n) { m[n.type] = (m[n.type] || 0) + 1; });
          return m;
        })(),
        crossing: res.report && res.report.routing ? res.report.routing.crossings : 0,
        overpasses: res.report && res.report.routing ? res.report.routing.overpasses : 0
      },
      reason: ''
    };
    bindDiagramControls();
    if (!alreadyOn) diagramCenter(); else diagramApplyTransform();
    return { ok: true, active: true, reason: '' };
  }

  /** 内核响亮拒绝时的收口：**不静默** —— 退回树视图 + 状态栏点名原因 + 提示文案跟着改 */
  function diagramFail(err) {
    const code = (err && err.code) || 'E_DIAGRAM';
    const msg = String((err && err.message) || err || '未知错误');
    diagramState = {
      on: false, profile: diagramState.profile, zoom: 1, tx: 0, ty: 0, facts: null,
      reason: code + '：' + msg.slice(0, 160)
    };
    clearDiagramLayer();
    showTreeCanvas();
    diagramState.reason = code + '：' + msg.slice(0, 160);
    setStatus('这一档剖面画不出这张图（' + diagramState.reason + '）—— 已退回树视图', true);
    return { ok: false, active: false, reason: diagramState.reason };
  }

  /** 数据或剖面变了 ⇒ 重画（打开项目 / 撤销重做 / 折叠展开 / 切剖面都走这一处） */
  function refreshDiagram() {
    const profile = capProfile();
    if (!capDrawsGraph(profile)) {
      clearDiagramLayer();
      showTreeCanvas();
      return { ok: true, active: false, reason: '当前剖面用树渲染器' };
    }
    const r = renderDiagramLayer(profile);
    return r;
  }

  /** 切剖面时换渲染器（`applyCapSurface` 的最后一跳，**唯一**的切换点） */
  function syncCanvasRenderer(profile) {
    if (capDrawsGraph(profile)) return renderDiagramLayer(profile);
    clearDiagramLayer();
    showTreeCanvas();
    return { ok: true, active: false, reason: '' };
  }

  /** 指针/滚轮接线（**全局只绑一次**：`#diagram-host` 是常驻元素，内容随剖面换） */
  function bindDiagramControls() {
    if (diagramBound) return;
    const host = diagramHostEl();
    if (!host) return;
    diagramBound = true;

    /* 点节点 ⇒ 打开**既有**详情框（唯一入口 `MM.showDetail`；节点对象取自 jsMind 那份树
     * ⇒ 详情框、条目层、热度采样全都走原来那条路，本文件不新开第二条开详情的路） */
    host.addEventListener('click', function (e) {
      if (diagramPanMoved) { diagramPanMoved = false; return; }
      const g = e.target && e.target.closest ? e.target.closest('g[data-node]') : null;
      if (!g) return;
      const treeId = g.getAttribute('data-tree-id');
      const jm = state.jm;
      if (!treeId || !jm || !MM.adapter || !MM.adapter.available(jm)) return;
      const node = MM.adapter.getNode ? MM.adapter.getNode(jm, treeId) : null;
      if (!node) {
        setStatus('图里的节点在树里找不到（' + treeId + '）⇒ 详情框打不开', true);   // 不静默
        return;
      }
      if (MM.adapter.selectNode) MM.adapter.selectNode(jm, treeId);
      if (typeof MM.showDetail === 'function') MM.showDetail(node);
    });

    /* 缩放：Ctrl/⌘ + 滚轮（与既有画布的滚轮缩放同一手势；不按修饰键的滚轮不动，留给页面） */
    host.addEventListener('wheel', function (e) {
      /* 【2026-11-05 · 读数】轮子到底有没有落到宿主上、落上来时 ctrl 在不在 —— 两件事分开记：
       * `data-wheel-n` 计数（0 ⇒ 事件根本没到，先查上层有没有被吞）、`data-wheel-ctrl` 最近一次的修饰键。
       * 为什么要它：页脚两颗缩放按钮删掉后，图形档缩放只能走这一条；出问题时要能当场分清
       * 「没送到」/「送到了但没有 ctrl」/「都满足但缩不动」——否则只能猜。
       * 纯读数：不参与任何判断（判据读它，产品逻辑一个字不看它）。 */
      try {
        host.dataset.wheelN = String((Number(host.dataset.wheelN) || 0) + 1);
        host.dataset.wheelCtrl = (e.ctrlKey || e.metaKey) ? '1' : '0';
      } catch (err) { /* 读数失败不影响缩放本身 */ }
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const hr = host.getBoundingClientRect();
      diagramZoomAt(e.deltaY > 0 ? (1 / 1.1) : 1.1, e.clientX - hr.left, e.clientY - hr.top);
    }, { passive: false });

    /* 平移：在**空白处**按下拖动（按在节点上是"点我开详情"，不是拖画布） */
    host.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('g[data-node]')) return;
      diagramPan = { x: e.clientX, y: e.clientY, tx: diagramState.tx, ty: diagramState.ty, id: e.pointerId };
      diagramPanMoved = false;
      host.classList.add('mm-diagram-panning');
      if (host.setPointerCapture && e.pointerId !== undefined) {
        try { host.setPointerCapture(e.pointerId); } catch (err) { /* 捕获失败不影响拖动 */ }
      }
    });
    host.addEventListener('pointermove', function (e) {
      if (!diagramPan || e.pointerId !== diagramPan.id) return;
      const dx = e.clientX - diagramPan.x;
      const dy = e.clientY - diagramPan.y;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) diagramPanMoved = true;
      diagramState.tx = diagramPan.tx + dx;
      diagramState.ty = diagramPan.ty + dy;
      diagramApplyTransform();
    });
    const endPan = function (e) {
      if (!diagramPan) return;
      if (e && e.pointerId !== undefined && e.pointerId !== diagramPan.id) return;
      diagramPan = null;
      host.classList.remove('mm-diagram-panning');
    };
    host.addEventListener('pointerup', endPan);
    host.addEventListener('pointercancel', endPan);
  }

  /* 【2026-11-05 删除】`canvasZoom(dir)` 曾是左下角那两颗「缩小 / 放大」按钮的唯一实现。
   * 按钮按老板要求删掉之后它再无调用方（`grep -n "canvasZoom" renderer/` 为空）⇒ 连同函数一起删，
   * 不留"没有入口的缩放路径"（那会是第二套坐标系，本工程明令禁止）。
   * 缩放本身没丢：树视图走 `zoomViewAt`（`app-view.js` 的 document wheel 捕获），
   * 图形档走 `diagramZoomAt`（本文件图形宿主那条 Ctrl/⌘+wheel）。 */

  /* —— 只转发「定义在其他文件」的函数（其他模块后加载，故用包装函数而非解构）—— */
  const fdIsThemeMode = (data) => MM.fdIsThemeMode(data);
  const installRootLineOverride = (jm) => MM.installRootLineOverride(jm);
  const zoomViewAt = (px, py, factor, min, max) => MM.zoomViewAt(px, py, factor, min, max);
  const applyRootMode = (jm, data) => MM.applyRootMode(jm, data);
  const applyThemeLayout = (data) => MM.applyThemeLayout(data);
  const bindViewportControls = () => MM.bindViewportControls();
  const centerOnRoot = () => MM.centerOnRoot();
  const neutralizeScroll = () => MM.neutralizeScroll();
  const fdStartWatch = () => MM.fdStartWatch();
  const bindContainerControls = () => MM.bindContainerControls();
  const observeNodeLayer = (jm) => MM.observeNodeLayer(jm);

  /* ================= 自由画布·拖拽连线：把三个 `edge-*` 模块接进本文件 =================
   * 分工（各自的头注释里都写了，这里只说**接线口径**）：
   *   · `edge-store.js`：边的**落盘形状**（`addEdge` / `removeEdge` / `listEdges` / `stripEmptyGraph`）—— 纯函数；
   *   · `edge-router.js`：**正交路由 + 收据门禁**（`routeEdges`）—— 纯函数；
   *   · `edge-interact.js`：**手势**（把手 → 拖 → 松手）。它是 DOM 层，但**不碰本文件的状态**，
   *     一切都从下面这几个钩子进出 ⇒ "接线"就是这几个函数，**别处不许再写第二套**。
   *
   * ⚠️ 四条纪律（每条都对应一个会被判据抓住的坏结果）：
   *   ① **落盘只在 `edgeCommit`**：它写 `edgeGraph`，别的任何地方都不许写；
   *   ② `edgeCommit` **不调 `refreshDiagram()`**：图渲染层是"现读 `serializeTree()` 派生"，
   *     连一条边就重画整张图既慢，又会把用户的平移/缩放（`diagramState` 里的视图态）打回原位；
   *   ③ **画只在 `edgeDraw`，而且只往"已经带变换"的那一层画**：边层 `#mm-edge-layer` 挂在 jsMind 的
   *     `<jmnodes>` 里（`fdViewEls()` 唯一变换的那几层之一）⇒ 平移/缩放**零重算**，复用同一次坐标变换；
   *     反过来，若把边层挂到不参与变换的容器上，就得自己再算一套平移缩放 —— 那是第二套坐标系（本项目
   *     "放大后显示不全"的老病因），**不许**。层本身由 `renderer/edge-draw.js` 建/搬运，本文件只负责
   *     "记账 + 屏幕像素 → 画布逻辑坐标 + 调它画"；
   *   ④ 装不上时（`edge-interact.js` 没加载）**只喊一次**（`edgeWarned`），且只喊、不抛。
   */

  /** `graph` 的**可写副本**：深拷贝一份（只认对象；数组 / 标量一律当"没有"）。 */
  function edgeCloneGraph(g) {
    if (!g || typeof g !== 'object' || Array.isArray(g)) return null;
    try { return JSON.parse(JSON.stringify(g)); } catch (e) { return null; }
  }

  /** 屏幕坐标 → 节点 id（`null` = 空白）。**命中测试的唯一实现**：
   *  `elementFromPoint` 取"用户眼睛看到的最上面那一层"，再往上找最近的带 `nodeid` 的元素 ——
   *  这样节点的缩放/平移（`fdView` 的 transform 作用在节点层上）与浮在节点上的把手都不会让命中错位。
   *  ⚠️ 不用 jsMind 的 `get_node_at()` 一类库内接口：那套按"数据坐标"算，与 `fdView` 的视图变换不同源。 */
  function edgeNodeAt(x, y) {
    if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return null;
    const el = document.elementFromPoint(x, y);
    const host = el && el.closest ? el.closest('[nodeid]') : null;
    return host ? host.getAttribute('nodeid') : null;
  }

  /** `edge-interact` 取 graph 的口子：**必须**回 `{ graph }`（那边的契约是 `getGraph().graph`）。 */
  function edgeGetGraph() {
    return { graph: edgeGraph || {} };
  }

  /** ★ 本文件内部要**真的那张 graph**（不是给 edge-interact 的那个 `{graph}` 包壳）。
   *
   *  为什么单列一个（2026-11-06 真帧抓到的**既有缺陷**）：`edgeConnectNodes` 原来写的是
   *  `const graph = edgeGetGraph();` 然后 `MM.addEdge(graph, …)` —— 传进去的是**包壳**，
   *  于是 `addEdge` 在包壳上挂 `edges`，得到 `{graph:{…}, edges:[新边]}`：
   *    · **旧边全丢**（`listEdges(包壳)` 恒空）⇒ 界面上连第二条边，第一条就消失；
   *    · 盘上多出一个 `graph.graph` 嵌套键 ⇒ `validate` 判"graph 有未知字段 graph" ⇒ **保存失败**。
   *  它的坏形态极隐蔽：**连一条边完全正常**，只有连第二条 / 保存时才炸（域 64 的 ①②③ 三条一起才抓到）。 */
  function edgeGraphNow() {
    return edgeGraph || {};
  }

  /** 拖拽的每一种落地都从这里说出去（三档措辞、两种颜色）：
   *   · `ok:true` ⇒ 普通状态栏；
   *   · "落在空白 / 拖到自己身上" ⇒ **也是普通状态**：那是用户主动取消，
   *     染红等于把"取消"报成"故障"（`setStatus(…, true)` 还会把它塞进持久错误条）；
   *   · 其余（边已存在 / dir 非法 / 放不下 / 端点为空）⇒ 真失败，染红 + 进持久错误条。 */
  function edgeStatus(info) {
    const it = info || {};
    const reason = (it.reason === undefined || it.reason === null) ? '' : String(it.reason);
    if (it.ok) { setStatus(reason || '已连一条边'); return; }
    const soft = !reason || /取消|忽略/.test(reason);
    if (soft) { setStatus(reason || '已取消'); return; }
    setStatus(reason, true);
  }

  /** **唯一的写入口**：`edge-interact` 过完路由门禁才把新 graph 交来。
   *  只写 `edgeGraph` + 刷那一行剖面提示（`refreshProfileNote`）；**不调 `refreshDiagram()`**（纪律②）。
   *  判脏不必另外动手：`serializeTree()` 现在会把"有边的 `graph`"带进快照 ⇒ `isDirty()` 自己就变 true。 */
  function edgeCommit(nextGraph) {
    edgeGraph = edgeCloneGraph(nextGraph) || { edges: [] };
  }

  /** 【F-034】**菜单路径**的"连一条边"（右键块内条目用它）。
   *
   *  为什么必须有这一支：手势那条路（`edge-interact` 的松手）不在菜单的调用栈里，
   *  而"提交"只能经 `edgeCommit`（唯一写入口）、"画"只能经 `edgeDraw`。
   *  所以这里把**同样的四步**按**同样的顺序**走一遍 —— 不是第二套实现，是同一序列的另一个调用点：
   *    ① 加边（`MM.addEdge`：就地校验 from/to/dir/重复）
   *    ② 路由门禁（`MM.edgeRouteNow`；`ok === false` ⇒ **不提交、不画**，状态栏报「放不下（原因）」）
   *    ③ 提交（`edgeCommit`：写 `edgeGraph`；脏标记由 `serializeTree` 自带）
   *    ④ 画（`edgeDraw(rt.routes)`）
   *  ⚠️ 端点模型**只到节点**（`graph.edges[].from/to.node`）。条目粒度没有字段可存 ——
   *     与其在边里藏一个"条目端点"（那等于新开一套边模型），不如让这一项明确是
   *     "连到这个**块所属的节点**"：界面上由条目触发，语义写在菜单的 `title` 与状态栏里。
   *  @returns {{ok:boolean, wrote?:boolean, reason?:string, edge?:object, routes?:number}} */
  function edgeConnectNodes(fromId, toId) {
    if (!fromId || !toId) return { ok: false, reason: '端点不完整（from/to 都要有）' };
    if (String(fromId) === String(toId)) return { ok: false, reason: '两端是同一个节点' };
    if (!MM.addEdge) return { ok: false, reason: '缺 MM.addEdge（edge-store.js 没加载）' };
    const graph = edgeGraphNow();          // ★ 要的是真 graph，不是 {graph} 包壳（见 edgeGraphNow 注释）
    const added = MM.addEdge(graph, { from: String(fromId), to: String(toId), dir: 'forward' });
    if (!added || added.ok === false) {
      const r = added || { ok: false, reason: '加边失败' };
      edgeStatus(r);                    // 已有边 / 端点为同一节点 等 ⇒ 原样报（不把"取消"类染红）
      return r;
    }
    const nextGraph = added.graph || graph;
    const container = (state.jm && state.jm.view && state.jm.view.e_panel)
      || (typeof document !== 'undefined' ? document.getElementById('jsmind_container') : null);
    const rt = MM.edgeRouteNow ? MM.edgeRouteNow({ container: container, graph: nextGraph }) : { ok: true, routes: [] };
    if (!rt || rt.ok === false) {
      const why = (rt && rt.reason) || '路由失败';
      /* **不提交**：盘上不留一条穿块的边（与手势同一档纪律：放不下就报，不硬连）。 */
      edgeStatus({ ok: false, reason: '放不下（' + why + '）' });
      return { ok: false, wrote: false, reason: why };
    }
    edgeCommit(nextGraph);
    if (rt.routes && rt.routes.length && typeof edgeDraw === 'function') edgeDraw(rt.routes);
    edgeStatus({ ok: true, reason: '已连一条边：' + fromId + '→' + toId });
    return { ok: true, wrote: true, edge: added.edge || null, routes: (rt.routes || []).length };
  }

  /** 边层的**宿主**：唯一带画布 `translate+scale` 的那一层 —— jsMind 的 `<jmnodes>`。
   *  为什么必须是它：`app-view.js` 的 `fdViewEls()` 只对 `canvas.jsmind / #mm-rel-layer / jmnodes /
   *  #mm-rel-hit-layer` 施加同一个变换（由 `fdApplyView` 落到 DOM）。把边层挂进其中**已经带变换**的那一层
   *  ⇒ 平移/缩放**零重算** —— 这就是"复用画布的坐标变换"，不另写第二套。
   *  退回顺序：容器里的 `jmnodes` → 全页 `jmnodes`（图档把树容器藏起来时它仍在）→ 容器本身
   *  （最后一档线不跟平移，已记进 README 的已知风险）。 */
  function edgeLayerHost(container) {
    const jmnodes = (container && container.querySelector && container.querySelector('jmnodes'))
      || document.querySelector('jmnodes');
    return jmnodes || container || null;
  }

  /** 取/补边层（幂等）：**每次画之前都补一次**，不在建好那天记一辈子 ——
   *  因为 `renderMind` 会重开 jsMind，而 jsMind 的 `view.clear_nodes()` 是 `e_nodes.innerHTML = ""`，
   *  挂在那里的边层会连同一堆 jmnode 一起被清掉（这是它的正常行为，不是我们的 bug）。 */
  function edgeCanvasLayer() {
    if (!MM.edgeEnsureLayer) return document.getElementById('mm-edge-layer') || null;   // 模块没加载：别抛
    const jm = state.jm;
    const container = (jm && jm.view && jm.view.e_panel) || document.getElementById('jsmind_container');
    if (!container) return null;
    return MM.edgeEnsureLayer(edgeLayerHost(container));
  }

  /** **屏幕像素 → 画布逻辑坐标**：把 `fdApplyView` 落的那次变换
   *  （`translate(fdView.x, fdView.y) scale(fdView.s)`，`transform-origin: 0 0`）反向用一次。
   *  为什么必须有这一跳：`route.points` 由 `edge-interact` 用 `getBoundingClientRect()` 现量，
   *  天生是"面板内、已按 s 缩放"的像素；而边层挂在 `jmnodes` 里，会被同一个 transform **再变换一次**
   *  ⇒ 不除掉那一次，缩放 2 倍时线会整体偏一倍（端点贴不住节点）。
   *  ⚠️ 读 `MM.getPanState()`：它与 `fdApplyView` 用的是**同一个** `fdView`（app-view.js 那个共享槽位），
   *  所以这里没有新增坐标真源。拿不到（模块没加载 / 桩测）⇒ 原样返回，不静默画到别处去。 */
  function edgeToLogical(points) {
    const pts = Array.isArray(points) ? points : [];
    const ps = (MM.getPanState && MM.getPanState()) || null;
    const s = ps && isFinite(ps.s) && ps.s ? Number(ps.s) : 0;
    if (!ps || !s) return pts.map((p) => [Number(p && p[0]), Number(p && p[1])]);
    const dx = Number(ps.x) || 0, dy = Number(ps.y) || 0;
    return pts.map((p) => [(Number(p && p[0]) - dx) / s, (Number(p && p[1]) - dy) / s]);
  }

  /** 过门禁的路由结果：记进 `edgeRoutes`，并**真的画到画布上**（画由 `renderer/edge-draw.js` 承担）。
   *  幂等由那一边保证（**先清空整层再画**）；这里只做三件事：记账 → 换算坐标 → 调画。
   *  顺手把结果挂到边层的 `data-routes`（JSON）：判据可以直接读它，不必反解析 SVG。
   *  任一环节没就位（模块没加载 / DOM 还没起来）⇒ **不抛**：交互与落盘都不该被"画"拖下水。 */
  function edgeDraw(routes) {
    edgeDrawCount++;
    edgeRoutes = Array.isArray(routes) ? routes : [];
    /* 换算一次就**缓存**下来（`edgeRoutesLogical`）：`renderMind` 会把 `fdView` 复位成 `{0,0,1}`
     * （见那里那句 `fdView = {x:0,y:0,s:1}`），若重渲染时按"当前" fdView 再换算一次，
     * 旧点会被按新视图搬一遍 —— 线就贴不到节点上了。点属于**那一刻的画布**，换算是一次性的。
     * ⚠️ `label` / `kind` 必须原样带过去：真正画进 SVG 的是**这一份**，不是 `edgeRoutes` ——
     * 少搬一个字段的后果是"数据里设了含义、画面上没有字"，且没有任何东西会红（域 64 真帧抓到）。 */
    edgeRoutesLogical = edgeRoutes.map((r) => ({
      id: r && r.id, from: r && r.from, to: r && r.to,
      label: (r && r.label) || '', kind: (r && r.kind) || '',
      points: edgeToLogical(r && r.points)
    }));
    const layer = edgeCanvasLayer();
    if (!layer) return edgeRoutes;                       // 画不上：记账已完成，交互不受影响
    edgeStampRoutes(layer);
    edgePaintInto(layer);
    /* 【tmwcvll6t】原来这里画完边要再刷一次剖面提示（已删）—— 注记整块不在了。 */
    return edgeRoutes;
  }

  /** 把"这一次的路由"以 JSON 挂到边层上（判据直读；挂不上不影响画）。 */
  function edgeStampRoutes(layer) {
    if (!layer) return;
    try { layer.setAttribute('data-routes', JSON.stringify(edgeRoutes)); }
    catch (e) { /* 挂不上去不影响交互：路由已经记在 edgeRoutes 里了 */ }
  }

  /** 把**已换算**的 `edgeRoutesLogical` 画进边层（幂等在 `edge-draw.js` 那一侧：整层清空后再画）。 */
  function edgePaintInto(layer) {
    if (!layer || !MM.edgeDrawInto) return 0;
    try { return MM.edgeDrawInto(layer, edgeRoutesLogical); }
    catch (e) { return 0; }                              // 画失败不回滚边数据：过了门禁的边该在就还在
  }

  /** 清空画布上的边：**只清视图侧的记账与边层内容**，不碰 `edgeGraph` —— 删边要走 `MM.removeEdge` 那条路。
   *  记账在这里清、层由 `renderer/edge-draw.js` 的 `MM.edgeClear()` 清（"找层 + 清内容 + 摘 data-routes"都在那边，
   *  这样同一段逻辑在桩测里可以逐字驱动，不必起 Electron）。 */
  /* ================= 【2026-11-06 · 块参与布局】重排的唯一出口 =================
   * 背景：块是宿主的绝对定位子元素 ⇒ **不进** `clientWidth`，jsMind 布局仍按"节点只有文字那么大"算
   * ⇒ 一个 220 高的设备框只占 38 高的位置，压住上下邻居（2026-11-05「块不许叠」那张卡的根因）。
   * 本批把块的渲染尺寸写成宿主的**足迹**（`MM.adapter.setNodeFootprint`：`min-width/min-height` +
   * 库的缓存尺寸），然后在这里重排一次。
   *
   * 三条纪律：
   *   ① **单一出口**：全工程重排只有 `view.relayout()` 这一个入口（`app-view.js` 还包着"锚点保持"），
   *      所以这里不写第二套，只做**重入保护 + 记账**；
   *   ② **重入保护**：`syncBlocks` 会在重排后的回调里再次被调到（渲染链是环）⇒ 不加锁就是死循环；
   *   ③ **不静默**：返回布尔（这次到底排了没有），并由 `syncBlocks` 记进 `embedStats().footprint` ——
   *      判据读它，而不是靠"看着像排过了"。 */
  let embedLayoutGuard = false;
  let embedLayoutCount = 0;
  function embedRequestLayout(jm) {
    const map = jm || state.jm;
    if (embedLayoutGuard) return false;
    if (!map || !MM.adapter || typeof MM.adapter.relayout !== 'function') return false;
    embedLayoutGuard = true;
    try {
      const ok = MM.adapter.relayout(map);
      if (ok !== false) embedLayoutCount++;
      return ok !== false;
    } catch (e) {
      return false;
    } finally {
      embedLayoutGuard = false;
    }
  }
  /** 只读读数：重排出口被真正执行过几次（判据/调试用；不是业务状态）。 */
  function embedLayoutState() {
    return { count: embedLayoutCount, inLayout: embedLayoutGuard };
  }

  function edgeClearEdges() {
    edgeRoutes = [];
    edgeRoutesLogical = [];
    if (MM.edgeClear) { try { MM.edgeClear(); } catch (e) { /* 清不掉也不该抛：交互优先 */ } return; }
    const layer = document.getElementById('mm-edge-layer');       // 模块没加载：退回老做法
    if (!layer) return;
    try { layer.removeAttribute('data-routes'); } catch (e) { /* 无副作用兜底 */ }
  }

  /* ================= 【边带含义 · 2026-11-06】右键一条边：命中 / 设类型 =================
   * 为什么命中测试要自己实现：边层是 `pointer-events:none` 的（它不许挡节点点击 —— 那条纪律
   * 在 `renderer/edge-draw.js` 的口径③里），所以 `event.target` **永远不是那条线**。
   * ⇒ 只能在"屏幕坐标 × 已画出来的路由点"上算点到折线的距离（`edgeRoutes` 里就是**屏幕**点，
   *    与 `clientX/Y` 同一坐标系，不用换算，也就不会与 `fdView` 的平移缩放各说各话）。 */
  function edgePointSegDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx, cy = ay + t * dy;
    return Math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy));
  }

  /** 屏幕坐标（`clientX/Y`）**命中哪条边**（容差默认 6px；没命中/没有边 ⇒ null）。
   *
   *  ⚠️ **坐标系要说清**：`edgeRoutes` 里的点不是屏幕坐标 —— 路由量的是
   *  "节点相对**画布容器**的中心"（`edge-interact.measureNodes` 减掉了容器 `getBoundingClientRect`），
   *  所以这里必须先把 `clientX/Y` 换成**同一个容器内坐标**再算距离。
   *  第一版直接拿 client 坐标去比，真帧里恒不命中（容器不在窗口左上角）—— 而"右键打不到线"
   *  恰好会被"直接调 `MM.edgeSetKind` 的断言"掩盖过去（域 64 的 ② 就是为此才真派发 contextmenu）。
   *  @returns {{id:string, from:string, to:string, kind:string, label:string, dist:number}|null} */
  function edgeHitAt(clientX, clientY, tol) {
    const limit = (tol === undefined) ? 6 : Number(tol);
    const wx = Number(clientX), wy = Number(clientY);
    if (!isFinite(wx) || !isFinite(wy) || !(limit >= 0)) return null;
    const box = (state.jm && state.jm.view && state.jm.view.e_panel)
      || (typeof document !== 'undefined' ? document.getElementById('jsmind_container') : null);
    const cr = (box && box.getBoundingClientRect) ? box.getBoundingClientRect() : { left: 0, top: 0 };
    const px = wx - (Number(cr.left) || 0), py = wy - (Number(cr.top) || 0);
    let best = null;
    (Array.isArray(edgeRoutes) ? edgeRoutes : []).forEach((r) => {
      const pts = (r && Array.isArray(r.points)) ? r.points : [];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if (!a || !b) continue;
        const d = edgePointSegDist(px, py, Number(a[0]), Number(a[1]), Number(b[0]), Number(b[1]));
        if (!best || d < best.dist) best = { dist: d, route: r };
      }
    });
    if (!best || !(best.dist <= limit)) return null;
    const g = edgeGraphNow();
    const route = best.route || {};
    const hit = (MM.findEdge && route.id) ? MM.findEdge(g, String(route.id)) : null;
    return {
      id: String((hit && hit.id) || route.id || ''),
      from: String((hit && hit.from && hit.from.node) || route.from || ''),
      to: String((hit && hit.to && hit.to.node) || route.to || ''),
      kind: String((hit && hit.kind) || route.kind || ''),
      label: String((hit && hit.label) || route.label || ''),
      dist: Math.round(best.dist * 10) / 10
    };
  }

  /** **给一条边设/改/清语义类型**（界面右键的唯一落点；与 CLI `edge-set` 共用 `MM.updateEdge` 的规则）。
   *  四步与 `edgeConnectNodes` 同序：改 → 重路由（只为重画）→ 提交（唯一写入口 `edgeCommit`）→ 画。
   *  · `kind:null` / `''` ⇒ 删键（回到"没有含义"）；
   *  · `label` 给了就一起改（`custom` 的说明文字放这里，不新开第二个文本字段）；
   *  · **没有变化 ⇒ 不提交**（不产生空写入，也不让"改了个寂寞"变成一次保存）。
   *  @returns {{ok:boolean, wrote?:boolean, edge?:object, reason?:string, routes?:number}} */
  function edgeSetKind(edgeId, kind, label) {
    if (!edgeId) return { ok: false, reason: '缺边 id' };
    if (!MM.updateEdge) return { ok: false, reason: '缺 MM.updateEdge（edge-store.js 没加载）' };
    const graph = edgeGraphNow();
    const patch = { kind: (kind === undefined) ? undefined : kind };
    if (label !== undefined) patch.label = String(label);
    const res = MM.updateEdge(graph, String(edgeId), patch);
    if (!res.ok) { edgeStatus({ ok: false, reason: res.reason }); return res; }
    if (!res.changed) {
      edgeStatus({ ok: true, reason: '这条边的含义没变化（未写盘）' });
      return { ok: true, wrote: false, edge: res.edge };
    }
    const nextGraph = res.graph || graph;
    const container = (state.jm && state.jm.view && state.jm.view.e_panel)
      || (typeof document !== 'undefined' ? document.getElementById('jsmind_container') : null);
    const rt = MM.edgeRouteNow ? MM.edgeRouteNow({ container: container, graph: nextGraph }) : { ok: true, routes: [] };
    if (!rt || rt.ok === false) {
      /* 放不下 ⇒ **不提交**（与连边同一档纪律：宁可还保持原样，也不留一条画不出来的边）。 */
      edgeStatus({ ok: false, reason: '放不下（' + ((rt && rt.reason) || '路由失败') + '）' });
      return { ok: false, wrote: false, reason: (rt && rt.reason) || 'route' };
    }
    edgeCommit(nextGraph);
    if (rt.routes && rt.routes.length && typeof edgeDraw === 'function') edgeDraw(rt.routes);
    const k = res.edge && res.edge.kind;
    const zh = (k && MM.edgeKindLabel) ? MM.edgeKindLabel(k) : '';
    edgeStatus({ ok: true, reason: k ? ('边的含义：' + (zh || k)) : '已清除这条边的含义' });
    return { ok: true, wrote: true, edge: res.edge, routes: (rt.routes || []).length };
  }

  /** 重渲染之后的一次同步（`installEdgeLayer` 开头调）：
   *  · 有 route（本会话刚连过边、且这一版树没换）⇒ 用**缓存的逻辑坐标**重画一次（幂等）；
   *  · 没有 route（刚打开 / 切了项目 / 撤销到另一版 —— 见 loadData 里那次 `edgeRoutes = []`）
   *    ⇒ **清空**，不留旧线。 */
  function edgeSyncLayer() {
    if (!edgeRoutes.length) { edgeClearEdges(); return 0; }
    const layer = edgeCanvasLayer();
    if (!layer) return 0;
    edgeStampRoutes(layer);
    edgePaintInto(layer);
    return edgeRoutes.length;
  }

  /** jsMind 的折叠圆钮（`jmexpander`）**也带 `nodeid`** ⇒ `installGrips` 会顺手给它也装一个把手，
   *  于是"点 +/− 展开"的位置上多出一个可连线的蓝点，鼠标一拖就误连一条边。
   *  这里把**我们加的**那些把手从圆钮上摘掉（只 `removeChild` 那个 `span`，圆钮本身一个字节都不动）。
   *  @param {HTMLElement} [container] 给了就只在这一层里找；不给就扫整页（两者效果相同，给了更快）。 */
  function edgePruneExpanderGrips(container) {
    const cls = (MM.EDGE_GRIP_CLASS || 'mm-edge-grip');
    const grips = (container || document).querySelectorAll('jmexpander .' + cls);
    let n = 0;
    Array.prototype.forEach.call(grips, (g) => {
      const p = g.parentNode;
      if (!p) return;
      try { p.removeChild(g); n++; } catch (e) { /* 已经被摘掉：不算失败 */ }
    });
    return n;
  }

  /** 装手势层（`renderMind` 末尾调）：装交互 + **幂等**补把手 + **同步边层**（重画或清空）。
   *  容器取 `jm.view.e_panel`（节点层所在，与 `applyTopicMarkup` 同一取法），退一步用 `#jsmind_container`。
   *  每次渲染 jsMind 都会重建节点 DOM（容器也是新的、旧监听随之作废）⇒ "每次渲染都装"是正确行为；
   *  但若容器没换（退路那一支），靠下面那次判等挡住重复绑定。
   *  ⚠️ `edgeSyncLayer()` 必须放在**所有 early return 之前**：重渲染会把边层连节点一起清掉
   *  （jsMind 的 `clear_nodes` 是 `innerHTML=""`），而"手势装不上"不该连"把旧线清干净"一起跳过。 */
  function installEdgeLayer() {
    const jm = state.jm;
    const container = (jm && jm.view && jm.view.e_panel) || document.getElementById('jsmind_container');
    if (!container) return { ok: false, reason: '没有画布容器' };
    edgeSyncLayer();                               // ① 边层：有 route 重画、没 route 清空（幂等）
    /* ② **重渲染之后重算一次**（本任务修的那条 bug）：`edgeSyncLayer` 上面画的是**上一次缓存的**
     * 逻辑坐标，而 `renderMind` 刚换了整棵树 / 刚把 fdView 复位成 `{0,0,1}` ⇒ 那份缓存可能已经
     * 不对应当前布局。这里只**排一次队**（`delayMs=0`，下一拍算），重算与画都走
     * `MM.edgeRouteNow` + 注入的 `edgeDraw`（**不是**第二套测量）。
     * 放在 early return 之前：后面的"装手势失败"不该连"把线摆对"一起跳过。 */
    if (MM.edgeScheduleRoute) MM.edgeScheduleRoute(0, 'render');

    if (!MM.installEdgeInteract) {                 // 模块没加载 ⇒ 只喊一次，不影响其它功能
      if (!edgeWarned) {
        edgeWarned = true;
        console.warn('[拖拽连线] edge-interact.js 没加载（检查 index.html 的 script 顺序）'); /* 已删红字（tmwcwt6vv） */;
      }
      return { ok: false, reason: 'edge-interact 未加载' };
    }
    if (edgeInteract && edgeInteract.host === container) {   // 同一个容器：只补把手，不重复装
      if (MM.installEdgeGrips) MM.installEdgeGrips(container);
      edgePruneExpanderGrips(container);
      return edgeInteract;
    }
    const r = MM.installEdgeInteract({
      container: container,
      nodeAt: edgeNodeAt,
      getGraph: edgeGetGraph,
      onCommit: edgeCommit,
      onStatus: edgeStatus,
      drawEdges: edgeDraw,
      clearEdges: edgeClearEdges
    });
    if (r && r.ok) r.host = container;             // 幂等记号（判等用，不进任何产物）
    edgeInteract = r || null;
    edgePruneExpanderGrips(container);             // 装完立刻把圆钮上的把手摘掉（见那个函数的说明）
    return r || { ok: false, reason: '装不上手势层' };
  }

  /* —— 本文件定义的东西挂到共享命名空间 —— */
  MM.$ = $;
  MM.UndoStack = UndoStack;
  MM.state = state;
  MM.getState = getState;
  /* 项目资源基址的**唯一取用入口**（启动时已自动调过一次；导出是给判据与"重取一次"用的）。
   * 取不到 ⇒ resolve `''`（`rendererUrlOf` 走回落支）并已在控制台说明。 */
  MM.loadAssetBase = loadAssetBase;
  MM.serializeTree = serializeTree;
  MM.findJsonNode = findJsonNode;   // 工程 JSON 里按 id 找节点（**唯一实现**，见函数说明）
  /* ============================================================
   * 【tmwc31waj】状态栏三段式（U4）：操作结果 ｜ 选中信息 ｜ 渲染读数
   * ------------------------------------------------------------
   * 纪律：**不改 `MM.setStatus` 的签名**（它是全工程唯一出口，几十处调用）——
   * 它内部仍写 `#status-text`（= 第一段"操作结果"），旧调用一行都不用改。
   * 另外**新增两个独立出口**（第二、三段），由这里统一喂数：
   * 渲染读数在**每次 renderMind 之后**现算：块数 = 屏上 .mm-embed-block 元素数，
   * 节点数 = jsMind 平表 `jm.mind.nodes` 的键数，耗时 = 这次 renderMind 的墙钟毫秒。
   * ============================================================ */
  /* 【tmwc3njzl ③】选中信息 / 渲染读数两段**已整体删除**（老板：不需要显示；grep 确认无调用点）。 */

  /* 【tmwd0grsp】**可用页面矩形：唯一真源**。
   * 病根：一半元素按"窗口宽"定位（会被原生侧栏盖），一半按"窗口宽 − 侧栏宽"让位 ⇒ 两套宽度来源。
   * 从现在起：谁要摆东西，一律读这里 —— **不许各文件自己再读一次 CSS 变量算一遍**。
   * pageSidebarW() 是**全仓唯一**读侧栏宽度变量的地方（侧栏关着时它是 0）；侧栏变化时由既有
   * dsh-sidebar:layout 事件触发各调用方重算（不轮询）。 */
  function pageSidebarW() {
    try {
      var v = getComputedStyle(document.body).getPropertyValue('--dsh-sidebar-width');
      return parseFloat(v) || 0;
    } catch (e) { return 0; }
  }
  function pageRect() {
    var iw = window.innerWidth || 0;
    var ih = window.innerHeight || 0;
    /* 【tmwd4u32i】**从真实布局推**（画布右缘），不再"innerWidth − 变量"：
     * overlay 路径画布有 margin-right、inFlow 路径由 flex 变窄 —— 两条路径下
     * "画布右缘"都等于可用右缘；而减法式子在这两条路径下会分别算宽/算窄。 */
    var canvas = null;
    try { canvas = document.getElementById('mindmap-container'); } catch (e) { canvas = null; }
    if (canvas) {
      var r = canvas.getBoundingClientRect();
      if (r && r.right > 0) {
        var right = Math.round(r.right);
        return { left: 0, top: 0, width: right, height: ih, sidebarWidth: Math.max(0, iw - right) };
      }
    }
    /* 兜底：画布还没挂上（**仅首帧**）⇒ 退回旧式子，不是主路径。 */
    var sw = pageSidebarW();
    return { left: 0, top: 0, width: Math.max(0, iw - sw), height: ih, sidebarWidth: sw };
  }
  MM.pageRect = pageRect;
  MM.pageWidth = function () { return pageRect().width; };

  MM.renderMind = renderMind;
  /** 带上渲染读数的包装：**不改 renderMind 本体**，只在外层量一次墙钟并喂第二/三段。 */
  /* 【tmwc3njzl ③】原来这层包装只为喂两段读数；读数删了 ⇒ 直接透传 renderMind。 */
  const __renderMindWithStats = function (data, opts) { return renderMind(data, opts); };
  MM.renderMind = __renderMindWithStats;
  /* 【tmw78u9jy】渲染完成后刷一次**热度徽标**（fire-and-forget：不阻塞首屏、失败只报状态栏）。
   * 为什么挂在这里：renderMind 是"树真的画到画布上"的唯一出口（打开项目 / 重画 / 排序都走它），
   * 徽标挂在这个出口 ⇒ 不新增第二条渲染路，也不会出现"树重画了、徽标还停在上一棵树"。 */
  (function hookHeatBadges() {
    const orig = MM.renderMind;
    MM.renderMind = function (data, opts) {
      const r = orig.call(this, data, opts);
      try { if (MM.heatBadgesRefresh) MM.heatBadgesRefresh(); } catch (e) { /* 徽标失败不影响渲染 */ }
      return r;
    };
  })();
  /* 「默认只展开一层」的读数出口（只读）：返回**最近一次 renderMind 那一刻**的
     `{collapseToRoot, collapsedThemes, expected, visible, definition}`。
     · `expected` = 1 + 根的直接子节点数（= "根 + 一层" 的**定义值**；comnet = 9）；
     · `visible` = 那一刻按 jsMind 规则**应可见**的节点数（从模型算，见 countVisibleNodes 的说明）；
     · `collapseToRoot=false`（撤销/重做/保存后合并重建）**本来就不归一**，此时 visible≈全量是预期；
     · `collapseToRoot=true` 而 `visible !== expected` ⇒ 归一没生效（或读数被改坏）—— **这一条就是判据**。
     ⚠️ 它是**快照**，不是现算 —— 现算请用 `MM.visibleNodeCount()`（同一口径的同一个实现）。 */
  MM.openViewReport = function () {
    if (!lastOpenView) return null;
    const r = Object.assign({}, lastOpenView);
    r.ok = r.collapseToRoot ? (r.visible === r.expected) : null;   // null = 这一档不该用本条判
    return r;
  };
  MM.visibleNodeCount = countVisibleNodes;
  /* 视图态旁路的四个出口（见 viewStateNow / applyViewStateToData 那一节）：
   *   · applyViewStateToData —— openProject 把旁路铺进数据（**唯一**入口）；
   *   · viewStateNow          —— 旁路要写的形状（**唯一**构造处）；
   *   · scheduleViewStateSave —— 视图变了：尾随落一次（不写项目 JSON、不置脏）；
   *   · flushViewState        —— 关页/切项目：立刻落一次。 */
  MM.applyViewStateToData = applyViewStateToData;
  MM.viewStateNow = viewStateNow;
  MM.scheduleViewStateSave = scheduleViewStateSave;
  MM.flushViewState = flushViewState;
  MM.rebuildFromJson = rebuildFromJson;
  MM.escHtml = escHtml;
  // Markdown 渲染的**唯一两个口**（行内 / 整段）—— 见文件里 mdInline/mdBlock 的说明 ✓
  MM.mdInline = mdInline;
  MM.mdBlock = mdBlock;
  /** 选中一个「块」（把块所属节点选上 —— 与 Ctrl+点节点同一套选区状态）。
   *  为什么走 `MM.applySelection`：选区只有一份真源，块只是「长得不一样的节点」。
   *  清除不在这里 —— app-view 的「按下框外 ⇒ clearSelection」就是那条路。
   *  @returns {{ok:boolean, id?:string, kept?:Array<string>, reason?:string}} */
  function selectEmbedBlock(nodeId) {
    const id = (nodeId === undefined || nodeId === null) ? '' : String(nodeId);
    if (!id) return { ok: false, reason: '缺节点 id' };
    if (typeof MM.applySelection !== 'function') {
      return { ok: false, reason: '选区模块没加载（缺 MM.applySelection）' };
    }
    const r = MM.applySelection([id], [id], { hideBox: true });
    /* 上色本来由选区那一侧的同一条钩子负责；这里再补一次是**幂等**保险。 */
    if (MM.embedPaintSelection) { try { MM.embedPaintSelection(); } catch (e) { /* 纯视觉 */ } }
    return { ok: true, id: id, kept: (r && r.kept) ? r.kept.slice() : [id] };
  }
  MM.topicMarkup = topicMarkup;          // 单源：行内 Markdown → HTML（供详情框标题等复用）
  MM.selectEmbedBlock = selectEmbedBlock;   // 块选中（块点击与自检用）
  MM.applyTopicMarkup = applyTopicMarkup;
  MM.nodeImages = nodeImages;
  MM.nodeFiles = nodeFiles;
  MM.setStatus = setStatus;
  MM.hideErrToast = hideErrToast;   // 收持久错误条（冒烟域也用它复位，别让上一条报错串到下一档）
  /* —— 剖面（profile）轴：控件面由 `src/diagram/profiles.js` 生成 ——
   * `CAP_CONTROLS` 也导出（只读引用）：**判据要用它对齐"清单里有哪几个 id"**，
   * 但"出不出"一律由 `applyCapSurface` 里那一次 `controlsFor` 算，不许调用方再算一次。 */
  MM.CAP_CONTROLS = CAP_CONTROLS;
  MM.capProfile = capProfile;
  MM.defaultCapProfile = defaultCapProfile;   // 缺省剖面（= 第一个不用图渲染器的）；按性质算，不写死
  MM.applyCapSurface = applyCapSurface;
  /* 【tmwd69nh8】这里原来还有一行 `MM.refreshProfileNote = refreshProfileNote;` —— 已删。
   * 原因：`tmwcvll6t` 把那个函数**整段删了**（见本文件上方那条说明），导出却留着 ⇒
   * 执行到这一行抛 **ReferenceError** ⇒ 本 IIFE **从这里往后全部不执行** ⇒
   * `MM.bindDshSidebar`（本文件最后一行）永远不导出 ⇒ 渲染层从不订阅 `dsh-sidebar:layout` ⇒
   * `body` 拿不到 `dsh-sidebar-on` / `--dsh-sidebar-width` ⇒ 回退模式（sidebarInFlow=false）下
   * 页面不让位、390 宽的侧栏直接压在整窗画布上。这就是"回退也遮挡"的根因。
   * ⚠️ 以后删函数必须同时删它的导出（这条注释就是给下一次删函数的人看的）。 */
  MM.capSurfaceRead = capSurfaceRead;
  /** 切剖面（唯一入口）：校验 + 落界面 + 人话回执。未知剖面**响亮拒绝**（不静默当全开）。 */
  MM.setCapProfile = function (profile) { return applyCapSurface(profile); };
  /* —— 图渲染层（MS3）：**按能力选渲染器** + 派生 + 交互三件（缩放/平移/点节点开详情） ——
   * 出口只给"接线"与"读数"用；判据一律读 DOM / SVG 几何 / 盘上字节（不拿这些自证）。 */
  MM.capDrawsGraph = capDrawsGraph;           // 这一档剖面要不要用图渲染器（按 C-F3-01 算）
  MM.refreshDiagram = refreshDiagram;         // 数据/剖面变了 ⇒ 重画（树形档是 no-op）
  MM.diagramActive = function () { return !!diagramState.on; };
  MM.diagramZoomBy = diagramZoomBy;
  MM.diagramZoomAt = diagramZoomAt;
  MM.diagramCenter = diagramCenter;
  MM.diagramRead = diagramRead;
  MM.deriveDiagramDoc = deriveDiagramDoc;     // 派生规则的唯一实现（纯读；冒烟可拿它复算一遍）
  /* —— 自由画布·拖拽连线：**只读出口**（写只走边自己那条路：拖拽 → `edgeCommit`）——
   * 判据读它们；界面其它模块**不许**把 `getEdgeGraph()` 的返回值改一改再塞回去
   * （那样就绕过了 `serializeTree` 的条件写回，旧文件会凭空多出 `graph` 键）。 */
  MM.installEdgeLayer = installEdgeLayer;     // 装手势层 + 同步边层（renderMind 末尾已自动调；冒烟可手动补一次，幂等）
  MM.edgeToLogical = edgeToLogical;           // 屏幕像素 → 画布逻辑坐标（边层那一跳的**唯一实现**；判据可复算）
  /* 连线重算的读数（**只读数**，不参与业务）：`draws` = `edgeDraw` 被调过几次，
   * `routes` = 当前记账里几条边，`recompute` = `edge-interact` 那侧的调度读数（算了/合并了几次）。 */
  MM.edgeRedrawStats = function () {
    return {
      draws: edgeDrawCount,
      routes: edgeRoutes.length,
      recompute: MM.edgeRouteStats ? MM.edgeRouteStats() : null
    };
  };
  /* —— 节点形状（`rect | diamond | round`）：**唯一写入口** + 读形状 ——
   * 几何口径（形状 → 多边形/类名）在 `renderer/render-receipt.js`，"贴到 DOM"在 `renderer/node-shape.js`
   * （它自己做 `MM.applyNodeShapes` / `MM.applyShapeToEl` 两个导出行 —— 本文件**不再导出**，
   * 否则同一个名字有两条赋值路，下一个人分不清哪份是真的）。 */
  MM.NODE_SHAPES = NODE_SHAPES;
  MM.setNodeShape = setNodeShape;             // 右键菜单「节点形状 ▸ …」的唯一落点
  MM.nodeShapeOf = nodeShapeOf;               // 读形状（菜单打"（当前）"标记用）
  /* —— 内嵌块：**唯一写入口**（画/消毒/几何都在 `renderer/embed-block.js`）—— */
  MM.setNodeEmbed = setNodeEmbed;
  /* 收纳态的唯一读写入口（块里的「展开」按钮调它；它再走 `setNodeEmbed`） */
  MM.toggleEmbedCollapsed = toggleEmbedCollapsed;
  /* 【F-034】菜单路径"连一条边"（右键块内条目）：同样的四步序列，见函数头注释 */
  MM.edgeConnectNodes = edgeConnectNodes;
  MM.edgeHitAt = edgeHitAt;         // 右键一条边：屏幕上命中哪条（边层 pointer-events:none ⇒ 只能算距离）
  /* 【2026-11-06 块参与布局】给 `embed-block.js` 的**唯一重排出口**（重入保护 + 次数记账） */
  MM.embedRequestLayout = embedRequestLayout;
  MM.embedLayoutState = embedLayoutState;
  MM.edgeSetKind = edgeSetKind;     // 设/改/清**边的语义类型**（支持/反驳/关联/自定义说明）
  MM.getEdgeGraph = function () { return edgeGraph; };
  /* 【tmw9jqxzk ③】**只读出口**：探针一条命令读「当前画了几条边、每条 from→to、有没有降级线」。
   * 与 `getEdgeGraph()` 的区别：那个是**数据**（graph.edges），这个是**渲染结果**（routes/drawn）。
   * 只读：返回值是新建对象，改它不影响任何记账。 */
  MM.edgeSummary = function () {
    var g = (MM.getEdgeGraph && MM.getEdgeGraph()) || null;
    var edges = (g && Array.isArray(g.edges)) ? g.edges : [];
    var idOf = function (v) { return (v && typeof v === 'object') ? (v.node || '') : String(v || ''); };
    var routes = (MM.edgeRoutes || []);
    var drawn = document.querySelectorAll('[data-role="edge-line"]').length;
    return {
      edgeCount: edges.length,
      drawnCount: drawn,
      routeCount: routes.length,
      degradedCount: routes.filter(function (r) { return !!(r && r.degraded); }).length,
      edges: edges.map(function (e) {
        return { id: e && e.id, from: idOf(e && e.from), to: idOf(e && e.to), kind: (e && e.kind) || '', style: (e && e.style) || '' };
      })
    };
  };
  /* `edgeRoutes` 必须用**取值器**导出：`edgeDraw` / `edgeClearEdges` 会**整体重新赋值**这个数组，
   * 若在加载时按值导出，外面读到的永远是那个初始空数组 —— 那是假读数。 */
  Object.defineProperty(MM, 'edgeRoutes', {
    enumerable: true,
    configurable: true,
    get: function () { return edgeRoutes; }
  });
  /* 【tmwkr5y9t】**mermaid 预热**：冷开大项目时"15 个块出齐"实测 116s，大头是 mermaid 首次
   * 加载 5MB 包 + 首次编译 —— 这笔钱不该由"用户点开项目"那一刻付。
   * 口径：空闲时（requestIdleCallback，最长等 4s）先调一次 `MM.mdLoadMermaid()`；
   * 它是**幂等**的（`app-md.js` 里 `state.loader` 缓存，已加载直接 resolve）⇒ 不会重复下载/编译。
   * 失败也不影响任何东西（真正渲染时会再走同一条链并给出可见失败）。 */
  function preloadMermaidWhenIdle() {
    var run = function () {
      try { if (MM.mdLoadMermaid) MM.mdLoadMermaid(); } catch (e) { /* 预热失败不提示：真渲染时还会报 */ }
    };
    try {
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 4000 });
        return;
      }
    } catch (e) { /* 没有 idle 回调就退到定时器 */ }
    setTimeout(run, 3000);
  }
  preloadMermaidWhenIdle();
  /* 【tmwlgpqxk】运行期不变量读数：**每个带内嵌块的节点**
   *   ① 树线端点偏差 dx/dy（`get_node_point_in + viewOffset` 与盒子左边中点之差，判 ≤2px）；
   *   ② 块盒相对节点盒的外溢（>0 表示块伸到节点盒外 ⇒ 会盖住连线，这就是老板说的"块遮挡连线"）。
   * 只读、零写入；给判据与人工复核共用（`node .review/tools/block-line-align.js` 走同一套式子）。 */
  MM.blockLineAlignState = function (jmArg) {
    var out = { blocks: 0, badAlign: 0, badOverflow: 0, rows: [] };
    try {
      var jm = jmArg || state.jm;
      if (!jm || !jm.view) return out;
      var off = jm.view.get_view_offset ? jm.view.get_view_offset() : { x: 0, y: 0 };
      var nodes = (jm.mind && jm.mind.nodes) || {};
      Object.keys(nodes).forEach(function (id) {
        var n = nodes[id], v = n && n._data && n._data.view;
        var dd = n && n.data, emb = dd && (dd.embed || (dd.data && dd.data.embed));
        if (!emb || !v || !v.element) return;
        out.blocks += 1;
        var el = v.element;
        var blk = el.querySelector ? el.querySelector('.mm-embed-block') : null;
        var nr = el.getBoundingClientRect();
        var br = blk ? blk.getBoundingClientRect() : null;
        var p = null;
        try { p = jm.layout.get_node_point_in(n); } catch (e) { p = null; }
        var dx = p ? Math.round((p.x + off.x) - v.abs_x) : null;
        var dy = p ? Math.round((p.y + off.y) - (v.abs_y + v.height / 2)) : null;
        var overflow = 0;
        if (br) overflow = Math.max(0, Math.round(nr.left - br.left), Math.round(nr.top - br.top),
          Math.round(br.right - nr.right), Math.round(br.bottom - nr.bottom));
        var alignBad = (dx !== null && Math.abs(dx) > 2) || (dy !== null && Math.abs(dy) > 2);
        if (alignBad) out.badAlign += 1;
        if (overflow > 2) out.badOverflow += 1;
        out.rows.push({ id: id, kind: emb.kind, dx: dx, dy: dy, overflow: overflow,
          ok: !alignBad && overflow <= 2 });
      });
    } catch (e) { out.err = String(e).slice(0, 120); }
    return out;
  };
  /** 【tmwlzt7j0】视野里有没有节点？没有就把根摆进来（**只在空视口时动视野**）。
   *  为什么需要：分片首屏只材料化 3 个节点，而存档视野可能落在"还没有节点"的位置
   *  ⇒ 打开即白屏。这里只数"已挂载且可见且与视口相交"的节点，0 个才兜底。
   *  @returns {{seen:number, moved:boolean}} */
  /** 【tmwobny9b】把"视口内、且存档里是展开"的分支真的长出来（≤2 轮）。
   *  只做视口内的那批：comnet 全量材料化要几十秒，不能为了"看起来记住"牺牲打开速度。
   *  @returns {{grown:number, rounds:number}} */
  function refreshVisibleExpansion() {
    const out = { grown: 0, rounds: 0 };
    try {
      const jm = state.jm;
      const host = document.getElementById('mindmap-container');
      const vs = MM.__savedViewState;
      if (!jm || !host || !vs || !vs.expanded) return out;
      if (typeof MM.lazyMaterializeOne !== 'function' || !state.pendingSubtrees) return out;
      const hr = host.getBoundingClientRect();
      if (!hr || !hr.width) return out;
      const pan = (MM.getPanState && MM.getPanState()) || { x: 0, y: 0, s: 1 };
      const sc = (typeof pan.s === 'number' && pan.s > 0) ? pan.s : 1;
      for (let round = 0; round < 2; round++) {
        out.rounds = round + 1;
        let grew = 0;
        Object.keys(state.pendingSubtrees).forEach((pid) => {
          if (vs.expanded[pid] === false) return;          /* 存档是收起 ⇒ 不长，保持收起 */
          const n = jm.get_node ? jm.get_node(pid) : null;
          const v = n && n._data && n._data.view;
          if (!v || typeof v.abs_x !== 'number') return;
          const sx = v.abs_x * sc + (pan.x || 0) + hr.left;
          const sy = v.abs_y * sc + (pan.y || 0) + hr.top;
          const ex = sx + (v.width || 0) * sc, ey = sy + (v.height || 0) * sc;
          const inView = ex > hr.left && sx < hr.right && ey > hr.top && sy < hr.bottom;
          if (!inView) return;
          try { MM.lazyMaterializeOne(pid); grew += 1; out.grown += 1; } catch (e) { /* 单个失败不影响其它 */ }
        });
        if (!grew) break;
      }
      /* 长出来之后再按存档把"收起"的压回去（新长出的子树默认是展开的） */
      try {
        Object.keys(vs.expanded).forEach((id) => {
          const n = jm.get_node ? jm.get_node(id) : null;
          if (!n || n.isroot) return;
          if (vs.expanded[id] === false && n.expanded !== false) { try { jm.collapse_node(id); } catch (e) { } }
        });
      } catch (e) { /* 压不动就保持现状 */ }
    } catch (e) { /* 长不出来不影响打开 */ }
    return out;
  }
  MM.refreshVisibleExpansion = refreshVisibleExpansion;
  function ensureViewportHasContent() {
    const out = { seen: 0, moved: false, how: 'geom' };
    try {
      const jm = state.jm;
      const host = document.getElementById('mindmap-container');
      if (!jm || !jm.mind || !jm.view || !host) return out;
      const hr = host.getBoundingClientRect();
      if (!hr || !hr.width || !hr.height) return out;
      /* 【tmwn72rnv 二次】**不要用 DOM 矩形判"视口里有没有内容"**：
       *   · 视口裁剪会把视口外的 jmnode 直接摘掉（元素没了 ⇒ 老实现一律算 0）；
       *   · 布局没算完时元素也量不出尺寸（同一结果）。
       * 而"视口空 ⇒ 全被裁剪 ⇒ 元素全没"正好会自我强化成**白屏**（永远看不到内容）。
       * 改成**纯几何**：用节点的 abs 坐标 + 当前 pan/zoom 换算到容器坐标，与容器求交。
       * 与 DOM/裁剪/布局时序全部解耦。 */
      const pan = (MM.getPanState && MM.getPanState()) || { x: 0, y: 0, s: 1 };
      const sc = (typeof pan.s === 'number' && pan.s > 0) ? pan.s : 1;
      const px = (typeof pan.x === 'number') ? pan.x : 0;
      const py = (typeof pan.y === 'number') ? pan.y : 0;
      const left = hr.left, top = hr.top, right = hr.right, bottom = hr.bottom;
      Object.keys(jm.mind.nodes).forEach((id) => {
        const n = jm.mind.nodes[id];
        const v = n && n._data && n._data.view;
        if (!v || typeof v.abs_x !== 'number' || typeof v.abs_y !== 'number') return;
        const w = v.width || 0, h = v.height || 0;
        if (!(w > 0) || !(h > 0)) return;
        const sx = v.abs_x * sc + px + left;
        const sy = v.abs_y * sc + py + top;
        const ex = sx + w * sc, ey = sy + h * sc;
        if (ex > left && sx < right && ey > top && sy < bottom) out.seen += 1;
      });
      if (out.seen === 0 && MM.centerOnNode) {
        try { MM.centerOnNode('root', { always: true }); out.moved = true; } catch (e) { /* 居中失败就保持原样 */ }
        /* 居中之后必须**让裁剪重挂一次**：否则"视口空 ⇒ 全被摘掉"会一直白着 */
        try { if (MM.cullSweep) MM.cullSweep('ensure-content'); } catch (e) { /* 裁剪不可用不影响居中 */ }
      }
    } catch (e) { /* 数不出来就当有内容，不动视野 */ }
    return out;
  }
  /** 【tmwn72rnv】带重试的兜底：布局是**分批**完成的，打开那一刻数到 0 不代表真没内容。
   *  立刻试一次，然后 rAF / 120ms / 320ms 再各试一次（最多 4 次），任何一次有节点就停。
   *  只在 `seen === 0` 时才动视野 ⇒ 存档视野没被废掉。
   *  @returns {{tries:number, seen:number, moved:boolean}} */
  function ensureViewportHasContentUntilVisible() {
    let tries = 0;
    let last = { seen: 0, moved: false };
    let done = false;
    const attempt = () => {
      if (done) return;
      tries += 1;
      try { last = ensureViewportHasContent(); } catch (e) { last = { seen: 0, moved: false }; }
      if (last && last.seen > 0) { done = true; return; }
    };
    attempt();
    /* 【tmwn72rnv 三次】尾巴加长：comnet 是分片 + 15 个块（含外链 mermaid），布局要几秒才落定。
     * 每次成功（seen>0）就停，所以"正常项目"最多多几次很轻的几何计数（O(节点数)、不碰 DOM）。 */
    const later = [0, 120, 320, 800, 1600, 2600];
    later.forEach((ms, i) => {
      setTimeout(() => { try { attempt(); } catch (e) { } }, (i === 0 && typeof requestAnimationFrame === 'function') ? 0 : ms);
    });
    return { tries: tries, seen: last.seen, moved: last.moved };
  }
  MM.ensureViewportHasContentUntilVisible = ensureViewportHasContentUntilVisible;
  MM.ensureViewportHasContent = ensureViewportHasContent;
  /* 【tmwodou2j】"用户主动动过视图态"的唯一标记处：折叠/展开、拖节点位置都会置位。
   * 判据只在 `flushViewState` 的防写坏闸里用（用户改过 ⇒ 不拦）。 */
  MM.markViewUserEdited = function (why) {
    MM.__viewUserEdited = { at: Date.now(), why: String(why || '') };
  };
  try {
    /* 折叠/展开：jsMind 的展开钮是 jmexpander（捕获阶段，先于库自己的处理） */
    document.addEventListener('click', function (e) {
      const t = e.target;
      if (t && t.closest && t.closest('jmexpander')) MM.markViewUserEdited('expander');
    }, true);
    /* 拖动节点（位置）结束：松手那一拍置位（拖动过程中不置位，避免中途写盘） */
    document.addEventListener('pointerup', function () {
      try { if (MM.__fdDragMoved) { MM.markViewUserEdited('node-drag'); MM.__fdDragMoved = false; } } catch (e) { }
    }, true);
    /* 关窗兜底：unload 前再 flush 一次（主进程握手之外的第二道） */
    window.addEventListener('beforeunload', function () { try { flushViewState(); } catch (e) { } });
    /* 主进程关窗握手：收到请求就 flush 并回执 */
    try {
      if (window.desktop && window.desktop.project && window.desktop.project.onFlushViewState) {
        window.desktop.project.onFlushViewState(function () { try { flushViewState(); } catch (e) { } });
      }
    } catch (e) { }
  } catch (e) { /* 挂不上不影响视图态本身 */ }
  MM.bindDshSidebar = bindDshSidebar;
})();
