#!/usr/bin/env node
/* ============================================================
 * scripts/criteria-audit.js —— 判据真值表（卡 tmw59rv0u）
 * ------------------------------------------------------------
 * 干什么：把 `docs/ACCEPTANCE-CRITERIA.md` 里的**全部 V 编号**逐条拿 `verify-all --perturb <id>` 跑一遍，
 * 输出一张机器生成的表：
 *
 *   编号 | 正例 | 注入后 | 判定
 *
 * 判定四档：
 *   · **双向**   正例 PASS + 注入 FAIL（这条判据不是恒真）
 *   · **弱**     正例 PASS + 注入也 PASS（注入没被抓到 ⇒ 只有正例过）
 *   · **放弃**   文档里标了「放弃」（要真窗口/真 DOM，headless 判不了）
 *   · **无注入点** 该编号在 verify-all 里没有对应检查（`--perturb` 直接说"没有这条判据"）
 *
 * 三条纪律（都是踩过的坑）：
 *   ① **数唯一编号，不数行**：同一个编号在主库表与弱判据台账各出现一次，数行会把 41 数成 76；
 *   ② **档数之和必须自洽**：双向+弱+放弃+无注入点 == 表行数 == 唯一编号数，否则退出码 1（自检红）；
 *   ③ **不写文档**：只读 `ACCEPTANCE-CRITERIA.md`，账由人统一落（本脚本不碰 §8/§2.1）。
 *
 * 用法：
 *   node scripts/criteria-audit.js                 # 全量，人读表格
 *   node scripts/criteria-audit.js --only V-016,V-040
 *   node scripts/criteria-audit.js --json          # 机器读（含 counts / timing / rows）
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DOC = path.join(ROOT, 'docs', 'ACCEPTANCE-CRITERIA.md');
const VERIFY = path.join(ROOT, 'scripts', 'verify-all.js');
const JSONL = path.join(ROOT, '.review', 'criteria-audit.jsonl'); // 每次跑追加一行（基线时间戳一起落）


const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const wantDiff = args.includes('--diff');
const onlyIdx = args.indexOf('--only');
const onlyIds = onlyIdx >= 0 ? String(args[onlyIdx + 1] || '').split(',').map((s) => s.trim()).filter(Boolean) : null;

/** 扫文档：唯一编号 + 该行是否标了「放弃」 */
function scanDoc() {
  const text = fs.readFileSync(DOC, 'utf8');
  const rows = text.split(/\r?\n/).filter((l) => /^\| V-\d{3} \|/.test(l));
  const ids = [];
  const giveUp = new Set();
  for (const line of rows) {
    const id = /^\| (V-\d{3}) \|/.exec(line)[1];
    if (ids.indexOf(id) < 0) ids.push(id);
    if (line.indexOf('放弃') >= 0) giveUp.add(id);
  }
  ids.sort();
  return { ids, giveUp, rowCount: rows.length };
}

