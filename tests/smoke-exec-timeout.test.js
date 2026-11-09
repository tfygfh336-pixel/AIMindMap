/* ============================================================
 * tests/smoke-exec-timeout.test.js —— `ctx.exec` 超时护栏的判据（`scripts/smoke/exec-timeout.js`）
 * ------------------------------------------------------------
 * 为什么要有这条：域 05 在 2026-11-05 的全量跑里 7 条断言各卡 180s，把 21 分钟吃光、`exit=null`、
 * 总计行一条没出。根因是**页内 setTimeout 回调抛异常 ⇒ 那个 Promise 永不 settle** ⇒
 * `webContents.executeJavaScript()` 的 promise 也永不 settle。护栏本身必须是"到点必失败且带读数"，
 * 否则它自己就是下一个静默失败点。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { raceTimeout, resolveMs, DEFAULT_MS } = require('../scripts/smoke/exec-timeout.js');

describe('ctx.exec 超时护栏', () => {
  it('永不 settle 的 promise ⇒ 到点拒绝，并带"等了多久 / 上限 / JS 开头"三样读数', async () => {
    const hang = new Promise(() => { /* 故意永不 settle */ });
    const t0 = Date.now();
    let err = null;
    try {
      await raceTimeout(hang, 60, '   (function () { var fd = document.querySelector(".float-detail"); })');
    } catch (e) { err = e; }
    const dt = Date.now() - t0;
    expect(err).toBeTruthy();
    expect(String(err.message)).toMatch(/ctx\.exec 超时/);
    expect(String(err.message)).toMatch(/上限 60ms/);
    expect(String(err.message)).toMatch(/已等 \d+ms/);
    expect(String(err.message)).toMatch(/float-detail/);      // JS 开头进了报文（能指认是哪一条）
    expect(dt).toBeGreaterThanOrEqual(50);
    expect(dt).toBeLessThan(3000);                            // 不许自己又变成"等很久"
  });

  it('正常返回 ⇒ 原样透传（护栏不改变成功路径）', async () => {
    await expect(raceTimeout(Promise.resolve('{"ok":true}'), 5000, 'x')).resolves.toBe('{"ok":true}');
    await expect(raceTimeout('plain-value', 5000, 'x')).resolves.toBe('plain-value');
  });

  it('原始错误 ⇒ 原样抛（不包装成"超时"）', async () => {
    await expect(raceTimeout(Promise.reject(new Error('页内抛错：no jm')), 5000, 'x'))
      .rejects.toThrow(/页内抛错：no jm/);
  });

  it('现场探针的读数会进错误消息（渲染进程死活要能看出来）', async () => {
    let err = null;
    try { await raceTimeout(new Promise(() => {}), 30, 'js', () => 'crashed'); } catch (e) { err = e; }
    expect(String(err.message)).toMatch(/渲染进程=crashed/);
  });

  it('上限解析：非法/零/负数一律落回默认，合法正数原样收下', () => {
    expect(resolveMs(undefined, DEFAULT_MS)).toBe(DEFAULT_MS);
    expect(resolveMs('abc', DEFAULT_MS)).toBe(DEFAULT_MS);
    expect(resolveMs(0, DEFAULT_MS)).toBe(DEFAULT_MS);
    expect(resolveMs(-5, DEFAULT_MS)).toBe(DEFAULT_MS);
    expect(resolveMs('5000', DEFAULT_MS)).toBe(5000);
    expect(DEFAULT_MS).toBe(30000);
  });
});
