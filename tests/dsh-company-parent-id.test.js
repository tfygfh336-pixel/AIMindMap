/**
 * 卡 tmwca09il：把 QA 撞到的两个 bug 钉成判据（parentId 丢字段 / list 不过滤）+ 环检测。
 * 跑的是**真插件**（动态 import + 假 ctx + 临时 DSH_HOME），不碰真团队数据。
 */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-parent-test-'));
process.env.DSH_HOME = HOME;

let exec;
const WHO = { agent: { session: { id: 's-a' } } };

function seed(tasks) {
  const dir = path.join(HOME, 'dsh-company');
  fs.mkdirSync(path.join(dir, 'teams'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'teams', 'probe.json'), JSON.stringify({
    id: 'probe', name: '夹具',
    members: { 'dev-x': { title: '测试岗' }, assistant: { title: '助理', sessionId: 's-a' } },
    tasks, reports: [], relations: [], approvals: [], incidents: [], heartbeats: [], costs: [],
    inbox: [], handovers: [], notifications: [], config: {}, departments: [], kpis: [], openings: [], updatedAt: Date.now(),
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'teams.json'), JSON.stringify({ active: 'probe', teams: [{ id: 'probe', name: '夹具' }] }), 'utf8');
}

const cards = () => JSON.parse(fs.readFileSync(path.join(HOME, 'dsh-company', 'teams', 'probe.json'), 'utf8')).tasks;

beforeAll(async () => {
  const mod = await import('D:/.user_skills/dsh-company/index.js');
  let tool = null;
  mod.apply({
    tools: { register: (t) => { tool = t; return () => {}; } },
    effect: (fn) => { try { fn(); } catch (e) { /* ignore */ } },
    logger: { info() {}, warn() {}, error() {} },
    webServer: { register() {} }, agents: { get: () => null },
    workspaceRegistry: {}, agentPresets: {}, on() {}, emit() {}, plugin() {}, inject() {},
  });
  exec = tool.execute || tool.handler || tool.run;
});

beforeEach(() => {
  seed([
    { id: 'tmwp1', title: '父1', owner: 'dev-x', status: 'in_progress' },
    { id: 'tmwp2', title: '父2', owner: 'dev-x', status: 'in_progress' },
  ]);
});

describe('bug①：task add 必须持久化 parentId', () => {
  it('A1 传 parentId ⇒ 落盘里有这个字段', async () => {
    await exec({ action: 'task', op: 'add', title: '孩子', parentId: 'tmwp1' }, WHO);
    const child = cards().find((t) => t.title === '孩子');
    expect(child, '应当真的建出卡').toBeTruthy();
    expect(child.parentId, 'parentId 不许被丢').toBe('tmwp1');
  });

  it('A2 父卡不存在 ⇒ 响亮拒绝，且不落盘', async () => {
    let err = null;
    try { await exec({ action: 'task', op: 'add', title: '孤儿', parentId: 'tmwNOPE' }, WHO); } catch (e) { err = e; }
    expect(err, '必须报错而不是静默丢字段').toBeTruthy();
    expect(String(err.message || err)).toContain('父卡 tmwNOPE 不存在');
    expect(cards().some((t) => t.title === '孤儿'), '被拒就不该留下卡').toBe(false);
  });
});

describe('bug②：task list 的 parentId 过滤', () => {
  it('L1 只返回该父的直接子卡；全量对照更多', async () => {
    await exec({ action: 'task', op: 'add', title: '孩子A', parentId: 'tmwp1' }, WHO);
    await exec({ action: 'task', op: 'add', title: '孩子B', parentId: 'tmwp1' }, WHO);
    await exec({ action: 'task', op: 'add', title: '孩子C', parentId: 'tmwp2' }, WHO);
    const only = String(await exec({ action: 'task', op: 'list', parentId: 'tmwp1' }, WHO));
    const rows = only.split('\n').filter((l) => l.trim().startsWith('-'));
    expect(rows.length, '应恰好 2 条（孩子A/孩子B）').toBe(2);
    expect(only).toContain('孩子A');
    expect(only).toContain('孩子B');
    expect(only, '别的父卡的孩子不许混进来').not.toContain('孩子C');
    const all = String(await exec({ action: 'task', op: 'list' }, WHO)).split('\n').filter((l) => l.trim().startsWith('-'));
    expect(all.length).toBe(5);
  });

  it('L2 parentId 指向不存在的卡 ⇒ 报错点名（不是空列表）', async () => {
    let err = null;
    try { await exec({ action: 'task', op: 'list', parentId: 'tmwNOPE' }, WHO); } catch (e) { err = e; }
    expect(err).toBeTruthy();
    expect(String(err.message || err)).toContain('parentId tmwNOPE 不存在');
  });
});

describe('bug③的可操作出口：task op=update parentId（换父 / 摘根 / 环检测）', () => {
  it('U1 换父会写盘', async () => {
    await exec({ action: 'task', op: 'add', title: '孩子', parentId: 'tmwp1' }, WHO);
    const id = cards().find((t) => t.title === '孩子').id;
    await exec({ action: 'task', op: 'update', taskId: id, parentId: 'tmwp2' }, WHO);
    expect(cards().find((t) => t.id === id).parentId).toBe('tmwp2');
  });

  it('U2 环会被拒（A→B→A）', async () => {
    await exec({ action: 'task', op: 'add', title: '孩子', parentId: 'tmwp1' }, WHO);
    const id = cards().find((t) => t.title === '孩子').id;
    let err = null;
    try { await exec({ action: 'task', op: 'update', taskId: 'tmwp1', parentId: id }, WHO); } catch (e) { err = e; }
    expect(err, '成环必须拒').toBeTruthy();
    expect(String(err.message || err)).toContain('会成环');
  });

  it('U3 parentId 传空 ⇒ 摘成根卡（字段被删掉）', async () => {
    await exec({ action: 'task', op: 'add', title: '孩子', parentId: 'tmwp1' }, WHO);
    const id = cards().find((t) => t.title === '孩子').id;
    await exec({ action: 'task', op: 'update', taskId: id, parentId: '' }, WHO);
    expect(cards().find((t) => t.id === id).parentId).toBeUndefined();
  });
});
