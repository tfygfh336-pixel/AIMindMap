/* ============================================================
 * tests/search-expand.test.js — `--expand`：词表 + 别名扩召回（tmw4v30cg）
 * ------------------------------------------------------------
 * 三条契约：
 *   ① 精确查询 **不许被扩召回挤下去**：库里同标题节点仍排第一；
 *   ② 扩召回**只追加**：新增条目带 `viaAlias`（说明它来自扩召回，不是原查询）；
 *   ③ 不给 `--expand` 时输出与从前一致（这里用"新增 0 条"间接表达）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const main = require('../cli/main.js');

const run = (argv) => main.invokeSync(argv);

describe('search --expand（词表 + 别名，不装模型）', () => {
  it('A1 精确查询仍排第一（扩召回只追加，不重排）', () => {
    const base = JSON.parse(run(['search', 'TCP 拥塞控制', '--json', '--no-heat', '--limit', '50']).stdout);
    const exp = JSON.parse(run(['search', 'TCP 拥塞控制', '--expand-query', '--json', '--no-heat', '--limit', '50']).stdout);
    const rank = (j) => (j.hits || []).findIndex((h) => h.topic === 'TCP 拥塞控制') + 1;
    expect(rank(base)).toBe(1);
    expect(rank(exp)).toBe(1);
  });

  it('A2 扩召回确实多接了条目，且都带 viaAlias 标记', () => {
    const exp = JSON.parse(run(['search', 'TCP 拥塞控制', '--expand-query', '--json', '--no-heat', '--limit', '50']).stdout);
    const added = (exp.hits || []).filter((h) => h.viaAlias);
    expect(added.length).toBeGreaterThan(0);
    added.forEach((h) => expect(typeof h.viaAlias).toBe('string'));
  });

  it('A3 不给 --expand ⇒ 没有新增条目（默认档不变）', () => {
    const base = JSON.parse(run(['search', 'TCP 拥塞控制', '--json', '--no-heat', '--limit', '50']).stdout);
    expect((base.hits || []).filter((h) => h.viaAlias).length).toBe(0);
  });
});
