/* .review/tools/ui-token-check.js —— 内联样式赋值统计（只读）
 * ⚠️ 卡面写的是 `_refs/tools/ui-token-check.js`，但**那个路径上的文件被外部删掉了**
 *    （我写完跑过一次，几分钟后 `_refs/` 整个目录消失；同一时段 `renderer/skins/*.css` 被别人改动）
 *    ⇒ 落在 `.review/tools/` 下，避免再被同一波清理带走。
 *
 * 计数口径（只此一处定义）：
 *   · 扫 renderer 下全部 .js（跳过 vendor / node_modules）；
 *   · **先剥注释**（本卡要求"每删一处留一行注释"，注释里必然出现 `style.x = …` 字样，
 *     不剥会把注释当残留内联，读数虚高又误导）；
 *   · 两种形态各计：`el.style.<prop> = …` 每处 1 条；`el.style.cssText = '…'` 里每个 `prop: value` 各 1 条；
 *   · B（颜色类）= background* / color / border* / border-radius / box-shadow / font-size / outline* / fill / stroke；
 *     A（几何）= position / left / top / right / bottom / width / height / max-* / min-* / transform /
 *                 margin / padding / display / flex / gap / z-index / overflow / transition / cursor /
 *                 pointer-events / touch-action / user-select / line-height / white-space / visibility；
 *     其余属性单列 other。
 *
 * 用法：node .review/tools/ui-token-check.js [--at <rev>] [--file a.js,b.js] [--json]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..');

const B_RE = /^(background|background-color|background-image|background-repeat|background-size|background-position|color|border|border-color|border-top|border-right|border-bottom|border-left|border-radius|box-shadow|outline|outline-color|font-size|fill|stroke)$/;
const A_RE = /^(position|left|top|right|bottom|width|height|max-width|max-height|min-width|min-height|transform|margin|margin-top|margin-right|margin-bottom|margin-left|padding|padding-top|padding-right|padding-bottom|padding-left|display|flex|flex-direction|flex-wrap|align-items|justify-content|gap|z-index|overflow|overflow-x|overflow-y|transition|cursor|pointer-events|touch-action|user-select|line-height|white-space|visibility)$/;

function stripComments(src) {
  let out = '', i = 0, q = null;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (q) {
      out += c;
      if (c === '\\') { out += (d || ''); i += 2; continue; }
      if (c === q) q = null;
      i++; continue;
    }
    if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2), stop = end < 0 ? n : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' '); i = stop; continue;
    }
    if (c === '/' && d === '/') {
      const end = src.indexOf('\n', i), stop = end < 0 ? n : end;
      out += src.slice(i, stop).replace(/[^\n]/g, ' '); i = stop; continue;
    }
    if (c === "'" || c === '"' || c === '`') { q = c; out += c; i++; continue; }
    out += c; i++;
  }
  return out;
}

function kebab(s) { return s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()); }
function classify(p) { return B_RE.test(p) ? 'B' : (A_RE.test(p) ? 'A' : 'other'); }

function collect(srcRaw) {
  const src = stripComments(srcRaw);
  const hits = [];
  src.split('\n').forEach((line, i) => {
    const re1 = /\.style\.([A-Za-z][A-Za-z0-9]*)\s*=/g;
    let m;
    while ((m = re1.exec(line))) {
      if (m[1] === 'cssText') continue;
      hits.push({ line: i + 1, prop: kebab(m[1]), form: 'assign' });
    }
    const re2 = /\.style\.setProperty\(\s*['"]([^'"]+)['"]/g;
    while ((m = re2.exec(line))) hits.push({ line: i + 1, prop: m[1], form: 'setProperty' });
  });
  const re3 = /\.style\.cssText\s*=\s*([\s\S]*?);\n/g;
  let m;
  while ((m = re3.exec(src))) {
    const line = src.slice(0, m.index).split('\n').length;
    const decls = m[1].match(/[A-Za-z-]+\s*:\s*[^;'"]+/g) || [];
    decls.forEach((d) => {
      const prop = d.split(':')[0].trim();
      if (!prop) return;
      hits.push({ line, prop, form: 'cssText' });
    });
  }
  return hits;
}

function walkJs(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'vendor' || ent.name === 'node_modules') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJs(p, out);
    else if (ent.name.endsWith('.js')) out.push(p);
  }
  return out;
}

function readSource(abs, rev) {
  if (!rev) return fs.readFileSync(abs, 'utf8');
  const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
  try { return execFileSync('git', ['-C', ROOT, 'show', rev + ':' + rel], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); }
  catch (e) { return null; }
}

const argv = process.argv.slice(2);
const at = argv.indexOf('--at') >= 0 ? argv[argv.indexOf('--at') + 1] : '';
const fileArg = argv.indexOf('--file') >= 0 ? argv[argv.indexOf('--file') + 1] : '';
const asJson = argv.includes('--json');
const files = fileArg ? fileArg.split(',').map((f) => path.resolve(ROOT, f.trim())) : walkJs(path.join(ROOT, 'renderer'), []);

let totB = 0, totA = 0, totO = 0;
const perFile = [];
for (const f of files) {
  const src = readSource(f, at);
  if (src === null) { perFile.push({ file: path.relative(ROOT, f), missing: true }); continue; }
  const hits = collect(src);
  const b = hits.filter((h) => classify(h.prop) === 'B');
  const a = hits.filter((h) => classify(h.prop) === 'A');
  const o = hits.filter((h) => classify(h.prop) === 'other');
  totB += b.length; totA += a.length; totO += o.length;
  perFile.push({ file: path.relative(ROOT, f).replace(/\\/g, '/'), total: hits.length,
    B: b.length, A: a.length, other: o.length, bDetail: b.map((h) => h.line + ':' + h.prop + '(' + h.form + ')') });
}
const res = { at: at || '(worktree)', files: files.length, inlineTotal: totB + totA + totO, B: totB, A: totA, other: totO, perFile };
if (asJson) { console.log(JSON.stringify(res, null, 2)); }
else {
  console.log('== 内联样式赋值统计（只读）==  版本 = ' + res.at);
  console.log('扫描文件数 = ' + res.files);
  console.log('内联样式赋值处数 = ' + res.inlineTotal + '（B 颜色类 ' + res.B + ' ｜ A 几何 ' + res.A + ' ｜ 其它 ' + res.other + '）');
  perFile.filter((x) => !x.missing).sort((x, y) => y.B - x.B).slice(0, 6)
    .forEach((x) => console.log('  B ' + String(x.B).padStart(3) + '  ' + x.file + '（总 ' + x.total + '）'));
}
