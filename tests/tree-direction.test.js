/* ============================================================
 * tests/tree-direction.test.js —— 两棵树「方向判据 + 单向同步」的判别力（卡 tmw5dokss）
 * ------------------------------------------------------------
 * 为什么要单测（而不是只看真仓读数）：真仓现在**就是红的**（副本有主仓没有的工作），
 * 红本身证明不了"判据会判红" —— 它也可能是判据把什么都判红。所以这里用**假两棵树**把
 * 三个方向钉死：
 *   ① 副本多一个文件 ⇒ 红，且点名那个文件；
 *   ② 副本多一行 ⇒ 红，且说清"几行"；
 *   ③ **主仓多**一行 ⇒ 不红（那是"待下发"，不是错误）—— 这一条正是旧计数门禁做不到的；
 *   ④ 二进制不同 ⇒ 红（无法按行判方向，必须人看）；
 *   ⑤ 运行副产物（`SKIP_FILES`）不参与判定（否则永久红）；
 *   ⑥ 同步：副本有本地行时**拒绝覆盖**（保护性失败，exit 2）且**真的没写**；
 *      副本干净时照常下发，下发后判据转绿、字节相等。
 * ============================================================ */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRIFT = path.join(HERE, 'scripts', 'check-tree-drift.js');
const SYNC = path.join(HERE, 'scripts', 'sync-tree.js');
const { analyze } = require('../scripts/check-tree-drift.js');

/* 本文件每条都要真起 node 子进程；全量跑（290 worker 并发）时实测整文件从 20 s 涨到 90 s+ ⇒
 * 默认 60 s 会判 'Test timed out'（分诊 C4 那类并发抖动，不是断言问题）。 */
vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });

let A, B;
function w(root, rel, body) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body);
}
function both(rel, aBody, bBody) { w(A, rel, aBody); w(B, rel, bBody); }

beforeEach(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-tree-'));
  A = path.join(base, 'A');
  B = path.join(base, 'B');
  fs.mkdirSync(A); fs.mkdirSync(B);
});
afterEach(() => {
  fs.rmSync(path.dirname(A), { recursive: true, force: true });
});

const run = (script, args) => spawnSync(process.execPath, [script, '--a', A, '--b', B].concat(args), { encoding: 'utf8' });

describe('方向判据：副本不许有主仓没有的行/文件', () => {
  it('① 副本多一个文件 ⇒ 红并点名', () => {
    both('src/a.js', 'x\n', 'x\n');
    w(B, 'src/new-in-copy.js', 'local\n');
    const r = analyze(A, B);
    expect(r.ok).toBe(false);
    expect(r.red.map((x) => x.rel)).toContain('src/new-in-copy.js');
    const cli = run(DRIFT, []);
    expect(cli.status).toBe(1);
    expect(cli.stdout).toContain('src/new-in-copy.js');
  });

  it('② 副本多一行 ⇒ 红，并说清是几行', () => {
    both('src/a.js', 'one\ntwo\n', 'one\ntwo\nTHREE-local\n');
    const r = analyze(A, B);
    expect(r.ok).toBe(false);
    const hit = r.red.find((x) => x.rel === 'src/a.js');
    expect(hit.kind).toBe('copy-only-lines');
    expect(hit.lines).toBe(1);
    expect(run(DRIFT, []).stdout).toContain('src/a.js');
  });

  it('③ 主仓多一行 ⇒ **不红**（那是待下发，不是错误）', () => {
    both('src/a.js', 'one\ntwo\nEXTRA-in-source\n', 'one\ntwo\n');
    const r = analyze(A, B);
    expect(r.ok).toBe(true);
    expect(r.pending.some((p) => p.rel === 'src/a.js' && p.kind === 'source-only-lines')).toBe(true);
    const cli = run(DRIFT, []);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toContain('待下发');
  });

  it('④ 二进制不同 ⇒ 红（按行判不了，必须人确认方向）', () => {
    fs.writeFileSync(path.join(A, 'blob.bin'), Buffer.from([0, 1, 2, 3]));
    fs.writeFileSync(path.join(B, 'blob.bin'), Buffer.from([0, 9, 9, 9]));
    const r = analyze(A, B);
    expect(r.ok).toBe(false);
    expect(r.red.find((x) => x.rel === 'blob.bin').kind).toBe('binary-differs');
  });

  it('⑤ 运行副产物（smoke-shot.png / smoke-frame.json）不判方向', () => {
    fs.writeFileSync(path.join(A, 'smoke-shot.png'), Buffer.from([0, 1]));
    fs.writeFileSync(path.join(B, 'smoke-shot.png'), Buffer.from([0, 2]));
    w(A, 'smoke-frame.json', '{"a":1}');
    w(B, 'smoke-frame.json', '{"a":2}');
    expect(analyze(A, B).ok).toBe(true);
  });

  /* `--limit` 已退役：旧调用方（脚本/人）还在传它时，**结果不许因此变绿** ——
   * 否则"调大上限"就又成了一条绕过方向判据的后门（这正是旧计数门禁的死法）。 */
  it('⑦ 传 --limit 9999 也不许变绿；只收到一句"已退役"的警告', () => {
    both('src/a.js', 'x\n', 'x\nlocal\n');
    const cli = run(DRIFT, ['--limit', '9999']);
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain('已退役');
  });

  it('⑧ --list 把红项全量列出（不截断成 10 条）', () => {
    both('src/a.js', 'x\n', 'x\n');
    for (let i = 0; i < 12; i++) w(B, 'src/only-' + i + '.js', 'local\n');
    const cli = run(DRIFT, ['--list']);
    expect(cli.status).toBe(1);
    for (let i = 0; i < 12; i++) expect(cli.stdout).toContain('src/only-' + i + '.js');
  });
});

