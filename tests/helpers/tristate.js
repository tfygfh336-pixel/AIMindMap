/* ============================================================
 * tests/helpers/tristate.js —— 让单测也有**三态**（通过 / 真红 / **未验**）
 * ------------------------------------------------------------
 * 由来（卡 tmw5c430i）：全量里混着三类"根本不是缺陷"的红 ——
 *   ① **超时**：并发负载下 spawn 变慢 ⇒ `Test timed out in 60000ms`（报文里没有期望/实际）
 *   ② **无外网**：`ai-retr-trace` 要真的问一次模型
 *   ③ **基线过期**：期望值写死在一个已经漂移的数上
 * ①②不该算 `failed`，但**更不许静默变绿**：没验就必须显示"未验"。
 *
 * 用法（测试文件是 ESM，可用顶层 await）：
 *   import { hasNet, SLOW, NET_MARK, noNet } from './helpers/tristate.js';
 *   const NET = await hasNet();
 *   it('要联网的用例' + (NET ? '' : NET_MARK), async (ctx) => {
 *     if (!NET) return noNet(ctx, '要联网的用例');
 *     ...
 *   });
 *   it('昂贵用例', SLOW, async () => { ... });     // 120s 独立超时 + concurrent:false
 *
 * 未验的**标记**统一是名字后缀 `〔未验〕`，由 `tests/support/tristate-reporter.js` 计数，
 * 结束时打印 `failed=真N ｜ 未验=M`。
 * ============================================================ */
'use strict';

const net = require('net');

/** 测试名后缀标记（reporter 靠它分档） */
const NET_MARK = ' 〔未验〕';

/** 昂贵/易超时用例：120s 独立超时 + 不并发（把"慢"与"错"分开） */
const SLOW = { timeout: 120000, concurrent: false };

/** 假的无外网开关（自检用）：MM_FAKE_NO_NET=1 时一律当没网 */
function forcedNoNet() { return process.env.MM_FAKE_NO_NET === '1'; }

let cached = null;
/**
 * 有外网吗？**测真的**（TCP 连 1.1.1.1:443，800ms 上限），不读 env（env 会被代理改花）。
 * 结果缓存在模块级：全量跑只探一次。
 * @returns {Promise<boolean>}
 */
function hasNet() {
  if (forcedNoNet()) { cached = false; return Promise.resolve(false); }
  if (cached !== null) return Promise.resolve(cached);
  return new Promise((resolve) => {
    const sock = net.connect({ host: '1.1.1.1', port: 443 });
    const done = (v) => { try { sock.destroy(); } catch (e) { /* ignore */ } cached = v; resolve(v); };
    sock.setTimeout(800);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}

/** 无外网时的统一动作：**打印**原因 + skip（绝不许静默绿） */
function noNet(ctx, name) {
  console.warn('[未验] 无外网，本条未验：' + name);
  return ctx.skip();
}

module.exports = { hasNet, SLOW, NET_MARK, noNet };
