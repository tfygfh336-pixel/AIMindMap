/* ============================================================
 * tests/diagram-diamond-v3.test.js — v3 条目化数据下 diamond 到底出不出来（回归钉）
 * ------------------------------------------------------------
 * 背景：`C-F1-01` 那次事故 —— v3 把 `qa[]` 收敛成 `items[type:'qa']`，
 * 而派生里 `Array.isArray(n.items) ⇒ 'row'` 曾排在 `qa ⇒ diamond` 之前
 * ⇒ 条目化的问答节点**永远**被画成行卡（几何对、语义错）。
 * 已于 2026-11-05 修（`hasQaItem` 先于 `items ⇒ row`），但没有一条**纯逻辑**判据钉住它
 * （原来只有冒烟域 61 ①，要起 Electron）。
 *
 * 本文件的做法：**从 renderer/app-core.js 现读那两个函数**（不抄一份），在假上下文里跑；
 * 再用"旧顺序"的对照实现证明修前确实是 0 —— 这就是卡上要的基线。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, '..', 'renderer', 'app-core.js'), 'utf8');

/** 从源码里抠出两个函数（原文，不改一个字节），在假上下文里求值 */
function loadDerivation() {
  const qa = SRC.match(/function hasQaItem\(n\) \{[\s\S]*?\n  \}/);
  const dn = SRC.match(/function diagramNodeOf\(n, depth\) \{[\s\S]*?\n  \}/);
  if (!qa || !dn) throw new Error('app-core.js 里找不到 hasQaItem / diagramNodeOf（改名了？）');
  // eslint-disable-next-line no-new-func
  const factory = new Function('DIAGRAM_SUBTITLE_MAX', 'diagramPlainText', qa[0] + '\n' + dn[0]
    + '\nreturn { hasQaItem: hasQaItem, diagramNodeOf: diagramNodeOf };');
  return factory(24, (x) => String(x || '').replace(/<[^>]*>/g, '').trim());
}

/** 旧顺序（事故版本）：items 先于 qa —— 只用于**给出"修前 = 0"的基线** */
function oldOrderOf(n, depth) {
  if (depth === 0) return 'cylinder';
  if (Array.isArray(n.items)) return 'row';
  if (Array.isArray(n.qa) && n.qa.length) return 'diamond';
  if (Array.isArray(n.tags) && n.tags.length) return 'pill';
  if ((n.children || []).length) return 'round';
  return 'rect';
}

/* ---- 两套数据：同一棵树，只用"问答的表达方式"区分 ---- */
const V3 = {
  id: 'root', topic: '根', children: [
    { id: 'q', topic: '要不要上向量库？', items: [{ type: 'qa', html: '<p>问：…</p><p>答：…</p>' }], children: [] },
    { id: 'r', topic: '一条普通笔记', items: [{ type: 'text', html: '<p>正文</p>' }], children: [] },
    { id: 'p', topic: '带标签的叶子', tags: ['标签'], children: [] }
  ]
};
const V2 = {
  id: 'root', topic: '根', children: [
    { id: 'q', topic: '要不要上向量库？', qa: [{ q: '问：…', a: '答：…' }], children: [] },
    { id: 'r', topic: '一条普通笔记', detail: '<p>正文</p>', children: [] },
    { id: 'p', topic: '带标签的叶子', tags: ['标签'], children: [] }
  ]
};

const all = (root) => { const out = []; (function w(n, d) { out.push([n, d]); (n.children || []).forEach((c) => w(c, d + 1)); })(root, 0); return out; };
const count = (types, t) => types.filter((x) => x === t).length;

describe('v3 条目化数据下 diamond 可达（C-F1-01 回归）', () => {
  it('A1 v3：items 里带 type=qa ⇒ diamond（修后 1 个）', () => {
    const d = loadDerivation();
    const types = all(V3).map(([n, dep]) => d.diagramNodeOf(n, dep).type);
    expect(types).toEqual(['cylinder', 'diamond', 'row', 'pill']);
    expect(count(types, 'diamond')).toBe(1);
  });

  it('A2 基线：同样的 v3 数据按**旧顺序** ⇒ diamond 0 个（这就是"修前"）', () => {
    const types = all(V3).map(([n, dep]) => oldOrderOf(n, dep));
    expect(types).toEqual(['cylinder', 'row', 'row', 'pill']);
    expect(count(types, 'diamond')).toBe(0);
  });

  it('A3 v2：qa[] 形态仍能出 diamond（不许只修一边）', () => {
    const d = loadDerivation();
    const types = all(V2).map(([n, dep]) => d.diagramNodeOf(n, dep).type);
    expect(types).toEqual(['cylinder', 'diamond', 'rect', 'pill']);
    expect(count(types, 'diamond')).toBe(1);
  });

  it('A4 分支顺序本身：hasQaItem 必须在 items ⇒ row 之前（静态钉）', () => {
    const d = loadDerivation();
    expect(d.hasQaItem(V3.children[0])).toBe(true);
    expect(d.hasQaItem(V3.children[1])).toBe(false);
    const iQa = SRC.indexOf("else if (hasQaItem(n)) type = 'diamond';");
    const iItems = SRC.indexOf("else if (Array.isArray(n.items)) type = 'row';");
    expect(iQa).toBeGreaterThan(0);
    expect(iItems).toBeGreaterThan(0);
    expect(iQa).toBeLessThan(iItems);
  });
});
