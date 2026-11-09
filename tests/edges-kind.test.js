/* ============================================================
 * tests/edges-kind.test.js —— 「边带含义」：边类型字段（`graph.edges[].kind`）的**全链判据**
 * ------------------------------------------------------------
 * 老板 2026-11-06：「不只"支持/反驳"，也可以写"普通有什么关联"」⇒ 类型做成**数据字段**。
 *
 * 本文件按验收四条分档（缺一档，坏形态就藏得住）：
 *   ① **旧数据兼容**：没有 `kind` 的边（老项目）validate 通过、`edge-list` 不多印字段、
 *      并且**列一遍盘上一个字节都不动**（读命令不许写）；
 *   ② **四种类型各一条**：`support / refute / relate / custom` 各自 `edge-add --kind` 落盘后再读回来，
 *      中文名逐条对得上（"写进去的是它、读出来的是它"）；
 *   ③ **改 / 清 / 幂等 / 非法值**：`edge-set --kind` 改、`--clear-kind` 删键（不是写空串）、
 *      重复设同一值 ⇒ **一个字节都不写**、非法 `kind` ⇒ 拒且盘上零变化；
 *   ④ **三处清单不漂**：`src/edges.js` / `renderer/edge-store.js` / `src/diagram/schema.js`
 *      的 KINDS 逐字相同（三处各写一份是必要的：两个运行环境 + 契约侧），靠判据钉住而不是靠人记。
 *
 * 沙箱：`AI_MINDMAP_PROJECTS_DIR` 必须在 require CLI **之前**指到临时目录（否则会写进真实 projects/），
 * 并在加载后**当场自证重定向生效**（照 `tests/schema-graph.test.js` 的老办法）。
 * ============================================================ */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmp, cleanupAll } from './_tmp-cleanup.js';

const require = createRequire(import.meta.url);

const SANDBOX = makeTmp('mm-edges-kind-');
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;
process.env.MM_HEAT_SENSOR = 'off';

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const edgesSrc = require('../src/edges.js');
const schema = require('../src/diagram/schema.js');

if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) {
  throw new Error('项目根重定向未生效：PROJECTS_DIR=' + core.PROJECTS_DIR + ' 期望=' + SANDBOX
    + ' —— 本测试拒绝运行，以免写进真实 projects/');
}

afterAll(cleanupAll);

const PROJ = 'edges-kind';
const FILE = () => path.join(SANDBOX, PROJ, PROJ + '.json');
const run = (...argv) => invokeSync(argv);
const readDisk = () => JSON.parse(fs.readFileSync(FILE(), 'utf8'));
const sha = () => require('node:crypto').createHash('sha256').update(fs.readFileSync(FILE())).digest('hex');

beforeAll(() => {
  [
    ['init', PROJ, '--title', '边带含义样本'],
    ['add', PROJ, 'root', '--id', 'n-a', '--topic', '甲节点'],
    ['add', PROJ, 'root', '--id', 'n-b', '--topic', '乙节点'],
    ['add', PROJ, 'root', '--id', 'n-c', '--topic', '丙节点']
  ].forEach((argv) => {
    const r = run(...argv);
    if (r.code !== 0) throw new Error('夹具建不起来（' + argv.join(' ') + '）：' + r.stdout + r.stderr);
  });
});

/** 把项目重置成"干净基线"（每个用例独立，避免互相污染） */
function reset() {
  fs.writeFileSync(FILE(), JSON.stringify({
    meta: { name: PROJ, formatVersion: 3 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '边带含义样本', expanded: true,
      children: [
        { id: 'n-a', topic: '甲节点', expanded: true, children: [] },
        { id: 'n-b', topic: '乙节点', expanded: true, children: [] },
        { id: 'n-c', topic: '丙节点', expanded: true, children: [] }
      ]
    }
  }, null, 2), 'utf8');
}

/* ============================================================
 * ④ 三处清单不漂（先判"词表"本身，后面的用例才有意义）
 * ============================================================ */
