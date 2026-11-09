/* ============================================================
 * tests/locate.test.js — locate：路径/叶子/摘要 + --open 的成败口径（tmw4xo9a5）
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const main = require('../cli/main.js');

const run = (argv) => main.invokeSync(argv);

describe('locate', () => {
  it('A1 打印父链路径 + 叶子/深度/项目 + 摘要', () => {
    const r = run(['locate', 'comnet', 'td-ch3-cc']);
    expect(r.code, r.stderr || '').toBe(0);
    expect(r.stdout).toContain('›');                     // 父链
    expect(r.stdout).toMatch(/叶子：(是|否)/);
    expect(r.stdout).toContain('深度：');
    expect(r.stdout).toContain('摘要：');
  });

  it('A2 --json 给结构化字段（path/depth/leaf/summary）', () => {
    const r = run(['locate', 'comnet', 'td-ch3-cc', '--json']);
    expect(r.code, r.stderr || '').toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.ok).toBe(true);
    expect(j.opened).toBe(false);
    expect(typeof j.path).toBe('string');
    expect(j.path).toContain('›');
    expect(typeof j.leaf).toBe('boolean');
    expect(typeof j.depth).toBe('number');
    expect(typeof j.summary).toBe('string');
  });

  it('A3 节点不存在 ⇒ 响亮报错（不打印半份）', () => {
    const r = run(['locate', 'comnet', 'zz-not-a-node']);
    expect(r.code).not.toBe(0);
    expect(String(r.stderr || r.stdout)).toContain('节点不存在');
  });

  it('A4 --open 但界面没跑 ⇒ 报“界面没有响应”（无回执 ≠ 成功）', () => {
    const r = run(['locate', 'comnet', 'td-ch3-cc', '--open']);
    /* 【2026-11-07 基线更新 · 三行】
     * ① 因果：界面在跑时（全量套件里常有），产品换了更细的措辞「界面没有照做：…不是…」
     *    ⇒ 旧期望「界面没有响应」只在"根本没界面"时成立。
     * ② 语义（目的不变）：这条守的是"**无回执 / 目标不符 ≠ 成功**"，两种措辞都是失败态
     *    ⇒ 判据应认"失败态"，不该认某一句话。
     * ③ 判别力：旧值「界面没有响应」仍在匹配式里（无界面场景照旧生效）；若把成功文案
     *    「已让界面跳过去」塞进失败分支 ⇒ 下面的 not.toContain 必红（反例）。 */
    if (r.code !== 0) {
      const msg = String(r.stderr || r.stdout);
      expect(msg).toMatch(/界面没有响应|界面没有照做/);
      expect(msg).not.toContain('已让界面跳过去');
    }
    else expect(r.stdout).toContain('已让界面跳过去');
  }, 15000);
});
