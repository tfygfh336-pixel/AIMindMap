/* ============================================================
 * src/user-data-dir.js —— 「应用数据目录」的唯一判定（卡 tmw4pc14x）
 * ------------------------------------------------------------
 * 为什么要有这一层：`app.getPath('userData')` 默认落在 `%APPDATA%\<name>`，
 * 于是**单实例锁、dsh-home、日志、会话**全都绑在 `%APPDATA%` 上；那个目录一旦
 * 不可写（或用户在别处跑），应用连窗口都开不出来 —— 本卡要的就是"能搬走"。
 *
 * ## 优先级（从高到低，唯一判定就在这里）
 *   1) 环境变量 `AI_MINDMAP_USER_DATA`  —— 显式指定，最高优先（脚本/CI/双击脚本用）
 *   2) 启动参数 `--user-data-dir=<dir>` —— Chromium 自己的开关，Electron 会自己认；
 *      这里**只读它、不重复实现**（认不出就跳过，绝不当成"没给"而覆盖）
 *   3) 默认：`app.getPath('userData')`（= `%APPDATA%\<产品名>`）—— **行为与从前一致**
 *
 * ## 纯函数（可单测）
 *   本模块**不 require electron**：`pickUserDataDir({env, argv, current})` 只做取舍，
 *   由 `main.js` 在 `requestSingleInstanceLock()` **之前**调 `app.setPath('userData', …)`。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

/** 环境变量名（写死一处，别在文档里再手抄一份） */
const ENV_KEY = 'AI_MINDMAP_USER_DATA';

/** 从 argv 里取 `--user-data-dir=<v>` 或 `--user-data-dir <v>`（Chromium 两种写法都收） */
function argUserDataDir(argv) {
  const list = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < list.length; i++) {
    const a = String(list[i] || '');
    if (a.indexOf('--user-data-dir=') === 0) {
      const v = a.slice('--user-data-dir='.length).trim();
      if (v) return v;
    }
    if (a === '--user-data-dir') {
      const v = String(list[i + 1] || '').trim();
      if (v && v.charAt(0) !== '-') return v;
    }
  }
  return null;
}

/**
 * @param {{env?:object, argv?:string[], current?:string}} o
 * @returns {{dir:string, source:'env'|'arg'|'default', why:string}}
 */
function pickUserDataDir(o) {
  const env = (o && o.env) || {};
  const cur = String((o && o.current) || '') || '(unknown)';
  const fromEnv = String(env[ENV_KEY] || '').trim();
  if (fromEnv) {
    return { dir: fromEnv, source: 'env', why: '环境变量 ' + ENV_KEY + ' 指定（最高优先）' };
  }
  const fromArg = argUserDataDir((o && o.argv) || []);
  if (fromArg) {
    /* Chromium 自己会把这个开关应用到 userData；这里只**报告**，不再重复 setPath
     *（重复 setPath 与 Chromium 的时序谁先谁后没有保证 ⇒ 反而可能互相打架） */
    return { dir: fromArg, source: 'arg', why: '启动参数 --user-data-dir（Chromium 自己应用）' };
  }
  return { dir: cur, source: 'default', why: '默认 app.getPath("userData")（与从前一致）' };
}

/**
 * **CLI 侧**的控制通道目录解析（卡 tmw4rj1xh）。
 * 与 `pickUserDataDir` 的差别：主进程有 `app.getPath('userData')` 这个权威值；CLI 没有 ——
 * 它只能**自己找**，而且必须与主进程算到同一处，否则控制通道两边对不上
 * （`draft-map` 报「主界面没有响应」就是这个错：CLI 还盯着旧的 `%APPDATA%`）。
 *
 * 优先级（从高到低，唯一实现就在这里）：
 *   ① 环境变量 `AI_MINDMAP_USER_DATA`
 *   ② 启动参数 `--user-data-dir`
 *   ③ **工程内 `.appdata`**（该目录下已有 `control/` 或 `dsh-home/` 才算数 —— 不靠"猜"）
 *   ④ 旧默认 `%APPDATA%\AI MindMap`（**只读兼容**：老实例还在那儿时才用它）
 *
 * @param {{env?:object, argv?:string[], rootDir?:string, appData?:string, exists?:Function}} o
 *        `exists` 可注入（默认 fs.existsSync）⇒ 纯逻辑可单测，不碰真实磁盘。
 * @returns {{dir:string, source:'env'|'arg'|'project'|'legacy', why:string}}
 */
function resolveControlUserData(o) {
  const opt = o || {};
  const env = opt.env || {};
  const exists = typeof opt.exists === 'function' ? opt.exists : (p) => { try { return fs.existsSync(p); } catch (e) { return false; } };
  const fromEnv = String(env[ENV_KEY] || '').trim();
  if (fromEnv) return { dir: fromEnv, source: 'env', why: '环境变量 ' + ENV_KEY };
  const fromArg = argUserDataDir(opt.argv || []);
  if (fromArg) return { dir: fromArg, source: 'arg', why: '启动参数 --user-data-dir' };
  const root = String(opt.rootDir || '').trim();
  if (root) {
    const proj = path.join(root, '.appdata');
    /* 判据：有 control/（控制通道）或 dsh-home/（实例数据）才算"这个工程真的在用工程内目录" */
    if (exists(path.join(proj, 'control')) || exists(path.join(proj, 'dsh-home'))) {
      return { dir: proj, source: 'project', why: '工程内 .appdata（探测到 control/ 或 dsh-home/）' };
    }
  }
  const appData = String(opt.appData || env.APPDATA || '').trim() || path.join(String(env.USERPROFILE || ''), 'AppData', 'Roaming');
  return { dir: path.join(appData, 'AI MindMap'), source: 'legacy', why: '旧默认 %APPDATA%\\AI MindMap（工程内 .appdata 不存在时的兼容路径）' };
}

module.exports = { ENV_KEY, argUserDataDir, pickUserDataDir, resolveControlUserData };
