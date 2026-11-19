/* ============================================================
 * src/dir-manifest.js —— "目录清单 + mtime + size" 快照与差分（卡 tmwn0o2lb）
 * ------------------------------------------------------------
 * 老板实测口径：E:\markdown **17979 个文件 / 15.6GB**，`readdir + stat` 全量 **3122ms**；
 * 而现有 `bind-sync` 单次 3m44s（它要解析/转换）。文件更新探测只需要"哪些文件变了"，
 * 不需要读内容 ⇒ 用清单快照比对，成本 ≈ 一次遍历。
 *
 * 纪律：
 *   · 纯读：不写盘、不改任何数据（写清单是调用方的事）；
 *   · 有上限：`maxFiles` 到了就停并标 `truncated`（宁可少报，不许拖死）；
 *   · 与"值得提示"的分类同源：复用 `classifyBindingFileKind`（note/log/doc/asset）。
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const MANIFEST_VERSION = 1;
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', '__pycache__']);
const MAX_FILES_DEFAULT = 30000;

/** 遍历一个目录，产出 `{ rel: [mtimeMs, size] }`（纯读，同步 —— 由子进程调用） */
function scanManifest(dir, opts) {
  const o = opts || {};
  const root = path.resolve(String(dir || ''));
  const maxFiles = Number(o.maxFiles) > 0 ? Number(o.maxFiles) : MAX_FILES_DEFAULT;
  const files = Object.create(null);
  let count = 0;
  let truncated = false;
  const t0 = Date.now();

  const walk = (abs, rel) => {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of entries) {
      if (truncated) return;
      const name = ent.name;
      if (name.startsWith('.')) continue;                 // 隐藏文件/目录一律跳过（与导入链路同口径）
      const childAbs = path.join(abs, name);
      const childRel = rel ? (rel + '/' + name) : name;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(name)) continue;
        walk(childAbs, childRel);
        continue;
      }
      if (!ent.isFile()) continue;
      let st;
      try { st = fs.statSync(childAbs); } catch (e) { continue; }
      files[childRel] = [Math.round(st.mtimeMs), st.size];
      count += 1;
      if (count >= maxFiles) { truncated = true; return; }
    }
  };

  walk(root, '');
  return {
    v: MANIFEST_VERSION, dir: root, at: new Date().toISOString(),
    files: files, count: count, truncated: truncated, scanMs: Date.now() - t0
  };
}

/** 读一份旧清单（读不出来 ⇒ null，调用方按"第一次"处理） */
function readManifest(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!j || j.v !== MANIFEST_VERSION || typeof j.files !== 'object') return null;
    return j;
  } catch (e) { return null; }
}

/**
 * 比两份清单。只回答"哪些路径变了"，不判"值不值得提示"（那是调用方按 kind 过滤）。
 * @returns {{added:string[], modified:string[], deleted:string[], unchanged:number, changedTotal:number}}
 */
function diffManifest(prev, next) {
  const p = (prev && prev.files) || {};
  const n = (next && next.files) || {};
  const added = [], modified = [], deleted = [];
  let unchanged = 0;
  for (const rel of Object.keys(n)) {
    const a = p[rel];
    if (!a) { added.push(rel); continue; }
    const b = n[rel];
    if (a[0] === b[0] && a[1] === b[1]) unchanged += 1;
    else modified.push(rel);
  }
  for (const rel of Object.keys(p)) if (!n[rel]) deleted.push(rel);
  return { added, modified, deleted, unchanged, changedTotal: added.length + modified.length + deleted.length };
}

module.exports = { MANIFEST_VERSION, MAX_FILES_DEFAULT, scanManifest, readManifest, diffManifest };
