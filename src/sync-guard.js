/* scripts/sync-guard.js — 同步前的源文件体检（卡 tmw5bxcqc 衍生）
 * ------------------------------------------------------------
 * 背景（真实事故，不是假想）：一次 `fs.writeFileSync(path, 'utf8')` 把
 * `scripts/collateral-check.js` 写成 4 字节（内容恰是编码名 `utf8`），
 * 而**同步工具没有前置检查**，把这个 4 字节忠实复制到了第二份副本 ——
 * 写错只坏一处，同步把它变成了两处。
 *
 * 本模块只回答一个问题：**这个文件能不能被当作"源"同步出去**。
 * 拒绝条件（任一命中即拒）：
 *   ① 体积 < 200 B（第一方代码/文档都不该这么小）；
 *   ② 去掉首尾空白后，内容恰好是一个**编码名**（utf8 / utf-8 / ascii / latin1 / base64 / hex / binary）
 *      —— 这正是 `writeFileSync(p, 'utf8')` 事故的指纹；
 *   ③ 文件不存在 / 读不了。
 *
 * 用法：
 *   node scripts/sync-guard.js <file...>       # exit 0 全部可同步；exit 1 有拒项并点名
 * 同步工具（无论在哪台机器、哪份脚本里）在复制**之前**必须调本模块的 `checkFile()`。
 */
'use strict';
const fs = require('fs');

const ENCODINGS = new Set(['utf8', 'utf-8', 'ascii', 'latin1', 'binary', 'base64', 'hex', 'ucs2', 'utf16le']);
const MIN_BYTES = 200;

/** @returns {{ok:boolean, reason?:string, bytes?:number}} */
/**
 * @param {string} file
 * @param {{minBytes?:number}} [opts]
 *   `minBytes`：体积下限。默认 `MIN_BYTES`（第一方代码/文档同步用，<200 B 必拒）。
 *   **用户资产要显式传 0**（见 `src/markdown.js` 把图片/附件复制进项目那条路径）：
 *     理由——本模块的下限与"内容恰是编码名"两条判据，防的是 `writeFileSync(p,'utf8')`
 *     把一份**代码/文档**写成 4 字节；而**用户图片** 13 B（1×1 PNG 或测试夹具）是完全合法的，
 *     拿 200 B 去卡它 = 把正常素材判成坏文件。传 0 之后仍保留：不可读、内容恰是编码名 两条判据。
 */
function checkFile(file, opts) {
  const minBytes = (opts && typeof opts.minBytes === 'number' && opts.minBytes >= 0) ? opts.minBytes : MIN_BYTES;
  let st;
  try { st = fs.statSync(file); }
  catch (e) { return { ok: false, reason: '读不了：' + ((e && e.message) || e) }; }
  /* 大文件不整读：node.exe 这类几十 MB 的二进制读进内存只为看一眼"是不是 4 字节"，代价不成比例。
   * 口径不变：< 200 B 必拒；≥200 B 的文件只读**头 200 字节**判"是否恰是编码名"。 */
  if (st.size < minBytes) {
    let buf;
    try { buf = fs.readFileSync(file); } catch (e) { return { ok: false, reason: '读不了：' + ((e && e.message) || e) }; }
    const t = buf.toString('utf8').trim().toLowerCase();
    if (ENCODINGS.has(t)) {
      return { ok: false, bytes: buf.length, reason: '内容恰是编码名「' + t + '」—— 这正是 writeFileSync(p, "utf8") 事故的指纹' };
    }
    return { ok: false, bytes: buf.length, reason: '体积 ' + buf.length + ' B < ' + minBytes + ' B（疑似被写成了占位内容）' };
  }
  const head = Buffer.alloc(Math.min(200, st.size));
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
  const t = head.toString('utf8').trim().toLowerCase();
  if (st.size <= 200 && ENCODINGS.has(t)) {
    return { ok: false, bytes: st.size, reason: '内容恰是编码名「' + t + '」—— 这正是 writeFileSync(p, "utf8") 事故的指纹' };
  }
  return { ok: true, bytes: st.size };
}

function checkAll(files) {
  const out = [];
  for (const f of files) out.push(Object.assign({ file: f }, checkFile(f)));
  return out;
}

/** 目录级体检：递归检查**每一个文件**（空目录不算错误；不可读的子目录直接拒）。
 *  给 `cpSync(..., {recursive:true})` 这种"整棵树搬过去"的调用点用。 */
function checkTree(dir) {
  const bad = [];
  const walk = (d) => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); }
    catch (e) { bad.push({ file: d, reason: '读不了目录：' + ((e && e.message) || e) }); return; }
    for (const e of ents) {
      const p = require('path').join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { const r = checkFile(p); if (!r.ok) bad.push({ file: p, reason: r.reason, bytes: r.bytes }); }
    }
  };
  walk(dir);
  return { ok: bad.length === 0, bad };
}

/** 复制一个文件：**先体检源文件**，不合格就抛（调用方拿非零退出，不打印一句继续跑）。 */
function copyGuarded(src, dst, opts) {
  /* `opts` 有两个消费者，必须分开喂：
   *   · 体检（checkFile）吃 `{minBytes}`；
   *   · 复制（fs.copyFileSync）吃 `{mode}`。
   * ⚠️ 踩过：直接把 `{minBytes:0}` 转给 copyFileSync ⇒ `mode must be int32 or null/undefined`
   *    （Node 把整个对象当 mode 解析）。所以带 minBytes 的 opts **不进** fs。 */
  const r = checkFile(src, opts);
  if (!r.ok) {
    const e = new Error('拒绝同步：源 ' + src + ' 不合格 —— ' + r.reason);
    e.code = 'SYNC_GUARD_REFUSED';
    throw e;
  }
  const fsOpts = (opts && typeof opts.minBytes === 'number') ? undefined : opts;
  return fs.copyFileSync(src, dst, fsOpts);
}

/** 递归复制一棵树：先 checkTree（任一文件不合格就抛），再 cpSync。 */
function copyTreeGuarded(src, dst, opts) {
  const r = checkTree(src);
  if (!r.ok) {
    const e = new Error('拒绝同步：源目录 ' + src + ' 里有 ' + r.bad.length + ' 个不合格文件 —— '
      + r.bad.slice(0, 3).map((b) => b.file + '（' + b.reason + '）').join(' ｜ '));
    e.code = 'SYNC_GUARD_REFUSED';
    throw e;
  }
  return fs.cpSync(src, dst, opts);
}

module.exports = { checkFile, checkAll, checkTree, copyGuarded, copyTreeGuarded, MIN_BYTES, ENCODINGS };

if (require.main === module) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('用法：node scripts/sync-guard.js <file...>'); process.exit(2); }
  const rows = checkAll(files);
  rows.forEach((r) => console.log((r.ok ? '✓ ' : '✗ ') + r.file + (r.ok ? ' (' + r.bytes + ' B)' : '  —— ' + r.reason)));
  process.exit(rows.every((r) => r.ok) ? 0 : 1);
}
