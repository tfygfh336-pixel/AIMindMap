'use strict';
/**
 * probe-bar-list-model.js —— 悬浮栏四件事（tmwx6i6au）
 * ① 只剩顶部一个「新建会话」入口（DOM 清单）
 * ② 模型下拉读到真实列表（条数 + 前 5）
 * ③ 会话列表读到真实会话名（前 5）
 * ④ 列表与栏同进退（栏关/list 关；栏失焦/list 退）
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
      setTimeout(() => res({ timeout: true }), 8000);
    });
    try { ws.close(); } catch (e) { }
    return out.result && out.result.result ? out.result.result.value : undefined;
  } catch (e) { return 'WS_ERR'; }
}
(async () => {
  const app = await fx.launch({ project: 'AI产品经理', timeoutMs: 180000 });
  await sleep(16000);
  let tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const btnPage = (tg || []).find((t) => String(t.url || '').includes('float-button.html'));
  const mainPage = (tg || []).find((t) => /renderer\/index\.html/.test(String(t.url || '')));
  const st = async () => { const v = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.state()); })()"); try { return JSON.parse(v); } catch (e) { return null; } };
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2600);
  tg = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barPage = (tg || []).find((t) => String(t.url || '').includes('mini-tool.html'));

  /* ① 新建会话入口清单 */
  console.log('① 所有「新建会话」入口 =', await cdpEval(barPage, "JSON.stringify(Array.prototype.map.call(document.querySelectorAll('[data-act=\\\"new\\\"],.askctl-new'), function(b){ return (b.className||'') + '/' + (b.getAttribute('data-act')||''); }))"));
  console.log('   头部按钮 =', await cdpEval(barPage, "JSON.stringify(Array.prototype.map.call(document.querySelectorAll('.askp-head button'), function(b){ return (b.textContent||'').trim(); }))"));

  /* ② 模型下拉 */
  await sleep(1200);
  const models = await cdpEval(mainPage, "(async function(){ return JSON.stringify(await window.desktop.mini.models()); })()");
  let mj = null; try { mj = JSON.parse(models); } catch (e) { }
  console.log('② 模型列表条数 =', mj && mj.count, ' 前 5 =', JSON.stringify(mj && (mj.models || []).slice(0, 5)));
  console.log('   下拉里的项数 =', await cdpEval(barPage, "String(document.querySelectorAll('.askctl-model-sel option').length)"));
  console.log('   askctl 行 =', await cdpEval(barPage, "JSON.stringify({ hasRow: !!document.querySelector('.askctl'), html: (document.querySelector('.askctl')||{}).innerHTML ? document.querySelector('.askctl').innerHTML.slice(0,180) : null })"));

  /* ③ 会话名 */
  const sess = await cdpEval(mainPage, "(async function(){ try { var r = await window.desktop.app.dshSessions(); return JSON.stringify((r&&r.items||[]).slice(0,5).map(function(x){return x.title;})); } catch(e){ return 'ERR:'+e.message; } })()");
  console.log('③ 会话名前 5 =', sess);

  /* ④ 列表与栏同进退 */
  const v0 = (await st())?.listVisible;
  await cdpEval(barPage, "(function(){ var b=document.querySelector('[data-act=\\\"sessions\\\"]'); if(b) b.click(); return 'ok'; })()");
  await sleep(1200);
  const v1 = (await st())?.listVisible;
  await cdpEval(barPage, "(function(){ var b=document.querySelector('[data-act=\\\"sessions\\\"]'); if(b) b.click(); return 'ok'; })()");
  await sleep(900);
  const v2 = (await st())?.listVisible;
  /* 打开列表后关栏 ⇒ 列表应消失 */
  await cdpEval(barPage, "(function(){ var b=document.querySelector('[data-act=\\\"sessions\\\"]'); if(b) b.click(); return 'ok'; })()");
  await sleep(1000);
  const v3 = (await st())?.listVisible;
  await cdpEval(barPage, "(function(){ var b=document.querySelector('[data-act=\\\"close\\\"]'); if(b) b.click(); return 'ok'; })()");
  await sleep(1200);
  const v4 = (await st())?.listVisible;
  console.log('④ 列表 visible：初始', v0, '→ 点开', v1, '→ 点关', v2, '→ 再点开', v3, '→ 关栏后', v4, '（后者应为 false）');
  console.log('   栏 visible 关栏后 =', (await st())?.visible);
  /* ④b 失焦（退到后台）⇒ 列表也退 */
  await cdpEval(btnPage, "window.floatBtn.click(); 'ok'");
  await sleep(2200);
  const tgb = await httpGet('http://127.0.0.1:' + app.port + '/json/list');
  const barB = (tgb || []).find((t) => String(t.url || '').includes('mini-tool.html'));
  await cdpEval(barB, "(function(){ var b=document.querySelector('[data-act=\"sessions\"]'); if(b) b.click(); return 'ok'; })()");
  await sleep(1000);
  const vOpen = (await st())?.listVisible;
  await cdpEval(barB, "(async function(){ try { return JSON.stringify(await window.mini.__testOutside()); } catch(e) { return 'ERR'; } })()");
  await sleep(1200);
  console.log('   ④b 失焦联动：开栏+开列表 =', vOpen, ' ⇒ 失焦后 栏 =', (await st())?.visible, ' 列表 =', (await st())?.listVisible);

  await app.close();
})().catch((e) => { console.log('FATAL ' + ((e && e.message) || e)); process.exit(1); });
