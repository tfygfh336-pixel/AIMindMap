/* ============================================================
 * tests/palette-modes.test.js —— 模式 × 命令：白名单与**双向**判别力
 * ------------------------------------------------------------
 * 卡 tmw503qr5 第 5 条。判据必须两头都判：
 *   · **少了**（missing）= 该模式该有的命令没出现 ⇒ 红；
 *   · **多了**（extra）= 不该出现的混进来了（"把所有按钮都显示出来"这种退化）⇒ 也红。
 * 只判一头是这张卡最容易被糊过去的地方，所以两个方向都写反例。
 *
 * 分类依据（见 `src/palette-modes.js` 头注释，可复查）：
 *   undo/redo 走 `app-actions.js:634` 的 `state.history` + `rebuildFromJson` ⇒ **只有树历史**；
 *   search-nodes 的 `jumpToNode` 用 `state.jm` + `expandAncestors` + `showDetail` ⇒ **只作用于树**。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../src/palette-modes.js');

/** 当前真实清单（17 条命令 + 14 条内嵌块插入） */
const ALL = [
  'expand-all', 'collapse-all', 'reset-view', 'add-node', 'add-topic', 'edit-node', 'delete-node',
  'audit', 'seams', 'undo', 'redo', 'timeline', 'search-nodes', 'related-view',
  'bind-workspace', 'import-files', 'import-dir',
  'embed:svg', 'embed:mermaid', 'embed:layered', 'embed:chart', 'embed:ui', 'embed:sandbox',
  'embed:chart:bar', 'embed:chart:line', 'embed:chart:area', 'embed:chart:pie', 'embed:chart:scatter',
  'embed:chart:radar', 'embed:chart:gauge', 'embed:chart:sankey'
];

describe('模式 × 命令：树模式 = 全部', () => {
  it('tree 不过滤（一种模式支持全部功能）', () => {
    expect(M.allowIds(ALL, 'tree')).toEqual(ALL);
  });

  it('tree 的 judge：全给 ⇒ 过', () => {
    expect(M.judge(ALL, ALL, 'tree').ok).toBe(true);
  });
});

describe('模式 × 命令：图形档只暴露项目级/视图级', () => {
  it('diagram 白名单恰好是那 7 条', () => {
    expect(M.allowIds(ALL, 'diagram')).toEqual([
      'reset-view', 'audit', 'seams', 'timeline', 'bind-workspace', 'import-files', 'import-dir'
    ]);
  });

  it('树专属的一条都不许出现：增删改/展开/撤销/搜索/关联/内嵌块', () => {
    const shown = M.allowIds(ALL, 'diagram');
    ['add-node', 'add-topic', 'edit-node', 'delete-node', 'expand-all', 'collapse-all',
      'undo', 'redo', 'search-nodes', 'related-view', 'embed:chart:radar']
      .forEach((id) => expect(shown).not.toContain(id));
  });

  it('**反例①：多了** —— 把「新增子节点」塞进图形档 ⇒ extra 点名它', () => {
    const shown = M.allowIds(ALL, 'diagram').concat(['add-node']);
    const r = M.judge(ALL, shown, 'diagram');
    expect(r.ok).toBe(false);
    expect(r.extra).toEqual(['add-node']);
  });

  it('**反例②：少了** —— 图形档漏掉「导入 Markdown」⇒ missing 点名它', () => {
    const shown = M.allowIds(ALL, 'diagram').filter((id) => id !== 'import-files');
    const r = M.judge(ALL, shown, 'diagram');
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['import-files']);
  });

  it('未知模式 = 不过滤（不静默清空，避免"面板突然一条都没有"）', () => {
    expect(M.allowIds(ALL, 'whatever')).toEqual(ALL);
    expect(M.allowIds(ALL, undefined)).toEqual(ALL);
  });
});
