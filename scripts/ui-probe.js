#!/usr/bin/env node
/* ============================================================
 * scripts/ui-probe.js —— 界面读数：一条命令拿到 点/rect/截图/求值（团队可复用）
 * ------------------------------------------------------------
 * 为什么有它：今晚全队在同一件事上卡了 3 次 —— CDP 弹层把整轮卡死、端口连不上、
 * 每次都要现写一份测量脚本。这里把四件事固定成四个子命令。
 *
 * 用法（主窗口页面）：
 *   node scripts/ui-probe.js --port=9335 --eval "<表达式>"        # 求值，回 JSON
 *   node scripts/ui-probe.js --port=9335 --click "<选择器>"       # 真点一次（mousedown/mouseup/click）
 *   node scripts/ui-probe.js --port=9335 --rect  "<选择器>"       # 回 getBoundingClientRect 四值
 *   node scripts/ui-probe.js --port=9335 --shot  out.png          # Page.captureScreenshot 落盘
 *
 * 自己起应用（强烈建议：端口位置是今晚最大的坑）：
 *   node scripts/ui-probe.js --launch --port=9335 --rect "#app"
 *
 * ⚠️ 参数位置**不是**根因（2026-11-09 实测：端口在 app 路径前/后 × app 是 `.`/绝对路径，四种顺序全部 200）。
 *    真正会让"端口没开"的是：① 已有实例占着同一个 userData（单实例锁 ⇒ 新进程只把旧窗口调前台就退出）
 *    ② userData 不可写（放 %TEMP% 时 Chromium 建锁被拒：process_singleton_win.cc:318）。
 *    所以 --launch 把 userData 放工程内唯一目录，并等主窗口就绪再读数。
 *
 * 退出码：0 成功（含"按设计跳过"）；1 连不上/求值抛错/选择器没找到/超时。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const hit = argv.find((a) => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return dflt;
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  /* 空格分隔写法：--eval "<表达式>" ⇒ 取下一个参数（今晚这里也踩过一次：值变成 true） */
  const idx = argv.indexOf(hit);
  const next = argv[idx + 1];
  return next === undefined || String(next).startsWith('--') ? true : next;
};

const PORT = Number(arg('port', 9335)) || 9335;
const TIMEOUT_MS = Number(arg('timeout', 8000)) || 8000;
const CLICK_TIMEOUT_MS = Number(arg('click-timeout', 4000)) || 4000;
const wantEval = arg('eval', null);
const wantClick = arg('click', null);
const wantRect = arg('rect', null);
const wantShot = arg('shot', null);
const doLaunch = argv.includes('--launch');
const keepAlive = argv.includes('--keep-alive');
/* 【tmwbsayzy】多目标时**默认落错**（画布 / DSH 侧栏 / 空标签同在一个实例里）⇒ 给三个选择器：
 *   --url <子串或 /正则/>、--title <子串>、--target <序号>（0 基，按 /json/list 顺序）。
 *   选不到**响亮报错并列出全部目标**，绝不静默落回默认。 */
const wantUrl = arg('url', null);
const wantTitle = arg('title', null);
const wantTarget = arg('target', null);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = (v) => JSON.stringify(v, null, 2);

async function listTargets() {
  const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
  if (!r.ok) throw new Error('/json/list HTTP ' + r.status);
  return r.json();
}

/** 端口不通时**响亮报错**：把 /json/version 的真实结果打出来，别静默 */
async function dieNoPort(why) {
  console.error('[ui-probe] 连不上调试端口 ' + PORT + '：' + why);
  try {
    const r = await fetch('http://127.0.0.1:' + PORT + '/json/version');
    const body = await r.text();
    console.error('[ui-probe] curl http://127.0.0.1:' + PORT + '/json/version ⇒ HTTP ' + r.status);
    console.error('[ui-probe] 响应体：' + body.slice(0, 400));
  } catch (e) {
    console.error('[ui-probe] curl http://127.0.0.1:' + PORT + '/json/version ⇒ 失败（' + (e && e.message) + '）');
    console.error('[ui-probe] 常见原因（实测排序）：①已有实例占着同一个 userData（单实例锁 ⇒ 新进程只把旧窗口调前台就退出）');
    console.error('[ui-probe]                    ②userData 不可写（%TEMP% 下建锁被拒：process_singleton_win.cc:318）③应用根本没起来');
    console.error('[ui-probe] 注：参数位置**不是**原因 —— 端口在 app 路径前/后实测都能开（详见 docs/界面读数怎么测.md §2）');
  }
  process.exit(1);
}

