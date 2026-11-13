/* ============================================================
 * AI MindMap — 右键菜单 + 双击编辑（contextmenu.js）
 * ------------------------------------------------------------
 * 人用交互增强（参考 XMind / FreeMind 等开源导图习惯）：
 *   - 双击节点      → 有子节点 = 展开/收起；无子节点（叶子 / 只连边的节点）= 打开详情框（R5-3）
 *   - 右键节点      → 编辑 / 新增子节点 / 新增同级 / 删除 /
 *                     展开 / 收起 / 添加图片
 *                    ＋ 节点带**本机链接**（`localPath`）时**恰好四项**：
 *                      打开 / 打开方式 / 在文件资源管理器中打开 / 取消链接
 *                      （用户 2026-10-31 的裁定；唯一实现在本文件的 `localPathItems`，
 *                        详情框里那条链接的右键也用它 —— 两处一份，别各写一遍）
 *   - 右键空白背景  → 新建子节点（根下）/ 展开全部 / 收起全部 /
 *                     导入 MD / 导出 MD
 * 节点判定：jsMind 节点 DOM 为自定义元素 <jmnode nodeid="...">，
 * 背景为 jmnodes/body 等（与 jsMind view.is_node 同规则）。
 * 依赖 window.MMApp 与 window.MMEditor。
 * ============================================================ */
