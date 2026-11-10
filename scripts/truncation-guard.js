/* ============================================================
 * scripts/truncation-guard.js —— **截断防护**：源码被写成几个字节时必须红（卡 tmw5d9r3q）
 * ------------------------------------------------------------
 * 事故：`scripts/collateral-check.js` 被写成 **4 字节 `utf8`**（主仓与副本都是，mtime 02:57:40），
 * HEAD 里本来是 192143 B。`node --check` 对"`utf8` 这四个字符"其实是**合法的**（当变量名），
 * 所以编译不报错；只有"它本来是个大文件"这个人知道坏了 —— 这种坏法**没有任何门禁拦得住**。
 *
 * 两条判据（都只对**源码文件**生效，范围见 SCAN_RULES）：
 *   ① **截断**：`size < MIN_BYTES(200)` **或** 内容精确匹配
 *      `/^(utf8|utf-8|ascii|base64|buffer)$/i` ⇒ 红，点名文件 + 字节数；
 *   ② **写盘调用形态**（4 字节事故的直接成因）：`writeFileSync(path, 'utf8')` 这类
 *      **第二参就是 encoding、没有内容** —— 也就是说把 encoding 名当内容写进去了 ⇒ 红。
 *
 * 为什么阈值是 200 B：本仓最小的真实 `.js` 是几十行的短脚本（如 `scripts/smoke/ui-fix-judge.js`
 * ≈1.6 KB）；200 B 低于任何一个能通过 `node --check` 且有意义的源码。且只在 `.js` 上生效
 * ⇒ `.gitignore`（3 行）这类非 `.js` 文件不会误报。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const syncGuard = require('../src/sync-guard.js');

const ROOT = path.resolve(__dirname, '..');

/** 判据①的范围：只扫这些目录/文件下的 `.js`（不扫 `.review/`、不扫 node_modules） */
const SCAN_RULES = [
  { dir: 'scripts', ext: '.js' },
  { dir: 'src', ext: '.js' },
  { dir: 'cli', ext: '.js' },
  { dir: 'renderer', ext: '.js' }
];
const SCAN_FILES = ['main.js', 'preload.js', 'main-dsh-sidebar.js'];

/* 阈值与编码名**只有一处**：`scripts/sync-guard.js`（同步前的同一判据）。这里直接复用，
 * 避免第二份实现悄悄漂移（本仓的纪律：同一事实不许两处表达）。 */
const MIN_BYTES = syncGuard.MIN_BYTES;
const ENCODINGS = syncGuard.ENCODINGS;
const ENCODING_ONLY = new RegExp('^(' + [...ENCODINGS, 'buffer'].join('|') + ')$', 'i');

/** 递归收集 `.js`（跳过 node_modules / .review / backups / vendor） */
function collect(root) {
  const out = [];
  const skip = new Set(['node_modules', '.review', 'backups', 'vendor', '.git', '.staging', '.mm-runtime', '.realframe', '.appdata']);
  const walk = (abs) => {
    let ents;
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (skip.has(e.name)) continue;
      const p = path.join(abs, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) out.push(p);
    }
  };
  for (const r of SCAN_RULES) walk(path.join(root, r.dir));
  for (const f of SCAN_FILES) {
    const p = path.join(root, f);
    if (fs.existsSync(p) && p.endsWith('.js')) out.push(p);
  }
  return [...new Set(out)];
}

/**
 * 判据①：截断 / 内容恰为 encoding 名。
 * @param {Array<{rel:string, size:number, text:string}>} files
 * @returns {Array<{kind:string, rel:string, msg:string}>}
 */
function scanTruncated(files) {
  const problems = [];
  for (const f of files || []) {
    const size = Number(f.size) || 0;
    const text = String(f.text == null ? '' : f.text).trim();
    if (ENCODING_ONLY.test(text)) {
      problems.push({ kind: 'encoding-as-content', rel: f.rel, msg: '内容恰为 encoding 名「' + text + '」（' + size + ' B）—— 典型的"把 encoding 当内容写"事故' });
      continue;
    }
    if (size < MIN_BYTES) {
      problems.push({ kind: 'truncated', rel: f.rel, msg: '只有 ' + size + ' B（阈值 ' + MIN_BYTES + ' B）—— 疑似被截断成一句 encoding' });
    }
  }
  return problems;
}

/** 判据②的形态：writeFileSync / writeFile / appendFileSync 的**第二参是 encoding 字面量** */
const WRITE_CALL = /\b(writeFileSync|writeFile|appendFileSync|appendFile)\s*\(\s*([^,]+?)\s*,\s*(['"])(utf8|utf-8|ascii|base64|buffer|hex|latin1|ucs2|utf16le)\3/g;

/**
 * 判据②：静态扫「把 encoding 当内容写」的调用形态。
 * 允许的形态是 `writeFileSync(p, data, 'utf8')`（第三参才是 encoding）；
 * 只要出现 `writeFileSync(p, 'utf8')`（**第二参就是 encoding**、且不是第三参）⇒ 红。
 * @param {Array<{rel:string, text:string}>} files
 * @returns {Array<{kind:string, rel:string, msg:string}>}
 */
function scanWriteCalls(files) {
  const problems = [];
  for (const f of files || []) {
    const lines = String(f.text == null ? '' : f.text).split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;            // 注释行不算
      const re = new RegExp(WRITE_CALL.source, 'g');
      let m;
      while ((m = re.exec(line))) {
        /* 跳过"调用形态本身写在字符串里"的情况（引号奇偶判断）—— sync-guard.js 的说明文字里
         * 就有一句 `writeFileSync(p, "utf8")`，那不是真调用，不能算红。 */
        const before = line.slice(0, m.index);
        const quotes = (before.match(/['"`]/g) || []).length;
        if (quotes % 2 === 1) continue;
        problems.push({
          kind: 'encoding-as-content',
          rel: f.rel,
          line: i + 1,
          msg: '第 ' + (i + 1) + ' 行 `' + m[0].slice(0, 80) + '` —— 第二参是 encoding 字面量，疑似把 encoding 当内容写'
        });
      }
    });
  }
  return problems;
}

/** 读盘并跑两条判据（供 G8 / verify 直接调） */
function run(root) {
  const base = root || ROOT;
  const files = collect(base).map((abs) => {
    let text = '';
    let size = 0;
    try { const b = fs.readFileSync(abs); size = b.length; text = b.toString('utf8'); } catch (e) { /* ignore */ }
    return { rel: path.relative(base, abs).replace(/\\/g, '/'), size, text };
  });
  const problems = scanTruncated(files).concat(scanWriteCalls(files));
  return { ok: problems.length === 0, scanned: files.length, problems };
}

if (require.main === module) {
  const r = run(process.argv[2] || ROOT);
  console.log('== 截断防护（T1/G8）==');
  console.log('扫了 ' + r.scanned + ' 个 .js 文件（scripts/ src/ cli/ renderer/ + main.js、preload.js、main-dsh-sidebar.js）');
  if (r.ok) console.log('✓ 通过：没有截断文件、没有"把 encoding 当内容写"的调用形态');
  else {
    console.log('✗ 有 ' + r.problems.length + ' 处问题：');
    r.problems.forEach((p) => console.log('   [' + p.kind + '] ' + p.rel + ' —— ' + p.msg));
    process.exitCode = 1;
  }
}

module.exports = { run, scanTruncated, scanWriteCalls, collect, MIN_BYTES, ENCODING_ONLY, SCAN_RULES, SCAN_FILES };
