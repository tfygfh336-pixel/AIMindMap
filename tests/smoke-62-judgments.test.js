/* ============================================================
 * tests/smoke-61-judgments.test.js —— 域 62（拖浮框到侧栏 + 画布鼠标状态复位）的**判据形态锁** + 夹具自述
 * ------------------------------------------------------------
 * 理由与 `tests/smoke-60-judgments.test.js` 相同：域 62 的三条断言跑在真 Electron 里（G5），
 * 但"判据被悄悄削弱"（例如把 `dashedCount===0` 删掉、把对照组整段删掉）在**产品此刻是对的**时
 * 不会变红 ⇒ 这里用毫秒级的静态断言把形态钉住（G3）。
 * 三件事必须永远成立：
 *   ① 投喂走的是**主进程回执那条入口**（`fdDropFromSidebarIds`）—— 直接调 `fdDropToSidebar`
 *     就等于"根本没验回执接线"（这条链最容易断的正是接线）；
 *   ② 复位三样**每样都有一格断言**（虚线框数 / `mm-dragging` / 光标），少一样就是一种残留；
 *   ③ **必须有一个对照组**（普通松手不投喂）—— 否则"投喂恒发生"的缺陷也能过。
 * ============================================================ */
'use strict';

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REL = 'scripts/smoke/62-fd-drop-sidebar.js';
const RAW = fs.readFileSync(path.join(ROOT, REL), 'utf8');
const assertions = require(path.join(ROOT, REL));

const count = (hay, needle) => String(hay).split(needle).length - 1;
function countNodes(n) { if (!n || typeof n !== 'object') return 0; let k = 1; (n.children || []).forEach((c) => { k += countNodes(c); }); return k; }

describe('域 62：自述与事实一致', () => {
  it('三条断言都在，且 `fixture.asserts` 是现算的', () => {
    expect(Array.isArray(assertions)).toBe(true);
    expect(assertions.length).toBe(3);
    expect(assertions.fixture.asserts).toBe(assertions.length);
  });

  it('`fixture.name` / `nodes` 与 `fixture.data()` 现算一致（夹具是准）', () => {
    const f = assertions.fixture;
    const d = f.data();
    expect(d.meta.name).toBe(f.name);
    expect(countNodes(d.data)).toBe(f.nodes);
    /* 关联笔记那条断言要能开出一块 `kind==='assoc'` 的浮框 ⇒ 夹具里**必须**有一条关联 */
    expect(Array.isArray(d.assoc)).toBe(true);
    expect(d.assoc.length).toBeGreaterThanOrEqual(1);
  });
});

describe('域 62：三条判据的形态锁', () => {
  it('① 投喂必须走**主进程回执入口**（`fdDropFromSidebarIds`），不是直接调 `fdDropToSidebar`', () => {
    expect(count(RAW, 'MM.fdDropFromSidebarIds(')).toBeGreaterThanOrEqual(2);
    expect(count(RAW, 'MM.fdDropToSidebar(')).toBe(0);
  });

  it('① 合成 id 的两种形状都被驱动过（node / assoc 各一次）', () => {
    expect(RAW).toContain("'fdbox:node:n1'");
    expect(RAW).toContain('fdbox:assoc:a-smoke');
  });

  it('② 复位三样**每样一格**：虚线框数 / mm-dragging / 光标（grabbing）', () => {
    expect(count(RAW, 'dashedCount')).toBeGreaterThanOrEqual(2);
    expect(count(RAW, 'draggingClass')).toBeGreaterThanOrEqual(2);
    expect(count(RAW, 'grabbing')).toBeGreaterThanOrEqual(2);
    expect(RAW).toContain('selectionDrag');
  });

  it('② 投喂 ≠ 移动：框必须回原位（对比拖前/拖后 left/top）', () => {
    expect(count(RAW, '框没回原位')).toBeGreaterThanOrEqual(2);
    expect(RAW).toContain('Math.abs(after.left - before.left) <= 1');
  });

  it('③ 对照组存在：普通松手 ⇒ 不投喂，但状态照样复位', () => {
    expect(RAW).toContain('对照组：普通松手');
    expect(RAW).toContain('对照组却投喂了');
    expect(RAW).toContain('after.sent !== 0 || after.assoc !== 0');
  });

  it('投喂的下游用桩记录并**恢复**（不许把桩留在真页面里）', () => {
    expect(RAW).toContain('__fd61_saved');
    expect(count(RAW, '_saved')).toBeGreaterThanOrEqual(3);
  });
});
