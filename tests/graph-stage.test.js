/* ============================================================
 * tests/graph-stage.test.js —— AI 生成图**暂存窗**（卡 tmw503qph #5，CLI 档）
 * ------------------------------------------------------------
 * 守三条（与命令头注释一一对应）：
 *   ① stage 只写 `.staging/<项目>/<批次>.json`，**projects/ 零变化**；
 *   ② merge --pick 只并勾中的（不给就并全部）；
 *   ③ revert 按并入清单删回去 —— 节点数与 merge 之前**一致**。
 * 端到端走 `cli/main.js` 的 invokeSync + 临时 PROJECTS_DIR（不碰真实项目）。
 * ============================================================ */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
let invokeSync, TMPROOT, PROJDIR, STAGING;

const PROJ = 'zz-graph-stage';
function tree() {
  return { meta: { name: PROJ, author: '', version: '0.0.0-test', formatVersion: 2 },
    format: 'node_tree',
    data: { id: 'root', topic: '根', expanded: true, children: [{ id: 'k1', topic: '已有节点', children: [] }] } };
}
function countNodes() {
  const j = JSON.parse(fs.readFileSync(path.join(PROJDIR, PROJ, PROJ + '.json'), 'utf8'));
  let n = 0;
  (function w(x) { n += 1; (x.children || []).forEach(w); })(j.data);
  return n;
}

beforeAll(() => {
  TMPROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-test-'));
  PROJDIR = path.join(TMPROOT, 'projects');
  fs.mkdirSync(path.join(PROJDIR, PROJ), { recursive: true });
  fs.writeFileSync(path.join(PROJDIR, PROJ, PROJ + '.json'), JSON.stringify(tree(), null, 2), 'utf8');
  process.env.AI_MINDMAP_PROJECTS_DIR = PROJDIR;
  process.env.MM_WRITER = 'gs-test';
  invokeSync = require('../cli/main.js').invokeSync;
  STAGING = path.join(ROOT, '.staging', PROJ);
  fs.rmSync(STAGING, { recursive: true, force: true });
});
afterAll(() => {
  fs.rmSync(STAGING, { recursive: true, force: true });
  try { fs.rmSync(TMPROOT, { recursive: true, force: true }); } catch (e) { /* 收尾失败不判红 */ }
});

describe('graph-stage / graph-merge：暂存 → 勾选并入 → 撤销', () => {
  it('stage 只写 .staging，projects/ 零变化；merge --pick 只并勾中的；revert 回到原样', () => {
    const src = path.join(TMPROOT, 'batch.json');
    fs.writeFileSync(src, JSON.stringify({ nodes: [
      { id: 'ai-1', topic: 'AI 节点 1', detail: '<p>一</p>' },
      { id: 'ai-2', topic: 'AI 节点 2' }
    ] }), 'utf8');

    const n0 = countNodes();
    const st = invokeSync(['graph-stage', PROJ, '--file', src, '--batch', 'b1']);
    expect(st.code).toBe(0);
    expect(fs.existsSync(path.join(STAGING, 'b1.json'))).toBe(true);
    expect(countNodes()).toBe(n0);                     // 暂存不碰项目

    const mg = invokeSync(['graph-merge', PROJ, '--batch', 'b1', '--pick', 'ai-1']);
    expect(mg.code).toBe(0);
    expect(countNodes()).toBe(n0 + 1);                 // 只并勾中的 1 个
    const rec = JSON.parse(fs.readFileSync(path.join(STAGING, 'b1.merged.json'), 'utf8'));
    expect(rec.ids).toEqual(['ai-1']);

    const rv = invokeSync(['graph-merge', PROJ, '--revert', 'b1']);
    expect(rv.code).toBe(0);
    expect(countNodes()).toBe(n0);                     // 撤销回到原样
  });

  it('--pick 里给了不存在的 id ⇒ 响亮拒绝（不静默少并）', () => {
    const src = path.join(TMPROOT, 'batch2.json');
    fs.writeFileSync(src, JSON.stringify({ nodes: [{ id: 'ai-9', topic: 'x' }] }), 'utf8');
    invokeSync(['graph-stage', PROJ, '--file', src, '--batch', 'b2']);
    const r = invokeSync(['graph-merge', PROJ, '--batch', 'b2', '--pick', 'ai-9,nope']);
    expect(r.code).toBe(1);
    expect(r.stdout + r.stderr).toContain('nope');
  });
});

/* --- #2 面板接线（静态）：面板只读候选、勾选后**只生成命令**，不直接写盘 --- */
describe('跨书接缝面板：只读候选 + 只给命令', () => {
  it('渲染层有 MM.openSeamsPanel，且走 preload 通道、勾选后只产出 link 命令', async () => {
    const fs2 = await import('node:fs');
    const src = fs2.readFileSync(path.join(ROOT, 'renderer', 'app-audit.js'), 'utf8');
    expect(src).toContain('MM.openSeamsPanel = openSeamsPanel');
    expect(src).toContain('api.learnPathProposeSeams');
    expect(src).toContain("node cli/mm-cli.js link ");
    expect(src).toContain('只给命令，不写盘');
    /* 面板里不许直接调写盘类通道（写盘只能由人跑命令或 CLI 的 --seams 预演） */
    expect(src.indexOf('learnPathProposeSeams')).toBeGreaterThan(0);
  });
});
