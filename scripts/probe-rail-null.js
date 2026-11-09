/* ============================================================
 * scripts/probe-rail-null.js —— 运行时探针：`show()` 里 addChildView(null) 会不会炸（卡 tmw8xol34）
 * ------------------------------------------------------------
 * 为什么单独写探针：冒烟域 78 的"运行时那一条"要在**真 app** 里跑；而当前环境里
 * `--smoke` 模式起不来（GUI 模式能起，DevTools 都 listening 了，但 smoke 档卡在启动段）。
 * 这个探针用**同一个 Electron**、同一个 `main-dsh-sidebar.js`，只做一件事：
 *   真建一个窗口 → `sidebar.init(win)` → `sidebar.show()` → **等 3 秒**
 *   → 数这段时间里有没有 `unhandledRejection` / `conversion failure`。
 *
 * 用法：
 *   electron.exe scripts/probe-rail-null.js --no-sandbox --user-data-dir=<无空格路径>
 * 输出一行 JSON：`PROBE_RESULT {"hits":[…],"threw":null|"…","visible":true}`
 * 判据：`hits.length === 0 && threw === null` ⇒ 正常；注入（去掉判空）后应出现 hit。
 * ============================================================ */
'use strict';

const path = require('path');
const { app, BrowserWindow } = require('electron');

const hits = [];
process.on('unhandledRejection', (e) => hits.push('unhandledRejection: ' + ((e && e.message) || String(e))));
const origErr = process.stderr.write.bind(process.stderr);
process.stderr.write = (b, ...a) => {
  const s = String(b);
  if (/UnhandledPromiseRejection|conversion failure/i.test(s)) hits.push(s.trim().slice(0, 200));
  return origErr(b, ...a);
};

app.commandLine.appendSwitch('no-sandbox');

app.whenReady().then(async () => {
  let threw = null;
  let visible = null;
  let win = null;
  try {
    win = new BrowserWindow({
      width: 900, height: 700, show: false,
      webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false }
    });
    await win.loadURL('data:text/html,<title>probe</title><h1>rail-null probe</h1>');
    const sidebar = require(path.join(__dirname, '..', 'main-dsh-sidebar.js'));
    try {
      sidebar.init(win);
      sidebar.show();                       // ← 被验的那条产品路径
    } catch (e) { threw = (e && e.message) || String(e); }
    await new Promise((r) => setTimeout(r, 3000));   // 卡里点名的 3 秒窗口
    try { visible = !!sidebar.isVisible(); } catch (e) { visible = 'status-threw'; }
  } catch (e) {
    threw = threw || ((e && e.message) || String(e));
  }
  console.log('PROBE_RESULT ' + JSON.stringify({ hits: hits, threw: threw, visible: visible }));
  try { if (win) win.destroy(); } catch (e) { /* ignore */ }
  setTimeout(() => app.quit(), 200);
});
