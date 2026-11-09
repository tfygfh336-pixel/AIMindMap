/* ============================================================
 * renderer/app-heat-badges.js —— 画布上的**节点热度徽标**（卡 tmw78u9jy）
 * ------------------------------------------------------------
 * 三条硬口径：
 *   ① **两条数分开显示**：徽标里 `人` 与 `AI` 各一个数字（`src/heat-badge.js` 的 `partsOf`），
 *      **不合并、不折算**。数字全部来自主进程 `desktop.app.heat` → CLI `heat --json` → `heatProfile()`
 *      ——本文件不做任何算分位/加权（渲染层算热度是既有铁律，见 `renderer/app-heat-bars.js`）。
 *   ② **不遮标题**：徽标是节点的**兄弟浮层**（绝对定位，`top` 为负 = 挂在节点框上沿之上），
 *      `pointer-events:none`，不参与节点盒的尺寸，也不改 `textContent`（标题一个字都不碰）。
 *   ③ **零数据不显示**：`badgeFor().visible === false` ⇒ **把元素从 DOM 里删掉**（不是写 0、不是灰掉）。
 *      "没采到访问"与"热度 0"必须可分辨（同 `src/heat.js` 的 `NO_VISIT_REASON`）。
 *
 * 排序（同卡 ③）：`MM.heatSortSiblings('human'|'ai')` 只排**同一父节点下的兄弟**，热度高的在前，
 * 没有读数的沉底、同分保持原序；排序后**重画**（走既有 `MM.renderMind`，不新开渲染路）。
 * ⚠️ 排序键**故意不是** `src/heat.js` 的 `SEARCH_RANK`：那是检索命中里的**局部位移上界**，
 *    拿它排序会让"每次搜索后树序都抖一点"（理由写在 `src/heat-badge.js` 头注释）。
 *
 * 读数出口（给冒烟断言）：`MM.heatBadgesState()` → `{project, listed, badges, hidden}`，
 * 其中 `badges` 是 DOM 里真实存在的 `.mm-heat-badge` 数量，`hidden` 是"本来该出但被删掉"的数量。
 * ============================================================ */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const HB = window.MMHeatBadge;

  let last = { project: null, ok: false, payload: null, reason: '' };
  let seq = 0;

  /** 当前项目名（与其它渲染层模块同口径：`MM.state.project`） */
  function projectName() {
    try { return (MM.state && MM.state.project && MM.state.project.name) || null; } catch (e) { return null; }
  }

  /** 节点 id → {human, ai}（两条榜各扫一遍；同一节点两侧都可能出现） */
  function heatMapOf(payload) {
    const map = new Map();
    const put = (rows, who) => {
      (Array.isArray(rows) ? rows : []).forEach((r) => {
        if (!r || !r.node) return;
        const id = String(r.node);
        const cur = map.get(id) || { human: null, ai: null };
        cur[who] = { listed: true, heat: Number(r.heat) || 0, rank: r.rank, visits: Number(r.visits) || 0 };
        map.set(id, cur);
      });
    };
    put(payload && payload.human, 'human');
    put(payload && payload.ai, 'ai');
    return map;
  }

  /** 拿一个节点的徽标元素（没有就建）；返回 element */
  function badgeEl(host, id) {
    let el = host.querySelector(':scope > .mm-heat-badge');
    if (el) return el;
    el = document.createElement('div');
    el.className = 'mm-heat-badge';
    el.setAttribute('data-mm-heat-badge', id);
    el.setAttribute('aria-hidden', 'true');
    host.appendChild(el);
    return el;
  }

  function removeBadge(host) {
    const el = host.querySelector(':scope > .mm-heat-badge');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  /** 把徽标挂到画布上（只对 `[nodeid]` 的元素；草稿窗/图渲染器没有这些元素 ⇒ 自然不挂） */
  function paint(map) {
    /* ⚠️ 只给**节点本身**挂徽标：jsMind 的折叠圆钮（jmexpander）也带 nodeid，
     * 给它挂会让同一个节点出现两个徽标（实测 withBadge=3 而注入只有 2 个）。 */
    const hosts = document.querySelectorAll('[nodeid]:not(jmexpander)');
    let shown = 0, hidden = 0;
    Array.prototype.forEach.call(hosts, (host) => {
      const id = host.getAttribute('nodeid');
      const row = map.get(id) || null;
      const badge = HB ? HB.badgeFor(row) : { visible: false, human: null, ai: null };
      if (!badge.visible) { removeBadge(host); hidden++; return; }
      const el = badgeEl(host, id);
      const parts = HB.partsOf(badge);
      el.textContent = '';
      parts.forEach((p) => {
        const s = document.createElement('span');
        s.className = 'mm-heat-part';
        s.setAttribute('data-who', p.who);
        s.textContent = (p.who === 'human' ? '人' : 'AI') + ' ' + p.text;
        el.appendChild(s);
      });
      el.setAttribute('data-parts', String(parts.length));
      shown++;
    });
    return { shown: shown, hidden: hidden };
  }

  /**
   * 拉一次热度并把徽标画上（fire-and-forget 也行：失败**响亮**，不静默）。
   * @returns {Promise<{ok:boolean, shown?:number, reason?:string}>}
   */
  async function refresh() {
    const project = projectName();
    if (!project) return { ok: false, reason: '没有打开的项目' };
    if (!(window.desktop && window.desktop.app && window.desktop.app.heat)) {
      return { ok: false, reason: '没有 desktop.app.heat（浏览器直开/老 preload）' };
    }
    const my = ++seq;
    let r = null;
    try { r = await window.desktop.app.heat(project, null); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    if (my !== seq) return { ok: false, reason: 'stale' };      // 晚到的旧读数不许盖掉新的
    if (!r || !r.ok) {
      last = { project: project, ok: false, payload: null, reason: (r && (r.error || r.reason)) || '取热度失败' };
      if (MM.setStatus) MM.setStatus('热度徽标读取失败：' + last.reason, true);
      return { ok: false, reason: last.reason };
    }
    const payload = r.payload || {};
    const counts = paint(heatMapOf(payload));
    last = { project: project, ok: true, payload: payload, reason: '', shown: counts.shown, hidden: counts.hidden };
    return { ok: true, shown: counts.shown, hidden: counts.hidden };
  }

  /** 读数出口（冒烟只读它；判据本身读 DOM） */
  function state() {
    return {
      project: last.project,
      ok: last.ok,
      reason: last.reason,
      badges: document.querySelectorAll('.mm-heat-badge').length,
      parts: document.querySelectorAll('.mm-heat-badge .mm-heat-part').length,
      hiddenHosts: last.hidden || 0,
      sample: (last.payload && last.payload.sample) || null
    };
  }

  /**
   * 按热度排序**同一父节点下的兄弟**（卡 ③）。
   * @param {'human'|'ai'} who 哪一侧（不允许合并）
   * @returns {{ok:boolean, moved:number, order?:Array, reason?:string}}
   */
  function sortSiblings(who) {
    if (who !== 'human' && who !== 'ai') return { ok: false, reason: 'who 只认 human / ai' };
    if (!HB || !last.payload) return { ok: false, reason: '还没有热度读数（先 refresh）' };
    const map = heatMapOf(last.payload);
    const heatOf = (id) => {
      const row = map.get(id);
      const side = row && row[who];
      return side ? side.heat : null;
    };
    let tree = null;
    try { tree = MM.serializeTree && MM.serializeTree(); } catch (e) { tree = null; }
    if (!tree) return { ok: false, reason: '取不到树数据' };
    /* ⚠️ serializeTree() 的返回是 {meta, data}（data 才是根节点）—— 这里曾写成 tree.root||tree，
     * 结果拿到的是外层壳、没有 children ⇒ 排序走了一圈什么都没动（moved:0 的假象）。 */
    const root = tree.data || tree.root || tree;
    let moved = 0;
    (function walk(n) {
      if (!n || !Array.isArray(n.children)) return;
      const before = n.children.map((c) => c.id);
      const after = HB.sortOrder(before, heatOf, who);
      const changed = after.some((id, i) => id !== before[i]);
      if (changed) { moved++; n.children.sort((a, b) => after.indexOf(a.id) - after.indexOf(b.id)); }
      n.children.forEach(walk);
    })(root);
    if (!moved) return { ok: true, moved: 0, reason: '已经是这个顺序' };
    if (MM.renderMind) MM.renderMind(tree, { collapseToRoot: false });
    return { ok: true, moved: moved };
  }

  /** **只给测试/冒烟用**：直接喂一份 payload 画一遍（绕开 IPC —— contextBridge 的对象是只读的，
   *  冒烟没法替换 `desktop.app.heat`；这个口子与仓库里既有的 __setEnabledForTest 同一性质，
   *  生产代码不调用它）。 */
  function usePayload(payload) {
    const counts = paint(heatMapOf(payload || {}));
    last = { project: projectName(), ok: true, payload: payload || {}, reason: '', shown: counts.shown, hidden: counts.hidden };
    return counts;
  }

  MM.heatBadgesUsePayload = usePayload;
  MM.heatBadgesRefresh = refresh;
  MM.heatBadgesState = state;
  MM.heatSortSiblings = sortSiblings;
})();
