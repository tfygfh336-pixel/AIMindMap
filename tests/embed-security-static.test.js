/* ============================================================
 * tests/embed-security-static.test.js —— **安全面的静态硬门禁**（2026-11-06）
 * ------------------------------------------------------------
 * 为什么要有：runtime 判据只能证明"这条路径没出事"，证明不了"下次改代码时不会被悄悄拆掉"。
 * 这个文件把安全面的四条**写死在源码里**，谁想拆就得先改这个测试：
 *   ① 沙箱/交互两个渲染模块**不许出现** `innerHTML` / `eval(` / `new Function`；
 *   ② 沙箱 iframe 的 sandbox 属性**不许**出现 `allow-same-origin`（一给就等于同源、IPC 面全开）；
 *   ③ 帧级 CSP **不许**出现 `unsafe-eval`，且必须有 `connect-src 'none'`（禁网）；
 *   ④ `renderer/index.html` **不许**引外部脚本/外部样式（禁网不只在帧里，宿主页面也一样）。
 * 判别力：把 embed-ui.js 的 createElement 换成 innerHTML ⇒ ①红；
 *         把 SANDBOX_ATTR 加 allow-same-origin ⇒ ②红；把 connect-src 换成 * ⇒ ③红。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p) => fs.readFileSync(path.resolve(p), 'utf8');
/** 去掉注释再查（源码里**注释**会正当提到 unsafe-eval / innerHTML 这些词，
 *  直接 grep 源码会把说明文字判成违规） */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const SANDBOX_SRC = stripComments(read('renderer/embed-sandbox.js'));
const UI_SRC = stripComments(read('renderer/embed-ui.js'));
const HTML_SRC = read('renderer/index.html');

describe('① 两个渲染模块不许有脚本注入面', () => {
  it('embed-sandbox.js：无 innerHTML / eval( / new Function', () => {
    expect(SANDBOX_SRC).not.toMatch(/\.innerHTML\s*=/);
    expect(SANDBOX_SRC).not.toMatch(/\beval\s*\(/);
    expect(SANDBOX_SRC).not.toMatch(/new\s+Function\s*\(/);
  });

  it('embed-ui.js：无 innerHTML / eval( / new Function', () => {
    expect(UI_SRC).not.toMatch(/\.innerHTML\s*=/);
    expect(UI_SRC).not.toMatch(/\beval\s*\(/);
    expect(UI_SRC).not.toMatch(/new\s+Function\s*\(/);
  });
});

describe('② sandbox 属性最小集（源码级）', () => {
  it("SANDBOX_ATTR 里没有 allow-same-origin / forms / popups / top-navigation", () => {
    const m = /const SANDBOX_ATTR = '([^']*)'/.exec(SANDBOX_SRC);
    expect(m).toBeTruthy();
    const attr = m[1];
    ['allow-same-origin', 'allow-forms', 'allow-popups', 'allow-top-navigation', 'allow-modals'].forEach((bad) => {
      expect(attr).not.toContain(bad);
    });
    expect(attr).toContain('allow-scripts');
  });
});

describe('③ 帧级 CSP：禁网、禁 eval（源码级）', () => {
  it("有 connect-src 'none'，没有 unsafe-eval", () => {
    expect(SANDBOX_SRC).toMatch(/connect-src 'none'/);
    expect(SANDBOX_SRC).not.toMatch(/unsafe-eval/);
  });
});

describe('④ 宿主页面不引外部资源', () => {
  it('index.html 里没有 <script src="http…"> 或 <link href="http…">', () => {
    expect(HTML_SRC).not.toMatch(/<script[^>]+src\s*=\s*["']\s*https?:/i);
    expect(HTML_SRC).not.toMatch(/<link[^>]+href\s*=\s*["']\s*https?:/i);
  });

  it('新增的三个模块都以本地相对路径加载（sandbox/ui/chart 都在 index.html 里）', () => {
    ['embed-sandbox.js', 'embed-ui.js', 'chart.js'].forEach((f) => {
      expect(HTML_SRC).toContain('<script src="' + f + '"></script>');
    });
  });
});
