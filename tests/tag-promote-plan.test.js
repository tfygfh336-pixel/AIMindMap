/**
 * tests/tag-promote-plan.test.js —— 【tmw4mnl98】正文 `#词` 收编成标签的**计划**（只出计划、不写盘）
 *
 * 守四件事：
 *   A **scope 必须显式二选一**：不给就给拒绝报文（"先不默认开"是硬要求，不是一句注释）；
 *   B `--only-vocab` 只收**词表内**的词；`--any` 连词表外的收（含代码噪声）—— 两条 scope 各证一次；
 *   C **一个字节都不写**：跑前跑后 sha256 相同（写的那一步等口径定了再做，本件没有 `--apply`）；
 *   D 计划里的数字自洽：`wouldAddTags` == 逐词 `nodesCount` 之和；`wouldTouchNodes` ≤ `wouldAddTags`（同节点可多个词）。
 */
import { describe, it, expect, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-promote-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;

const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');

if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) {
  throw new Error('项目根重定向未生效：PROJECTS_DIR=' + core.PROJECTS_DIR + ' 期望=' + SANDBOX);
}
afterAll(() => { try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) { /* 忽略 */ } });

function run(argv) {
  const r = invokeSync(argv);
  return { code: r.code, out: String(r.stdout || '') + String(r.stderr || '') };
}
const json = (r) => { try { return JSON.parse(r.out); } catch (e) { return null; } };
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const P = 'pp-a';
function seed() {
  fs.rmSync(path.join(SANDBOX, P), { recursive: true, force: true });
  expect(run(['init', P, '--title', 'A']).code).toBe(0);
  /* 一个正文里写了**词表内**的词（无线安全 在 docs/TAGS.md §4 里） */
  expect(run(['add', P, 'root', '--id', 'v1', '--topic', '词表内的词']).code).toBe(0);
  expect(run(['edit', P, 'v1', '--detail-md', '这条笔记讲 #无线安全 的三道坎']).code).toBe(0);
  /* 一个正文里是**代码噪声**（#include / #define） */
  expect(run(['add', P, 'root', '--id', 'c1', '--topic', '代码噪声']).code).toBe(0);
  expect(run(['edit', P, 'c1', '--detail-md', '#include <stdio.h>\n#define MAX 10']).code).toBe(0);
}
seed();

describe('A scope 必须显式二选一（先不默认开）', () => {
  it('A1 口径已拍板：不给 scope ⇒ **默认 only-vocab**（不再要求二选一，也不再默认关）', () => {
    const r = run(['tags', P, '--promote-plan', '--json']);
    expect(r.code).toBe(0);
    const j = json(r);
    expect(j.promotePlan.scope).toBe('only-vocab');
  });

  it('A2 两个 scope 同时给 ⇒ 同样拒绝（不能两个都要）', () => {
    const r = run(['tags', P, '--promote-plan', '--only-vocab', '--any']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('不能同时给');
    expect(r.out).toContain('--only-vocab');
  });

  it('A4 词表外的 #词 ⇒ **不建标签**，但计划里给一句「这不在词表里」的提示', () => {
    const j = json(run(['tags', P, '--promote-plan', '--json']));
    const words = j.promotePlan.plan.map((p) => p.word);
    expect(words).not.toContain('include');            // 不建标签
    const hint = (j.promotePlan.notInVocab || []).filter((h) => h.word === 'include')[0];
    expect(hint).toBeTruthy();                          // 但要有提示
    expect(hint.message).toContain('不在词表里');
    expect(hint.message).toContain('不自动建标签');
  });

  it('A3 `--promote-plan=1` 形态 ⇒ 拒绝（纯布尔开关的老口径）', () => {
    const r = run(['tags', P, '--promote-plan=1', '--only-vocab']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('纯布尔');
  });
});

describe('B 两条 scope 各走各的', () => {
  it('B1 `--only-vocab`：只收词表内的词（`无线安全` 进来，`include` 不进来）', () => {
    const r = json(run(['tags', P, '--promote-plan', '--only-vocab', '--json']));
    expect(r).toBeTruthy();
    expect(r.promotePlan.scope).toBe('only-vocab');
    const words = r.promotePlan.plan.map((p) => p.word);
    expect(words).toContain('无线安全');
    expect(words).not.toContain('include');
    expect(words).not.toContain('define');
  });

  it('B2 `--any`：词表外的也收（`include` / `define` 都在清单里）', () => {
    const r = json(run(['tags', P, '--promote-plan', '--any', '--json']));
    expect(r.promotePlan.scope).toBe('any');
    const words = r.promotePlan.plan.map((p) => p.word);
    expect(words).toContain('include');
    expect(words).toContain('define');
    expect(words).toContain('无线安全');
  });

  it('B3 计划里的数字自洽：wouldAddTags == Σ nodesCount；wouldTouchNodes ≤ wouldAddTags', () => {
    const r = json(run(['tags', P, '--promote-plan', '--any', '--json']));
    const p = r.promotePlan;
    const sum = p.plan.reduce((n, x) => n + x.nodesCount, 0);
    expect(sum).toBe(p.wouldAddTags);
    expect(p.wouldTouchNodes).toBeLessThanOrEqual(p.wouldAddTags);
    expect(p.wouldTouchNodes).toBeGreaterThan(0);
  });
});

describe('C 只出计划，一个字节都不写', () => {
  it('C1 两条 scope 各跑一次，项目文件 sha256 前后相同', () => {
    const file = path.join(SANDBOX, P, P + '.json');
    const before = sha(file);
    expect(run(['tags', P, '--promote-plan', '--only-vocab']).code).toBe(0);
    expect(run(['tags', P, '--promote-plan', '--any']).code).toBe(0);
    expect(run(['tags', P, '--promote-plan', '--any', '--json']).code).toBe(0);
    expect(sha(file)).toBe(before);
    /* 也确认没有任何节点真的多出标签 */
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const walk = (n, fn) => { fn(n); (n.children || []).forEach((c) => walk(c, fn)); };
    const tagged = [];
    walk(data.data, (n) => { if (Array.isArray(n.tags) && n.tags.length) tagged.push(n.id); });
    expect(tagged).toEqual([]);
  });

  it('C2 `tags` 仍是只读命令（不在 WRITE_COMMANDS / DRY_RUN_COMMANDS）', () => {
    expect(core.WRITE_COMMANDS).not.toContain('tags');
    expect(core.DRY_RUN_COMMANDS).not.toContain('tags');
  });
});

describe('D help 与文本档', () => {
  it('D1 `tags --help` 打得出 `--promote-plan` / `--only-vocab` / `--any`', () => {
    const r = run(['tags', '--help']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('--promote-plan');
    expect(r.out).toContain('--only-vocab');
    expect(r.out).toContain('--any');
  });

  it('D2 文本档明说"一个字节都没写"与"没有 --apply"', () => {
    const r = run(['tags', P, '--promote-plan', '--any']);
    expect(r.out).toContain('一个字节都没写');
    expect(r.out).toContain('没有 --apply');
  });
});
