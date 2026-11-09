/**
 * 卡 tmw5c23kh ⑤：告警风暴的**两向判别力**。
 *   反例 A：一张真 2 小时没有任何产出的在办卡 ⇒ **必须报**
 *   反例 B：30 分钟会话静默、但期间交了 report 的卡 ⇒ **不许报**
 *   闸门：同一批卡同一原因 24h 只报一次，且**跨重启**记得（落盘）
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-stall-'));
process.env.DSH_HOME = HOME;

let mod;
beforeAll(async () => {
  mod = await import('D:/.user_skills/dsh-company/index.js');
});

const internals = () => mod.__stallInternals;
const NOW = Date.now();
const H = 3600_000;

describe('停滞判据：看产出，不看会话静默', () => {
  it('A 真 2 小时没有任何产出 ⇒ 必须判停滞', () => {
    const card = { id: 'a', status: 'in_progress', owner: 'x', report: { state: 'progress', at: NOW - 2 * H }, createdAt: NOW - 5 * H };
    expect(internals().isTaskStalled(card, NOW, 30 * 60_000)).toBe(true);
  });

  it('B 会话静默 30 分钟但期间交了 report ⇒ 不许判停滞', () => {
    const card = { id: 'b', status: 'in_progress', owner: 'x', report: { state: 'progress', at: NOW - 5 * 60_000 }, createdAt: NOW - 5 * H };
    expect(internals().isTaskStalled(card, NOW, 30 * 60_000)).toBe(false);
  });

  it('C ready / waiting / blocked 一律不算停滞（在等验收，不是空转）', () => {
    for (const state of ['ready', 'waiting', 'blocked']) {
      const card = { id: 'c', status: 'in_progress', owner: 'x', report: { state, at: NOW - 3 * H }, createdAt: NOW - 5 * H };
      expect(internals().isTaskStalled(card, NOW, 30 * 60_000)).toBe(false);
    }
  });

  it('D 没有 report 的卡不算停滞（由心跳温柔引导，不判死）', () => {
    const card = { id: 'd', status: 'in_progress', owner: 'x', createdAt: NOW - 9 * H };
    expect(internals().isTaskStalled(card, NOW, 30 * 60_000)).toBe(false);
  });
});

describe('催收闸门：同一批卡 24h 只报一次，且跨重启有效', () => {
  it('E 首次允许报；同一 key 立刻再问 ⇒ 拒绝；24h 后 ⇒ 又允许', () => {
    const state = {};
    const key = 'dev-x|stall|tmw1,tmw2';
    expect(internals().nagAllowed(state, key, NOW, 24 * H)).toBe(true);
    internals().markNagged(state, key, NOW);
    expect(internals().nagAllowed(state, key, NOW + 60_000, 24 * H)).toBe(false);
    expect(internals().nagAllowed(state, key, NOW + 23 * H, 24 * H)).toBe(false);
    expect(internals().nagAllowed(state, key, NOW + 25 * H, 24 * H)).toBe(true);
  });

  it('F 落盘后“重启”（重新读文件）仍然记得', () => {
    const file = path.join(HOME, 'dsh-company', 'stall-nag.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const key = 'dev-y|stall|tmw9';
    fs.writeFileSync(file, JSON.stringify({ [key]: NOW }), 'utf8');
    const reloaded = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(internals().nagAllowed(reloaded, key, NOW + 3600_000, 24 * H)).toBe(false);
  });

  it('G 不同卡/不同原因互相不挡', () => {
    const state = {};
    internals().markNagged(state, 'dev-x|stall|tmw1', NOW);
    expect(internals().nagAllowed(state, 'dev-x|stall|tmw2', NOW, 24 * H)).toBe(true);
    expect(internals().nagAllowed(state, 'dev-y|stall|tmw1', NOW, 24 * H)).toBe(true);
  });
});
