/* renderer/app-menubar.js —— 自绘菜单行（卡 tmw8uqjii）
 * ------------------------------------------------------------
 * 原生菜单条（Electron 在默认边框窗口上画的那一条）里塞不进自定义按钮，
 * 所以把**整条**换成我们画的一行：左边四个顶级菜单（文件/编辑/视图/帮助），
 * 右边 ➖/❌。
 *
 * 纪律：「同一事实只有一份」——
 *   · 标签**不手抄**：从主进程 `app:menu-model` 取（源头仍是 `Menu.setApplicationMenu(template)`）；
 *   · 弹出的是**原生 submenu**（`app:menu-popup` → `submenu.popup`）⇒ 勾选态、禁用态、快捷键全部照旧。
 */
'use strict';
(function () {
  const MM = (window.MM = window.MM || {});
  const api = () => (window.desktop && window.desktop.menu) || null;

  function rowEl() {
    let row = document.getElementById('menu-row');
    if (row) return row;
    row = document.createElement('div');
    row.id = 'menu-row';
    row.setAttribute('role', 'menubar');
    const host = document.getElementById('toolbar');
    if (host && host.parentNode) host.parentNode.insertBefore(row, host);
    else document.body.insertBefore(row, document.body.firstChild);
    return row;
  }

  /** logo（#app-title）搬进菜单行末尾 = 「帮助」右边 */
  function moveAppTitleIntoRow(row) {
    const title = document.getElementById('app-title');
    if (!title || !row) return false;
    if (title.parentNode === row) return true;
    /* 插到「帮助」右边（行里后面还有窗口按钮簇 ➖❌，appendChild 会跑到它们后面去） */
    const help = [].slice.call(row.querySelectorAll('button'))
      .filter((b) => b.textContent.trim() === '帮助')[0];
    if (help) help.insertAdjacentElement('afterend', title);
    else row.appendChild(title);
    return true;
  }
  MM.moveAppTitleIntoRow = moveAppTitleIntoRow;

  async function build() {
    const row = rowEl();
    row.textContent = '';
    const m = api();
    let items = [];
    try { items = m ? await m.model() : []; } catch (e) { items = []; }
    (items || []).forEach((it) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'menu-label';
      b.textContent = it.label;
      b.setAttribute('data-menu-index', String(it.index));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = b.getBoundingClientRect();
        const mm = api();
        if (mm && mm.popup) mm.popup(it.index, Math.round(r.left), Math.round(r.bottom));
      });
      row.appendChild(b);
    });

    /* 【tmw9494xx】老板改回 A：➖/❌ 放回**主窗口菜单行右侧**。
     * `#menu-row` 的宽度随 `--dsh-sidebar-width` 收缩（style.css），所以这两颗永远落在侧栏覆盖带
     * 左边（`right = innerWidth - sidebarWidth - 8`）；侧栏收起时贴右缘（`right = innerWidth - 8`）。 */
    const right = document.createElement('div');
    right.className = 'menu-right';
    [['➖', 'minimize', '折叠侧边栏（Ctrl+B 可再展开）'],
     ['❌', 'close', '关闭 DSH 侧栏（连服务一起停，思维导图继续用）']].forEach(([glyph, act, title]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'menu-side';
      b.textContent = glyph;
      b.title = title;
      b.setAttribute('data-side-action', act);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const d = window.desktop && window.desktop.dsh;
        if (d && typeof d[act] === 'function') d[act]();
      });
      right.appendChild(b);
    });
    row.appendChild(right);

    /* 【tmwbgxdph】把「AI MindMap」logo 搬进选项栏、放在「帮助」右边（老板口径 ②）。
     * 只搬 DOM 位置 + 加大字号压制；选项栏高度不变（量过：见 .review/20261111-UI微调）。 */
    /* 【tmwcx4wb6】➖/❌ 被侧栏盖住的根因：#menu-row 宽度**没随侧栏收缩**（实测 innerW 1424 时仍是 1424，
     * 而按钮排在 1378..1424 —— 正好落在侧栏覆盖带 [554,1424] 里 ⇒ 看不见也点不到）。
     * 这里把行宽夹到侧栏左缘（同一个 --dsh-sidebar-width，与 #dsh-frame / 小地图同一套让位口径），
     * 侧栏出现/消失/拖宽时按事件重算（不轮询）。 */
    function applyRowWidth() {
      var sw = 0;
      try { sw = parseFloat(getComputedStyle(document.body).getPropertyValue('--dsh-sidebar-width')) || 0; } catch (e) { sw = 0; }
      var w = Math.max(320, (window.innerWidth || 0) - sw);
      row.style.width = w + 'px';
      row.style.maxWidth = w + 'px';
      row.style.overflow = 'visible';
    }
    applyRowWidth();
    window.addEventListener('resize', applyRowWidth);
    document.addEventListener('dsh-sidebar:layout', applyRowWidth);
    moveAppTitleIntoRow(row);
    MM.menubarReady = true;
  }

  MM.menubarBuild = build;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
