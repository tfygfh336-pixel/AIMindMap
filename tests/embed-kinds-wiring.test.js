/* ============================================================
 * tests/embed-kinds-wiring.test.js —— **接线**判据（2026-11-06 新增四种块）
 * ------------------------------------------------------------
 * 为什么单独立一个文件：`chart.js` / `embed-ui.js` / `embed-sandbox.js` 各自的单测只证明
 * "模块自己能干"，证明不了"embed-block **把正文带给了**它"。历史上正好栽在这条缝上：
 * chart 的 radar/gauge/sankey 一开始只回传 `{chart,title,data}` ⇒ 数据是好的、块里却显示
 * 「渲染失败：radar 需要 axes」（**数据对、界面说错**）。本文件钉的就是这条缝。
 *
 * 手法与 `tests/embed-layered-slots.test.js` 同一套：渲染层是 IIFE，用假 `window`/`document`
 * 按**产品加载顺序**装进来（chart → embed-ui → embed-sandbox → embed-block），然后只调纯函数
 * `MM.embedOf(node)` —— 真渲染仍由真帧验，这里只判"交给渲染层的那份 spec 对不对"。
 * ============================================================ */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const stubEl = () => ({
  style: {}, dataset: {}, childNodes: [],
  setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
  appendChild() {}, removeChild() {}, querySelector() { return null; },
  querySelectorAll() { return []; }, addEventListener() {}
});
const stubDoc = {
  getElementById: () => null, querySelectorAll: () => [], querySelector: () => null,
  createElement: stubEl, createElementNS: stubEl, body: stubEl()
};

let MM = null;
beforeAll(() => {
  const win = { MM: {}, document: stubDoc };
  win.window = win;
  /* 顺序＝index.html 的真实顺序：三个模块先于 embed-block（embed-block 在取它们时不做异步加载） */
  ['mindmap-adapter.js', 'chart.js', 'embed-ui.js', 'embed-sandbox.js', 'embed-block.js'].forEach((f) => {
    const src = fs.readFileSync(path.resolve('renderer', f), 'utf8');
    /* 第三个参数 self：这几个 IIFE 用  取根，
     * 在 new Function 里 this 是 globalThis ⇒ 模块会装到 globalThis 而不是假 window（找不到就红）。 */
    new Function('window', 'document', 'self', src)(win, stubDoc, win);
  });
  MM = win.MM;
});

const nodeWith = (embed) => ({ id: 'n1', data: { embed: Object.assign({ w: 320, h: 200 }, embed) } });

describe('图表三型：正文必须原样带进 spec（不能只剩 chart）', () => {
  it('radar：spec 里有 axes + series', () => {
    const info = MM.embedOf(nodeWith({ kind: 'chart', chart: 'radar',
      axes: ['速度', '稳定', '覆盖'], series: [{ name: 'A', values: [8, 6, 9] }] }));
    expect(info.ok).toBe(true);
    expect(info.spec.chart).toBe('radar');
    expect(info.spec.axes.length).toBe(3);
    expect(info.spec.series[0].values).toEqual([8, 6, 9]);
  });

  it('gauge：spec 里有 min/max/value', () => {
    const info = MM.embedOf(nodeWith({ kind: 'chart', chart: 'gauge', min: 0, max: 100, value: 70 }));
    expect(info.ok).toBe(true);
    expect(info.spec.min).toBe(0);
    expect(info.spec.max).toBe(100);
    expect(info.spec.value).toBe(70);
  });

  it('sankey：spec 里有 nodes + links', () => {
    const info = MM.embedOf(nodeWith({ kind: 'chart', chart: 'sankey',
      nodes: [{ id: 'a' }, { id: 'b' }], links: [{ source: 'a', target: 'b', value: 3 }] }));
    expect(info.ok).toBe(true);
    expect(info.spec.nodes.length).toBe(2);
    expect(info.spec.links[0].value).toBe(3);
  });

  it('坏形状仍给「原因」（不是静默画空图）', () => {
    const bad = MM.embedOf(nodeWith({ kind: 'chart', chart: 'radar', axes: ['a'], series: [{ values: [1] }] }));
    expect(bad.ok).toBe(false);
    expect(String(bad.reason)).toMatch(/轴/);
  });
});

describe('交互块 ui：spec 就是 normalize 的结果', () => {
  it('tabs：ok + spec.ui/spec.items 都在', () => {
    const info = MM.embedOf(nodeWith({ kind: 'ui', ui: 'tabs',
      items: [{ id: 'a', label: '甲', body: 'A' }, { id: 'b', label: '乙', body: 'B' }] }));
    expect(info.ok).toBe(true);
    expect(info.spec.ui).toBe('tabs');
    expect(info.spec.items.length).toBe(2);
  });

  it('未知 ui：ok=false 且原因是「只认 …」', () => {
    const info = MM.embedOf(nodeWith({ kind: 'ui', ui: 'buttonz', items: [{ id: 'a' }] }));
    expect(info.ok).toBe(false);
    expect(String(info.reason)).toMatch(/只认/);
  });
});

describe('沙箱块 sandbox：spec 带 html + 字节数；外部引用在 embedOf 就被拦', () => {
  it('自包含 HTML ⇒ ok + spec.bytes 有值', () => {
    const info = MM.embedOf(nodeWith({ kind: 'sandbox', html: '<button>点我</button>' }));
    expect(info.ok).toBe(true);
    expect(info.spec.html).toContain('<button>');
    expect(info.spec.bytes).toBeGreaterThan(0);
  });

  it('https 引用 ⇒ ok=false 且原因含「禁外部」', () => {
    const info = MM.embedOf(nodeWith({ kind: 'sandbox', html: '<img src="https://x/y.png">' }));
    expect(info.ok).toBe(false);
    expect(String(info.reason)).toMatch(/禁/);
  });

  it('sandbox 的 sandbox 属性是 allow-scripts（最小集）', () => {
    const SB = (typeof globalThis !== 'undefined' && globalThis.MMEmbedSandbox) || null;
    const CS = require('../renderer/embed-sandbox.js');
    expect(CS.SANDBOX_ATTR).toBe('allow-scripts');
    expect(SB ? SB.SANDBOX_ATTR : 'allow-scripts').toBe('allow-scripts');
  });
});
