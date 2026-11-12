/* ============================================================
 * src/dsh-theme-inject.js —— 把 AI MindMap 的 6 套主题（3 skin × 2 theme）翻成
 *                           内置 DSH 页面能吃的 CSS 变量覆盖（卡 tmwd72cqz · 第一步：纯函数层）
 * ------------------------------------------------------------
 * 为什么要有这一层：DSH 的主题不在配置文件里，而是 `body{--dsw-alias-*:…}` +
 *   `body[data-ds-dark-theme]{…}` 两套 CSS 变量（依据：`.review/20261112-内置DSH主题/调研.md` §1.2）。
 *   我们只覆盖 **alias（语义）层**，不动 `--dsw-static-*` 色板 —— 换皮不换骨架。
 *
 * ## 口径（三条，缺一条就会漂）
 *   ① **色值不手抄**：真实取值来自 `renderer/skins/<skin>.css` 的
 *      `html[data-skin="X"][data-theme="light|dark"]` 块。本模块把它们**内联成一张表**
 *      （因为这里要求 **零 IO**：不读盘、不需要 fs），而 `tests/dsh-theme-inject.test.js`
 *      会**重新解析那几个 CSS 文件**并与这张表逐值比对 ⇒ 任何一边改了没同步，测试立刻红。
 *   ② **只用 `parseSkinCss()` 一套解析实现**：测试不复写正则，直接调本模块的同一个函数。
 *   ③ **只产出变量覆盖**：`body[data-ds-dark-theme]` 这段由调用方决定加不加（见 `buildBodyAttr`），
 *      本模块的 `buildThemeCss` 只写 `body { --dsw-alias-*: … }` 一条选择器。
 *
 * ## 与 DSH 的对齐（调研 §4 的映射）
 *   `--bg → bg-base`、`--surface → bg-layer-1`、`--text → label-primary`、
 *   `--sub → label-secondary`、`--accent → brand-primary`、`--line → border-l1`、
 *   `--line-control → border-l2`、`--danger → state-error-primary`
 *   DSH 侧的 `bg-layer-2/-3`、`bg-overlay`、`label-tertiary` 我们**没有独立语义色** ⇒
 *   按"最近档 + 说明"派生（见 `DERIVED` 表里的 `why`），不假装有。
 *
 * ⚠️ 本模块**零 IO**：不 require fs/path、不读 dsh-home、不改任何文件。
 * ============================================================ */
