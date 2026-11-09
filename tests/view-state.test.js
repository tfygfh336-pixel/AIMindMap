/* ============================================================
 * tests/view-state.test.js — 「视图态旁路」契约单元测试（卡 tmw386o43）
 * ------------------------------------------------------------
 * 这个文件守的是三件事（都是"坏掉时界面看不出来"的形态）：
 *   ① 归一化**只丢坏项、不丢整份**：一条 id 的 x 是 NaN，不该让用户的折叠/偏移全没了；
 *   ② 零偏移不写（与 serializeTree 同一口径）：否则"没拖过的项目"会凭空多出偏移表；
 *   ③ 坏文件/坏 JSON ⇒ `{ok:false}` 而不是抛 —— 读方据此退回项目 JSON（现状兜底）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const vs = require('../src/view-state.js');

describe('src/view-state.js · 形状与归一化', () => {
  it('默认档：空入参 ⇒ view={0,0,1}、三张表皆空（"没动过视图"就该是这个形状）', () => {
    const s = vs.buildState({ project: 'p' });
    expect(s.schemaVersion).toBe(1);
    expect(s.project).toBe('p');
    expect(s.view).toEqual({ x: 0, y: 0, s: 1 });
    expect(s.expanded).toEqual({});
    expect(s.themeOffsets).toEqual({});
    expect(s.nodeOffsets).toEqual({});
    expect(vs.hasContent(s)).toBe(false);
  });

  it('缩放夹到渲染层那对上下限（0.15–4），平移/缩放都必须是有限数', () => {
    expect(vs.normalizeView({ x: 12, y: -7, s: 99 }).s).toBe(4);
    expect(vs.normalizeView({ x: 12, y: -7, s: 0.01 }).s).toBe(0.15);
    expect(vs.normalizeView({ x: NaN, y: Infinity, s: 'x' })).toEqual({ x: 0, y: 0, s: 1 });
  });

  it('偏移表：只收 x/y 都是有限数且非零的项（零偏移 = 没拖过，不写）', () => {
    const o = vs.normalizeOffsets({
      a: { x: 3, y: 4 }, b: { x: 0, y: 0 }, c: { x: 'x', y: 1 }, d: null, '': { x: 1, y: 1 }
    });
    expect(o).toEqual({ a: { x: 3, y: 4 } });
  });

  it('展开表：只收布尔值（"true" 这种字符串一律丢，不猜）', () => {
    expect(vs.normalizeExpanded({ a: true, b: false, c: 'true', d: 1 })).toEqual({ a: true, b: false });
  });

  it('**坏项不连坐**：一条坏 id 只丢它自己，其余照旧（这是本文件守卫的核心）', () => {
    const s = vs.buildState({
      view: { x: 5, y: 6, s: 1.5 },
      expanded: { n1: false, n2: 'bad', n3: true },
      nodeOffsets: { n1: { x: -40, y: 0 }, n2: { x: 'bad', y: 0 } }
    });
    expect(s.view).toEqual({ x: 5, y: 6, s: 1.5 });
    expect(s.expanded).toEqual({ n1: false, n3: true });
    expect(s.nodeOffsets).toEqual({ n1: { x: -40, y: 0 } });
    expect(vs.hasContent(s)).toBe(true);
  });

  it('序列化 → 解析**往返逐值相同**（含 baseVersion / schemaVersion）', () => {
    const src = vs.buildState({
      project: 'comnet', view: { x: -120.5, y: 33, s: 0.85 },
      expanded: { 'md-root': false, root: true },
      themeOffsets: { 'md-root': { x: 10, y: -10 } },
      nodeOffsets: { 'md-1': { x: 0, y: 12 } },
      baseVersion: '5034278fda0fecf2'
    });
    const back = vs.parseState(vs.serializeState(src));
    expect(back.ok).toBe(true);
    expect(back.state.view).toEqual(src.view);
    expect(back.state.expanded).toEqual(src.expanded);
    expect(back.state.themeOffsets).toEqual(src.themeOffsets);
    expect(back.state.nodeOffsets).toEqual(src.nodeOffsets);
    expect(back.state.baseVersion).toBe('5034278fda0fecf2');
    expect(back.state.schemaVersion).toBe(1);
  });

  it('坏内容 ⇒ {ok:false}，不抛（读方据此退回项目 JSON）', () => {
    expect(vs.parseState('').ok).toBe(false);
    expect(vs.parseState('{oops').ok).toBe(false);
    expect(vs.parseState('[]').ok).toBe(false);       // 数组不是对象
    expect(vs.parseState('null').ok).toBe(false);
  });

  it('BOM 容错（与 ui-state 同一口径：Windows 上真出现过带 BOM 的文件）', () => {
    const text = '\uFEFF' + JSON.stringify({ view: { x: 1, y: 2, s: 1 } });
    const r = vs.parseState(text);
    expect(r.ok).toBe(true);
    expect(r.state.view).toEqual({ x: 1, y: 2, s: 1 });
  });

  it('文件名与路径：落在项目目录内的点文件（与 .ui-state.json 同款）', () => {
    expect(vs.FILE_NAME).toBe('.view-state.json');
    const p = vs.statePath(path, '/tmp/projects', 'comnet');
    expect(p).toBe(path.join('/tmp/projects', 'comnet', '.view-state.json'));
  });
});