/** 起应用：**端口参数在 app 路径之前**（本文件第 20 行的坑） */
function launchApp() {
  const electron = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (!fs.existsSync(electron)) { console.error('[ui-probe] 找不到 electron：' + electron); process.exit(1); }
  /* userData **必须在工程内**：%TEMP% 下 Chromium 建锁会被拒（process_singleton_win.cc:318 拒绝访问），
   * 应用就会误判"已有实例在运行"并退出 —— 这是今晚"端口连不上"的真根因之一。 */
  const ud = path.join(ROOT, '.mm-runtime', 'uiprobe-' + PORT + '-' + Date.now());
  fs.mkdirSync(ud, { recursive: true });
  const args = ['--remote-debugging-port=' + PORT, '--no-sandbox', '--headless-control', '--user-data-dir=' + ud, '.'];
  const env = Object.assign({}, process.env, { AI_MINDMAP_USER_DATA: ud });
  const child = spawn(electron, args, { cwd: ROOT, stdio: 'ignore', detached: false, env: env });
  child.on('exit', (code) => { if (!keepAlive) process.exitCode = process.exitCode || code || 0; });
  return child;
}

async function waitPort(ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const ps = await listTargets();
      if (ps && ps.length) return ps;
    } catch (e) { /* 还没起来 */ }
    await sleep(300);
  }
  return null;
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const t = setTimeout(() => reject(new Error('WebSocket 连接超时 ' + TIMEOUT_MS + 'ms')), TIMEOUT_MS);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(ws); });
    ws.addEventListener('error', (e) => { clearTimeout(t); reject(new Error('WebSocket 错误')); });
  });
}

