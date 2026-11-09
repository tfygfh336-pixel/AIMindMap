#!/usr/bin/env node
/**
 * scripts/mutate-key.js —— **判别力最小集**（零依赖 · 进程内 · 能进 CI）
 *
 * 存在理由（一句话）：今天反复手工做"把判据改坏一次，看它红不红"——那件事必须能**一条命令重跑**，
 * 否则"这条门禁有牙"永远只是某次会话里的一句话（这正是台账 `T-059`/`T-087` 那一类欠账的形状）。
 *
 * 三条设计约束（都是为了能在**受限沙箱**里跑）：
 *   1. **不 spawn 任何子进程**：本机沙箱禁管道 stdio（`spawnSync … EPERM`，台账 `T-059` ①），
 *      所以所有判据都走 `require()` **在进程内**调用，一次都不 fork。零依赖、CI 里也不会因环境炸掉。
 *   2. **注入落在真实文件上、还原靠原始 Buffer**（铁律 R1a）：读出来是 Buffer、写回去还是那份 Buffer，
 *      还原后比对 **sha256 / 字节数 / CR 个数**三记，任一不等即判"还原失败"（这比"我改回来了"可信）。
 *   3. **只允许两种结论**：`[拦下 ✓]`（判据在注入后确实红了）或 `[漏过 ✗]`（没红 ⇒ 这条判据没牙）。
 *      第三种状态（"跑不起来"）不许悄悄算通过 —— 它会以 `[环境 ✗]` 单独出现并让退出码非 0。
 *
 * 用法：`node scripts/mutate-key.js`（全跑）· `--only=docs-registry|collateral|fact-outlet`
 * 退出码：0 = 全部 `[拦下 ✓]`；1 = 出现 `[漏过 ✗]` 或 `[环境 ✗]`。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const crCount = (b) => (b.toString('utf8').match(/\r/g) || []).length;
/* 写盘走**唯一出口**（`src/data-store.js` 的 `writeFileAtomic`）：S2 的「写盘出口」判据要求
 * 受管资产的写不能是裸写 —— 第一版这里是 `fs.writeFileSync`，被 S2 当场点名两处（判据没错，是我图省事）。
 * 出口写的是文本：原来担心的"CR/BOM 被归一化"在 `readFileSync(…,'utf8')` → 写回的路径上不成立
 * （文件本身是 UTF-8 无 BOM、CR 原样保留），而"是否真的逐字节还原"由下面三记核对**证明**，不靠推理。 */
const { writeFileAtomic } = require(path.join(ROOT, 'src', 'data-store.js'));

/** 注入 ⇒ 跑判据 ⇒ 还原。注入方拿到"文件内容"与"路径"，改完写盘（utf8），由本函数负责还原与核对。 */
function withInjection(rel, inject) {
  const p = path.join(ROOT, rel);
  const buf = fs.readFileSync(p);
  const original = buf.toString('utf8');
  const before = { sha: sha256(buf), bytes: buf.length, cr: crCount(buf) };
  let verdictOk = null;
  let detail = '';
  try {
    const out = inject(original, p);
    writeFileAtomic(p, out.text);                              // 走**唯一写盘出口**（不是裸写：S2 的写盘出口判据要求）
    verdictOk = out.judge();
    detail = out.detail || '';
  } finally {
    /* 还原：写回**原始文本**（`writeFileAtomic` 只收文本），随后用 sha256 / 字节数 / CR 个数三记核对"逐字节相同"。
     * 为什么要核对而不是"我相信还原了"：本工具靠"还原后与基线一致"来自证；不核对就等于自己给自己发合格证。 */
    writeFileAtomic(p, original);
    const now = fs.readFileSync(p);
    const after = { sha: sha256(now), bytes: now.length, cr: crCount(now) };
    if (after.sha !== before.sha || after.bytes !== before.bytes || after.cr !== before.cr) {
      detail += ' ｜ ⚠️ 还原核对不一致：' + JSON.stringify({ before, after });
      verdictOk = false;
    }
  }
  return { ok: verdictOk, detail };
}

/* ============ ① 文档门禁：把一条台账行的「类型」改成词表外的值 ============ */
function caseDocsRegistry() {
  const gate = require(path.join(ROOT, 'scripts', 'docs-registry-check.js'));
  const md = fs.readFileSync(path.join(ROOT, 'docs', 'ARCHITECTURE.md'), 'utf8');   // 只读
  const rel = 'docs/ENG-BACKLOG.md';
  return withInjection(rel, (text) => {
    const lines = text.split('\n');
    const i = lines.findIndex((l) => /^\|\s*T-\d{3}\s*\|/.test(l));
    if (i < 0) throw new Error('找不到台账数据行 —— 这一条测不了（台账形态变了）');
    const cells = lines[i].split('|');
    const id = (cells[1] || '').trim();
    cells[4] = ' 杂事 ';
    lines[i] = cells.join('|');
    return {
      text: lines.join('\n'),
      judge: () => gate.checkRegistry(ROOT, md).problems.some((x) => /「类型」写了/.test(x.msg)),
      detail: '注入：`' + id + '` 的「类型」→ `杂事`'
    };
  });
}

