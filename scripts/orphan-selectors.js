/* ============================================================
 * scripts/orphan-selectors.js —— **孤儿选择器**静态扫描（卡 tmw94dvz8）
 * ------------------------------------------------------------
 * 事故：`tmw90mtv8` 删了两个按钮，`wireUI()` 里仍给它们绑事件
 * ⇒ `null.addEventListener` 抛 TypeError ⇒ **初始化中断** ⇒ 项目下拉空、树空、画布全白
 * （冒烟域 71 走 `MM.expandAll()`，根本不经过 wireUI，所以是绿的）。
 *
 * 判据：扫渲染层的"按 id 取元素"写法（`$('#x')` / `getElementById('x')` / `querySelector('#x')`），
 * 逐个对照**这个 id 到底存不存在**：
 *   · `renderer/index.html` 里写了 `id="x"` ⇒ 存在；
 *   · 渲染层 JS 里**动态建出来**的也算存在（`el.id = 'x'`、`innerHTML = '…id="x"…'`）；
 *   · 两处都没有 ⇒ **孤儿**。
 * 孤儿里再分两类（这是本判据的关键，不然会淹没在"动态 id"里）：
 *   · **带兜底**（同一行有 `||` / `if (` / `?.` / `!== null`）⇒ 只列清单，不判红；
 *   · **没兜底** ⇒ 真风险（下一步多半就是 `.addEventListener`）⇒ 判红。
 *
 * 只认**静态字面量** id；动态拼接（`$('#' + name)`）判不了 ⇒ 如实跳过，不猜。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

/** html 里出现的 id */
function htmlIds(html) {
  const ids = new Set();
  for (const m of String(html).matchAll(/\bid\s*=\s*("([^"]+)"|'([^']+)'|([^\s>]+))/g)) {
    ids.add(m[2] || m[3] || m[4]);
  }
  return ids;
}

/** JS 里**动态创建**的 id（`el.id = 'x'` / `innerHTML = '… id="x" …'` / `setAttribute('id','x')`） */
function dynamicIds(js) {
  const ids = new Set();
  for (const m of String(js).matchAll(/\.id\s*=\s*['"]([A-Za-z][\w$-]*)['"]/g)) ids.add(m[1]);
  for (const m of String(js).matchAll(/id\s*=\s*\\?["']([A-Za-z][\w$-]*)\\?["']/g)) ids.add(m[1]);
  for (const m of String(js).matchAll(/setAttribute\(\s*['"]id['"]\s*,\s*['"]([A-Za-z][\w$-]*)['"]/g)) ids.add(m[1]);
  return ids;
}

/** 从 js 里取"按 id 取元素"的字面量 */
function jsIdRefs(js) {
  const refs = [];
  const lines = String(js).split(/\r?\n/);
  const pats = [
    /* 单双引号都要认：第一版只认单引号 ⇒ 我注入的 `getElementById("btn-expand")` 没被抓到（假绿） */
    { re: /\$\(\s*['"]#([A-Za-z][\w$-]*)['"]\s*\)/g, kind: '$(#id)' },
    { re: /getElementById\(\s*['"]([A-Za-z][\w$-]*)['"]\s*\)/g, kind: 'getElementById' },
    { re: /querySelector\(\s*['"]#([A-Za-z][\w$-]*)['"]\s*\)/g, kind: 'querySelector(#id)' }
  ];
  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    for (const p of pats) {
      const re = new RegExp(p.re.source, 'g');
      let m;
      while ((m = re.exec(line))) {
        /* 兜底可能写在**下一两行**（`if (sel && …)` / `if (!textEl) return;`）—— 看三行窗口 */
        const win = lines.slice(i, Math.min(lines.length, i + 3)).join(' ');
        const fallback = /\|\||if\s*\(|\?\.|!==\s*null|!=\s*null/.test(win);
        refs.push({ line: i + 1, id: m[1], kind: p.kind, fallback: fallback });
      }
    }
  });
  return refs;
}

function run(root) {
  const base = root || path.resolve(__dirname, '..');
  const htmlPath = path.join(base, 'renderer', 'index.html');
  const html = fs.existsSync(htmlPath) ? fs.readFileSync(htmlPath, 'utf8') : '';
  const ids = htmlIds(html);
  const jsFiles = fs.readdirSync(path.join(base, 'renderer')).filter((f) => f.endsWith('.js'));
  const dyn = new Set();
  const refs = [];
  for (const f of jsFiles) {
    const abs = path.join(base, 'renderer', f);
    const src = fs.readFileSync(abs, 'utf8');
    dynamicIds(src).forEach((x) => dyn.add(x));
    jsIdRefs(src).forEach((r) => refs.push({
      rel: 'renderer/' + f, line: r.line, id: r.id, kind: r.kind, fallback: r.fallback
    }));
  }
  const known = new Set([...ids, ...dyn]);
  const orphans = refs.filter((r) => !known.has(r.id));
  const risky = orphans.filter((r) => !r.fallback);
  return { ok: risky.length === 0, ids: ids.size, dyn: dyn.size, refs: refs.length, orphans: orphans, risky: risky };
}

if (require.main === module) {
  const r = run(process.argv[2]);
  console.log('== 孤儿选择器扫描（按 id 取元素 vs index.html ∪ 动态创建）==');
  console.log('html id ' + r.ids + ' 个 ｜ 动态建出 ' + r.dyn + ' 个 ｜ 代码引用 ' + r.refs + ' 处');
  console.log('孤儿 ' + r.orphans.length + ' 处（带兜底 ' + (r.orphans.length - r.risky.length) + ' ｜ **没兜底 ' + r.risky.length + '**）');
  r.orphans.forEach((o) => console.log('   ' + (o.fallback ? '·' : '✗') + ' ' + o.rel + ':' + o.line
    + '  ' + o.kind + ' → #' + o.id + (o.fallback ? '  （同行有兜底/判空）' : '  ← 取到 null 且没兜底')));
  if (r.risky.length) process.exitCode = 1;
}

module.exports = { run, htmlIds, dynamicIds, jsIdRefs };
