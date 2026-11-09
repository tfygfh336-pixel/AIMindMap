/* ============================================================
 * tests/null-guard.test.js —— null 实参防线的两向判别力（卡 tmw8xol34）
 * 守的是今晚那个漏子：`ensureRail()` 恒返回 null 后，`show()` 里无判空的
 * `addChildView(state.rail)` ⇒ 一开侧栏就 `conversion failure from null`。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const guard = require('../scripts/null-guard.js');

describe('null 实参防线：未判空必须红', () => {
  it('反例：`addChildView(state.rail)`（无判空、不在 try 里）⇒ unguarded', () => {
    const src = "function show(){\n  state.win.contentView.addChildView(state.view);\n  state.win.contentView.addChildView(state.rail);\n}\n";
    const rows = guard.scanText(src, 'x.js');
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.status === 'unguarded')).toBe(true);
  });

  it('反例：`null` / `undefined` 字面量 ⇒ null-literal', () => {
    expect(guard.scanText('a.setBounds(null);', 'x.js')[0].status).toBe('null-literal');
    expect(guard.scanText('a.setBackgroundColor(undefined);', 'x.js')[0].status).toBe('null-literal');
  });

  it('正例：同名 `if (state.rail)` 判空 ⇒ ok', () => {
    const src = 'if (state.rail) state.win.contentView.addChildView(state.rail);\n';
    expect(guard.scanText(src, 'x.js')[0].status).toBe('ok');
  });

  it('正例：`state.rail &&` 短路 / `|| GEOM_ZERO` 兜底 ⇒ ok', () => {
    expect(guard.scanText('state.rail && w.addChildView(state.rail);', 'x.js')[0].status).toBe('ok');
    expect(guard.scanText('state.rail.setBounds(g.rail || GEOM_ZERO);', 'x.js')[0].status).toBe('ok');
  });

  it('正例：在 try 体内（字符级花括号记账，不是按行猜）⇒ try', () => {
    const src = 'function f(){\n  try {\n    state.win.contentView.addChildView(state.rail);\n  } catch (e) { /* ignore */ }\n}\n';
    expect(guard.scanText(src, 'x.js')[0].status).toBe('try');
  });

  it('反例：**try 块结束之后**的同类调用仍算 unguarded（第一版按行猜会漏）', () => {
    const src = 'function f(){\n  try { a(); } catch (e) {}\n  state.win.contentView.addChildView(state.rail);\n}\n';
    expect(guard.scanText(src, 'x.js')[0].status).toBe('unguarded');
  });

  it('端到端：真仓当前必须 0 处未判空（否则说明 show() 那种写法又回来了）', () => {
    const r = guard.run();
    expect(r.bad).toEqual([]);
    expect(r.rows.length).toBeGreaterThan(5);
  });
});
