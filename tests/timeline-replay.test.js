/* ============================================================
 * tests/timeline-replay.test.js —— 时间轴回放的**计数口径**（卡 tmw7gaxze）
 * ------------------------------------------------------------
 * 守四件事：
 *   ① 解析：坏行计数、rev 升序、字段归一；
 *   ② 窗口：起止 rev / 时间 / 条数 —— 窗口外**如实拒绝**（`rolled-off`），不许夹到边缘充数；
 *   ③ 累计：`seenNodes` 单调不减、`firstSeen` 只统计"正好落在该 rev"的首次出现、`touched` 计路径次数；
 *   ④ 口径声明：本模块**不假装**能重建树（源码里不许出现 snapshot/serialize 这类"重建"字眼）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R = require('../src/timeline-replay.js');

const line = (o) => JSON.stringify(o);
const LOG = [
  line({ rev: 10, at: '2026-11-01T00:00:00Z', writer: 'cli:add', created: false, changed: ['node:a', 'children:a'] }),
  line({ rev: 11, at: '2026-11-01T00:10:00Z', writer: 'cli:add', created: false, changed: ['node:b', 'children:b'] }),
  line({ rev: 12, at: '2026-11-01T00:20:00Z', writer: 'cli:edit', created: false, changed: ['node:a'] }),
  line({ rev: 13, at: '2026-11-01T00:30:00Z', writer: 'cli:delete', created: false, changed: ['children:b'] })
].join('\n');

describe('timeline-replay：解析与窗口', () => {
  it('① 解析：4 条、0 坏行、rev 升序', () => {
    const p = R.parse(LOG);
    expect(p.entries.map((e) => e.rev)).toEqual([10, 11, 12, 13]);
    expect(p.bad).toBe(0);
  });

  it('①b 坏行被计数（不静默丢）', () => {
    const p = R.parse(LOG + '\n{坏行}\n');
    expect(p.entries.length).toBe(4);
    expect(p.bad).toBe(1);
  });

  it('② 窗口：起止与条数', () => {
    const w = R.windowOf(R.parse(LOG).entries);
    expect(w).toMatchObject({ from: 10, to: 13, count: 4 });
    expect(w.atFrom).toBe('2026-11-01T00:00:00Z');
  });

  it('②b 窗口外的点**如实拒绝**（rolled-off），不夹到边缘', () => {
    const p = R.pointAt(R.parse(LOG).entries, 3);
    expect(p.ok).toBe(false);
    expect(p.reason).toBe(R.ROLLED_OFF);
  });
});

describe('timeline-replay：累计读数', () => {
  const entries = R.parse(LOG).entries;

  it('③ 累计出现节点数单调不减', () => {
    const seq = [10, 11, 12, 13].map((rev) => R.pointAt(entries, rev).seenNodes);
    expect(seq).toEqual([1, 2, 2, 2]);
    for (let i = 1; i < seq.length; i++) expect(seq[i]).toBeGreaterThanOrEqual(seq[i - 1]);
  });

  it('③b 删除**看不见**（这是计数口径的已知边界，不是 bug）', () => {
    /* rev 13 删了 b（只改父的 children: 路径）⇒ seenNodes 仍是 2，不会减到 1 */
    expect(R.pointAt(entries, 13).seenNodes).toBe(2);
  });

  it('③c firstSeen 只算"正好落在该 rev"的首次出现；touched 计路径次数', () => {
    expect(R.pointAt(entries, 10).firstSeen).toBe(1);
    expect(R.pointAt(entries, 11).firstSeen).toBe(1);
    expect(R.pointAt(entries, 12).firstSeen).toBe(0);
    expect(R.pointAt(entries, 12).touched).toBe(5);
  });

  it('③d 按 writer 分档', () => {
    const p = R.pointAt(entries, 13);
    expect(p.byWriter).toEqual({ 'cli:add': 2, 'cli:edit': 1, 'cli:delete': 1 });
  });

  it('③e pointsOf 取在窗口内、首尾正好是起止', () => {
    const pts = R.pointsOf(entries, 3);
    expect(pts[0]).toBe(10);
    expect(pts[pts.length - 1]).toBe(13);
    pts.forEach((r) => expect(R.pointAt(entries, r).ok).toBe(true));
  });
});

describe('timeline-replay：口径不许冒充重建', () => {
  it('④ 源码里不出现"重建快照"的实现（只做计数）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'timeline-replay.js'), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '');   // 去掉块注释，只看代码
    expect(code).not.toMatch(/snapshot|serializeTree|reconstruct|rebuild/);
  });
});
