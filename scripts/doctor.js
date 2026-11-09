#!/usr/bin/env node
/**
 * scripts/doctor.js —— 给人用的一键体检（五条）。**不是门禁**，不挂 verify 链。
 * ------------------------------------------------------------
 * 为什么有它：「代理继承」那次根因排查靠的是翻日志 + 逐个猜环境变量，对人不友好。
 * 这一条命令把五个最常见的"启动不对"讲成人话：每条给「正常/异常 + 怎么修」。
 *
 * 五条：
 *   ① 当前 shell 有没有代理变量（有则点名哪几个）—— 代理会劫持模型通道，表现为 `model listing` 失败
 *   ② 主版本数据目录是不是工程内 `.appdata`
 *   ③ `%APPDATA%\AI MindMap` 是否存在（按"零新增"口径，应为**否**）
 *   ④ 最近一次启动日志里有没有 `model listing ... loaded N model(s)`
 *   ⑤ 服务端口（日志里最后一条 `dsh web: http://127.0.0.1:<port>` + 真连一次）
 *
 * 用法：
 *   node scripts/doctor.js                 # 查本仓库的 .appdata
 *   node scripts/doctor.js --home <dsh-home>
 *   node scripts/doctor.js --json
 * 退出码：永远 0（给人看的工具）；要接 CI 就解析 --json 的 ok。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const net = require('net');
const os = require('os');

const REPO = path.resolve(__dirname, '..');

const args = (() => {
  const out = { home: null, json: process.argv.indexOf('--json') >= 0 };
  const i = process.argv.indexOf('--home');
  if (i > 0 && process.argv[i + 1]) out.home = process.argv[i + 1];
  return out;
})();

const exists = (p) => { try { fs.statSync(p); return true; } catch (e) { return false; } };

function resolveHome() {
  if (args.home) return path.resolve(args.home);
  return path.join(REPO, '.appdata', 'dsh-home');
}

function readLog(userData) {
  const cands = [path.join(userData, 'dsh-service.log'), path.join(userData, 'dsh-home', 'dsh-service.log')];
  for (const p of cands) if (exists(p)) return { path: p, text: fs.readFileSync(p, 'utf8') };
  return { path: null, text: '' };
}

/** 当前这轮 boot 段：最后一条 `dsh web:` 之前一条起（与 check-embedded-dsh 同口径） */
function currentBoot(text) {
  const lines = text.split('\n');
  const idx = [];
  lines.forEach((l, i) => { if (/dsh web: http:\/\/127\.0\.0\.1:\d+/.test(l)) idx.push(i); });
  const start = idx.length >= 2 ? idx[idx.length - 2] : 0;
  return { section: lines.slice(start).join('\n'), webLine: idx.length ? lines[idx[idx.length - 1]] : null };
}

function tcpProbe(port, timeoutMs) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
    s.setTimeout(timeoutMs || 1500, () => { s.destroy(); resolve(false); });
    s.on('error', () => resolve(false));
  });
}

const PROXY_KEYS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];

(async () => {
  const home = resolveHome();
  const userData = path.dirname(home);
  const rows = [];
  const add = (name, ok, detail, fix) => rows.push({ name, ok: !!ok, detail, fix });

  /* ① 代理变量 */
  const set = PROXY_KEYS.filter((k) => String(process.env[k] || '').trim());
  add('① 代理变量', set.length === 0,
    set.length ? ('有：' + set.map((k) => k + '=' + String(process.env[k]).slice(0, 40)).join(' ｜ '))
      : '当前 shell 没有 HTTP(S)_PROXY / ALL_PROXY',
    set.length ? ('修：cmd 里 `set ' + set[0] + '=`（或 PowerShell `$env:' + set[0] + '=""`）后重开应用；' +
      '代理若必须存在，就把它配进应用自己的环境，而不是让子进程继承') : '');

  /* ② 工程内 .appdata */
  const appdata = path.join(REPO, '.appdata');
  const inProject = path.resolve(userData) === path.resolve(appdata);
  add('② 数据目录在工程内 .appdata', inProject && exists(appdata),
    'userData = ' + userData + (inProject ? '' : '（不在工程内）'),
    (inProject && exists(appdata)) ? '' : '修：用工程根的启动器启动（它会设 AI_MINDMAP_USER_DATA=<工程>/.appdata），别直接双击 electron');

  /* ③ 旧路径 */
  const legacy = path.join(process.env.APPDATA || '', 'AI MindMap');
  const legacyExists = !!process.env.APPDATA && exists(legacy);
  add('③ 旧路径 %APPDATA%\\AI MindMap 不存在', !legacyExists,
    '路径：' + legacy + ' ⇒ ' + (legacyExists ? '存在（异常）' : '不存在（正常）'),
    legacyExists ? ('修：确认新目录已生效后，把它改名成 `AI MindMap.old-<日期>`（别直接删，先留一份）') : '');

  /* ④ 启动日志里的 model listing */
  const log = readLog(userData);
  const boot = currentBoot(log.text);
  const m = /model listing[^\n]*loaded\s+(\d+)\s+model\(s\)/.exec(boot.section) || /loaded\s+(\d+)\s+model\(s\)/.exec(boot.section);
  const listFail = /model listing[^\n]*(failed|error)/i.test(boot.section);
  add('④ 启动日志有 model listing', !!m,
    m ? ('loaded ' + m[1] + ' model(s) ｜ 日志：' + (log.path || '(无)'))
      : ('日志里没找到' + (listFail ? '（有失败行）' : '') + ' ｜ 日志：' + (log.path || '不存在')),
    m ? '' : '修：① 先看本条①有没有代理变量；② 重启应用后再发一句话触发一次模型调用；③ 仍没有就看日志里的 `model listing` 那几行');

  /* ⑤ 服务端口 */
  let port = null;
  if (boot.webLine) { const pm = /:(\d+)\//.exec(boot.webLine); if (pm) port = Number(pm[1]); }
  const listening = port ? await tcpProbe(port) : false;
  add('⑤ 服务端口', !!port && listening,
    port ? ('port=' + port + ' ｜ TCP ' + (listening ? '可连' : '连不上'))
      : ('没找到 `dsh web: http://127.0.0.1:<port>` 行 ｜ 日志：' + (log.path || '不存在')),
    (port && listening) ? '' : '修：重启应用；若端口被占（EADDRINUSE），在日志里搜 `EADDRINUSE` 并换端口或结束占用进程');

  /* 输出 */
  if (args.json) {
    process.stdout.write(JSON.stringify({ ok: rows.every((r) => r.ok), home, userData, rows }, null, 2) + '\n');
    return;
  }
  console.log('AI MindMap 体检（' + REPO + '）');
  console.log('实例：' + home);
  rows.forEach((r) => {
    console.log((r.ok ? '[正常] ' : '[异常] ') + r.name + ' —— ' + r.detail);
    if (!r.ok && r.fix) console.log('         ↳ ' + r.fix);
  });
  const bad = rows.filter((r) => !r.ok).length;
  console.log(bad ? ('共 5 条，异常 ' + bad + ' 条') : '共 5 条，全部正常');
})().catch((e) => {
  console.error('doctor 自身出错：' + (e && e.message || e));
  process.exitCode = 2;
});
