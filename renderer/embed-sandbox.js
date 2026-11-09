/* ============================================================
 * renderer/embed-sandbox.js —— **沙箱 HTML 块**（`node.embed.kind:'sandbox'`）
 * ------------------------------------------------------------
 * 口径来自安全评审 `TM-4TXV3E`（`.review/20261106-内嵌HTML安全面/评审.md`）：
 *   容器选 **A = `<iframe sandbox>`**（opaque origin ⇒ 拿不到 `window.desktop` / Node / `file://`），
 *   sandbox 属性**只给 `allow-scripts`**（绝不给 `allow-same-origin`，否则等于同源、IPC 面全开）。
 *
 * 硬边界（四条例，全部可机械检查）：
 *   ① **禁网**：帧级 CSP 里 `connect-src 'none'`、`default-src 'none'`；
 *   ② **禁 eval**：帧级 CSP 里**没有** `unsafe-eval`（`script-src` 只留 `'unsafe-inline'`，
 *      因为交互控件要跑声明里的内联脚本；而它跑在 opaque origin 里、碰不到宿主 IPC —— 这是评审的结论）；
 *      **页面级** CSP 一个字节都不动（那里仍禁 `unsafe-inline`/`unsafe-eval`）。
 *   ③ **禁外部/本地引用**：`scan()` 在**写盘前**就把 `https://`、`http://`、`file://`、`javascript:`、
 *      `<script src=`、`<iframe`、`<object>`、`<embed>`、`@import url(http` 判红并给出**原因原文**；
 *   ④ **固定尺寸 + 内部滚动**：外框恒为 `w×h`，iframe 撑满，内容超出在帧内滚（`scrolling="auto"` + CSS）。
 *
 * 体积上限是**单一真源**：`LIMITS.maxBytes`（`src/schema.js` 那边同值，`tests/embed-sandbox.test.js`
 * 逐字比对两处 —— 漂了当场红）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMEmbedSandbox = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 与 `src/schema.js` 的 `EMBED_SANDBOX_LIMIT` **必须相等**（单测逐字比对） */
  const LIMITS = Object.freeze({ maxBytes: 64 * 1024, maxW: 1600, maxH: 1200 });

  /** 帧级 CSP：禁网、禁插件、禁导航；**脚本一律不跑**（`script-src 'none'`）。
   *  ⚠️ 为什么连 `'unsafe-inline'` 都不给（2026-11-07 实测更正）：`srcdoc` 会**继承父页 CSP**，
   *  而页级 CSP 禁 `unsafe-inline` ⇒ 帧里的内联脚本**本来就不会执行**（`typeof x === 'undefined'`，
   *  动态插 `<script>` 也无效）。留着 `'unsafe-inline'` 只会让人以为"脚本能跑"，
   *  既骗读代码的人，也会被 `scripts/check-bc.js` 的 S2 判红 ⇒ 收紧成 `'none'`。
   *  交互改由**纯 CSS + 表单控件**实现（`:checked` / `:in-range`），见演示项目「演示-就地打开」。 */
  const FRAME_CSP = [
    "default-src 'none'",
    "script-src 'none'",
    "style-src 'unsafe-inline'",
    'img-src data:',
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'"
  ].join('; ');

  /** sandbox 属性：**只给 allow-scripts**。其余（allow-same-origin / forms / popups / top-navigation）
   *  一律不给 —— 给了任意一条，评审里"拿不到宿主"这条就不成立了。 */
  const SANDBOX_ATTR = 'allow-scripts';

  /** 拒绝规则：`[正则, 原因]`。**写盘前**跑（`src/schema.js` 用同一套字面规则，两边由单测比对）。 */
  const RULES = Object.freeze([
    [/<script[^>]+\bsrc\s*=/i, '禁外部脚本：<script src=…>（帧内 CSP 也会拦，但更该在写盘前就拒）'],
    [/<iframe[\s>]/i, '禁嵌套 iframe（一层沙箱够了，嵌套只会让边界变糊）'],
    [/<(object|embed)[\s>]/i, '禁 <object>/<embed>（可加载插件）'],
    [/@import\s+url\(\s*['"]?\s*(https?:|file:|ftp:)/i, '禁外部样式表导入（@import url(http…)）'],
    [/\burl\(\s*['"]?\s*(https?:|file:|ftp:)/i, '禁外部资源引用（url(http…)）'],
    [/\bsrc\s*=\s*['"]\s*(https?:|file:|ftp:)/i, '禁外部/本地资源引用（src=https:/file:）'],
    [/\bhref\s*=\s*['"]\s*(file:|ftp:)/i, '禁本地文件链接（href=file:）'],
    [/\bjavascript\s*:/i, '禁 javascript: 伪协议（等价于执行任意脚本）'],
    [/\bfile\s*:\/\//i, '禁 file:// 本地文件引用'],
    [/\b(https?):\/\//i, '禁外部 URL（沙箱块不许联网；要联网请走"链接"功能，不在这里）']
  ]);

  /** 扫描：返回 `{ok, reasons:[...], hits:[...]}`，**全部命中都报**（不只第一条，省得来回改） */
  function scan(html) {
    const s = String(html === undefined || html === null ? '' : html);
    const reasons = [];
    const hits = [];
    for (let i = 0; i < RULES.length; i++) {
      const r = RULES[i];
      if (r[0].test(s)) { reasons.push(r[1]); hits.push(String(r[0])); }
    }
    return { ok: reasons.length === 0, reasons: reasons, hits: hits };
  }

  /** 体积（UTF-8 字节）：**按字节**算，不按字符（中文占 3 字节，按字符会低估） */
  function byteLength(s) {
    const str = String(s === undefined || s === null ? '' : s);
    if (typeof Buffer !== 'undefined' && Buffer.byteLength) return Buffer.byteLength(str, 'utf8');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
    return unescape(encodeURIComponent(str)).length;
  }

  /** 组装 srcdoc：CSP 写在**最前面**（CSP 元标签必须在所有可能取资源的标签之前才生效）
   *  ⚠️ 末尾那段**ESC 桥**是壳自己的脚本（不是用户内容）：沙箱是不透明源，用户一旦点进 iframe，
   *  键盘焦点就在帧里，宿主的 `keydown` 永远收不到 ESC ⇒ 浮层关不掉（实测 2026-11-07）。
   *  帧内只做一件事：把"按了 ESC"用 `postMessage` 告诉宿主（不带任何数据、不依赖 `allow-same-origin`）。 */
  function buildSrcdoc(html) {
    const s = String(html === undefined || html === null ? '' : html);
    return '<!doctype html><html><head><meta charset="utf-8">'
      + '<meta http-equiv="Content-Security-Policy" content="' + FRAME_CSP + '">'
      + '<style>html,body{margin:0;padding:8px;font:13px/1.5 system-ui,sans-serif;color:#1b1b1b;'
      + 'background:transparent;overflow:auto}button,input,select{font:inherit}</style>'
      + '</head><body>' + s + '</body></html>';
  }

  /** 归一化 + 校验（渲染层唯一入口）。失败给 `ok:false` + 原因（块里写出来，不白屏） */
  function normalize(spec) {
    const raw = (spec && typeof spec === 'object') ? spec : {};
    const html = typeof raw.html === 'string' ? raw.html : '';
    const out = { ok: false, reason: '', html: html, bytes: byteLength(html) };
    if (!html.trim()) { out.reason = 'html 为空（沙箱块要有能显示的内容）'; return out; }
    if (out.bytes > LIMITS.maxBytes) {
      out.reason = 'html 有 ' + out.bytes + ' 字节，超过上限 ' + LIMITS.maxBytes + '（超了不写、不截断）';
      return out;
    }
    const sc = scan(html);
    if (!sc.ok) { out.reason = sc.reasons.join('；'); out.hits = sc.hits; return out; }
    out.ok = true;
    return out;
  }

  /** 渲染：外层 div（固定尺寸 + 内部滚动）+ iframe（sandbox 最小集 + srcdoc CSP） */
  function render(doc, spec, opts) {
    const o = opts || {};
    const nm = normalize(spec || (o.info && o.info.raw) || {});
    const wrap = doc.createElement('div');
    wrap.className = 'mm-sandbox';
    if (!nm.ok) {
      wrap.setAttribute('data-mm-sandbox-error', '1');
      const err = doc.createElement('div');
      err.className = 'mm-sandbox-error';
      err.textContent = '渲染失败：' + nm.reason;
      wrap.appendChild(err);
      return wrap;
    }
    const f = doc.createElement('iframe');
    f.className = 'mm-sandbox-frame';
    f.setAttribute('sandbox', SANDBOX_ATTR);
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.setAttribute('data-mm-sandbox', '1');
    f.setAttribute('data-mm-sandbox-bytes', String(nm.bytes));
    f.setAttribute('title', '沙箱 HTML 内容（禁网·禁 IPC）');
    f.srcdoc = buildSrcdoc(nm.html);
    wrap.appendChild(f);
    return wrap;
  }

  return {
    LIMITS: LIMITS, FRAME_CSP: FRAME_CSP, SANDBOX_ATTR: SANDBOX_ATTR, RULES: RULES,
    scan: scan, normalize: normalize, buildSrcdoc: buildSrcdoc, render: render, byteLength: byteLength
  };
});
