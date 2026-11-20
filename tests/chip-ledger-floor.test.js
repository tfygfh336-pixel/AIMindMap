'use strict';
/* tmwoe3iha：台账降档（纯函数）—— 只在"页面比台账少"时降；多了不升 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const f = require('../src/dsh-chip-feed.js');

describe('floorLedgerTo', () => {
  it('页面比台账少 ⇒ 降到页面值（新会话/用户删块/草稿被发）', () => {
    expect(f.floorLedgerTo(4, 1)).toBe(1);
    expect(f.floorLedgerTo(4, 0)).toBe(0);
  });
  it('页面比台账多或相等 ⇒ 不动（多出来的只能是刚投进去的）', () => {
    expect(f.floorLedgerTo(1, 4)).toBeNull();
    expect(f.floorLedgerTo(2, 2)).toBeNull();
  });
  it('非法值 ⇒ 不动', () => {
    expect(f.floorLedgerTo(NaN, 1)).toBeNull();
    expect(f.floorLedgerTo(4, -1)).toBeNull();
  });
});
