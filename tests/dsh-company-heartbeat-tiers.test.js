/**
 * tests/dsh-company-heartbeat-tiers.test.js —— 【tmw513hof】自动推进四档文案的判据
 *
 * 给**固定输入**（合成 team + 固定"现在"）断言输出关键字，四档各一条：
 *   continue      ⇒ 含 "继续做第 1 条" 与 "读数"
 *   nag-report    ⇒ 含 "该交报告"
 *   start-pending ⇒ 含 "start 你名下那张" 与卡号
 *   idle          ⇒ 含 "名下已空"
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-hb-'));
process.env.DSH_HOME = HOME;

let hb;
beforeAll(async () => {
  const mod = await import('D:/.user_skills/dsh-company/index.js');
  hb = mod.__heartbeatInternals;
});

const NOW = Date.now();   // 必须用真实"现在"：heartbeatPromptText 内部用的是 Date.now()
const m = { title: '测试岗' };

describe('自动推进四档文案', () => {
  it('continue：有在办、报告新鲜 ⇒ 继续做第 1 条 + 交读数', () => {
    const tasks = [{ id: 't1', title: '甲', owner: 'x', status: 'in_progress', report: { state: 'progress', at: NOW - 60_000 } }];
    const out = hb.heartbeatPromptText('x', m, tasks);
    expect(hb.heartbeatTierOf('x', m, tasks, NOW).tier).toBe('continue');
    expect(out).toContain('继续做第 1 条');
    expect(out).toContain('读数');
  });

  it('nag-report：有在办但报告超时 ⇒ 催报告', () => {
    const tasks = [{ id: 't2', title: '乙', owner: 'x', status: 'in_progress', report: { state: 'progress', at: NOW - 2 * 3600_000 } }];
    const out = hb.heartbeatPromptText('x', m, tasks);
    expect(hb.heartbeatTierOf('x', m, tasks, NOW).tier).toBe('nag-report');
    expect(out).toContain('该交报告');
  });

  it('start-pending：无在办、有排队 ⇒ start 你名下那张（并点名卡号）', () => {
    const tasks = [{ id: 't3', title: '丙', owner: 'x', status: 'pending' }];
    const out = hb.heartbeatPromptText('x', m, tasks);
    expect(hb.heartbeatTierOf('x', m, tasks, NOW).tier).toBe('start-pending');
    expect(out).toContain('start 你名下那张');
    expect(out).toContain('t3');
  });

  it('idle：全空 ⇒ 回报名下已空', () => {
    const out = hb.heartbeatPromptText('x', m, []);
    expect(hb.heartbeatTierOf('x', m, [], NOW).tier).toBe('idle');
    expect(out).toContain('名下已空');
  });
});

describe('engine 报告（可观测）原文', () => {
  it('E1 给固定 state ⇒ 含"上次唤醒"、"各岗位唤醒次数"、"最近跳过"、"最近档位命中"', () => {
    const state = {
      startedAt: Date.now() - 5000, ticks: 205, autoSent: 24, autoMissed: 0,
      lastWakeAt: Date.now() - 60000,
      wakeCounts: { 'dev-data': 3, 'docs': 1 },
      lastSkip: { 'dev-inline': { at: Date.now() - 30000, why: 'running' } },
      tiers: { 'dev-data': 'continue' },
    };
    const team = { members: { 'dev-data': { schedule: { intervalSec: 600, lastRunAt: Date.now() - 1000 }, sessionId: 's1' } } };
    const out = hb.heartbeatEngineReport(state, team, true).join('\n');
    expect(out).toContain('自动推进：上次唤醒');
    expect(out).toContain('各岗位唤醒次数：@dev-data=3');
    expect(out).toContain('最近跳过：@dev-inline（running');
    expect(out).toContain('最近档位命中：@dev-data=continue');
    expect(out).toContain('节流口径 600s 全局 / 300s 同岗位');
  });
});
