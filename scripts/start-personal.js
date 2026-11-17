/* silent-exempt: 启动器：用户自己要开的可见窗口，不是测试 */
/* ============================================================
 * scripts/start-personal.js —— 用**工程内**数据目录启动应用（卡 tmw4pc14x ④）
 * ------------------------------------------------------------
 * 解决的问题：默认 userData 落在 `%APPDATA%\AI MindMap`；那个目录一旦不可写，
 * 单实例锁就建不出来 ⇒ 窗口打不开。这个脚本把数据目录指到 `<工程>/.appdata`
 * （可用 AI_MINDMAP_USER_DATA 覆盖），然后**照常**启动应用。
 *
 * 用法：npm run start:personal      （或 node scripts/start-personal.js）
 * 口径：
 *   · 只设置一个环境变量再拉起 electron —— 不复制、不改任何数据；
 *   · 首次启动时主进程会把旧的 `%APPDATA%\AI MindMap\dsh-home` **只读**拷进来
 *     （目标已初始化则不拷；AI_MINDMAP_IMPORT_HOME=0 可关）；
 *   · 想换位置：AI_MINDMAP_USER_DATA=D:\somewhere npm run start:personal
 * ============================================================ */
'use strict';

const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const dataDir = process.env.AI_MINDMAP_USER_DATA || path.join(ROOT, '.appdata');

const electron = require(path.join(ROOT, 'node_modules', 'electron'));

/* 【卡 tmw4voa5d】启动前清代理：Electron 会照着 HTTP(S)_PROXY 发模型请求，
 * 而本机策略代理只给 shell 放行 ⇒ 不清则模型通道连不出去（症状：模型清单 failed /
 * UI 上 Connection error (TRANSPORT)）。这是实测因果（带死代理起一次必现）。
 * 真要带代理：AI_MINDMAP_KEEP_PROXY=1。 */
const PROXY_VARS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NO_PROXY', 'no_proxy'];
const env = Object.assign({}, process.env, { AI_MINDMAP_USER_DATA: dataDir });
const dropped = [];
if (process.env.AI_MINDMAP_KEEP_PROXY !== '1') {
  for (const k of PROXY_VARS) if (env[k] !== undefined) { delete env[k]; dropped.push(k); }
}
if (dropped.length) console.log('[start:personal] 已清掉继承来的代理变量：' + dropped.join(', '));

const child = spawn(electron, [ROOT], {
  cwd: ROOT,
  stdio: 'inherit',
  env
});

console.log('[start:personal] userData =', dataDir);
child.on('exit', (code) => process.exit(code === null ? 0 : code));
