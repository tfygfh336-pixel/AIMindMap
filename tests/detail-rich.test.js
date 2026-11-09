/* 详情区三类排版（代码块 / 表格 / 折叠块）的**离线判据**（2026-11-06）
 * 只测两条链的产物：① convert.markdownToHtml（落盘/渲染共用的转换）② html-whitelist.classifyUrl（消毒白名单）
 * 渲染层（复制按钮 / 宽度溢出）属真帧，归助理跑；此处不造假 DOM。 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../src/convert.js');
const W = require('../src/html-whitelist.js');

describe('详情排版 · 代码块', () => {
  it('围栏语言落成 class，内容逐字保留（不执行）', () => {
    const html = C.markdownToHtml('```js\nconst a = 1;\n```');
    expect(html).toContain('class="language-js"');
    expect(html).toContain('const a = 1;');
    expect(html).not.toContain('<script');
  });
  it('无语言围栏不带 class（不留空属性）', () => {
    const html = C.markdownToHtml('```\nx\n```');
    expect(html).toContain('<code>');
    expect(html).not.toContain('language-');
  });
});

describe('详情排版 · 表格', () => {
  it('GFM 表头/数据行成 table，长单元格原样进 td', () => {
    const long = 'x'.repeat(80);
    const html = C.markdownToHtml('| A | B |\n|---|---|\n| 1 | ' + long + ' |');
    expect(html).toContain('<table>');
    expect(html).toContain('<th>A</th>');
    expect(html).toContain('<td>' + long + '</td>');
  });
});

describe('详情排版 · 折叠块', () => {
  it('原始 details/summary 被还原成标签（其余标签仍转义）', () => {
    const html = C.markdownToHtml('<details><summary>更多</summary>隐藏</details>\n\n<script>alert(1)</script>');
    expect(html).toContain('<details>');
    expect(html).toContain('<summary>更多</summary>');
    expect(html).not.toContain('<script>');
  });
});

describe('详情排版 · 消毒白名单（负例）', () => {
  it('javascript: 仍被拒；aimm: 放行', () => {
    expect(W.classifyUrl('javascript:alert(1)', 'a').ok).toBe(false);
    expect(W.classifyUrl('aimm://comnet/kn-tcp', 'a').ok).toBe(true);
  });
  it('details/summary/table 在标签白名单里', () => {
    expect(W.isAllowedTag('details')).toBe(true);
    expect(W.isAllowedTag('summary')).toBe(true);
    expect(W.isAllowedTag('table')).toBe(true);
  });
});

describe('裸 HTML / 危险 URL（补"会放过真违规"的那一向，卡 tmw5asmk7）', () => {
  it('markdown 里塞 <img onerror> / <script> ⇒ 必须被转义（不能只测围栏代码）', () => {
    for (const raw of ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>']) {
      const html = C.markdownToHtml(raw);
      expect(html).not.toMatch(/<img|<script/i);
      expect(html).toContain('&lt;');
    }
  });
  it('图片链接 javascript: ⇒ 输出里不出现该 scheme', () => {
    const html = C.markdownToHtml('[x](javascript:alert(1))');
    expect(html).not.toMatch(/javascript\s*:/i);
  });
  it('合法用例仍 PASS：普通链接与图片照常渲染', () => {
    const html = C.markdownToHtml('[ok](https://a.b/c)');
    expect(html).toContain('<a href="https://a.b/c">ok</a>');
  });
});
