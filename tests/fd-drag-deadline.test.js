/* tests/fd-drag-deadline.test.js —— 卡 tmwefvmoh（冒烟 05-1）
 *
 * 为什么用单测：域 05 在本机跑不动（comnet 5956 节点把渲染线程压死，26/28 条 30s 超时），
 * 但"拖拽收尾有没有确定期限"是**纯逻辑**，能用 node 钉住，比真机冒烟更稳。
 *
 * 被测语义（`renderer/app-detail-drag.js` 的 `fdSettleWithDeadline`）：
 *   ① 判定永不回 ⇒ 到点用 null 收尾一次（= 按"无投喂"分支结束，不再依赖 30s 兜底）
 *   ② 判定迟到 ⇒ 期限时已收尾，迟到结果**不产生第二次收尾**
 *   ③ 判定及时回 ⇒ 用它的值收尾，且期限到点后不再补一次
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer', 'app-detail-drag.js'), 'utf8');

function load() {
  const MM = {};
  const win = { MM, addEventListener() {}, removeEventListener() {} };
  const doc = {
    addEventListener() {}, removeEventListener() {},
    getElementById() { return null; }, querySelector() { return null; },
    querySelectorAll() { return []; }, createElement() { return { style: {}, classList: { add() {}, remove() {} }, appendChild() {}, addEventListener() {} }; },
    body: { classList: { add() {}, remove() {}, contains() { return false; } }, style: {} },
    documentElement: { style: {} }
  };
  win.document = doc;
  const sandbox = `var window = arguments[0]; var document = arguments[0].document; var MM = window.MM;
${SRC.replace(/\(function \(\) \{/, 'return (function () {')}`;
  // 直接执行 IIFE 体（文件本身是 IIFE，这里包一层返回以便捕获）
  new Function('window', 'document', SRC)(win, doc);
  return MM;
}

describe('拖拽收尾的期限语义（05-1）', () => {
  let MM;
  beforeAll(() => { MM = load(); });

  it('① 判定永不回 ⇒ 到点用 null 收尾一次', async () => {
    const calls = [];
    MM.fdSettleWithDeadline(new Promise(() => {}), 40, (v) => calls.push(v));
    await new Promise((r) => setTimeout(r, 120));
    expect(calls).toEqual([null]);
  });

  it('② 判定迟到 ⇒ 期限内先收尾，迟到结果被忽略', async () => {
    const calls = [];
    const late = new Promise((res) => setTimeout(() => res({ ok: true, hit: true }), 150));
    MM.fdSettleWithDeadline(late, 40, (v) => calls.push(v));
    await new Promise((r) => setTimeout(r, 100));
    expect(calls).toEqual([null]);          // 40ms 时就收尾了
    await new Promise((r) => setTimeout(r, 120));
    expect(calls).toEqual([null]);          // 迟到值不产生第二次收尾
  });

  it('③ 判定及时回 ⇒ 用它的值收尾，且不再补一次', async () => {
    const calls = [];
    MM.fdSettleWithDeadline(Promise.resolve({ ok: false, reason: 'x' }), 40, (v) => calls.push(v));
    await new Promise((r) => setTimeout(r, 120));
    expect(calls).toEqual([{ ok: false, reason: 'x' }]);
  });

  it('④ 真实代码用的是 600ms 期限（不是旧的 30s 兜底）', () => {
    expect(SRC).toMatch(/verdictDeadlineMs\s*=\s*600/);
    expect(SRC).toMatch(/fdSettleWithDeadline\(p,\s*verdictDeadlineMs,\s*settle\)/);
  });
});
