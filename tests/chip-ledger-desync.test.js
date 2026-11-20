'use strict';
/* tmwoe3iha：把"chip 还在（误报）"与"被 setDraft 清掉（真丢）"分开 —— 口径是**用户可见的事实优先**：
 *   · 本批的块在页面上 ⇒ 成功（台账/页面口径不同只记 warning）；
 *   · 本批的块不在页面上 ⇒ 失败（真丢，这一半不许软）。 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const f = require('../src/dsh-chip-feed.js');

const item = (ref) => ({ ref: ref, label: 'L' + ref, clipboardText: 'T' + ref });
const occ = (ref) => ({ source: f.SOURCE, appearance: f.APPEARANCE, ref: ref, label: 'L' + ref, clipboardText: 'T' + ref });

describe('judgeInsertResult —— 本批在页面上就判成功', () => {
  it('页面写前 0、台账 4、本批 1 个在页面上 ⇒ ok（老板看到的正是这个：chip 在却报失败）', () => {
    const r = { ok: true, before: [], occurrences: [occ('a1')] };
    const out = f.judgeInsertResult(r, [item('a1')], { minBefore: 4 });
    expect(out.ok).toBe(true);
    expect(String(out.warning || '')).toMatch(/ledger-desync/);
    expect(out.added).toBe(1);
  });
  it('本批不在页面上 ⇒ 仍然失败（真丢内容必须报）', () => {
    const r = { ok: true, before: [], occurrences: [occ('zz')] };
    const out = f.judgeInsertResult(r, [item('a1')], { minBefore: 4 });
    expect(out.ok).toBe(false);
  });
  it('台账为 0 时走原路径（不受影响、也没有 warning）', () => {
    const r = { ok: true, before: [], occurrences: [occ('a1')] };
    const out = f.judgeInsertResult(r, [item('a1')], { minBefore: 0 });
    expect(out.ok).toBe(true);
    expect(out.warning).toBeUndefined();
  });
});

describe('floorLedgerTo —— 静止期把台账降到页面值（顺带把假红压到最少）', () => {
  it('页面比台账少 ⇒ 降', () => {
    expect(f.floorLedgerTo(4, 1)).toBe(1);
    expect(f.floorLedgerTo(4, 0)).toBe(0);
  });
  it('页面 ≥ 台账 ⇒ 不动', () => {
    expect(f.floorLedgerTo(1, 4)).toBeNull();
  });
});