describe('④ 类型清单：三处逐字相同（src / renderer 孪生 / 契约侧）', () => {
  /** 把渲染层孪生装进假 window 拿 MM（它不 require，只能这么取） */
  function loadRendererTwin() {
    const src = fs.readFileSync(path.resolve('renderer/edge-store.js'), 'utf8');
    const win = {};
    new Function('window', src)(win);
    return win.MM;
  }

  it('KINDS 逐字相同，且中文名一一对得上', () => {
    const MM = loadRendererTwin();
    expect(MM.EDGE_KINDS).toEqual(edgesSrc.KINDS);
    expect(schema.EDGE_KINDS).toEqual(edgesSrc.KINDS);
    expect(MM.EDGE_KIND_LABELS).toEqual(edgesSrc.KIND_LABELS);
    expect(edgesSrc.KINDS).toEqual(['support', 'refute', 'relate', 'custom']);
    expect(edgesSrc.KIND_LABELS).toEqual({ support: '支持', refute: '反驳', relate: '关联', custom: '自定义说明' });
    MM.EDGE_KINDS.forEach((k) => expect(MM.edgeKindLabel(k)).toBe(edgesSrc.KIND_LABELS[k]));
  });

  it('契约侧 `EDGE_FIELDS` 真的放行 `kind`（不是只在校验函数里判）', () => {
    expect(schema.EDGE_FIELDS).toContain('kind');
    const ok = schema.validateGraph({ edges: [{ id: 'e-a-b', from: { node: 'n-a' }, to: { node: 'n-b' }, dir: 'forward', kind: 'support' }] });
    expect(ok.ok).toBe(true);
    const bad = schema.validateGraph({ edges: [{ id: 'e-a-b', from: { node: 'n-a' }, to: { node: 'n-b' }, dir: 'forward', kind: 'bogus' }] });
    expect(bad.ok).toBe(false);
    expect(bad.errors.join('\n')).toMatch(/kind 必须是/);
  });

  it('孪生一致：同一个 spec / 同一个 patch，两边结果逐字段相同', () => {
    const MM = loadRendererTwin();
    const spec = { from: 'n-a', to: 'n-b', kind: 'refute', label: '站不住' };
    const a = edgesSrc.addEdge({}, spec);
    const b = MM.addEdge({}, spec);
    expect(b.ok).toBe(a.ok);
    expect(b.edge).toEqual(a.edge);
    const pa = edgesSrc.updateEdge(a.graph, 'e-n-a-n-b', { kind: 'custom', label: '普通关联' });
    const pb = MM.updateEdge(b.graph, 'e-n-a-n-b', { kind: 'custom', label: '普通关联' });
    expect(pb.edge).toEqual(pa.edge);
    expect(pb.changed).toBe(pa.changed);
  });
});

/* ============================================================
 * ① 旧数据兼容
 * ============================================================ */
describe('① 旧数据兼容：没有 kind 的边照旧能读能校验，且读命令不写盘', () => {
  it('老形状（无 kind）⇒ validate 通过、edge-list 不多印 kind、盘上一个字节没动', () => {
    reset();
    const d = readDisk();
    d.graph = { edges: [{ id: 'e-n-a-n-b', from: { node: 'n-a' }, to: { node: 'n-b' }, dir: 'forward' }] };
    fs.writeFileSync(FILE(), JSON.stringify(d, null, 2), 'utf8');
    const h0 = sha();

    const v = run('validate', PROJ);
    expect(v.code, v.stdout + v.stderr).toBe(0);

    const r = run('edge-list', PROJ, '--json');
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.edges.length).toBe(1);
    expect('kind' in out.edges[0]).toBe(false);          // 没设过 ⇒ **不产生噪音键**
    expect(sha()).toBe(h0);                              // 读命令零写入
  });

  it('`--json` 里 kind 只在设过时出现；文本档只在设过时印「kind=…（中文）」', () => {
    reset();
    run('edge-add', PROJ, '--from', 'n-a', '--to', 'n-b');
    const j1 = JSON.parse(run('edge-list', PROJ, '--json').stdout);
    expect('kind' in j1.edges[0]).toBe(false);
    expect(run('edge-list', PROJ).stdout).not.toContain('kind=');

    run('edge-set', PROJ, 'e-n-a-n-b', '--kind', 'relate');
    const j2 = JSON.parse(run('edge-list', PROJ, '--json').stdout);
    expect(j2.edges[0].kind).toBe('relate');
    expect(run('edge-list', PROJ).stdout).toContain('kind=relate（关联）');
  });
});

/* ============================================================
 * ② 四种类型各一条（写进去 → 读回来）
 * ============================================================ */
