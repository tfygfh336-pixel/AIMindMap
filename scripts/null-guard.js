/* ============================================================
 * scripts/null-guard.js —— **null 实参防线**：`addChildView(null)` 这类调用必须判空（卡 tmw8xol34）
 * ------------------------------------------------------------
 * 事故：`ensureRail()` 改成恒返回 null 之后，`show()` 里仍有一句无判空的
 *   `state.win.contentView.addChildView(state.rail);`
 * ⇒ 一打开侧栏就抛 `TypeError: Error processing argument at index 0, conversion failure from null`
 *   （UnhandledPromiseRejection）。**没有任何用例测到它**，是老板点开侧栏才发现的。
 *
 * 判据（对每个调用点）：
 *   ① 实参是 `null` / `undefined` 字面量 ⇒ 红（一定错）
 *   ② 实参是**可能为 null 的成员**（`x.rail` / `x.view` / `x.panelView` / `x.panel` / `x.ghost` / `x.win`），
 *      且**不在 try 体内**、也没有判空形态（同名 `if (x.rail)` / `x.rail &&` / `!x.rail ||`）⇒ 红
 *   ③ 其余（常量 / 短路兜底 / 已判空 / try 体内）⇒ 放行并标注
 *
 * 「在 try 体内」用**字符级**花括号记账（不是按行猜）—— 第一版按行猜会把整个文件当成"在 try 里"，
 * 结果 13 处全"已包裹"（假绿）。这一步必须准。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const GUARDED_APIS = ['addChildView', 'setBounds', 'setBackgroundColor'];
const MAYBE_NULL_ARG = /\b[A-Za-z_$][\w$]*(?:\.(?:rail|view|panelView|panel|ghost|win))+\b/;

/** 算出"哪些字符区间落在 try 体内"（字符级花括号记账） */
function computeTryRanges(text) {
  const ranges = [];
  const stack = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === 't' && text.startsWith('try', i) && !/[\w$]/.test(text[i - 1] || '')) {
      const m = /^\s*\{/.exec(text.slice(i + 3, i + 40));
      if (m) stack.push({ bodyDepth: depth + 1, from: i });
    }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      while (stack.length && depth < stack[stack.length - 1].bodyDepth) {
        const s = stack.pop();
        ranges.push([s.from, i]);
      }
    }
  }
  while (stack.length) { const s = stack.pop(); ranges.push([s.from, text.length]); }
  return ranges;
}

const inRanges = (pos, ranges) => ranges.some((r) => pos >= r[0] && pos <= r[1]);

/** 一行里是否已有判空形态：`x &&`、`!x ||`、或**同名**的 `if (x)`（必须同名，否则护的不是它） */
function hasGuardBefore(line, argStart, arg) {
  const pre = line.slice(0, argStart);
  const root = ((String(arg || '').match(/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+/) || [''])[0]);
  if (!root) return false;
  const esc = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /* 三种判空形态（都必须**点名同一个表达式**，否则护的是别的东西）：
   *   ① 接收者短路：`state.rail && w.addChildView(state.rail)`
   *   ② 否定兜底：  `!state.rail || w.addChildView(...)`
   *   ③ 同名 if：   `if (state.rail) w.addChildView(state.rail)` */
  return new RegExp(esc + '\\s*&&').test(pre)
    || new RegExp('!{1,2}\\s*' + esc + '\\s*\\|\\|').test(pre)
    || new RegExp('if\\s*\\(\\s*' + esc + '\\s*\\)').test(pre);
}

/**
 * 扫一段源码文本，返回调用点清单。
 * @returns {Array<{rel:string,line:number,api:string,arg:string,status:'ok'|'try'|'unguarded'|'null-literal'}>}
 */
function scanText(text, rel) {
  const src = String(text || '');
  const out = [];
  const tryRanges = computeTryRanges(src);
  const lines = src.split('\n');
  const lineAt = (pos) => src.slice(0, pos).split('\n').length;
  for (const api of GUARDED_APIS) {
    const re = new RegExp('\\.' + api + '\\s*\\(', 'g');
    let m;
    while ((m = re.exec(src))) {
      const argStart = m.index + m[0].length;
      const rest = src.slice(argStart, argStart + 200);
      if (/^\s*\)/.test(rest)) continue;                       // 无参调用
      const arg = (rest.split(/[,)\n]/)[0] || '').trim();
      const line = lineAt(m.index);
      const lineText = lines[line - 1] || '';
      const isNull = /^(null|undefined)\b/.test(arg);
      const maybeNull = MAYBE_NULL_ARG.test(arg);
      const hasFallback = /\|\|/.test(arg) && !/\|\|\s*(undefined|null)\b/.test(arg);
      let status;
      if (isNull) status = 'null-literal';
      else if (/&&|\?\?/.test(arg) || hasFallback) status = 'ok';   // 实参自带短路/兜底
      else if (inRanges(m.index, tryRanges)) status = 'try';
      else if (!maybeNull) status = 'ok';
      else if (hasGuardBefore(lineText, lineText.indexOf('.' + api), arg)) status = 'ok';
      else status = 'unguarded';
      out.push({ rel: rel, line: line, api: api, arg: arg.slice(0, 60), status: status });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/** 扫一组文件（相对路径） */
function scanFiles(root, rels) {
  const rows = [];
  for (const rel of rels) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    rows.push(...scanText(fs.readFileSync(abs, 'utf8'), rel));
  }
  return rows;
}

const DEFAULT_FILES = ['main.js', 'main-dsh-sidebar.js', 'preload.js'];

function run(root) {
  const base = root || path.resolve(__dirname, '..');
  const files = DEFAULT_FILES.concat(
    fs.readdirSync(path.join(base, 'renderer')).filter((f) => f.endsWith('.js')).map((f) => 'renderer/' + f)
  );
  const rows = scanFiles(base, files);
  const bad = rows.filter((r) => r.status === 'unguarded' || r.status === 'null-literal');
  return { ok: bad.length === 0, rows: rows, bad: bad, files: files.length };
}

if (require.main === module) {
  const r = run(process.argv[2]);
  console.log('== null 实参防线（addChildView / setBounds / setBackgroundColor）==');
  console.log('扫了 ' + r.files + ' 个文件，调用点 ' + r.rows.length + ' 处');
  const by = (s) => r.rows.filter((x) => x.status === s).length;
  console.log('  常量/已判空 ' + by('ok') + ' ｜ try 体内 ' + by('try')
    + ' ｜ **未判空 ' + by('unguarded') + '** ｜ null 字面量 ' + by('null-literal'));
  if (r.bad.length) {
    console.log('✗ 未判空的调用点：');
    r.bad.forEach((b) => console.log('   ' + b.rel + ':' + b.line + '  ' + b.api + '( ' + b.arg + ' )  [' + b.status + ']'));
    process.exitCode = 1;
  } else console.log('✓ 全部调用点都判空或在 try/catch 内');
}

module.exports = { run, scanText, computeTryRanges, scanFiles, GUARDED_APIS, DEFAULT_FILES };
