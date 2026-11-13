/* ============================================================
 * src/userdata-migrate.js —— 首次启动把旧 `dsh-home` 拷进工程（卡 tmw4pc14x ③）
 * ------------------------------------------------------------
 * 口径三条（缺一条就会变成"静默覆盖用户数据"）：
 *   1) **目标为空才拷**：目标 `dsh-home` 里已经有 `profiles` 或 `storages` ⇒ 视为已初始化，
 *      **一个字节都不动**（返回 `skipped-not-empty`）。
 *   2) **源只读**：只用 readdir/stat/readFile + 目标侧 writeFile；绝不 rename/delete 源。
 *   3) **先列清单再拷**，返回 `{copied, bytes, skipped:[...]}` —— 读数可核对，不是"应该拷好了"。
 *
 * 只做 `dsh-home`（应用数据目录本身由主进程 `app.setPath` 决定，不需要拷）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

/** 目标"已初始化"的判据 —— 【tmwetnw52】**不再是"存在 profiles 或 storages"**。
 *
 * 真机 bug（2026-11-13）：全新 profile 首启 ⇒ 侧栏空白。实测现场 `<userData>/dsh-home` 只有
 * `config/ profiles/web/{cordis.yml,package.json} storages/workspace.json skills/`（自举骨架），
 * 而**真正的家**有 11469 文件（`plugins/` 八个包 + `profiles/node_modules/` 那片插件链接 + sessions…）。
 *
 * 成因：**DSH 一启动自己就建 `profiles/` 与 `storages/` 这套骨架** —— 旧判据拿这两样当"已初始化"，
 * 于是迁移一跑就判"目标已初始化 ⇒ 不动"，把空壳当成家：服务能起、页面也渲染，但里面没有
 * 插件/会话/装配 ⇒ 用户看到的就是"有位置、有折叠按钮、内容一片空白"。
 *
 * 新判据：只认**真正被装配过的痕迹** —— `profiles/node_modules`（内联实例的插件链接农场，骨架不建）
 * 或 `plugins/`（用户装过的插件包目录）。两者都没有 ⇒ 视为"未初始化/只是骨架" ⇒ 照常从旧 home 拷
 *（拷贝是**增量覆盖**，不删目标）。老 profile（11469 文件那种）两样都有 ⇒ 仍 `skipped-not-empty`。 */
const INIT_MARKERS = [path.join('profiles', 'node_modules'), 'plugins'];

function isInitialized(dir) {
  return INIT_MARKERS.some((m) => {
    try { return fs.existsSync(path.join(dir, m)); } catch (e) { return false; }
  });
}

/** 递归复制（源只读）；返回 {files, bytes, skipped} */
function copyTree(from, to) {
  let files = 0, bytes = 0;
  const skipped = [];
  const walk = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, e.name);
      const d = path.join(dst, e.name);
      let st; try { st = fs.lstatSync(s); } catch (err) { skipped.push(s); continue; }
      if (st.isSymbolicLink()) { skipped.push(s); continue; }   // 不跟链接（与迁移 skill 同一口径）
      if (e.isDirectory()) walk(s, d);
      else {
        try { fs.writeFileSync(d, fs.readFileSync(s)); files++; bytes += st.size; }
        catch (err) { skipped.push(s + ' (' + (err && err.code) + ')'); }
      }
    }
  };
  walk(from, to);
  return { files, bytes, skipped };
}

/**
 * @param {{from:string, to:string}} o  from = 旧 dsh-home（只读），to = 新 dsh-home
 * @returns {{action:'copied'|'skipped-not-empty'|'skipped-no-source', files:number, bytes:number, skipped:string[], why:string}}
 */
function migrateDshHome(o) {
  const from = String((o && o.from) || '');
  const to = String((o && o.to) || '');
  if (!from || !to) throw new Error('migrateDshHome 需要 from 与 to');
  /* 顺序有意：**先看目标**。目标已初始化时，源在不在都无所谓 —— 一个字节都不该动 */
  if (isInitialized(to)) {
    return { action: 'skipped-not-empty', files: 0, bytes: 0, skipped: [], why: '目标已初始化（已有 profiles/node_modules 或 plugins）⇒ 不动' };
  }
  if (!fs.existsSync(from)) {
    return { action: 'skipped-no-source', files: 0, bytes: 0, skipped: [], why: '旧 home 不存在：' + from };
  }
  if (path.resolve(from) === path.resolve(to)) {
    return { action: 'skipped-not-empty', files: 0, bytes: 0, skipped: [], why: '源与目标同一目录 ⇒ 不动' };
  }
  const r = copyTree(from, to);
  /* 拷完立刻补插件链接：拷树按设计跳过链接，不补就会刷一串 cannot resolve profile bundle */
  const rel = relinkPlugins(to);
  return {
    action: 'copied', files: r.files, bytes: r.bytes, skipped: r.skipped,
    relinked: rel.linked, relinkMissing: rel.missing,
    why: '首次初始化：从旧 home 拷入' + (rel.linked ? ('（补建 ' + rel.linked + ' 条插件链接）') : '')
  };
}

/**
 * 迁移后补建插件链接（卡 tmw4pc14x 的实测教训）。
 * 为什么必须有：拷树时**跳过所有链接**（否则会把两个 home 绑在一起，那是更坏的坑）；
 * 但内置实例的 8 个插件正是靠 `profiles/node_modules/<pkg>` 的 junction 才解析得到的 ——
 * 不补，DSH 启动就会刷 `cannot resolve profile bundle "dsh-company"` 一串错误（真机实测）。
 * 判据：`plugins/<pkg>` 有真身、`profiles/node_modules/<pkg>` 没有 ⇒ 建 junction；已有的一律不动。
 * @returns {{linked:number, kept:number, missing:string[]}}
 */
function relinkPlugins(dshHome) {
  const pl = path.join(dshHome, 'plugins');
  const nm = path.join(dshHome, 'profiles', 'node_modules');
  const out = { linked: 0, kept: 0, missing: [] };
  if (!fs.existsSync(pl)) return out;
  for (const name of fs.readdirSync(pl)) {
    /* 只处理**目录**（包）：plugins/ 里可能混进裸文件（如探查脚本），把它们做成链接是错的 ——
     * 真机踩过：probe-import.mjs 被当成包连进 node_modules，DSH 解析时会报怪错。 */
    const abs0 = path.join(pl, name);
    let st0 = null; try { st0 = fs.lstatSync(abs0); } catch (e) { continue; }
    if (!st0.isDirectory()) continue;
    if (name === 'node_modules') continue;   // 依赖解析入口，不是包
    const pkgs = name.charAt(0) === '@'
      ? fs.readdirSync(abs0).filter((x) => { try { return fs.lstatSync(path.join(abs0, x)).isDirectory(); } catch (e) { return false; } }).map((x) => name + '/' + x)
      : [name];
    for (const pkg of pkgs) {
      const real = path.join(pl, pkg);
      const dst = path.join(nm, pkg);
      let st = null; try { st = fs.lstatSync(dst); } catch (e) { /* 不存在 */ }
      if (st) { out.kept++; continue; }
      if (!fs.existsSync(real)) { out.missing.push(pkg); continue; }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.symlinkSync(real, dst, 'junction');
      out.linked++;
    }
  }
  return out;
}

module.exports = { INIT_MARKERS, isInitialized, migrateDshHome, relinkPlugins };
