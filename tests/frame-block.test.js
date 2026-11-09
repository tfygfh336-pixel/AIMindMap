/* 框块 frame（卡 tmw6sq5b9）：校验 / 剥标签 / 固定 3×2 / 数据形状。
 * 画法与手势读数在 .review/20261107-框块/（Chrome 真渲染 + 真 resize 拖动）。 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

global.self = global.self || global.window || {};
global.window = global.self;
new Function('window', fs.readFileSync(path.resolve('renderer', 'embed-block.js'), 'utf8'))(global.window);
const MM = global.window.MM;

const spec = (cells, extra) => Object.assign({ kind: 'frame', rows: 3, cols: 2, cells }, extra || {});

describe('框块：校验与数据形状', () => {
  it('合法 6 格 ⇒ 铺成 3×2 二维表（没填的格子是空串）', () => {
    const r = MM.embedOf(spec([{ r: 0, c: 0, text: 'A' }, { r: 1, c: 1, text: 'B' }, { r: 2, c: 0, text: 'C' }]));
    expect(r.ok).toBe(true);
    expect(r.spec.cells).toEqual([['A', ''], ['', 'B'], ['C', '']]);
    expect(r.spec.rows).toBe(3);
    expect(r.spec.cols).toBe(2);
  });

  it('不是 3×2 ⇒ 红并说清（例如 2×2）', () => {
    const r = MM.embedOf(spec([{ r: 0, c: 0, text: 'A' }], { rows: 2, cols: 2 }));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('3 行 × 2 列');
  });

  it('坐标越界 ⇒ 红（r=3 / c=2 都不许）', () => {
    expect(MM.embedOf(spec([{ r: 3, c: 0, text: 'x' }])).ok).toBe(false);
    expect(MM.embedOf(spec([{ r: 0, c: 2, text: 'x' }])).ok).toBe(false);
  });

  it('空框 ⇒ 红（无数据的形状由三态口径处理）', () => {
    const r = MM.embedOf(spec([]));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('还没有内容');
  });

  it('单格 > 40 字 ⇒ 红（框里是短文本）', () => {
    const r = MM.embedOf(spec([{ r: 0, c: 0, text: 'x'.repeat(41) }]));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('40');
  });
});

describe('框块：文本一律剥标签（负例必须被剥）', () => {
  it('<img onerror> ⇒ 文本被剥成空串，且 strips 计数 1', () => {
    const r = MM.embedOf(spec([{ r: 0, c: 0, text: '<img src=x onerror=alert(1)>' }]));
    expect(r.ok).toBe(true);
    expect(r.spec.cells[0][0]).toBe('');
    expect(r.spec.strips).toBe(1);
  });

  it('混排：<b>粗</b>标题 ⇒ 只留纯文本「粗标题」', () => {
    const r = MM.embedOf(spec([{ r: 0, c: 0, text: '<b>粗</b>标题' }]));
    expect(r.spec.cells[0][0]).toBe('粗标题');
    expect(r.spec.strips).toBe(1);
  });
});

describe('框块：登记面', () => {
  it('schema 的 EMBED_KINDS 含 frame', () => {
    const src = fs.readFileSync(path.resolve('src', 'schema.js'), 'utf8');
    expect(src).toMatch(/EMBED_KINDS\s*=\s*Object\.freeze\(\[[^\]]*'frame'/);
  });
  it('app-core 的 KIND_FIELDS 有 frame（写盘白名单不会丢掉 cells）', () => {
    const src = fs.readFileSync(path.resolve('renderer', 'app-core.js'), 'utf8');
    expect(src).toMatch(/frame:\s*\['rows',\s*'cols',\s*'cells'\]/);
  });
});

describe('框块拖动：ESC 中止（tmw6x0ill）', () => {
  it('embed-block.js 把 ESC 接到 abortBlockGesture（诊断前没有这条绑定）', () => {
    const src = fs.readFileSync(path.resolve('renderer', 'embed-block.js'), 'utf8');
    expect(src).toMatch(/keydown[\s\S]{0,240}Escape[\s\S]{0,240}abortBlockGesture/);
  });
  it('块元素带 data-kind（探针按它找 frame 块，不靠猜）', () => {
    const src = fs.readFileSync(path.resolve('renderer', 'embed-block.js'), 'utf8');
    expect(src).toMatch(/setAttribute\('data-kind',\s*info\.kind/);
  });
});