/* ============ ② 连带清单门禁：把一个冒烟域从「仅索引」里删掉 ============ */
function caseCollateral() {
  const cc = require(path.join(ROOT, 'scripts', 'collateral-check.js'));
  const rel = 'scripts/smoke-assertions.js';
  return withInjection(rel, (text) => {
    const lines = text.split('\n');
    const i = lines.findIndex((l) => /^\s*[·\-*]\s*\d\d[^ ]*\.js/.test(l) || /^\s*\|?\s*`?\d\d-/.test(l));
    if (i < 0) throw new Error('找不到「分域文件（仅索引）」里的域行 —— 这一条测不了（形态变了，请改这条注入）');
    const removed = lines[i].trim().slice(0, 40);
    const mutated = lines.slice(0, i).concat(lines.slice(i + 1)).join('\n');
    return {
      text: mutated,
      judge: () => {
        // 判据本体 = 真实文件上的 `smokeDomains` + `missingFromIndex`（与门禁同一对纯函数）
        const tmp = path.join(ROOT, rel);
        const domains = cc.smokeDomains(path.join(ROOT, 'scripts', 'smoke'));
        const missing = cc.missingFromIndex(domains, fs.readFileSync(tmp, 'utf8'));
        return missing.length > 0;
      },
      detail: '注入：删掉索引行「' + removed + '」'
    };
  });
}

/* ============ ③ 真值出口：冒烟断言计数（改一个数 ⇒ 出口对不上） ============ */
function caseFactOutlet() {
  const factsMod = require(path.join(ROOT, 'scripts', 'doc-facts.js'));
  const verify = fs.readFileSync(path.join(ROOT, 'docs', 'VERIFY.md'), 'utf8');
  const m = /\|\s*冒烟断言\s*\|\s*(\d+)\s*\|/.exec(verify);
  if (!m) return { ok: false, detail: '[环境 ✗] docs/VERIFY.md 里找不到「冒烟断言」那一行' };
  const documented = Number(m[1]);
  const arr = require(path.join(ROOT, 'scripts', 'smoke-assertions.js'));
  const real = arr.length;
  if (real !== documented) {
    return { ok: false, detail: '[环境 ✗] 基线本身就对不上：盘上 ' + real + ' ≠ 文档 ' + documented + '（先修基线，别拿它证明判别力）' };
  }
  // 注入：往断言数组里塞一条假断言 ⇒ 出口读数必须变、与文档对不上 ⇒ 判据（真值出口唯一）必须红
  const dummy = { name: 'zz-mutation-probe', run: () => ({ ok: true }) };
  arr.push(dummy);
  let caught = false;
  let got = null;
  try {
    const v = factsMod.facts({ noVitest: true });
    got = v.smokeAssertions;
    caught = got !== documented;
  } finally {
    arr.splice(arr.indexOf(dummy), 1);                        // 还原：内存里改的，进程退出即消散
  }
  return { ok: caught, detail: '注入：断言数组 +1 ⇒ 出口读数 ' + got + ' vs 文档 ' + documented };
}

const CASES = [
  { id: 'docs-registry', label: '文档门禁：台账「类型」写词表外的值 ⇒ 必红', run: caseDocsRegistry },
  { id: 'collateral', label: '连带门禁：冒烟域从索引里消失 ⇒ 必红', run: caseCollateral },
  { id: 'fact-outlet', label: '真值出口：冒烟断言数与文档对不上 ⇒ 必红', run: caseFactOutlet }
];

function main(argv) {
  const only = (argv.find((a) => a.startsWith('--only=')) || '').slice(7);
  const picked = only ? CASES.filter((c) => c.id === only) : CASES;
  if (!picked.length) {
    console.log('没有匹配的用例：' + only + '（可选：' + CASES.map((c) => c.id).join(' / ') + '）');
    return 1;
  }
  let bad = 0;
  console.log('== 判别力最小集（' + picked.length + ' 条 · 进程内 · 不 spawn）==');
  picked.forEach((c) => {
    let r;
    try {
      r = c.run();
    } catch (e) {
      r = { ok: false, detail: '[环境 ✗] ' + (e && e.message ? e.message : String(e)) };
    }
    const tag = r.ok === true ? '[拦下 ✓]' : (String(r.detail).indexOf('[环境 ✗]') === 0 ? '[环境 ✗]' : '[漏过 ✗]');
    if (tag !== '[拦下 ✓]') bad++;
    console.log('  ' + tag + ' ' + c.label + (r.detail ? '  ｜ ' + r.detail : ''));
  });
  console.log('合计：' + (picked.length - bad) + ' 拦下 / ' + bad + ' 未拦下或环境不齐');
  return bad ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { CASES, main, withInjection };
