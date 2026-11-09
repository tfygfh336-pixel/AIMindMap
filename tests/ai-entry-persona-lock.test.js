/**
 * tests/ai-entry-persona-lock.test.js —— **人设措辞的门禁**（卡 tmw5049da 第 2 条的收尾）
 *
 * 为什么要有这条：本轮做"变异测试最小版"时，把 `PERSONA.aimindmap` 里的
 * 「单一真**源**」改成「单一真**假**源」，`tests/ai-entry.test.js` **11 条全绿** ——
 * 说明当时没有任何判据盯着"人设到底说了什么"。这是变异测试挖出来的真空档：
 * 人设是**每个入口都会注入**的那段字，改坏了会让所有 AI 入口一起走偏，却没有门禁。
 *
 * 本文件锁两层：
 *   ① **关键准则逐条在位**（缺一条就红）—— 改字、删行、换语气都能被抓到
 *   ② **字节数基线**（±20 字节）—— 防止"悄悄加一大段/删一大段"绕过①
 *
 * ⚠️ 改人设是**允许**的，但必须同步改这里的期望值 —— 那正是"显式确认"的意义。
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const aiEntry = require('../src/ai-entry.js');

/** 关键准则：每条都是"人设必须说到"的语义锚点（顺序与 PERSONA 里一致） */
const MUST_HAVE = [
  'aimindmap 模式',
  '先读指针技能',
  '单一真源',
  '不要**直接编辑',
  '绝不拿真实笔记当试验场',
  '未验证',
  '汇报用中文',
];

describe('人设措辞门禁（变异测试挖出的真空档）', () => {
  const persona = aiEntry.PERSONA.aimindmap;

  it('P1 关键准则逐条在位（缺一条即红）', () => {
    const missing = MUST_HAVE.filter((k) => persona.indexOf(k) < 0);
    expect(missing, '缺这些关键准则：' + missing.join(' / ')).toEqual([]);
  });

  it('P2 字节数在基线 ±20 内（防悄悄增删一大段）', () => {
    const bytes = Buffer.byteLength(persona, 'utf8');
    expect(Math.abs(bytes - 2285), '实际 ' + bytes + ' B，基线 2285 B（截至 03:15 实测；旧值 1022 见下方反例）').toBeLessThanOrEqual(20);
  });

  it('P3 六个入口注入的都是同一份（不许某个入口偷偷换措辞）', () => {
    const block = aiEntry.personaBlock();
    expect(block).toContain(persona);
  });
});
