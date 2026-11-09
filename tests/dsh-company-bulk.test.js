/**
 * tests/dsh-company-bulk.test.js —— 【tmw4r4cqc】团队插件 `task op=bulk` 的纯函数判据
 *
 * 守五件事（卡里点名的四条 + 一条我自己加的）：
 *   A **空条件必须拒**（ids/owner/state 一个都不给 ⇒ 抛错，绝不满表命中）
 *   B **dry-run 不写盘**：对团队 json 做前后 sha256 比对，逐字节相同
 *   C **ids + owner 组合** = 与（同时满足），不是或
 *   D **失败不半写**：ids 里混一个不存在的 ⇒ 点名失败、其余照常、json 一致
 *   E 动作语义：close / setState / setOwner / priority 各改各的字段，且"本来就一样"不算改动
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-bulk-'));
process.env.DSH_HOME = HOME;                       // 插件按 DSH_HOME 定数据目录

let bulkTasks; let REPORT_STATES;
const TEAM_FILE = path.join(HOME, 'dsh-company', 'shared', 'default', 'team.json');

beforeAll(async () => {
  fs.mkdirSync(path.dirname(TEAM_FILE), { recursive: true });
  const mod = await import('D:/\\.user_skills/dsh-company/index.js');
  bulkTasks = mod.__taskInternals.bulkTasks;
  REPORT_STATES = mod.__taskInternals.REPORT_STATES;
});

afterAll(() => { try { fs.rmSync(HOME, { recursive: true, force: true }); } catch (e) { /* 忽略 */ } });

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function seed() {
  const team = {
    tasks: [
      { id: 't1', owner: 'dev-a', status: 'in_progress', report: { state: 'progress' }, priority: 'normal' },
      { id: 't2', owner: 'dev-a', status: 'in_progress', report: { state: 'ready' }, priority: 'normal' },
      { id: 't3', owner: 'dev-b', status: 'completed', report: { state: 'ready' }, priority: 'high' }
    ]
  };
  fs.writeFileSync(TEAM_FILE, JSON.stringify(team, null, 2));
  return team;
}

describe('A 空条件必须拒', () => {
  it('A1 三者都不给 ⇒ 抛错，且报文点明"会命中全表"', () => {
    const team = seed();
    expect(() => bulkTasks(team, { close: true }, 'assistant')).toThrow(/至少一个筛选条件/);
    expect(team.tasks.map((t) => t.status)).toEqual(['in_progress', 'in_progress', 'completed']); // 一个都没动
  });
  it('A2 有选择器但没动作 ⇒ 也拒（避免"白跑一趟以为改了"）', () => {
    expect(() => bulkTasks(seed(), { owner: 'dev-a' }, 'assistant')).toThrow(/没给动作/);
  });
});

describe('B dry-run 不写盘', () => {
  it('B1 不给 apply ⇒ 命中 2 张、changed=0、团队 json sha256 前后相同', () => {
    const team = seed();
    const before = sha(TEAM_FILE);
    const r = bulkTasks(team, { owner: 'dev-a', close: true }, 'assistant');
    expect(r.apply).toBe(false);
    expect(r.matched).toBe(2);
    expect(r.changed).toBe(0);
    expect(r.rows.map((x) => x.id)).toEqual(['t1', 't2']);
    expect(r.rows[0].after.status).toBe('completed');
    expect(sha(TEAM_FILE)).toBe(before);          // 真的没写
  });
});

describe('C ids + owner 组合', () => {
  it('C1 ids=t1,t2 且 owner=dev-b ⇒ 只命中 t3 里属于 dev-b 的那个（这里 0 张）', () => {
    const r = bulkTasks(seed(), { ids: 't1,t2', owner: 'dev-b', close: true }, 'assistant');
    expect(r.matched).toBe(0);
    expect(r.filter).toContain('ids=t1,t2');
    expect(r.filter).toContain('owner=@dev-b');
  });
  it('C2 ids=t1,t3 且 owner=dev-b ⇒ 命中 1 张（t3），证明是"与"不是"或"', () => {
    const r = bulkTasks(seed(), { ids: ['t1', 't3'], owner: 'dev-b', close: true }, 'assistant');
    expect(r.rows.map((x) => x.id)).toEqual(['t3']);
  });
  it('C3 state 选择器既能匹配六态也能匹配 status', () => {
    expect(bulkTasks(seed(), { state: 'ready', priority: 'low' }, 'assistant').rows.map((x) => x.id)).toEqual(['t2', 't3']);
    expect(bulkTasks(seed(), { state: 'in_progress', priority: 'low' }, 'assistant').rows.map((x) => x.id)).toEqual(['t1', 't2']);
  });
});

describe('D 失败不半写', () => {
  it('D1 ids 里混一个不存在的 ⇒ 点名失败，其余照常，json 与"只改存在的那些"一致', () => {
    const team = seed();
    const r = bulkTasks(team, { ids: 't1,t404', close: true, apply: true }, 'assistant');
    expect(r.failed.map((x) => x.id)).toEqual(['t404']);
    expect(r.changed).toBe(1);
    expect(team.tasks.find((t) => t.id === 't1').status).toBe('completed');
    expect(team.tasks.find((t) => t.id === 't2').status).toBe('in_progress');  // 没被误改
    expect(r.failed[0].why).toContain('不存在');
  });
});

describe('E 动作语义', () => {
  it('E1 setState / setOwner / priority 各改各的字段', () => {
    const team = seed();
    const r = bulkTasks(team, { ids: 't1', setState: 'waiting', setOwner: 'dev-c', priority: 'high', apply: true }, 'assistant');
    const t = team.tasks.find((x) => x.id === 't1');
    expect(t.report.state).toBe('waiting');
    expect(t.owner).toBe('dev-c');
    expect(t.priority).toBe('high');
    expect(r.changed).toBe(1);
  });
  it('E2 "本来就是这样"不算改动（changed=0，回执不谎报）', () => {
    const team = seed();
    const r = bulkTasks(team, { ids: 't3', close: true, apply: true }, 'assistant');  // t3 已经是 completed
    expect(r.matched).toBe(1);
    expect(r.changed).toBe(0);
  });
  it('E3 非法 setState 当场拒（不猜）', () => {
    expect(() => bulkTasks(seed(), { ids: 't1', setState: 'done' }, 'assistant')).toThrow(/setState 必须是/);
  });
});
