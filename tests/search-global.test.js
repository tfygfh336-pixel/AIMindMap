/* ============================================================
 * tests/search-global.test.js — `search` 不给项目 ⇒ 全库检索（n-mvyw1vaqvnr4）
 * ------------------------------------------------------------
 * 三条契约：
 *   ① `search <关键词>`（**位置参数只有一个、且不是项目名**）⇒ 跨项目命中，**每条命中都带 `project`**；
 *   ② 原有的 `search <项目> <关键词>` **一点没变**（顶层有 project、命中里没有 project 键 —— 12 键契约）；
 *   ③ 只给项目名（`search comnet`）仍报"缺少关键词"，不被误当成全库搜索。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const main = require('../cli/main.js');

const run = (argv) => main.invokeSync(argv);

describe('search 全库模式（不给项目）', () => {
  it('A1 只给关键词 ⇒ 跨项目命中，且 100% 命中带 project', () => {
    const r = run(['search', '内存', '--json', '--no-heat', '--limit', '20']);
    expect(r.code, r.stderr || '').toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.hitCount).toBeGreaterThan(0);
    expect(j.hits.length).toBeGreaterThan(0);
    const withProject = j.hits.filter((h) => typeof h.project === 'string' && h.project.length > 0);
    expect(withProject.length).toBe(j.hits.length);
    // 命中来自不止一个项目（否则"跨项目"这个词就不成立）
    expect(new Set(j.hits.map((h) => h.project)).size).toBeGreaterThan(1);
  });

  it('A2 项目模式不变：顶层有 project，命中里**没有** project 键', () => {
    const r = run(['search', 'comnet', '握手', '--json', '--no-heat', '--limit', '2']);
    expect(r.code, r.stderr || '').toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.project).toBe('comnet');
    j.hits.forEach((h) => { expect(Object.prototype.hasOwnProperty.call(h, 'project')).toBe(false); });
  });

  it('A3 只给项目名 ⇒ 仍是"缺少关键词"，不被误判成全库搜索', () => {
    const r = run(['search', 'comnet']);
    expect(r.code).not.toBe(0);
    expect(String(r.stderr || r.stdout)).toContain('缺少关键词');
  });
});
