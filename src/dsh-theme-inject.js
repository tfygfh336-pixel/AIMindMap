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
   * **映射表（唯一真源）** —— 每一行 = 一个 DSH 变量从哪个语义 token 来。
   *
   * 口径（四条，改之前先读）：
   *   ① \`from\` 只能是我们 skins CSS 里**真存在**的令牌（\`--bg/--surface/--line/--line-control/--text/--sub/--accent/--accent-ink/--danger\`），
   *      不新增颜色、不编值；
   *   ② \`exact:true\` = 语义一一对应；\`false\` = **借最近的一档**（\`why\` 必填，写清借的是谁的什么）；
   *   ③ \`group\` 只用于读数分组（底/文字/线/按钮与品牌/状态/圆角/字号）；
   *   ④ 对不上的不硬凑 —— 列进下面的 \`GAPS\`（"无对应，保持 DSH 默认" + 为什么）。
   */
  const TABLE = [
    /* ── 底 / 面 ─────────────────────────────────────────────── */
    { group: '底', to: '--dsw-alias-bg-base', from: '--bg', exact: true },
    { group: '底', to: '--dsw-alias-bg-layer-1', from: '--surface', exact: true },
    { group: '底', to: '--dsw-alias-bg-layer-2', from: '--surface', exact: false, why: 'DSH 的浮层底：我们无独立语义 ⇒ 用卡片底' },
    { group: '底', to: '--dsw-alias-bg-layer-3', from: '--surface', exact: false, why: '三级底（凹槽/菜单）：同上' },
    { group: '底', to: '--dsw-alias-bg-overlay', from: '--bg', exact: false, why: '浮层遮罩底：无独立语义 ⇒ 用页面底' },
    { group: '底', to: '--dsw-alias-bg-skeleton', from: '--surface', exact: false, why: '骨架屏：无独立语义 ⇒ 用卡片底（比页面底更接近"占位块"）' },
    { group: '底', to: '--dsw-alias-bg-multi-select', from: '--surface', exact: false, why: '多选高亮底：无独立语义 ⇒ 用卡片底（不借 --accent，避免大面积染强调色）' },
    { group: '底', to: '--dsw-alias-bg-document-selection', from: '--accent', exact: false, why: '文档选区：借强调色（选区本就该是强调色的淡档；我们没有淡档令牌）' },
    /* 【卡 tmwdkecqa · 真机反推】DSH 的**输入卡片**类 `.uV2eYG_card` 读的是
     * `background: var(--dsw-specific-input-major)`（light = neutral-bluish-00 = #ffffff，
     * dark = -850）⇒ 与 `--dsw-alias-bg-layer-1` **无关**，所以输入框底三套都白。 */
    { group: '底', to: '--dsw-specific-input-major', from: '--surface', exact: true },
    { group: '底', to: '--dsw-specific-login-input', from: '--surface', exact: false, why: '登录框底：同一个"输入底"语义，DSH 另起了一个名' },

    /* ── 文字 ────────────────────────────────────────────────── */
    { group: '文字', to: '--dsw-alias-label-primary', from: '--text', exact: true },
    { group: '文字', to: '--dsw-alias-label-secondary', from: '--sub', exact: true },
    { group: '文字', to: '--dsw-alias-label-tertiary', from: '--sub', exact: false, why: '第三档：我们只有 text/sub 两档 ⇒ 复用 sub（不编第三个灰）' },
    { group: '文字', to: '--dsw-alias-label-dimmed', from: '--sub', exact: false, why: '弱化文字：同上，复用 sub' },
    { group: '文字', to: '--dsw-alias-label-caption', from: '--sub', exact: false, why: '说明文字：同上，复用 sub' },
    { group: '文字', to: '--dsw-alias-label-primary-foreground', from: '--accent-ink', exact: true, why: '主按钮上的字：我们叫 --accent-ink，语义相同' },
    { group: '文字', to: '--dsw-alias-label-primary-inverted', from: '--accent-ink', exact: false, why: '反色文字：借"强调底上的字"（深底浅字，方向一致）' },
    { group: '文字', to: '--dsw-alias-brand-text', from: '--accent', exact: true },

    /* ── 线 ──────────────────────────────────────────────────── */
    { group: '线', to: '--dsw-alias-border-l1', from: '--line', exact: true },
    { group: '线', to: '--dsw-alias-border-l2', from: '--line-control', exact: true },
    { group: '线', to: '--dsw-alias-border-l3', from: '--line-control', exact: false, why: '第三档线：我们只有 line/line-control 两档 ⇒ 复用控件描边' },
    { group: '线', to: '--dsw-alias-border-l4', from: '--line-control', exact: false, why: '第四档线：同上' },

    /* ── 按钮与品牌 ──────────────────────────────────────────── */
    { group: '按钮与品牌', to: '--dsw-alias-brand-primary', from: '--accent', exact: true },
    { group: '按钮与品牌', to: '--dsw-alias-brand-primary-invert', from: '--accent-ink', exact: false, why: '品牌反色：借强调底上的字' },
    { group: '按钮与品牌', to: '--dsw-alias-button-primary-fill', from: '--accent', exact: true },
    { group: '按钮与品牌', to: '--dsw-alias-button-primary-hover', from: '--accent', exact: false, why: '主按钮 hover：我们没有独立 hover 色 ⇒ 用同色（按下态由 DSH 自己的透明叠加表现）' },
    { group: '按钮与品牌', to: '--dsw-alias-button-primary-dimmed', from: '--accent', exact: false, why: '主按钮弱化：同上' },
    { group: '按钮与品牌', to: '--dsw-alias-button-elevated-fill', from: '--surface', exact: false, why: '浮起按钮底：借卡片底' },
    { group: '按钮与品牌', to: '--dsw-alias-button-floating-fill', from: '--surface', exact: false, why: '浮动按钮底：同上' },
    { group: '按钮与品牌', to: '--dsw-alias-button-floating-hover', from: '--surface', exact: false, why: '浮动按钮 hover：同上（无独立 hover 色）' },
    { group: '按钮与品牌', to: '--dsw-alias-button-contrast-fill', from: '--text', exact: false, why: '对比按钮底：借正文色（它是"和底色相反的实心块"）' },
    /* 【卡 tmwdkecqa · 真机反推】DSH 的**发送按钮**类 `.uV2eYG_primary` 读的是
     * `background: var(--dsw-alias-button-info-fill)`（hover 读 `-info-hover`），
     * 而 `-info-fill` 的定义指向 `--dsw-static-deepseek-500` = #4176e6 ⇒ 我们原来只覆盖
     * `button-primary-fill`，那个类**根本不读它**（这就是「三套都是 #4176e6」的原因）。 */
    { group: '按钮与品牌', to: '--dsw-alias-button-info-fill', from: '--accent', exact: false, why: '发送按钮读的是 info 档（不是 primary 档）⇒ 借强调色' },
    { group: '按钮与品牌', to: '--dsw-alias-button-info-hover', from: '--accent', exact: false, why: '同上（hover 档）；我们没有独立 hover 色' },

    /* ── 状态（只映射能对上的） ──────────────────────────────── */
    { group: '状态', to: '--dsw-alias-state-error-primary', from: '--danger', exact: true, why: 'DSH 用 state-error-* 表示危险色；我们叫 --danger' },
    { group: '状态', to: '--dsw-alias-state-error-secondary', from: '--danger', exact: false, why: '危险色第二档：我们只有单一 --danger ⇒ 复用' },

    /* ── 圆角（数值由 tokens.css 的三档逐条对齐） ────────────── */
    { group: '圆角', to: '--dsw-radius-xs', literal: '4px', why: '＝我们的 --r-chip（4px），数值相等 ⇒ 只声明归属，不改值' },
    { group: '圆角', to: '--dsw-radius-sm', literal: '8px', why: '＝我们的 --r-card（8px）' },

    /* ── 字号（DSH 的 6 档与我们的 6 档数值恰好一致 ⇒ 仍写一份，保证"皮肤改了就跟着变"） ── */
    { group: '字号', to: '--dsw-font-xxs-12-font-size', literal: '12px', why: '＝我们的 --fs-meta' },
    { group: '字号', to: '--dsw-font-xxs-strong-12-font-size', literal: '12px', why: '同上（strong 档）' },
    { group: '字号', to: '--dsw-font-xs-13-font-size', literal: '13px', why: '＝我们的 --fs-control' },
    { group: '字号', to: '--dsw-font-xs-strong-13-font-size', literal: '13px', why: '同上（strong 档）' },
    { group: '字号', to: '--dsw-font-s-14-font-size', literal: '14px', why: '＝我们的 --fs-body' },
    { group: '字号', to: '--dsw-font-s-strong-14-font-size', literal: '14px', why: '同上（strong 档）' },
    { group: '字号', to: '--dsw-font-base-16-font-size', literal: '16px', why: '＝我们的 --fs-title' },
    { group: '字号', to: '--dsw-font-base-strong-16-font-size', literal: '16px', why: '同上（strong 档）' },
    { group: '字号', to: '--dsw-font-l-20-font-size', literal: '20px', why: '＝我们的 --fs-section' },
    { group: '字号', to: '--dsw-font-xl-24-font-size', literal: '24px', why: '＝我们的 --fs-page' }
  ];

  /**
   * **缺口清单**：DSH 有、我们**没有对应语义**（或对应了会明显失真）⇒ 保持 DSH 默认。
   * 每条都写"为什么不动"—— 这一栏是给下一个人看的，不是免责声明。
   */
  const GAPS = [
    { to: '--dsw-alias-bg-mask-1..3 / bg-mask-drop / bg-mask-photo', why: '半透明蒙层（rgba 黑/白叠色）。我们只有不透明的 --bg ⇒ 套上去会变成实心色块，把"蒙层"变"遮罩板"，明显失真 ⇒ 不动' },
    { to: '--dsw-alias-bg-module-platform / bg-document-preview', why: '模块平台底板 / 文档预览底：我们无对应语义 ⇒ 不动' },
    { to: '--dsw-alias-label-primary-bluish / label-shimmer / label-deep-diving(-shimmer)', why: '品牌蓝字、微光字、深潜字：属于 DSH 自己的品牌表达，我们没有对应 token ⇒ 不动' },
    { to: '--dsw-alias-border-l2-darkmode-thin / border-inverted / border-inverted2', why: '暗色细线、反色线：无对应语义；反色线若套 --line-control 会在深底上变糊 ⇒ 不动' },
    { to: '--dsw-alias-button-ghost-active-fill / -border / -hover', why: '幽灵按钮是"透明 + 叠加"形态，套不透明色会变成实心按钮（语义反了）⇒ 不动' },
    { to: '--dsw-alias-button-info-fill / -hover / button-tool-bar-fill(-invisible)', why: '信息按钮与工具栏按钮：我们没有 info / toolbar 两个语义 ⇒ 不动' },
    { to: '--dsw-alias-state-success-* / state-warn-*', why: '**我们 skins 里没有成功/警告色**（只有 --danger）⇒ 编一个就是造色，不动；要覆盖得先在 tokens 里新建 --success / --warn' },
    { to: '--dsw-alias-state-business-* / state-idle-*', why: '业务态 / 空闲态：DSH 专有语义，我们无对应 ⇒ 不动' },
    { to: '--dsw-alias-file-* / markdown-* / interactive-* / scrollbar-* / onboarding-*', why: '文件类型色、Markdown 语法色（与代码高亮绑定）、交互态、滚动条、引导卡片：都属 DSH 自己的表达层；我们无对应语义 ⇒ 一律不动' },
    { to: '--dsw-radius-md(12) / lg(16) / xl(20) / panel(28)', why: '我们只有 4/6/8 三档 + 胶囊；DSH 的 12/16/20/28 没有对应值 ⇒ 不硬凑（凑了就是"看起来改了、其实是错的档"）' },
    { to: '—（我们的 --r-control：6px）', why: 'DSH 圆角档位是 4/8/12/16/20/28，**没有 6px** ⇒ 6px 无处安放；硬套 xs(4) 或 sm(8) 都会让控件描边视觉变样 ⇒ 保持 DSH 默认' },
    { to: '--dsw-font-*（字体族）', why: '字体族属品牌字体（Montserrat 等），我们没定义字体族 ⇒ 不动（只映射字号档）' },
    { to: '--dsw-static-*', why: '**色板原值**：改它等于重画 DSH 的整条色阶，会波及我们没覆盖到的组件 ⇒ 只覆盖 alias 层' },
    { to: '--dsw-gradient-* / --dsw-shadow-* / --dsw-elevation-*', why: 'DSH 品牌渐变、阴影与层级：我们 skins 里没有对应 token ⇒ 不动' }
  ];

  /** 必需变量（单测逐条钉住：少一个就红）—— 每个分组至少一条，防"某一组整组漏了" */
  const REQUIRED = [
    /* 底 */ '--dsw-alias-bg-base', '--dsw-alias-bg-layer-1', '--dsw-alias-bg-layer-2', '--dsw-alias-bg-layer-3',
    '--dsw-specific-input-major', '--dsw-specific-login-input',   /* 输入框/登录框底（tmwdkecqa） */
    '--dsw-alias-bg-overlay', '--dsw-alias-bg-skeleton',
    /* 文字 */ '--dsw-alias-label-primary', '--dsw-alias-label-secondary', '--dsw-alias-label-tertiary',
    '--dsw-alias-label-dimmed', '--dsw-alias-label-caption', '--dsw-alias-label-primary-foreground',
    /* 线 */ '--dsw-alias-border-l1', '--dsw-alias-border-l2', '--dsw-alias-border-l3', '--dsw-alias-border-l4',
    /* 按钮与品牌 */ '--dsw-alias-brand-primary', '--dsw-alias-button-primary-fill',
    '--dsw-alias-button-primary-hover', '--dsw-alias-button-elevated-fill', '--dsw-alias-button-floating-fill',
    '--dsw-alias-button-info-fill', '--dsw-alias-button-info-hover',   /* 发送按钮读的是 info 档（tmwdkecqa） */
    /* 状态 */ '--dsw-alias-state-error-primary',
    /* 圆角 */ '--dsw-radius-xs', '--dsw-radius-sm',
    /* 字号 */ '--dsw-font-s-14-font-size', '--dsw-font-xxs-12-font-size'
  ];

  /** 回读校验的 5 个代表变量（注入后各读一次计算值，任一不等 ⇒ 响亮报） */
  const SAMPLES = [
    '--dsw-alias-bg-base',
    '--dsw-alias-label-primary',
    '--dsw-alias-border-l1',
    '--dsw-alias-button-primary-fill',
    '--dsw-radius-sm'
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
    'modern/light': { '--bg': '#fbfbfc', '--surface': '#ffffff', '--line': '#e3e5e8', '--line-control': '#7b828c', '--text': '#111417', '--sub': '#565d66', '--accent': '#2459d8', '--accent-ink': '#ffffff', '--danger': '#c62a2f' },
    'modern/dark': { '--bg': '#101214', '--surface': '#191c1f', '--line': '#2a2e33', '--line-control': '#868d97', '--text': '#e9ecef', '--sub': '#a0a8b3', '--accent': '#5b9bff', '--accent-ink': '#101214', '--danger': '#ff7a7f' }
  };

  function keyOf(skin, theme) { return String(skin) + '/' + String(theme); }

  function tokensOf(skin, theme) {
    const t = SKIN_TOKENS[keyOf(skin, theme)];
    if (!t) throw new TypeError('dsh-theme-inject: 未知主题 ' + keyOf(skin, theme) + '（合法：' + Object.keys(SKIN_TOKENS).join(' / ') + '）');
    return t;
  }

  /** 一套主题 → `{dshVar: cssValue}`（TABLE 顺序；literal 行直接用字面量） */
  function varsOf(skin, theme) {
    const t = tokensOf(skin, theme);
    const out = {};
    TABLE.forEach(function (r) {
      if (out[r.to] !== undefined) return;
      if (r.literal !== undefined) { out[r.to] = r.literal; return; }
      if (t[r.from] !== undefined) out[r.to] = t[r.from];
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
    const all = varsOf(skin, theme);
    const samples = {};
    SAMPLES.forEach(function (k) { if (all[k] !== undefined) samples[k] = all[k]; });
    return { expect: all, samples: samples, attr: buildBodyAttr(theme), theme: keyOf(skin, theme) };
  }

  return {
    SKINS: SKINS,
    THEMES: THEMES,
    TABLE: TABLE,
    GAPS: GAPS,
    SAMPLES: SAMPLES,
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
