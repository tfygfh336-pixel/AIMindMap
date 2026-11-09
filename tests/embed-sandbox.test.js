/* ============================================================
 * tests/embed-sandbox.test.js —— 沙箱 HTML 块（`embed.kind:'sandbox'`）的**安全面判据**
 * ------------------------------------------------------------
 * 口径＝安全评审 TM-4TXV3E 的 A 方案（iframe sandbox + 帧级 CSP）。本文件钉六件事：
 *   ① 上限**单一真源**：`renderer/embed-sandbox.js` 的 LIMITS.maxBytes === `src/schema.js` 的 EMBED_SANDBOX_LIMIT；
 *   ② 三个负例**逐个被拒并给原因原文**：外部脚本、`javascript:` 伪协议、`file://`；
 *   ③ 帧级 CSP：有 `connect-src 'none'`、**没有 `unsafe-eval`**、没有 `allow-same-origin`；
 *   ④ sandbox 属性 = **只有 allow-scripts**（最小集，不许叠加）；
 *   ⑤ 体积上限：超一个字节就拒（不截断），且按 **UTF-8 字节**算（中文一个字算 3）；
 *   ⑥ 渲染：成功走 iframe(sandbox+srcdoc)、失败走「渲染失败：原因」（不白屏）。
 * 判别力：把 SANDBOX_ATTR 加成 'allow-scripts allow-same-origin' ⇒ ④ 红；
 *         把 connect-src 换成 * ⇒ ③ 红；把 RULES 里 https 那条删掉 ⇒ ② 红。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import SB from '../renderer/embed-sandbox.js';
import Schema from '../src/schema.js';

function makeDoc() {
  function El(tag) {
    return {
      tagName: String(tag).toUpperCase(),
      children: [], attrs: Object.create(null), style: {}, _text: '',
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; },
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
      get textContent() { return this._text; },
      set textContent(v) { this._text = String(v); this.children.length = 0; }
    };
  }
  return { createElement: (t) => El(t) };
}

describe('① 上限单一真源', () => {
  it('渲染层 LIMITS.maxBytes === 契约侧 EMBED_SANDBOX_LIMIT', () => {
    expect(SB.LIMITS.maxBytes).toBe(Schema.EMBED_SANDBOX_LIMIT);
  });
});

describe('② 三个负例逐个被拒，且给原因原文', () => {
  it('<script src="https://…"> 被拒', () => {
    const r = SB.scan('<script src="https://evil.example/x.js"></script>');
    expect(r.ok).toBe(false);
    expect(r.reasons.join('；')).toMatch(/禁外部脚本/);
  });

  it('javascript: 被拒', () => {
    const r = SB.scan('<a href="javascript:alert(1)">x</a>');
    expect(r.ok).toBe(false);
    expect(r.reasons.join('；')).toMatch(/javascript:/);
  });

  it('file:// 被拒', () => {
    const r = SB.scan('<img src="file:///C:/secret.png">');
    expect(r.ok).toBe(false);
    expect(r.reasons.join('；')).toMatch(/file:\/\//);
  });

  it('普通自包含 HTML 通过（含按钮/滑块等可交互控件）', () => {
    const html = '<button onclick="this.textContent=\'点了\'">点我</button>'
      + '<input type="range" min="0" max="10" value="3">'
      + '<input type="checkbox"> <div class="tabs">甲</div>';
    expect(SB.scan(html).ok).toBe(true);
    expect(SB.normalize({ html: html }).ok).toBe(true);
  });
});

describe('③ 帧级 CSP：禁网、禁 eval', () => {
  it("有 connect-src 'none' / default-src 'none'，且没有 unsafe-eval", () => {
    expect(SB.FRAME_CSP).toContain("connect-src 'none'");
    expect(SB.FRAME_CSP).toContain("default-src 'none'");
    expect(SB.FRAME_CSP).not.toContain('unsafe-eval');
  });

  it('CSP 元标签写在 srcdoc 的 head 里（先于正文）', () => {
    const doc = SB.buildSrcdoc('<b>x</b>');
    expect(doc).toMatch(/<meta http-equiv="Content-Security-Policy"/);
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<body>'));
  });
});

describe('④ sandbox 最小集', () => {
  it('只有 allow-scripts（不许 allow-same-origin / forms / popups / top-navigation）', () => {
    expect(SB.SANDBOX_ATTR).toBe('allow-scripts');
    ['allow-same-origin', 'allow-forms', 'allow-popups', 'allow-top-navigation', 'allow-modals'].forEach((bad) => {
      expect(SB.SANDBOX_ATTR).not.toContain(bad);
    });
  });

  it('渲染出的 iframe 带 sandbox=allow-scripts + referrerpolicy=no-referrer', () => {
    const doc = makeDoc();
    const el = SB.render(doc, { html: '<button>x</button>' }, {});
    const f = el.children[0];
    expect(f.tagName).toBe('IFRAME');
    expect(f.getAttribute('sandbox')).toBe('allow-scripts');
    expect(f.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(String(f.srcdoc)).toContain("connect-src 'none'");
  });
});

describe('⑤ 体积上限（按 UTF-8 字节，超一字节就拒）', () => {
  it('刚好等于上限 ⇒ 通过；多 1 字节 ⇒ 拒并说清两个数', () => {
    const okHtml = 'x'.repeat(SB.LIMITS.maxBytes);
    expect(SB.normalize({ html: okHtml }).ok).toBe(true);
    const big = SB.normalize({ html: okHtml + 'y' });
    expect(big.ok).toBe(false);
    expect(big.reason).toMatch(/65537/);
    expect(big.reason).toMatch(/65536/);
  });

  it('中文按 3 字节算（按字符算会低估，这里钉住真实口径）', () => {
    expect(SB.byteLength('中')).toBe(3);
    expect(SB.byteLength('ab')).toBe(2);
  });
});

describe('⑥ 渲染：失败也要把原因写出来（不白屏）', () => {
  it('外部 URL ⇒ data-mm-sandbox-error=1 且文本含「渲染失败」', () => {
    const doc = makeDoc();
    const el = SB.render(doc, { html: '<img src="https://x/y.png">' }, {});
    expect(el.getAttribute('data-mm-sandbox-error')).toBe('1');
    expect(el.children[0].textContent).toMatch(/渲染失败/);
    expect(el.children[0].textContent).toMatch(/禁/);
  });

  it('空内容 ⇒ 拒（空块写进去就是一片空白）', () => {
    expect(SB.normalize({ html: '   ' }).ok).toBe(false);
    expect(SB.normalize({ html: '   ' }).reason).toMatch(/html 为空/);
  });
});
