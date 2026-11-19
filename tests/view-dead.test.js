'use strict';
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { viewDead } = require('../src/view-dead.js');

describe('viewDead —— 侧栏视图可用性判定', () => {
  it('null/undefined ⇒ 死', () => {
    expect(viewDead(null)).toBe(true);
    expect(viewDead(undefined)).toBe(true);
  });

  it('WebContentsView（**没有** isDestroyed，只有 webContents.isDestroyed）⇒ 按 webContents 判', () => {
    expect(viewDead({ webContents: { isDestroyed: () => false } })).toBe(false);
    expect(viewDead({ webContents: { isDestroyed: () => true } })).toBe(true);
  });

  it('对象自带 isDestroyed() ⇒ 用它', () => {
    expect(viewDead({ isDestroyed: () => false })).toBe(false);
    expect(viewDead({ isDestroyed: () => true })).toBe(true);
  });

  it('**这次 bug 的形状**：isDestroyed 是 undefined（不是函数）→ 不许抛，交给 webContents 判', () => {
    const v = { isDestroyed: undefined, webContents: { isDestroyed: () => false } };
    expect(() => viewDead(v)).not.toThrow();
    expect(viewDead(v)).toBe(false);
  });

  it('两边都取不到 ⇒ 当成活的（不能因为判不出来就报"已销毁"）', () => {
    expect(viewDead({})).toBe(false);
  });

  it('调用抛错 ⇒ 当成死的（宁可报不可用，也不让异常冒到 IPC）', () => {
    expect(viewDead({ isDestroyed: () => { throw new Error('boom'); } })).toBe(true);
  });
});
