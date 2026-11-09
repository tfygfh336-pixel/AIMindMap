/* ============================================================
 * tests/chart-readable.test.js —— 图表**可读性**三件（2026-11-06）
 * ------------------------------------------------------------
 * 钉三件事，全部可机械判：
 *   ① tooltip：每个图元（柱/点/扇区）里嵌 `<title>`，内容是「标签：值」——
 *      纯 SVG 实现，不引库、不建浮层、不依赖 hover 事件（原生 title 由浏览器负责显示）；
 *   ② 图例开关：给 `svg(spec, box, {hidden:[i]})` 时，那一系列/扇区**不画**，
 *      但 `<svg data-chart-hidden>` 计数 +1，且**其余图元数量不变**（关一个不该连带别人）；
 *   ③ 刻度自适应：0~1 与 0~10000 两套数据各给出"人读得懂"的刻度文本
 *      （小数位跟 step 走；上万用 k 缩写）。
 * 判别力：把 `<title>` 删掉 ⇒ ①红；把 isHidden 的过滤去掉 ⇒ ②红；
 *         把 tickLabel 换回 `Math.round(v*100)/100` ⇒ 0~1 那套会出现 0.25→0.25 但 0~10000 会是 12000 而不是 12k ⇒ ③部分红。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import C from '../renderer/chart.js';

const box = { w: 360, h: 220 };

describe('① tooltip：图元里嵌 <title>（纯 SVG）', () => {
  it('柱：每根都有「标签：值」', () => {
    const s = C.svg({ chart: 'bar', data: [{ label: '一月', value: 12 }, { label: '二月', value: 34 }] }, box);
    expect((s.match(/<title>/g) || []).length).toBe(2);
    expect(s).toContain('<title>一月：12</title>');
    expect(s).toContain('<title>二月：34</title>');
  });

  it('点（折线/散点）：每个点都有', () => {
    const s = C.svg({ chart: 'line', data: [{ label: 'a', value: 1 }, { label: 'b', value: 2 }] }, box);
    expect((s.match(/<title>/g) || []).length).toBe(2);
    expect(s).toContain('<title>a：1</title>');
  });

  it('饼：每个扇区都有', () => {
    const s = C.svg({ chart: 'pie', data: [{ label: '甲', value: 3 }, { label: '乙', value: 5 }] }, box);
    expect((s.match(/<title>/g) || []).length).toBe(2);
    expect(s).toContain('<title>甲：3</title>');
  });
});

describe('② 图例开关：关掉一个系列/扇区，其余不动', () => {
  it('饼：隐藏第 2 个扇区 ⇒ 扇区数 2→1，hidden 计数=1', () => {
    const spec = { chart: 'pie', data: [{ label: '甲', value: 3 }, { label: '乙', value: 5 }] };
    const all = C.svg(spec, box);
    expect((all.match(/data-slice="/g) || []).length).toBe(2);
    const one = C.svg(spec, box, { hidden: [1] });
    expect((one.match(/data-slice="/g) || []).length).toBe(1);
    expect(one).toContain('data-chart-hidden="1"');
  });

  it('雷达：隐藏第 1 个系列 ⇒ 多边形 2→1，图例仍有 2 项（可再点回来）', () => {
    const spec = { chart: 'radar', axes: ['a', 'b', 'c'], series: [
      { name: 'S1', values: [1, 2, 3] }, { name: 'S2', values: [2, 1, 3] }] };
    expect((C.svg(spec, box).match(/data-radar-series="/g) || []).length).toBe(2);
    const one = C.svg(spec, box, { hidden: [0] });
    expect((one.match(/data-radar-series="/g) || []).length).toBe(1);
    expect((one.match(/data-legend="/g) || []).length).toBe(2);
    expect(one).toContain('data-legend-on="0"');
  });
});

describe('③ 刻度自适应：0~1 与 0~10000 两套都读得懂', () => {
  it('0~1 的数据 ⇒ 0 / 0.25 / 0.5 / 0.75（不是 0 / 0.5）', () => {
    const L = C.layout({ chart: 'bar', data: [{ value: 0.2 }, { value: 0.8 }] }, box);
    const labels = L.ticks.map((t) => t.label);
    expect(labels).toContain('0.25');
    expect(labels.join('|')).toMatch(/0\|0\.25\|0\.5\|0\.75/);
  });

  it('0~10000 的数据 ⇒ 上万用 k 缩写（12k 而不是 12000，也不是 1e4）', () => {
    const L = C.layout({ chart: 'bar', data: [{ value: 1200 }, { value: 9800 }] }, box);
    const labels = L.ticks.map((t) => t.label);
    expect(labels.some((x) => /k$/.test(x))).toBe(true);
    expect(labels).toContain('10k');
    expect(labels.every((x) => !/e\+/.test(x))).toBe(true);
  });

  it('整数档不带小数尾巴（12 不是 12.00）', () => {
    const L = C.layout({ chart: 'bar', data: [{ value: 12 }, { value: 34 }] }, box);
    L.ticks.forEach((t) => expect(t.label).not.toMatch(/\.\d*0$/));
  });
});
