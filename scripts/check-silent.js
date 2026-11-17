#!/usr/bin/env node
'use strict';
/* ============================================================
 * scripts/check-silent.js —— **静默测试门禁**（卡 tmwk2qkpy）
 * ------------------------------------------------------------
 * 老板 2026-11-17 两次强调：测试时不要抢屏幕、不要截屏、不要抢键盘鼠标。
 * 这条门禁把"自觉"变成"机械可查"，扫两类硬违规：
 *
 *  A. **禁用 API**：SetForegroundWindow / ShowWindow / mouse_event / CopyFromScreen /
 *     GetCursorPos / keybd_event —— 出现即红（会抢焦点、抢键鼠或全屏抓屏）。
 *  B. **起真窗口**：文件里 spawn/exec 了 electron，却**没有** `--headless-control`
 *     ⇒ 谁跑它谁就在桌面上开真窗口 ⇒ 红。
 *
 * 白名单（两条，都必须写理由，不接受"空理由"）：
 *  1. `scripts/silent-fixture.js` —— 它的 FORBIDDEN 清单**故意**写着这些 API 名（用于自检），
 *     不是违规；只豁免**该文件**。
 *  2. 行级/文件级 `silent-exempt: <理由>` 注释 —— 用于**历史探针**：留档、不用于验收。
 *     理由必须 ≥4 个字符，否则照样红。
 *
 * 用法：
 *   node scripts/check-silent.js            # 人读输出；有违规 ⇒ exit 1
 *   node scripts/check-silent.js --json     # 机器读
 *   node scripts/check-silent.js --root <dir>   # 换扫描根（判别力测试用）
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const valOf = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? (argv[i + 1] || d) : d; };

const SCAN_ROOT = path.resolve(valOf('--root', ROOT));
const JSON_OUT = has('--json');
const SCAN_DIRS = ['scripts', '.review'];

const BANNED = [
  'SetForegroundWindow', 'ShowWindow', 'mouse_event', 'CopyFromScreen', 'GetCursorPos', 'keybd_event',
];
/* silent-fixture.js 是**唯一**允许出现这些字面的文件（它自己就是检查器） */
const SELF_CHECKERS = new Set(['scripts/silent-fixture.js', 'scripts/check-silent.js']);

const SKIP_DIR = new Set(['node_modules', '.git', '.mm-runtime', '.appdata', '.realframe', 'vendor', 'dist']);

function walk(dir, out) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(p, out); }
    else if (e.isFile() && /\.(js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

/* 一行里有没有带理由的豁免 */
function exemptLine(line) {
  const m = /silent-exempt:\s*(.*)$/.exec(line);
  if (!m) return false;
  return m[1].trim().length >= 4;
}

function scan() {
  const files = [];
  for (const d of SCAN_DIRS) {
    const abs = path.join(SCAN_ROOT, d);
    if (fs.existsSync(abs)) walk(abs, files);
  }
  const violations = [];
  const exempted = [];
  let scanned = 0;

  for (const f of files) {
    const r = rel(f);
    if (SELF_CHECKERS.has(r)) continue;
    let src = '';
    try { src = fs.readFileSync(f, 'utf8'); } catch (e) { continue; }
    scanned++;
    const lines = src.split(/\r?\n/);
    const fileExempt = lines.some((l) => /silent-exempt:/.test(l) && exemptLine(l));
    const fileExemptReason = (lines.find((l) => /silent-exempt:/.test(l)) || '').replace(/^.*silent-exempt:\s*/, '').trim();

    /* A. 禁用 API（逐行，支持行内豁免） */
    lines.forEach((line, i) => {
      if (exemptLine(line)) return;
      for (const api of BANNED) {
        if (line.includes(api)) violations.push({ file: r, line: i + 1, kind: 'banned-api', detail: api, text: line.trim().slice(0, 100) });
      }
    });

    /* B. 起 electron 但没有 --headless-control
     * 判据贴着调用点，避免把"文档里写着示例命令"判红：
     *  ① 先把"等于 electron 路径"的变量名找出来（大小写都认：ELECTRON / electron / bin）；
     *  ② 再找 spawn/execFile 的第一个参数是不是这些变量（或字面量里带 electron 路径）。 */
    const elVars = new Set();
    lines.forEach((l) => {
      const m = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(.+)$/.exec(l);
      if (!m) return;
      if (/electron[\\/]dist[\\/]electron|electron\.exe|require\(\s*['"]electron['"]\s*\)/i.test(m[2])) elVars.add(m[1]);
    });
    let spawnsElectron = false;
    for (let i = 0; i < lines.length; i++) {
      const m = /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(\s*([A-Za-z_$][\w$]*|'[^']*'|"[^"]*")/.exec(lines[i]);
      if (!m) continue;
      const arg = m[1];
      const isVar = elVars.has(arg.replace(/['"]/g, ''));
      const isLit = /electron/i.test(arg);
      /* ③ 内联表达式：`spawn(path.join(ROOT,'node_modules/electron/dist/electron.exe'), …)`
       *    —— 变量名和字面量都抓不到，只能看**这一小段调用文本**里有没有 electron 路径。 */
      const inline = /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\([^;]{0,200}?electron/i.test(lines.slice(i, i + 3).join('\n'));
      if (isVar || isLit || inline) { spawnsElectron = true; break; }
    }
    const hasHeadless = src.includes('--headless-control');
    if (spawnsElectron && !hasHeadless) {
      if (fileExempt) exempted.push({ file: r, kind: 'spawn-without-headless', reason: fileExemptReason });
      else violations.push({ file: r, line: 0, kind: 'spawn-without-headless', detail: '起了 electron 但没有 --headless-control', text: '' });
    }
  }
  return { scanned, violations, exempted, files: files.length };
}

const res = scan();
const red = res.violations.length;
const byKind = {};
res.violations.forEach((v) => { byKind[v.kind] = (byKind[v.kind] || 0) + 1; });

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: red === 0, scanned: res.scanned, red, byKind, violations: res.violations, exempted: res.exempted }, null, 1));
  process.exit(red === 0 ? 0 : 1);
}

console.log('== 静默测试门禁（check-silent）==');
console.log('  扫描根：' + SCAN_ROOT);
console.log('  扫描 .js 文件：' + res.scanned + ' 个（' + SCAN_DIRS.join(' / ') + '）');
console.log('  排除：' + [...SELF_CHECKERS].join(' / ') + '（自身即检查器）');
if (red === 0) {
  console.log('  ✅ 无违规');
} else {
  console.log('  ❌ 违规 ' + red + ' 处 ｜ 分类：' + JSON.stringify(byKind));
  res.violations.forEach((v) => {
    console.log('     ✗ ' + v.file + (v.line ? ':' + v.line : '') + '  [' + v.kind + ']  ' + v.detail
      + (v.text ? '  ' + v.text : ''));
  });
}
if (res.exempted.length) {
  console.log('  ℹ 已豁免（历史探针，不用于验收）：' + res.exempted.length + ' 个文件');
  res.exempted.slice(0, 6).forEach((e) => console.log('     · ' + e.file + ' — ' + e.reason.slice(0, 40)));
  if (res.exempted.length > 6) console.log('     · …其余 ' + (res.exempted.length - 6) + ' 个见 --json');
}
console.log(red === 0 ? '  ⇒ 绿：测试不会抢屏幕/抢键鼠' : '  ⇒ 红：先修或写 silent-exempt 理由');
process.exit(red === 0 ? 0 : 1);
