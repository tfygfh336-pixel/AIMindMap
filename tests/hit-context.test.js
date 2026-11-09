/* ============================================================
 * tests/hit-context.test.js — 检索结果可读性三件：定位 / 截断 / 高亮（tmw4vda6j）
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const hc = require('../src/hit-context.js');
const main = require('../cli/main.js');

describe('hit-context：纯逻辑', () => {
  it('A1 关键词拆词：整句 + 各段（≥2 字、去重）', () => {
    expect(hc.termsOf('TCP 拥塞控制')).toEqual(['TCP 拥塞控制', 'TCP', '拥塞控制']);
    expect(hc.termsOf('')).toEqual([]);
  });

  it('A2 截断：命中前后各 20 字，两端被切就补 …', () => {
    const text = '零一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥' + '拥塞控制' + '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏闰余成岁律吕调阳';
    const out = hc.context(text, ['拥塞控制'], 20);
    expect(out.startsWith('…')).toBe(true);
    expect(out.endsWith('…')).toBe(true);
    expect(out).toContain('拥塞控制');
    expect(out.length).toBeLessThan(text.length);
  });

  it('A3 高亮：命中词被 ** 包住，且不重复包', () => {
    expect(hc.mark('TCP 拥塞控制与拥塞控制', ['拥塞控制', 'TCP'])).toBe('**TCP** **拥塞控制**与**拥塞控制**');
    expect(hc.mark('没有命中', ['拥塞'])).toBe('没有命中');
  });

  it('A4 excerpt 返回是否命中（hit）供调用方判断', () => {
    expect(hc.excerpt('拥塞控制的基本原理', ['拥塞控制']).hit).toBe(true);
    expect(hc.excerpt('完全无关的标题', ['拥塞控制']).hit).toBe(false);
  });
});

describe('CLI 输出：分组 + 高亮', () => {
  it('B1 全库检索按项目分组，组头形如「── 项目名（N 条）」，且每行命中都有高亮', () => {
    const r = main.invokeSync(['search', '拥塞控制', '--no-heat', '--limit', '20']);
    expect(r.code, r.stderr || '').toBe(0);
    const lines = r.stdout.split('\n');
    const groups = lines.filter((l) => l.startsWith('── '));
    expect(groups.length).toBeGreaterThan(1);            // 至少两个项目 ⇒ 分组真的在分
    groups.forEach((g) => expect(g).toMatch(/^── .+（\d+ 条）$/));
    const hitLines = lines.filter((l) => l.startsWith('  ') && l.indexOf('── ') !== 0);
    expect(hitLines.length).toBeGreaterThan(0);
    hitLines.forEach((l) => expect(l).toContain('**'));    // 高亮与命中条数一致（每条都带）
  });
});
