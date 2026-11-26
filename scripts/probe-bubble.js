'use strict';
/**
 * probe-bubble.js —— 划词气泡三连（tmwvq7orm）
 *
 *   node scripts/probe-bubble.js
 *
 * ① 气泡阶段 alwaysOnTop=false（含 WS_EX_TOPMOST 读数）
 * ② 点窗口外（= 让它失焦）⇒ 气泡 visible=false，且**无视 pinned**
 * ③ 气泡按钮样式关键属性（圆角/描边/底色/字号/内边距/高度）
 *
 * 不注入键鼠：焦点切换用 Win32 SetForegroundWindow 打给**我们自己的主窗**（不动别的应用）。
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const { execFileSync } = require('child_process');
const fx = require(path.join(__dirname, '..', 'scripts', 'silent-fixture.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PS = (c) => String(execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
const httpGet = (url) => new Promise((res, rej) => { http.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej); });
async function cdpEval(page, expression) {
  if (!page) return 'no-page';
  try {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    const out = await new Promise((res) => {
      ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m); });
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
      setTimeout(() => res({ timeout: true }), 6000);
    });
    try { ws.close(); } catch (e) { }
    return out.result && out.result.result ? out.result.result.value : undefined;
  } catch (e) { return 'WS_ERR'; }
}
function exOf(hwnd) {
  if (!hwnd) return { ex: 0, topmost: false };
  const cmd = [
    "Add-Type -Namespace EXC -Name U -MemberDefinition '",
    '[DllImport("user32.dll")] public static extern System.IntPtr GetWindowLongPtr(System.IntPtr h, int i);',
    "';",
    '$ex = [EXC.U]::GetWindowLongPtr([System.IntPtr]' + Number(hwnd) + ', -20).ToInt64(); $ex'
  ].join(' ');
  const v = Number(PS(cmd)) || 0;
  return { ex: v, topmost: (v & 0x8) !== 0 };
}
(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (tg || []).find((t) => String(t.url || '').includes('float-button.html'));
  const mainPage = (tg || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  const st = async () => { const v = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()"); try { return JSON.parse(v); } catch (e) { return null; } };

  /* 先把锁打开（这样才验得出"气泡阶段无视 pinned"） */
  await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.setPin(true)); })()");
  /* 开栏，并把它切到气泡阶段 */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2200);
  tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPage = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  await cdpEval(barPage, "(function(){ var el=document.querySelector('#panel'); var a=el&&el.__askPanel; if(!a) return 'no-api'; a.setStage('bubble'); return 'bubble'; })()");
  await sleep(1200);
  const s1 = await st();
  const pinState = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.pinGet()); })()");
  console.log('① 气泡阶段：pinGet =', pinState, ' visible =', s1 && s1.visible, ' alwaysOnTop =', s1 && s1.alwaysOnTop, ' hwnd =', s1 && s1.hwnd, ' WS_EX =', JSON.stringify(exOf(s1 && s1.hwnd)));
  console.log('   气泡按钮 =', await cdpEval(barPage, "String(document.querySelectorAll('.askp-bbtn').length)"));

  /* ② 让它失焦（把前台给我们的主窗）⇒ 气泡必须收起（无视 pinned） */
  const before = (await st())?.visible;
  const outRes = await cdpEval(barPage, "(async function(){ return JSON.stringify(await window.mini.__testOutside()); })()");
  console.log('   模拟点窗外 =', outRes);
  await sleep(1500);
  console.log('② 失焦前后：气泡 visible =', before, '⇒', (await st())?.visible, '（后者 false 才对）');

  /* ③ 按钮样式读数（重开一次拿气泡） */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2000);
  tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPage2 = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  await cdpEval(barPage2, "(function(){ var el=document.querySelector('#panel'); var a=el&&el.__askPanel; if(!a) return 'no-api'; a.setStage('bubble'); return 'bubble'; })()");
  await sleep(1000);
  const css = await cdpEval(barPage2, "(function(){ var b=document.querySelector('.askp-bbtn'); var p=document.querySelector('.askp-bbtn.is-primary'); if(!b) return 'none'; var c=getComputedStyle(b), cp=p?getComputedStyle(p):null; return JSON.stringify({ radius:c.borderRadius, border:c.borderTopWidth+' '+c.borderTopStyle+' '+c.borderTopColor, bg:c.backgroundColor, font:c.fontSize, padding:c.padding, height:c.height, primaryBg: cp?cp.backgroundColor:null, primaryColor: cp?cp.color:null, gap:getComputedStyle(document.querySelector('.askp-bubble')).gap }); })()");
  console.log('③ 气泡按钮样式 =', css);
  console.log('   --r-card 变量值 =', await cdpEval(barPage2, "getComputedStyle(document.documentElement).getPropertyValue('--r-card')"));

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
