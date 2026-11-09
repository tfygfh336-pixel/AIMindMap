/* ============================================================
 * tests/path-arg.test.js —— 【T-091】"项目名或 JSON 文件路径"这句承诺的**长期回归判据**
 * ------------------------------------------------------------
 * 为什么要有：`scripts/mcp-server.js` 里"项目名或 JSON 文件路径"手抄了几十处，且是**对外的承诺**；
 *   一旦某条命令绕过唯一入口（自己 `store.read(name)`），承诺就落空而没人发现 ——
 *   实测抓到过的就是 `health`（它用自己的 `dataOf`）。
 *
 * 三条判据（都不 spawn 子进程：走进程内 `invokeSync`，沙箱夹具，不依赖 `projects/comnet`）：
 *   ① **描述承诺 ⊆ 实测行为**：扫 `registry` 里**所有** usage 声明 `<项目>` 的命令，
 *      逐条用"**存在的 `.json` 路径**"实参跑一遍 ⇒ **没有一条**报"非法项目名"（违者逐条点名）。
 *   ② `read <路径>` 与 `read <项目名>` 的 `--json` 输出**逐字节相同**。
 *   ③ 写命令给路径 ⇒ **必须被拒**（且盘上文件零改动）——路径只服务只读命令。
 *
 * 沙箱：`AI_MINDMAP_PROJECTS_DIR` 指 `os.tmpdir()`；**绝不在 `projects/` 里建东西**。
 * ============================================================ */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-patharg-test-'));
const CACHE = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-patharg-test-cache-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;
process.env.MM_CONTENTS_CACHE_DIR = CACHE;

const { invokeSync } = require('../cli/main.js');
const registry = require('../cli/registry.js');

const P = 'pa';
const FILE = () => path.join(SANDBOX, P, P + '.json');
const run = (argv) => invokeSync(argv);
const out = (argv) => String(run(argv).stdout);

beforeAll(() => {
  expect(run(['init', P]).code).toBe(0);
  expect(run(['add', P, 'root', '--topic', '甲']).code).toBe(0);
  expect(run(['add', P, 'root', '--topic', '乙']).code).toBe(0);
  const d = JSON.parse(fs.readFileSync(FILE(), 'utf8')).data;
  const ids = [];
  (function w(n) { (n.children || []).forEach((c) => { ids.push(String(c.id)); w(c); }); })(d);
  expect(run(['edge-add', P, '--from', ids[0], '--to', ids[1]]).code).toBe(0);
});

afterAll(() => {
  try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(CACHE, { recursive: true, force: true }); } catch (e) {}
});

describe('【T-091】描述承诺 ⊆ 实测行为：声明收 <项目> 的命令都真收 .json 路径', () => {
  it('扫 registry 里所有 `<项目>` 命令，逐条用存在的 .json 路径跑 ⇒ 没有一条报"非法项目名"', () => {
    const cases = registry.list().filter((c) => String(c.usage || '').indexOf('<项目>') >= 0);
    expect(cases.length).toBeGreaterThan(50);              // 现 64 条；低于 50 说明扫描面塌了
    const bad = [];
    cases.forEach((c) => {
      const r = run([c.name, FILE(), '--json']);
      const msg = String(r.stderr || '') + String(r.stdout || '');
      if (/非法项目名/.test(msg)) bad.push(c.name + '：' + msg.trim().split('\n')[0].slice(0, 80));
    });
    expect(bad, '这些命令声明收项目名却不认 .json 路径（绕过 cli/core.js 的唯一入口？）：\n' + bad.join('\n')).toEqual([]);
  });
});

describe('【T-091】路径与项目名等价 + 写命令拒路径', () => {
  it('`read <路径>` 与 `read <项目名>` 的 --json 逐字节相同', () => {
    const a = out(['read', P, '--json']);
    const b = out(['read', FILE(), '--json']);
    expect(a.length).toBeGreaterThan(0);
    expect(b).toBe(a);
  });

  it('写命令给路径 ⇒ 被拒，且文件 sha256 前后相同（零改动）', () => {
    const before = crypto.createHash('sha256').update(fs.readFileSync(FILE())).digest('hex');
    const r = run(['add', FILE(), 'root', '--topic', '丙']);
    const after = crypto.createHash('sha256').update(fs.readFileSync(FILE())).digest('hex');
    expect(r.code).not.toBe(0);
    expect(String(r.stderr) + String(r.stdout)).toMatch(/写命令需要/);
    expect(after).toBe(before);
  });

  it('名字里含 `..` 或 `/` 仍被拒（路径穿越没被打开）', () => {
    expect(run(['read', '../' + P, '--json']).code).not.toBe(0);
    expect(run(['read', P + '/../x', '--json']).code).not.toBe(0);
  });
});
