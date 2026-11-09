/* ============================================================
 * renderer/chart.js —— **图表块**（`node.embed.kind:'chart'`）的几何与 SVG
 * ------------------------------------------------------------
 * 为什么自己画而不用 ECharts：① 本仓渲染层是 **file:// 的 Electron 文档**，引入 1MB 级
 * 图表引擎要新开一条与 mermaid 同构的懒加载链，且它默认画 canvas、导出/截图与 SVG 复算都不利；
 * ② 我们要的只有五种图（柱/线/面积/饼/散点），几何简单、可完全确定性复算 ——
 * ③ 判据能直接读 SVG 属性（`data-chart` / `data-bar` / `data-point`），不依赖第三方内部状态。
 *
 * 边界（三条，别越）：
 *   · **纯函数**：`layout(spec, box)` 只吃数据 + 尺寸，返回几何；零 DOM、零时钟、零随机
 *     ⇒ 同输入两跑逐字节相同（判据见 `tests/chart-svg.test.js`）。
 *   · **零执行**：不解析 HTML、不 eval；标签由 `esc()` 转义后进文本节点。
 *   · **不写盘**：本模块只产 SVG 字符串；数据由 `setNodeEmbed`（app-core）负责。
 *
 * 数据形状（`node.embed`）：
 *   { kind:'chart', chart:'bar'|'line'|'area'|'pie'|'scatter', title?, data:[...], w, h }
 *   · bar/line/area/pie：`data: [{label, value}]`
 *   · scatter：`data: [{x, y, label?}]`
 *   · 上限：40 个数据点；label ≤ 24 字；所有数必须有限（NaN/Infinity = 渲染失败，不是"画成 0"）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMChart = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CHARTS = Object.freeze(['bar', 'line', 'area', 'pie', 'scatter', 'radar', 'gauge', 'sankey']);
  const LIMITS = Object.freeze({
    maxPoints: 40, maxLabel: 24, maxTitle: 60, minW: 160, minH: 100,
    /* 2026-11-06 新增三种图各自的形状上限（**与 schema 的结构校验同一口径**：
     * 数据闸门判"结构像不像"，这里判"几何做不做得出来"，两处都写死同一组数会漂 ⇒
     * 上限只在 LIMITS 一处定义，schema 那边只判"有没有、是不是数"）。 */
    maxRadarAxes: 12, maxRadarSeries: 4, maxSankeyNodes: 20, maxSankeyLinks: 40
  });

  /** **唯一**的调色板（走 token，深浅主题各自解析；不在画布里写死色值） */
  /* 【tmw57xamt】8 色系列板：只用 token（tokens.css 里的 --chart-1…8，浅/深各一套）。
   * **第一系列固定 --chart-1** —— 8 种图各自取色时都以它为起点，用户看到的是一套东西。 */
  const PALETTE = Object.freeze([
    'var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)',
    'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)', 'var(--chart-8)'
  ]);

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmt(n) {
    if (!isFinite(n)) return '0';
    const r = Math.round(n * 100) / 100;
    return String(r);
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  /** 解析 + 校验。**永远返回对象**（`ok:false` 时带 `reason`，渲染层据此显示"渲染失败：原因"）。 */
  function parse(spec) {
    const raw = spec && typeof spec === 'object' ? spec : {};
    const chart = typeof raw.chart === 'string' ? raw.chart.trim() : '';
    const out = { ok: false, chart: chart, title: '', data: [], reason: '' };
    if (CHARTS.indexOf(chart) < 0) {
      out.reason = '不认识的图表类型 ' + JSON.stringify(chart) + '（只认 ' + CHARTS.join(' / ') + '）';
      return out;
    }
    /* ---- 三种新图（2026-11-06）：**不吃 data 数组**，各有自己的形状 ----
     *   radar  : { axes:[名], series:[{name?, values:[数, …]}] }
     *   gauge  : { min, max, value, label? }
     *   sankey : { nodes:[{id,label?}], links:[{source,target,value}] }
     * 共同点：都在**块里**失败并显示原因（`ok:false` + reason），不静默画个空图。 */
    if (chart === 'radar' || chart === 'gauge' || chart === 'sankey') {
      return parseSpecial(chart, raw, out);
    }
    if (!Array.isArray(raw.data) || !raw.data.length) {
      out.reason = 'data 必须是非空数组（每项一个数据点）';
      return out;
    }
    if (raw.data.length > LIMITS.maxPoints) {
      out.reason = '数据点 ' + raw.data.length + ' 个，超过上限 ' + LIMITS.maxPoints + '（超了不画，不静默截断）';
      return out;
    }
    const pts = [];
    for (let i = 0; i < raw.data.length; i++) {
      const d = raw.data[i] && typeof raw.data[i] === 'object' ? raw.data[i] : {};
      if (chart === 'scatter') {
        if (!isNum(d.x) || !isNum(d.y)) {
          out.reason = '第 ' + (i + 1) + ' 个散点缺 x/y 或不是有限数';
          return out;
        }
        pts.push({ label: clipLabel(d.label), x: d.x, y: d.y });
      } else {
        if (!isNum(d.value)) {
          out.reason = '第 ' + (i + 1) + ' 个数据点的 value 不是有限数';
          return out;
        }
        if (chart === 'pie' && d.value < 0) {
          out.reason = '饼图的 value 不能为负（第 ' + (i + 1) + ' 个是 ' + d.value + '）';
          return out;
        }
        pts.push({ label: clipLabel(d.label) || String(i + 1), value: d.value });
      }
    }
    out.ok = true;
    out.title = typeof raw.title === 'string' ? String(raw.title).slice(0, LIMITS.maxTitle) : '';
    out.data = pts;
    return out;
  }

  /**
   * 三种新图的**解析与结构校验**（唯一实现；schema 那边只判"字段在不在、类型对不对"，
   * 上限与几何判据都在这里 ⇒ 同一组数不会两处漂）。
   */
  function parseSpecial(chart, raw, out) {
    function fail(msg) { out.ok = false; out.reason = msg; return out; }

    if (chart === 'radar') {
      const axes = Array.isArray(raw.axes) ? raw.axes : null;
      const series = Array.isArray(raw.series) ? raw.series : null;
      if (!axes || !axes.length) return fail('radar 需要 axes（至少 2 条轴名），收到 ' + JSON.stringify(raw.axes));
      if (axes.length < 2) return fail('radar 至少要 2 条轴（只有 1 条画不成多边形）');
      if (axes.length > LIMITS.maxRadarAxes) return fail('radar 的轴有 ' + axes.length + ' 条，超过上限 ' + LIMITS.maxRadarAxes);
      const ax = [];
      for (let i = 0; i < axes.length; i++) {
        const s = clipLabel(axes[i]);
        if (!s) return fail('radar 的第 ' + (i + 1) + ' 条轴名是空的');
        ax.push(s);
      }
      if (!series || !series.length) return fail('radar 需要 series（至少 1 组数据），收到 ' + JSON.stringify(raw.series));
      if (series.length > LIMITS.maxRadarSeries) return fail('radar 的系列有 ' + series.length + ' 组，超过上限 ' + LIMITS.maxRadarSeries);
      const ss = [];
      for (let i = 0; i < series.length; i++) {
        const s = series[i] && typeof series[i] === 'object' ? series[i] : {};
        const vals = Array.isArray(s.values) ? s.values : null;
        if (!vals) return fail('radar 第 ' + (i + 1) + ' 组缺 values 数组');
        if (vals.length !== ax.length) {
          return fail('radar 第 ' + (i + 1) + ' 组 values 有 ' + vals.length + ' 个数，但轴有 ' + ax.length + ' 条（必须一一对应）');
        }
        for (let j = 0; j < vals.length; j++) {
          if (!isNum(vals[j])) return fail('radar 第 ' + (i + 1) + ' 组第 ' + (j + 1) + ' 个值不是有限数');
        }
        ss.push({ name: clipLabel(s.name) || ('系列 ' + (i + 1)), values: vals.slice() });
      }
      out.ok = true;
      out.title = typeof raw.title === 'string' ? String(raw.title).slice(0, LIMITS.maxTitle) : '';
      out.axes = ax;
      out.series = ss;
      return out;
    }

    if (chart === 'gauge') {
      const min = raw.min, max = raw.max, value = raw.value;
      if (!isNum(min) || !isNum(max)) return fail('gauge 需要 min / max 两个有限数（收到 min=' + JSON.stringify(min) + ', max=' + JSON.stringify(max) + '）');
      if (!(max > min)) return fail('gauge 的 max 必须大于 min（收到 min=' + min + ', max=' + max + '）');
      if (!isNum(value)) return fail('gauge 的 value 不是有限数（收到 ' + JSON.stringify(value) + '）');
      out.ok = true;
      out.title = typeof raw.title === 'string' ? String(raw.title).slice(0, LIMITS.maxTitle) : '';
      out.gauge = { min: min, max: max, value: value, label: clipLabel(raw.label) };
      return out;
    }

    /* sankey */
    const nodesRaw = Array.isArray(raw.nodes) ? raw.nodes : null;
    const linksRaw = Array.isArray(raw.links) ? raw.links : null;
    if (!nodesRaw || !nodesRaw.length) return fail('sankey 需要 nodes（至少 1 个节点）');
    if (nodesRaw.length > LIMITS.maxSankeyNodes) return fail('sankey 的节点有 ' + nodesRaw.length + ' 个，超过上限 ' + LIMITS.maxSankeyNodes);
    const nodes = [], seen = Object.create(null);
    for (let i = 0; i < nodesRaw.length; i++) {
      const n = nodesRaw[i];
      const id = (n && typeof n === 'object') ? String(n.id === undefined ? '' : n.id).trim() : String(n === undefined || n === null ? '' : n).trim();
      if (!id) return fail('sankey 第 ' + (i + 1) + ' 个节点缺 id');
      if (seen[id]) return fail('sankey 的节点 id 重复：' + JSON.stringify(id));
      seen[id] = true;
      nodes.push({ id: id, label: clipLabel((n && typeof n === 'object' && n.label !== undefined) ? n.label : id) });
    }
    if (!linksRaw || !linksRaw.length) return fail('sankey 需要 links（至少 1 条连线）');
    if (linksRaw.length > LIMITS.maxSankeyLinks) return fail('sankey 的连线有 ' + linksRaw.length + ' 条，超过上限 ' + LIMITS.maxSankeyLinks);
    const links = [];
    for (let i = 0; i < linksRaw.length; i++) {
      const l = linksRaw[i] && typeof linksRaw[i] === 'object' ? linksRaw[i] : {};
      const s = String(l.source === undefined ? '' : l.source).trim();
      const t = String(l.target === undefined ? '' : l.target).trim();
      if (!seen[s]) return fail('sankey 第 ' + (i + 1) + ' 条连线的 source 不存在：' + JSON.stringify(s));
      if (!seen[t]) return fail('sankey 第 ' + (i + 1) + ' 条连线的 target 不存在：' + JSON.stringify(t));
      if (s === t) return fail('sankey 第 ' + (i + 1) + ' 条连线是自环（' + s + ' → 自己）');
      if (!isNum(l.value) || l.value <= 0) return fail('sankey 第 ' + (i + 1) + ' 条连线的 value 必须是正有限数（收到 ' + JSON.stringify(l.value) + '）');
      links.push({ source: s, target: t, value: l.value });
    }
    out.ok = true;
    out.title = typeof raw.title === 'string' ? String(raw.title).slice(0, LIMITS.maxTitle) : '';
    out.sankey = { nodes: nodes, links: links };
    return out;
  }

  function clipLabel(v) {
    const s = String(v === undefined || v === null ? '' : v).trim();
    return s.length > LIMITS.maxLabel ? (s.slice(0, LIMITS.maxLabel) + '…') : s;
  }

  /** "好看"的刻度：1/2/5×10^n 里取一个让刻度数接近 count 的步长 */
  function niceStep(span, count) {
    if (!(span > 0)) return 1;
    const raw = span / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = norm <= 1 ? 1 : (norm <= 2 ? 2 : (norm <= 2.5 ? 2.5 : (norm <= 5 ? 5 : 10)));
    return step * mag;
  }

  /** 刻度文本：小数位跟着 step 走；|v| ≥ 10000 用 k 缩写（0~1 与 0~10000 两套都读得懂） */
  function tickLabel(v, step) {
    const st = String(step);
    const dec = st.indexOf('.') >= 0 ? (st.length - st.indexOf('.') - 1) : 0;
    const abs = Math.abs(v);
    if (abs >= 10000) {
      const k = v / 1000;
      const kd = Math.abs(k) >= 100 ? 0 : (Math.abs(k - Math.round(k)) < 1e-9 ? 0 : 1);
      return String(Number(k.toFixed(kd))) + 'k';
    }
    return String(Number(v.toFixed(Math.min(6, dec))));
  }

  /**
   * **几何唯一实现**。返回 `{ok, w, h, plot, ticks, bars, line, slices, dots, reason}`。
   * 所有坐标都在 `0..w / 0..h` 内（判据：不越界、不 NaN）。
   */
  function layout(spec, box) {
    const p = parse(spec);
    const w = Math.max(LIMITS.minW, Math.round((box && box.w) || 320));
    const h = Math.max(LIMITS.minH, Math.round((box && box.h) || 200));
    if (!p.ok) return { ok: false, reason: p.reason, chart: p.chart, w: w, h: h, data: p.data };
    const titleH = p.title ? 20 : 8;
    const pad = { l: 38, r: 12, t: titleH + 8, b: 26 };
    const plot = { x: pad.l, y: pad.t, w: Math.max(10, w - pad.l - pad.r), h: Math.max(10, h - pad.t - pad.b) };
    const out = { ok: true, chart: p.chart, title: p.title, w: w, h: h, plot: plot, data: p.data,
      ticks: [], bars: [], line: null, area: null, slices: [], dots: [], legend: [] };

    if (p.chart === 'radar') {
      /* 雷达图：n 条轴均分 360°，从**正上方**起（-90°）顺时针；半径取绘图区短边的一半再留标签位。
       * 值域：所有系列的最大值当 100%（下限 1，避免全 0 时除以 0）。 */
      const n = p.axes.length;
      let maxV = 0;
      p.series.forEach(function (s) { s.values.forEach(function (v) { if (Math.abs(v) > maxV) maxV = Math.abs(v); }); });
      if (!(maxV > 0)) maxV = 1;
      const cx = w / 2, cy = titleH + (h - titleH) / 2;
      const r = Math.max(12, Math.min(plot.w, plot.h) / 2 - 30);
      const ang = function (i) { return -Math.PI / 2 + (i * Math.PI * 2) / n; };
      const pt = function (i, ratio) { return { x: cx + Math.cos(ang(i)) * r * ratio, y: cy + Math.sin(ang(i)) * r * ratio }; };
      out.radar = {
        cx: cx, cy: cy, r: r, maxV: maxV,
        axes: p.axes.map(function (name, i) {
          const a = pt(i, 1), b = pt(i, 1.22);
          const c = Math.cos(ang(i));
          /* 标签按**朝向**换锚点：右侧的往右长、左侧的往左长、上下居中对齐 ——
           * 统一 middle 时斜向轴的标签会压到多边形顶点上（真帧截图里一眼能看到）。 */
          const anchor = c > 0.3 ? 'start' : (c < -0.3 ? 'end' : 'middle');
          return { i: i, name: name, x: a.x, y: a.y, lx: b.x, ly: b.y, anchor: anchor };
        }),
        rings: [0.25, 0.5, 0.75, 1].map(function (ratio) {
          return { ratio: ratio, pts: p.axes.map(function (_, i) { return pt(i, ratio); }) };
        }),
        series: p.series.map(function (s, si) {
          return {
            i: si, name: s.name, color: PALETTE[si % PALETTE.length],
            pts: s.values.map(function (v, i) { return { i: i, value: v, ...pt(i, Math.min(1, Math.abs(v) / maxV)) }; })
          };
        })
      };
      return out;
    }

    if (p.chart === 'gauge') {
      /* 仪表盘：半圆（180°→360°，屏幕坐标里是**上半圆**），值域线性映射到角度。
       * 超出 min..max 不报错也不静默画到 100%：夹住并**在读数里写"超出"**。 */
      const g = p.gauge;
      const cx = w / 2, cy = plot.y + plot.h * 0.86;
      const r = Math.max(16, Math.min(plot.w / 2, plot.h * 0.78) - 8);
      const ratio = (g.value - g.min) / (g.max - g.min);
      const clamped = Math.max(0, Math.min(1, ratio));
      const a0 = Math.PI, a1 = Math.PI * 2;
      const at = function (t) { const a = a0 + (a1 - a0) * t; return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r }; };
      out.gauge = {
        cx: cx, cy: cy, r: r, min: g.min, max: g.max, value: g.value, label: g.label,
        ratio: ratio, clamped: clamped, overflow: (ratio < 0 || ratio > 1),
        track: { from: at(0), to: at(1) },
        needle: { from: { x: cx, y: cy }, to: at(clamped) },
        ticks: [0, 0.25, 0.5, 0.75, 1].map(function (t) {
          const p1 = at(t);
          return { t: t, x: p1.x, y: p1.y, v: g.min + (g.max - g.min) * t };
        })
      };
      return out;
    }

    /* sankey：先分层（无入边 = 第 0 层；其余 = 前驱最大层 +1），有环就**如实失败**（分层画不出来） */
    if (p.chart === 'sankey') {
      const sn = p.sankey;
      const level = Object.create(null);
      const outs = Object.create(null), ins = Object.create(null);
      sn.nodes.forEach(function (nd) { outs[nd.id] = []; ins[nd.id] = []; });
      sn.links.forEach(function (l) { outs[l.source].push(l.target); ins[l.target].push(l.source); });
      sn.nodes.forEach(function (nd) { if (!ins[nd.id].length) level[nd.id] = 0; });
      /* 反复松弛到不再变化；超过节点数轮仍有节点没分层 ⇒ 有环 */
      let changed = true, rounds = 0;
      while (changed && rounds <= sn.nodes.length + 1) {
        changed = false; rounds++;
        sn.links.forEach(function (l) {
          if (level[l.source] === undefined) return;
          const want = level[l.source] + 1;
          if (level[l.target] === undefined || level[l.target] < want) { level[l.target] = want; changed = true; }
        });
      }
      const unlayered = sn.nodes.filter(function (nd) { return level[nd.id] === undefined; });
      if (unlayered.length) {
        return { ok: false, reason: 'sankey 的连线里有环（' + unlayered.map(function (n) { return n.id; }).join('、') + ' 分不出前后层）',
          chart: p.chart, w: w, h: h, data: p.data };
      }
      const levels = [];
      sn.nodes.forEach(function (nd) { const L = level[nd.id]; (levels[L] = levels[L] || []).push(nd); });
      const maxLevel = levels.length - 1;
      const nodeW = Math.max(48, Math.min(90, plot.w / (maxLevel + 1) * 0.28));
      const gapY = 10;
      const placed = Object.create(null);
      levels.forEach(function (arr, li) {
        const x = maxLevel === 0 ? plot.x + plot.w / 2 - nodeW / 2 : plot.x + (plot.w - nodeW) * (li / maxLevel);
        const total = arr.length;
        const nodeH = Math.max(14, Math.min(30, (plot.h - gapY * (total + 1)) / total));
        arr.forEach(function (nd, i) {
          const y = plot.y + gapY + (i + 1) * gapY * 0 + i * (nodeH + gapY) + (plot.h - (total * nodeH + (total - 1) * gapY)) / 2;
          placed[nd.id] = { id: nd.id, label: nd.label, level: li, x: x, y: y, w: nodeW, h: nodeH };
        });
      });
      let maxLink = 0;
      sn.links.forEach(function (l) { if (l.value > maxLink) maxLink = l.value; });
      if (!(maxLink > 0)) maxLink = 1;
      out.sankey = {
        nodes: sn.nodes.map(function (nd) { return placed[nd.id]; }),
        links: sn.links.map(function (l, i) {
          const a = placed[l.source], b = placed[l.target];
          return { i: i, source: l.source, target: l.target, value: l.value,
            x1: a.x + a.w, y1: a.y + a.h / 2, x2: b.x, y2: b.y + b.h / 2,
            w: 1 + 6 * (l.value / maxLink) };
        })
      };
      return out;
    }

    if (p.chart === 'pie') {
      const total = p.data.reduce(function (a, d) { return a + d.value; }, 0);
      if (!(total > 0)) return { ok: false, reason: '饼图的 value 之和必须 > 0', chart: p.chart, w: w, h: h, data: p.data };
      const cx = w / 2, cy = titleH + (h - titleH) / 2, r = Math.max(10, Math.min(plot.w, plot.h) / 2 - 4);
      let a0 = -Math.PI / 2;
      p.data.forEach(function (d, i) {
        if (d.value <= 0) return;
        const a1 = a0 + (d.value / total) * Math.PI * 2;
        out.slices.push({ i: i, label: d.label, value: d.value, a0: a0, a1: a1, color: PALETTE[i % PALETTE.length] });
        a0 = a1;
      });
      out.center = { x: cx, y: cy, r: r };
      return out;
    }

    /* x / y 域（柱/面积必须含 0 基线；线/散点按实际范围） */
    let yMin, yMax, xMin, xMax;
    if (p.chart === 'scatter') {
      const xs = p.data.map(function (d) { return d.x; });
      const ys = p.data.map(function (d) { return d.y; });
      xMin = Math.min.apply(null, xs); xMax = Math.max.apply(null, xs);
      yMin = Math.min.apply(null, ys); yMax = Math.max.apply(null, ys);
      if (xMin === xMax) { xMin -= 1; xMax += 1; }
    } else {
      const vs = p.data.map(function (d) { return d.value; });
      yMin = Math.min(0, Math.min.apply(null, vs));
      yMax = Math.max(0, Math.max.apply(null, vs));
      xMin = 0; xMax = Math.max(1, p.data.length - 1);
    }
    if (yMin === yMax) { yMax = yMin + 1; }
    const yPad = (yMax - yMin) * (8 / 100);
    yMin = yMin < 0 ? yMin - yPad : 0;
    yMax = yMax + yPad;

    const yOf = function (v) { return plot.y + plot.h - ((v - yMin) / (yMax - yMin)) * plot.h; };
    const xOf = function (i) {
      if (p.chart === 'scatter') return plot.x + ((p.data[i].x - xMin) / (xMax - xMin)) * plot.w;
      return plot.x + (p.data.length === 1 ? plot.w / 2 : (i / (p.data.length - 1)) * plot.w);
    };

    /* y 轴刻度 + 网格线。**刻度文本自适应**（2026-11-06）：
     * 小数位由 step 决定（step=0.25 ⇒ 两位；step=1 ⇒ 零位），十万以上用 k 缩写 ——
     * 同一份代码要同时读得懂 0~1 与 0~10000 两套数据（判据见 tests/chart-readable.test.js）。 */
    const step = niceStep(yMax - yMin, 4);
    const start = Math.ceil(yMin / step) * step;
    for (let v = start; v <= yMax + 1e-9; v += step) {
      out.ticks.push({ v: v, y: yOf(v), label: tickLabel(v, step) });
    }

    if (p.chart === 'bar') {
      const n = p.data.length;
      const slot = plot.w / n;
      const bw = Math.max(4, Math.min(56, slot * 0.62));
      const y0 = yOf(0);
      p.data.forEach(function (d, i) {
        /* 柱图的 x 是**格子中心**（i+0.5）/n；不能用折线那种 0..n-1 的端点映射，
         * 否则第一根的左半边会伸出绘图区（判据：每根都在 plot 内）。 */
        const cx = plot.x + (i + 0.5) * slot;
        const top = yOf(Math.max(0, d.value));
        const bottom = yOf(Math.min(0, d.value));
        out.bars.push({ i: i, label: d.label, value: d.value, x: cx - bw / 2, y: Math.min(top, bottom),
          w: bw, h: Math.max(1, Math.abs(bottom - top)), baseY: y0, color: PALETTE[0] });
      });
    } else if (p.chart === 'line' || p.chart === 'area') {
      const pts = p.data.map(function (d, i) { return { x: xOf(i), y: yOf(d.value), i: i, label: d.label, value: d.value }; });
      out.line = { pts: pts, color: PALETTE[0] };
      if (p.chart === 'area') out.area = { pts: pts, baseY: yOf(0), color: PALETTE[0] };
      out.dots = pts;
    } else if (p.chart === 'scatter') {
      out.dots = p.data.map(function (d, i) {
        return { i: i, x: xOf(i), y: yOf(d.y), label: d.label || (d.x + ', ' + d.y), value: d.y };
      });
    }
    return out;
  }

  /** 每个点的文字标签最多画几个（挤不下就隔 n 个画一个，不旋转、不叠字） */
  function labelStride(n, plotW) {
    const need = 26;                       // 每个标签 ≈ 26px（5 字，fs 10）
    return Math.max(1, Math.ceil((n * need) / Math.max(1, plotW)));
  }

  /** **SVG 唯一实现**（字符串；所有文本经 `esc`）
   *  `opts.hidden`：被图例关掉的下标数组（**只在内存**，embed-block 的图例点击维护）。
   *  几何仍按全量数据算（关掉一个系列不该让其余坐标跳一下），只是**不画**那一个。 */
  function svg(spec, box, opts) {
    const o = opts || {};
    const hidden = Array.isArray(o.hidden) ? o.hidden : [];
    const isHidden = function (i) { return hidden.indexOf(i) >= 0; };
    const L = layout(spec, box);
    if (!L.ok) {
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + L.w + ' ' + L.h
        + '" data-chart="' + esc(L.chart || '') + '" data-chart-ok="0">'
        + '<text x="8" y="20" font-size="12" fill="var(--danger-ink)">渲染失败：' + esc(L.reason) + '</text></svg>';
    }
    const w = L.w, h = L.h;
    const out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" width="' + w
      + '" height="' + h + '" data-chart="' + esc(L.chart) + '" data-chart-ok="1" data-chart-points="'
      + L.data.length + '" data-chart-hidden="' + hidden.length + '" role="img" aria-label="' + esc(L.title || ('图表：' + L.chart)) + '">');
    if (L.title) {
      out.push('<text x="8" y="14" font-size="12" font-weight="600" fill="var(--ink)">' + esc(L.title) + '</text>');
    }
    if (L.chart === 'radar') {
      const R = L.radar;
      const poly = function (pts) { return pts.map(function (p) { return fmt(p.x) + ',' + fmt(p.y); }).join(' '); };
      R.rings.forEach(function (ring) {
        out.push('<polygon data-radar-ring="' + ring.ratio + '" points="' + poly(ring.pts)
          + '" fill="none" stroke="var(--rule)" stroke-width="1"/>');
      });
      R.axes.forEach(function (a) {
        out.push('<line data-radar-axis="' + a.i + '" x1="' + fmt(R.cx) + '" y1="' + fmt(R.cy)
          + '" x2="' + fmt(a.x) + '" y2="' + fmt(a.y) + '" stroke="var(--rule)" stroke-width="1"/>');
        out.push('<text data-radar-axis-label="' + a.i + '" x="' + fmt(a.lx) + '" y="' + fmt(a.ly + 3)
          + '" text-anchor="' + (a.anchor || 'middle') + '" font-size="9" fill="var(--ink-3)">' + esc(a.name) + '</text>');
      });
      R.series.forEach(function (s) {
        if (isHidden(s.i)) return;
        out.push('<polygon data-radar-series="' + s.i + '" data-name="' + esc(s.name) + '" points="' + poly(s.pts)
          + '" fill="' + s.color + '" fill-opacity="0.16" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round"/>');
        s.pts.forEach(function (pt) {
          out.push('<circle data-radar-point="' + s.i + '-' + pt.i + '" data-value="' + fmt(pt.value)
            + '" cx="' + fmt(pt.x) + '" cy="' + fmt(pt.y) + '" r="2.4" fill="' + s.color
            + '" stroke="var(--surface)" stroke-width="1"><title>' + esc(s.name) + ' · '
            + esc(R.axes[pt.i] ? R.axes[pt.i].name : ('轴' + (pt.i + 1))) + '：' + esc(fmt(pt.value))
            + '</title></circle>');
        });
      });
      /* 图例：右上角一行系列名（超 4 组已在校验里挡住，这里不截断） */
      R.series.forEach(function (s, i) {
        const ly = 14 + i * 12;
        out.push('<rect data-legend="' + s.i + '" data-legend-name="' + esc(s.name) + '" data-legend-on="'
          + (isHidden(s.i) ? '0' : '1') + '" x="' + fmt(w - 96) + '" y="' + fmt(ly - 7)
          + '" width="8" height="8" rx="2" fill="' + s.color + '"'
          + (isHidden(s.i) ? ' fill-opacity="0.25"' : '') + ' style="cursor:pointer"/>');
        out.push('<text x="' + fmt(w - 84) + '" y="' + fmt(ly) + '" font-size="9" fill="var(--ink-2)">' + esc(s.name) + '</text>');
      });
    } else if (L.chart === 'gauge') {
      const G = L.gauge;
      const arc = function (from, to) {
        const large = 0;   /* 半圆：跨度 ≤ 180°，永远是小弧 */
        return 'M ' + fmt(from.x) + ' ' + fmt(from.y) + ' A ' + fmt(G.r) + ' ' + fmt(G.r) + ' 0 ' + large + ' 1 '
          + fmt(to.x) + ' ' + fmt(to.y);
      };
      out.push('<path data-gauge-track="1" d="' + arc(G.track.from, G.track.to) + '" fill="none" stroke="var(--rule)" stroke-width="10" stroke-linecap="round"/>');
      if (G.clamped > 0) {
        const a0 = Math.PI, a1 = Math.PI + Math.PI * G.clamped;
        const p1 = { x: G.cx + Math.cos(a0) * G.r, y: G.cy + Math.sin(a0) * G.r };
        const p2 = { x: G.cx + Math.cos(a1) * G.r, y: G.cy + Math.sin(a1) * G.r };
        const large = G.clamped > 0.5 ? 1 : 0;
        out.push('<path data-gauge-value="' + fmt(G.value) + '" d="M ' + fmt(p1.x) + ' ' + fmt(p1.y) + ' A ' + fmt(G.r)
          + ' ' + fmt(G.r) + ' 0 ' + large + ' 1 ' + fmt(p2.x) + ' ' + fmt(p2.y) + '" fill="none" stroke="'
          + PALETTE[0] + '" stroke-width="10" stroke-linecap="round"><title>'
          + esc(G.label || '当前值') + '：' + esc(fmt(G.value)) + '（量程 ' + esc(fmt(G.min) + '…' + fmt(G.max))
          + '）</title></path>');
      }
      G.ticks.forEach(function (t) {
        out.push('<line data-gauge-tick="' + t.t + '" x1="' + fmt(t.x) + '" y1="' + fmt(t.y) + '" x2="'
          + fmt(G.cx + (t.x - G.cx) * 0.9) + '" y2="' + fmt(G.cy + (t.y - G.cy) * 0.9)
          + '" stroke="var(--ink-3)" stroke-width="1"/>');
        out.push('<text x="' + fmt(G.cx + (t.x - G.cx) * 1.12) + '" y="' + fmt(G.cy + (t.y - G.cy) * 1.12 + 3)
          + '" text-anchor="middle" font-size="9" fill="var(--ink-3)">' + esc(fmt(t.v)) + '</text>');
      });
      out.push('<text data-gauge-readout="1" x="' + fmt(G.cx) + '" y="' + fmt(G.cy - 6)
        + '" text-anchor="middle" font-size="18" font-weight="600" fill="var(--ink)">' + esc(fmt(G.value)) + '</text>');
      if (G.label) {
        out.push('<text x="' + fmt(G.cx) + '" y="' + fmt(G.cy + 12) + '" text-anchor="middle" font-size="10" fill="var(--ink-3)">'
          + esc(G.label) + '</text>');
      }
      if (G.overflow) {
        out.push('<text data-gauge-overflow="1" x="' + fmt(w / 2) + '" y="' + fmt(G.cy + 30)
          + '" text-anchor="middle" font-size="9" fill="var(--warn-ink)">超出量程（' + esc(fmt(G.min) + '…' + fmt(G.max))
          + '）⇒ 弧形按边界画</text>');
      }
    } else if (L.chart === 'sankey') {
      const S = L.sankey;
      S.links.forEach(function (l) {
        const mx = (l.x1 + l.x2) / 2;
        out.push('<path data-sankey-link="' + l.i + '" data-source="' + esc(l.source) + '" data-target="' + esc(l.target)
          + '" data-value="' + fmt(l.value) + '" d="M ' + fmt(l.x1) + ' ' + fmt(l.y1) + ' C ' + fmt(mx) + ' ' + fmt(l.y1)
          + ', ' + fmt(mx) + ' ' + fmt(l.y2) + ', ' + fmt(l.x2) + ' ' + fmt(l.y2)
          + '" fill="none" stroke="' + PALETTE[0] + '" stroke-opacity="0.32" stroke-width="' + fmt(l.w) + '"><title>'
          + esc(l.source) + ' → ' + esc(l.target) + '：' + esc(fmt(l.value)) + '</title></path>');
      });
      S.nodes.forEach(function (nd) {
        out.push('<rect data-sankey-node="' + esc(nd.id) + '" data-level="' + nd.level + '" x="' + fmt(nd.x) + '" y="'
          + fmt(nd.y) + '" width="' + fmt(nd.w) + '" height="' + fmt(nd.h) + '" rx="3" fill="' + PALETTE[0] + '"><title>' + esc(nd.label) + '</title></rect>');
        out.push('<text x="' + fmt(nd.x + nd.w / 2) + '" y="' + fmt(nd.y + nd.h / 2 + 3)
          + '" text-anchor="middle" font-size="9" fill="var(--surface)">' + esc(nd.label) + '</text>');
      });
    } else if (L.chart === 'pie') {
      const c = L.center;
      L.slices.forEach(function (s) {
        if (isHidden(s.i)) return;
        const x0 = c.x + c.r * Math.cos(s.a0), y0 = c.y + c.r * Math.sin(s.a0);
        const x1 = c.x + c.r * Math.cos(s.a1), y1 = c.y + c.r * Math.sin(s.a1);
        const large = (s.a1 - s.a0) > Math.PI ? 1 : 0;
        out.push('<path data-slice="' + s.i + '" data-label="' + esc(s.label) + '" data-value="' + fmt(s.value)
          + '" d="M ' + fmt(c.x) + ' ' + fmt(c.y) + ' L ' + fmt(x0) + ' ' + fmt(y0)
          + ' A ' + fmt(c.r) + ' ' + fmt(c.r) + ' 0 ' + large + ' 1 ' + fmt(x1) + ' ' + fmt(y1)
          + ' Z" fill="' + s.color + '" stroke="var(--surface)" stroke-width="1.5">'
          + '<title>' + esc(s.label) + '：' + esc(fmt(s.value)) + '</title></path>');
      });
      // 图例：右侧 4 行内，超出的省略并如实计数（不静默丢）
      const legend = L.slices.slice(0, 6);
      legend.forEach(function (s, i) {
        const ly = 24 + i * 14;
        out.push('<rect data-legend="' + s.i + '" data-legend-name="' + esc(s.label) + '" data-legend-on="'
          + (isHidden(s.i) ? '0' : '1') + '" x="' + (w - 92) + '" y="' + (ly - 7)
          + '" width="8" height="8" rx="2" fill="' + s.color + '"'
          + (isHidden(s.i) ? ' fill-opacity="0.25"' : '') + ' style="cursor:pointer"/>');
        out.push('<text x="' + (w - 80) + '" y="' + ly + '" font-size="9" fill="var(--ink-2)">'
          + esc(s.label) + '</text>');
      });
      if (L.slices.length > 6) {
        out.push('<text x="' + (w - 92) + '" y="' + (24 + 6 * 14) + '" font-size="9" fill="var(--ink-3)">… 另 '
          + (L.slices.length - 6) + ' 项</text>');
      }
    } else {
      const p = L.plot;
      // 网格 + y 轴刻度
      L.ticks.forEach(function (t) {
        out.push('<line data-grid="1" x1="' + fmt(p.x) + '" y1="' + fmt(t.y) + '" x2="' + fmt(p.x + p.w)
          + '" y2="' + fmt(t.y) + '" stroke="var(--rule)" stroke-width="1"/>');
        out.push('<text x="' + fmt(p.x - 4) + '" y="' + fmt(t.y + 3) + '" text-anchor="end" font-size="9" fill="var(--ink-3)">'
          + esc(t.label) + '</text>');
      });
      // 0 基线（有负数时加深）
      if (L.chart === 'bar' && L.bars.length && L.bars[0].baseY >= p.y && L.bars[0].baseY <= p.y + p.h) {
        out.push('<line data-zero="1" x1="' + fmt(p.x) + '" y1="' + fmt(L.bars[0].baseY) + '" x2="'
          + fmt(p.x + p.w) + '" y2="' + fmt(L.bars[0].baseY) + '" stroke="var(--control)" stroke-width="1"/>');
      }
      // x 轴标签（隔 n 个画，不叠字）
      const stride = labelStride(L.data.length, p.w);
      L.data.forEach(function (d, i) {
        if (i % stride !== 0) return;
        const x = L.chart === 'scatter' ? L.dots[i].x : (p.x + (L.data.length === 1 ? p.w / 2 : (i / (L.data.length - 1)) * p.w));
        out.push('<text x="' + fmt(x) + '" y="' + fmt(p.y + p.h + 14) + '" text-anchor="middle" font-size="9" fill="var(--ink-3)">'
          + esc(d.label) + '</text>');
      });
      if (L.area) {
        const pts = L.area.pts;
        let d = 'M ' + fmt(pts[0].x) + ' ' + fmt(L.area.baseY);
        pts.forEach(function (pt) { d += ' L ' + fmt(pt.x) + ' ' + fmt(pt.y); });
        d += ' L ' + fmt(pts[pts.length - 1].x) + ' ' + fmt(L.area.baseY) + ' Z';
        out.push('<path data-area="1" d="' + d + '" fill="' + L.area.color + '" fill-opacity="0.14" stroke="none"/>');
      }
      if (L.line) {
        const pts = L.line.pts;
        let d = 'M ' + fmt(pts[0].x) + ' ' + fmt(pts[0].y);
        for (let i = 1; i < pts.length; i++) d += ' L ' + fmt(pts[i].x) + ' ' + fmt(pts[i].y);
        out.push('<path data-line="1" d="' + d + '" fill="none" stroke="' + L.line.color
          + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');
      }
      L.bars.forEach(function (b) {
        out.push('<rect data-bar="' + b.i + '" data-label="' + esc(b.label) + '" data-value="' + fmt(b.value)
          + '" x="' + fmt(b.x) + '" y="' + fmt(b.y) + '" width="' + fmt(b.w) + '" height="' + fmt(b.h)
          + '" rx="2" fill="' + b.color + '"><title>' + esc(b.label) + '：' + esc(fmt(b.value)) + '</title></rect>');
      });
      L.dots.forEach(function (d) {
        out.push('<circle data-point="' + d.i + '" data-label="' + esc(d.label) + '" cx="' + fmt(d.x)
          + '" cy="' + fmt(d.y) + '" r="2.6" fill="' + PALETTE[0] + '" stroke="var(--surface)" stroke-width="1">'
          + '<title>' + esc(d.label) + '：' + esc(fmt(d.value)) + '</title></circle>');
      });
    }
    out.push('</svg>');
    /* 说明：`fill="var(--x)"` 这种**呈现属性里的 CSS 变量**在 Chromium（本应用唯一的渲染器）
     * 会被解析成 token 的颜色 —— 已实测（attr 与 inline style 都解析到同一个红色）；
     * 因此这里不需要再补一份 inline style（补了就是同一事实两处表达）。 */
    return out.join('');
  }

  return {
    CHARTS: CHARTS, LIMITS: LIMITS, PALETTE: PALETTE,
    parse: parse, layout: layout, svg: svg,
    esc: esc, niceStep: niceStep
  };
});
