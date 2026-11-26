'use strict';
/**
 * probe-bar-four.js —— 悬浮对话栏四项（tmww2um9i）
 *
 *   node scripts/probe-bar-four.js
 *
 * ① 对话列表点一下开、再点一下关（给 listVisible 前后）
 * ② 折叠控件不存在（DOM）
 * ③ 💡 / 💬 图标不存在（DOM）
 * ④ 圆钮开出的对话栏 vs 划词气泡：两个入口各自的可见按钮清单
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
const HEAD_BUTTONS = "(function(){ var h=document.querySelector('.askp-head'); if(!h) return JSON.stringify([]); return JSON.stringify(Array.prototype.map.call(h.querySelectorAll('button'), function(b){ return (b.textContent||'').trim() + ':' + (b.getAttribute('data-act')||''); })); })()";
(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (tg || []).find((t) => String(t.url || '').includes('float-button.html'));
  const mainPage = (tg || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  const st = async () => { const v = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()"); try { return JSON.parse(v); } catch (e) { return null; } };

  /* 圆钮开栏（对话窗态） */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2400);
  tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPage = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));

  /* ②③ DOM 证明 */
  console.log('② 折叠控件存在 =', await cdpEval(barPage, "String(!!document.querySelector('[data-act=\\\"collapse\\\"]'))"), ' 文本含 ▾ =', await cdpEval(barPage, "String(document.body.textContent.indexOf('▾') >= 0)"));
  console.log('③ 💡存在 =', await cdpEval(barPage, "String(document.body.textContent.indexOf('💡') >= 0)"), ' 💬存在 =', await cdpEval(barPage, "String(document.body.textContent.indexOf('💬') >= 0)"), ' explain/ask 按钮 =', await cdpEval(barPage, "String(document.querySelectorAll('[data-act=\\\"explain\\\"],[data-act=\\\"ask\\\"]').length)"));

  /* ④ 对话栏入口的可见按钮 */
  console.log('④ 圆钮开出的对话栏：头部按钮 =', await cdpEval(barPage, HEAD_BUTTONS), ' 气泡按钮 =', await cdpEval(barPage, "String(document.querySelectorAll('.askp-bbtn').length)"));

  /* ① 对话列表点击开关 */
  const before = (await st())?.listVisible;
  await cdpEval(barPage, "(function(){ var b=document.querySelector('[data-act=\\\"sessions\\\"]'); if(!b) return 'no-btn'; b.click(); return 'clicked'; })()");
  await sleep(1200);
  const afterOpen = (await st())?.listVisible;
  await cdpEval(barPage, "(function(){ var b=document.querySelector('[data-act=\\\"sessions\\\"]'); if(!b) return 'no-btn'; b.click(); return 'clicked'; })()");
  await sleep(1200);
  const afterClose = (await st())?.listVisible;
  console.log('① 对话列表：点前 =', before, ' 点一次 =', afterOpen, ' 再点一次 =', afterClose);

  /* ④ 对照：切到气泡阶段 */
  await cdpEval(barPage, "(function(){ var el=document.querySelector('#panel'); var a=el&&el.__askPanel; if(!a) return 'no-api'; a.setStage('bubble'); return 'bubble'; })()");
  await sleep(900);
  const tg2 = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPage2 = (tg2 || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  console.log('   划词气泡：头部按钮 =', await cdpEval(barPage2, HEAD_BUTTONS), ' 气泡按钮 =', await cdpEval(barPage2, "String(document.querySelectorAll('.askp-bbtn').length)"), ' 文字 =', await cdpEval(barPage2, "String(document.querySelector('.askp-bubble') ? document.querySelector('.askp-bubble').textContent.replace(/\\s+/g,' ').trim() : 'none')"));

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
