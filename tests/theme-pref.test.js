/* 主题偏好（卡 tmw51gyg8）：三档解析 / 持久化键 / 不碰项目数据。
 * 只测纯逻辑与 DOM 属性，不依赖 Electron（真帧截图在 .review/20261107-主题系统/）。 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer', 'theme.js'), 'utf8');

function boot(opts) {
  const o = opts || {};
  const store = {};
  const de = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; } };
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
  new Function('window', 'self', SRC)(win, win);
  return { MM: win.MM, store, de };
}

describe('主题偏好：三档 / 持久化 / 不写项目', () => {
  it('apply 写 localStorage 与 <html data-theme>；auto 按系统解析', () => {
    const { MM, store, de } = boot({ dark: true });
    /* 2026-11-12 老板拍板：默认 纸上账本·浅色（skin=paper, theme=light）——
     * 原来这里是 'auto'（跟随系统）；默认值变了是**产品决定**，断言跟着变。 */
    expect(MM.theme.read()).toBe('light');
    MM.theme.apply('auto');
    expect(store['aimm.theme']).toBe('auto');
    expect(de.attrs['data-theme']).toBe('dark');          // 系统深 ⇒ 生效深
    expect(de.attrs['data-theme-mode']).toBe('auto');
    MM.theme.apply('light');
    expect(de.attrs['data-theme']).toBe('light');
    MM.theme.apply('dark');
    expect(de.attrs['data-theme']).toBe('dark');
  });

  it('非法值回落 auto；键名固定且不在项目数据里', () => {
    const { MM, store, de } = boot({ dark: false });
    MM.theme.apply('purple');
    expect(store['aimm.theme']).toBe('light');   /* 非法值回落 = 默认值（现在默认 light） */
    expect(de.attrs['data-theme']).toBe('light');
    expect(MM.theme.KEY).toBe('aimm.theme');
    // 项目 JSON 的字段里不该出现这个键（偏好是本机的，不是项目的一部分）
    const schema = fs.readFileSync(path.resolve('src', 'schema.js'), 'utf8');
    expect(schema).not.toContain('aimm.theme');
  });

  /* 【tmwd6j21d】皮肤轴也要有默认值断言：以后有人把默认皮肤改崩了，这里要先红。 */
  it('皮肤轴默认 paper，且与主题轴正交（切 skin 不改 theme）', () => {
    const { MM, de } = boot({ dark: false });
    expect(MM.SKINS).toEqual(['paper', 'blueprint', 'modern']);
    expect(MM.skin()).toBe('paper');
    MM.theme.apply('light');
    expect(de.attrs['data-skin']).toBe('paper');
    const k = MM.applySkin('blueprint');
    expect(k).toBe('blueprint');
    expect(de.attrs['data-skin']).toBe('blueprint');
    expect(de.attrs['data-theme']).toBe('light');   // 正交：切 skin 不动 theme
    MM.applySkin('nope');                            // 非法值回落默认
    expect(de.attrs['data-skin']).toBe('paper');
  });

  it('init 幂等：重复调不重复挂菜单/不改模式', () => {
    const { MM } = boot({ dark: false });
    const a = MM.theme.init();
    const b = MM.theme.init();
    /* 默认值 2026-11-12 起是 light（老板拍板：纸上账本·浅色），不是旧的 auto。 */
    expect(a.mode).toBe('light');
    expect(b.mode).toBe('light');
  });
});
