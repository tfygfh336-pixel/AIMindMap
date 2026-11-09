/* ============================================================
 * tests/p1-seams-demo.test.js —— 「人定接缝」端到端的回归判据（卡 tmw503qph #2 / M5）
 * ------------------------------------------------------------
 * 跑的是 `scripts/p1-seams-demo.js --json`（沙箱副本，真实 projects/ 零改动），守四条：
 *   ① 候选算得出来，且 **written = false**（预演不写盘）；
 *   ② 落盘条数 == 勾中条数（跑的是它打印出来的 link 命令，不是脚本自己编的边）；
 *   ③ 重排后**跨书显式边变多**（接缝真的进了图）；
 *   ④ **未解析 0**（没有一条落空）。
 * 为什么值得当回归：③ 是"接缝到底有没有用"的唯一可复算判据 —— 只落 i 类（规范→实现）时
 * 跨书边也涨但**段数不变**（书序本就满足），勾上 c 类才真的搬步序；这里钉住"跨书边必须涨"这一半，
 * 段数变化在 demo 的读数里人读。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');

function runDemo() {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'p1-seams-demo.js'), '--json'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300000 });
  const out = String(r.stdout || '');
  const i = out.indexOf('{');
  expect(i).toBeGreaterThanOrEqual(0);
  return JSON.parse(out.slice(i));
}

describe('学习链路·人定接缝：端到端回归（沙箱副本）', () => {
  it('候选只预演 / 落盘条数对得上 / 跨书边真的变多 / 未解析 0', () => {
    const r = runDemo();
    expect(r.ok).toBe(true);
    expect(r.written).toBe(false);                       // ① 预演不写盘
    expect(r.picked).toBeGreaterThan(0);
    expect(r.landed).toBe(r.picked);                     // ② 勾几条落几条
    expect(r.after.cross).toBeGreaterThan(r.before.cross);  // ③ 接缝真的进了图
    expect(r.unresolved).toBe(0);                        // ④ 没有落空的接缝
    expect(r.after.steps).toBe(r.before.steps);          // 步数不变（只是顺序变了）
  });
});