describe('② 四种类型各一条：edge-add --kind 落盘后可读回', () => {
  const CASES = [
    ['support', '支持'],
    ['refute', '反驳'],
    ['relate', '关联'],
    ['custom', '自定义说明']
  ];
  CASES.forEach(([kind, zh], i) => {
    it('`' + kind + '`（' + zh + '）：JSON 里是它，文本档印「' + zh + '」，validate 通过', () => {
      reset();
      // 每例用一对不同的节点，避免"边已存在"的幂等拒绝干扰
      const to = ['n-b', 'n-c', 'n-b', 'n-c'][i];
      const from = ['n-a', 'n-a', 'n-c', 'n-b'][i];
      const r = run('edge-add', PROJ, '--from', from, '--to', to, '--kind', kind, '--label', '例子：' + zh, '--json');
      expect(r.code, r.stdout + r.stderr).toBe(0);
      const out = JSON.parse(r.stdout);
      expect(out.edge.kind).toBe(kind);
      const onDisk = readDisk().graph.edges.filter((e) => e.from.node === from && e.to.node === to)[0];
      expect(onDisk.kind).toBe(kind);
      expect(onDisk.label).toBe('例子：' + zh);
      expect(run('edge-list', PROJ).stdout).toContain('（' + zh + '）');
      expect(run('validate', PROJ).code).toBe(0);
    });
  });
});

/* ============================================================
 * ③ 改 / 清 / 幂等 / 非法值
 * ============================================================ */
describe('③ edge-set：改、清（删键）、幂等、非法值拒绝', () => {
  it('改类型：只改 kind，其余字段原样（id / label / dir 不动）', () => {
    reset();
    run('edge-add', PROJ, '--from', 'n-a', '--to', 'n-b', '--kind', 'support', '--label', '原说明');
    const r = run('edge-set', PROJ, 'e-n-a-n-b', '--kind', 'refute', '--json');
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const e = readDisk().graph.edges[0];
    expect(e.kind).toBe('refute');
    expect(e.id).toBe('e-n-a-n-b');
    expect(e.label).toBe('原说明');
    expect(e.dir).toBe('forward');
  });

  it('清类型：**删键**（不是写空串），label 不受影响', () => {
    reset();
    run('edge-add', PROJ, '--from', 'n-a', '--to', 'n-b', '--kind', 'relate', '--label', '留着');
    const r = run('edge-set', PROJ, 'e-n-a-n-b', '--clear-kind', '--json');
    expect(r.code).toBe(0);
    const e = readDisk().graph.edges[0];
    expect('kind' in e).toBe(false);
    expect(e.label).toBe('留着');
    expect(run('validate', PROJ).code).toBe(0);
  });

  it('幂等：同一值再设一次 ⇒ `changed:false`，盘上**逐字节不变**', () => {
    reset();
    run('edge-add', PROJ, '--from', 'n-a', '--to', 'n-b', '--kind', 'support');
    const h0 = sha();
    const r = run('edge-set', PROJ, 'e-n-a-n-b', '--kind', 'support', '--json');
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).changed).toBe(false);
    expect(sha()).toBe(h0);
  });

  it('非法 kind：拒（exit≠0）并点名合法取值，盘上一个字节没动', () => {
    reset();
    run('edge-add', PROJ, '--from', 'n-a', '--to', 'n-b');
    const h0 = sha();
    const r = run('edge-set', PROJ, 'e-n-a-n-b', '--kind', 'bogus');
    expect(r.code).not.toBe(0);
    expect(r.stdout + r.stderr).toMatch(/kind 非法/);
    expect(sha()).toBe(h0);
  });

  it('边不存在 / 没给任何字段 ⇒ 都拒绝（不静默成功）', () => {
    reset();
    run('edge-add', PROJ, '--from', 'n-a', '--to', 'n-b');
    expect(run('edge-set', PROJ, 'e-nope', '--kind', 'support').code).not.toBe(0);
    expect(run('edge-set', PROJ, 'e-n-a-n-b').code).not.toBe(0);
  });

  it('`edge-add --kind bogus` 同样拒绝（写入口与改入口同一份取值表）', () => {
    reset();
    const h0 = sha();
    const r = run('edge-add', PROJ, '--from', 'n-a', '--to', 'n-b', '--kind', 'bogus');
    expect(r.code).not.toBe(0);
    expect(r.stdout + r.stderr).toMatch(/kind 非法/);
    expect(sha()).toBe(h0);
  });
});
