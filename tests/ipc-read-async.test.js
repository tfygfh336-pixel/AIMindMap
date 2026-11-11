/* ============================================================
 * tests/ipc-read-async.test.js —— 只读 IPC 通道**不许用同步 CLI**（卡 tmwa9as9o 的判据）
 * ------------------------------------------------------------
 * 缺陷形状（2026-11-10 实测，`.review/20261110-dblclick/probe-98.jsonl`）：
 *   只读通道原来全用 `runCli`（= **`spawnSync`**）跑 CLI。comnet 5848 节点上：
 *     `app:audit` **6315ms** ｜ `app:search` 869 ｜ `app:backlinks` 799 ｜ `app:related` 777
 *     ｜ `app:nodes` 702 ｜ `app:timeline` 607
 *   CLI 跑多久，**主进程**就同步停多久（实测同一份工作：同步挡 3541ms 主循环 vs 异步 0ms）。
 *   界面 eval/CDP 走主进程派发 ⇒ 用户看到"双击后 5021ms 才回话"，而渲染层 Profiler 却是 idle。
 *
 * 判据（静态、毫秒级；不启动 Electron）：这几条**只读**通道的处理体里
 *   ① 不许出现 `runCli(`（同步版）；② 必须是 `async`；③ 必须走 `runCliTextAsync(`。
 * 判别力：把任意一条改回 `runCli` ⇒ 本测试对那条**变红**（注入过，见下方自检第二段：
 *   同一个判据函数对"修前形状"的假源码必须返回红）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MAIN = path.join(ROOT, 'main.js');
const READ_CHANNELS = ['app:audit', 'app:search', 'app:timeline', 'app:backlinks', 'app:related', 'app:nodes'];

/** 取出某个 `ipcMain.handle('<ch>', ...)` 的处理体源码（到下一个 `ipcMain.handle(` 为止；够用且不误伤） */
function handlerBody(src, ch) {
  const at = src.indexOf("ipcMain.handle('" + ch + "'");
  if (at < 0) return null;
  const next = src.indexOf('ipcMain.handle(', at + 10);
  return src.slice(at, next < 0 ? src.length : next);
}

/** 判据本身（纯函数，可被注入的假源码驱动） */
function judge(src, ch) {
  const body = handlerBody(src, ch);
  if (body === null) return { ok: false, why: '找不到处理体' };
  if (!/ipcMain\.handle\('[^']+',\s*async\b/.test(body)) return { ok: false, why: '不是 async（同步处理体会挡住主进程）' };
  /* `runCliTextAsync` 里含 `runCli` 前缀 ⇒ 用**词边界 + 排除 Async** 判同步版 */
  if (/\brunCli\((?!\s*\))/.test(body) && !/runCliTextAsync/.test(body)) return { ok: false, why: '用了同步 runCli' };
  if (/\brunCli\(\s*\[/.test(body)) return { ok: false, why: '用了同步 runCli（即使同时有异步版）' };
  if (!/runCliTextAsync\(/.test(body)) return { ok: false, why: '没走 runCliTextAsync' };
  return { ok: true, why: '' };
}

describe('只读 IPC 通道不许用同步 CLI（tmwa9as9o）', () => {
  const src = fs.readFileSync(MAIN, 'utf8');

  it('异步跑 CLI 的唯一实现存在（runCliTextAsync）', () => {
    expect(/function runCliTextAsync\(args\)/.test(src)).toBe(true);
  });

  for (const ch of READ_CHANNELS) {
    it(ch + ' 是 async 且走 runCliTextAsync', () => {
      const r = judge(src, ch);
      expect(r.ok, ch + ': ' + r.why).toBe(true);
    });
  }

  it('判别力：把「修前形状」（同步 runCli）喂给同一判据必须判红', () => {
    const fake = "ipcMain.handle('app:audit', (e, p) => { const t = runCli(['orphans', p, '--json']);"
      + " return { orphans: JSON.parse(t) }; });\n";
    const r = judge(fake, 'app:audit');
    expect(r.ok).toBe(false);
  });

  it('反向：写通道仍走同步 runCli（本批只改只读，写路径语义未动）', () => {
    const body = handlerBody(src, 'app:link-nodes');
    expect(body).not.toBe(null);
    expect(/\brunCli\(/.test(body)).toBe(true);
  });
});
