/* ============================================================
 * tests/embed-smil-allowlist.test.js —— SVG 块的 SMIL 放行白名单（卡 `tmw5049m9` 第 1 条）
 * ------------------------------------------------------------
 * 判据（四条）：
 *   ① 放行：`animate` / `animateTransform` / `animateMotion` / `set` / `mpath` +
 *      最小属性集（attributeName/from/to/values/dur/begin/repeatCount/fill/calcMode/keyTimes…）
 *      —— 不该被剥，且 `strips[]` 为空。
 *   ② 三禁不变：`script`（整棵子树）/ `on*` 事件属性 / 远程 `href`。
 *   ③ 白名单之外的动画元素（`animateColor` 这类）整段剥掉，并在 `strips[]` 记 `smil:tag:*`。
 *   ④ 动画元素上的非白名单属性逐个剥（`data-*` 等），记 `smil:attr`；允许的属性原样留。
 * ============================================================ */
import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const HL = require('../src/html-whitelist.js');

const stubEl = () => ({
  style: {}, dataset: {}, childNodes: [], setAttribute() {}, getAttribute() { return null; },
  removeAttribute() {}, appendChild() {}, removeChild() {}, querySelector() { return null; },
  querySelectorAll() { return []; }, addEventListener() {}
});
const doc = {
  getElementById: () => null, querySelectorAll: () => [], querySelector: () => null,
  createElement: stubEl, createElementNS: stubEl, body: stubEl(), documentElement: { getAttribute: () => null }
};
let MM = null;
beforeAll(() => {
  const win = { MM: {}, MMHtmlWhitelist: HL, document: doc, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  win.window = win;
  ['mindmap-adapter.js', 'embed-block.js'].forEach((f) => {
    const src = fs.readFileSync(path.resolve('renderer', f), 'utf8');
    new Function('window', 'document', src)(win, doc);
  });
  MM = win.MM;
});

const kindCount = (strips, prefix) => strips.filter((s) => String(s.kind).indexOf(prefix) === 0)
  .reduce((n, s) => n + s.count, 0);

describe('SVG SMIL 放行白名单', () => {
  it('① 放行：五个动画元素 + 最小属性集，不剥任何东西', () => {
    const src = '<svg width="40" height="40"><rect width="10" height="10" fill="#123456">'
      + '<animate attributeName="x" from="0" to="30" dur="1s" repeatCount="indefinite" fill="freeze" calcMode="linear"/>'
      + '<animateTransform attributeName="transform" type="rotate" from="0" to="90" dur="2s"/>'
      + '<set attributeName="fill" to="#abcdef" begin="0s"/>'
      + '<animateMotion path="M0,0 L10,10" dur="1s"><mpath href="#p"/></animateMotion>'
      + '</rect><path id="p" d="M0,0 L1,1"/></svg>';
    const r = MM.embedSanitizeSvg(src);
    expect(r.ok).toBe(true);
    expect(r.strips).toEqual([]);
    expect(r.svg).toContain('<animate ');
    expect(r.svg).toContain('<animateTransform ');
    expect(r.svg).toContain('<set ');
    expect(r.svg).toContain('<mpath ');
  });

  it('② 三禁不变：script 整棵剥、on* 剥、远程 href 清空', () => {
    const src = '<svg width="40" height="40"><script>alert(1)</script>'
      + '<rect width="10" height="10" onload="alert(1)">'
      + '<animate attributeName="x" from="0" to="9" dur="1s" begin="click"/>'
      + '</rect><image href="https://example.com/a.png"/></svg>';
    const r = MM.embedSanitizeSvg(src);
    expect(r.ok).toBe(true);
    expect(r.svg).not.toMatch(/<script/i);
    expect(r.svg).not.toMatch(/\son[a-z]+\s*=/i);
    expect(r.svg).not.toContain('https://example.com');
    expect(kindCount(r.strips, 'tag:script')).toBeGreaterThanOrEqual(1);
    expect(kindCount(r.strips, 'attr:on*')).toBeGreaterThanOrEqual(1);
    expect(kindCount(r.strips, 'url')).toBeGreaterThanOrEqual(1);
  });

  it('③ 白名单之外的动画元素整段剥（animateColor），并记 smil:tag', () => {
    const src = '<svg width="40" height="40"><rect width="10" height="10" fill="#123456">'
      + '<animateColor attributeName="fill" from="#000" to="#fff" dur="1s"/></rect></svg>';
    const r = MM.embedSanitizeSvg(src);
    expect(r.ok).toBe(true);
    expect(r.svg).not.toMatch(/animateColor/i);
    expect(kindCount(r.strips, 'smil:tag:animateColor')).toBe(1);
  });

  it('④ 动画元素上的非白名单属性逐个剥（data-* / onclick），允许的留', () => {
    const src = '<svg width="40" height="40"><rect width="10" height="10" fill="#123456">'
      + '<animate attributeName="x" from="0" to="30" dur="1s" data-evil="1" onclick="alert(1)"/></rect></svg>';
    const r = MM.embedSanitizeSvg(src);
    expect(r.ok).toBe(true);
    expect(r.svg).not.toContain('data-evil');
    expect(r.svg).not.toMatch(/onclick/i);
    expect(r.svg).toContain('attributeName="x"');
    expect(r.svg).toContain('dur="1s"');
    expect(kindCount(r.strips, 'smil:attr')).toBeGreaterThanOrEqual(1);
  });
});

describe('受控 @keyframes（队列第 2 条）', () => {
  it('放行：只有 from/to/NN% + 安全属性的 @keyframes 原样保留（strips 为空）', () => {
    const src = '<svg width="40" height="40"><style>'
      + '@keyframes spin { from { transform: rotate(0deg); opacity: 0 } to { transform: rotate(360deg); opacity: 1 } }'
      + '</style><rect width="10" height="10" fill="#123456"/></svg>';
    const r = MM.embedSanitizeSvg(src);
    expect(r.ok).toBe(true);
    expect(r.svg).toContain('@keyframes spin');
    expect(r.svg).toContain('transform: rotate(360deg)');
    expect(r.strips).toEqual([]);
  });

  it('拒绝：@import / url() / expression() 与白名单外的属性整段丢', () => {
    const bads = [
      '<style>@import url("https://x/a.css");</style>',
      '<style>@keyframes x { from { background: url(https://x/a.png) } }</style>',
      '<style>@keyframes y { from { transform: expression(alert(1)) } }</style>',
      '<style>@keyframes z { from { color: red } }</style>'
    ];
    for (const style of bads) {
      const r = MM.embedSanitizeSvg('<svg width="40" height="40">' + style + '<rect width="10" height="10" fill="#123456"/></svg>');
      expect(r.ok).toBe(true);
      expect(r.svg).not.toMatch(/@import|url\s*\(|expression/i);
      expect(kindCount(r.strips, 'style:keyframes')).toBe(1);
    }
  });

  it('拒绝：@keyframes 之外的选择器规则不许夹带（body{display:none}）', () => {
    const src = '<svg width="40" height="40"><style>body { display: none }</style><rect width="10" height="10" fill="#123456"/></svg>';
    const r = MM.embedSanitizeSvg(src);
    expect(r.ok).toBe(true);
    expect(r.svg).not.toContain('display: none');
    expect(kindCount(r.strips, 'style:keyframes')).toBe(1);
  });
  /* 【tmw5asmk7】补"会放过真违规"的那一向：白名单只管**属性名**，值里的危险 scheme 必须另判。
   * 实测旧实现：`<animate attributeName="href" to="javascript:alert(1)">` 能原样出现在输出里。 */
  it('拒绝：SMIL 的 to/values 指向 javascript: ⇒ 整元素剥掉且输出里搜不到该 scheme', () => {
    const src = '<svg width="40" height="40"><animate attributeName="href" to="javascript:alert(1)"/><rect width="10" height="10" fill="#123456"/></svg>';
    const r = MM.embedSanitizeSvg(src);
    expect(r.ok).toBe(true);
    expect(r.svg).not.toMatch(/javascript\s*:/i);
    expect(kindCount(r.strips, 'smil:url')).toBe(1);
  });

  it('合法：SMIL 只改颜色/时长 ⇒ 不剥、不记 smil:url', () => {
    const src = '<svg width="40" height="40"><animate attributeName="fill" to="red" dur="2s"/></svg>';
    const r = MM.embedSanitizeSvg(src);
    expect(r.ok).toBe(true);
    expect(r.svg).toContain('<animate');
    expect(kindCount(r.strips, 'smil:url')).toBe(0);
  });
});
