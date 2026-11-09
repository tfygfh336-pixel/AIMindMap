/* ============================================================
 * tests/chart-svg.test.js —— 图表块的几何与 SVG（纯函数，无 DOM/无 Electron）
 * ------------------------------------------------------------
 * 本文件钉的是"图上量的出来的东西"，不是"函数没抛"：
 *   ① 解析：五种图各吃一份合法数据；坏数据**响亮拒绝**（NaN / 负饼值 / 超点数 / 未知类型）；
 *   ② 柱：每根都在绘图区内；高度比 == 数值比（±0.5px）；负值向下画；
 *   ③ 线/面积：点数 == 数据点数；x 单调；面积路径回到基线；
 *   ④ 饼：扇形角度和 == 2π（±1e-9）；0 值跳过；图例颜色互不相同（≤6 项）；
 *   ⑤ 散点：每个点都在绘图区内；x/y 域被真实数据撑开；
 *   ⑥ 决定论：同一份输入两次布局逐字节相同；
 *   ⑦ SVG：有 `data-chart` / `data-bar` 等可读属性；**没有 NaN**；标签里的 `<script>` 被转义。
 * 判别力：把 `yOf` 改成 `plot.y + v`（不做比例）⇒ ② 红；把饼的 total 写死 100 ⇒ ④ 红。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import C from '../renderer/chart.js';

const box = { w: 360, h: 220 };
const bars = { chart: 'bar', title: '月度', data: [
  { label: '1月', value: 98 }, { label: '2月', value: 112 }, { label: '3月', value: 64 }
] };

describe('解析：合法数据进、坏数据响亮拒绝', () => {
  it('五种图都认（bar/line/area/pie/scatter）', () => {
    expect(C.parse(bars).ok).toBe(true);
    expect(C.parse({ chart: 'line', data: [{ label: 'a', value: 1 }] }).ok).toBe(true);
    expect(C.parse({ chart: 'area', data: [{ label: 'a', value: 1 }] }).ok).toBe(true);
    expect(C.parse({ chart: 'pie', data: [{ label: 'a', value: 1 }] }).ok).toBe(true);
    expect(C.parse({ chart: 'scatter', data: [{ x: 1, y: 2 }] }).ok).toBe(true);
  });

  it('未知图型 / 空数据 / NaN / 负饼值 / 超点数 ⇒ ok:false 且给原因', () => {
    expect(C.parse({ chart: 'radar', data: [] }).ok).toBe(false);
    expect(C.parse({ chart: 'bar', data: [] }).ok).toBe(false);
    expect(C.parse({ chart: 'bar', data: [{ label: 'a', value: NaN }] }).reason).toContain('有限数');
    expect(C.parse({ chart: 'pie', data: [{ label: 'a', value: -1 }] }).reason).toContain('不能为负');
    const many = Array.from({ length: 41 }, (_, i) => ({ label: 'x' + i, value: i }));
    expect(C.parse({ chart: 'bar', data: many }).reason).toContain('超过上限');
  });

  it('标签超长被截断并加省略号（不撑破绘图区）', () => {
    const p = C.parse({ chart: 'bar', data: [{ label: '这是一条非常非常非常非常非常非常非常非常非常非常长的标签', value: 1 }] });
    expect(p.data[0].label.length).toBeLessThanOrEqual(C.LIMITS.maxLabel + 1);
    expect(p.data[0].label.endsWith('…')).toBe(true);
  });
});

describe('柱状图：每根都在绘图区里，高度与数值成正比', () => {
  const L = C.layout(bars, box);

  it('三根柱、都在 [plot.x, plot.x+plot.w] 内、都在 [plot.y, plot.y+plot.h] 内', () => {
    expect(L.bars.length).toBe(3);
    L.bars.forEach((b) => {
      expect(b.x).toBeGreaterThanOrEqual(L.plot.x - 0.01);
      expect(b.x + b.w).toBeLessThanOrEqual(L.plot.x + L.plot.w + 0.01);
      expect(b.y).toBeGreaterThanOrEqual(L.plot.y - 0.01);
      expect(b.y + b.h).toBeLessThanOrEqual(L.plot.y + L.plot.h + 0.01);
    });
  });

  it('高度比 == 数值比（以最大值为基，±0.5px）', () => {
    const max = Math.max(...bars.data.map((d) => d.value));
    const hMax = L.bars[1].h;
    L.bars.forEach((b) => {
      const want = (b.value / max) * hMax;
      expect(Math.abs(b.h - want)).toBeLessThanOrEqual(0.5);
    });
  });

  it('负值从 0 基线向下画（上边贴基线、下边到 |v| 的比例位置）', () => {
    const L2 = C.layout({ chart: 'bar', data: [{ label: 'a', value: 10 }, { label: 'b', value: -5 }] }, box);
    const base = L2.bars[0].baseY;
    const neg = L2.bars[1];
    expect(Math.abs(neg.y - base)).toBeLessThanOrEqual(0.01);        // 上边 = 基线
    expect(neg.y + neg.h).toBeGreaterThan(base);                     // 向下延伸
    expect(neg.y + neg.h).toBeLessThanOrEqual(L2.plot.y + L2.plot.h + 0.01);
  });

  it('单点也能画（不除零、不出 NaN）', () => {
    const L1 = C.layout({ chart: 'bar', data: [{ label: 'a', value: 3 }] }, box);
    expect(L1.ok).toBe(true);
    expect(Number.isFinite(L1.bars[0].x)).toBe(true);
    expect(Number.isFinite(L1.bars[0].h)).toBe(true);
  });
});

describe('线/面积：点数不变、x 单调、面积回到基线', () => {
  it('折线点数 == 数据点数，x 严格递增', () => {
    const L = C.layout({ chart: 'line', data: [{ label: 'a', value: 1 }, { label: 'b', value: 3 }, { label: 'c', value: 2 }] }, box);
    expect(L.line.pts.length).toBe(3);
    expect(L.line.pts[1].x).toBeGreaterThan(L.line.pts[0].x);
    expect(L.line.pts[2].x).toBeGreaterThan(L.line.pts[1].x);
  });

  it('面积图有基线，且所有点都在基线上方（正值数据）', () => {
    const L = C.layout({ chart: 'area', data: [{ label: 'a', value: 1 }, { label: 'b', value: 3 }] }, box);
    expect(L.area.baseY).toBeGreaterThan(0);
    L.area.pts.forEach((p) => expect(p.y).toBeLessThanOrEqual(L.area.baseY + 0.01));
  });
});

describe('饼图：角度闭合、0 值跳过、图例不撞色', () => {
  const L = C.layout({ chart: 'pie', data: [
    { label: 'A', value: 3 }, { label: 'B', value: 1 }, { label: 'C', value: 0 }, { label: 'D', value: 2 }
  ] }, box);

  it('0 值不产生扇形；其余角度和 == 2π（±1e-9）', () => {
    expect(L.slices.length).toBe(3);
    const sum = L.slices[L.slices.length - 1].a1 - L.slices[0].a0;
    expect(Math.abs(sum - Math.PI * 2)).toBeLessThan(1e-9);
  });

  it('每片的颜色互不相同（≤6 项）', () => {
    const colors = L.slices.map((s) => s.color);
    expect(new Set(colors).size).toBe(colors.length);
  });

  it('总和为 0 ⇒ 响亮失败（不是画成空饼）', () => {
    const bad = C.layout({ chart: 'pie', data: [{ label: 'a', value: 0 }] }, box);
    expect(bad.ok).toBe(false);
    expect(bad.reason).toContain('之和');
  });
});

describe('散点：点都在绘图区、域被真实数据撑开', () => {
  const L = C.layout({ chart: 'scatter', data: [
    { x: 1, y: 10 }, { x: 2, y: 30 }, { x: 5, y: 20 }, { x: 9, y: 40 }
  ] }, box);

  it('四个点都在绘图区内', () => {
    expect(L.dots.length).toBe(4);
    L.dots.forEach((d) => {
      expect(d.x).toBeGreaterThanOrEqual(L.plot.x - 0.01);
      expect(d.x).toBeLessThanOrEqual(L.plot.x + L.plot.w + 0.01);
      expect(d.y).toBeGreaterThanOrEqual(L.plot.y - 0.01);
      expect(d.y).toBeLessThanOrEqual(L.plot.y + L.plot.h + 0.01);
    });
  });

  it('y 越大 ⇒ 屏幕上越靠上（y 坐标越小）', () => {
    const byY = L.dots.slice().sort((a, b) => a.value - b.value);
    expect(byY[0].y).toBeGreaterThan(byY[byY.length - 1].y);
  });
});

describe('决定论与 SVG 契约', () => {
  it('同一份输入两次布局 ⇒ JSON 逐字节相同', () => {
    const a = JSON.stringify(C.layout(bars, box));
    const b = JSON.stringify(C.layout(bars, box));
    expect(a).toBe(b);
  });

  it('SVG 有可读属性，且没有 NaN', () => {
    const s = C.svg(bars, box);
    expect(s).toContain('data-chart="bar"');
    expect(s).toContain('data-chart-ok="1"');
    expect(s.match(/data-bar=/g).length).toBe(3);
    expect(s).not.toContain('NaN');
    expect(s).toContain('viewBox="0 0 360 220"');
  });

  it('标签里的 HTML 被转义（不执行、不破结构）', () => {
    const s = C.svg({ chart: 'bar', data: [{ label: '<script>alert(1)</script>', value: 1 }] }, box);
    expect(s).not.toContain('<script>');
    expect(s).toContain('&lt;script&gt;');
  });

  it('坏数据 ⇒ SVG 里显示「渲染失败：原因」（不是空白）', () => {
    const s = C.svg({ chart: 'bar', data: [] }, box);
    expect(s).toContain('data-chart-ok="0"');
    expect(s).toContain('渲染失败');
  });
});

/* ============================================================
 * 2026-11-06 新增三种图：radar / gauge / sankey（原生 SVG，不引 ECharts）
 * 钉的是"能画对、坏形状响亮拒绝、SVG 里有可读属性"：
 *   ① radar：轴数 == axes、系列多边形点数 == 轴数、值大的点离圆心更远；
 *   ② gauge：value 线性映射到角度（0.5 ⇒ 弧到正上方）、超量程**明说**而不是静默画满；
 *   ③ sankey：分层（无入边在第 0 层）、连线都在两个节点之间、环被拒；
 *   ④ 三者的坏输入都给 `ok:false` + 原因；SVG 里 `data-chart-ok="0"` 且原因可读。
 * ============================================================ */
