/**
 * 卡 tmw85xfru：`task` 缺 op 时**不许静默退化成「列看板」**。
 *   ① 带写状态参数（reportState/note/taskId…）但没 op ⇒ **响亮报错**
 *   ② 完全没有写参数、也没 op ⇒ 才走 list（真要看列表）
 *   ③ op=report 正常 ⇒ 落盘 + 回执
 */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-op-'));
process.env.DSH_HOME = HOME;

let mod;
let exec;

function seed(tasks) {
  const dir = path.join(HOME, 'dsh-company');
  fs.mkdirSync(path.join(dir, 'teams'), { recursive: true });
  const team = {
    id: 'probe', name: '判定夹具',
    members: { 'dev-x': { title: '测试岗' }, assistant: { title: '助理' } },
    tasks, reports: [], relations: [], approvals: [], incidents: [], heartbeats: [], costs: [],
    inbox: [], handovers: [], notifications: [], config: {}, departments: [], kpis: [], openings: [],
    updatedAt: Date.now(),
  };
  fs.writeFileSync(path.join(dir, 'teams', 'probe.json'), JSON.stringify(team, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'teams.json'), JSON.stringify({ active: 'probe', teams: [{ id: 'probe', name: '判定夹具' }] }, null, 2), 'utf8');
}

function who() {
  const team = JSON.parse(fs.readFileSync(path.join(HOME, 'dsh-company', 'teams', 'probe.json'), 'utf8'));
  const sid = team.members.assistant && team.members.assistant.sessionId;
  return { agent: { session: { id: sid || 'assistant' } } };
}

function readCard(id) {
  const team = JSON.parse(fs.readFileSync(path.join(HOME, 'dsh-company', 'teams', 'probe.json'), 'utf8'));
  return team.tasks.find((x) => x.id === id);
}

beforeAll(async () => {
  mod = await import('D:/.user_skills/dsh-company/index.js');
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
    { id: 'tmwA', title: '甲', owner: 'dev-x', status: 'in_progress', acceptance: '有读数' },
  ]);
});

describe('task 缺 op：不许静默列看板', () => {
  it('O1 带 reportState 但没 op ⇒ 报错（且不落盘）', async () => {
    let err = null;
    try { await exec({ action: 'task', taskId: 'tmwA', reportState: 'progress', note: '产物 x ｜ 读数 1' }, who()); }
    catch (e) { err = e; }
    expect(err, '必须报错，不许返回看板列表').toBeTruthy();
    const msg = String(err.message || err);
    expect(msg).toContain('缺 op');
    expect(msg).toContain('没有落盘');
    expect(msg).toContain('op=report');
    /* 没落盘：卡的 report 仍是空的 */
    expect(readCard('tmwA').report).toBeUndefined();
  });

  it('O2 什么都没带也没 op ⇒ 仍然列看板（这是合法用法）', async () => {
    const out = await exec({ action: 'task' }, who());
    expect(String(out)).toMatch(/^- \[/m);
  });

  it('O3 op=report 正常 ⇒ 落盘 + 回执', async () => {
    const out = await exec({ action: 'task', op: 'report', taskId: 'tmwA', reportState: 'progress', note: '产物 .review/a.md ｜ 读数 3/3 ｜ 复现 node a.js' }, who());
    expect(String(out)).toContain('报告');
    const card = readCard('tmwA');
    expect(card.report.state).toBe('progress');
    expect(card.report.note).toContain('读数');
  });
});
