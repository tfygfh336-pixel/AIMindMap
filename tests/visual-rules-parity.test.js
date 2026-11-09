/* ============================================================
 * 「阉割版触发判据」两份表述的**同源校验**（卡 tmw522tcf）
 * ------------------------------------------------------------
 * 判据现在有两个表述，作用不同、都必须存在：
 *   · **短版** = `src/ai-entry.js` 的 `VISUAL_RULES`（≤6 行）—— 随 persona **每轮**进上下文，
 *     不依赖技能是否被加载（这正是它存在的原因）；
 *   · **长版** = `SKILL.md` §触发判据 —— 写法、四 kind、上限、三个正例两个反例。
 * 两份手写文本最容易发生的事就是**漂移**：改了长版忘了短版，于是"文档说该画、模型看不到"。
 * 本判据把两边必须一致的那几个**判据词**钉住（场景 5 个 + 反例 2 个 + 出口格式），
 * 任何一边缺词就红 —— 不判行文措辞（那本来就该不一样：一个短一个长）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const A = require('../src/ai-entry.js');

/** 两边都必须出现的判据词（**改口径就同批改这里**，这正是"同源"的机械落点） */
const MUST = ['机制', '对比', '步骤', '清单', '草图', '纯事实', '代码', '表格', '公式', '$$', 'chart'];
/** 两边都必须出现的出口格式 */
const FORMAT = ['mm-visual'];
/** 短版行数上限：原 6 行；【tmw54qilb】扩表格/公式两类各 +1 行 ⇒ 8 行（再多就不是"短版"了） */
const MAX_LINES = 8;

const SKILL = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
/** 只取 SKILL.md 的「触发判据」那一节（别拿全文去比 —— 全文里"对比"到处都有，那样判据会空转） */
function skillSection() {
  const i0 = SKILL.indexOf('### 触发判据');
  if (i0 < 0) return '';
  const rest = SKILL.slice(i0 + 3);
  const i1 = rest.search(/\n#{1,3}\s/);
  return i1 < 0 ? rest : rest.slice(0, i1);
}
const SEC = skillSection();

describe('触发判据 · 短版（PERSONA 里那份）', () => {
  it('行数不超上限（多了就不是"短版"，会挤掉 persona 里别的东西）', () => {
    expect(A.VISUAL_RULES.split('\n').length).toBeLessThanOrEqual(MAX_LINES);
  });

  it('五个"必须画"的场景词 + 两个反例词都在', () => {
    const miss = MUST.filter((w) => A.VISUAL_RULES.indexOf(w) < 0);
    expect(miss, '短版缺这些词：' + miss.join('、')).toEqual([]);
  });

  it('出口格式（mm-visual）在', () => {
    expect(A.VISUAL_RULES).toContain('mm-visual');
  });

  it('真的进了 persona（不是定义了却没用）', () => {
    expect(A.PERSONA.aimindmap).toContain(A.VISUAL_RULES);
  });

  it('personaBlock() 产出的那段里也有（两条到达路径都带得上）', () => {
    expect(A.personaBlock('aimindmap')).toContain('mm-visual');
  });
});

describe('触发判据 · 长短两份同源', () => {
  it('SKILL.md 找得到「触发判据」那一节（找不到就说明长版被删了）', () => {
    expect(SEC.length).toBeGreaterThan(200);
  });

  it('短版有的判据词，长版也必须有（少一个就是漂移）', () => {
    const miss = MUST.filter((w) => SEC.indexOf(w) < 0);
    expect(miss, 'SKILL.md §触发判据 缺这些词（短版有、长版没有 ⇒ 两份已经不同源）：' + miss.join('、')).toEqual([]);
  });

  it('长版有的反例词，短版也必须有（防止只加"该画"忘了"别画"）', () => {
    const miss = ['纯事实', '代码'].filter((w) => A.VISUAL_RULES.indexOf(w) < 0);
    expect(miss).toEqual([]);
  });

  it('两边都点名同一个出口格式', () => {
    FORMAT.forEach((f) => {
      expect(A.VISUAL_RULES).toContain(f);
      expect(SEC).toContain(f);
    });
  });

  it('长版里有"同源声明"（指向 VISUAL_RULES），接手的人才知道改哪两份', () => {
    expect(SEC).toContain('VISUAL_RULES');
    expect(SEC).toContain('src/ai-entry.js');
  });

  it('判别力：往短版里删一个词，这套判据必须抓得住', () => {
    /* 【tmw54qilb】新扩的"表格类"那行里也有"清单表" ⇒ 只 replace 第一次会残留，
     * 必须**删干净**（split/join），否则这条判别力判据会假绿。 */
    const mutated = A.VISUAL_RULES.split('清单').join('');
    const miss = MUST.filter((w) => mutated.indexOf(w) < 0);
    expect(miss).toEqual(['清单']);
  });
});
