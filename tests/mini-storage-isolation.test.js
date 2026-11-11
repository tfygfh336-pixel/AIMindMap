/**
 * 小窗存储隔离（卡 tmwbxri7l）—— 无 GUI 也能证明的读数
 * ------------------------------------------------------------
 * 这道测的是一段**真实踩过的坑**：`mini-mode.js` 原来先覆盖 `window.localStorage`、
 * 后抓 `__mmRealLS` ⇒ getter 里拿到的是包装器自己，mini 侧读什么都 null
 * （实测：mini.`isoProbe`=null、main.`isoProbe`=main-value —— "看起来隔离了，其实全坏"）。
 * 现在顺序是"先抓真的、再覆盖"；本测试把两种模式各跑一遍，断言：
 *   · 主窗：键**不带**前缀，读写与真 storage 一致；
 *   · 小窗：键**带** `mm-mini:` 前缀，且**读不到**主窗写的同名键；
 *   · 小窗 `clear()` 是空操作（不许清掉主窗偏好）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const CODE = fs.readFileSync(path.join(ROOT, 'renderer/mini-mode.js'), 'utf8');

/** 造一个"假页面"：真 storage + location，然后按 mini-mode.js 的方式跑一遍 */
function boot(search) {
  const store = new Map();
  const realLS = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    get length() { return store.size; },
    key: (i) => Array.from(store.keys())[i] || null
  };
  const win = { localStorage: realLS, __mmRealLS: undefined };
  win.URLSearchParams = URLSearchParams;
  const doc = { documentElement: { setAttribute() {} } };
  const fn = new Function('window', 'document', 'location', 'URLSearchParams', CODE + '\n;return window.MM_MINI;');
  const mm = fn(win, doc, { search: search }, URLSearchParams);
  return { win, mm, store, ls: win.localStorage };
}

describe('小窗 localStorage 隔离（先抓真 storage 再覆盖）', () => {
  it('主窗：不加前缀，读写与真 storage 一致', () => {
    const a = boot('');
    expect(a.mm.on).toBe(false);
    a.ls.setItem('k', 'v');
    expect(a.store.get('k')).toBe('v');
    expect(a.ls.getItem('k')).toBe('v');
    expect(a.store.has('mm-mini:k')).toBe(false);
  });

  it('小窗：带 mm-mini: 前缀，且读不到主窗同名键', () => {
    const a = boot('?mini=1&project=comnet');
    expect(a.mm.on).toBe(true);
    expect(a.mm.project).toBe('comnet');
    /* 主窗先写一个同名键 */
    a.win.__mmRealLS.setItem('k', 'main-value');
    /* 小窗写同名键 ⇒ 落到前缀命名空间 */
    a.ls.setItem('k', 'mini-value');
    expect(a.win.__mmRealLS.getItem('mm-mini:k')).toBe('mini-value');
    expect(a.win.__mmRealLS.getItem('k')).toBe('main-value');
    expect(a.ls.getItem('k')).toBe('mini-value');       /* 只读到自己那份 */
  });

  it('小窗 clear() 是空操作：主窗偏好一个都不掉', () => {
    const a = boot('?mini=1&project=comnet');
    a.win.__mmRealLS.setItem('aimm.minimap', '1');
    a.win.__mmRealLS.setItem('mm-mini:aimm.minimap', '0');
    a.ls.clear();
    expect(a.win.__mmRealLS.getItem('aimm.minimap')).toBe('1');
    expect(a.win.__mmRealLS.getItem('mm-mini:aimm.minimap')).toBe('0');
  });
});