function send(ws, method, params, timeoutMs) {
  return new Promise((resolve, reject) => {
    const id = send._id = (send._id || 0) + 1;
    const t = setTimeout(() => {
      ws.removeEventListener('message', onMsg);
      reject(Object.assign(new Error(method + ' 超时 ' + (timeoutMs || TIMEOUT_MS) + 'ms'), { timeout: true }));
    }, timeoutMs || TIMEOUT_MS);
    const onMsg = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id !== id) return;
      clearTimeout(t);
      ws.removeEventListener('message', onMsg);
      if (m.error) return reject(new Error(method + '：' + JSON.stringify(m.error)));
      resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}

async function evalExpr(ws, expression) {
  const r = await send(ws, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r && r.exceptionDetails) {
    const d = r.exceptionDetails.exception && r.exceptionDetails.exception.description;
    throw new Error('页面抛错：' + String(d || r.exceptionDetails.text || '').slice(0, 300));
  }
  return r && r.result ? r.result.value : undefined;
}

/** 把 --url 的取值当成"子串"或"/正则/" 来用 */
function matcher(spec) {
  const raw = String(spec == null ? '' : spec);
  const m = /^\/(.*)\/([a-z]*)$/.exec(raw);
  if (m) {
    try {
      const re = new RegExp(m[1], m[2] || "");
      return (s) => re.test(String(s));
    } catch (e) {
      throw new Error('--url 的正则写错了：' + raw + '（' + e.message + '）');
    }
  }
  return (s) => String(s).indexOf(raw) >= 0;
}

/** 【tmwbsayzy】目标选择（纯函数，可单测）。
 *  返回 { target, hint } —— hint 是"有 N 个目标，正在用第 i 个"这类**可见提示**；
 *  选不到时抛错，错误里带完整目标清单（类型 + URL + 标题）。
 *  0 个参数时行为与改动前一致：优先 renderer/index.html，其次第一个 page。 */
function selectTarget(list, opts) {
  const o = opts || {};
  const all = (list || []).filter((t) => t.type === 'page' && !/devtools/.test(String(t.url)));
  const desc = (t, i) => '  #' + i + ' [' + t.type + '] ' + String(t.url || '').slice(0, 120) + '  ｜ 标题：' + String(t.title || '').slice(0, 60);
  const listText = () => (all.length ? all.map(desc).join('\n') : '  （没有任何 page 目标）');

  const explicit = o.url != null || o.title != null || o.target != null;
  if (!explicit) {
    const main = all.find((t) => /renderer\/index\.html/.test(String(t.url)) || /renderer\/index\.html/.test(String(t.title)));
    const picked = main || all[0] || null;
    if (!picked) return { target: null, hint: null, list: all };
    const idx = all.indexOf(picked);
    const hint = all.length > 1 ? ('有 ' + all.length + ' 个目标，正在用第 ' + (idx + 1) + ' 个：' + String(picked.url || '').slice(0, 100)) : null;
    return { target: picked, hint: hint, list: all, index: idx };
  }

  const byIdx = o.target != null ? Number(o.target) : null;
  if (byIdx != null && (!Number.isInteger(byIdx) || byIdx < 0 || byIdx >= all.length)) {
    throw new Error('--target ' + o.target + ' 超出范围（0..' + (all.length - 1) + '）\n当前目标清单：\n' + listText());
  }
  const mUrl = o.url != null ? matcher(o.url) : null;
  const mTitle = o.title != null ? matcher(o.title) : null;
  const hits = all.map((t, i) => ({ t, i })).filter((x) =>
    (byIdx == null || x.i === byIdx) &&
    (!mUrl || mUrl(x.t.url) || mUrl(x.t.title)) &&
    (!mTitle || mTitle(x.t.title) || mTitle(x.t.url)));

  if (!hits.length) {
    const why = [o.url != null ? '--url ' + o.url : '', o.title != null ? '--title ' + o.title : '', byIdx != null ? '--target ' + byIdx : '']
      .filter(Boolean).join(' + ');
    throw new Error('选不到目标（' + why + '）。当前目标清单：\n' + listText());
  }
  if (hits.length > 1) {
    throw new Error('命中 ' + hits.length + ' 个目标，请收窄条件（加 --title 或 --target）：\n'
      + hits.map((x) => desc(x.t, x.i)).join('\n'));
  }
  const pick = hits[0].t;
  return { target: pick, hint: null, list: all, index: hits[0].i };
}

/** 选主窗口页面（兼容旧调用）：优先 renderer/index.html，其次第一个 page */
function pickPage(ps) {
  try { return selectTarget(ps, {}).target; } catch (e) { return null; }
}

/** 等主窗口目标出现（侧栏 data: 页先弹出来是常态，不能拿到它就开跑） */
async function waitMainPage(ms, opts) {
  const o = opts || {};
  const explicit = o.url != null || o.title != null || o.target != null;
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < ms) {
    try {
      const ps = await listTargets();
      const picked = selectTarget(ps, o);
      last = picked;
      if (picked.target && (explicit || /renderer\/index\.html/.test(String(picked.target.url)))) return picked;
    } catch (e) { if (e && /选不到目标|命中|超出范围/.test(e.message)) throw e; /* 还没起来，继续等 */ }
    await sleep(400);
  }
  if (last) return last;
  return selectTarget(await listTargets().catch(() => []), o);
}

/** 等页面真的就绪：readyState=complete 且（给了 marker 时）marker 出现。
 *  今晚踩过：拿到主窗口目标不代表应用加载完 —— 早 1 秒求值就得到 nodes:0 / ready:false。 */
async function waitReady(ws, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const st = await evalExpr(ws, '({ rs: document.readyState, mm: typeof window.MMApp, nodes: document.querySelectorAll("jmnode").length })');
      if (st && st.rs === "complete" && (st.mm !== "undefined" || st.nodes > 0)) return st;
    } catch (e) { /* 还在加载 */ }
    await sleep(400);
  }
  return null;
}

