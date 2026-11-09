/* renderer/embed-menu.js —— 「插入内嵌块」的**唯一**清单来源（右键菜单 + 命令面板共用）
 * ---------------------------------------------------------------------------
 * 老板口径（2026-11-06）：「图表 8 种」是**目标态**，不许硬编码 —— 菜单项必须
 *   从 `MMSchema.EMBED_KINDS` + `MMSchema.EMBED_CHARTS` **现算**：
 *   现在生成 4 kinds / 5 charts；dev-render 的 radar/gauge/sankey 并进 schema 后，
 *   **界面一个字都不用改**，自动变 8 种图表。
 *
 * 同源怎么保证（这是本文件存在的唯一理由）：
 *   `src/schema.js` 是 UMD，且**已经**在 `renderer/index.html:493` 加载 ⇒ 渲染层读的是
 *   与 CLI/校验同一份常量，本文件**不允许**写第二份 kind 清单（写了就是两处会漂的真值）。
 *
 * 每项带一行"能画什么"（`hint`）：说明与 kind 同源（同一张表里），也不散落到菜单文案里。
 */
'use strict';
(function (root) {
  const MM = root.MM = root.MM || {};

  /** 每个 kind 的"能画什么"—— 只放**说明**，不含任何 kind 清单（清单只有 schema 一处） */
  const HINTS = {
    svg: '矢量图：静态图形、示意图（在块里按 SVG 原样画）',
    mermaid: '流程图/时序图等 Mermaid 图源（懒加载渲染色）',
    layered: '分层块：层名 + 若干条目（适合结构/层级材料）',
    chart: '数据图表：给点数据出图（类型见下一级）',
    ui: '交互块：按钮 / 勾选 / 单选 / 滑块 / 页签，点一下就地变化（状态只在内存，不落盘、不联网）',
    sandbox: '沙箱 HTML：自包含 HTML 在 iframe 里跑（禁网、禁 IPC、禁 file://，体积有上限）',
    zzprobe: '（临时探针 kind，仅用于同源判据）'
  };
  const CHART_HINTS = {
    bar: '柱状图：比大小', line: '折线图：看趋势', area: '面积图：看累计/量',
    pie: '饼图：看占比', scatter: '散点图：看分布/相关',
    radar: '雷达图：多轴对比（给 axes + series）',
    gauge: '仪表盘：一个值在量程里的位置（给 min/max/value）',
    sankey: '桑基图：流向与流量（给 nodes + links）'
  };

  /** @returns {Array<{id, label, hint, kind, chart?}>} 由 schema 现算的**完整**清单 */
  function items() {
    const S = root.MMSchema || (typeof require === 'function' ? require('../src/schema.js') : null);
    if (!S) throw new Error('embed-menu: 拿不到 MMSchema（src/schema.js 没加载？）');
    const kinds = S.EMBED_KINDS || [];
    const charts = S.EMBED_CHARTS || [];
    const out = [];
    kinds.forEach((k) => {
      if (k === 'chart') {
        /* 父项也算一项：判据是「菜单项数 == kinds + charts」（4+5=9），
         * 所以 chart 本身作为**分组项**也出现，下面再展开 5 个具体类型。 */
        out.push({ id: 'chart', label: '图表', hint: HINTS.chart, kind: 'chart' });
        charts.forEach((c) => out.push({
          id: 'chart:' + c, label: '图表 · ' + c, hint: CHART_HINTS[c] || ('图表：' + c),
          kind: 'chart', chart: c
        }));
      } else {
        out.push({ id: k, label: k, hint: HINTS[k] || ('内嵌块：' + k), kind: k });
      }
    });
    return out;
  }

  /** 判据用：清单条数与 schema 的"kinds + charts"是否相等（同源的机械形态） */
  function countCheck() {
    const S = root.MMSchema || (typeof require === 'function' ? require('../src/schema.js') : null);
    const kinds = (S && S.EMBED_KINDS) || [];
    const charts = (S && S.EMBED_CHARTS) || [];
    const expect = kinds.length + charts.length;      // chart 展开成 charts（chart 本身不单列）
    const actual = items().length;
    return { expect, actual, ok: expect === actual, kinds: kinds.length, charts: charts.length };
  }

  /** 每种 kind 的**示例载荷**：插入一份"能看见的"东西（数据编辑仍走 CLI `embed-set`） */
  function demoOf(it) {
    if (it.kind === 'svg') {
      return { kind: 'svg', w: 240, h: 120,
        src: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120">'
          + '<rect x="8" y="8" width="224" height="104" rx="8" fill="#3b82f6" opacity="0.18"/>'
          + '<text x="120" y="68" text-anchor="middle" font-size="16" fill="#3b82f6">SVG 块</text></svg>' };
    }
    if (it.kind === 'mermaid') return { kind: 'mermaid', w: 320, h: 200, src: 'graph LR; A[开始]-->B{判断}; B-->|是|C[结束]' };
    if (it.kind === 'layered') {
      return { kind: 'layered', w: 320, h: 200,
        layers: [{ title: '第一层', items: [{ label: '条目 A' }, { label: '条目 B' }] },
          { title: '第二层', items: [{ label: '条目 C' }] }] };
    }
    if (it.kind === 'ui') {
      /* 声明式交互组件（renderer/embed-ui.js 唯一实现）：给一份**能点**的示例 —— 一个滑块。 */
      return { kind: 'ui', ui: 'slider', min: 0, max: 100, value: 50, step: 5, w: 240, h: 120 };
    }
    if (it.kind === 'sandbox') {
      /* 自包含 HTML 进 <iframe sandbox>：一段**无脚本、无外链**的最小正文。 */
      return { kind: 'sandbox', w: 320, h: 200,
        html: '<!doctype html><body style="margin:0;font:14px system-ui;padding:12px">'
          + '<h3 style="margin:0 0 8px">沙箱块</h3><p style="margin:0">这段 HTML 跑在 sandbox iframe 里。</p></body>' };
    }
    if (it.kind === 'chart' && it.chart) {
      return { kind: 'chart', chart: it.chart, title: it.chart, w: 320, h: 200,
        data: [{ label: 'A', value: 3 }, { label: 'B', value: 7 }, { label: 'C', value: 5 }] };
    }
    return null;
  }

  /** 插入到当前选中节点（唯一实现：右键菜单与命令面板都调它） */
  function insert(it, nodeId) {
    const M = root.MM || {};
    if (!M.setNodeEmbed) return { ok: false, reason: 'MM.setNodeEmbed 没载入' };
    const id = nodeId || (M.selectedNodeId ? M.selectedNodeId() : null);
    if (!id) return { ok: false, reason: '先选中一个节点再插入' };
    const spec = demoOf(it);
    if (!spec) return { ok: false, reason: '这种块没有示例载荷：' + (it && it.id) };
    return M.setNodeEmbed(id, spec);
  }

  MM.embedMenu = { items, countCheck, insert, demoOf, HINTS };
  if (typeof module === 'object' && module.exports) module.exports = MM.embedMenu;
})(typeof globalThis !== 'undefined' ? globalThis : this);
