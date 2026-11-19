/* renderer/dock-toggle.js — 选项栏「停靠面板」按钮的接线（卡 tmwcx52u8）
 * ============================================================
 * 为什么单独一个文件、而不是塞进 `app-core.js` 的 `bindDshSidebar()`：
 *   那个函数是**条件接线**（`window.desktop.on` 在才绑、小窗档不绑），本轮取数时实测到
 *   "页面上 `MM.bindDshSidebar` 根本不存在 ⇒ 我的监听器从没挂上"这一档 —— 按钮就成了摆设。
 *   这颗按钮只是"发一条既有通道 + 回读真值同步选中态"，**不依赖侧栏那套布局订阅**，
 *   独立接线最稳（与 `selection-ai.js` 同一个做法）。
 *
 * 纪律：
 *   · 开关只走 `desktop.dsh.toggleDock()` ⇒ 主进程 `dshSidebar.toggleDockPanel()`（既有实现，不新写第二套）；
 *   · 选中态**回读真值**（`desktop.dsh.status().dockOpen`），也吃 `dsh-sidebar:layout` 事件；
 *   · 不碰面板几何/开关语义，不碰 DSH 侧栏的 ➖/❌。
 */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  function btn() { return document.getElementById('btn-dock-toggle'); }

  function sync(open) {
    const b = btn();
    if (!b) return;
    b.classList.toggle('is-on', !!open);
    b.setAttribute('aria-pressed', open ? 'true' : 'false');
    b.title = open ? '停靠面板（已打开 · Ctrl+Shift+D）' : '停靠面板（Ctrl+Shift+D）';
  }

  /** 回读主进程真值再同步（不在本地猜"刚才应该是开了"） */
  function refresh() {
    const d = window.desktop;
    if (!(d && d.dsh && typeof d.dsh.status === 'function')) return Promise.resolve(false);
    return Promise.resolve(d.dsh.status()).then((s) => {
      const open = !!(s && s.dockOpen);
      sync(open);
      return open;
    }).catch(() => false);
  }

  /* 【tmwnbvfj4】内部储备功能：默认**不给用户看**（CSS 默认 display:none）。
   * 只有主进程的 AIM_DEV_DOCK=1 时，才给 <html> 打 data-dev-dock="1" 让按钮显出来。
   * 接线与实现照旧（不删），只是没有入口。 */
  function applyDevFlag() {
    try {
      const d = window.desktop;
      if (!(d && d.app && typeof d.app.devFlags === "function")) return;
      Promise.resolve(d.app.devFlags()).then((f) => {
        if (f && f.devDock) document.documentElement.setAttribute("data-dev-dock", "1");
      }).catch(() => { });
    } catch (e) { }
  }

  function wire() {
    applyDevFlag();
    const b = btn();
    if (!b || b.__dockWired) return false;
    b.__dockWired = true;
    b.addEventListener('click', () => {
      const d = window.desktop;
      if (!(d && d.dsh && typeof d.dsh.toggleDock === 'function')) {
        if (MM.setStatus) /* 已删红字（A 类） */;
        return;
      }
      d.dsh.toggleDock();
      /* 面板开关是主进程做的，状态要回读；两个时机都试一次（立刻 + 稍后）避免抢在几何提交前读 */
      setTimeout(refresh, 60);
      setTimeout(refresh, 260);
    });
    refresh();
    return true;
  }

  /* 主进程每次改布局/开关都会发这个事件 ⇒ 顺手同步（送不到也没关系，点击时会回读） */
  try {
    if (window.desktop && typeof window.desktop.on === 'function') {
      window.desktop.on('dsh-sidebar:layout', (info) => { if (info && info.dockOpen !== undefined) sync(info.dockOpen); });
    }
  } catch (e) { /* 通道没接也不影响点击路径 */ }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();

  MM.dockToggle = { sync: sync, refresh: refresh, wire: wire };
})();
