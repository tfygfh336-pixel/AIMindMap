/* ============================================================
 * tests/draft-merge-blocks.test.js — 草稿里的**块 / 形状**能不能活着并进项目
 * 运行：npx vitest run tests/draft-merge-blocks.test.js
 * ------------------------------------------------------------
 * ## 这一条为什么必须有（2026-11-05 · 地基三步的第三步的**收口**）
 * `src/draft-map.js` 的 `KEEP` 放开到 `shape` / `embed` 之后，草稿窗能画出块了；
 * 但"画得出来"不等于"并入之后还在"：并行走的是 `toOps()` → CLI `apply` 的 `add` op。
 * 只要 `add` op 不搬这两个字段，结果就是 —— **界面上有块、并入后没有块，而且零报错**。
 * 那是最坏的一类：人看了一眼觉得对，点并入，得到的是另一棵树。
 * ⇒ 本文件把整条链真的跑一遍：`normalize` → `toOps` → `apply` → **读盘**，逐字段比。
 *
 * ## 环境要点（与 tests/apply-assoc-ops.test.js 同口径）
 *   ① `AI_MINDMAP_PROJECTS_DIR` 必须在 require `cli/main.js` **之前**设好，并当场自证；
 *   ② 进程内 `invokeSync`（受限环境下子进程管道会 EPERM 假失败）；
 *   ③ 真实 `projects/` 只读，夹具全在临时沙箱里，`afterAll` 删干净；
 *   ④ 关掉访问埋点（本文件量的是项目目录的字节）。
 * ============================================================ */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-draft-blocks-'));
const OPSDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-draft-blocks-ops-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const draft = require('../src/draft-map.js');
const heatSensor = require('../src/heat-sensor.js');
heatSensor.__setEnabledForTest(false);

if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) {
  throw new Error('项目根重定向未生效：PROJECTS_DIR=' + core.PROJECTS_DIR + ' 期望=' + SANDBOX
    + ' —— 本测试拒绝运行，以免写进真实 projects/');
}

afterAll(() => {
  [SANDBOX, OPSDIR].forEach((d) => {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* 删不掉不影响判定 */ }
  });
});

const PROJ = 'draft-merge-blocks';
const projDir = (name) => path.join(SANDBOX, name);
const projFile = (name) => path.join(projDir(name), name + '.json');

function writeProject(name, obj) {
  fs.mkdirSync(projDir(name), { recursive: true });
  fs.writeFileSync(projFile(name), JSON.stringify(obj, null, 2), 'utf8');
}
function resetProject() {
  fs.rmSync(projDir(PROJ), { recursive: true, force: true });
  fs.rmSync(path.join(SANDBOX, '.visits'), { recursive: true, force: true });
  writeProject(PROJ, {
    meta: { name: 'Draft-merge 主体', author: '', version: '0.19.0', formatVersion: 2 },
    format: 'node_tree',
    data: { id: 'root', topic: 'Draft-merge 主体', expanded: true, children: [] }
  });
}
const readProject = () => JSON.parse(fs.readFileSync(projFile(PROJ), 'utf8'));
/** 在整棵树上找节点（并入的节点可能挂在**新节点**下面，不只是根的孩子） */
function childOf(id) {
  let hit = null;
  (function walk(n) {
    if (!n || hit) return;
    if (n.id === id) { hit = n; return; }
    (n.children || []).forEach(walk);
  })(readProject().data);
  return hit;
}

let seq = 0;
function opsFile(ops) {
  const f = path.join(OPSDIR, 'ops-' + (++seq) + '.json');
  fs.writeFileSync(f, JSON.stringify({ ops: ops }), 'utf8');
  return f;
}

/** 一棵"带形状与三层块"的草稿：总览 diamond + 一个 mermaid + 一个 layered */
function blockyDraft() {
  return {
    topic: '块草图',
    shape: 'diamond',
    children: [
      { topic: '流程图', embed: { kind: 'mermaid', src: 'graph TD; A-->B', w: 360, h: 240 } },
      {
        topic: '分层图',
        embed: {
          kind: 'layered', w: 420, h: 300,
          layers: [
            { title: '接入层', items: [{ label: '网关' }, { label: '鉴权', kind: 'pill' }] },
            { title: '数据层', items: [{ label: '库' }] }
          ]
        }
      }
    ]
  };
}

