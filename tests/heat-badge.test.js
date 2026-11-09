/* ============================================================
 * tests/heat-badge.test.js —— 节点热度徽标的纯逻辑（卡 tmw78u9jy）
 * ------------------------------------------------------------
 * 守三条（都只有一处实现：`src/heat-badge.js`）：
 *   ① **两条数分开**：`badgeFor()` 返回 human / ai 两段；只有一侧有数据时只画那一侧（不补 0 凑齐）；
 *   ② **零数据不显示**：`listed:false` ⇒ `visible:false` ⇒ 调用方必须删元素（不是写 0、不是灰掉）；
 *   ③ **排序**：按指定一侧的热度降序；没读数的沉底；**同分稳定**（保持原相对次序）；
 *      且 `who` 只认 `human`/`ai` —— 传别的（含"合并"）直接抛错。
 * 另有一条"口径不许漂"的静态判据：本模块**不引用** `SEARCH_RANK` 的键（排序键故意与检索上浮不同）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HB = require('../src/heat-badge.js');

const profile = (h, a) => ({
  listed: !!(h || a),
  human: h ? Object.assign({ listed: true, visits: 2 }, h) : { listed: false, heat: 0 },
  ai: a ? Object.assign({ listed: true, visits: 3 }, a) : { listed: false, heat: 0 }
});

describe('heat-badge：徽标该不该出、写什么', () => {
  it('① 两侧都有 ⇒ 两段，且**分开**（不合并成一个数）', () => {
    const b = HB.badgeFor(profile({ heat: 3, rank: 1 }, { heat: 7, rank: 2 }));
    expect(b.visible).toBe(true);
    expect(b.human.heat).toBe(3);
    expect(b.ai.heat).toBe(7);
    expect(HB.partsOf(b).map((p) => p.who)).toEqual(['human', 'ai']);
    expect(HB.partsOf(b).map((p) => p.text)).toEqual(['3', '7']);
  });

  it('①b 只有 AI 有 ⇒ 只画 AI 一段（不补一个"人 0"）', () => {
    const b = HB.badgeFor(profile(null, { heat: 5 }));
    expect(HB.partsOf(b)).toEqual([{ who: 'ai', text: '5' }]);
    expect(b.human).toBe(null);
  });

  it('② 零数据（两侧都没上榜）⇒ visible=false，理由可读', () => {
    const b = HB.badgeFor(profile(null, null));
    expect(b.visible).toBe(false);
    expect(b.reason).toBe(HB.HIDDEN_REASON);
    expect(HB.partsOf(b)).toEqual([]);
  });

  it('②b listed=false 但 heat 有值（脏数据）⇒ 仍不显示（判 listed，不判 heat）', () => {
    const b = HB.badgeFor({ listed: false, human: { listed: false, heat: 9 }, ai: { listed: false, heat: 9 } });
    expect(b.visible).toBe(false);
  });
});

describe('heat-badge：按一侧热度排序', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const heat = { a: 1, b: 5, c: 5, d: null };
  const heatOf = (id) => heat[id];

  it('③ 降序 + 同分稳定 + 没读数沉底', () => {
    expect(HB.sortOrder(ids, heatOf, 'human')).toEqual(['b', 'c', 'a', 'd']);
  });

  it('③b 两侧各排各的（不合并）', () => {
    const other = (id) => ({ a: 9, b: 1, c: 2, d: 3 }[id]);
    expect(HB.sortOrder(ids, other, 'ai')).toEqual(['a', 'd', 'c', 'b']);
  });

  it('③c who 只认 human / ai（传"合并"直接抛）', () => {
    expect(() => HB.sortOrder(ids, heatOf, 'both')).toThrow(/human \/ ai/);
    expect(() => HB.sortOrder(ids, heatOf, undefined)).toThrow();
  });

  it('③d 不改原数组', () => {
    const input = ids.slice();
    HB.sortOrder(input, heatOf, 'human');
    expect(input).toEqual(ids);
  });
});

describe('heat-badge：口径边界（静态）', () => {
  it('排序键**不引用** SEARCH_RANK / searchBoost（那是检索位移上界，不是视图顺序）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'heat-badge.js'), 'utf8');
    expect(src).not.toMatch(/searchBoost\s*\(|searchRankOf\s*\(/);   // 只禁**调用**；注释里讲清区别是必要的
  });

  it('渲染层不自己算分位/加权（不许出现 heat.js 的权重表键名）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'renderer', 'app-heat-badges.js'), 'utf8');
    expect(src).not.toMatch(/weighted|bandFraction|CHANNELS/);
  });
});