'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMDshThemeInject = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** 3 皮 × 2 档 = 6 套（顺序即面板里的展示顺序） */
  const SKINS = ['paper', 'blueprint', 'modern'];
  const THEMES = ['light', 'dark'];

  /**
   * **8 个语义色 → DSH 变量**（唯一的映射表）。
   * `from` = 我们 skins CSS 里的变量名；`to` = DSH 的 alias 变量名。
   * `why` 非空 = **不是一一对应**，写清依据（对抗"看起来能对就对上"）。
   */
  const MAP = [
    { from: '--bg', to: '--dsw-alias-bg-base', why: '' },
    { from: '--surface', to: '--dsw-alias-bg-layer-1', why: '' },
    { from: '--text', to: '--dsw-alias-label-primary', why: '' },
    { from: '--sub', to: '--dsw-alias-label-secondary', why: '' },
    { from: '--accent', to: '--dsw-alias-brand-primary', why: '' },
    { from: '--accent', to: '--dsw-alias-button-primary-fill', why: 'DSH 的 button-primary-fill 默认就指向 brand-primary，这里显式写一份让回读可判' },
    { from: '--line', to: '--dsw-alias-border-l1', why: '' },
    { from: '--line-control', to: '--dsw-alias-border-l2', why: '' },
    { from: '--danger', to: '--dsw-alias-state-error-primary', why: 'DSH 用 state-error-* 表示危险色；我们只有单一 --danger ⇒ 只对 primary 一档' },
  ];

  /**
   * **派生项**：DSH 有、我们没有独立语义色的变量。
   * 用"最近的一个我们有的色"派生，并在这里写明理由；不给就是不给，不编。
   */
  const DERIVED = [
    { to: '--dsw-alias-bg-layer-2', base: '--surface', why: 'DSH 的浮层底：我们无独立语义 ⇒ 用卡片底' },
    { to: '--dsw-alias-bg-layer-3', base: '--surface', why: 'DSH 的三级底（凹槽/菜单）：同上，用卡片底' },
    { to: '--dsw-alias-bg-overlay', base: '--bg', why: '遮罩底：我们无独立语义 ⇒ 用页面底（深色下差异最小）' },
    { to: '--dsw-alias-label-tertiary', base: '--sub', why: '第三档文字：我们只有 text/sub 两档 ⇒ 复用 sub（不编第三个灰）' },
    { to: '--dsw-alias-label-primary-foreground', base: '--accent-ink', why: '主按钮上的字：我们叫 --accent-ink，语义相同' },
  ];

  /** 必需变量（单测逐条钉住：少一个就红） */
  const REQUIRED = [
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-bg-overlay',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-label-tertiary',
    '--dsw-alias-border-l1',
    '--dsw-alias-border-l2',
    '--dsw-alias-brand-primary',
    '--dsw-alias-button-primary-fill',
    '--dsw-alias-state-error-primary'
  ];

  /**
   * 从 skins CSS 文本里解析 `html[data-skin="X"][data-theme="Y"]{ --k: v; … }`。
   * **纯函数**（进文本出对象）：测试用它跟内联表比对，这就是"不手抄"的机械保证。
   * @returns {Object} `{'skin/theme': {'--bg': '#f7f4ee', …}}`
   */
  function parseSkinCss(cssText) {
    const out = {};
    const text = String(cssText == null ? '' : cssText).replace(/\/\*[\s\S]*?\*\//g, '');
    const blockRe = /html\[data-skin="([a-z-]+)"\]\[data-theme="(light|dark)"\]\s*\{([^}]*)\}/g;
    let m;
    while ((m = blockRe.exec(text))) {
      const key = m[1] + '/' + m[2];
      const vars = out[key] || (out[key] = {});
      m[3].split(';').forEach(function (decl) {
        const i = decl.indexOf(':');
        if (i < 0) return;
        const k = decl.slice(0, i).trim();
        const v = decl.slice(i + 1).trim();
        if (k.indexOf('--') === 0 && v) vars[k] = v;
      });
    }
    return out;
  }

  /**
   * **内联的皮肤色表**（3 skin × 2 theme × 9 个色）。
   * ⚠️ 它是"生成的常量"，不是手抄的权威：权威仍是 `renderer/skins/*.css`；
   *    单测会用 `parseSkinCss()` 重新解析那三个文件并与本表逐值比对 ⇒ 漂移必红。
   */
  const SKIN_TOKENS = {
    'paper/light': { '--bg': '#f7f4ee', '--surface': '#fffdf8', '--line': '#ddd5c7', '--line-control': '#847d72', '--text': '#1d1b17', '--sub': '#5b564c', '--accent': '#9c3d2e', '--accent-ink': '#fffdf8', '--danger': '#a8322a' },
    'paper/dark': { '--bg': '#1b1917', '--surface': '#242019', '--line': '#3b352c', '--line-control': '#9b9284', '--text': '#efe9dc', '--sub': '#b9b1a2', '--accent': '#d98873', '--accent-ink': '#1b1917', '--danger': '#e0776a' },
    'blueprint/light': { '--bg': '#eef1f4', '--surface': '#ffffff', '--line': '#cfd8e2', '--line-control': '#6b7783', '--text': '#12181f', '--sub': '#56616d', '--accent': '#0b62c4', '--accent-ink': '#ffffff', '--danger': '#b3261e' },
    'blueprint/dark': { '--bg': '#0f141a', '--surface': '#161d25', '--line': '#2b3542', '--line-control': '#8494a6', '--text': '#e6edf5', '--sub': '#9fb0c2', '--accent': '#4da3ff', '--accent-ink': '#0f141a', '--danger': '#ff7b72' },
    'modern/light': { '--bg': '#ffffff', '--surface': '#f7f8fa', '--line': '#e9ebef', '--line-control': '#7f858f', '--text': '#1a1d21', '--sub': '#5b616b', '--accent': '#6c4df6', '--accent-ink': '#ffffff', '--danger': '#e5484d' },
    'modern/dark': { '--bg': '#0f1013', '--surface': '#171a20', '--line': '#262a32', '--line-control': '#8d95a3', '--text': '#eef0f4', '--sub': '#a3adbd', '--accent': '#a48bff', '--accent-ink': '#0f1013', '--danger': '#ff6b70' }
  };

  function keyOf(skin, theme) { return String(skin) + '/' + String(theme); }

  function tokensOf(skin, theme) {
    const t = SKIN_TOKENS[keyOf(skin, theme)];
    if (!t) throw new TypeError('dsh-theme-inject: 未知主题 ' + keyOf(skin, theme) + '（合法：' + Object.keys(SKIN_TOKENS).join(' / ') + '）');
    return t;
  }

  /** 一套主题 → `{dshVar: cssValue}`（顺序：先 MAP 再 DERIVED，同一变量后者不覆盖前者） */
  function varsOf(skin, theme) {
    const t = tokensOf(skin, theme);
    const out = {};
    MAP.forEach(function (r) {
      if (out[r.to] === undefined && t[r.from] !== undefined) out[r.to] = t[r.from];
    });
    DERIVED.forEach(function (r) {
      if (out[r.to] === undefined && t[r.base] !== undefined) out[r.to] = t[r.base];
    });
    return out;
  }

  /**
   * 产出可直接 `insertCSS()` 的覆盖块。
   * 只写**一条** `body{…}` 选择器：dark 档的 `body[data-ds-dark-theme]` 由调用方
   * 结合 `buildBodyAttr()` 决定（这样同一个函数在两种属性状态下都能复用）。
   */
  function buildThemeCss(skin, theme) {
    const vars = varsOf(skin, theme);
    const lines = Object.keys(vars).map(function (k) { return '  ' + k + ': ' + vars[k] + ';'; });
    return '/* aimm theme: ' + keyOf(skin, theme) + ' */\nbody {\n' + lines.join('\n') + '\n}\n';
  }

  /** dark ⇒ 给 `<body>` 加 `data-ds-dark-theme`；light ⇒ null（**去掉**该属性） */
  function buildBodyAttr(theme) {
    return String(theme) === 'dark' ? 'data-ds-dark-theme' : null;
  }

  /**
   * 注入后**回读校验**用的期望表：`{ '--dsw-alias-bg-base': '#f7f4ee', … }`。
   * 与 `buildThemeCss` 同源（都走 `varsOf`）⇒ 不会出现"写的和判的不是一回事"。
   */
  function verifyCss(skin, theme) {
    return { expect: varsOf(skin, theme), attr: buildBodyAttr(theme), theme: keyOf(skin, theme) };
  }

  return {
    SKINS: SKINS,
    THEMES: THEMES,
    MAP: MAP,
    DERIVED: DERIVED,
    REQUIRED: REQUIRED,
    SKIN_TOKENS: SKIN_TOKENS,
    parseSkinCss: parseSkinCss,
    tokensOf: tokensOf,
    varsOf: varsOf,
    buildThemeCss: buildThemeCss,
    buildBodyAttr: buildBodyAttr,
    verifyCss: verifyCss
  };
});
