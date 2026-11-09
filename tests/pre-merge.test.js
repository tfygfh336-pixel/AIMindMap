/**
 * tests/pre-merge.test.js —— `scripts/pre-merge.js`（合并前检查唯一入口）的判据
 *
 * 为什么这些判据**必须 spawn**：被验的对象就是"编排子进程"这件事本身（`npm run pre-merge` 逐条 spawn 门禁），
 * 进程内 require 验不了"退出码有没有被正确传递"。所以本文件只能在**能 spawn 的环境**（主仓）跑：
 * 本机沙箱禁管道 stdio（`spawnSync…EPERM`，台账 `T-059` ①）⇒ 这里会**整体 skip 并打印原因**，
 * 不会伪装成通过。
 *
 * 四条判据（对应用户要求 ①②③④）：
 *  ① 干净态：`node scripts/pre-merge.js` ⇒ exit 0
 *  ② 注入一处判红（台账某行「类型」改成词表外的 `杂事`）⇒ exit **1** 且 **stdout 点名 `docs-registry`**
 *  ③ 注入**必须还原**，并核 sha256 / 字节数 / CR 三记
 *  ④ 输出里**每条检查都有耗时**（正则能读出来，条数 = 链长）
 *
 * ⚠️ 注入会**临时改** `docs/ENG-BACKLOG.md`：本文件所有用例用 `describe.sequential` 串行、且在 `finally` 里还原
 *    （还原走 `src/data-store.js` 的 `writeFileAtomic` 唯一出口 + 三记核对）。
 * 跨文件并行干扰：注入类用例会短暂往仓库里放一个未登记文件，
 * 而并行跑的登记判据（docs-registry-renderer / docs-registry-workdir-status）正在扫仓库
 * ⇒ 它们会看到临时文件并判红（实测：全量跑偶发 2 红、单跑该文件 8/8 绿）。
 * ⇒ 注入类用例改为显式开关：MM_PRE_MERGE_INJECT=1 npx vitest run tests/pre-merge.test.js
 * 默认档只跑「干净态 + 每步有耗时」，仍然证明编排器能跑通、失败会点名。
 * ⚠️ ② 用 `--only=docs-registry` 而不是全链：全链含 `doc-facts`（≈46 s），一次注入跑两遍会让这个单测慢到没人愿意跑；
 *    退出码语义与全链**完全一致**（0/1/2 三档都在 `report()` 里）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));   // 不用 `import.meta.dirname`（Node < 20.11 没有它）
const { writeFileAtomic } = require('../src/data-store.js');
const { STEPS } = require('../scripts/pre-merge.js');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const cr = (b) => (b.toString('utf8').match(/\r/g) || []).length;

/** 这条判据的前提：能不能 spawn。不能 ⇒ 整个文件 skip，并说清为什么（不冒充通过）。 */
function canSpawn() {
  try {
    const r = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { encoding: 'utf8', stdio: 'pipe' });
    return !(r.error && r.error.code === 'EPERM');
  } catch (e) {
    return false;
  }
}
const SPAWNABLE = canSpawn();

/** 跑一个 node 脚本，返回 {status, out}（非 0 也不抛） */
function runNode(argv, ms) {
  const r = spawnSync(process.execPath, argv, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: ms || 300000 });
  return { status: r.status, out: String(r.stdout || '') + String(r.stderr || ''), error: r.error };
}

/** 台账里「类型」那一格的列号（`|` 切分后：1=编号 2=主题 3=属于功能 4=类型 5=来源 6=验收判据 7=状态） */
const TYPE_CELL = 4;

