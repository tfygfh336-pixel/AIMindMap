/* ============================================================
 * tests/embed-layered-slots.test.js —— 「设备框（一框三行两列）」这一批的三条判据
 * ------------------------------------------------------------
 * 本批（卡 `tmw4la6jz` 的第 1 格）落地三样东西，每样都有**它自己的坏法**：
 *   ① **块参与布局**（`MM.adapter.setNodeFootprint` / `clearNodeFootprint` / `relayout`）：
 *      坏法 = "尺寸变了但布局没跟着变"（邻居照旧被压）或"删了块还占着原来的地方"（永态）。
 *      ⇒ 判据必须看**库的缓存尺寸**（`_data.view.width/height`）有没有真的变、以及重排有没有被调到。
 *   ② **多文字槽**（`items[].slots`，1–3 行小字）：坏法 = 超限静默丢内容、或者改了 slots 块不重建。
 *      ⇒ 判据看"超限失败 + 原因"与"签名随 slots 变"（签名不变 = 改了个寂寞）。
 *   ③ **层别名**（`layers[].id`）：坏法 = 形状不合法的别名被写进盘、或改别名后块不重建。
 *      ⇒ 契约侧（`src/schema.js`）与渲染侧（`MM.embedOf`）**两边都要判**，且老数据必须零变化。
 *
 * 渲染层是本文件用**假 window/document 装进来的**（`renderer/embed-block.js` 是 IIFE，只能这么取）：
 * `embedOf` / `layeredSig` 都是纯逻辑，不需要真 DOM —— 真渲染由冒烟域 65 在真帧里验。
 * ============================================================ */
import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const SCHEMA = require('../src/schema.js');

/* ---------------- 把渲染层的 IIFE 装进假 window ---------------- */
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
let win = null;
/** 把渲染层的 IIFE 装进**假 window**（这些文件是浏览器脚本，没有 `module.exports`）——
 *  与产品加载顺序一致：先把 `mindmap-adapter.js` 装上（`embed-block.js` 的足迹判定要读 `MM.adapter`），
 *  再装 `embed-block.js`。 */
function loadInto(target) {
  ['mindmap-adapter.js', 'embed-block.js'].forEach((f) => {
    const src = fs.readFileSync(path.resolve('renderer', f), 'utf8');
    new Function('window', 'document', src)(target, stubDoc);
  });
  return target.MM;
}
beforeAll(() => {
  win = { MM: {}, document: stubDoc };
  win.window = win;
  MM = loadInto(win);
});

const nodeWith = (layers) => ({ id: 'n1', data: { embed: { kind: 'layered', w: 360, h: 220, layers: layers } } });
const proj = (embed) => ({
  meta: { name: 'p' }, format: 'node_tree',
  data: { id: 'root', topic: '根', children: [{ id: 'n1', topic: '节点', embed: embed }] }
});

describe('① 块参与布局：节点盒（缓存尺寸）的读写', () => {
  it('`setNodeFootprint` 写 min-width/min-height + 库的缓存尺寸，并**如实报"变没变"**', () => {
    const adapter = MM.adapter;                   // 适配层已随假 window 一起装上（见 beforeAll）
    const el = stubEl();
    const node = { id: 'n1', _data: { view: { element: el, width: 38, height: 38 } } };
    const jm = { get_node: () => node };
    const A = MM.adapter;
    expect(typeof adapter.setNodeFootprint).toBe('function');

    expect(A.setNodeFootprint(jm, 'n1', 372, 232)).toBe(true);      // 变了
    expect(el.style.minWidth).toBe('372px');
    expect(el.style.minHeight).toBe('232px');
    expect(node._data.view.width).toBe(372);                        // 脱离文档 ⇒ 退回目标值（不拿 0）
    expect(node._data.view.height).toBe(232);

    expect(A.setNodeFootprint(jm, 'n1', 372, 232)).toBe(false);     // 幂等：不变就说不变
    expect(A.setNodeFootprint(jm, 'n1', 200, 120)).toBe(true);      // 变小也要生效
    expect(node._data.view.width).toBe(200);
  });

  it('`clearNodeFootprint` 撤掉足迹（否则删块之后节点永远"块那么大"）', () => {
    const el = stubEl();
    const node = { id: 'n1', _data: { view: { element: el, width: 372, height: 232 } } };
    const jm = { get_node: () => node };
    const A = MM.adapter;
    A.clearNodeFootprint(jm, 'n1');
    expect(el.style.minWidth).toBe('');
    expect(el.style.minHeight).toBe('');
  });

  it('`relayout` 转发的就是库那一个重排出口 `view.relayout()`', () => {
    const A = MM.adapter;
    let called = 0;
    A.relayout({ view: { relayout() { called++; return true; } } });
    expect(called).toBe(1);
    expect(A.relayout({})).toBe(false);        // 拿不到出口 ⇒ 如实 false，不假装排过
  });
});

