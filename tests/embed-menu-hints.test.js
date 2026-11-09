/* ============================================================
 * tests/embed-menu-hints.test.js —— 「插入内嵌块」清单的两条同源判据
 * ------------------------------------------------------------
 * 这张卡（tmw4vcta9）要的是"统一入口 + 能力清单与 schema 同源"。
 * 同源有两半，**只守一半会看起来绿**：
 *   ① **条数**同源：菜单项数 == kinds + charts（`countCheck()` 已有）；
 *   ② **说明**同源：每一项都得有**真说明**，不许落到占位串（`图表：radar` / `内嵌块：ui`）。
 * 本条判据守的是第 ② 半 —— 2026-11-07 实测到过：radar/gauge/sankey 与 ui/sandbox 五个新条目
 * 条数对（14=6+8）但说明全是占位串，界面上显示"图表：radar"，等于没写。
 * ⇒ 以后往 schema 加 kind/chart，必须同批补说明，否则这里红。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../src/schema.js');
globalThis.MMSchema = S;                       // embed-menu.js 读的是全局（UMD 同源那一路）
const MENU = require('../renderer/embed-menu.js');

const items = MENU.items();
const PLACEHOLDER = /^(图表：|内嵌块：)/;

describe('插入内嵌块：清单与 schema 同源', () => {
  it('条数 == kinds + charts', () => {
    const c = MENU.countCheck();
    expect(c.ok).toBe(true);
    expect(c.actual).toBe(S.EMBED_KINDS.length + S.EMBED_CHARTS.length);
  });

  it('每个 kind 都有一项，每个 chart 都有一项', () => {
    const ids = items.map((x) => x.id);
    S.EMBED_KINDS.forEach((k) => {
      expect(ids).toContain(k === 'chart' ? 'chart' : k);
    });
    S.EMBED_CHARTS.forEach((c) => expect(ids).toContain('chart:' + c));
  });

  it('**每一项都有真说明**（不许落到占位串「图表：x」/「内嵌块：x」）', () => {
    const bad = items.filter((x) => !x.hint || PLACEHOLDER.test(String(x.hint)));
    expect(bad.map((x) => x.id + '=' + x.hint)).toEqual([]);
  });

  it('说明不是互相复制的同一句话（至少 8 种不同文案）', () => {
    const uniq = new Set(items.map((x) => String(x.hint)));
    expect(uniq.size).toBeGreaterThanOrEqual(8);
  });
});
