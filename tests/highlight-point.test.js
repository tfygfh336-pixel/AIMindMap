/* ============================================================
 * tests/highlight-point.test.js — `point --mode highlight` 的**规划层**判据（F-018 第二步）
 * ------------------------------------------------------------
 * 只测能机械判的那一半（与 tests/control-point.test.js 同一条分工）：
 *   · `highlight` 在封闭表里（与 src/control.js 的 POINT_MODES 逐字相同）；
 *   · 必填项：没 ids ⇒ 响亮拒绝；没 project ⇒ 拒绝；
 *   · 生成的 JS **只调** `MM.highlightNodeIds`（不在规划器里再写一套 classList 判定）；
 *   · 注入面：id 里带 `"); global.pwned = 1; //` 时，假渲染层收到的 id **逐字相同**、无副作用。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import vm from 'vm';
import control from '../src/control.js';
import plan from '../src/control-plan.js';

function fakeWindow(projectName) {
  const got = { ids: null, fit: null };
  const win = {
    MM: {
      getState: () => ({ project: { name: projectName }, jm: {} }),
      highlightNodeIds: (ids) => { got.ids = ids; return { hit: ids.length, dim: 0, total: ids.length, unknown: [], hitIds: ids }; },
      fitToNodes: (ids) => { got.fit = ids; return { s: 1 }; }
    }
  };
  return { win: win, got: got };
}

function run(js, win) {
  const sandbox = { window: win, console: console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return vm.runInContext(js, sandbox, { filename: 'point-highlight.js' });
}

describe('A. 封闭表与必填项', () => {
  it('A1 highlight 在两张表里（CLI 与规划器同一份语义）', () => {
    expect(control.POINT_MODES).toContain('highlight');
    expect(plan.POINT_MODES).toEqual(control.POINT_MODES);
  });

  it('A2 没有 ids ⇒ 响亮拒绝（不是"高亮 0 个"的假成功）', () => {
    const r = plan.planPointAction({ mode: 'highlight', project: 'p' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('ids');
  });

  it('A3 没有 project ⇒ 拒绝（视图动作只作用于界面当前项目）', () => {
    const r = plan.planPointAction({ mode: 'highlight', ids: ['a'] });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('project');
  });
});

describe('B. 生成的 JS', () => {
  it('B1 只调 highlightNodeIds（判定与写 DOM 都不在规划器里）', () => {
    const p = plan.planPointAction({ mode: 'highlight', project: 'comnet', ids: ['n2', 'n4'] });
    expect(p.ok).toBe(true);
    expect(p.js).toContain('highlightNodeIds');
    expect(p.js).not.toContain('classList');
  });

  it('B2 真跑：假渲染层收到逐字相同的 id，回执带读数', () => {
    const p = plan.planPointAction({ mode: 'highlight', project: 'comnet', ids: ['n2', 'n4'] });
    const f = fakeWindow('comnet');
    const r = run(p.js, f.win);
    expect(f.got.ids).toEqual(['n2', 'n4']);
    expect(r.ok).toBe(true);
    expect(r.highlighted).toBe(2);
  });

  it('B3 项目不符 ⇒ 拒绝并点名两个项目（不切项目）', () => {
    const p = plan.planPointAction({ mode: 'highlight', project: 'comnet', ids: ['a'] });
    const f = fakeWindow('book-linux-net');
    const r = run(p.js, f.win);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('comnet');
    expect(r.reason).toContain('book-linux-net');
  });

  it('B4 注入面：id 带 JS 片段时被 JSON.stringify 转义，假渲染层收到的逐字相同、无副作用', () => {
    const evil = '"); global.pwned = 1; //';
    const p = plan.planPointAction({ mode: 'highlight', project: 'comnet', ids: [evil, 'n1'] });
    const f = fakeWindow('comnet');
    const sandbox = { window: f.win, console: console };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const r = vm.runInContext(p.js, sandbox, { filename: 'point-highlight-evil.js' });
    expect(f.got.ids).toEqual([evil, 'n1']);
    expect(r.ok).toBe(true);
    expect(sandbox.pwned).toBe(undefined);
  });
});