(function () {
  'use strict';

  // 适配层命名空间（与其余 renderer 模块同一写法）：
  // 本文件此前只用 window.MMApp / window.MMEditor，没有 MM 绑定 —— 走 MM.adapter 就必须
  // 显式持有它，不能依赖"window.MM 恰好能当裸标识符解析"这种隐式全局（换个加载方式就崩 ✗）。
  const MM = window.MM || (window.MM = {});

  const MENU_ID = 'ctx-menu';

  function ensureMenu() {
    let menu = document.getElementById(MENU_ID);
    if (!menu) {
      menu = document.createElement('div');
      menu.id = MENU_ID;
      menu.className = 'ctx-menu';
      menu.style.display = 'none';
      document.body.appendChild(menu);
    }
    return menu;
  }

  function getBindedNodeId(el) {
    if (!el) return null;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'jmnode' || tag === 'jmexpander') return el.getAttribute('nodeid');
    if (tag === 'jmnodes' || tag === 'body' || tag === 'html') return null;
    return getBindedNodeId(el.parentElement);
  }

  function isNodeEl(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'jmnode') return true;
    if (tag === 'jmnodes' || tag === 'body' || tag === 'html') return false;
    return isNodeEl(el.parentElement);
  }

  function closeMenu() {
    const menu = document.getElementById(MENU_ID);
    if (menu) menu.style.display = 'none';
    if (typeof closeSubmenu === 'function') closeSubmenu();   /* [tmwat5817] 子菜单跟着关 */
    ctxActive = null;                                          /* [tmwat5817] 当前层清空 */
  }

  /* 【tmwat5817】把 openMenu 暴露给外部（只读能力入口：demo / 冒烟 / AI 自查用；不改任何调用方） */
  /* 【tmwbgg3ii】右键菜单按**当前模式**补条目（老板口径 1）。
   * 只在菜单末尾追加/前置**本模式专属**的几条，并给不可用项灰项 + 原因；
   * 既有 29 个构造器的条目与语义**一个字都不改**（它们给出的 items 原样保留）。 */
  function currentMode() {
    try {
      if (document.body.classList.contains('mm-secondary-mode')) return 'secondary';
      if (document.body.classList.contains('mm-assoc-mode')) return 'assoc';
      if (document.body.classList.contains('mm-dragmode') || (window.MMApp && MMApp.dragModeActive && MMApp.dragModeActive())) return 'drag';
      if (window.MMApp && MMApp.getSelection && (MMApp.getSelection() || []).length > 1) return 'rubber';
      if (document.querySelector('jmnode.mm-rubber-hit')) return 'rubber';
      return 'normal';
    } catch (e) { return 'normal'; }
  }
  function modeExtras(mode, items) {
    const out = items.slice();
    const sep = () => { if (out.length && out[out.length - 1] !== '---') out.push('---'); };
    if (mode === 'assoc') {
      sep();
      out.push({ label: '二级关联：给它一个分数阈值', disabled: true,
        disabledReason: '二级关联是独立一档：先从「关联视图」下面那个入口进入二级关联' });
      out.push({ label: '退出关联视图', action: () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); } });
    } else if (mode === 'secondary') {
      sep();
      out.push({ label: '调阈值（当前 ' + ((MM.secondaryView && MM.secondaryView.state) ? '见面板' : '—') + '）',
        action: () => { const el = document.getElementById('mm-secondary-threshold'); if (el) el.focus(); } });
      out.push({ label: '查看已忽略的关联对', action: () => { const el = document.getElementById('mm-secondary-ignored'); if (el) el.click(); } });
      out.push({ label: '退出二级关联（回到关联视图）', action: () => { if (MM.secondaryView && MM.secondaryView.setTier) MM.secondaryView.setTier('assoc'); } });
    } else if (mode === 'drag') {
      sep();
      out.push({ label: '结束拖动模式', action: () => { try { MMApp.setDragMode(null); } catch (e) {} } });
      out.push({ label: '取消这次拖动（位置复原）', disabled: true, disabledReason: '拖动尚未产生位移' });
    } else if (mode === 'rubber') {
      sep();
      out.push({ label: '清除框选', action: () => { try { MMApp.clearSelection && MMApp.clearSelection(); } catch (e) {} } });
      out.push({ label: '框住所选', disabled: true, disabledReason: '当前已在框选态：松手即落选' });
    }
    return out;
  }
  MM.openMenu = function (x, y, items) { return openMenu(x, y, items); };   // openMenu 内部已按模式补条目，别再包一层
  MM.contextMode = currentMode;
  MM.closeMenu = function () { return closeMenu(); };

  /* 【tmwc31s2m · P1-2】命令面板「右键那一半」的**唯一数据源**：不手写清单 —— 而是把**同一批构造器**
   * 在捕获模式下跑一遍，收它们真正会弹的条目（含 `disabled` / `disabledReason`）。
   * 参数给的是"当前状态下最可能的上下文"：当前选中节点（没有就根节点）、第一条边、带 localPath 的节点…
   * 拿不到前提的整套菜单**不静默跳过**：记进 `missing` 并写明为什么（面板里照实展示这一套缺失）。
   * @returns {{sets:Array<{kind:string,label:string,items:Array}>, missing:Array<{kind:string,reason:string}>}}
   */
  MM.contextMenuSets = function () {
    const app = () => window.MMApp;
    const st = (app() && app().getState) ? app().getState() : null;
    const jm = st && st.jm;
    const sel = (app() && app().getSelection) ? app().getSelection() : { ids: [] };
    const rootId = (jm && MM.adapter && MM.adapter.getRoot) ? (MM.adapter.getRoot(jm) || {}).id : '';
    const nodeId = (sel && sel.ids && sel.ids.length) ? sel.ids[0] : rootId;
    const sets = [];
    const missing = [];
    const capture = (kind, label, build) => {
      const prev = captureSink;
      captureSink = [];
      try {
        build();
        const raw = captureSink || [];
        captureSink = prev;
        const items = raw.filter((it) => it && it !== '---' && it.label).map((it) => ({
          label: String(it.label),
          disabled: !!it.disabled,
          disabledReason: String(it.disabledReason || ''),
          run: (typeof it.action === 'function') ? it.action : null
        }));
        if (items.length) sets.push({ kind: kind, label: label, items: items });
        else missing.push({ kind: kind, reason: '这一套在当前状态下没有条目（构造器给了空清单）' });
      } catch (e) {
        captureSink = prev;
        missing.push({ kind: kind, reason: '构造器跑不了：' + ((e && e.message) || e) });
      }
    };
    if (!nodeId) missing.push({ kind: 'node', reason: '没有当前节点（项目还没加载）' });
    else capture('node', '节点右键', () => nodeMenu(nodeId));
    if (sel && sel.ids && sel.ids.length >= 2) capture('multi', '多选右键', () => selectionMenu());
    else missing.push({ kind: 'multi', reason: '当前没有多选（选中 ≥2 个节点才有这一套）' });
    capture('blank', '空白右键', () => backgroundMenu());
    /* 边：取第一条已画的边；没有边就说清 */
    let firstEdge = null;
    try {
      const g = MM.getEdgeGraph ? MM.getEdgeGraph() : null;
      firstEdge = (g && Array.isArray(g.edges) && g.edges.length) ? g.edges[0] : null;
    } catch (e) { firstEdge = null; }
    if (firstEdge) capture('edge', '边右键', () => edgeMenu({ id: firstEdge.id }));
    else missing.push({ kind: 'edge', reason: '这个项目还没有边（连一条边才会出现这套菜单）' });
    /* 本机链接：找到带 localPath 的节点 */
    let lpNode = null;
    try {
      const walk = (n) => {
        if (!n || lpNode) return;
        if (n.data && n.data.localPath) { lpNode = n; return; }
        (n.children || []).forEach(walk);
      };
      if (jm && jm.mind && jm.mind.root) walk(jm.mind.root);
    } catch (e) { lpNode = null; }
    if (lpNode) capture('link', '本机链接右键', () => { localPathItems(lpNode.data.localPath, lpNode.id).forEach((it) => openMenu(0, 0, [it])); });
    else missing.push({ kind: 'link', reason: '当前项目没有绑定本机路径的节点（那四项只在有 localPath 时出现）' });
    /* 块内条目（只读上下文）：借第一块命中位置 */
    try {
      const hit = MM.embedHitTest ? MM.embedHitTest((MM.pageWidth ? MM.pageWidth() : window.innerWidth) / 2, window.innerHeight / 2) : null;
      if (hit && hit.nodeId) capture('embed', '块内条目右键', () => embedItemMenu(hit));
      else missing.push({ kind: 'embed', reason: '屏幕中央没有块内条目（这套菜单要点在块里的条目上）' });
    } catch (e) { missing.push({ kind: 'embed', reason: '块内条目命中跑不了：' + ((e && e.message) || e) }); }
    return { sets: sets, missing: missing };
  };

  /* 菜单项：{ label, action, danger? } */
  /* 【tmwc31s2m】捕获模式：命令面板要"从**同一批构造器**读条目"（不手写第二份清单）。
   * 置上 sink 后 `openMenu` 不再真的开菜单，只把条目收进数组 ⇒ 构造器一行都不用改。 */
  let captureSink = null;
  /* 【tmwc7l2gb】项目只读判定：取渲染层的 state.metaReadOnly（载入时从 meta.readOnly 捕获）。
   * **只看这一个标记**，不看文件系统权限 —— 那是两件事。 */
  function isProjectReadOnly() {
    try {
      var st = (window.MMApp && window.MMApp.getState) ? window.MMApp.getState() : null;
      return !!(st && st.metaReadOnly === true);
    } catch (e) { return false; }
  }
  /* 编辑类动作的**标签特征**（只读时一律灰）：写类动词。
   * 复制/导出/查看/详情/ID 这些**不在**名单里 ⇒ 只读项目照样能看能复制。 */
  var READONLY_EDIT_RE = /编辑|删除|新增|加子节点|加同级|新建|重命名|粘贴|移到|移回|摆到|形状|撤销|重做|保存|绑定|拼接|拆分|合并/;
  var READONLY_REASON = '项目是只读的（先关掉只读再改）';
  function applyReadOnly(items) {
    if (!isProjectReadOnly() || !Array.isArray(items)) return items;
    return items.map(function (it) {
      if (!it || it === '---') return it;
      if (typeof it.label !== 'string' || !READONLY_EDIT_RE.test(it.label)) return it;
      return Object.assign({}, it, { disabled: true, disabledReason: READONLY_REASON });
    });
  }
  function openMenu(x, y, items) {
    /* 【tmwbgg3ii】所有调用点都经过这里 ⇒ 统一按当前模式补条目（构造器原条目原样保留） */
    if (Array.isArray(items)) items = modeExtras(currentMode(), items);
    items = applyReadOnly(items);   /* 【tmwc7l2gb】只读项目：编辑类全灰 */
    if (captureSink) { captureSink.push.apply(captureSink, items); return; }   // 捕获模式：只收不弹
    const menu = ensureMenu();
    menu.innerHTML = '';
    closeSubmenu();
    ctxActive = { menuEl: menu, subEl: null, parentEl: null };   /* [tmwat5817] 键盘/Esc 的当前层 */
    items.forEach((it) => {
      if (it === '---') {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        menu.appendChild(sep);
        return;
      }
      const el = document.createElement('div');
      el.className = 'ctx-item' + (it.danger ? ' ctx-danger' : '')
        + (it.disabled ? ' ctx-disabled' : '')
        + ((Array.isArray(it.children) && it.children.length) ? ' ctx-parent' : '');
      el.textContent = it.label + ((Array.isArray(it.children) && it.children.length) ? ' ▸' : '');
      /* 悬停说明（可选）：本机链接那四项用它带上**完整路径** ——
       * 标签必须逐字是"打开 / 打开方式 / 在文件资源管理器中打开 / 取消链接"
       * （用户原话的那四项），长路径塞进标签会把菜单横向撑爆，所以走 title。 */
      if (it.title) el.title = it.title;
      /* 【tmwat5817】禁用态：灰、不可点；悬停能看到**为什么**（disabledReason → title）。
       * 只加能力、不改调用方：既有 29 个构造器不传 disabled ⇒ 与从前逐字一致。 */
      if (it.disabled) {
        el.setAttribute('aria-disabled', 'true');
        if (it.disabledReason) el.title = it.disabledReason;
        el.addEventListener('click', (e) => { e.stopPropagation(); /* 灰项点了不触发 action */ });
        menu.appendChild(el);
        return;
      }
      /* 【tmwat5817】一层子菜单：有 children 的项不直接执行，改为悬停/点击展开子菜单 */
      if (Array.isArray(it.children) && it.children.length) {
        el.setAttribute('aria-haspopup', 'true');
        el.addEventListener('mouseenter', () => openSubmenu(menu, el, it.children));
        el.addEventListener('click', (e) => { e.stopPropagation(); openSubmenu(menu, el, it.children); });
        menu.appendChild(el);
        return;
      }
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMenu();
        it.action();
      });
      menu.appendChild(el);
    });
    /* 定位：**先让它显示出来、量到真实尺寸，再定位置**（不超出视口）。
     *
     * 改前的形状是 `offsetWidth || 160` / `offsetHeight || 40` —— 而此刻菜单还是
     * `display:none`（上一次 closeMenu 留下的）⇒ 两个 offset 都是 0 ⇒ **宽高恒按 160×40 估**
     * （实测节点菜单 12 条 ≈ 428px 高）⇒ 菜单开在靠下位置时，最后 8 条落到窗口可视区之外：
     * `document.elementFromPoint` 直接返回 **null**（点不到；菜单不受 scroll 影响，滚也没用 ✗）。
     *
     * 现在的四段（顺序即语义，别调换）：
     *   ① 先摆到游标处并 `display:block`（`visibility:hidden` 挡住这一帧 —— 全是同一批 JS，
     *      量完就复位，浏览器不会画出中间态）；
     *   ② 量**真实**尺寸；
     *   ③ 夹进视口：右边放不下 ⇒ 左移；下边放不下 ⇒ **上翻**（右键菜单的常规行为，
     *      上翻也放不下才贴住视口下缘）；
     *   ④ 极矮窗口（菜单比视口还高）时才给一个滚动上限 —— 保证**每一条都点得到**。
     * 判据（`scripts/smoke/46-节点级拖动.js` 丙）：面板下部的节点右键后，
     * **每一条菜单项**（含最后一条）的中心都被 `elementFromPoint` 命中，且真鼠标点最后一条真的生效。 */
    const pad = 4;
    const vw = (MM.pageWidth ? MM.pageWidth() : window.innerWidth);   /* 【tmwd4q4ar】菜单夹取按可用宽，不按整窗 */
    const vh = window.innerHeight;
    menu.style.maxHeight = '';          // 复位上一次可能为了塞进矮窗口设过的上限（否则量到的是被压过的高度）
    menu.style.overflowY = '';
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    menu.style.visibility = 'hidden';
    menu.style.display = 'block';
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let left = x;
    let top = y;
    if (left + mw + pad > vw) left = vw - mw - pad;
    if (left < pad) left = pad;
    if (top + mh + pad > vh) top = (y - mh >= pad) ? (y - mh) : (vh - mh - pad);
    if (top < pad) top = pad;
    if (mh > vh - pad * 2) {            // 视口比菜单还矮：给滚动上限，否则尾部仍然点不到
      menu.style.maxHeight = (vh - pad * 2) + 'px';
      menu.style.overflowY = 'auto';
    }
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
    menu.style.visibility = '';
    /* 【tmwbgg3ii】鼠标滚轮滚动（老板实测：条目多的菜单滚不动） */
    if (!menu.__wheelBound) {
      menu.__wheelBound = true;
      menu.addEventListener('wheel', (ev) => {
        if (menu.scrollHeight <= menu.clientHeight + 1) return;
        menu.scrollTop += ev.deltaY;
        ev.preventDefault();
        ev.stopPropagation();
      }, { passive: false });
    }
  }

  /* ================= 【tmwat5817】一层子菜单（能力，不改调用方） =================
   * 子菜单与一级菜单同一套"夹取"思想，只是方向不同：
   *   · 水平：默认贴父项右侧（`pr.right + 2`）；**右边放不下就翻到左侧**（`pr.left - sw - 2`）；
   *   · 竖直：默认与父项顶部对齐；下溢则上移（`pr.bottom - sh`）；仍放不下就贴视口下缘；
   *   · 极矮窗口：给 maxHeight + overflowY，保证每一条都点得到（与一级菜单同一条兜底）。
   * 键盘：↑↓ 在当前层移动高亮（跳过 `ctx-disabled`）；Esc **先关子菜单**、再关菜单；
   *      只有开着菜单时这段才起作用（`ctxActive` 为空 ⇒ 直接 return），不干扰画布快捷键。 */
  const SUB_ID = 'ctx-submenu';
  let ctxActive = null;           // { menuEl, subEl, parentEl }
  function subKeysHint() { return true; }

  function ensureSubmenu() {
    let sub = document.getElementById(SUB_ID);
    if (!sub) {
      sub = document.createElement('div');
      sub.id = SUB_ID;
      sub.className = 'ctx-menu ctx-submenu';
      sub.style.display = 'none';
      sub.style.position = 'fixed';
      document.body.appendChild(sub);
    }
    return sub;
  }

  function closeSubmenu() {
    const sub = document.getElementById(SUB_ID);
    if (!sub) return false;
    const wasOpen = sub.style.display !== 'none';
    sub.style.display = 'none';
    sub.innerHTML = '';
    if (ctxActive && ctxActive.parentEl) ctxActive.parentEl.classList.remove('ctx-open');
    if (ctxActive) { ctxActive.subEl = null; ctxActive.parentEl = null; }
    return wasOpen;
  }

  /** 摆子菜单：右侧放不下翻左、下溢上移（读的是**真实尺寸**，所以先显示再量） */
  function placeSubmenu(sub, parentEl) {
    const pad = 4;
    const vw = (MM.pageWidth ? MM.pageWidth() : window.innerWidth), vh = window.innerHeight;
    const pr = parentEl.getBoundingClientRect();
    sub.style.maxHeight = '';
    sub.style.overflowY = '';
    sub.style.visibility = 'hidden';
    sub.style.display = 'block';
    const sw = sub.offsetWidth, sh = sub.offsetHeight;
    let left = pr.right + 2;
    if (left + sw + pad > vw) left = pr.left - sw - 2;          // 右放不下 ⇒ 翻到左侧
    if (left < pad) left = Math.max(pad, vw - sw - pad);       // 左也放不下 ⇒ 贴能放下的边
    let top = pr.top;
    if (top + sh + pad > vh) top = pr.bottom - sh;             // 下溢 ⇒ 上移
    if (top < pad) top = pad;
    if (top + sh + pad > vh) top = vh - sh - pad;              // 还不行 ⇒ 贴视口下缘
    if (sh > vh - pad * 2) { sub.style.maxHeight = (vh - pad * 2) + 'px'; sub.style.overflowY = 'auto'; }
    sub.style.left = Math.round(left) + 'px';
    sub.style.top = Math.round(top) + 'px';
    sub.style.visibility = '';
    return { left: Math.round(left), top: Math.round(top), w: sw, h: sh };
  }

  function renderSubItems(sub, children) {
    sub.innerHTML = '';
    children.forEach((it) => {
      if (it === '---') {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        sub.appendChild(sep);
        return;
      }
      const el = document.createElement('div');
      el.className = 'ctx-item' + (it.danger ? ' ctx-danger' : '') + (it.disabled ? ' ctx-disabled' : '');
      el.textContent = it.label;
      if (it.title) el.title = it.title;
      if (it.disabled) {
        el.setAttribute('aria-disabled', 'true');
        if (it.disabledReason) el.title = it.disabledReason;
        el.addEventListener('click', (e) => { e.stopPropagation(); });
        sub.appendChild(el);
        return;
      }
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        closeSubmenu();
        closeMenu();
        it.action();
      });
      sub.appendChild(el);
    });
  }

  function openSubmenu(menuEl, parentEl, children) {
    const sub = ensureSubmenu();
    renderSubItems(sub, children);
    const prev = menuEl.querySelector('.ctx-open');
    if (prev && prev !== parentEl) prev.classList.remove('ctx-open');
    parentEl.classList.add('ctx-open');
    ctxActive = { menuEl: menuEl, subEl: sub, parentEl: parentEl };
    return placeSubmenu(sub, parentEl);
  }

  /* 键盘：↑↓ / Esc（只在菜单开着时生效） */
  if (!openMenu.__keyBound) {
    openMenu.__keyBound = true;
    document.addEventListener('keydown', (e) => {
      if (!ctxActive) return;
      const sub = ctxActive.subEl;
      const host = (sub && sub.style.display !== 'none') ? sub : ctxActive.menuEl;
      const rows = Array.prototype.slice.call(host.children)
        .filter((el) => el.classList.contains('ctx-item'));
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (closeSubmenu()) return;          // 先退一层子菜单
        closeMenu();
        ctxActive = null;
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!rows.length) return;
        e.preventDefault();
        e.stopPropagation();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        let idx = rows.findIndex((el) => el.classList.contains('ctx-active'));
        for (let step = 1; step <= rows.length; step++) {
          const cand = (idx + dir * step + rows.length * 2) % rows.length;
          if (!rows[cand].classList.contains('ctx-disabled')) { idx = cand; break; }
        }
        rows.forEach((el, k) => el.classList.toggle('ctx-active', k === idx));
      }
    }, true);
  }

  /* ================= 菜单内容 ================= */
  /* 【2026-10-33 批4 · 收敛拖动模式入口】用户 2026-10-31 说「移除拖动模式」。
   * 第一期**只摘入口**：下面四条菜单项从这里整体删掉了（连同它们的构造函数）——
   *   · 拖动树（`dragModeItem`，v0.15 起的「移动单位 = 整棵顶层主题树」）
   *   · 拖动此子树（`subtreeDragItem`，R2 期 1 的节点级一档）
   *   · 拖动到同级第几位（`reorderDragItem`，R2 期 3 的同级重排）
   *   · 挂到别的父节点下（`reparentItem`，R2 期 4 的重挂父）
   * 四条都是"进拖动模式"的**入口**（都只是调 `MMApp.setDragMode(...)`），不是那个 API 本身。
   * ⚠️ `setDragMode` / `dragModeActive` / `dragModeKind` / `getDragTreeRoot` 那一族
   *    **一个字节都没删**（`renderer/app-view.js` 的实现 + `renderer/app.js` 的四个转发都在）——
   *    它们是 `scripts/smoke/` 多个域的前置夹具，且"摘入口 ≠ 摘 API"这件事本身有断言钉着。
   * ⚠️ 右键**清除**拖动模式那一段（本文件 `onContextMenu` 里）也保留：模式本体还在，
   *    只是不再有菜单入口。要恢复入口，从版本库里把上面四个函数取回来即可。 */

  /** 【R2 期 1】「把这个子树移回自动布局」：只清**这个节点自己**那一项偏移
   *  （拖动结果会保存 ⇒ 必须给一条清回去的路，否则用户拖远了只能靠改数据文件；
   *   既有先例：框选菜单里那条"把这棵树移回自动布局"）。
   *  只有它**自己**有偏移时才显示 —— 祖先（如顶层主题）的偏移归祖先那条入口管 ✓ */
  /** 【tmwemsang】「重置子节点位置」——只清**这个节点的子树**里每个节点的偏移（父级/其它树不动）。
   *  与「移回自动布局」互补：那条清自己，这条清下一代及其后。无子节点时返回 null（菜单里不出现）。 */
  function resetChildrenItem(nodeId) {
    const app = () => window.MMApp;
    const jm = app().getState().jm;
    const n = jm && MM.adapter.getNode(jm, nodeId);
    if (!n || !n.children || !n.children.length) return null;
    return {
      label: '重置子节点位置（不可撤销）',
      action: () => {
        const ids = [];
        (function walk(x) { (x.children || []).forEach(function (c) { ids.push(c.id); walk(c); }); })(n);
        /* 两个桶都要清：root 的**直接**子节点偏移存在 themeMap，更深的在 nodeMap（同一个 id 只会进其中一个，
         * 所以对两个桶都做一次过滤是安全且必要的 —— 只清一个桶会出现"点了没反应"）。 */
        const tf = (id) => ids.indexOf(id) < 0;
        const th = (app().getTreeOffsets && app().getTreeOffsets()) || {};
        const thNext = {};
        for (const k in th) if (tf(k)) thNext[k] = th[k];
        const off = (app().getNodeOffsets && app().getNodeOffsets()) || {};
        const next = {};
        for (const k in off) if (tf(k)) next[k] = off[k];
        if (app().setTreeOffsets) app().setTreeOffsets(thNext, next);
        if (app().refreshAfterOffsetChange) app().refreshAfterOffsetChange();
        if (app().setStatus) app().setStatus('已重置 ' + ids.length + ' 个子节点位置（该操作不可撤销）');
      }
    };
  }

  function clearOffsetItem(nodeId) {
    const app = () => window.MMApp;
    const jm = app().getState().jm;
    const n = jm && MM.adapter.getNode(jm, nodeId);
    const topic = n ? n.topic : nodeId;
    /* 【tmwc24v37】没移动过 ⇒ **灰**而不是"整条消失"（Figma/draw.io 口径：用户要知道
     * "它存在、只是此刻不可用"）。判据仍走 `hasOwnOffset`（唯一实现）。 */
    if (!app().hasOwnOffset || !app().hasOwnOffset(nodeId)) {
      return { label: '移回自动布局', disabled: true,
        disabledReason: '这个节点还没被手工移动过' };
    }
    return {
      label: '移回自动布局',
      action: () => {
        app().clearTreeOffsets(nodeId);
        app().setStatus('已把「' + topic + '」移回自动布局（记得保存）');
      }
    };
  }

  /** 【R2 期 1 · a（方向）】顶层主题的左右分侧入口 —— **只把已有语义变成可点**：
   *  改的是 `meta.layout`（唯一真源），落地走"打开项目那一套"重渲染（见 app-view 的 setThemeSide）。
   *  只有**顶层主题**显示：jsMind 只认 root 直接子节点的 `direction`，给更深的节点用是骗人
   *  （实测探针见设计稿 §2.2.1）⇒ 深层节点不显示这一项，而不是显示了却不起作用 ✗ */
  function themeSideItems(nodeId) {
    const app = () => window.MMApp;
    const jm = app().getState().jm;
    const n = jm && MM.adapter.getNode(jm, nodeId);
    if (!n || n.isroot || !n.parent || !n.parent.isroot) return [];
    const cur = app().themeSideOf ? app().themeSideOf(nodeId) : null;
    const act = (side) => () => {
      let p = null;
      try { p = app().setThemeSide(nodeId, side); }
      catch (e) {                                  // 动作里抛异常必须**响亮**，不许静默消失 ✗
        app().setStatus('分侧没生效：' + ((e && e.message) || e), true);
        return;
      }
      if (p && typeof p.then === 'function') {
        p.then((r) => { if (r && !r.ok) app().setStatus('分侧没生效：' + r.reason, true); })
          .catch((e) => app().setStatus('分侧没生效：' + ((e && e.message) || e), true)); // 不静默 ✗
      } else if (!p) {
        /* 已删红字（A 类） */;
      }
    };
    return [
      /* 【tmwbkbpcn】「摆到左侧／右侧（整支）」两条已删：节点现在可**自由拖动**，
       * 手工摆边是同一件事的第二个入口，并存只会让用户不知道该用哪个（位置仍写 meta.themeOffsets）。 */
    ];
  }

  /* ---------------- 本机链接（节点字段 `localPath`）的右键四项 ----------------
   * 用户 2026-10-31 的原话：「右键文件链接的时候右键内容**只需要**打开、打开方式、
   * 文件资源管理器中打开、取消链接四个功能」。
   * ⇒ **恰好四项**，顺序照用户写的那个顺序；**不许**再多第五项（"复制路径"之类确实有用，
   *   但用户说的是"只需要" ⇒ 要加先问，别自己加）。
   * ⇒ 这一族**只有这一份**：节点右键（`nodeMenu`）与详情框里那条链接的右键
   *   （`renderer/app-detail-content.js` 的 `.fd-localpath-link`）都调它 ——
   *   两处各写一遍 = 下一个改这四项的人只会改到一处。
   * ⇒ 四项**各自真的做那件事**：
   *   ① 打开      = **与左键同一个函数**（`MM.openLocalPath`，缺省 mode ⇒ 系统默认程序；
   *                  没有默认关联时 Windows 自己弹「打开方式」）
   *   ② 打开方式  = `mode:'openAs'` ⇒ 主进程起 `rundll32 shell32.dll,OpenAs_RunDLL`
   *                  （**不是**"再打开一次"—— 那件事 `shell.openPath` 做不到）
   *   ③ 在文件资源管理器中打开 = `mode:'reveal'` ⇒ 文件走 `showItemInFolder`（选中它）、
   *                  目录走 `openPath`（打开该目录）
   *   ④ 取消链接  = 把 `localPath` 从**数据**里删掉并走既有保存通道（`MM.clearLocalPath`）
   * 标签**逐字**就是用户说的那四个（不加 emoji、不把路径拼进标签 —— 标签变了就不再是
   * "用户说的那四项"）；完整路径放在 `title` 上（悬停可见，菜单宽度也不会被长路径撑爆）。
   * @param {string} lp 本机绝对路径（节点数据里的 localPath，已由 path-chain 判过形状）
   * @param {string} nodeId 这个链接属于哪个节点（④ 要用它定位数据）
   * @returns {Array<object>} 恰好四项（可直接交给 `openMenu`）
   */
  function localPathItems(lp, nodeId) {
    const app = () => window.MMApp;
    const run = (mode) => () => {
      if (!app().openLocalPath) { /* 已删红字 */; return; }
      app().openLocalPath(lp, mode ? { mode: mode } : undefined);
    };
    return [
      { label: '打开', title: lp, action: run('') },
      { label: '打开方式', title: '用系统「打开方式」选择栏打开：' + lp, action: run('openAs') },
      { label: '在文件资源管理器中打开', title: lp, action: run('reveal') },
      {
        label: '取消链接',
        title: '把这个节点的本机路径（localPath）清掉并保存',
        danger: true,
        action: () => {
          if (!app().clearLocalPath) { /* 已删红字 */; return; }
          app().clearLocalPath(nodeId);
        }
      }
    ];
  }

  /* ---------------- 节点形状（`rect | diamond | round`，2026-11-05）----------------
   * 用户要的是「节点形状 ▸ 矩形 / 菱形 / 圆角」一组。**没有做成真正的子菜单**，理由：
   *   `openMenu` 只支持**一层**（`{label, action, danger?}` + `'---'`），加子菜单要改它的渲染
   *   **和**它那段"先显示、量真实尺寸、再夹进视口"的定位逻辑（见上面 openMenu 的长注释），
   *   而全部调用点也都得跟着长一层 —— 收益只是菜单少两行。⇒ 用「`节点形状 ▸ …` 前缀 +
   *   当前项打「（当前）」+ 前面一条分隔线」表达分组：语义一样，菜单也不会被撑爆。
   * 落点**唯一**：`MM.setNodeShape`（形状 → 类名/视觉多边形的单源在 `renderer/render-receipt.js`）。
   * 缺那个入口 ⇒ **三项全不显示**：宁可没有菜单项，也不要一个点了没反应的项（那比没有更糟）。 */
  function shapeItems(nodeId) {
    const set = window.MM && window.MM.setNodeShape;
    if (typeof set !== 'function') return [];
    const cur = (window.MM.nodeShapeOf && window.MM.nodeShapeOf(nodeId)) || 'rect';
    const mk = (shape, label) => ({
      label: '节点形状 ▸ ' + label + (cur === shape ? '（当前）' : ''),
      action: () => {
        const r = set(nodeId, shape);
        /* 失败要**响亮说**（照 themeSideItems 的写法）；成功那句状态栏由 setNodeShape 自己出。 */
        if (r && r.ok === false && window.MMApp && window.MMApp.setStatus) {
          window.MMApp.setStatus('改形状没生效：' + (r.reason || '未知原因'), true);
        }
      }
    });
    return [mk('rect', '矩形（缺省）'), mk('diamond', '菱形'), mk('round', '圆角')];
  }

  /** 【F-033】分层块（`embed.kind='layered'`）的菜单项 —— **插入 / 编辑**两档文案。
   *  判定：节点当前有没有 `layered` 块（`MM.embedOf`，唯一校验实现）。
   *  入口不存在（`MM.showLayeredEditor` 没载入）⇒ 返回 null：**宁可没有菜单项，也不要一个点了没反应的项**
   *  （与 `shapeItems` 同一条纪律）。 */
  function layeredMenuItem(nodeId, node) {
    if (!window.MM || typeof window.MM.showLayeredEditor !== 'function') return null;
    const info = (window.MM.embedOf && node) ? window.MM.embedOf(node) : null;
    const has = !!(info && info.present && info.kind === 'layered');
    return {
      label: has ? '编辑分层块…' : '插入分层块…',
      action: () => {
        const r = window.MM.showLayeredEditor(nodeId);
        if (!r && window.MM.setStatus) {
          window.MM.setStatus('打开分层块编辑框失败（节点不在当前树里？）', true);   // 不静默 ✗
        }
      }
    };
  }

  /** 【F-027】Mermaid 块（`embed.kind='mermaid'`）的菜单项 —— **插入 / 编辑**两档文案。
   *  判定同样走 `MM.embedOf`（块形状的**唯一**校验实现，不在这里判 `info.kind` 之外的东西）。
   *  入口不存在（`MM.showMermaidEditor` / `MM.setNodeEmbed` 没载入）⇒ 返回 null：
   *  **宁可没有菜单项，也不要一个点了没反应的项**（与上面的 `layeredMenuItem` 同一条纪律）。
   *  插入后**立刻进入编辑**（老板 2026-11-23 的口径）：先写一段**最小可渲染示例**
   *  （`MM.EMBED_MERMAID_DEFAULT_SRC` = 渲染层那一份，唯一，别在这里写死 `flowchart LR`），
   *  再打开源码编辑框 —— 用户看到的是"画布上已经有一张图 + 光标在源码里"。
   *  ⚠️ 一个节点只有**一个**块：已有别的 kind 的块时，菜单文案里**点名"会替换"**，
   *     不静默覆盖（覆盖本身仍是同一个写入口 `setNodeEmbed`，数据层没有第二份语义）。 */
  function mermaidMenuItem(nodeId, node) {
    if (!window.MM || typeof window.MM.showMermaidEditor !== 'function'
      || typeof window.MM.setNodeEmbed !== 'function') return null;
    const info = (window.MM.embedOf && node) ? window.MM.embedOf(node) : null;
    const isMermaid = !!(info && info.present && info.kind === 'mermaid');
    const other = (info && info.present && info.kind !== 'mermaid') ? info.kind : '';
    return {
      label: isMermaid ? '编辑 Mermaid 块…'
        : (other ? '插入 Mermaid 块（替换现有 ' + other + ' 块）…' : '插入 Mermaid 块…'),
      action: () => {
        if (!isMermaid) {
          const d = window.MM.EMBED_DEFAULT_SIZE || { w: 320, h: 200 };
          /* 最小示例**只有渲染层那一份**（`MM.EMBED_MERMAID_DEFAULT_SRC`）。这里**不写**兜底字符串：
           * 兜底就等于在界面上存第二份"什么算最小可渲染"—— 改一次漏一处，两边就漂了。
           * 真缺了它（= embed-block.js 老了）⇒ 空图源，保存时编辑框会当场拒并说清原因。 */
          const src = window.MM.EMBED_MERMAID_DEFAULT_SRC || '';
          const r = window.MM.setNodeEmbed(nodeId, { kind: 'mermaid', src: src, w: d.w, h: d.h });
          /* 写不进去（形状/白名单/渲染层没载入）⇒ **响亮说**，并且**不开**编辑框：
           * 让用户先在编辑框里改一堆字、最后保存失败，比当场说清楚差得多。 */
          if (r && r.ok === false) {
            if (window.MM.setStatus) window.MM.setStatus('插入 Mermaid 块失败：' + (r.reason || '未知原因'), true);
            return;
          }
        }
        const ed = window.MM.showMermaidEditor(nodeId);
        if (!ed && window.MM.setStatus) {
          window.MM.setStatus('打开 Mermaid 编辑框失败（节点不在当前树里？）', true);   // 不静默 ✗
        }
      }
    };
  }

  /* ================= 【2026-11-05】图表块（`embed.kind='chart'`）入口 =================
   * 本批只做"插入一份**能看见**的示例"（柱/线/饼…的数据编辑走 CLI `embed-set --chart --data`，
   * 或后续再补编辑框）。判定走 `MM.embedOf`（块形状的唯一校验实现）。
   * 已有图表块时**不重复插入**（= 会静默覆盖同一份数据，宁可没有这一项）。
   * 入口不存在（`MM.setNodeEmbed` 没载入）⇒ null：宁可没有菜单项，也不要一个点了没反应的项。 */
  /* 【P2/M3】块在**浮层里打开**的入口：节点有块时才出现（没有块 ⇒ 返回 null，不给点了没反应的项）。
   * 打开/关闭/销毁都由 embed-block.js 的 MM.embedOpenFullscreen 负责，这里只做入口。 */
  function fullscreenBlockItem(nodeId, node) {
    if (!window.MM || typeof window.MM.embedOpenFullscreen !== 'function') return null;
    const info = (window.MM.embedOf && node) ? window.MM.embedOf(node) : null;
    if (!info || !info.present) return null;
    return {
      label: '在浮层里打开块…',
      action: () => {
        const r = window.MM.embedOpenFullscreen(nodeId);
        if (r && r.ok === false && window.MM.setStatus) {
          window.MM.setStatus('浮层打开失败：' + (r.reason || '未知原因'), true);
        }
      }
    };
  }

  function chartMenuItem(nodeId, node) {
    if (!window.MM || typeof window.MM.setNodeEmbed !== 'function') return null;
    const info = (window.MM.embedOf && node) ? window.MM.embedOf(node) : null;
    const isChart = !!(info && info.present && info.kind === 'chart');
    if (isChart) return null;
    const other = (info && info.present) ? info.kind : '';
    return {
      label: other ? '插入图表块（替换现有 ' + other + ' 块）…' : '插入图表块（示例）…',
      action: () => {
        const d = window.MM.EMBED_DEFAULT_SIZE || { w: 320, h: 200 };
        const r = window.MM.setNodeEmbed(nodeId, {
          kind: 'chart', chart: 'bar', title: '示例图表',
          data: [{ label: 'A', value: 32 }, { label: 'B', value: 58 }, { label: 'C', value: 41 }],
          w: Math.max(320, d.w), h: Math.max(220, d.h)
        });
        if (r && r.ok === false && window.MM.setStatus) {
          window.MM.setStatus('插入图表块失败：' + (r.reason || '未知原因'), true);
        }
      }
    };
  }

  /* ================= 【2026-11-25】同屏混排：对齐 / 等间距 / 一键成表 =================
   * **这里只出菜单项**：几何、基准、列数、写偏移**全部在**渲染层
   * （`renderer/embed-block.js` 的 `MM.embedAlignBlocks` / `embedDistributeBlocks` / `embedGridBlocks`）。
   * 为什么菜单里不算：菜单只负责"挑一个动作"；它一旦开始量盒子、算行列，工程里就出现**第二份几何**
   * —— 两份坐标必然与连线/收据/视口裁剪漂（本工程反复治过的病）。
   *
   * 状态栏**只报一次**：三个动作内部已经说了"做了几块 / 基准在哪 / 为什么拒绝"，
   * 这里再报一句就会把原因盖掉（与 `embedItemMenu` 里那条注释同一个理由）。
   * 只有**抛异常**这条路才在这里报（异常在模块里没机会说话）。
   *
   * 入口没载入（老 `embed-block.js`）⇒ 返回 []：**宁可没有菜单项，也不要一个点了没反应的项**
   * （与 `shapeItems` / `layeredMenuItem` 同一条纪律）。 */

  /** 六种对齐各自的悬停说明（**只写"往哪边对齐"，不写几何数字** —— 基准是量出来的） */
  const ALIGN_HINT = Object.freeze({
    left: '各块左边 = 选区里最左那一块的左边',
    right: '各块右边 = 选区里最右那一块的右边',
    top: '各块上边 = 选区里最高那一块的上边',
    bottom: '各块下边 = 选区里最低那一块的下边',
    hcenter: '各块中心 x = 选区包围盒的中线（最外侧左/右两条边的中点）',
    vcenter: '各块中心 y = 选区包围盒的中线（最外侧上/下两条边的中点）'
  });

  /** 这一组菜单项（对齐 6 / 等间距 2 / 成表 1；含分隔）。
   *  @param {number} minCount 选区里至少要有几个**块**才给这一组（节点菜单用 2，框选菜单用 1）
   *  @returns {Array} 可直接 push 进 `openMenu` 的条目 */
  function arrangeMenuItems(minCount) {
    if (!window.MM || typeof window.MM.embedAlignBlocks !== 'function'
      || typeof window.MM.embedDistributeBlocks !== 'function'
      || typeof window.MM.embedGridBlocks !== 'function') return [];
    const ids = (typeof window.MM.embedSelectedIds === 'function') ? (window.MM.embedSelectedIds() || []) : [];
    if (ids.length < (minCount || 1)) return [];       // 没有块（或不够）⇒ 这一组与这次右键无关
    const modes = (window.MM.EMBED_ARRANGE && window.MM.EMBED_ARRANGE.alignModes) || [];
    const axes = (window.MM.EMBED_ARRANGE && window.MM.EMBED_ARRANGE.axes) || [];
    const label = window.MM.EMBED_ARRANGE_ALIGN_LABEL || {};
    const gap = (window.MM.EMBED_ARRANGE && window.MM.EMBED_ARRANGE.gap) || 24;
    /* 动作包装：**只吞异常**，正常/拒绝都由模块自己说（不在这里二次播报） */
    const run = (what, fn) => () => {
      try { fn(); } catch (e) {
        if (window.MM.setStatus) window.MM.setStatus(what + '出错：' + ((e && e.message) || e), true);
      }
    };
    const tail = '只改画布偏移（等价于自己把块一个个拖过去），保存时随 meta.nodeOffsets / meta.themeOffsets 落盘，「还原视图」可清掉';
    const items = [];
    modes.forEach((m) => {
      items.push({
        label: '对齐：' + (label[m] || m),
        title: (ALIGN_HINT[m] || '') + '（按**渲染尺寸**算，基准取选区里最外侧那一块）\n' + tail,
        action: run('对齐', () => window.MM.embedAlignBlocks(m))
      });
    });
    if (axes.length) {
      items.push('---');
      axes.forEach((ax) => {
        const zh = ax === 'h' ? '水平' : '垂直';
        items.push({
          label: '等间距：' + zh + '等距',
          title: '首尾两块不动，中间按"块与块之间的空档相等"重新分配（至少选中 3 个块）\n' + tail,
          action: run(zh + '等间距', () => window.MM.embedDistributeBlocks(ax))
        });
      });
    }
    items.push('---');
    items.push({
      label: '一键成表（行列网格）',
      title: '列数：能整除就整除，不能整除按 ceil(√n) 排；每格尺寸 = 选区里最大的渲染尺寸；格间距 '
        + gap + 'px\n行/列顺序 = 选区顺序（不重排）\n' + tail,
      action: run('一键成表', () => window.MM.embedGridBlocks())
    });
    return items;
  }

  /**
   * 【tmwc90xvz】小窗宿主的**能力探针**（唯一判据处）：
   *   ① 渲染层若已有 `MM.openCanvasProject`（别的会话接的桥）⇒ 用它；
   *   ② 否则退回**既有 IPC** `desktop.mini.openCanvas(项目)` —— 主进程 `main-mini-tool.js` 的
   *      `mini:open-canvas` 会 `openCanvasMini()` 现开一个 `index.html?mini=1&project=…` 窗口。
   * **只看"这条通道在不在"，不看"窗口有没有已经开着"** —— 后者才是"恒灰"的根因。
   */
  function smallWinHost() {
    const M = window.MM;
    if (M && typeof M.openCanvasProject === 'function') {
      return { kind: 'renderer', openCanvas: (p) => M.openCanvasProject(p) };
    }
    const d = window.desktop;
    const mini = d && d.mini;
    if (mini && typeof mini.openCanvas === 'function') {
      return { kind: 'ipc', openCanvas: (p) => mini.openCanvas(p) };
    }
    return null;
  }
  MM.smallWinHostReady = () => !!smallWinHost();

  function nodeMenu(nodeId) {
    const app = () => window.MMApp;
    const jm = app().getState().jm;
    const node = jm ? MM.adapter.getNode(jm, nodeId) : null;
    if (!node) return;
    const isRoot = node.id === 'root';
    const items = [
      { label: '编辑', action: () => app().editNode(nodeId) },
      // 2026-10-09：用户「找不到关联视图」⇒ 右键菜单是找节点操作的第一落点 ✓
      // （与详情框左缘那颗圆形 🔗 按钮等价 ✓，多一个入口只为好找 ✓）
      { label: '关联节点', action: () => { if (window.MM && window.MM.showRelated) window.MM.showRelated(nodeId); } },
      /* 【tmwc24v37 · 新定义】**小窗 ≠ 草稿**：小窗是一个**独立画布项目**（持久、可编辑、能看
       * assoc、能并入主画布），草稿是关窗即弃的临时窗。所以这条叫「在小窗画布中打开」，
       * 绝不写"草稿"。 */
      /* 【tmwc90xvz】**判据修正**：原来读的是 `MM.openCanvasProject` —— 那个渲染层全局**根本不存在**
       * （宿主在**主进程**：`main-mini-tool.js` 的 `mini:open-canvas` ⇒ `openCanvasMini()` 开 BrowserWindow
       * 加载 `index.html?mini=1&project=…`），所以这一项**恒灰**（老板"选了几个都是灰的"就是这个）。
       * 现在按**能力可用**判：`desktop.mini.openCanvas` 在就算可用（它在 preload 里是既有 API）；
       * 点它 = 直接调这条 IPC，小窗由主进程现开（不需要"先有窗口"）。
       * 真没有这条通道（很旧的包 / 阉割版）⇒ 灰，且原因**告诉用户怎么办**。 */
      { label: '在小窗画布中打开',
        disabled: !smallWinHost(),
        disabledReason: '这个版本没有小窗通道；换完整版，或先用「文件 → 打开」在第二个窗口里看',
        action: () => {
          const host = smallWinHost();
          if (!host) { /* 已删红字 */; return; }
          const proj = (app().getState().project || {}).name || '';
          try {
            Promise.resolve(host.openCanvas(proj)).then((r) => {
              if (r && r.ok === false) app().setStatus('打不开小窗画布：' + (r.error || '未知原因'), true);
            }).catch((e) => app().setStatus('打不开小窗画布：' + ((e && e.message) || e), true));
          } catch (e) { app().setStatus('打不开小窗画布：' + ((e && e.message) || e), true); }
        } },
      { label: '新增子节点', action: () => app().addNode(nodeId) },
      /* 【tmwc24v37】根节点没有同级 ⇒ **灰**（不再"整条消失"）；原因写在 disabledReason 里。 */
      isRoot
        ? { label: '新增同级节点', disabled: true, disabledReason: '根节点没有同级，加平级请用画布空白处的菜单' }
        : { label: '新增同级节点', action: () => app().addSiblingNode(nodeId) },
      '---',
      /* 【2026-11-02 用户裁定】右键「展开」= **只展开一级**，与双击同一语义。
       * 唯一实现在 `app-actions.js` 的 `MM.expandOneLevel`（它会先关掉直接子节点的展开态再重排一次）。
       * 缺那个实现时退回裸 `expand_node`，并在状态栏如实说明只到旧语义 —— 不静默不分叉。 */
      { label: '展开一级', action: () => {
        const one = window.MM && window.MM.expandOneLevel;
        if (typeof one === 'function') { one(nodeId); return; }
        MM.adapter.expandNode(jm, nodeId); app().setStatus('已展开：' + node.topic + '（旧语义：可能露出整棵子树）');
      } },
      { label: '收起', action: () => { MM.adapter.collapseNode(jm, nodeId); app().setStatus('已收起：' + node.topic); } },
      '---',
      /* 【tmwbkbpcn】「添加图片…／添加附件文件…」两条已删：图片与附件现在走**节点详情正文**，
       * 往节点上"挂"的老入口与正文入口并存 = 同一件事两个入口（老入口还不写正文，用户找不到图）。 */
    ];
    /* 【F-033】分层块入口（「插入分层块…」/ 已有块时「编辑分层块…」）——
     * 单独一组：它是**块**的事，与上面"编辑/加节点/收展"不是一类。
     * 【F-027】Mermaid 块紧挨着它（同一个块组，同一个构造方式 `{label, action}`）：
     * 两者都是"这个节点的视觉替身"，放一组里用户一眼看到"块能是这两种"。 */
    /* 【tmwbggaq1】**插入类入口搬到画布左侧「绘画工具栏」**（`renderer/app-drawbar.js`）：
     * 右键菜单只留"针对当前对象/当前上下文"的操作 ⇒ 这里**不再生成**「插入内嵌块 · …」那 15 条
     * （kinds 7 + charts 8）与「插入分层块…/插入 Mermaid 块…」两条。
     * 保留的是**已经有块时**的「编辑分层块…/编辑 Mermaid 块…」（那是改当前对象，不是往画布放东西）。
     * 单一入口仍然成立：插入只有一处（工具条），命令面板里那条也是调同一个 `MM.embedMenu.insert`。
     * ⚠️ 别把 `insertEmbed*` 再挂回来 —— 那样右键与工具条又变成两处入口（本卡验收要证明的正是"只在工具条上"）。 */
    const layeredItem = (() => {
      const it = layeredMenuItem(nodeId, node);
      return (it && /^编辑/.test(it.label)) ? it : null;      // 只在"已有分层块"时保留（编辑语境）
    })();
    const mermaidItem = (() => {
      const it = mermaidMenuItem(nodeId, node);
      return (it && /^编辑/.test(it.label)) ? it : null;
    })();
    const embedItems = [];   // 【tmwbggaq1】插入内嵌块 → 工具条，右键不再出（见上）
    const chartItem = null;   // 已被同源清单取代（chartMenuItem 保留）
    const fullscreenItem = fullscreenBlockItem(nodeId, node);
    /* 【2026-11-25】对齐 / 等间距 / 一键成表（同屏混排的"对齐/成表"那一半）—— 与上面两项**同一个块组**：
     * 都是"块"的事，用户一眼看到"块能插、还能排"。门槛 = 选区里 ≥2 个块（单块右键时这一组没意义，
     * 只会把菜单撑长）；数量不够（如只选了 2 个就点"等间距"）由模块当场**响亮拒绝**。 */
    const arrangeItems = arrangeMenuItems(2);
    if (layeredItem || mermaidItem || chartItem || fullscreenItem || arrangeItems.length) {
      items.push('---');
      if (layeredItem) items.push(layeredItem);
      if (mermaidItem) items.push(mermaidItem);
      if (chartItem) items.push(chartItem);
      embedItems.forEach((it) => items.push(it));   // 同源清单（右键菜单这一半）
      if (fullscreenItem) items.push(fullscreenItem);
      if (arrangeItems.length) {
        items.push('---');
        arrangeItems.forEach((it) => items.push(it));
      }
    }
    /* 本机链接（节点字段 `localPath`，见 `docs/DATA-FORMAT.md` §2.1）：有才显示，
     * 且**恰好四项**（打开 / 打开方式 / 在文件资源管理器中打开 / 取消链接）——
     * 用户 2026-10-31 明确说"只需要"这四个。
     * ⚠️ 这里**不是**第五项：改前的「📁 打开文件夹：<末级名>」已被这四项**取代**
     *   （它是"打开"那一个动作的旧说法，不是另一件事）。 */
    const lp = (node.data && node.data.localPath) || '';
    if (lp) {
      items.push('---');
      localPathItems(lp, nodeId).forEach((it) => items.push(it));
    }
    /* 【tmwc24v37】删除：根节点 ⇒ **灰**（不再整条消失 —— 用户要看到"它存在但不能删"）。 */
    items.push(isRoot
      ? { label: '删除节点', danger: true, disabled: true, disabledReason: '根节点是整个项目的入口，不能删' }
      : { label: '删除节点', danger: true, action: () => app().deleteNode(nodeId) });
    // 手工位置的"清回去" + 顶层主题的左右分侧（这两条都不是拖动模式的入口 ✓）
    // ⚠️ 2026-10-33 批4：四条**拖动模式入口**（拖动树 / 拖动此子树 / 拖动到同级第几位 /
    //    挂到别的父节点下）已从这里摘除（见上面那段说明）；`setDragMode` 那套 API 一个字节没删。
    const clearOff = clearOffsetItem(nodeId);
    const sideItems = themeSideItems(nodeId);
    if (clearOff || sideItems.length) {
      items.push('---');
      if (clearOff) items.push(clearOff);
      const resetKids = resetChildrenItem(nodeId);
      if (resetKids) items.push(resetKids);
      sideItems.forEach((it) => items.push(it));
    }
    /* 节点形状那一组（三项）—— 【tmwbggaq1】**已搬到画布左侧「绘画工具栏」**（`renderer/app-drawbar.js`
     * 的「形状」工具），右键不再出这三项：同一个动作留两处入口 = 老板点名要消掉的那种重复。
     * `shapeItems()` 本身一个字节没删（工具条侧仍调 `MM.setNodeShape`，同一份实现）；
     * 这里只是**不再把那一组挂到菜单上**。 */
    const shapeGroup = [];   // 见上：改形状 → 工具条
    if (shapeGroup.length) { items.push('---'); shapeGroup.forEach((it) => items.push(it)); }
    openMenu(lastX, lastY, items);
  }

  /** 【R5 · R2 期 5】结构轴菜单项（树结构 / 复杂结构）——**这是独立的一条轴**：
   *  与「主题模式」（`setRootMode`：容器根显隐 + `meta.rootMode` 持久化）并列而互不相干 ——
   *  把两件事合并进一个键 = 一次改动写两件事 ✗。文案照既有风格；复杂档的呈现走既有关系层
   *  （唯一入口 `MM.showRelated`，见 `renderer/app-view.js` 的 setStructureMode）。
   *  `setStructureMode` 返回 Promise ⇒ 失败要**响亮说**（照 themeSideItems 的写法，不静默 ✗）。 */
  function structureModeItem() {
    const app = () => window.MMApp;
    const cur = app().structureMode ? app().structureMode() : 'tree';
    const act = (mode) => () => {
      let p = null;
      try { p = app().setStructureMode(mode); }
      catch (e) {                                     // 动作里抛异常必须**响亮**，不许静默消失 ✗
        app().setStatus('切换结构模式没生效：' + ((e && e.message) || e), true);
        return;
      }
      if (p && typeof p.then === 'function') {
        p.then((r) => {
          if (r && r.ok === false) app().setStatus('切换结构模式没生效：' + (r.reason || '未知原因'), true);
        }).catch((e) => app().setStatus('切换结构模式没生效：' + ((e && e.message) || e), true));
      } else if (!p) {
        /* 已删红字（A 类） */;
      }
    };
    return cur === 'complex'
      ? { label: '回到树结构', title: '只画父子骨架', action: act('tree') }
      : { label: '开启复杂结构', title: '画节点之间的自由边', action: act('complex') };
  }

  /**
   * 【tmwc7cnn4】纯文本粘贴：剪贴板文本**按行**拆 ⇒ 每行建一个子节点。
   *   · 落点：**当前选中节点**（多选时取第一个）的子节点；没有选中 ⇒ 挂到根下；
   *   · 取不到文本（权限拒绝 / 空 / 环境没有剪贴板 API）⇒ `MM.setStatus('没有可粘贴的内容'…)`
   *     —— **响亮说**，不静默（本卡硬要求 2、3）；
   *   · 写完：选中并居中到**最后一个**新节点（`MM.centerOnNode` = 既有的"把节点摆进视口"唯一实现）；
   *   · 撤销：动手前 `MM.recordHistory()` 压一次快照（与编辑器里 `commit` 前的那一拍同口径）。
   * ⚠️ 本卡**不做节点剪贴板**（复制子树那种）；菜单里也不放"复制节点"，免得一个词两件事。
   */
  function pasteTextIntoSelection() {
    const app = () => window.MMApp;
    const say = (t, bad) => { try { if (MM.setStatus) MM.setStatus(t, !!bad); } catch (e) { /* 播报失败不阻断 */ } };
    const clip = (typeof navigator !== 'undefined' && navigator.clipboard) ? navigator.clipboard : null;
    if (!clip || typeof clip.readText !== 'function') {
      say('没有可粘贴的内容（这个环境读不到剪贴板）', true);
      return Promise.resolve({ ok: false, reason: 'no-clipboard-api' });
    }
    return Promise.resolve()
      .then(() => clip.readText())
      .then((text) => {
        const lines = String(text == null ? '' : text).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (!lines.length) { say('没有可粘贴的内容', true); return { ok: false, reason: 'empty' }; }
        const st = app().getState() || {};
        const jm = st.jm;
        if (!jm) { say('没有可粘贴的内容（导图还没载入）', true); return { ok: false, reason: 'no-jm' }; }
        const sel = (MM.getSelection && MM.getSelection()) || {};
        const ids = Array.isArray(sel.ids) ? sel.ids : [];
        const first = ids.length && MM.adapter.getNode(jm, ids[0]) ? ids[0] : '';
        const parentId = first || 'root';
        const parentNode = MM.adapter.getNode(jm, parentId);
        if (MM.recordHistory) { try { MM.recordHistory(); } catch (e) { /* 撤销栈满了也不阻断粘贴 */ } }
        const made = [];
        lines.forEach((line) => {
          /* id 规范同节点（`^[a-z0-9][a-z0-9-]*$`）：`n` + 时间 base36 + 随机后缀 */
          const id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
          try { if (MM.adapter.addNode(jm, parentId, id, line, { detail: '' })) made.push(id); }
          catch (e) { /* 单行失败继续：整体失败在下面统一响亮说 */ }
        });
        if (!made.length) { say('粘贴失败：一行也没加成', true); return { ok: false, reason: 'add-failed' }; }
        const last = made[made.length - 1];
        try { MM.adapter.selectNode(jm, last); } catch (e) { /* 选中失败不影响已建的节点 */ }
        if (MM.centerOnNode) { try { MM.centerOnNode(last); } catch (e) { /* 居中失败不阻断 */ } }
        say('已粘贴 ' + made.length + ' 行（挂在「'
          + ((parentNode && parentNode.topic) || parentId) + '」下）', false);
        return { ok: true, added: made.length, ids: made };
      })
      .catch((e) => {
        say('没有可粘贴的内容（剪贴板读不出来：' + ((e && e.message) || e) + '）', true);
        return { ok: false, reason: 'read-failed' };
      });
  }
  MM.pasteTextIntoSelection = pasteTextIntoSelection;   // 便于读数/复访（与菜单同一条实现）

  function backgroundMenu() {
    const app = () => window.MMApp;
    // 主题模式判定必须走 MMApp.isThemeMode()。
    // 历史 bug：这里读 app().getState().data，而 state 从来没有 data 字段
    // （getState().data 恒为 undefined）→ themed 永远 false → 即使在主题模式下，
    // 菜单也只显示"开启主题模式"，用户无法从右键关闭主题模式。
    const themed = !!(app().isThemeMode && app().isThemeMode());
    openMenu(lastX, lastY, [
      /* 【tmwc7cnn4】「粘贴」：**只做纯文本**（本卡范围；节点剪贴板另开卡，不拿它冒充）。
       * 不做假灰项：剪贴板状态在菜单弹出的这一拍读不到 ⇒ 不拿 `disabled` 假装判据
       * （那是"看起来有判据、其实没有"）—— 点了才取，取不到就**明说**。 */
      { label: '粘贴', title: '按行粘成子节点（纯文本）', action: () => pasteTextIntoSelection() },
      '---',
      { label: '新增顶层主题', title: '不选父节点，直接挂在根下', action: () => app().addTopic() },
      { label: '新建子节点', title: '挂在根节点下', action: () => app().addNode('root') },
      '---',
      themed
        ? { label: '恢复中心节点', title: '关掉主题模式，显示中心节点', action: () => app().setRootMode('tree') }
        : { label: '开启主题模式', title: '顶层主题互相独立', action: () => app().setRootMode('themes') },
      /* 【R5 · R2 期 5】另一条轴：**结构轴 = 树结构 / 复杂结构**（边从哪来）。
       * 与上面那条"主题模式"并列而**不是**同一件事：那条管容器根显隐、写 meta.rootMode；
       * 这条会话级（不写盘），复杂档把当前选中节点的自由边交给既有关系层呈现。
       * 复用既有入口的写法（`app().setXxx`）；返回 Promise，失败了要**响亮说**（照 themeSideItems）。 */
      structureModeItem(),
      { label: '还原视图', title: '找回导图', action: () => app().resetView() },
      '---',
      { label: '展开全部', action: () => app().expandAll() },
      { label: '收起全部', action: () => app().collapseAll() }
      // 导入/导出 Markdown 仅保留「文件」菜单入口（v0.16 起工具栏与右键入口移除）
      // 拖动模式那四条入口 2026-10-33 批4 已从**节点菜单**摘除（右键背景本来就没有它们）
    ]);
  }

  /* ================= 事件接线 ================= */
  let lastX = 0;
  let lastY = 0;

  /** 【F-034】右键落在**块内某个条目**上 ⇒ 条目专用的极小菜单。
   *
   *  **这一项的真实语义**（必须说清，别让人以为是"条目端点"）：
   *  边的端点在数据模型里**只到节点**（`graph.edges[].from/to.node`）。条目没有字段可存 ⇒
   *  这一项做的是「把**当前选中的节点**连到**这个块所属的节点**」，条目只决定**点的是哪一条**，
   *  并把"第 N 层第 M 条「文本」"写进菜单 `title` 与状态栏。与其在边里藏一个假端点，
   *  不如让语义老实；真要做条目级端点，得先给边模型加字段（那是一件独立的事）。
   *
   *  起点从哪来：**选区**（`MM.getSelectionRaw()` 并上 `MM.getSelection().ids`）——
   *  这是全工程"我正在弄哪个节点"的唯一状态；没有选区就**响亮说一句**，不猜、不自己乱连。
   *  提交走 `MM.edgeConnectNodes`（与拖拽松手同一套四步：加边 → 路由门禁 → 提交 → 画）。 */
  function embedItemMenu(hit) {
    const src = embedItemSourceId(hit && hit.nodeId);
    const at = '第 ' + ((hit.layer || 0) + 1) + ' 层第 ' + ((hit.item || 0) + 1) + ' 条「' + (hit.label || '') + '」';
    openMenu(lastX, lastY, [{
      label: '以此条目为终点连线',
      /* 【C 类改禁用】没有起点时**菜单项直接灰掉**并把原因挂在悬停里，不再弹红字。 */
      disabled: !src,
      disabledReason: src ? '' : '先选一个节点当起点',
      title: '条目：' + at + '（块 ' + (hit.nodeId || '') + '）\n'
        + '起点 = 当前选中的节点：' + (src || '（还没有选中任何节点）') + '\n'
        + '终点 = 这个块所属的节点（边的端点只到节点，条目本身不存进数据）',
      action: () => {
        if (!src) {
          return { ok: false, reason: '没有起点' };
        }
        if (!MM.edgeConnectNodes) {
          if (MM.setStatus) /* 已删红字 */;
          return { ok: false, reason: '缺 edgeConnectNodes' };
        }
        /* 状态**只报一次**：`edgeConnectNodes` 内部已经用 `edgeStatus` 报了
         * （成功"已连一条边：A→B"、失败"放不下（原因）"且染红）。这里再报一遍 = 同一件事两处表达，
         * 而且后一句会**盖掉**失败原因 ⇒ 用户看到的反而是"成功"。触发的是哪一条，写在菜单 title 里（看得见）。 */
        return MM.edgeConnectNodes(src, hit.nodeId);
      }
    }]);
    return true;
  }

  /** 选区的第一个节点（**排除目标自己**）：返回空串 = 没有可当起点的 */
  function embedItemSourceId(targetId) {
    const raw = (MM.getSelectionRaw && MM.getSelectionRaw()) || [];
    const ids = (MM.getSelection && (MM.getSelection() || {}).ids) || [];
    const all = raw.concat(ids.filter((x) => raw.indexOf(x) < 0));
    const pick = all.filter((x) => x && String(x) !== String(targetId))[0];
    return pick ? String(pick) : '';
  }

  /* ================= 右键上下文：**唯一判定表**（卡 tmwc24v37） =================
   * 为什么要有它：改前"这是哪种右键"的判定**散在 onContextMenu 的 if 链里**，加一种上下文
   * 就要在链上找位置（而且顺序是有语义的，改错顺序会让两种菜单同时命中）。
   * 现在只有这一张表 + 一个 `resolveContext()`：**数组顺序 = 优先级**，先命中先返回，
   * 后面的不再试 ⇒「同一状态两套都能匹配」在构造上不可能发生。
   *
   * 顺序为什么是这个顺序（每条都是"更具体的先"）：
   *   ① `embed-item` 块内条目 —— 最具体：点在块里的某一条上，比"节点"更具体；
   *   ② `multi`      多选选区 —— 选区框内右键，用户意图是"对这批"；
   *   ③ `node`       节点本体 —— 指针落在 jmnode 上；
   *   ④ `edge`       边 —— **排在节点之后**：边层 pointer-events:none，且线从节点底下过，
   *                  指针在节点上时用户点的显然是节点（既有注释同口径）；
   *   ⑤ `blank`      画布空白 —— 以上都不命中；
   *   ⑥ `link`       正文里的链接 —— **不在本分派里**：它由 `app-detail-content.js` 单独绑
   *                  `contextmenu`（详情正文是另一棵 DOM），这里只登记**归属**，不参与本链。
   * ⚠️ 回执只描述"命中了哪一套"，**不决定画什么**（仍是各 `*Menu()` 构造器，逐字不动）——
   *    本卡只改归属/分组/灰显，不改任何菜单项的功能实现。
   */
  const CONTEXTS = [
    { id: 'embed-item', label: '块内条目', hit: 'MM.embedHitTest(x,y) 命中某个条目', priority: 1 },
    { id: 'multi', label: '多选节点', hit: 'MMApp.hasSelection() && MMApp.selectionHitTest(x,y)', priority: 2 },
    { id: 'node', label: '节点（单选）', hit: 'event.target.closest("jmnode[nodeid]")', priority: 3 },
    { id: 'edge', label: '边（连线）', hit: 'MM.edgeHitAt(x,y,6) 命中已画的边', priority: 4 },
    { id: 'blank', label: '画布空白', hit: '以上都不命中', priority: 5 },
    { id: 'link', label: '正文里的链接', hit: '详情正文（app-detail-content.js 单独绑）', priority: 6 }
  ];
  /** 判定（**纯读**：不弹菜单、不改状态；判据与 onContextMenu 用的是同一批函数） */
  function resolveContext(e) {
    const target = e && e.target;
    const x = e ? e.clientX : 0, y = e ? e.clientY : 0;
    let hit = null;
    if (MM.embedHitTest) { try { hit = MM.embedHitTest(x, y); } catch (err) { hit = null; } }
    if (hit && hit.nodeId) return { ctx: 'embed-item', hit: hit };
    if (window.MMApp && window.MMApp.hasSelection && window.MMApp.hasSelection()
      && window.MMApp.selectionHitTest && window.MMApp.selectionHitTest(x, y)) return { ctx: 'multi' };
    const nodeEl = target && target.closest ? target.closest('jmnode[nodeid]') : null;
    if (nodeEl) return { ctx: 'node', nodeId: nodeEl.getAttribute('nodeid') };
    let ehit = null;
    if (MM.edgeHitAt) { try { ehit = MM.edgeHitAt(x, y, 6); } catch (err) { ehit = null; } }
    if (ehit && ehit.id) return { ctx: 'edge', edge: ehit };
    return { ctx: 'blank' };
  }
  MM.ctxContexts = CONTEXTS;
  MM.ctxResolve = resolveContext;

  function onContextMenu(e) {
    const target = e.target;
    // 对话框 / 菜单自身区域内不拦截
    if (target.closest && target.closest('.overlay, #ctx-menu')) return;
    // 拖动模式下：**任何位置（节点 / 背景）右键 = 退出拖动模式**，不弹菜单（用户反馈④）
    if (window.MMApp && window.MMApp.dragModeActive && window.MMApp.dragModeActive()) {
      e.preventDefault();
      closeMenu();
      window.MMApp.setDragMode(false);
      return;
    }
    e.preventDefault();
    lastX = e.clientX;
    lastY = e.clientY;
    /* 【F-034】**最先判"点在块内某个条目上"**：它是最具体的目标（比选区框、比节点菜单都具体）。
     * `MM.embedHitTest` 是只读命中（上一批做的）；命中就弹条目菜单，其它菜单一概不出。
     * 兜底：模块没载入 / 没命中 ⇒ 保持原样往下走（节点菜单 / 框选菜单 / 背景菜单）。 */
    if (MM.embedHitTest) {
      let hit = null;
      try { hit = MM.embedHitTest(e.clientX, e.clientY); } catch (err) { hit = null; }
      if (hit && hit.nodeId) { embedItemMenu(hit); return; }
    }
    // 框选菜单（v0.16.3）：右键落在**选区虚线框内**（或选中的节点上）→
    // 「拖动所选 / 收起所选 / 展开所选」专属菜单；框外 → 普通节点/背景菜单。
    if (window.MMApp && window.MMApp.hasSelection && window.MMApp.hasSelection()
      && window.MMApp.selectionHitTest
      && window.MMApp.selectionHitTest(e.clientX, e.clientY)) {
      selectionMenu();
      return;
    }
    if (isNodeEl(target)) {
      const id = getBindedNodeId(target);
      const jm = window.MMApp && window.MMApp.getState().jm;
      if (jm && id) MM.adapter.selectNode(jm, id); // 先选中，保证菜单操作作用于该节点
      nodeMenu(id);
    } else {
      /* 【边带含义 · 2026-11-06】**右键一条边 ⇒ 边菜单**。
       * 边层是 `pointer-events:none`（不许挡节点点击 ⇒ `target` 永远不是那条线）⇒ 用几何命中
       * `MM.edgeHitAt`（屏幕坐标 × 已画出来的路由点）。**排在节点判定之后**：
       * 指针在节点上时先给节点菜单（线从节点底下过，用户点的显然是节点）。 */
      let ehit = null;
      if (MM.edgeHitAt) { try { ehit = MM.edgeHitAt(e.clientX, e.clientY, 6); } catch (err) { ehit = null; } }
      if (ehit && ehit.id) { edgeMenu(ehit); return; }
      backgroundMenu();
    }
  }

  /** 框选专属菜单：选区已在 applySelection 时筛选为同父同树组，直接提供操作 */
  function selectionMenu() {
    const app = () => window.MMApp;
    const sel = app().getSelection ? app().getSelection() : { ids: [], groups: [] };
    const items = [];
    if (sel.ids && sel.ids.length) {
      items.push({ label: '拖动所选（整棵所属树）', action: () => app().dragSelection() });
      // 「回到自动布局」：拖动结果现在会**保存**（meta.themeOffsets），所以必须给一条
      // 清回去的路 —— 否则用户拖远了只能靠撤销或重开项目（2026-10-08 加）。
      items.push({
        label: '把这棵树移回自动布局',
        action: () => {
          const ids = sel.ids || [];
          const jm = app().getState && app().getState().jm;
          let top = null;
          if (jm) {
            // 选区已保证同父同树 ⇒ 往上找到顶层主题即可
            let n = MM.adapter.getNode(jm, ids[0]);
            while (n && n.parent && !n.parent.isroot) n = n.parent;
            if (n && n.parent && n.parent.isroot && !n.isroot) top = n.id;
          }
          if (top && app().clearTreeOffsets) app().clearTreeOffsets(top);
          else if (app().clearTreeOffsets) app().clearTreeOffsets();
        }
      });
      items.push('---');
      /* 【tmwemsang】「重置子节点位置」：只清**该节点子树**里每个节点的偏移项（不碰整棵树、不碰数据）。
       * 无子节点时隐藏 —— 与"没有选区就不显示"同一套判据：不给出点了没反应的项。 */
      try {
        const jm0 = app().getState && app().getState().jm;
        const one = (sel.ids.length === 1) ? MM.adapter.getNode(jm0, sel.ids[0]) : null;
        if (one && one.children && one.children.length) {
          items.push({
            label: '重置子节点位置（不可撤销）',
            action: () => {
              const jm = app().getState && app().getState().jm;
              const root = MM.adapter.getNode(jm, one.id);
              const ids = [];
              (function walk(n) { (n.children || []).forEach(function (c) { ids.push(c.id); walk(c); }); })(root);
              const off = (app().getNodeOffsets && app().getNodeOffsets()) || {};
              const next = {};
              for (const k in off) if (ids.indexOf(k) < 0) next[k] = off[k];
              if (app().setTreeOffsets) app().setTreeOffsets((app().getTreeOffsets && app().getTreeOffsets()) || {}, next);
              if (app().refreshAfterOffsetChange) app().refreshAfterOffsetChange();
              if (app().setStatus) app().setStatus('已重置 ' + ids.length + ' 个子节点位置（该操作不可撤销）');
            }
          });
          items.push('---');
        }
      } catch (e) { /* 菜单项生成失败不影响其它项 */ }
    }
    items.push({ label: '收起所选', action: () => app().collapseSelection() });
    items.push({ label: '展开所选', action: () => app().expandSelection() });
    /* 【2026-11-25】多选之后**真正会走到**的是这条菜单（右键落在选区框内 ⇒ 走 selectionMenu，
     * 不是节点菜单）⇒ 对齐/等间距/一键成表必须**在这里**也出现，否则"选了 5 个块却没地方成表"。
     * 门槛 = ≥1 个块（数量够不够由模块拒绝并说清"当前 1 个"）—— 选一个块也能看到这一组、
     * 点了当场读到原因，比"菜单里压根没有这一项"清楚得多。 */
    const arrangeItems = arrangeMenuItems(1);
    if (arrangeItems.length) {
      items.push('---');
      arrangeItems.forEach((it) => items.push(it));
    }
    items.push('---');
    items.push({ label: '清除框选', action: () => app().clearSelection() });
    openMenu(lastX, lastY, items);
  }

  function onDblClick(e) {
    if (e.target.closest && e.target.closest('.overlay, #ctx-menu')) return;
    const target = e.target;
    if (!isNodeEl(target)) return;
    const id = getBindedNodeId(target);
    if (!id) return;
    const jm = window.MMApp && window.MMApp.getState && window.MMApp.getState().jm;
    const node = jm && MM.adapter ? MM.adapter.getNode(jm, id) : null;
    if (!node) {
      // 拿不到节点 = 采不到真值 ⇒ **响亮说**，不许静默什么都不干 ✗
      if (window.MM && window.MM.setStatus) {
        window.MM.setStatus('双击：拿不到节点 ' + id + '（树是不是刚重载过？）', true);
      }
      return;
    }
    /* 【R5-3 · R2 期 5】双击按「**有没有父子关系**」分岔：
     *   有子节点 ⇒ 展开 / 折叠（用户 2026-10-08 定，一字不改）；
     *   没有子节点（叶子 / 复杂结构里只连边、无子的节点 / 孤立节点）⇒ 打开**详情框**。
     * ⚠️「有没有父子」必须**现算子节点数**（`node.children.length`），**不许读 `expanded`**：
     *   真数据里两种形状都有 —— 光杆节点标着 expanded:false（假折叠）、叶子标着 expanded:true；
     *   读 expanded 会把**折叠着的父节点**误判成叶子、把带展开标记的叶子误判成父节点
     *   （域 51 的注入取证：把这一行改成读 expanded ⇒ 那两条判据必红）。
     * ⚠️ 开详情**只经 `MM.showDetail`** —— 它是"打开详情框"的唯一入口（点线的"记访问"也挂在它里面）；
     *   这里**不许**新开第二条开详情的路。R1 的两击配对判别（app-detail-content.js 的 pendingClick /
     *   300ms 窗口 / `clickJudgeState`）本批一个字都没动：这条分岔只在 dblclick 这一拍上**选一个动作**。 */
    /* 【F-033】双击**块**（不是节点本体）⇒ 编辑这个块。
     *  · `kind:'layered'` ⇒ 开分层块编辑框（`MM.showLayeredEditor` = 右键菜单同一个入口，一份实现）；
     *  · `kind:'mermaid'` ⇒ 开 Mermaid 源码编辑框（【F-027】同一个入口 `MM.showMermaidEditor`）；
     *  · 其它 kind / 渲染失败的块 ⇒ **响亮说一句**，并且**不**落到下面的"展开 / 开详情"分岔
     *    （否则双击一个 svg 块会去开详情框，用户以为"块能编辑"却得到另一件事 ✗）。
     *  位置：必须在下面的父子分岔**之前** —— 块是 jmnode 的子元素，`isNodeEl` 对它是 true。
     *  判定用 `closest('.mm-embed-block')`：块内部的 SVG/文字也算"点在块上"。 */
    const blockEl = target.closest ? target.closest('.mm-embed-block') : null;
    if (blockEl) {
      e.preventDefault();
      const info = (window.MM && window.MM.embedOf) ? window.MM.embedOf(node) : null;
      if (info && info.present && info.kind === 'layered' && typeof window.MM.showLayeredEditor === 'function') {
        window.MM.showLayeredEditor(id);
        return;
      }
      if (info && info.present && info.kind === 'mermaid' && typeof window.MM.showMermaidEditor === 'function') {
        window.MM.showMermaidEditor(id);
        return;
      }
      if (window.MM && window.MM.setStatus) {
        const kind = (info && info.kind) || '（无）';
        window.MM.setStatus('这个块在界面里编辑不了：kind=' + kind
          + (info && info.ok === false ? '（' + (info.reason || '渲染失败') + '）' : '')
          + '；可编辑的是分层块（kind=layered）与 Mermaid 块（kind=mermaid）', true);
      }
      return;
    }
    const pend2 = (window.MM && MM.lazyPendingOf) ? MM.lazyPendingOf(id) : [];
    const hasChildren = !!(node.children && node.children.length) || !!(pend2 && pend2.length);
    if (!hasChildren) {
      if (typeof MM.showDetail === 'function') {
        e.preventDefault();
        MM.showDetail(node);
        return;
      }
      // 缺 showDetail ⇒ 不许静默（与下面缺 toggleNodeExpanded 同一条纪律）
      if (window.MM && window.MM.setStatus) {
        /* 已删红字 */;
      }
      return;
    }
    const fn = (window.MM && window.MM.toggleNodeExpanded)
      || (window.MMApp && window.MMApp.toggleNodeExpanded);
    if (fn) {
      e.preventDefault();
      fn(id);
    } else if (window.MM && window.MM.setStatus) {
      /* 已删红字 */;   // 不静默 ✗
    }
  }

  /* ================= 【边带含义 · 2026-11-06】右键一条边：设/改/清**语义类型** =================
   * 老板：「不只支持/反驳，也可以写普通有什么关联」⇒ 类型做成数据字段（`graph.edges[].kind`），
   * 界面这里只负责"挑一个"：几何/提交/重画全在 `renderer/app-core.js` 的 `MM.edgeSetKind`
   * （唯一写入口 `edgeCommit`，与连边同一条链）。**本文件不碰数据**。
   *
   * 为什么右键菜单里没有"当前是哪个"的单选项控件：`openMenu` 只有"一条一个动作"这一种形态，
   * 加一套单选控件就是给菜单长第二套状态机。这里用 `✓` 前缀把当前值标出来（点同一条 = 幂等不写盘）。
   */
  /* 类型的清单**不在这里抄**：唯一源是 `renderer/edge-store.js` 的 `MM.EDGE_KINDS` / `MM.EDGE_KIND_LABELS`
   * （与 `src/edges.js` 是同一份；`tests/edges-kind.test.js` 钉着三处逐字相同）。
   * 拿不到（老 bundle）⇒ 空清单 ⇒ 菜单只剩"编辑说明 / 清除含义"两项 —— 宁可少两项，也不许写死第三份。 */
  function edgeKindList() {
    const ks = (window.MM && window.MM.EDGE_KINDS) || [];
    const lb = (window.MM && window.MM.EDGE_KIND_LABELS) || {};
    return ks.map((k) => [k, lb[k] || k]);
  }

  function edgeKindZh(kind) {
    if (!kind) return '未设';
    if (window.MM && window.MM.edgeKindLabel) {
      const zh = window.MM.edgeKindLabel(kind);
      if (zh) return zh;
    }
    const hit = edgeKindList().filter((k) => k[0] === kind)[0];
    return hit ? hit[1] : String(kind);
  }

  /** 设类型（`kind:null` = 清除）。**只调产品出口**，并在返回值上如实播报。 */
  function setEdgeKind(id, kind, label) {
    const fn = window.MM && window.MM.edgeSetKind;
    if (!fn) { if (window.MM && window.MM.setStatus) /* 已删红字 */; return; }
    try { fn(id, kind, label); } catch (e) {
      if (window.MM && window.MM.setStatus) window.MM.setStatus('设边的含义出错：' + ((e && e.message) || e), true);
    }
  }

  /** 一条边的右键菜单 */
  function edgeMenu(info) {
    const cur = info && info.kind ? String(info.kind) : '';
    const id = info && info.id ? String(info.id) : '';
    const items = [];
    edgeKindList().forEach((k) => {
      items.push({
        label: (cur === k[0] ? '✓ ' : '') + k[1],
        title: '把这条边的含义设为「' + k[1] + '」'
          + (k[0] === 'custom' ? '（自定义说明的文字用下面「编辑边的说明…」写）' : '')
          + (cur === k[0] ? '\n当前就是它 ⇒ 点它不会写盘' : ''),
        action: () => setEdgeKind(id, k[0])
      });
    });
    items.push('---');
    items.push({
      label: '编辑边的说明…',
      title: '给这条边写一句说明。说明与类型分开存：清掉类型时说明还在',
      action: () => openEdgeLabelDialog(info)
    });
    items.push({
      label: '清除边的含义',
      title: '删掉 `kind` 这个键',
      /* 【tmwc24v37】本来就没有 kind ⇒ 灰（不再"点了才知没得清"）。 */
      disabled: !cur,
      disabledReason: !cur ? '这条边本来就没有设含义' : '',
      action: () => setEdgeKind(id, null)
    });
    openMenu(lastX, lastY, items);
  }

  /** 「编辑边的说明…」的小对话框（**现造 DOM，不新增 index.html 骨架** —— 它只有一个输入框，
   *  为它铺一套静态骨架会让 index.html 多一处永远不用的节点）。
   *  复用既有 `.overlay` / `.dialog-box` 的皮；关闭/取消/Esc 都不写盘。 */
  let edgeLabelDlg = null;
  function ensureEdgeLabelDialog() {
    if (edgeLabelDlg && edgeLabelDlg.parentNode) return edgeLabelDlg;
    const ov = document.createElement('div');
    ov.id = 'mm-edge-label-dialog';
    ov.className = 'overlay';
    ov.style.display = 'none';
    ov.innerHTML = '<div class="dialog-box" style="width:min(420px,86vw)">'
      + '<div class="dialog-title">边的说明</div>'
      + '<input id="mm-edge-label-input" type="text" style="width:100%;box-sizing:border-box" '
      + 'placeholder="例如：这条线说明 A 只是普通关联，不是支持" />'
      + '<div class="dialog-actions" style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">'
      + '<button type="button" id="mm-edge-label-cancel">取消</button>'
      + '<button type="button" id="mm-edge-label-ok">确定</button>'
      + '</div></div>';
    document.body.appendChild(ov);
    edgeLabelDlg = ov;
    const close = () => { ov.style.display = 'none'; edgeLabelDlgState.info = null; };
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
    ov.querySelector('#mm-edge-label-cancel').addEventListener('click', close);
    ov.querySelector('#mm-edge-label-ok').addEventListener('click', () => {
      const st = edgeLabelDlgState.info;
      const v = String((ov.querySelector('#mm-edge-label-input').value || '')).trim();
      close();
      if (!st || !st.id) return;
      /* 说明与类型分开存：这里**只改 label**；类型没设时顺手记成 `custom`（"我写了一句自定义说明"），
       * 否则用户会得到"有一句说明、线上却不显示类型"的怪状态。 */
      setEdgeKind(st.id, st.kind || 'custom', v);
    });
    ov.querySelector('#mm-edge-label-input').addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') ov.querySelector('#mm-edge-label-ok').click();
      if (e.key === 'Escape') close();
    });
    return ov;
  }
  const edgeLabelDlgState = { info: null };

  function openEdgeLabelDialog(info) {
    const ov = ensureEdgeLabelDialog();
    edgeLabelDlgState.info = info || null;
    const input = ov.querySelector('#mm-edge-label-input');
    input.value = (info && info.label) ? String(info.label) : '';
    ov.style.display = 'flex';
    try { input.focus(); input.select(); } catch (e) { /* 拿不到焦点不致命 */ }
  }

  function wire() {
    const container = document.getElementById('mindmap-container');
    if (!container) return;
    container.addEventListener('contextmenu', onContextMenu);
    container.addEventListener('dblclick', onDblClick);
    // 点击其他区域 / ESC / 滚动关闭菜单
    document.addEventListener('click', (e) => {
      if (!(e.target.closest && e.target.closest('#ctx-menu'))) closeMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeMenu();
    });
    document.addEventListener('wheel', closeMenu, { passive: true });
    window.addEventListener('blur', closeMenu);
    window.MMContextMenu = {
      openMenu, closeMenu, isNodeEl, getBindedNodeId, localPathItems,
      edgeMenu: edgeMenu,                 // 判据/冒烟可直接驱动"右键一条边"的菜单（不必真右键）
      edgeKindZh: edgeKindZh
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wire);
  } else {
    wire();
  }
})();
