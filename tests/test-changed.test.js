/* ============================================================
 * tests/test-changed.test.js —— `scripts/test-changed.js` 的判别力（卡 tmw5cyybj）
 * ------------------------------------------------------------
 * 这条命令守的是准入规则第 2 条唯一的漏洞口：**映射不上时不许静默当通过**。
 * 所以这里必须两个方向都钉：
 *   ① 有测试的改动 ⇒ **真的映射到**那个测试（同名 / 目录族 / 引用 grep 三档各一条）；
 *   ② 没人测的改动 ⇒ 进 `未覆盖`，且**进程退出码是 2**（不是 0、不是 1）；
 *   ③ 唯一放行口 `--allow-uncovered` 必须是**显式**给的（不给就 red）。
 * 另：输出那一行是验收口径（`changed N ｜ 跑 M 个测试文件（覆盖 X/N）｜ 未覆盖：…`）⇒ 形状也钉住。
 * ============================================================ */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'test-changed.js');
const { planFor, formatLine, FAMILIES } = require('../scripts/test-changed.js');

/** 造一个最小假工程：三条映射路径各一个样例 + 一个没人测的文件 */
function fakeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-test-changed-'));
  const write = (rel, body) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body, 'utf8');
  };
  write('src/a.js', '// 同名测试');
  write('tests/a.test.js', "require('../src/a.js');\n");
  write('src/heat.js', '// 只有靠 grep 才找得到：测试文件不带 heat.test.js');
  write('tests/heat-bars.test.js', "const heat = require('../src/heat.js');\n");
  write('src/untested.js', '// 全仓没有任何测试引用它');
  write('renderer/x.js', '// 目录族');
  for (const t of FAMILIES[0].tests) write(t, '// 家族测试\n');
  return root;
}

let root;
beforeEach(() => { root = fakeRepo(); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('test-changed：映射三档（有测试 ⇒ 真的跑到）', () => {
  it('① 同名：src/a.js ⇒ tests/a.test.js', () => {
    const p = planFor(root, ['src/a.js']);
    expect(p.tests).toContain('tests/a.test.js');
    expect(p.uncovered).toEqual([]);
  });

  it('② 引用 grep：src/heat.js ⇒ tests/heat-bars.test.js（没有同名测试也能找到）', () => {
    const p = planFor(root, ['src/heat.js']);
    expect(p.tests).toContain('tests/heat-bars.test.js');
    expect(p.covered).toBe(1);
  });

  it('③ 目录族：renderer/x.js ⇒ 三条契约测试都进计划', () => {
    const p = planFor(root, ['renderer/x.js']);
    for (const t of FAMILIES[0].tests) expect(p.tests).toContain(t);
  });

  it('改的就是测试文件 ⇒ 映射到它自己', () => {
    const p = planFor(root, ['tests/a.test.js']);
    expect(p.tests).toEqual(['tests/a.test.js']);
  });
});

describe('test-changed：唯一漏洞口（没人测 ⇒ 必须明说，不许当通过）', () => {
  it('src/untested.js ⇒ 进未覆盖、不产出测试文件、覆盖数如实', () => {
    const p = planFor(root, ['src/untested.js']);
    expect(p.tests).toEqual([]);
    expect(p.uncovered).toEqual(['src/untested.js']);
    expect(p.covered).toBe(0);
    expect(p.changed.length).toBe(1);
  });

  it('混着来：覆盖数与未覆盖清单都要**同时**真（不许只报一个好看的数）', () => {
    const p = planFor(root, ['src/a.js', 'src/untested.js']);
    expect(p.tests).toContain('tests/a.test.js');
    expect(p.uncovered).toContain('src/untested.js');
    expect(p.covered).toBe(1);
    expect(p.changed.length).toBe(2);
  });

  it('输出那一行的形状 + 全绿时「未覆盖：无」', () => {
    const ok = planFor(root, ['src/a.js']);
    expect(formatLine(ok)).toMatch(/^changed 1 ｜ 跑 1 个测试文件（覆盖 1\/1）｜ 未覆盖：无$/);
    const bad = planFor(root, ['src/untested.js']);
    expect(formatLine(bad)).toMatch(/^changed 1 ｜ 跑 0 个测试文件（覆盖 0\/1）｜ 未覆盖：src\/untested\.js$/);
  });

  it('无改动 ⇒ 明说「无改动」，不是假装跑过', () => {
    expect(formatLine(planFor(root, []))).toBe('changed 0 ｜ 跑 0 个测试文件（无改动）');
  });
});

describe('test-changed：进程退出码（CI 与人都靠它，不能只有文案）', () => {
  /* ⚠️ 独立超时 120 s（默认 60 s 不够）：本组每条都要**真起一个 node 子进程**，
   * 全量跑时 290 个 worker 并发，实测本文件从 8 s 涨到 **90 s** 并被 60 s 判超时
   * （失败形态是 `Test timed out`，不是断言失败 —— 属分诊 C4 那类"并发抖动"）。 */
  const TIMEOUT = 120000;
  const cli = (args) => spawnSync(process.execPath, [SCRIPT, '--root', root].concat(args), { encoding: 'utf8', timeout: TIMEOUT - 5000 });

  it('未覆盖 ⇒ exit 2（不是 0）；显式 --allow-uncovered ⇒ exit 0', () => {
    const red = cli(['--files', 'src/untested.js']);
    expect(red.status).toBe(2);
    expect(red.stdout).toContain('未覆盖：src/untested.js');

    const waived = cli(['--files', 'src/untested.js', '--allow-uncovered']);
    expect(waived.status).toBe(0);
    expect(waived.stderr).toContain('--allow-uncovered');
  }, TIMEOUT);

  it('都覆盖到了 ⇒ exit 0', () => {
    const green = cli(['--files', 'src/a.js']);
    expect(green.status).toBe(0);
    expect(green.stdout).toMatch(/^changed 1 /m);
  }, TIMEOUT);

  it('两个输入都不给 ⇒ 明说要么 --files 要么 --since（exit 1，不空转）', () => {
    const bad = cli([]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('--files');
  }, TIMEOUT);
});