/** 跑一条：返回 {正面, 注入后} 的原始判定 */
function probe(id) {
  const r = spawnSync(process.execPath, [VERIFY, '--perturb', id], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  const out = String((r.stdout || '') + (r.stderr || ''));
  if (/没有这条判据/.test(out)) return { kind: '无注入点', raw: 'verify-all 里没有这条检查' };
  const line1 = (out.split(/\r?\n/).find((l) => /^① 正常跑/.test(l)) || '').trim();
  const line2 = (out.split(/\r?\n/).find((l) => /^② 注入后必须红/.test(l)) || '').trim();
  const line3 = (out.split(/\r?\n/).find((l) => /^③ 结论/.test(l)) || '').trim();
  if (!line1) return { kind: '无注入点', raw: '输出里没有 ① 行（脚本可能报错）' };
  const normalOk = /PASS|报数/.test(line1);            // warn 档正常跑可能是"报数"
  const injectedCaught = /FAIL/.test(line2) && !/PASS ✗/.test(line2);
  if (/已红/.test(line3)) return { kind: '已红', raw: '真实违规在册（非恒真；反向控制待清账后复验）' };
  if (normalOk && injectedCaught) return { kind: '双向', raw: line3.replace(/^③ 结论\s*/, '') };
  if (normalOk && !injectedCaught) return { kind: '弱', raw: '注入没被抓到：' + line2.replace(/^② 注入后必须红\s*/, '') };
  return { kind: '弱', raw: '正常跑就不 PASS：' + line1.replace(/^① 正常跑\s*/, '') };
}

function main() {
  const t0 = Date.now();
  const { ids, giveUp, rowCount } = scanDoc();
  let targets = onlyIds ? ids.filter((id) => onlyIds.includes(id)) : ids;
  /* --only 里点名了文档中没有的编号 ⇒ 也要占一行（判 无注入点），不许静默丢掉 */
  const unknown = onlyIds ? onlyIds.filter((id) => ids.indexOf(id) < 0) : [];
  targets = targets.concat(unknown);

  const rows = [];
  for (const id of targets) {
    const started = Date.now();
    let r;
    if (ids.indexOf(id) < 0) r = { kind: '无注入点', raw: '文档里没有这个编号（--only 点名了不存在的判据）' };
    else if (giveUp.has(id)) r = { kind: '放弃', raw: '文档标注：要真窗口/真 DOM，headless 判不了' };
    else r = probe(id);
    rows.push({ id, kind: r.kind, raw: String(r.raw || '').slice(0, 120), ms: Date.now() - started });
  }

  const counts = { '双向': 0, '弱': 0, '已红': 0, '放弃': 0, '无注入点': 0 };
  for (const r of rows) counts[r.kind] += 1;
  const sum = counts['双向'] + counts['弱'] + counts['已红'] + counts['放弃'] + counts['无注入点'];

  /* ② 自检三等式：档数之和 == 表行数 == 唯一编号数（只对全量跑有意义） */
  const full = !onlyIds;
  const selfCheck = full
    ? (sum === rows.length && rows.length === ids.length && rowCount >= ids.length)
    : true;

  const elapsed = Date.now() - t0;
  const med = (() => {
    const a = rows.map((r) => r.ms).sort((x, y) => x - y);
    if (!a.length) return 0;
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
  })();

  const record = {
    at: new Date().toISOString(),
    baseline: {
      verifyAllMtime: fs.statSync(VERIFY).mtime.toISOString(),
      docMtime: fs.statSync(DOC).mtime.toISOString()
    },
    doc: path.relative(ROOT, DOC),
    uniqueIds: ids.length,
    docRows: rowCount,
    audited: rows.length,
    counts, sum, selfCheck,
    timing: { totalMs: elapsed, medianMs: med },
    rows
  };

  /* 每次跑追加一行（带基线时间戳），--diff 跟上一条比对点名变了哪几条 */
  let prev = null;
  try {
    const lines = fs.readFileSync(JSONL, 'utf8').split(/\r?\n/).filter(Boolean);
    if (lines.length) prev = JSON.parse(lines[lines.length - 1]);
  } catch (e) { prev = null; }
  try {
    fs.mkdirSync(path.dirname(JSONL), { recursive: true });
    fs.appendFileSync(JSONL, JSON.stringify(record) + '\n', 'utf8');
  } catch (e) { /* 写不进去不影响结论 */ }
  const diff = (() => {
    if (!prev || !prev.rows) return null;
    const oldMap = {};
    for (const r of prev.rows) oldMap[r.id] = r.kind;
    const changed = [];
    for (const r of rows) if (oldMap[r.id] && oldMap[r.id] !== r.kind) changed.push(r.id + "：" + oldMap[r.id] + " → " + r.kind);
    return { at: prev.at, changed };
  })();

  if (wantJson) {
    console.log(JSON.stringify(Object.assign({ diff }, record), null, 2));
    process.exit(selfCheck ? 0 : 1);
  }

  console.log('== 判据真值表（机器生成，勿手改）==');
  console.log('编号    ｜ 正例 | 注入后 | 判定');
  for (const r of rows) {
    const pos = r.kind === '无注入点' ? '—' : 'PASS';
    const inj = r.kind === '双向' ? 'FAIL ✓' : (r.kind === '弱' ? 'PASS ✗' : '—');
    console.log(r.id + ' ｜ ' + pos.padEnd(5) + ' | ' + inj.padEnd(7) + ' | ' + r.kind + (r.kind === '弱' ? '（' + r.raw.slice(0, 60) + '）' : ''));
  }
  console.log('-'.repeat(78));
  console.log('双向 ' + counts['双向'] + ' ｜ 弱 ' + counts['弱'] + ' ｜ 已红 ' + counts['已红'] + ' ｜ 放弃 ' + counts['放弃'] + ' ｜ 无注入点 ' + counts['无注入点']
    + ' ｜ 合计 ' + sum + '（表行 ' + rows.length + ' ｜ 文档唯一编号 ' + ids.length + '）');
  console.log('自检：' + (selfCheck ? 'PASS（档数之和 == 表行数 == 唯一编号数）' : 'FAIL（数字对不上）'));
  console.log('耗时：总 ' + (elapsed / 1000).toFixed(1) + 's ｜ 单条中位数 ' + med + 'ms');
  console.log('基线：runAt ' + record.at + ' ｜ verify-all.js ' + record.baseline.verifyAllMtime + ' ｜ ACCEPTANCE-CRITERIA.md ' + record.baseline.docMtime);
  if (prev) console.log('diff（对上一条 ' + prev.at + '）：' + (diff && diff.changed.length ? diff.changed.join('；') : '无变化'));
  /* --only 是「点名查」：被点到的每一条都必须双向（或已标放弃），否则报红（退出码 1）。
   * 全量跑是「真值表」：弱/无注入点属现状披露，不算红 —— 只要求三档计数自洽。 */
  const bad = rows.filter((r) => r.kind !== '双向' && r.kind !== '放弃' && r.kind !== '已红');
  const namedRed = !!onlyIds && bad.length > 0;
  if (namedRed) console.log('报红：--only 点名的判据里有 ' + bad.map((r) => r.id + '(' + r.kind + ')').join(', '));
  process.exit(selfCheck && !namedRed ? 0 : 1);
}

main();
