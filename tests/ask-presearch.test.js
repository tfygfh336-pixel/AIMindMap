/* ============================================================
 * tests/ask-presearch.test.js — 回答前自动检索 + 首次 N 次自动核验（tmw4pbxid）
 * ------------------------------------------------------------
 * 三条契约（都用 `--dry-run --json`，不调模型）：
 *   ① 默认就检索：`presearch.hitCount > 0`，且提示词里有【检索到的相关笔记】段；
 *   ② 核验：`verify.checked` 与命中条数一致，字段含 kept / dropped（本例 dropped 0）；
 *   ③ 关得掉：`--no-presearch` ⇒ 不检索、提示词无该段；`--verify-first 0` ⇒ verify 为 null。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const main = require('../cli/main.js');

const run = (argv) => main.invokeSync(argv);
const dry = (extra) => {
  const r = run(['ask', 'comnet', 'td-ch3-cc', '--kind', 'ask',
    '--question', '拥塞控制和流量控制有什么区别', '--dry-run', '--json'].concat(extra));
  expect(r.code, r.stderr || '').toBe(0);
  return JSON.parse(r.stdout);
};

describe('回答前自动检索（默认行为）', () => {
  it('A1 默认检索到内容，且提示词里有「检索到的相关笔记」段', () => {
    const j = dry(['--verify-first', '0']);       // 本用例只测检索，不写核验计数
    expect(j.presearch.hitCount).toBeGreaterThan(0);
    expect(j.presearch.fed.length).toBeGreaterThan(0);
    expect(j.prompt).toContain('【检索到的相关笔记】');
    expect(j.prompt).toContain(j.presearch.fed[0]);
  });

  it('A2 --no-presearch ⇒ 不检索、提示词无该段', () => {
    const j = dry(['--no-presearch']);
    expect(j.presearch.hitCount).toBe(0);
    expect(j.presearch.fed).toEqual([]);
    expect(j.prompt).not.toContain('【检索到的相关笔记】');
  });
});

describe('首次 N 次自动核验', () => {
  it('B1 默认前 5 次核验：checked = 命中条数，kept + dropped 对齐', () => {
    // 计数文件是**全机共享**的（第几次 ask）⇒ 用例里给一个大预算，避免被历史计数顶掉
    const j = dry(['--verify-first', '999']);
    expect(j.verify).toBeTruthy();
    expect(j.verify.budget).toBe(999);
    expect(j.verify.checked).toBe(j.verify.kept.length + j.verify.dropped);
    expect(j.verify.droppedIds.length).toBe(j.verify.dropped);
    // 被核验保留下来的就是最终喂给模型的那几条
    expect(j.presearch.fed).toEqual(j.verify.kept.map((x) => x.id));
  });

  it('B2 --verify-first 0 ⇒ 关闭核验（verify 为 null），检索照旧', () => {
    const j = dry(['--verify-first', '0']);
    expect(j.verify).toBe(null);
    expect(j.presearch.hitCount).toBeGreaterThan(0);
  });
});
