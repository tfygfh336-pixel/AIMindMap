/**
 * 卡 tmw5btgb7 ④：三行反例 —— op=done 不再替人写证据。
 *
 * 用真插件（不是复制粘贴的判定），走它自己注册的 tool handler：
 * 假 ctx 捕获 `tools.register` 拿到的定义，再按真实参数调用 execute。
 * 团队数据落在临时 DSH_HOME（不碰真团队）。
 */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-done-'));
process.env.DSH_HOME = HOME;

let mod;

/** 造一个最小团队文件，返回 team 路径 */
function seedTeam(tasks) {
  const dir = path.join(HOME, 'dsh-company');
  fs.mkdirSync(path.join(dir, 'teams'), { recursive: true });
  const team = {
    id: 'probe', name: '判定夹具',
    members: { 'dev-x': { title: '测试岗' }, 'assistant': { title: '助理' } },
    tasks, reports: [], relations: [], approvals: [], incidents: [], heartbeats: [], costs: [],
    inbox: [], handovers: [], notifications: [], config: { activeTeamId: 'probe' },
    departments: [], kpis: [], openings: [], updatedAt: Date.now(),
  };
  fs.writeFileSync(path.join(dir, 'teams', 'probe.json'), JSON.stringify(team, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'teams.json'), JSON.stringify({ active: 'probe', teams: [{ id: 'probe', name: '判定夹具' }] }, null, 2), 'utf8');
  return team;
}

/** 取出 team 工具的执行函数 */
function grabExec() {
  let tool = null;
  const ctx = {
    tools: { register: (t) => { tool = t; return () => {}; } },
    effect: (fn) => { try { fn(); } catch (e) { /* ignore */ } },
    logger: { info() {}, warn() {}, error() {} },
    webServer: { register() {} },
    agents: { get: () => null },
    workspaceRegistry: {}, agentPresets: {},
    on() {}, emit() {}, plugin() {}, inject() {},
  };
  mod.apply(ctx);
  if (!tool) throw new Error('没拿到 team 工具定义');
  return tool;
}

beforeEach(() => {
  seedTeam([
    { id: 'tmwempty01', title: '空 note 卡', owner: 'dev-x', status: 'in_progress', acceptance: '有读数' },
    { id: 'tmwbland02', title: '只写完成', owner: 'dev-x', status: 'in_progress', report: { state: 'progress', note: '完成', at: Date.now() - 1000 } },
    { id: 'tmwreal03', title: '带真 note', owner: 'dev-x', status: 'in_progress', report: { state: 'ready', note: '产物 .review/x/README.md ｜ 读数 12/12 ｜ 复现 node scripts/x.js', at: Date.now() - 1000 } },
    { id: 'tmwnote04', title: 'done 时显式给 note', owner: 'dev-x', status: 'in_progress' },
  ]);
});

beforeAll(async () => {
  mod = await import('D:/.user_skills/dsh-company/index.js');
});

describe('op=done 不再替人写证据', () => {
  it('反例①：没有 note ⇒ 拒收，并给可执行下一步', async () => {
    const tool = grabExec();
    const call = tool.execute || tool.handler || tool.run;
    let err = null;
    try {
      await call({ action: 'task', op: 'done', taskId: 'tmwempty01' });
    } catch (e) { err = e; }
    expect(err, '空 note 的卡必须被拒').toBeTruthy();
    const msg = String(err && (err.message || err));
    expect(msg).toContain('拒收');
    expect(msg).toContain('op=report');
  });

  it('反例②：只写「完成」⇒ 仍算空，拒收', async () => {
    const tool = grabExec();
    const call = tool.execute || tool.handler || tool.run;
    let err = null;
    try {
      await call({ action: 'task', op: 'done', taskId: 'tmwbland02' });
    } catch (e) { err = e; }
    expect(err, '「完成」这种话术必须被拒').toBeTruthy();
    expect(String(err.message || err)).toContain('拒收');
  });

  it('正例：带真 note（产物 + 读数 + 复现）⇒ 通过', async () => {
    const tool = grabExec();
    const call = tool.execute || tool.handler || tool.run;
    await call({ action: 'task', op: 'done', taskId: 'tmwreal03' });
    const team = JSON.parse(fs.readFileSync(path.join(HOME, 'dsh-company', 'teams', 'probe.json'), 'utf8'));
    const t = team.tasks.find((x) => x.id === 'tmwreal03');
    expect(t.status).toBe('completed');
    expect(t.report.note).toContain('产物');
  });

  it('正例：done 时显式传 note ⇒ 通过且 note 被记下', async () => {
    const tool = grabExec();
    const call = tool.execute || tool.handler || tool.run;
    await call({ action: 'task', op: 'done', taskId: 'tmwnote04', note: '产物 .review/y.md ｜ 读数 exit 0 ｜ 复现 node scripts/y.js' });
    const team = JSON.parse(fs.readFileSync(path.join(HOME, 'dsh-company', 'teams', 'probe.json'), 'utf8'));
    const t = team.tasks.find((x) => x.id === 'tmwnote04');
    expect(t.status).toBe('completed');
    expect(t.report.note).toContain('读数');
  });
});