describe('草稿 → 并入：形状与块必须活着到盘上', () => {
  it('normalize → toOps → apply：读盘逐字段等于草稿里写的那一份', () => {
    resetProject();
    const norm = draft.normalize(blockyDraft());
    expect(norm.ok).toBe(true);
    const ops = draft.toOps(norm.tree, { parent: 'root', idPrefix: 'dm1' });

    const r = invokeSync(['apply', PROJ, '--ops-file', opsFile(ops)]);
    expect(r.code).toBe(0);

    const root = childOf('dm1-0');
    expect(root).toBeTruthy();
    expect(root.shape).toBe('diamond');
    expect(root.embed).toBe(undefined);                       // 根没块 ⇒ 不许凭空多一个键

    const flow = childOf('dm1-1');
    expect(flow.embed).toEqual({ kind: 'mermaid', src: 'graph TD; A-->B', w: 360, h: 240 });

    const layered = childOf('dm1-2');
    expect(layered.embed.kind).toBe('layered');
    expect(layered.embed.layers.length).toBe(2);
    expect(layered.embed.layers[0].items[1]).toEqual({ label: '鉴权', kind: 'pill' });
    // 草稿里没写 shape 的节点，盘上也不该有 shape 键（缺省档逐字节不变）
    expect('shape' in layered).toBe(false);
  });

  it('同一份草稿重复并入 ⇒ 第二次整份拒绝（id 撞车），盘上零改动（幂等的第二层）', () => {
    resetProject();
    const ops = draft.toOps(draft.normalize(blockyDraft()).tree, { parent: 'root', idPrefix: 'dm2' });
    const f = opsFile(ops);
    expect(invokeSync(['apply', PROJ, '--ops-file', f]).code).toBe(0);
    const before = fs.readFileSync(projFile(PROJ), 'utf8');
    const again = invokeSync(['apply', PROJ, '--ops-file', f]);
    expect(again.code).not.toBe(0);
    expect(again.stdout).toContain('已存在');
    expect(fs.readFileSync(projFile(PROJ), 'utf8')).toBe(before);
  });

  it('非法 embed（缺 w）在**写盘闸门**被拒，盘上零改动', () => {
    resetProject();
    const before = fs.readFileSync(projFile(PROJ), 'utf8');
    const ops = [{ op: 'add', parent: 'root', id: 'bad-block', topic: '坏块',
      embed: { kind: 'svg', src: '<svg/>' } }];
    const r = invokeSync(['apply', PROJ, '--ops-file', opsFile(ops)]);
    expect(r.code).not.toBe(0);
    expect(r.stdout).toContain('embed.w 必须是正数');
    expect(fs.readFileSync(projFile(PROJ), 'utf8')).toBe(before);
  });

  it('非法 shape（不认识的值）在写盘闸门被拒（取值表只有一份：src/schema.js）', () => {
    resetProject();
    const r = invokeSync(['apply', PROJ, '--ops-file', opsFile([
      { op: 'add', parent: 'root', id: 'bad-shape', topic: '坏形状', shape: 'hexagon' }
    ])]);
    expect(r.code).not.toBe(0);
    expect(r.stdout).toContain('shape 只认');
    expect(childOf('bad-shape')).toBe(null);
  });

  it('不带形状/块的草稿：并入结果与从前**逐字段相同**（不多 shape/embed 键）', () => {
    resetProject();
    const ops = draft.toOps(draft.normalize({ topic: '素树', children: [{ topic: '甲' }] }).tree,
      { parent: 'root', idPrefix: 'dm3' });
    expect(invokeSync(['apply', PROJ, '--ops-file', opsFile(ops)]).code).toBe(0);
    const plain = childOf('dm3-0');
    expect(plain.topic).toBe('素树');
    expect('shape' in plain).toBe(false);
    expect('embed' in plain).toBe(false);
  });
});
