/* tests/node-shape.test.js —— 卡 tmwkt7tmz：节点框形状「贴到 DOM」的判据（不依赖 Electron）
 * ------------------------------------------------------------
 * 背景：老板报「主题功能导入后，节点框形状功能好像丢失了」。形状是**画在元素类上的**
 * （`mm-shape-*` + `data-mm-shape`）⇒ 只要"贴"这一步在任一重建路径上漏掉，形状就消失。
 * 本测试钉住三件事：
 *   ① `applyShapeToEl` 对 diamond / round 写类 + `data-mm-shape`；rect 把两者都清掉（幂等）
 *   ② `applyNodeShapes` 会扫遍所有 `jmnode[nodeid]`（重建后的新元素也在内）
 *   ③ `shapesState` 的 `data` 与 `dom` 计数一致、`mismatch` 为空（= 形状没丢）
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer', 'node-shape.js'), 'utf8');

/* 极简 DOM 桩：只实现本模块用到的 API */
/* 上面的写法太绕：用工厂重写一份干净的 */
function mkEl(attrs) {
  const cls = new Set();
  const a = Object.assign({}, attrs || {});
  const el = {
    className: '',
    classList: {
      add(c) { cls.add(c); el.className = Array.from(cls).join(' '); },
      remove(c) { cls.delete(c); el.className = Array.from(cls).join(' '); },
      contains(c) { return cls.has(c); }
    },
    getAttribute(k) { return k in a ? a[k] : null; },
    setAttribute(k, v) { a[k] = String(v); },
    removeAttribute(k) { delete a[k]; },
    attrs: a
  };
  return el;
}

function boot() {
  /* host：模拟 `jmnodes` 层，`querySelectorAll('jmnode[nodeid]')` 返回所有节点元素 */
  const byId = {};
  const host = {
    querySelectorAll() { return Object.keys(byId).map((k) => byId[k]); },
    querySelector(sel) {
      const m = /nodeid="([^"]+)"/.exec(sel || '');
      return (m && byId[m[1]]) || null;
    }
  };
  const nodes = {};
  const adapter = {
    getNode(jm, id) { return (nodes[id] && { id: id, data: nodes[id] }) || null; }
  };
  const jm = { mind: { nodes: {} }, view: { e_panel: host } };
  /* 每个节点元素重新建一份（模拟"重建后的新元素"） */
  function setNode(id, shape) {
    nodes[id] = shape ? { shape: shape } : {};
    jm.mind.nodes[id] = { id: id, data: nodes[id] };
    byId[id] = mkEl({ nodeid: id });
    return byId[id];
  }
  const win = {
    MM: {
      adapter: adapter,
      NODE_SHAPES: ['rect', 'diamond', 'round', 'circle'],
      shapeClass: (s) => ({ rect: '', diamond: 'mm-shape-diamond', round: 'mm-shape-round', circle: 'mm-shape-circle' }[s] || ''),
      shapeOf: (n) => {
        const raw = (n && (n.shape !== undefined ? n.shape : (n.data && n.data.shape))) || 'rect';
        return ['rect', 'diamond', 'round', 'circle'].indexOf(raw) >= 0 ? raw : 'rect';
      }
    },
    document: { getElementById: () => host }
  };
  win.window = win;
  new Function('window', 'self', SRC)(win, win);
  win.MM.nodeShape.setDefaultMind(() => jm);
  return { MM: win.MM, jm, host, setNode, nodes, byId };
}

describe('① applyShapeToEl：类 + data-mm-shape（rect 清空，幂等）', () => {
  it('diamond / round 写类与属性；rect 清掉；重复调用不再改动', () => {
    const { MM } = boot();
    const el = mkEl({ nodeid: 'a' });
    expect(MM.nodeShape.applyShapeToEl(el, 'diamond')).toBe(1);
    expect(el.getAttribute('data-mm-shape')).toBe('diamond');
    expect(el.classList.contains('mm-shape-diamond')).toBe(true);
    expect(MM.nodeShape.applyShapeToEl(el, 'diamond')).toBe(0);   // 幂等
    expect(MM.nodeShape.applyShapeToEl(el, 'rect')).toBe(1);
    expect(el.getAttribute('data-mm-shape')).toBe(null);
    expect(el.classList.contains('mm-shape-diamond')).toBe(false);
  });
});

describe('② applyNodeShapes：扫遍所有 jmnode[nodeid]（重建后的新元素也算）', () => {
  it('3 个节点（diamond/round/rect）一次贴齐', () => {
    const { MM, setNode, byId } = boot();
    setNode('a', 'diamond'); setNode('b', 'round'); setNode('c', null);
    const changed = MM.nodeShape.applyNodeShapes();
    expect(changed).toBe(2);                                   // 只有两个非 rect 需要改
    expect(byId.a.getAttribute('data-mm-shape')).toBe('diamond');
    expect(byId.b.getAttribute('data-mm-shape')).toBe('round');
    expect(byId.c.getAttribute('data-mm-shape')).toBe(null);
  });
  it('模拟"元素被重建"：换一个新元素后再贴一次，形状回来', () => {
    const { MM, setNode, byId } = boot();
    setNode('a', 'diamond');
    MM.nodeShape.applyNodeShapes();
    expect(byId.a.getAttribute('data-mm-shape')).toBe('diamond');
    /* 重建：新元素（没有任何类/属性） */
    setNode('a', 'diamond');
    expect(byId.a.getAttribute('data-mm-shape')).toBe(null);
    MM.nodeShape.applyNodeShapes();
    expect(byId.a.getAttribute('data-mm-shape')).toBe('diamond');
  });
});

describe('③ shapesState：data 与 dom 计数一致、mismatch 为空（= 形状没丢）', () => {
  it('贴完之后 data=2、dom=2、mismatch=[]', () => {
    const { MM, setNode } = boot();
    setNode('a', 'diamond'); setNode('b', 'round'); setNode('c', null);
    MM.nodeShape.applyNodeShapes();
    const st = MM.shapesState();
    expect(st.data).toBe(2);
    expect(st.dom).toBe(2);
    expect(st.mismatch).toEqual([]);
  });
  it('元素重建后没重贴 ⇒ mismatch 立刻点名（这就是"形状丢了"的读数）', () => {
    const { MM, setNode } = boot();
    setNode('a', 'diamond');
    MM.nodeShape.applyNodeShapes();
    setNode('a', 'diamond');            // 重建，未重贴
    const st = MM.shapesState();
    expect(st.data).toBe(1);
    expect(st.dom).toBe(0);
    expect(st.mismatch.length).toBe(1);
    expect(st.mismatch[0]).toMatchObject({ id: 'a', data: 'diamond', dom: 'rect' });
  });
});