describe('② 多文字槽 `items[].slots`：契约 + 渲染两侧都判', () => {
  it('契约侧：1–3 行非空字符串可以；4 行 / 空行 / 非数组 ⇒ 逐条判红并点名', () => {
    expect(SCHEMA.validateProject(proj({
      kind: 'layered', w: 360, h: 220,
      layers: [{ title: '设备', items: [{ label: 'SW-01', slots: ['华为 S5720', '48 口', 'GE0/0/1'] }] }]
    })).ok).toBe(true);

    const four = SCHEMA.validateProject(proj({
      kind: 'layered', w: 360, h: 220,
      layers: [{ title: '设备', items: [{ label: 'x', slots: ['a', 'b', 'c', 'd'] }] }]
    }));
    expect(four.ok).toBe(false);
    expect(four.errors.join('\n')).toMatch(/slots 最多 3 行/);

    const empty = SCHEMA.validateProject(proj({
      kind: 'layered', w: 360, h: 220,
      layers: [{ title: '设备', items: [{ label: 'x', slots: ['  '] }] }]
    }));
    expect(empty.ok).toBe(false);
    expect(empty.errors.join('\n')).toMatch(/slots\[0\] 必须是非空字符串/);
  });

  it('渲染侧：`embedOf` 收下 slots；**超限就是失败 + 原因**（不静默丢内容）', () => {
    const ok = MM.embedOf(nodeWith([{ title: '设备', items: [{ label: 'SW-01', slots: ['华为 S5720', '48 口'] }] }]));
    expect(ok.ok).toBe(true);
    expect(ok.spec.layers[0].items[0].slots).toEqual(['华为 S5720', '48 口']);

    const tooMany = MM.embedOf(nodeWith([{ title: '设备', items: [{ label: 'x', slots: ['a', 'b', 'c', 'd'] }] }]));
    expect(tooMany.ok).toBe(false);
    expect(tooMany.reason).toMatch(/超过上限 3/);
  });

  it('签名随 slots 变（否则"改了 slots、块原地不变"= 改了没生效）', () => {
    const a = MM.embedOf(nodeWith([{ title: 't', items: [{ label: 'a' }] }])).sig;
    const b = MM.embedOf(nodeWith([{ title: 't', items: [{ label: 'a', slots: ['b'] }] }])).sig;
    expect(a).not.toBe(b);
  });

  it('老数据（没有 slots）⇒ `slots: []`、validate 通过、画法不变（缺省不写键）', () => {
    const d = proj({ kind: 'layered', w: 320, h: 200, layers: [{ title: '层', items: [{ label: '条目' }] }] });
    expect(SCHEMA.validateProject(d).ok).toBe(true);
    const info = MM.embedOf({ id: 'n1', data: { embed: d.data.children[0].embed } });
    expect(info.ok).toBe(true);
    expect(info.spec.layers[0].items[0].slots).toEqual([]);
    expect(info.spec.layers[0].id).toBe('');
  });
});

describe('③ 层别名 `layers[].id`：稳定名字（改标题不换身份）', () => {
  it('契约侧：合法别名通过；大写/空格 ⇒ 判红并点名（含"不想要就别写这个键"的出路）', () => {
    expect(SCHEMA.validateProject(proj({
      kind: 'layered', w: 360, h: 220,
      layers: [{ id: 'l-device', title: '设备', items: [{ label: 'x' }] }]
    })).ok).toBe(true);

    const bad = SCHEMA.validateProject(proj({
      kind: 'layered', w: 360, h: 220,
      layers: [{ id: 'L Device', title: '设备', items: [{ label: 'x' }] }]
    }));
    expect(bad.ok).toBe(false);
    expect(bad.errors.join('\n')).toMatch(/embed\.layers\[0\]\.id 必须是/);
  });

  it('渲染侧：别名进 spec；**改别名也要换块**（进签名）', () => {
    const withId = MM.embedOf(nodeWith([{ id: 'l-device', title: '设备', items: [{ label: 'x' }] }]));
    expect(withId.ok).toBe(true);
    expect(withId.spec.layers[0].id).toBe('l-device');

    const noId = MM.embedOf(nodeWith([{ title: '设备', items: [{ label: 'x' }] }]));
    expect(withId.sig).not.toBe(noId.sig);
  });
});
