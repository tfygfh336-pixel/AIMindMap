/* 门禁总闸（卡 tmw5f487e）：两向判据 + "不许其它都绿就算通过"。
 * 判据只在纯函数 summarize() 上做（不跑真门禁 ⇒ 快、稳）；真跑一次在 .review/20261107-门禁总闸/。 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { summarize, GATES } = require('../scripts/gate-summary.js');

const g = (id, ok, extra) => Object.assign({ id, ok, rc: ok ? 0 : 1, ms: 1000, failCount: 0 }, extra || {});

describe('总闸：任一门禁红 ⇒ 总红', () => {
  it('全绿 ⇒ 绿', () => {
    const s = summarize([g('a', true), g('b', true)]);
    expect(s.ok).toBe(true);
    expect(s.redCount).toBe(0);
    expect(s.line).toContain('全绿');
  });

  it('一门红 + 其它都绿 ⇒ **总红**（禁止"其它都绿所以算通过"）', () => {
    const s = summarize([g('a', true), g('b', false), g('c', true)]);
    expect(s.ok).toBe(false);
    expect(s.redCount).toBe(1);
    expect(s.line).toContain('不因其它门禁绿而通过');
    expect(s.line).toContain('b');
  });

  it('rc=0 但自报失败数 > 0 ⇒ 仍算红（red-direction 那种形状）', () => {
    const s = summarize([g('red-direction', false, { rc: 0, failCount: 79 })]);
    expect(s.ok).toBe(false);
    expect(s.redCount).toBe(1);
  });

  it('两门红 ⇒ 点名两个', () => {
    const s = summarize([g('a', false), g('b', false)]);
    expect(s.line).toContain('2/2');
    expect(s.line).toContain('a');
    expect(s.line).toContain('b');
  });

  it('门禁表覆盖 7 个且三档分层齐（fast / batch / slow）', () => {
    expect(GATES.length).toBe(7);
    const tiers = new Set(GATES.map((x) => x.tier));
    expect(tiers.has('fast')).toBe(true);
    expect(tiers.has('batch')).toBe(true);
    expect(tiers.has('slow')).toBe(true);
  });

  it('判别力：把"任一门红"改成"多数绿"⇒ 本判据会红（守住语义）', () => {
    const s = summarize([g('a', true), g('b', true), g('c', false)]);
    expect(s.ok).toBe(false);   // 若实现允许"多数绿通过"，这里会是 true
  });
});
