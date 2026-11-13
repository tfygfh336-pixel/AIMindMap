/* tests/theme-cold-start.test.js —— 卡 tmwedhrlr：全新启动必须自报 paper / light
 * ------------------------------------------------------------
 * 老板要求「默认 纸上账本 · 浅色」。原来的实现只在 DOMContentLoaded 的 init() 里写属性 ⇒
 * 冷启动探针在那之前读到的是 null（无法自证，且读 data-skin 的代码会拿到 null）。
 * 判据（三条，全部只靠纯逻辑 + DOM 桩，不依赖 Electron）：
 *   ① 全新（localStorage 空）⇒ 脚本一加载，<html> 上就是 paper / light
 *   ② 有保存值（blueprint / dark）⇒ init() 后按保存值（不被默认值覆盖）
 *   ③ applySkin('modern') ⇒ data-skin 立刻变 modern
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer', 'theme.js'), 'utf8');

function boot(opts) {
  const o = opts || {};
  const store = Object.assign({}, o.store || {});
  const de = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] || null; } };
  const win = {
    MM: {},
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); }
    },
    matchMedia: () => ({ matches: !!o.dark, addEventListener() {} }),
    document: {
      documentElement: de,
      getElementById: () => null,
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} })
    }
  };
  win.window = win;
  /* 关键：**不调 init()**，模拟"脚本刚加载完、DOMContentLoaded 还没到"的时刻 */
  new Function('window', 'self', SRC)(win, win);
  return { MM: win.MM, store, de };
}

describe('① 全新启动：脚本一加载就自报 paper / light（不等 DOMContentLoaded）', () => {
  it('localStorage 为空 ⇒ data-skin=paper、data-theme=light、data-theme-mode=light', () => {
    const { de } = boot({ dark: false });   // 系统亮色
    expect(de.attrs['data-skin']).toBe('paper');
    expect(de.attrs['data-theme']).toBe('light');
    expect(de.attrs['data-theme-mode']).toBe('light');
  });
  it('不写偏好：冷启动兜底不制造「用户选过」的假象', () => {
    const { store } = boot({ dark: false });
    expect(Object.keys(store)).toHaveLength(0);
  });
});

describe('② 有保存值：init() 后按保存值（默认值不覆盖用户选择）', () => {
  it('存了 blueprint + dark ⇒ label 属性是 blueprint / dark', () => {
    const { MM, de } = boot({ dark: false, store: { 'aimm.skin': 'blueprint', 'aimm.theme': 'dark' } });
    MM.theme.init();
    expect(de.attrs['data-skin']).toBe('blueprint');
    expect(de.attrs['data-theme']).toBe('dark');
  });
});

describe('③ 切皮肤：applySkin 立刻更新属性', () => {
  it('applySkin(modern) ⇒ data-skin=modern，且不动 data-theme', () => {
    const { MM, de } = boot({ dark: false });
    const before = de.attrs['data-theme'];
    MM.applySkin('modern');
    expect(de.attrs['data-skin']).toBe('modern');
    expect(de.attrs['data-theme']).toBe(before);
  });
});
