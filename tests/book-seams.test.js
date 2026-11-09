/* ============================================================
 * tests/book-seams.test.js — 书间接缝（卡 tmw7xe5j5）的判据层
 * 运行：npx vitest run tests/book-seams.test.js
 * ------------------------------------------------------------
 * 守的是卡片的五条验收（每条都写成**会红**的断言，不是"跑过了"）：
 *   ① 清单与落盘同源：不加参数 ⇒ 10 个书对、采纳 31 / 驳回 19、[8] 的节点对与 caption 逐字对得上
 *   ② 只有显式 pick 才写：**不 pick（看清单）盘上逐字节零变化**；`--pick` 缺 `--apply` ⇒ 响亮拒绝；
 *      不存在的编号 ⇒ 响亮拒绝并点名（注入：把 `unknown` 那一段删掉 ⇒ 这个用例立刻失败）
 *   ③ 写前备份 + 只写勾中的：`--apply --pick 8` 只改**源书**，目标书 sha 不变；其余 6 本 sha 全不变
 *      （注入：把 `todo` 换成 `picked` 只是多写，不会红；但把 `groupByProject(todo)` 写成全部 10 对 ⇒ 这里红）
 *   ④ 撤销回原值：`--undo --pick 8` 后源书 sha256 **与写前逐字节相同**（注入：undo 里不删干净 ⇒ 红）
 *   ⑤ 幂等：同一条 pick 再跑一次 ⇒ 盘上零变化、**不新增备份**（注入：删掉 dup 判断 ⇒ 链会变成 2 条 ⇒ 红）
 *
 * 环境：`AI_MINDMAP_PROJECTS_DIR` 在 require `cli/main.js` **之前**指到 %TEMP% 的沙箱，
 * 7 本书从工程里**只读复制**进沙箱（真实 `projects/` 一个字节都不碰；备份也落在沙箱的 `.review/book-seams-backup/`）。
 * 为什么用真书而不是迷你夹具：清单的编号/理由来自 `learn-path --propose-seams` 的算法，
 * 迷你夹具算出来的书对与编号本来就不一样，那样测的是"另一个系统"。
 * ============================================================ */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const REAL_PROJECTS = path.resolve(__dirname, '..', 'projects');
const BOOKS = ['book-80211-guide', 'book-wifi7', 'book-net-topdown', 'book-linux-net',
  'book-linux-kernel-net', 'book-linux-src-fun', 'book-linux-proc-mem'];
const SRC_BOOK = 'book-net-topdown';
const DST_BOOK = 'book-linux-net';
const PAIR_NO = 8;

let TMP;
let PROJDIR;
let invokeSync;

const sha = (name) => crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(PROJDIR, name, name + '.json'))).digest('hex');
const shaOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const run = (argv) => { const r = invokeSync(argv); return { code: r.code, out: (r.stdout + r.stderr).trim() }; };
const nodeOf = (name, id) => {
  const d = JSON.parse(fs.readFileSync(path.join(PROJDIR, name, name + '.json'), 'utf8'));
  let hit = null;
  (function w(n) {
    if (!n || hit) return;
    if (String(n.id) === String(id)) { hit = n; return; }
    (n.children || []).forEach(w);
  })(d.data);
  return hit;
};
const totalLinks = (name) => {
  const d = JSON.parse(fs.readFileSync(path.join(PROJDIR, name, name + '.json'), 'utf8'));
  let n = 0;
  (function w(x) { if (!x) return; n += Array.isArray(x.links) ? x.links.length : 0; (x.children || []).forEach(w); })(d.data);
  return n;
};
const backupFiles = () => {
  const dir = path.join(TMP, '.review', 'book-seams-backup', SRC_BOOK);
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};

beforeAll(() => {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bookseams-test-'));
  PROJDIR = path.join(TMP, 'projects');
  fs.mkdirSync(PROJDIR, { recursive: true });
  BOOKS.forEach((name) => {
    const from = path.join(REAL_PROJECTS, name, name + '.json');
    if (!fs.existsSync(from)) throw new Error('缺书：' + from + '（本测试要从工程里只读复制 7 本书）');
  });
  /* 把**全部**项目的 json 一起复制进沙箱（约 10 MB）：7 本书的 links 里有指向 `comnet` 等
   * 非书项目的链，只复制 7 本 ⇒ `validate` 会因**悬空链接**判红 —— 那是沙箱不完整，不是书有问题。 */
  fs.readdirSync(REAL_PROJECTS).forEach((name) => {
    const from = path.join(REAL_PROJECTS, name, name + '.json');
    if (!fs.existsSync(from)) return;
    const to = path.join(PROJDIR, name);
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(from, path.join(to, name + '.json'));
  });
  /* 必须在 require cli/core.js 之前设好（PROJECTS_DIR 在模块加载时读进常量） */
  process.env.AI_MINDMAP_PROJECTS_DIR = PROJDIR;
  process.env.MM_WRITER = 'book-seams-test';
  invokeSync = require('../cli/main.js').invokeSync;
});

