/* ============================================================
 * tests/alias.test.js — 别名表维护闭环（tmw4yy72t）
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const main = require('../cli/main.js');
const run = (argv) => main.invokeSync(argv);

describe('alias', () => {
  it('A1 list：条数 + 表头「词/指向/依据/使用次数」', () => {
    const r = run(['alias', 'list']);
    expect(r.code, r.stderr || '').toBe(0);
    expect(r.stdout).toContain('别名表：');
    expect(r.stdout).toContain('词');
    expect(r.stdout).toContain('指向');
    expect(r.stdout).toContain('使用次数');
  });

  it('A2 add/rm 闭环：加进去能 list 到、删掉就没了', () => {
    const add = run(['alias', 'add', '测试别名x', 'TCP拥塞']);
    expect(add.code, add.stderr).toBe(0);
    expect(run(['alias', 'list']).stdout).toContain('测试别名x');
    const rm = run(['alias', 'rm', '测试别名x']);
    expect(rm.code, rm.stderr).toBe(0);
    expect(run(['alias', 'list']).stdout).not.toContain('测试别名x');
  });

  it('A3 三种非法输入都拒并给原因', () => {
    const empty = run(['alias', 'add', '', 'TCP拥塞']);
    expect(empty.code).not.toBe(0);
    expect(String(empty.stderr || empty.stdout)).toContain('别名不能为空');

    const dup = run(['alias', 'add', '卡顿', 'TCP拥塞']);
    expect(dup.code).not.toBe(0);
    expect(String(dup.stderr || dup.stdout)).toContain('已存在');

    const missing = run(['alias', 'add', 'zz别名', 'zzz-不存在的词']);
    expect(missing.code).not.toBe(0);
    expect(String(missing.stderr || missing.stdout)).toContain('指向不存在');
  });

  it('A4 suggest：给 ≤3 条候选且都带理由', () => {
    const r = run(['alias', 'suggest', '无线', '--json']);
    expect(r.code, r.stderr).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.candidates.length).toBeGreaterThan(0);
    expect(j.candidates.length).toBeLessThanOrEqual(3);
    j.candidates.forEach((c) => expect(c.why.length).toBeGreaterThan(0));
  });
});
