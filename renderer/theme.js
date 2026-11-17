/* ============================================================
 * renderer/theme.js —— 主题切换器（跟随系统 / 浅 / 深）+ 偏好持久化（卡 `tmw51gyg8`）
 * ------------------------------------------------------------
 * 口径（三条）：
 *   ① **三档**：`auto`（跟随系统）/ `light` / `dark`；`auto` 时监听 `prefers-color-scheme` 变化。
 *   ② **偏好存在本机**，不写进项目数据：`localStorage['aimm.theme']`（键名唯一，值为三档之一）。
 *      选项目/换项目/导出项目都不会带上它 —— 它只影响这台机器上的这一份界面。
 *   ③ **落地只改一个属性**：`document.documentElement.dataset.theme = 'light'|'dark'`。
 *      块与图形靠 `renderer/tokens.css` 的 `[data-theme="dark"]` 覆盖跟随；
 *      `renderer/embed-block.js` 的 MutationObserver 已经把 `data-theme` 变化转成"块重新贴主题"。
 *
 * 入口：工具栏右上角的「主题」按钮 + 弹层（三档单选）。只在渲染层，不碰项目 JSON。
 * ============================================================ */
(function (root) {
  'use strict';
  const MM = root.MM = root.MM || {};
  const MODES = Object.freeze(['auto', 'light', 'dark']);
  const KEY = 'aimm.theme';
  /* 【tmwd6j21d】肤（skin）轴：纸上账本 / 蓝图网格 / 现代。默认 **paper**（老板 2026-11-12 拍板）。
   * 与 theme 轴**正交**：skin 决定色板与形状语言，theme 决定浅/深。两者存在一起（同一份 localStorage）。 */
  const SKINS = Object.freeze(['paper', 'blueprint', 'modern']);
  const DEFAULT_SKIN = 'paper';
  const DEFAULT_THEME = 'light';   /* 老板拍板：默认 纸上账本 · 浅色 */
  const KEY_SKIN = 'aimm.skin';
  const LABEL = Object.freeze({ auto: '跟随系统', light: '浅色', dark: '深色' });

  function store() {
    try { return root.localStorage; } catch (e) { return null; }
  }
  function readPref() {
    try {
      const v = store() && store().getItem(KEY);
      return MODES.indexOf(v) >= 0 ? v : DEFAULT_THEME;
    } catch (e) { return DEFAULT_THEME; }   /* 【tmwd6j21d】与默认值同一处，别分叉 */
  }
  function writePref(mode) {
    try { if (store()) store().setItem(KEY, mode); } catch (e) { /* 无痕/禁用存储：本轮生效，下次回到 auto */ }
  }
  function osDark() {
    try { return !!(root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; }
  }
  /** 三档 → 实际生效的色档（auto 解析成 light/dark） */
  function resolve(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return osDark() ? 'dark' : 'light';
  }
  /** 【tmwd7ak8e】把当前 skin/theme 推给主进程 ⇒ 它立刻重注入内置 DSH（不等侧栏页面重载）。
   *  只推两个字符串，不带任何项目/对话内容；通道不在（旧 preload）就静默跳过。 */
  function pushToDsh() {
    try {
      const d = root.desktop;
      if (d && d.dsh && typeof d.dsh.themeChanged === "function") {
        d.dsh.themeChanged(readSkin(), resolve(readPref()));
      }
    } catch (e) { /* 推送失败不影响界面主题 */ }
  }
  MM.pushThemeToDsh = pushToDsh;
  function apply(mode) {
    const m = MODES.indexOf(mode) >= 0 ? mode : DEFAULT_THEME;
    const resolved = resolve(m);
    try {
      const de = root.document && root.document.documentElement;
      if (de) {
        de.setAttribute('data-theme', resolved);
        de.setAttribute('data-skin', readSkin());   /* 【tmwd6j21d】皮肤轴 */
        de.setAttribute('data-theme-mode', m);
      }
    } catch (e) { /* 没有 DOM（单测桩）时只返回读数 */ }
    writePref(m);
    refreshMenu();
    /* 【tmwkq9v7r】把"现在哪一档"推回主进程 ⇒ **原生菜单的勾选跟着变**。
     * 病根：「视图 ▸ 外观」三个 radio 是主进程按构建时的值画的，渲染层切档后没人告诉它 ⇒
     * 老板看到的就是"切了主题，菜单上显示还是原来那档"。skin 那条早有 skinSync，明暗这条漏了。 */
    try { if (root.desktop && root.desktop.themeSync) root.desktop.themeSync(m); } catch (e) { /* 旧 preload：静默 */ }
    pushToDsh();   /* 【tmwd7ak8e】切明暗 ⇒ 内置 DSH 立即跟随 */
    return { mode: m, theme: resolved };
  }

  /* ---- 皮肤（skin）轴：读写 + 应用 ---- */
  function readSkin() {
    try {
      var v = store() && store().getItem(KEY_SKIN);
      return SKINS.indexOf(v) >= 0 ? v : DEFAULT_SKIN;
    } catch (e) { return DEFAULT_SKIN; }
  }
  function applySkin(skin) {
    /* 【tmwde1ahz】切皮后把菜单勾选同步给主进程（菜单是主进程构建的，它不会自己知道） */
    try { if (root.desktop && root.desktop.skinSync) root.desktop.skinSync(skin); } catch (e) { /* 忽略 */ }
    var k = SKINS.indexOf(skin) >= 0 ? skin : DEFAULT_SKIN;
    try {
      var de = root.document && root.document.documentElement;
      if (de) de.setAttribute('data-skin', k);
    } catch (e) { /* 无 DOM 的桩 */ }
    try { if (store()) store().setItem(KEY_SKIN, k); } catch (e) { /* 无痕模式：本轮生效 */ }
    pushToDsh();   /* 【tmwd7ak8e】切皮肤 ⇒ 内置 DSH 立即跟随 */
    return k;
  }
  MM.applySkin = applySkin;
  MM.skin = readSkin;
  MM.SKINS = SKINS.slice();

  let menuEl = null;
  function refreshMenu() {
    if (!menuEl) return;
    const cur = readPref();
    menuEl.querySelectorAll('[data-mm-theme-mode]').forEach(function (b) {
      const on = b.getAttribute('data-mm-theme-mode') === cur;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.setAttribute('data-mm-theme-on', on ? '1' : '0');
    });
    const label = menuEl.querySelector('[data-mm-theme-label]');
    if (label) label.textContent = LABEL[cur];
  }
  function toggleMenu(force) {
    if (!menuEl) return;
    const open = force === undefined ? !menuEl.hasAttribute('data-mm-theme-open') : !!force;
    if (open) menuEl.setAttribute('data-mm-theme-open', '1'); else menuEl.removeAttribute('data-mm-theme-open');
  }

  /** 造入口：工具栏右上角的「主题」按钮 + 三档弹层。幂等（重复调只造一次）。 */
  function mountMenu(doc) {
    const d = doc || root.document;
    if (!d || !d.getElementById || menuEl) return menuEl;
    const bar = d.getElementById('toolbar');
    if (!bar) return null;
    const wrap = d.createElement('div');
    wrap.className = 'mm-theme-menu';
    wrap.setAttribute('data-mm-theme-menu', '1');
    const btn = d.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-theme';
    btn.className = 'mm-theme-btn';
    btn.title = '主题：跟随系统 / 浅色 / 深色（只记在本机，不写进项目）';
    btn.innerHTML = '主题 · <span data-mm-theme-label>' + LABEL[readPref()] + '</span>';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleMenu();
      btn.setAttribute('aria-expanded', menuEl.hasAttribute('data-mm-theme-open') ? 'true' : 'false');
    });
    const pop = d.createElement('div');
    pop.className = 'mm-theme-pop';
    pop.setAttribute('role', 'menu');
    MODES.forEach(function (m) {
      const b = d.createElement('button');
      b.type = 'button';
      b.className = 'mm-theme-opt';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('data-mm-theme-mode', m);
      b.textContent = LABEL[m];
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        apply(m);
        toggleMenu(false);
        btn.setAttribute('aria-expanded', 'false');
      });
      pop.appendChild(b);
    });
    wrap.appendChild(btn);
    wrap.appendChild(pop);
    bar.appendChild(wrap);
    menuEl = wrap;
    if (d.addEventListener) {
      d.addEventListener('click', function () { toggleMenu(false); btn.setAttribute('aria-expanded', 'false'); });
      d.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { toggleMenu(false); btn.setAttribute('aria-expanded', 'false'); }
      });
    }
    refreshMenu();
    return wrap;
  }

  /** 启动：读偏好 → 应用 → 挂入口 → auto 档监听系统变化。幂等。 */
  let inited = false;
  function init(doc) {
    if (inited) return { mode: readPref(), theme: resolve(readPref()) };
    inited = true;
    const r = apply(readPref());
    try {
      if (root.matchMedia) {
        const mq = root.matchMedia('(prefers-color-scheme: dark)');
        if (mq && typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', function () { if (readPref() === 'auto') apply('auto'); });
        }
      }
    } catch (e) { /* 没有 matchMedia 就不自动跟随，不影响手动三档 */ }
    /* 【tmw90mtv8】工具栏那枚「主题 · 跟随系统」chip 已删（老板：移进「视图」菜单）⇒ 不再 mountMenu。
     * 菜单点击由主进程发 `app:theme-mode` 过来，这里**只调既有的 apply()** —— 不另写一套实现。 */
    try {
      if (window.desktop && window.desktop.on) {
        window.desktop.on('app:theme-mode', function (m) { apply(m); });
        /* 【tmwd6j21d】视图 ▸ 皮肤 三项：只调 applySkin()，与上面三档正交、不互相覆盖。 */
        window.desktop.on('app:skin', function (k) { applySkin(k); if (MM.onSkinChange) { try { MM.onSkinChange(k); } catch (e) { } } });
      }
    } catch (e) { /* 没有通道就不订阅 */ }
    try {
      if (window.desktop && window.desktop.themeSync) window.desktop.themeSync(readPref());
      /* 【tmwde1ahz】皮肤的勾选态也要对齐（菜单是主进程构建的，它不会自己知道渲染层切过皮） */
      if (window.desktop && window.desktop.skinSync) window.desktop.skinSync(readSkin());
      /* 【tmwdeo32p】标题栏 overlay：开了才让顶部行变拖拽区（降级时不动布局） */
      if (window.desktop && window.desktop.onTitlebarOverlay) {
        window.desktop.onTitlebarOverlay(function (p) {
          try { document.body.classList.toggle('mm-tb-overlay', !!(p && p.on)); } catch (e) { }
        });
      }
    } catch (e) { /* 同步失败不影响主题本身 */ }
    return r;
  }

  /* 【tmwedhrlr】**冷启动兜底**：老板要求「默认 = 纸上账本 · 浅色」必须能用读数证明。
   * 病根：这两个属性只在 `init()`（DOMContentLoaded 里）由 `apply()` 写上；冷启动的探针若在
   * 那之前读 `documentElement.dataset`，拿到的是 null —— 「默认 paper/light」无法自证，
   * 且任何「读 data-skin 再决定行为」的代码会拿到 null（连线色 / jsMind 线色重读都受影响）。
   * 这里在**脚本加载时**就把默认值落到 <html> 上：只写属性、**不写偏好**（不改变「用户没选过」
   * 的语义）；`init()` 之后仍按保存值覆盖（apply / applySkin 都照旧）。 */
  (function coldDefaultAttrs() {
    try {
      var de = root.document && root.document.documentElement;
      if (!de) return;
      if (!de.getAttribute("data-skin")) de.setAttribute("data-skin", readSkin());
      if (!de.getAttribute("data-theme")) de.setAttribute("data-theme", resolve(readPref()));
      if (!de.getAttribute("data-theme-mode")) de.setAttribute("data-theme-mode", readPref());
    } catch (e) { /* 没有 DOM / 存储被禁：交给 init() */ }
  })();
  MM.theme = {
    MODES: MODES,
    KEY: KEY,
    read: readPref,
    resolve: resolve,
    apply: apply,
    init: init,
    mountMenu: mountMenu,
    current: function () { return { mode: readPref(), theme: resolve(readPref()) }; }
  };
})(typeof self !== 'undefined' ? self : this);