afterAll(() => {
  if (TMP) fs.rmSync(TMP, { recursive: true, force: true });
});

/* ========================================================================== */
describe('① 清单与命令同源（编号 / 理由 / 节点对 / 现状）', () => {
  it('不加参数 ⇒ 10 个书对、采纳 31 / 驳回 19，且 [8] 就是卡上那一对（逐字）', () => {
    const r = run(['book-seams']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('10 个书对');
    expect(r.out).toContain('候选 50 条 → 采纳 31、驳回 19 条泛词');
    expect(r.out).toContain('[8] book-net-topdown → book-linux-net   （前提依赖，该对 2 条候选）');
    expect(r.out).toContain('book-net-topdown/td-ch3-cc → book-linux-net/tcp-mv9d1vc0tox6');
    expect(r.out).toContain('理由：前置：第3章 传输层 讲到的「拥塞控制」，在 TCP 拥塞控制 里接着讲（前提依赖）');
  });

  it('`--json` 与文本清单同源：同一份 buildPlan（10 条、编号 1..10、caption 非空）', () => {
    const j = JSON.parse(run(['book-seams', '--json']).out);
    expect(j.ok).toBe(true);
    expect(j.pairsCount).toBe(10);
    expect(j.accepted).toBe(31);
    expect(j.rejected).toBe(19);
    expect(j.pairs.map((p) => p.no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(j.pairs.every((p) => String(p.caption).indexOf('讲到的「') > 0)).toBe(true);
  });
});

/* ========================================================================== */
describe('② 不 pick 一律不写 + 不合法 pick 响亮拒绝', () => {
  it('看清单（文本 / --json）之后，7 本书逐字节零变化', () => {
    const before = BOOKS.map(sha);
    run(['book-seams']);
    run(['book-seams', '--json']);
    expect(BOOKS.map(sha)).toEqual(before);
    expect(backupFiles()).toEqual([]);
  });

  it('`--pick` 不带 `--apply` ⇒ 非 0 且说清"要一起用"（不静默去写）', () => {
    const before = BOOKS.map(sha);
    const r = run(['book-seams', '--pick', String(PAIR_NO)]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('--apply');
    expect(BOOKS.map(sha)).toEqual(before);
  });

  it('不存在的编号 ⇒ 非 0 + 点名 + 报出取值范围（注入：删掉 unknown 判断 ⇒ 这条红）', () => {
    const before = BOOKS.map(sha);
    const r = run(['book-seams', '--apply', '--pick', '99']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('99');
    expect(r.out).toContain('1–10');
    expect(BOOKS.map(sha)).toEqual(before);
  });

  it('`--undo` 没有 `--pick` ⇒ 非 0（不许"撤全部"这种默认动作）', () => {
    expect(run(['book-seams', '--undo']).code).not.toBe(0);
  });
});

/* ========================================================================== */
describe('③④⑤ 写一对 → 幂等 → 撤销回原值', () => {
  it('`--apply --pick 8` 只改源书：links 19→20、节点 1→2、caption 就是那句理由、validate 通过、其余 6 本不动', () => {
    const srcBefore = sha(SRC_BOOK);
    const others = BOOKS.filter((b) => b !== SRC_BOOK).map((b) => [b, sha(b)]);
    expect(totalLinks(SRC_BOOK)).toBe(19);
    expect((nodeOf(SRC_BOOK, 'td-ch3-cc')?.links || []).length).toBe(1);

    const r = run(['book-seams', '--apply', '--pick', String(PAIR_NO), '--json']);
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out.slice(r.out.indexOf('{')));
    expect(j.wrote).toHaveLength(1);
    expect(j.wrote[0].to).toBe('book-linux-net/tcp-mv9d1vc0tox6');
    expect(j.wrote[0].caption).toBe('前置：第3章 传输层 讲到的「拥塞控制」，在 TCP 拥塞控制 里接着讲（前提依赖）');
    expect(j.backups).toHaveLength(1);
    expect(fs.existsSync(path.join(TMP, '.review', 'book-seams-backup', SRC_BOOK, path.basename(j.backups[0])))).toBe(true);

    expect(sha(SRC_BOOK)).not.toBe(srcBefore);
    expect(totalLinks(SRC_BOOK)).toBe(20);
    const links = nodeOf(SRC_BOOK, 'td-ch3-cc').links;
    expect(links).toHaveLength(2);
    expect(links[1]).toEqual({
      project: 'book-linux-net', id: 'tcp-mv9d1vc0tox6',
      caption: '前置：第3章 传输层 讲到的「拥塞控制」，在 TCP 拥塞控制 里接着讲（前提依赖）'
    });
    /* 其余 6 本（含目标书自己）逐字节不动 —— 链接只落在源书那一侧 */
    others.forEach(([b, s]) => expect(sha(b)).toBe(s));

    expect(run(['validate', SRC_BOOK]).code).toBe(0);
    expect(run(['validate', DST_BOOK]).code).toBe(0);

    /* 变更帐要回答"是谁写的"（多会话避让的依据） */
    const log = fs.readFileSync(path.join(PROJDIR, SRC_BOOK, '.changes.jsonl'), 'utf8').trim().split('\n');
    const last = JSON.parse(log[log.length - 1]);
    expect(last.writer).toBe('book-seams-test:book-seams');
    expect(last.changed).toEqual(['node:td-ch3-cc']);
  });

  it('幂等：再跑一次同一条 pick ⇒ 盘上零变化、不新增备份（注入：删掉 dup 判断 ⇒ 链变 3 条 ⇒ 红）', () => {
    const before = BOOKS.map(sha);
    const backups = backupFiles().length;
    const r = run(['book-seams', '--apply', '--pick', String(PAIR_NO)]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('未重复写');
    expect(BOOKS.map(sha)).toEqual(before);
    expect(backupFiles().length).toBe(backups);
    expect((nodeOf(SRC_BOOK, 'td-ch3-cc').links || []).length).toBe(2);
  });

  it('`--undo --pick 8` ⇒ 源书 sha256 回到写前（逐字节）、links 回 19；再撤一次不写盘', () => {
    const r = run(['book-seams', '--undo', '--pick', String(PAIR_NO)]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('已撤销 1 条');
    expect(sha(SRC_BOOK)).toBe('b23322468a13a44f5718e9b544b9334f998ee5b4f328e8e2d93888f26d7fa768');
    expect(totalLinks(SRC_BOOK)).toBe(19);
    expect((nodeOf(SRC_BOOK, 'td-ch3-cc').links || []).length).toBe(1);

    const before = BOOKS.map(sha);
    const backups = backupFiles().length;
    const again = run(['book-seams', '--undo', '--pick', String(PAIR_NO)]);
    expect(again.code).toBe(0);
    expect(again.out).toContain('本来就没有那条链');
    expect(BOOKS.map(sha)).toEqual(before);
    expect(backupFiles().length).toBe(backups);
  });
});

/* ========================================================================== */
describe('边界：这条命令的写法与别的写命令不同，但出口是同一个', () => {
  it('写盘走 store.write ⇒ 变更帐有记录；且 `--idem` 被 core 的归属守门拒绝（本命令没有幂等键）', () => {
    const before = sha(SRC_BOOK);
    const r = run(['book-seams', '--apply', '--pick', String(PAIR_NO), '--idem', 'seam-8']);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('不写盘');
    expect(sha(SRC_BOOK)).toBe(before);
  });

  it('书目不全（缺一本）⇒ 清单变少但仍能算，不崩（`--json` 也照旧）', () => {
    const missing = 'book-wifi7';
    const hidden = path.join(TMP, 'hidden');
    fs.mkdirSync(hidden, { recursive: true });
    fs.renameSync(path.join(PROJDIR, missing), path.join(hidden, missing));
    const j = JSON.parse(run(['book-seams', '--json']).out);
    expect(j.ok).toBe(true);
    expect(j.pairsCount).toBeLessThan(10);
    fs.renameSync(path.join(hidden, missing), path.join(PROJDIR, missing));
    expect(JSON.parse(run(['book-seams', '--json']).out).pairsCount).toBe(10);
  });
});

/* 一条**常量**断言：卡上钉死的那一对的 sha 是写前状态（撤销后必须回到这里）。
 * 它不是"抄了一份读数"——它是判据：真实数据一变，这条会先红，提醒"书被改过了，卡上的读数要重取"。 */
it('书间落盘试跑锚点：src 书写前 sha256 与卡一致（数据变了就要重取读数）', () => {
  expect(shaOf(fs.readFileSync(path.join(REAL_PROJECTS, SRC_BOOK, SRC_BOOK + '.json')))).toBe(
    'b23322468a13a44f5718e9b544b9334f998ee5b4f328e8e2d93888f26d7fa768');
});