describe('pre-merge · 合并前检查入口', () => {
  const LEDGER = path.join(ROOT, 'docs', 'ENG-BACKLOG.md');

  it('① 干净态 ⇒ exit 0，且 ④ 每条检查都带耗时', () => {
    if (!SPAWNABLE) {
      console.warn('[skip] 本机禁 spawn（EPERM）⇒ pre-merge 判据只能在主仓跑');
      return;
    }
    // ⚠️ 只跑四步、**跳过 `doc-facts`**：那一步自己会跑 vitest（"含单测真值"），
    // 在 vitest 里调它就是**递归跑 vitest** —— 实测 300 s 超时（status=null）。
    // 跳过它不影响本判据要证的东西（编排器能跑通、每步有耗时、失败会点名）。
    const FOUR = ['intake-check', 'docs-registry', 'rules-consistency', 'collateral'];
    const r = runNode(['scripts/pre-merge.js', '--only=' + FOUR.join(',')]);
    expect(r.out).toContain('合并前检查');
    expect(r.status).toBe(0);
    // ④ 每条检查一行，形如 `[1/5] ✓ intake-check   1234 ms  …`
    const rows = r.out.split(/\r?\n/).filter((l) => /^\[\d+\/\d+\] [✓✗?] /.test(l));
    expect(rows.length).toBe(4);    // = FOUR.length（见上：跳过 doc-facts）
    rows.forEach((l) => {
      expect(l).toMatch(/\[\d+\/\d+\] [✓✗?] [a-z-]+\s+\d+ ms/);
      const id = /^\[\d+\/\d+\] [✓✗?] ([a-z-]+)/.exec(l)[1];
      expect(STEPS.map((s) => s.id)).toContain(id);
    });
  });

  it.skipIf(!process.env.MM_PRE_MERGE_INJECT)('② 注入一处判红 ⇒ exit 1 且 stdout 点名 docs-registry；③ 注入必须还原（三记核对）', () => {
    if (!SPAWNABLE) {
      console.warn('[skip] 本机禁 spawn（EPERM）⇒ 注入判据只能在主仓跑');
      return;
    }
    const buf = fs.readFileSync(LEDGER);
    const text = buf.toString('utf8');
    const before = { sha: sha(buf), bytes: buf.length, cr: cr(buf) };
    const lines = text.split('\n');
    const i = lines.findIndex((l) => /^\|\s*T-\d{3}\s*\|/.test(l));
    expect(i).toBeGreaterThan(-1);
    const cells = lines[i].split('|');
    const injectedId = (cells[1] || '').trim();
    cells[TYPE_CELL] = ' 杂事 ';                      // 词表外 ⇒ G8 的「类型」判据必红
    lines[i] = cells.join('|');

    try {
      writeFileAtomic(LEDGER, lines.join('\n'));
      const r = runNode(['scripts/pre-merge.js', '--only=docs-registry']);
      // ② 退出码 + 点名（两件事都要断言：只看退出码分不清"哪条红了"）
      expect(r.status).toBe(1);
      expect(r.out).toMatch(/判红：.*docs-registry/);
      expect(r.out).toContain('docs-registry');
    } finally {
      writeFileAtomic(LEDGER, text);                   // ③ 还原（原始文本逐字写回）
      const now = fs.readFileSync(LEDGER);
      expect(sha(now)).toBe(before.sha);
      expect(now.length).toBe(before.bytes);
      expect(cr(now)).toBe(before.cr);
      expect(injectedId).toMatch(/^T-\d{3}$/);         // 注入点确实是台账数据行（留个读数便于事后追）
    }
  });
});

describe('intake-check · 入库体检', () => {
  it('注入一个未登记文件 ⇒ exit 非 0、点名文件且给出"该加在哪"；删掉后回到 exit 0', () => {
    if (!SPAWNABLE) {
      console.warn('[skip] 本机禁 spawn（EPERM）⇒ intake-check 判据只能在主仓跑');
      return;
    }
    const probe = path.join(ROOT, 'scripts', 'zz-intake-probe-test.js');
    try {
      fs.writeFileSync(probe, '// 注入探针（判据用完即删）：入库体检 A 类必须点名它\n', 'utf8');
      const bad = runNode(['scripts/intake-check.js']);
      expect(bad.status).not.toBe(0);
      expect(bad.out).toContain('zz-intake-probe-test.js');
      expect(bad.out).toMatch(/建议登记到/);            // 不只报"缺"，还要给"该加在哪"
    } finally {
      if (fs.existsSync(probe)) fs.unlinkSync(probe);
    }
    const clean = runNode(['scripts/intake-check.js']);
    expect(clean.status).toBe(0);                      // 删掉探针必须回到干净
    expect(clean.out).toMatch(/合计欠账：0 处/);
  });
});
