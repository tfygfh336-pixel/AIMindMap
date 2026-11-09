#!/usr/bin/env node
/* ============================================================
 * scripts/probe-cold-start.js —— **冷启动**四条件探针（卡 tmw94dvz8）
 * ------------------------------------------------------------
 * 事故：`tmw90mtv8` 删了两个按钮，`wireUI()` 里仍绑事件 ⇒ `null.addEventListener` 抛 TypeError
 * ⇒ **初始化中断** ⇒ 项目下拉空 / 树空 / 画布全白。而冒烟域 71 走 `MM.expandAll()`，
 * 不经过 `wireUI()` ⇒ 全绿。**这就是判据盲区**。
 *
 * 本探针用 CDP 连到主窗口页（不点任何东西 = 冷启动态），读四个条件：
 *   a) `#project-select` 的 option 数 > 1
 *   b) 画布上节点数 > 0（真实选择器 `jmnode`）
 *   c) `#status-text` 文本非空
 *   d) 页面 error 事件数 = 0（在页面加载前挂钩子：`Page.addScriptToEvaluateOnNewDocument`）
 *
 * 用法：
 *   electron.exe . --no-sandbox --user-data-dir="D:\.user_skills\aimm-cold" --remote-debugging-port=9338
 *   node scripts/probe-cold-start.js --port=9338 [--reload]
 * 输出一行 JSON：`COLD_START_RESULT {…}`；退出码 0 = 探针跑通（判定看字段）。
 * ============================================================ */
'use strict';

const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '--port=9338').slice(7)) || 9338;
const wantReload = process.argv.includes('--reload');

async function listTargets() {
  const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
  return r.json();
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    });
    ws.addEventListener('open', () => resolve({
      send(method, params) {
        const mid = ++id;
        return new Promise((res) => { pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method: method, params: params || {} })); });
      },
      close() { try { ws.close(); } catch (e) { /* ignore */ } }
    }));
    ws.addEventListener('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const targets = await listTargets();
  /* 选**真页面**：先找 renderer/index.html；data:/about:blank 的空白页是干扰项（第一版就挑错了，读出 about:blank） */
  const page = targets.find((t) => t.type === 'page' && /renderer\/index\.html/.test(t.url))
    || targets.find((t) => t.type === 'page' && !/^(data|about):/.test(t.url))
    || targets.find((t) => t.type === 'page');
  if (!page) { console.log('COLD_START_RESULT ' + JSON.stringify({ error: '没有可连的 page target', targets: targets.map((t) => t.type + ':' + t.url) })); process.exit(0); }
  const c = await connect(page.webSocketDebuggerUrl);

  /* d) 关键：**加载前**挂 error 钩子 —— 冷启动的错误发生在页面初始化期，事后挂钩子抓不到 */
  await c.send('Page.enable').catch(() => {});
  await c.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__coldErrors = 0; window.addEventListener("error", function(){ window.__coldErrors++; });'
      + 'window.addEventListener("unhandledrejection", function(){ window.__coldErrors++; });'
  }).catch(() => {});
  if (wantReload) { await c.send('Page.reload', { ignoreCache: false }).catch(() => {}); await sleep(4000); }
  await sleep(2500);

  const expr = `(() => {
    const sel = document.getElementById('project-select');
    const nodes = document.querySelectorAll('jmnode');
    const st = document.getElementById('status-text');
    return {
      options: sel ? sel.options.length : -1,
      nodes: nodes.length,
      statusText: st ? String(st.textContent || '').trim() : null,
      errors: (typeof window.__coldErrors === 'number') ? window.__coldErrors : -1,
      hookInstalled: (typeof window.__coldErrors === 'number'),
      url: location.href
    };
  })()`;
  const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  const v = (r.result && r.result.result && r.result.result.value) || { error: 'evaluate 无返回' };
  const verdict = {
    a_optionsGt1: v.options > 1,
    b_nodesGt0: v.nodes > 0,
    c_statusNonEmpty: !!(v.statusText && v.statusText.length > 0),
    d_noErrors: v.errors === 0
  };
  const ok = Object.values(verdict).every(Boolean);
  console.log('COLD_START_RESULT ' + JSON.stringify({ ok: ok, verdict: verdict, readings: v }));
  c.close();
  process.exit(0);
})().catch((e) => {
  console.log('COLD_START_RESULT ' + JSON.stringify({ error: String((e && e.message) || e) }));
  process.exit(0);
});
