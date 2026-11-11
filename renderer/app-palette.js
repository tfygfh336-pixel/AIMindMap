/* ============================================================
 * AI MindMap — 命令面板（app-palette.js）
 * ------------------------------------------------------------
 * Ctrl+P（macOS 为 Cmd+P）打开：一个输入框里同时模糊搜索
 *   · 节点（回车/点击 → 定位并打开详情）
 *   · 命令（展开全部、关系审计、导出…）
 * 边界：只做「检索 + 派发」，不实现任何业务逻辑；命令的实现仍在原有模块/CLI。
 *
 * 为什么需要它：节点上百之后，靠树里点找目标很慢；而本工程的命令已 30+ 条，
 * 只有 CLI 有、界面没有 → 人在界面里够不到 AI 能做的事（与审计面板同一动机）。
 * 这是 Obsidian 的标志性交互，也是"少即是多"的典型：不新增功能，只新增入口。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  // 跨模块转发
  const getState = () => MM.getState();
  const setStatus = (text, isErr) => MM.setStatus(text, isErr);
  const jumpToNode = (id) => MM.jumpToNode(id);

  let items = [];        // 当前可选项 [{kind,id,label,hint,run}]
  // 'cmd'（默认 ✓ 只列命令）/ 'node'（只列节点 ✓）—— 用户 A 决定：面板**只留命令**，
  // 节点搜索**独立成一条命令**「搜索节点…」⇒ 点它切进 node 模式（输入即实时推荐 ✓）
  let mode = 'cmd';
  let sel = 0;           // 当前高亮索引
  let nodesCache = null; // 节点清单缓存（按项目名缓存，切项目时失效）

  function el() { return document.getElementById('palette'); }
  function inputEl() { return document.getElementById('palette-input'); }
  function listEl() { return document.getElementById('palette-list'); }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** 可执行的界面命令（与工具栏/菜单等价，只是多了一个入口） */
  const COMMANDS = [
    { id: 'expand-all', label: '展开全部', hint: '命令', run: () => MM.expandAll() },
    { id: 'collapse-all', label: '收起全部', hint: '命令', run: () => MM.collapseAll() },
    { id: 'reset-view', label: '还原视图', hint: '命令', run: () => MM.resetView() },
    /* 【tmw78u9jy】按热度排兄弟：**人 / AI 各一条命令**（两条榜不合并，所以不给"综合热度"这一项）。 */
    { id: 'sort-by-heat-human', label: '按「人」热度排序（同级兄弟）', hint: '命令',
      run: () => { const r = MM.heatSortSiblings ? MM.heatSortSiblings('human') : { ok: false, reason: '未加载' };
        if (MM.setStatus) MM.setStatus(r.ok ? ('按人热度排序：动了 ' + r.moved + ' 个父节点') : ('排序未做：' + r.reason), !r.ok); } },
    { id: 'sort-by-heat-ai', label: '按「AI」热度排序（同级兄弟）', hint: '命令',
      run: () => { const r = MM.heatSortSiblings ? MM.heatSortSiblings('ai') : { ok: false, reason: '未加载' };
        if (MM.setStatus) MM.setStatus(r.ok ? ('按 AI 热度排序：动了 ' + r.moved + ' 个父节点') : ('排序未做：' + r.reason), !r.ok); } },
    { id: 'add-node', label: '新增子节点', hint: '命令', run: () => MM.addNode() },
    { id: 'add-topic', label: '新增顶层主题', hint: '命令', run: () => MM.addTopic() },
    { id: 'edit-node', label: '编辑当前节点', hint: '命令', run: () => MM.editNode() },
    { id: 'delete-node', label: '删除当前节点', hint: '命令', run: () => MM.deleteNode() },
    { id: 'audit', label: '关系审计（孤立 / 漏链接）', hint: '命令', run: () => MM.openAudit() },
    /* 【tmwcejyyc】概念目录：候选清单 + 逐条「建为节点 / 忽略」——
     * 面板里只有「建已勾选的」，**没有"全部建"**（往用户笔记里塞节点不可逆，必须逐条点头）。 */
    { id: 'concepts', label: '概念目录（候选 / 逐条补成节点）', hint: '命令', run: () => MM.openConcepts() },
    /* 【tmw503qph #2】跨书接缝候选：入口只**打开面板**（面板里勾选 → 生成落盘命令，不直接写盘）。
     * 书单取当前项目所在的那一族 `book-*`：面板自己会拉候选，这里只把它能看到的书传进去 ——
     * 拿不到书单就传空数组（面板会如实显示"至少要两本书"，不猜）。 */
    { id: 'seams', label: '跨书接缝候选（勾选后生成命令）', hint: '命令',
      run: () => {
        const books = (window.MM.seamBooks ? window.MM.seamBooks() : []);
        if (window.MM.openSeamsPanel) window.MM.openSeamsPanel(books);
      } },
    { id: 'undo', label: '撤销', hint: '命令', run: () => MM.undo() },
    { id: 'redo', label: '重做', hint: '命令', run: () => MM.redo() },
    // 用户 A 决定：节点搜索**独立成一条命令** ✓（点它切进节点模式；回车跳过去会**展开祖先链** ✓）
    /* 【F-013】只读入口：口径是**最后改过**（不是新增）—— 菜单文案里就写死这件事。 */
    { id: 'timeline', label: '最近改过的节点…（按最后修改时间，不是新增）', hint: '命令',
      run: () => { MM.openTimeline(); } },
    { id: 'search-nodes', label: '搜索节点…', hint: '命令', run: () => { MM.openPaletteNodes(); } },
    // 2026-10-09：关联视图的第三个入口（前两个：详情框左缘圆钮 ✓ 右键菜单 ✓）
    { id: 'related-view', label: '关联节点视图（高亮关联）', hint: '命令', run: () => {
      const st = MM.getState ? MM.getState() : null;
      const sel = (MM.getSelection && MM.getSelection()[0]) || (st && st.selectedNode && st.selectedNode.id);
      if (!sel) { if (MM.setStatus) MM.setStatus('请先选中一个节点，再执行「关联节点视图」', true); return; }
      if (MM.showRelated) MM.showRelated(sel);
    } },
    /* 【R4】绑定工作区文件夹：与原生菜单「文件 → 绑定工作区文件夹…」**同一个实现**
     * （`MM.bindWorkspace()`）—— 命令面板在本工程里的定位就是"与工具栏/菜单等价的另一个入口"
     * （见本文件头）。**它不占工具栏**：那一段在"侧栏开着"时只剩 ~1000px，多一个按钮会把工具栏
     * 挤成两行、连带把"跨状态比绝对坐标"的判据挤红（域 37 实机踩到）✗。 */
    { id: 'bind-workspace', label: '绑定工作区文件夹…（把文件夹同步进导图）', hint: '命令',
      run: () => { if (MM.bindWorkspace) MM.bindWorkspace(); } },
    /* 【W13】界面侧导入入口：与原生菜单「文件 → 导入 Markdown 文件… / 导入文件夹成新项目…」
     * **同一个实现**（`MM.importIntoMap({kind})`，见 renderer/app-import.js）——
     * 四条入口（菜单两条 + 这里两条）都调那一个函数 ✓。
     * 同样**不占工具栏**（理由同上那条 bind-workspace）：那一段在侧栏开着时只剩 ~1000px。 */
    { id: 'import-files', label: '导入 Markdown 文件…（可多选，先看预览）', hint: '命令',
      run: () => { if (MM.importIntoMap) MM.importIntoMap({ kind: 'files' }); } },
    { id: 'import-dir', label: '导入文件夹成新项目…（整库，先看预览）', hint: '命令',
      run: () => { if (MM.importIntoMap) MM.importIntoMap({ kind: 'dir' }); } },
  ];

  /** 只读：给冒烟断言判"当前是哪个模式" ✓ */
  MM.paletteMode = () => mode;

  /** 直接进节点模式（命令 / 菜单 / 冒烟 / 其它入口共用 ✓）：清空输入、改提示、立刻刷新 ✓ */
  MM.openPaletteNodes = () => {
    // 面板关着时（菜单里的「搜索节点」入口）必须先打开 —— 否则只改了模式、界面毫无反应 ✗
    if (!isOpen()) return openPalette().then(() => MM.openPaletteNodes());
    mode = 'node';
    const i = inputEl();
    if (i) { i.value = ''; i.placeholder = '搜索节点…（输入即推荐，回车跳过去）'; i.focus(); }
    return refresh();
  };

  /** 极简模糊匹配与排序已下沉到 src/palette-rank.js（纯函数、有单测）。
   *  原先此处内联实现里有一个真实缺陷：用 `score >= 0` 判定"是否命中"，
   *  而词首加分会让**合法命中得到负分** —— 于是"以关键词开头"的节点反而被丢掉。
   *  该缺陷由 tests/palette-rank.test.js 发现并锁死。
   *
   *  注意：这里**必须写显式形参**，不能用 `(…) => f.apply(null, arguments)` ——
   *  箭头函数没有自己的 `arguments`，那样写会捕获外层 IIFE 的空 arguments，
   *  实际变成"无参调用"（曾导致命令面板列表恒为空，由冒烟断言抓出）。 */
  const rankPalette = (entries, query, limit) => window.MMPaletteRank.rankPalette(entries, query, limit);

  async function loadNodes() {
    const st = getState();
    if (!st || !st.project) return [];
    if (nodesCache && nodesCache.project === st.project.name) return nodesCache.nodes;
    try {
      const r = await window.desktop.app.nodes(st.project.name);
      const nodes = (r && r.nodes) || [];
      nodesCache = { project: st.project.name, nodes };
      return nodes;
    } catch (err) {
      nodesCache = { project: st.project.name, nodes: [] };
      return [];
    }
  }

  /** 项目切换后让缓存失效（由 openProject 调用） */
  function invalidate() { nodesCache = null; }

  function render() {
    const l = listEl();
    if (!l) return;
    if (!items.length) { l.innerHTML = '<div class="palette-empty">没有匹配项</div>'; return; }
    l.innerHTML = items.map((it, i) =>
      '<div class="palette-item' + (i === sel ? ' on' : '') + (it.disabled ? ' palette-item--off' : '')
      + '" data-i="' + i + '"' + (it.disabled ? ' aria-disabled="true"' : '') + '>'
      + '<span class="palette-label">' + esc(it.label) + '</span>'
      + (it.hint ? '<span class="palette-hint">' + esc(it.hint) + '</span>' : '')
      /* 【tmwc31s2m】禁用项**照实写原因**（不是灰一下了事）：一条一句，用户能懂 */
      + (it.disabled && it.disabledReason ? '<span class="palette-why">' + esc(it.disabledReason) + '</span>' : '')
      + '</div>').join('');
    const cur = l.querySelector('.palette-item.on');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }

  /** 命令条目（**唯一实现**）：命令面板渲染与只读出口都用它 ⇒ 清单不会两处各写一份。 */
  function cmdEntries() {
    const out = [];
    /* 【2026-11-07 · tmw503qr5 ⑤】模式 × 命令：白名单在 `src/palette-modes.js`（纯函数、有单测）。
     * tree = 全部；diagram = 项目级/视图级那一小撮（树专属的增删改/展开/撤销/搜索/关联/内嵌块不出现）。
     * 口径来源写在那个文件的头注释里：**只看命令实现依赖什么**，不是按看起来像图形档猜。 */
    const modes = (window.MMPaletteModes || null);
    const curMode = (window.MM && MM.diagramActive && MM.diagramActive()) ? 'diagram' : 'tree';
    const keep = (id) => !modes || modes.allowIds([id], curMode).length > 0;
    COMMANDS.forEach((c) => { if (keep(c.id)) out.push({ kind: 'cmd', id: c.id, label: c.label, hint: c.hint, run: c.run }); });
    /* 【2026-11-06】插入内嵌块：清单**只从** `MM.embedMenu.items()` 来（它读 schema 的
     * EMBED_KINDS/EMBED_CHARTS）⇒ 命令面板与右键菜单同源；schema 多一种 chart，这里自动多一条。 */
    try {
      const em = (window.MM && window.MM.embedMenu) ? window.MM.embedMenu.items() : [];
      em.forEach((it) => {
        if (!keep('embed:' + it.id)) return;
        out.push({
          kind: 'cmd', id: 'embed:' + it.id,
          label: '插入内嵌块 · ' + it.label, hint: it.hint || '内嵌块',
          run: () => {
            const r = window.MM.embedMenu.insert(it);
            if (r && r.ok === false && window.MM.setStatus) window.MM.setStatus('插入失败：' + (r.reason || '未知'), true);
          }
        });
      });
    } catch (e) { /* 清单取不到就不出这些项（不给点了没反应的项） */ }
    return out;
  }
  /** 只读出口（判据用）：当前**命令模式**下的完整条目清单（不含节点）。 */
  MM.paletteCommandEntries = () => cmdEntries().map((e) => ({ id: e.id, label: e.label, hint: e.hint }));
  /* 【tmwc31s2m】只读读数：三段来源各多少条、禁用几条、带原因几条（判据用，不参与渲染） */
  MM.paletteMetrics = async () => {
    const cmd = cmdEntries();
    const menu = await menuEntries();
    const ctx = contextEntries();
    const all = cmd.concat(menu, ctx);
    const off = all.filter((x) => x.disabled);
    return {
      cmd: cmd.length, menu: menu.length, ctx: ctx.length, total: all.length,
      disabled: off.length, disabledWithReason: off.filter((x) => x.disabledReason).length,
      menuItems: menu.length > 0
    };
  };

  /* ---------------- 【tmwc31s2m · P1-2】菜单 + 右键的条目（**同源读取**，不手写清单） ----------------
   * ① 菜单那一半：从主进程 `app:menu-items` 读（= `Menu.getApplicationMenu()` 摊平），点击回
   *    `app:menu-invoke` 触发**同一条 click** ⇒ 与点菜单逐字相同；
   * ② 右键那一半：`MM.contextMenuSets()`（contextmenu.js）在捕获模式下跑**同一批构造器**；
   * ③ 每条都带 `disabledReason`（能用的为空串）。禁用项**可搜到、点了不执行**（面板里说清原因）。
   * 面板条目**不再手写**第二份 —— 这两条通道就是唯一来源。 */
  let menuCache = null;      // 菜单条目缓存（打开面板那一刻拉一次；菜单是主进程状态，不随输入变）
  function menuEntries() {
    const api = window.desktop && window.desktop.menu;
    if (!api || !api.items) return Promise.resolve([]);
    return Promise.resolve(api.items()).then((r) => {
      const list = (r && r.items) || [];
      menuCache = list.map((it) => ({
        kind: 'menu',
        id: 'menu:' + it.key,
        label: it.label,
        hint: it.top + (it.path && it.path.length ? ' ▸ ' + it.path.join(' ▸ ') : '') + (it.accelerator ? '  ' + it.accelerator : ''),
        disabled: it.enabled === false,
        disabledReason: it.enabled === false ? ('菜单项「' + it.label + '」现在是灰的：当前状态下不能执行（通常是还没有可作用的对象或页面没打开）') : '',
        run: () => {
          const a2 = window.desktop && window.desktop.menu;
          if (!a2 || !a2.invoke) return;
          Promise.resolve(a2.invoke(it.key)).then((rr) => {
            if (rr && rr.ok === false && window.MM.setStatus) window.MM.setStatus('没执行：' + (rr.reason || '未知原因'), true);
          });
        }
      }));
      return menuCache;
    }).catch(() => []);
  }

  /** 右键那一半：把 6 套菜单的条目拍平；`missing` 里那几套**照实进面板**（标禁用 + 原因），不静默跳过。 */
  function contextEntries() {
    const out = [];
    let rep = null;
    try { rep = (window.MM && MM.contextMenuSets) ? MM.contextMenuSets() : null; } catch (e) { rep = null; }
    if (!rep) return out;
    (rep.sets || []).forEach((set) => {
      (set.items || []).forEach((it) => {
        out.push({
          kind: 'ctx',
          id: 'ctx:' + set.kind + ':' + it.label,
          label: it.label,
          hint: '右键 · ' + set.label,
          disabled: !!it.disabled,
          disabledReason: it.disabled ? (it.disabledReason || ('「' + it.label + '」当前不可用（缺少可作用的对象）')) : '',
          run: it.run || null
        });
      });
    });
    (rep.missing || []).forEach((m) => {
      out.push({
        kind: 'ctx', id: 'ctx:missing:' + m.kind, label: '（这一套当前没有条目）' + m.kind,
        hint: '右键 · 缺这一套的原因', disabled: true, disabledReason: m.reason, run: null
      });
    });
    return out;
  }

  async function refresh() {
    const q = (inputEl() && inputEl().value) || '';
    const entries = [];
    if (mode === 'node') {
      // 只列节点：输入即实时推荐 ✓；回车跳过去（jumpToNode 会**展开祖先链** ✓）
      const nodes = await loadNodes();
      nodes.forEach((n) => entries.push({ kind: 'node', id: n.id, label: n.topic, hint: '节点' }));
    } else {
      // 只列命令 ✗ —— 节点不再混进来（用户原话："为什么下面有各个节点的名字" ✓）
      cmdEntries().forEach(function (e) { entries.push(e); });
      /* 【tmwc31s2m】菜单 + 右键：**同源读取**（见上面两条通道），每条带 disabledReason */
      let m = menuCache;
      if (!m) { try { m = await menuEntries(); } catch (e) { m = []; } }
      m.forEach(function (e) { entries.push(e); });
      contextEntries().forEach(function (e) { entries.push(e); });
    }
    items = rankPalette(entries, q, 50);
    sel = 0;
    render();
  }

  function closePalette() {
    const p = el();
    if (p) p.style.display = 'none';
    // 关闭时回**命令模式**并复位提示 ✓ —— 否则下次 Ctrl+P 会以节点模式打开（会让人以为面板坏了 ✗）
    mode = 'cmd';
    const i2 = inputEl();
    if (i2) { i2.value = ''; i2.placeholder = '输入命令…'; }
  }

  function isOpen() {
    const p = el();
    return !!(p && p.style.display !== 'none');
  }

  async function openPalette() {
    const p = el();
    const i = inputEl();
    if (!p || !i) return;
    const st = getState();
    if (!st || !st.project) { setStatus('请先打开一个项目', true); return; }
    // 每次打开都重新拉取节点清单：缓存在"输入时复用"是有价值的（避免每敲一个字就
    // spawn 一次 CLI），但**跨打开复用会过期** —— 新增/删除节点后立刻按 Ctrl+P
    // 就会搜不到新节点（或搜到已删除的）。打开那一刻刷新是正确性与开销的平衡点。
    nodesCache = null;
    // 每次打开都必须从命令模式开始 ✗：以前只有 closePalette() 重置 mode ⇒ 用过一次
    // 「搜索节点…」之后再按 Ctrl+P 会以**节点模式**打开（真机反馈④ 已复现：重开后 mode=node ✗）
    mode = 'cmd';
    p.style.display = 'flex';
    i.placeholder = '输入命令…';   // 与命令模式配套（否则提示还写着「搜索节点…」✗）
    i.value = '';
    await refresh();
    i.focus();
  }

  function activate(idx) {
    const it = items[idx];
    if (!it) return;
    /* 【tmwc31s2m】禁用项：**可搜到、可高亮，但点了不执行** —— 面板留着并在状态栏说清为什么
     * （关掉面板会让人以为"点了没反应"；不关面板 + 一句原因才是可理解的）。 */
    if (it.disabled) {
      setStatus('「' + it.label + '」现在不能用：' + (it.disabledReason || '当前状态下不可用'), true);
      return;
    }
    closePalette();
    if (it.kind === 'node') { jumpToNode(it.id); setStatus('已定位：' + it.label); return; }
    if (typeof it.run === 'function') it.run();
  }

  function move(delta) {
    if (!items.length) return;
    sel = (sel + delta + items.length) % items.length;
    render();
  }

  /** 面板内的键盘处理。**必须 stopPropagation**：否则会在文档级再触发一遍
   *  editor.js 的 Delete/Backspace（→ 删节点）与 app.js 的 Esc（→ 连带关掉审计面板）。
   *  面板里按 Esc 只应关面板本身。 */
  let bound = false;
  function bindPalette() {
    const p = el();
    const i = inputEl();
    const l = listEl();
    if (!p || !i || !l) return;
    if (bound) return;          // 幂等：重复调用不叠加监听（与 bindContainerControls 同规矩）
    bound = true;
    i.addEventListener('input', () => { refresh(); });
    i.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); activate(sel); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePalette(); }
      else if (e.key === 'Backspace' || e.key === 'Delete') {
        // 输入框内改字：绝不能冒泡成"删除节点"
        e.stopPropagation();
      }
    });
    l.addEventListener('click', (e) => {
      const it = e.target && e.target.closest ? e.target.closest('.palette-item') : null;
      if (it) activate(Number(it.getAttribute('data-i')));
    });
    // 点击遮罩关闭
    p.addEventListener('mousedown', (e) => { if (e.target === p) closePalette(); });
  }


  /* ---------------- 【F-013】时间线视图（**只读**：点一行只跳转，不写盘） ----------------
   * 数据全部来自主进程转交的 CLI 读数（`timeline --json`）—— 渲染层**不自己算时间、不读墙钟**；
   * `--since <N>d` 需要的 `--now` 由主进程补（见 main.js 的 app:timeline）⇒ 用户看不到那条报错。
   * 口径写死在标题里：**最后改过 ≠ 新增**（新增今天算不出来，见 .review/20261003-F013/README.md）。 */
  const TL_TITLE = '最近改过的节点（按**最后改过**的时间，不是"新增"）';
  function tlLabel(row) {
    const at = String((row && row.at) || '');
    const when = at ? at.replace('T', ' ').replace(/\.\d+Z$/, 'Z') : '';
    const kind = (row && row.atSource) || 'unknown';
    const tag = kind === 'changes' ? '' : (kind === 'before-window' ? '（早于窗口，只知道上界）' : '（没有变更日志 ⇒ 时间未知）');
    return when + '  ' + (row.topic || row.nodeId) + (row.rev ? '（rev ' + row.rev + '）' : '') + tag;
  }
  async function openTimeline(days) {
    const st = MM.getState ? MM.getState() : null;
    const project = (st && st.project && st.project.name) || '';
    if (!project) { if (MM.setStatus) MM.setStatus('先打开一个项目，再看它最近改过的节点', true); return { ok: false, error: '没有当前项目' }; }
    const api = window.desktop && window.desktop.app;
    if (!api || typeof api.timeline !== 'function') {
      if (MM.setStatus) MM.setStatus('这个版本没有时间线通道（preload 少了 desktop.app.timeline）', true);
      return { ok: false, error: '没有时间线通道' };
    }
    let rep = null;
    try { rep = await api.timeline(project, days); }
    catch (err) { rep = { error: (err && err.message) || String(err) }; }
    if (!rep || rep.error || !Array.isArray(rep.rows)) {
      const why = (rep && rep.error) || '读数没回来';
      if (MM.setStatus) MM.setStatus('取时间线失败：' + why, true);
      return { ok: false, error: why };
    }
    const rows = rep.rows.map((row) => ({ key: String(row.nodeId || ''), label: tlLabel(row) }));
    if (!MM.renderConcPanel) {
      if (MM.setStatus) MM.setStatus(TL_TITLE + '：' + rows.length + ' 条（界面没有共用面板渲染器）', true);
      return { ok: false, error: '没有 renderConcPanel' };
    }
    MM.renderConcPanel({
      title: TL_TITLE,
      meta: '项目「' + project + '」 · ' + rows.length + ' 条节点 · 排序 = 最后改过的时间（新→旧）',
      hint: '这一层**只看不写**：点一行只是跳到那个节点。口径：**最后改过**的时间 = 该节点最后一次出现在变更日志里的时刻；'
        + '"某段时间新增"是**另一件事**，今天算不出来（节点上没有创建时间），不在本视图里。',
      groups: [{ title: '节点（新 → 旧）', rows: rows, empty: '这个项目没有可显示的节点',
        onRowClick: (key) => { if (MM.jumpToNode) MM.jumpToNode(key); } }]
    });
    return { ok: true, count: rows.length };
  }
  MM.openTimeline = openTimeline;
  MM.openPalette = openPalette;
  MM.closePalette = closePalette;
  MM.paletteIsOpen = isOpen;
  MM.bindPalette = bindPalette;
  MM.invalidatePaletteCache = invalidate;
})();
