/* renderer/win-controls.js — frameless 窗口的**自绘三键**（卡 tmwdeo32p · 第二轮）
 * ============================================================
 * 为什么单独一个文件：`#menu-row` 是 `renderer/app-menubar.js` 建的，那份文件当前还有别人在改
 * （菜单结构/快捷键归他们）⇒ 我**不进去插代码**，而是等它出现后往行尾追加三颗按钮（与
 * `renderer/dock-toggle.js` 同一个做法：独立挂载，不依赖别人的初始化时机）。
 *
 * 规矩：
 *   · 行本身 `-webkit-app-region: drag`（style.css 里那条已经是）；**三颗按钮必须 no-drag**，
 *     否则点不动（Windows 上这是硬规矩）；
 *   · 图标用 1.4px 线宽的 SVG（与工程其它自绘按钮同一套语言），颜色走 CSS 变量（跟皮肤）；
 *   · 双击行**空白处** = 最大化/还原（菜单项上双击不触发，避免误操作）。
 * ⚠️ 这是"没有原生标题栏时的唯一关闭入口"（Alt+F4 仍在），所以按钮尺寸给到 22×22、hover 有反馈。
 */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});
  const D = window.desktop || {};
  /* 三键 IPC 挂在 desktop.dsh 上（与 skinSync 同一处）；兼容 app 命名空间以防将来搬动 */
  const api = (D && (typeof D.winState === "function" ? D : (D.dsh || D.app))) || {};

  const ICON_MIN = '<svg width="18" height="18" viewBox="0 0 12 12" aria-hidden="true" style="pointer-events:none;display:block">'
    + '<path d="M2.5 6h7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>';
  const ICON_MAX = '<svg width="18" height="18" viewBox="0 0 12 12" aria-hidden="true" style="pointer-events:none;display:block">'
    + '<rect x="2.5" y="2.5" width="7" height="7" rx="1" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>';
  const ICON_RESTORE = '<svg width="18" height="18" viewBox="0 0 12 12" aria-hidden="true" style="pointer-events:none;display:block">'
    + '<rect x="2.5" y="4" width="5.5" height="5.5" rx="1" stroke="currentColor" stroke-width="1.4" fill="none"/>'
    + '<path d="M5 2.5h4.5V7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>';
  const ICON_CLOSE = '<svg width="18" height="18" viewBox="0 0 12 12" aria-hidden="true" style="pointer-events:none;display:block">'
    + '<path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>';

  function mkBtn(id, title, icon) {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = id;
    b.className = 'win-btn';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = icon;
    return b;
  }

  function mount() {
    const row = document.getElementById('menu-row');
    if (!row || document.getElementById('win-btns')) return false;

    const box = document.createElement('div');
    box.id = 'win-btns';
    box.setAttribute('data-role', 'win-controls');
    box.style.cssText = 'position:fixed;top:0;right:8px;height:24px;display:flex;align-items:center;gap:2px;z-index:900;-webkit-app-region:no-drag';

    const bMin = mkBtn('win-btn-min', '最小化', ICON_MIN);
    const bMax = mkBtn('win-btn-max', '最大化', ICON_MAX);
    const bClose = mkBtn('win-btn-close', '关闭', ICON_CLOSE);
    box.appendChild(bMin); box.appendChild(bMax); box.appendChild(bClose);
    /* 【tmwdeo32p】挂到 body：菜单行是 flex，margin-left:auto 只落到行内右缘（实测 x=743）⇒ 改成 fixed 贴窗口右上角 */
    document.body.appendChild(box);

    const syncMax = (isMax) => {
      bMax.innerHTML = isMax ? ICON_RESTORE : ICON_MAX;
      bMax.title = isMax ? '还原' : '最大化';
    };
    const refresh = () => {
      if (typeof api.winState !== 'function') return;
      Promise.resolve(api.winState()).then((r) => {
        if (r && r.ok) {
          syncMax(!!r.isMaximized);
          /* frameless 才把整行当拖拽区（系统边框时不动布局） */
          try { document.body.classList.toggle("mm-frame-custom", r.frame === "custom"); } catch (e) { }
        }
      }).catch(() => { });
    };
    refresh();

    bMin.addEventListener('click', (e) => { e.stopPropagation(); if (api.winMinimize) api.winMinimize(); });
    bMax.addEventListener('click', (e) => { e.stopPropagation(); if (api.winToggleMax) Promise.resolve(api.winToggleMax()).then((r) => { if (r && r.ok) syncMax(!!r.isMaximized); }); });
    bClose.addEventListener('click', (e) => { e.stopPropagation(); if (api.winClose) api.winClose(); });

    /* 双击行**空白处** = 最大化/还原（点在菜单项/按钮上不算） */
    row.addEventListener('dblclick', (e) => {
      if (e.target.closest && (e.target.closest('.menu-label, button, input, a, #win-btns'))) return;
      if (api.winToggleMax) Promise.resolve(api.winToggleMax()).then((r) => { if (r && r.ok) syncMax(!!r.isMaximized); });
    });
    return true;
  }

  MM.winControls = { mount: mount };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { if (!mount()) setTimeout(mount, 400); });
  } else if (!mount()) {
    setTimeout(mount, 400);
  }
})();