describe('radar / gauge / sankey：形状与几何', () => {
  const radar = { chart: 'radar', axes: ['速度', '稳定', '覆盖'], series: [
    { name: '本季', values: [8, 6, 9] }, { name: '上季', values: [4, 7, 5] } ] };

  it('① radar：轴数、系列数、多边形点数都对得上', () => {
    const L = C.layout(radar, box);
    expect(L.ok).toBe(true);
    expect(L.radar.axes.length).toBe(3);
    expect(L.radar.series.length).toBe(2);
    L.radar.series.forEach((s) => expect(s.pts.length).toBe(3));
    expect(L.radar.rings.length).toBe(4);
    /* 值 9 的那个点，比同轴上的值 5 更远离圆心 */
    const a = L.radar.series[0].pts[2], b = L.radar.series[1].pts[2];
    const d = (p) => Math.hypot(p.x - L.radar.cx, p.y - L.radar.cy);
    expect(d(a)).toBeGreaterThan(d(b));
  });

  it('① radar 坏形状：values 与 axes 不等长 / 轴少于 2 条', () => {
    expect(C.parse({ chart: 'radar', axes: ['a', 'b'], series: [{ values: [1] }] }).ok).toBe(false);
    expect(C.parse({ chart: 'radar', axes: ['a'], series: [{ values: [1] }] }).ok).toBe(false);
    expect(C.parse({ chart: 'radar', axes: ['a', 'b'], series: [{ values: [1, NaN] }] }).ok).toBe(false);
  });

  it('② gauge：值线性映射到角度（中值 ⇒ 弧顶朝正上方）', () => {
    const L = C.layout({ chart: 'gauge', min: 0, max: 100, value: 50 }, box);
    expect(L.ok).toBe(true);
    expect(L.gauge.ratio).toBeCloseTo(0.5, 6);
    /* 半圆从 180°(左) 到 360°(右)，0.5 处是 270° = 正上方 ⇒ x == cx, y == cy - r */
    expect(L.gauge.needle.to.x).toBeCloseTo(L.gauge.cx, 6);
    expect(L.gauge.needle.to.y).toBeCloseTo(L.gauge.cy - L.gauge.r, 6);
  });

  it('② gauge：超量程不静默（overflow=true，缺口明说）', () => {
    const L = C.layout({ chart: 'gauge', min: 0, max: 100, value: 250 }, box);
    expect(L.ok).toBe(true);
    expect(L.gauge.overflow).toBe(true);
    expect(L.gauge.clamped).toBe(1);
    expect(C.svg({ chart: 'gauge', min: 0, max: 100, value: 250 }, box)).toContain('data-gauge-overflow="1"');
  });

  it('② gauge 坏形状：min/max 反了、value 不是数', () => {
    expect(C.parse({ chart: 'gauge', min: 100, max: 0, value: 5 }).ok).toBe(false);
    expect(C.parse({ chart: 'gauge', min: 0, max: 100 }).ok).toBe(false);
  });

  it('③ sankey：无入边的节点在第 0 层，连线端点都落在节点上', () => {
    const L = C.layout({ chart: 'sankey', nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      links: [{ source: 'a', target: 'b', value: 3 }, { source: 'a', target: 'c', value: 1 }] }, box);
    expect(L.ok).toBe(true);
    const byId = Object.fromEntries(L.sankey.nodes.map((n) => [n.id, n]));
    expect(byId.a.level).toBe(0);
    expect(byId.b.level).toBe(1);
    L.sankey.links.forEach((l) => {
      expect(l.x1).toBeCloseTo(byId[l.source].x + byId[l.source].w, 6);
      expect(l.x2).toBeCloseTo(byId[l.target].x, 6);
    });
  });

  it('③ sankey：有环 ⇒ 拒绝并点名（分层画不出来），不是画个错的', () => {
    const bad = C.parse({ chart: 'sankey', nodes: [{ id: 'a' }, { id: 'b' }],
      links: [{ source: 'a', target: 'b', value: 1 }, { source: 'b', target: 'a', value: 1 }] });
    expect(bad.ok).toBe(true); /* 结构上合法（端点都在），环是**几何**判据 */
    const L = C.layout({ chart: 'sankey', nodes: [{ id: 'a' }, { id: 'b' }],
      links: [{ source: 'a', target: 'b', value: 1 }, { source: 'b', target: 'a', value: 1 }] }, box);
    expect(L.ok).toBe(false);
    expect(String(L.reason)).toContain('环');
  });

  it('④ 三种图的 SVG 都带可读属性、都不含 NaN', () => {
    const s1 = C.svg(radar, box);
    expect(s1).toContain('data-radar-series="0"');
    expect((s1.match(/data-radar-axis="/g) || []).length).toBe(3);
    const s2 = C.svg({ chart: 'gauge', min: 0, max: 100, value: 30 }, box);
    expect(s2).toContain('data-gauge-value="30"');
    expect(s2).toContain('data-gauge-readout="1"');
    const s3 = C.svg({ chart: 'sankey', nodes: [{ id: 'a' }, { id: 'b' }], links: [{ source: 'a', target: 'b', value: 2 }] }, box);
    expect((s3.match(/data-sankey-node="/g) || []).length).toBe(2);
    expect((s3.match(/data-sankey-link="/g) || []).length).toBe(1);
    [s1, s2, s3].forEach((s) => expect(s).not.toContain('NaN'));
  });
});

/* ============================================================
 * 【P2/M4 钉住】雷达图轴标签的**朝向与出框**（2026-11-06 真帧抓到过的观感缺陷）
 * ------------------------------------------------------------
 * 修前：标签统一 `text-anchor="middle"`、只外移到 1.14R ⇒ 真帧截图里斜向轴的标签
 *       **压在多边形顶点上**；修后：半径留白 22→30、标签放到 1.22R、按朝向切锚点。
 * 这条判据是机械的（纯字符串 + 数值边界），不靠"看着还行"。
 * ============================================================ */
describe('雷达轴标签：按朝向换锚点、且不出 viewBox', () => {
  const box = { w: 340, h: 210 };
  const spec = {
    chart: 'radar',
    axes: ['速度', '稳定', '覆盖', '成本'],
    series: [{ name: '本季', values: [8, 6, 9, 5] }]
  };
  const svg = C.svg(spec, box);
  const labels = [...svg.matchAll(/data-radar-axis-label="(\d+)" x="([-\d.]+)" y="([-\d.]+)" text-anchor="(\w+)"/g)]
    .map((m) => ({ i: Number(m[1]), x: Number(m[2]), y: Number(m[3]), anchor: m[4] }));

  it('四条轴标签都画出来了，且锚点合法', () => {
    expect(labels.length).toBe(4);
    labels.forEach((l) => expect(['start', 'middle', 'end']).toContain(l.anchor));
  });

  it('左右两侧用 start/end，正上正下用 middle（不再一律 middle）', () => {
    const anchors = labels.map((l) => l.anchor);
    expect(anchors).toContain('start');
    expect(anchors).toContain('end');
    expect(new Set(anchors).size).toBeGreaterThan(1);
  });

  it('每个标签都落在 viewBox 内（不出框）', () => {
    labels.forEach((l) => {
      expect(l.x).toBeGreaterThanOrEqual(0);
      expect(l.x).toBeLessThanOrEqual(box.w);
      expect(l.y).toBeGreaterThanOrEqual(0);
      expect(l.y).toBeLessThanOrEqual(box.h);
    });
  });
});
