/* ============================================================
 * tests/embed-chart-narrow-spec.test.js —— **反例判据**（判据自己的判别力证明）
 * ------------------------------------------------------------
 * 背景：`tmw54bxwq`/`tmw54bxps` 那条"chart 块级差异 3/8"的根因是**中间层把 spec 重建成了窄对象**
 * （`buildBlock` 只传 `{chart,title,data}`）。修完之后 `0/8` 差异是绿 —— 但"0/8 绿"有另一种
 * 假绿方式：**块根本没渲染**。所以这里补一组反例，证明判据真的会红：
 *   给 `MM.embedOf` 喂**窄 spec**（只有 chart 名，没有正文）⇒ 必须 `ok:false` 且原因里点名缺什么；
 *   喂完整 spec ⇒ 必须 `ok:true` 且 spec 里三型正文都在。
 * 这组反例同时也是"如果有人把 buildBlock/embedOf 改回窄对象"的第一道闸。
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
  ['mindmap-adapter.js', 'chart.js', 'embed-ui.js', 'embed-sandbox.js', 'embed-block.js'].forEach((f) => {
    const src = fs.readFileSync(path.resolve('renderer', f), 'utf8');
    new Function('window', 'document', 'self', src)(win, stubDoc, win);
  });
  MM = win.MM;
});

const node = (embed) => ({ id: 'n1', data: { embed: embed } });
const of = (embed) => MM.embedOf(node(embed));

describe('反例：窄 spec 必须判红并点名缺什么（证明判据有判别力）', () => {
  it('radar 只有 chart 名 ⇒ 红，原因里说 axes', () => {
    const r = of({ kind: 'chart', chart: 'radar', w: 320, h: 220 });
    expect(r.ok).toBe(false);
    expect(String(r.reason)).toContain('axes');
  });

  it('gauge 只有 chart 名 ⇒ 红，原因里说 min / max', () => {
    const r = of({ kind: 'chart', chart: 'gauge', w: 300, h: 200 });
    expect(r.ok).toBe(false);
    expect(String(r.reason)).toMatch(/min|max/);
  });

  it('sankey 只有 chart 名 ⇒ 红，原因里说 nodes', () => {
    const r = of({ kind: 'chart', chart: 'sankey', w: 320, h: 200 });
    expect(r.ok).toBe(false);
    expect(String(r.reason)).toContain('nodes');
  });

  it('bar 只有 chart 名 ⇒ 红（data 是它的正文）', () => {
    const r = of({ kind: 'chart', chart: 'bar', w: 320, h: 200 });
    expect(r.ok).toBe(false);
  });
});

describe('正例：完整 spec 必须过，且正文逐项交给渲染层', () => {
  it('radar：axes + series 都在 spec 里', () => {
    const r = of({ kind: 'chart', chart: 'radar', w: 340, h: 220,
      axes: ['速度', '稳定', '覆盖'], series: [{ name: '本季', values: [8, 6, 9] }] });
    expect(r.ok).toBe(true);
    expect(Array.isArray(r.spec.axes)).toBe(true);
    expect(r.spec.axes.length).toBe(3);
    expect(Array.isArray(r.spec.series)).toBe(true);
    expect(r.spec.series[0].values.length).toBe(3);
  });

  it('gauge：min / max / value 都在 spec 里（不是塞在 data 里）', () => {
    const r = of({ kind: 'chart', chart: 'gauge', min: 0, max: 100, value: 72, label: '完成率', w: 300, h: 200 });
    expect(r.ok).toBe(true);
    expect(r.spec.min).toBe(0);
    expect(r.spec.max).toBe(100);
    expect(r.spec.value).toBe(72);
  });

  it('sankey：nodes + links 都在 spec 里', () => {
    const r = of({ kind: 'chart', chart: 'sankey', w: 320, h: 200,
      nodes: [{ id: 'a' }, { id: 'b' }], links: [{ source: 'a', target: 'b', value: 3 }] });
    expect(r.ok).toBe(true);
    expect(r.spec.nodes.length).toBe(2);
    expect(r.spec.links.length).toBe(1);
  });
});
