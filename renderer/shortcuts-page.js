/* renderer/shortcuts-page.js — 「快捷键速查」页（卡 tmwc31odl · P1-1）
 * ============================================================
 * 一条纪律：**页面里不许有任何硬编码的快捷键**。
 *   · 数据来源 = `desktop.menu.accelerators()`（主进程遍历 `Menu.getApplicationMenu()`，
 *     即 `main.js` 那份 template 建出来的真菜单）⇒ accelerator 只有一个家，改一处页面就跟着变；
 *   · 判据：本文件里**不许出现任何形如「修饰键+字母」的字面量**（组合键只从 ipc 数据里来）；
 *   · 没有 accelerator 的菜单项**不显示**（主进程已经过滤，这里也不再补）。
 *
 * 打开方式：帮助 → 快捷键速查（主进程 `win.webContents.send('app:open-shortcuts')`）。
 * 渲染：一个 `.overlay` + 现造 DOM（与「边的说明」对话框同一套皮），**不往 index.html 铺静态骨架**
 * （那会多出一处永远不用的节点）。样式跟随主题：全部用既有 CSS 变量（浅/深色自动适配）。
 */
(function () {
  'use strict';
  const MM = window.MM || (window.MM = {});

  let ov = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function close() {
    if (!ov) return;
    ov.style.display = 'none';
    if (ov.parentNode) ov.parentNode.removeChild(ov);
    ov = null;
  }

  /** 把 ipc 数据画成一页（分组 + 两列：名称 / 组合键） */
  function paint(data) {
    const groups = (data && data.groups) || [];
    let body = '';
    groups.forEach((g) => {
      if (!g.items || !g.items.length) return;
      body += '<section class="sc-group">'
        + '<div class="sc-group-title">' + esc(g.label) + ' <span class="sc-count">' + g.items.length + '</span></div>';
      g.items.forEach((it) => {
        const path = (it.path && it.path.length) ? it.path.join(' › ') + ' › ' : '';
        body += '<div class="sc-row">'
          + '<span class="sc-name">' + esc(path + it.label) + '</span>'
          + '<span class="sc-key">' + esc(it.accelerator) + '</span>'
          + '</div>';
      });
      body += '</section>';
    });
    const total = (data && data.total) || 0;
    ov.innerHTML = '<div class="sc-page" role="dialog" aria-label="快捷键速查">'
      + '<div class="sc-head">'
      + '<div class="sc-title">快捷键速查</div>'
      + '<div class="sc-hint">共 ' + total + ' 条 · 来自菜单（帮助 → 快捷键速查）· Esc 关闭</div>'
      + '</div>'
      + '<div class="sc-body">' + (body || '<div class="sc-empty">菜单里没有带快捷键的项</div>') + '</div>'
      + '<div class="sc-foot"><button class="sc-close" type="button">关闭</button></div>'
      + '</div>';
    const btn = ov.querySelector('.sc-close');
    if (btn) btn.addEventListener('click', close);
    /* 点空白处关闭（点页面本身不关） */
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
    document.addEventListener('keydown', onKey);
  }

  function onKey(e) {
    if (!ov) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  }

  function openWith(data) {
    close();
    ov = document.createElement('div');
    ov.className = 'overlay sc-overlay';
    ov.id = 'mm-shortcuts';
    ov.style.display = 'flex';
    document.body.appendChild(ov);
    paint(data || { total: 0, groups: [] });
    return { ok: true, total: (data && data.total) || 0 };
  }

  /** 打开页面（**唯一入口**）：先取数据再画；取不到就**响亮说**，不弹一个空壳 */
  function openShortcuts() {
    const d = window.desktop;
    const api = d && d.menu && d.menu.accelerators;
    if (!api) {
      if (MM.setStatus) MM.setStatus('这个版本没有快捷键数据通道（api 未接）', true);
      return Promise.resolve({ ok: false, reason: 'no-api' });
    }
    return Promise.resolve(api()).then((data) => {
      if (!data || data.ok === false) {
        if (MM.setStatus) MM.setStatus('取快捷键数据失败：' + ((data && data.reason) || '未知原因'), true);
        return { ok: false, reason: (data && data.reason) || 'unknown' };
      }
      const r = openWith(data);
      if (MM.setStatus) MM.setStatus('快捷键速查：' + r.total + ' 条', false);
      return r;
    }).catch((e) => {
      if (MM.setStatus) MM.setStatus('取快捷键数据失败：' + ((e && e.message) || e), true);
      return { ok: false, reason: String((e && e.message) || e) };
    });
  }

  MM.openShortcuts = openShortcuts;
  MM.closeShortcuts = close;

  /* 主进程「帮助 → 快捷键速查」点下来的那一拍 */
  try {
    if (window.desktop && typeof window.desktop.on === 'function') {
      window.desktop.on('app:open-shortcuts', () => { openShortcuts(); });
    }
  } catch (e) { /* 通道没接也不影响手点入口（MM.openShortcuts） */ }
})();