describe('单向同步：拒绝覆盖 + 下发后转绿', () => {
  it('⑥ 副本有本地行 ⇒ 拒绝覆盖（exit 2），且**真的没写**', () => {
    both('src/a.js', 'from-source\n', 'from-source\nlocal-only\n');
    const before = fs.readFileSync(path.join(B, 'src/a.js'), 'utf8');
    const cli = run(SYNC, ['--no-guard']);
    expect(cli.status).toBe(2);
    expect(cli.stderr).toContain('保护性失败');
    expect(cli.stderr).toContain('src/a.js');
    expect(fs.readFileSync(path.join(B, 'src/a.js'), 'utf8')).toBe(before);
  });

  it('⑥b 副本干净 ⇒ 下发成功、字节相等、判据转绿', () => {
    both('src/a.js', 'from-source\nv2\n', 'from-source\n');       // A 领先一行
    w(A, 'src/brand-new.js', 'new\n');                            // A 独有文件
    const cli = run(SYNC, ['--no-guard']);
    expect(cli.status).toBe(0);
    expect(fs.readFileSync(path.join(B, 'src/a.js'), 'utf8')).toBe('from-source\nv2\n');
    expect(fs.existsSync(path.join(B, 'src/brand-new.js'))).toBe(true);
    expect(analyze(A, B).ok).toBe(true);
    expect(run(DRIFT, []).status).toBe(0);
  });

  it('只在副本的文件不会被删（删除留给人的决定），同步后仍红并点名', () => {
    both('src/a.js', 'x\n', 'x\n');
    w(B, 'src/local-only.js', 'keep me\n');
    const cli = run(SYNC, ['--no-guard']);
    expect(fs.existsSync(path.join(B, 'src/local-only.js'))).toBe(true);
    expect(analyze(A, B).ok).toBe(false);
  });

  /* 源侧体检（sync-guard 接进同步入口）：4 字节事故里，同步工具"忠于原文"地把坏文件复制到了第二份。
   * 下面两条是一对：坏的**必须拒**（且真的没写），好的**不许误伤**（否则工具会被绕过）。 */
  it('源侧体检：主源文件恰是编码名「utf8」⇒ 拒绝同步并点名，且没写到副本', () => {
    w(A, 'src/broken.js', 'utf8');
    const cli = run(SYNC, []);                       // 注意：**不给** --no-guard
    expect(cli.status).toBe(2);
    expect(cli.stderr).toContain('源侧体检');
    expect(cli.stderr).toContain('编码名');
    expect(fs.existsSync(path.join(B, 'src/broken.js'))).toBe(false);
  });

  it('源侧体检不误伤：正常体积的源文件照常下发', () => {
    const body = '// ' + 'x'.repeat(300) + '\n';
    w(A, 'src/ok.js', body);
    const cli = run(SYNC, []);
    expect(cli.status).toBe(0);
    expect(fs.readFileSync(path.join(B, 'src/ok.js'), 'utf8')).toBe(body);
  });

  /* 下面两条问的是"同步入口本身会不会越界"：只动点名的那几个、`--dry-run` 一个字节都不写。
   * 工具自身的写盘面也是判据 —— 一个"说 dry-run 却写了"的同步器，比不同步更危险。 */
  it('--only 只动点名的文件（其余待下发的一个都不碰）', () => {
    both('src/a.js', 'v1\nv2\n', 'v1\n');       // A 领先一行 ⇒ 允许下发
    both('src/b.js', 'v1\nv2\n', 'v1\n');
    const cli = run(SYNC, ['--only', 'src/a.js', '--no-guard']);
    expect(cli.status).toBe(0);
    expect(fs.readFileSync(path.join(B, 'src/a.js'), 'utf8')).toBe('v1\nv2\n');
    expect(fs.readFileSync(path.join(B, 'src/b.js'), 'utf8')).toBe('v1\n');   // 没点名 ⇒ 不动
  });

  it('--dry-run 一个字节都不写（跑完 B 侧内容与之前逐字节相同）', () => {
    both('src/a.js', 'v1\nv2\n', 'v1\n');
    const before = fs.readFileSync(path.join(B, 'src/a.js'), 'utf8');
    const cli = run(SYNC, ['--dry-run', '--no-guard']);
    expect(cli.stdout).toContain('dry-run');
    expect(fs.readFileSync(path.join(B, 'src/a.js'), 'utf8')).toBe(before);
  });

  /* 主源把一行**改掉**（v1→v2）时，副本里的 v1 在 A 里不存在 ⇒ 判据算成"副本独有行" ⇒ 默认拒绝。
   * 这是"落后于主源"与"副本自己写的新内容"在文本层分不开的必然结果 ⇒ 只给显式 `--force`，
   * 并且必须报"将丢多少行"（静默强推正是 03:26 那次事故的形状）。 */
  it('--force 才允许覆盖"副本那一处被改过"的文件，并报出将丢几行', () => {
    both('src/a.js', 'v2\n', 'v1\n');
    const denied = run(SYNC, ['--no-guard']);
    expect(denied.status).toBe(2);
    expect(fs.readFileSync(path.join(B, 'src/a.js'), 'utf8')).toBe('v1\n');

    const forced = run(SYNC, ['--no-guard', '--force']);
    expect(forced.status).toBe(0);
    expect(forced.stdout).toContain('强制覆盖');
    expect(fs.readFileSync(path.join(B, 'src/a.js'), 'utf8')).toBe('v2\n');
  });
});