async function main() {
  let child = null;
  if (doLaunch) {
    child = launchApp();
    process.stderr.write('[ui-probe] 已启动：electron --remote-debugging-port=' + PORT + ' .（端口在前！）\n');
  }

  const ps = await waitPort(doLaunch ? 30000 : 3000);
  if (!ps) await dieNoPort(doLaunch ? '应用起来了但 30s 内没有调试目标' : '端口没有响应（进程可能已经退出 —— 见下面三条常见原因）');

  const picked = await waitMainPage(doLaunch ? 40000 : 15000, { url: wantUrl, title: wantTitle, target: wantTarget });
  const page = picked && picked.target;
  if (picked && picked.hint) process.stderr.write('[ui-probe] ' + picked.hint + '\n');
  /* 选不到 ⇒ 响亮报错 + 列清单（今天就是静默落回默认，读数全是 MM undefined） */
  if (!page) {
    const list = (picked && picked.list) || [];
    console.error('[ui-probe] 没有可用的 page 目标（共 ' + list.length + ' 个）');
    list.forEach((t, i) => console.error('  #' + i + ' [' + t.type + '] ' + String(t.url || '').slice(0, 120) + '  ｜ 标题：' + String(t.title || '').slice(0, 60)));
    process.exit(1);
  }
  if (picked && picked.index != null) out_targetIndex(picked.index);
  if (!page) await dieNoPort('端口通了但没有 page 目标');

  const out = { port: PORT, target: { id: page.id, url: page.url, title: page.title }, jsonListHttp: 200 };

  if (wantEval || wantRect || wantClick || wantShot) {
    const ws = await connect(page.webSocketDebuggerUrl);
    try {
      await send(ws, 'Runtime.enable', {});
      await send(ws, 'Page.enable', {}).catch(() => {});
      const ready = await waitReady(ws, doLaunch ? 30000 : 10000);
      out.ready = ready || { state: 'not-ready' };

      if (wantEval) {
        out.eval = await evalExpr(ws, String(wantEval));
      }

      if (wantRect) {
        out.rect = await evalExpr(ws, `(function(){var el=document.querySelector(${JSON.stringify(String(wantRect))});if(!el)return null;var r=el.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height),top:Math.round(r.top),left:Math.round(r.left)};})()`);
        if (out.rect === null) { console.error('[ui-probe] 选择器没找到：' + wantRect); process.exitCode = 1; }
      }

      if (wantShot) {
        const target = path.isAbsolute(String(wantShot)) ? String(wantShot) : path.join(ROOT, String(wantShot));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const s = await send(ws, 'Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, Math.max(TIMEOUT_MS, 20000));
        fs.writeFileSync(target, Buffer.from(s.data, 'base64'));
        out.shot = { file: target, bytes: fs.statSync(target).size };
      }

      if (wantClick) {
        const sel = String(wantClick);
        const box = await evalExpr(ws, `(function(){var el=document.querySelector(${JSON.stringify(sel)});if(!el)return null;var r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};})()`);
        if (!box) { console.error('[ui-probe] 选择器没找到：' + sel); process.exitCode = 1; }
        else {
          const x = Math.round(box.x), y = Math.round(box.y);
          const base = { x, y, button: 'left', clickCount: 1 };
          try {
            /* 先移动再按下/抬起：缺 mousemove 时部分菜单不认 */
            await send(ws, 'Input.dispatchMouseEvent', Object.assign({ type: 'mouseMoved' }, base), CLICK_TIMEOUT_MS);
            await send(ws, 'Input.dispatchMouseEvent', Object.assign({ type: 'mousePressed' }, base), CLICK_TIMEOUT_MS);
            await send(ws, 'Input.dispatchMouseEvent', Object.assign({ type: 'mouseReleased' }, base), CLICK_TIMEOUT_MS);
            out.click = { selector: sel, at: { x, y }, result: 'dispatched' };
          } catch (e) {
            /* 【要求②】**点原生菜单不许卡死**：超时/无响应 ⇒ 跳过并如实报，不把整轮拖死。 */
            const why = e && e.timeout ? ('超时 ' + CLICK_TIMEOUT_MS + 'ms') : String((e && e.message) || e);
            out.click = { selector: sel, at: { x, y }, result: 'skipped', why: why,
              hint: '原生菜单（Electron Menu）是 OS 级模态，CDP 的合成点击会阻塞主线程 ⇒ 按设计跳过，改用截图 + 手工判读' };
            process.stderr.write('[ui-probe] 点击被跳过（' + why + '）—— 原生弹层是模态，合成点击会阻塞；本轮不卡死 ✓\n');
          }
        }
      }
    } finally {
      try { ws.close(); } catch (e) {}
      await sleep(120);   /* 让 libuv 把 handle 关干净；立刻 exit 会 3221226505（uv async assertion） */
    }
  }

  console.log(j(out));

  if (child && !keepAlive) {
    try { child.kill(); } catch (e) {}
  }
  process.exitCode = process.exitCode || 0;
  await sleep(80);
  return;   /* 自然退出：不再 process.exit()（那个会把 libuv 断言撞出来） */
}

out_targetIndex.value = null;
function out_targetIndex(i) { out_targetIndex.value = i; }

module.exports = { selectTarget, matcher, pickPage };

if (require.main === module) {
  main().catch((e) => { console.error('[ui-probe] 失败：' + ((e && e.message) || e)); process.exit(1); });
}
