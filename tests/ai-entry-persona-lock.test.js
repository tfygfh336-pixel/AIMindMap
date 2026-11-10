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
    /* 基线随**有意的**人设改动上调/下调，每次都在这里写清"为什么变"：
     *   1022 B → 2285 B：并入「阉割版触发判据」等准则批（2026-11-09 03:15 实测）
     *   2285 B → 2627 B：并入「该不该画图」的**六条判据正文**（必须画 / 不要画 / 表格类 /
     *                     公式·代码类 / 画法 / 三步自检）+ 汇报口径（2026-11-10 实测，
     *                     现 17 行；由 dev-visual 那条线改的 `PERSONA.aimindmap`）。
     *                     ⚠️ 注意用词：人设里放的是**判据内容**，并不出现 `VISUAL_RULES`
     *                     这个常量名（实测 `persona.includes('VISUAL_RULES') === false`），
     *                     所以这里不再拿常量名当描述，免得下一个人去 grep 一个不存在的串。
     * 改人设的流程：**先有卡**（改完人设要同步这个数字），再改 `src/ai-entry.js` 与这里；
     * 若这次增长不是你干的 ⇒ **先查 `git log -p src/ai-entry.js`**，别顺手改基线把门禁关掉。 */
    expect(Math.abs(bytes - 2627), '实际 ' + bytes + ' B，基线 2627 B（截至 2026-11-10 实测；历史 1022 → 2285 → 2627）').toBeLessThanOrEqual(20);
  });

  it('P3 六个入口注入的都是同一份（不许某个入口偷偷换措辞）', () => {
    const block = aiEntry.personaBlock();
    expect(block).toContain(persona);
  });
});
