'use strict';
/**
 * probe-bar-expanded.js —— 圆钮打开的栏默认展开 + 展开高度（tmwuhpvpu）
 *
 *   node scripts/probe-bar-expanded.js
 *
 * ① 点圆钮后栏的起始高度 = 展开高度（给 body.classList 与栏 rect 高度）
 * ② 展开态默认高度 > 旧的 148，且底边不超出工作区
 * ③ 圆钮第二次点击仍能关（toggle 没被弄坏）
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const { execFileSync } = require('child_process');
const fx = require(path.join(__dirname, '..', 'scripts', 'silent-fixture.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PS = (c) => String(execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
const httpGet = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej);
});
async function cdpEval(page, expression) {
  if (!page) return undefined;
  try {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const out = await new Promise((res) => {
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m); });
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    setTimeout(() => res({ timeout: true }), 8000);
  });
  try { ws.close(); } catch (e) { }
  return out.result && out.result.result ? out.result.result.value : undefined;
  } catch (e) { return 'WS_ERR'; }
}
function workArea() {
  const s = PS("Add-Type -AssemblyName System.Windows.Forms; $w=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; \"$($w.X)|$($w.Y)|$($w.Width)|$($w.Height)\"") || '';
  const a = s.split('|');
  return a.length >= 4 ? { x: +a[0], y: +a[1], w: +a[2], h: +a[3] } : null;
}
function lastBarFromLog(logPath) {
  try {
    const txt = fs.readFileSync(logPath, 'utf8');
    const m = [...txt.matchAll(/圆钮点击 ⇒ 栏在圆钮旁：按钮 (\{[^}]*\}) ⇒ 栏 (\{[^}]*\})/g)];
    if (!m.length) return null;
    return { btn: JSON.parse(m[m.length - 1][1]), bar: JSON.parse(m[m.length - 1][2]) };
  } catch (e) { return null; }
}
function lastExpandLog(logPath) {
  try {
    const txt = fs.readFileSync(logPath, 'utf8');
    const m = [...txt.matchAll(/圆钮开栏 ⇒ 默认展开：高度=(\d+)（HEIGHT_EXPANDED=(\d+)）/g)];
    return m.length ? { h: +m[m.length - 1][1], expandedConst: +m[m.length - 1][2] } : null;
  } catch (e) { return null; }
}

(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (tg || []).find((t) => String(t.url || '').includes('float-button.html'));
  const mainPage = (tg || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  if (!btnPage) { console.log('❌ 没有圆钮页面'); await app.close(); return; }
  const st = async () => { const v = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()"); try { return JSON.parse(v); } catch (e) { return null; } };

  /* ① 点圆钮 ⇒ 栏默认展开 */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2600);
  tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPage = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  const cls = await cdpEval(barPage, "document.body.className");
  const lg = lastBarFromLog(app.logPath);
  const ex = lastExpandLog(app.logPath);
  console.log('① 打开后：body.className =', JSON.stringify(cls), '（不该含 collapsed）');
  console.log('   栏 rect(产品自报) =', JSON.stringify(lg && lg.bar), ' 展开日志 =', JSON.stringify(ex));

  /* ② 高度与工作区 */
  const wa = workArea();
  const h = lg && lg.bar ? lg.bar.height : null;
  const bottom = lg && lg.bar ? lg.bar.y + lg.bar.height : null;
  console.log('② 展开高度 =', h, ' 旧值 = 148  调高 =', h > 148, ' 底边 =', bottom, ' 工作区底 =', wa ? wa.y + wa.h : 'n/a', ' 不越界 =', wa ? bottom <= wa.y + wa.h : 'n/a');

  /* ③ 再点一次仍能关 */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2200);
  console.log('③ 再点一次：栏 visible =', (await st())?.visible, '（false 才对）');

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
