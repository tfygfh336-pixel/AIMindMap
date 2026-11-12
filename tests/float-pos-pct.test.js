/* 悬浮栏位置的比例换算（卡 tmwdijn92 / tmwdpct-test）：**纯函数单测**，不起实例、不碰 DOM。
 *
 * 为什么值得单独测：
 *   · 位置按比例存（xPct/yPct），窗口一变就靠它换算；换算错了就是"窗口一放大面板乱跳"。
 *   · 分母必须用**可拖动上限**（maxX/maxY），不是 `可用宽 − 面板宽`：
 *     选项栏 902 宽、画布 926 ⇒ 后者分母只有 24，一除把 xPct 放大到 12.54（2026-11-12 实测踩过）。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer', 'floating-bars.js'), 'utf8');

function boot() {
  const MM = {};
  const win = { MM, innerWidth: 1440, innerHeight: 900, addEventListener() {}, dispatchEvent() {} };
  const doc = {
    documentElement: { style: {}, setAttribute() {}, getAttribute() { return null; } },
    body: { style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, contains() { return false; } } },
    addEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return { style: {}, classList: { add() {} }, setAttribute() {}, appendChild() {}, addEventListener() {} }; }
  };
  win.document = doc;
  win.window = win;
  /* floating-bars.js 里用的是裸标识符 MM 与 window/document 上的 API ⇒ 求值前先把它挂进作用域。 */
  const SRC2 = 'var MM = window.MM || (window.MM = {}); var document = window.document;\n' + SRC;
  new Function('window', SRC2)(win);
  return win.MM;
}

describe('悬浮栏位置：比例换算', () => {
  let MM;
  beforeAll(() => { MM = boot(); });

  it('roundtrip：px → pct → px 差 ≤1', () => {
    expect(MM.floatPos.pxToPct(300, 600)).toBeCloseTo(0.5, 6);
    expect(MM.floatPos.pctToPx(0.5, 600)).toBe(300);
    expect(Math.abs(MM.floatPos.pctToPx(MM.floatPos.pxToPct(301, 600), 600) - 301)).toBeLessThanOrEqual(1);
  });

  it('等比：同一 pct × 不同 max 成比例', () => {
    expect(MM.floatPos.pctToPx(0.5, 600)).toBe(300);
    expect(MM.floatPos.pctToPx(0.5, 1200)).toBe(600);
    expect(MM.floatPos.pctToPx(0.25, 1200)).toBe(300);
  });

  it('越界夹取：pct 超出 [0,1] 被夹住，不产生负/越界像素', () => {
    expect(MM.floatPos.pctToPx(1.5, 600)).toBe(600);
    expect(MM.floatPos.pctToPx(-0.2, 600)).toBe(0);
    expect(MM.floatPos.pxToPct(-50, 600)).toBe(0);
    expect(MM.floatPos.pxToPct(9999, 600)).toBe(1);
  });

  it('退化输入不炸（max 为 0 / NaN）', () => {
    expect(MM.floatPos.pxToPct(300, 0)).toBe(0);
    expect(MM.floatPos.pctToPx(0.5, 0)).toBe(0);
    expect(MM.floatPos.pxToPct(300, NaN)).toBe(0);
    expect(MM.floatPos.pctToPx(NaN, 600)).toBe(0);
  });

  it('分母用"可拖动上限"的教训：面板≈可用区宽时不能用 可用宽−面板宽', () => {
    /* 事件参数：可用区 926、面板 902 ⇒ 若分母用 926−902=24，300px 会被算成 12.5；
     * 用拖动上限 694 ⇒ 0.43（落在 [0,1] 内，可还原）。 */
    const bad = 300 / (926 - 902);
    const good = MM.floatPos.pxToPct(300, 694);
    expect(bad).toBeGreaterThan(1);
    expect(good).toBeLessThanOrEqual(1);
    expect(MM.floatPos.pctToPx(good, 694)).toBe(300);
  });
});
