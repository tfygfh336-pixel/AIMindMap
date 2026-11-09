/* ============================================================
 * 「依据」回执的**展示侧**（F-028 / ai-retr-trace，卡 tmw504h9y-4）
 * ------------------------------------------------------------
 * 判的是"回执怎么画"，不是"回执怎么采"（采集在 `src/retrieval-trace.js`，有自己的判据）。
 * 三条口径逐条钉住：
 *   ① 没检索 ⇒ 明说"没查"（**不许**写成"命中 0 个节点"—— 那是另一件事）
 *   ② 有检索 ⇒ 条数/关键词/命中数/喂给模型数都在，且命中**可展开看到是哪些节点**
 *   ③ 没有 trace ⇒ 空串（老回包/桩/失败 ⇒ 会话卡片版面逐字节不变）
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---------- 最小 DOM 桩：app-ask.js 装载时只往 document 上挂一个 mousedown 监听 ---------- */
const doc = {
  listeners: {},
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
  getElementById() { return null; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  createElement() { return { style: {}, dataset: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }; },
  body: { appendChild() {} },
};

const sb = { window: {}, document: doc, console, setTimeout() {} };
sb.window.document = doc;
/* app-ask.js 里 `state()` 读 MM.getState；`topicOf` 读 adapter。都换成能算的最小实现 */
const MM0 = {
  escHtml: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  getState: () => ({ jm: {}, project: { name: 'comnet' } }),
  adapter: {
    available: () => true,
    getNode: (jm, id) => (id === 'kn-tcp' ? { id: 'kn-tcp', topic: 'TCP 三次握手' } : null),
  },
};
sb.window.MM = MM0;
/* app-ask.js 在**加载期**就对反馈候选模块做响亮守卫（缺了就抛）—— 这里给最小的替身，
 * 只要求"存在且是函数"（本文件不判反馈，那一块有自己的单测）。 */
sb.window.MMFeedbackCandidates = {
  askCollectAnswerSignals: () => ({}),
  deriveFeedbackCandidates: () => [],
  collectAnswerSignals: () => ({}),
  ASK_FB_MAX_CANDIDATES: 5,
};
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'app-ask.js'), 'utf8'), sb, { filename: 'app-ask.js' });
const MM = sb.window.MM;

describe('依据回执 · 没有 trace', () => {
  it('undefined / null / 非对象 ⇒ 空串（会话卡片版面不变）', () => {
    expect(MM.askTraceHtml(undefined)).toBe('');
    expect(MM.askTraceHtml(null)).toBe('');
    expect(MM.askTraceHtml('x')).toBe('');
  });
});

describe('依据回执 · 没检索', () => {
  it('searches 为空 ⇒ 明说"没有检索"，且**不许**写成"命中 0 个节点"', () => {
    const h = MM.askTraceHtml({ searches: [], keywords: [], hitIds: [], fed: [] });
    expect(h).toContain('这次没有检索');
    expect(h).not.toContain('命中 0 个节点');
  });
});

describe('依据回执 · 有检索', () => {
  const t = {
    searches: [
      { cmd: 'search', keyword: '三次握手', hitCount: 2, ids: ['kn-tcp', 'kn-close'] },
      { cmd: 'search', keyword: '拥塞', hitCount: 1, ids: ['kn-cc'] }
    ],
    keywords: ['三次握手', '拥塞'],
    hitIds: ['kn-tcp', 'kn-close', 'kn-cc'],
    fed: ['kn-tcp']
  };

  it('摘要给全四个数：次数 / 关键词 / 命中节点数 / 喂给模型数', () => {
    const h = MM.askTraceHtml(t);
    expect(h).toContain('查了 2 次');
    expect(h).toContain('三次握手');
    expect(h).toContain('拥塞');
    expect(h).toContain('命中 3 个节点');
    expect(h).toContain('喂给模型 1 个');
  });

  it('命中**可展开看到是哪些节点**（有标题的给标题，没有的给 id）', () => {
    const h = MM.askTraceHtml(t);
    expect(h).toContain('<details');
    expect(h).toContain('TCP 三次握手（kn-tcp）');   // 树里有 ⇒ 标题 + id
    expect(h).toContain('kn-close');                 // 树里没有 ⇒ 退回 id
  });

  it('命中超过 20 个 ⇒ 只列 20 个并点名还剩多少（不把整库贴进卡片）', () => {
    const many = { searches: [{ cmd: 'search', keyword: 'x', hitCount: 25, ids: [] }],
      keywords: ['x'], hitIds: Array.from({ length: 25 }, (_, i) => 'n' + i), fed: [] };
    const h = MM.askTraceHtml(many);
    expect(h.split('<li>').length - 1).toBe(21);      // 20 条 + "还有 5 个"
    expect(h).toContain('还有 5 个');
  });

  it('判别力：关键词里的 HTML 被转义（回执也是正文面，不许当 HTML 注入）', () => {
    const h = MM.askTraceHtml({ searches: [{ keyword: '<script>x</script>' }], keywords: ['<script>x</script>'],
      hitIds: [], fed: [] });
    expect(h).not.toContain('<script>');
    expect(h).toContain('&lt;script&gt;');
  });
});
