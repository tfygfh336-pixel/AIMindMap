/**
 * 卡 tmwbpvtfm ①/③：**主进程侧** `chipMode` 读数（真函数，不是另一份实现）。
 *
 * 判据（三档，各一条）：
 *   C1 页面回执 ok + occurrences 恰好本批 ⇒ `chipMode === 'plugin'`、`occurrences === N`
 *   C2 页面说插件不在位（`reason:'plugin-absent'`）⇒ 走文本兜底，`chipMode === 'text'` + `chipReason` 有值
 *      （**降级必须可见**，不许静默）
 *   C3 半途落块（`landed > 0` 但形状不全）⇒ **不许**再写文本（同一批不许变两遍）
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sidebar = require('../main-dsh-sidebar.js');

const SOURCE = 'reference';

function fakeView(responder) {
  return {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      executeJavaScript: async (code) => {
        /* 真函数会把注入串交给页面；这里只在被问到 chip 注入时给回执，
         * 文本兜底那条（写 draft）也返回一个"写进去了"的形状。 */
        const isChip = String(code).indexOf('__AIMM_CHIP_INSERT__') >= 0
          || String(code).indexOf('aimm-chip') >= 0
          || String(code).indexOf('payload') === -1 ? /occurrences|plugin-absent/.test(String(code)) : true;
        return typeof responder === 'function' ? responder(String(code), isChip) : responder;
      }
    }
  };
}

/* 让 `prefillComposer` 认为"服务在跑、view 可用" —— 这是它的两个前置条件 */
function arm(view) {
  sidebar.__setFeedViewForTest(view, 'running');
}

afterEach(() => {
  sidebar.__setFeedViewForTest(null, 'idle');
});

describe('主进程 chipMode 读数：真送进 / 降级 / 半途', () => {
  it('C1 页面回执本批 N 个 reference 块 ⇒ chipMode=plugin 且 occurrences=N', async () => {
    const items = [
      { source: SOURCE, ref: 'comnet/课程笔记', label: '课程笔记', clipboardText: 'comnet/课程笔记', appearance: 'file' },
      { source: SOURCE, ref: 'comnet/书', label: '书', clipboardText: 'comnet/书', appearance: 'file' }
    ];
    arm(fakeView(() => JSON.stringify({ ok: true, route: 'insertReference', added: items.length,
      before: [], occurrences: items })));
    const r = await sidebar.prefillComposer('comnet/课程笔记\ncomnet/书', { seq: 6101 });
    expect(r.chipMode, 'chipMode 必须是 plugin').toBe('plugin');
    expect(r.chipRoute).toBe('insertReference');
    expect(r.occurrences, 'chip 元素数应等于本批条数').toBe(2);
    expect(r.items).toBe(2);
  });

  it('C2 页面说插件不在位 ⇒ chipMode=text 且有 chipReason（降级可见，不许静默）', async () => {
    arm(fakeView(() => JSON.stringify({ ok: false, reason: 'plugin-absent' })));
    const r = await sidebar.prefillComposer('comnet/课程笔记\ncomnet/书', { seq: 6102 });
    expect(r.chipMode, '降级就写 text').toBe('text');
    expect(r.chipReason, '原因必须留痕').toBeTruthy();
    const last = sidebar.__getLastPrefillForTest ? sidebar.__getLastPrefillForTest() : null;
    if (last) expect(last.chipMode).toBe('text');
  });

  it('C3 半途落了块但形状不全 ⇒ 不许再降级写文本（同一批不变两遍）', async () => {
    /* 只落 1 个（本批 2 个）⇒ judge 判 red，但 landed>0 ⇒ prefillComposer 必须停在 chip 侧 */
    const one = [{ source: SOURCE, ref: 'comnet/课程笔记', label: '课程笔记', clipboardText: 'comnet/课程笔记', appearance: 'file' }];
    arm(fakeView(() => JSON.stringify({ ok: true, route: 'insertReference', added: 1, before: [], occurrences: one })));
    const r = await sidebar.prefillComposer('comnet/课程笔记\ncomnet/书', { seq: 6103 });
    expect(r.ok, '形状不全 ⇒ 不许报成功').toBe(false);
    expect(r.chipMode, '落了块就留在 plugin 侧，不再写文本').toBe('plugin');
    expect(r.landed).toBeGreaterThan(0);
  });
});
