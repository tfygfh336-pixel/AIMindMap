#!/usr/bin/env node
/* ============================================================
 * scripts/check-ledger.js —— 交付台账的**逐条存在性核验**（只读，不写任何数据）
 * ------------------------------------------------------------
 * 为什么要有它：台账里的"产物路径"是最容易腐的一列 —— 目录被删、文件被改名、
 * 路径写成相对别人的工作目录，都会让"我交了"变成一句无法证伪的话。
 * 本脚本把 `docs/交付台账-20261106.md` 的每一行读回来，**逐条 stat**，
 * 不存在的当场列出来（这就是"缺"），并给总数与两组比例。
 *
 * 用法：
 *   node scripts/check-ledger.js           # 人读：缺路径清单 + 总数 + 比例
 *   node scripts/check-ledger.js --json    # 机器读
 *   node scripts/check-ledger.js <台账.md> # 换一份台账（默认 docs/交付台账-20261106.md）
 *
 * 退出码：0 = 台账里所有路径都在；1 = 有缺（**缺就是缺，不许当通过**）。
 * ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const arg = process.argv.slice(2);
const AS_JSON = arg.includes('--json');
const ledgerArg = arg.find((a) => !a.startsWith('--'));
const LEDGER = path.resolve(ROOT, ledgerArg || 'docs/交付台账-20261106.md');

if (!fs.existsSync(LEDGER)) {
  console.error('找不到台账：' + path.relative(ROOT, LEDGER));
  process.exit(2);
}

const text = fs.readFileSync(LEDGER, 'utf8');

/* 只认台账的两张表：以 `| 序号 | `tmw…` |` 开头的行；取「卡号 / 产物路径」两列 */
const rows = [];
for (const line of text.split(/\r?\n/)) {
  if (!/^\|\s*\d+\s*\|\s*`tmw/.test(line)) continue;
  const cells = line.split('|').map((s) => s.trim());   // ['', '1', '`tmw…`', '一句话', '`路径`', '读数', '@owner', '']
  const id = (cells[2] || '').replace(/`/g, '');
  const rawPath = (cells[4] || '').replace(/`/g, '').replace(/\\\|/g, '|').trim();
  const read = (cells[5] || '').trim();
  rows.push({ id, path: rawPath, read, owner: (cells[6] || '').replace(/^\|/, '').trim() });
}

const missing = [];
const present = [];
for (const r of rows) {
  const hasPath = r.path && r.path !== '**缺路径**' && !/^缺/.test(r.path);
  const abs = hasPath ? path.join(ROOT, r.path.replace(/\//g, path.sep)) : null;
  let exists = false;
  try { exists = !!abs && fs.existsSync(abs); } catch (e) { exists = false; }
  if (!hasPath) missing.push({ id: r.id, path: '(缺路径)', why: 'note 里找不到产物路径' });
  else if (!exists) missing.push({ id: r.id, path: r.path, why: '路径当天不存在' });
  else present.push({ id: r.id, path: r.path, hasRead: !!r.read && r.read !== '—' });
}

const total = rows.length;
const ratio = (n) => (total ? ((n / total) * 100).toFixed(1) + '%' : 'n/a');
/* 能验 = 路径存在 **且** 读数非空（与台账的分组口径一致；只查路径是必要条件，不是充分条件） */
const verifiable = present.filter((r) => r.hasRead).length;

if (AS_JSON) {
  console.log(JSON.stringify({
    ledger: path.relative(ROOT, LEDGER), total,
    present: present.length, verifiable, missing: missing.length,
    presentRate: ratio(present.length), verifiableRate: ratio(verifiable), missingRate: ratio(missing.length),
    missingList: missing,
  }, null, 1));
  process.exit(missing.length ? 1 : 0);
}

console.log('=== 交付台账核验：' + path.relative(ROOT, LEDGER) + ' ===');
console.log('台账总条数：' + total);
console.log('路径存在：' + present.length + '（' + ratio(present.length) + '）');
  console.log('其中「能验」= 路径在 且 读数非空：' + verifiable + '（' + ratio(verifiable) + '）');
console.log('缺：' + missing.length + '（' + ratio(missing.length) + '）');
if (missing.length) {
  console.log('\n缺路径清单：');
  for (const m of missing) console.log('  [缺] ' + m.id + '  ' + m.path + '  —— ' + m.why);
} else {
  console.log('\n✓ 台账里每一条产物路径当天都存在');
}
process.exit(missing.length ? 1 : 0);
