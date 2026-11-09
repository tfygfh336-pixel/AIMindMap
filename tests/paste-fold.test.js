/**
 * tests/paste-fold.test.js —— F-022「粘贴超 200 字自动折叠成块」的判据（2026-11-06）
 *
 * 老板已定阈值 200 字；验收要求 **200 / 201 两个边界各一条**单测 —— 本文件第 1、2 条就是。
 * 其余几条守住"边界不是靠运气过的"：
 *   · 数"字"按 **Unicode 码点**（100 个 emoji 是 100 字，不是 200）—— 否则用户看到"才写一半"就被折；
 *   · **先 trim 再数**（复制来的尾随空白不算内容）；
 *   · 折叠形态**必须是现有 embed kind**（`layered`），不许造第三种；
 *   · 块里不静默丢行：超过上限要**把"另 N 行"写进层标题**（可判）。
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
const fold = require(path.join(ROOT, 'renderer/paste-fold.js'));

const fill = (n, ch) => Array.from({ length: n }, () => ch || '字').join('');

describe('F-022 阈值边界（老板定的 200）', () => {
  it('恰好 200 字 ⇒ **不折叠**（老板原话是"超过 200 字"）', () => {
    const text = fill(200);
    expect(fold.countChars(text)).toBe(200);
    expect(fold.shouldFold(text)).toBe(false);
  });

  it('201 字 ⇒ **折叠**，且折成的是现有 embed kind（layered），不是新形态', () => {
    const text = fill(201);
    expect(fold.countChars(text)).toBe(201);
    expect(fold.shouldFold(text)).toBe(true);
    const block = fold.toLayeredEmbed(text);
    expect(block.kind).toBe('layered');
    expect(['svg', 'mermaid', 'layered', 'chart']).toContain(block.kind);
    expect(Array.isArray(block.layers)).toBe(true);
    expect(block.layers.length).toBe(1);
    expect(block.layers[0].items.length).toBe(1);
    expect(block.layers[0].title).toContain('201 字');
  });
});

describe('数"字"的口径（边界不能靠运气过）', () => {
  it('按 Unicode 码点数：100 个 emoji = 100 字（不是 .length 的 200）', () => {
    const emoji = Array.from({ length: 100 }, () => '😀').join('');
    expect(emoji.length).toBe(200);              // UTF-16 长度会误判
    expect(fold.countChars(emoji)).toBe(100);
    expect(fold.shouldFold(emoji)).toBe(false);
  });

  it('先 trim 再数：190 字 + 尾随换行/空格 ⇒ 仍是 190，不折叠', () => {
    const text = fill(190) + '\n\n   \t\n';
    expect(fold.countChars(text)).toBe(190);
    expect(fold.shouldFold(text)).toBe(false);
  });

  it('空输入 / null / undefined ⇒ 0 字、不折叠（不抛）', () => {
    expect(fold.countChars('')).toBe(0);
    expect(fold.countChars(null)).toBe(0);
    expect(fold.countChars(undefined)).toBe(0);
    expect(fold.shouldFold('')).toBe(false);
    expect(fold.shouldFold(null)).toBe(false);
  });

  it('阈值只有一处 200（模块常量）—— 改阈值只改它', () => {
    expect(fold.THRESHOLD).toBe(200);
  });
});

describe('折叠成块后的内容完整性（不静默丢）', () => {
  it('多行文本 ⇒ 每行一个 item，空行不产生空盒子', () => {
    const text = ['第一行内容', '', '   ', '第二行内容', '第三行内容', fill(150)].join('\n');
    const block = fold.toLayeredEmbed(text);
    const labels = block.layers[0].items.map((i) => i.label);
    expect(labels[0]).toBe('第一行内容');
    expect(labels[1]).toBe('第二行内容');
    expect(labels[2]).toBe('第三行内容');
    expect(labels.some((l) => l === '')).toBe(false);
  });

  it('超过条目上限 ⇒ **层标题写明"另 N 行"**（截断但不静默）', () => {
    const lines = Array.from({ length: 45 }, (_, i) => '第' + (i + 1) + '行');
    const block = fold.toLayeredEmbed(lines.join('\n'), { maxItems: 40 });
    expect(block.layers[0].items.length).toBe(40);
    expect(block.layers[0].title).toContain('另 5 行');
  });

  it('层标题带首行摘要与字数（用户展开前就知道里面是什么）', () => {
    const block = fold.toLayeredEmbed('标题行\n' + fill(300));
    expect(block.layers[0].title).toContain('标题行');
    expect(block.layers[0].title).toMatch(/\d+ 字/);
  });
});
