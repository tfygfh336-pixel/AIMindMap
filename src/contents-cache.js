/* ============================================================
 * src/contents-cache.js —— `contents`（概念目录）的**结果缓存**（T-081 步骤一）
 * ------------------------------------------------------------
 * 为什么要：`contents` 每次全量聚合（comnet：4154 概念 / 5428 节点，实测 p50 ≈ 4.8 s），
 *   比字面轴慢 38 倍；而同一份数据上它**纯函数**（`src/mentions.js` 的 `conceptCatalog` 不读盘、不读时钟）
 *   ⇒ 同一版本上重复调用必然给出同一份结果，缓存是安全的。
 *
 * 三条纪律：
 *   ① **版本真源 = 项目数据本身**（不新立"缓存版本号"这种第二份事实）：键里放 `version`，
 *      而 `version` 由调用方用**它已经读到的那份 data** 算（`versionOf(data)` = sha256(canonical JSON)）。
 *      数据一变 ⇒ 键就变 ⇒ **必然重算**（不会返回旧结果）。
 *   ② **缓存只是加速**：目录被删/读不出来/内容坏 ⇒ 当作 miss，重算即可（只是变慢，不影响正确性）。
 *   ③ **不写 `projects/`**：缓存落在 `os.tmpdir()/mm-contents-cache/`（删掉整目录也安全）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const CACHE_VERSION = 1;                      // 缓存**文件格式**版本（改了格式 ⇒ 旧文件自动作废）

function cacheDir() {
  return process.env.MM_CONTENTS_CACHE_DIR || path.join(os.tmpdir(), 'mm-contents-cache');
}

/** 数据指纹：项目数据（已读进内存的那份）的 canonical JSON 的 sha256 —— **不产生第二份版本真源** */
function versionOf(data) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify(data === undefined ? null : data));
  return h.digest('hex').slice(0, 32);
}

/** 缓存键：项目 + 数据指纹 + 作用域/选项（这些都会改变结果，必须进键） */
function keyOf(project, version, opts) {
  const o = opts || {};
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify([CACHE_VERSION, String(project), String(version),
    String(o.parent || ''), Number(o.depth) || 0, Number(o.minCount) || 1]));
  return h.digest('hex').slice(0, 32);
}

function fileOf(key) {
  return path.join(cacheDir(), key + '.json');
}

/** 读缓存：任何异常/格式不符 ⇒ null（当成 miss，**不抛**） */
function load(project, version, opts) {
  try {
    const p = fileOf(keyOf(project, version, opts));
    if (!fs.existsSync(p)) return null;
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!j || j.v !== CACHE_VERSION || j.key !== keyOf(project, version, opts)) return null;
    return j.catalog || null;
  } catch (e) { return null; }
}

/** 写缓存：失败**静默**（缓存只是加速，写不进去不该让命令失败） */
function save(project, version, opts, catalog) {
  try {
    fs.mkdirSync(cacheDir(), { recursive: true });
    const key = keyOf(project, version, opts);
    fs.writeFileSync(fileOf(key), JSON.stringify({ v: CACHE_VERSION, key: key, catalog: catalog }), 'utf8');
    return true;
  } catch (e) { return false; }
}

/** 清掉整个缓存目录（判据/排障用；删了只影响速度） */
function clear() {
  try {
    const d = cacheDir();
    if (!fs.existsSync(d)) return 0;
    const files = fs.readdirSync(d);
    files.forEach((f) => { try { fs.unlinkSync(path.join(d, f)); } catch (e) {} });
    return files.length;
  } catch (e) { return 0; }
}

module.exports = { CACHE_VERSION, cacheDir, versionOf, keyOf, load, save, clear };
