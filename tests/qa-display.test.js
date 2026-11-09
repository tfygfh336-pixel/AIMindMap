/* ============================================================
 * `type:"qa"` 问答记录的**展示**（卡 tmw504h9y-5）
 * ------------------------------------------------------------
 * 用户的话是"读起来像人写的"。旧形态是四段、两张标签各占一行：
 *   `<p><em>问：</em></p><p>问题</p><p><em>答：</em></p><p>回答</p>`  ← 像一张填好的表单
 * 新形态是"问句进引用块、回答就是正文"：`> 问题` + 回答段落。
 * 判据钉两件事：①形态（引用块 / 没有标签行）②**没有引入白名单外的标签或协议**（消毒链照旧）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const qa = require('../src/qa.js');
const W = require('../src/html-whitelist.js');

const entry = (over) => Object.assign({ q: '为什么慢？', a: '因为等锁。', at: '2026-11-06T10:00:00Z' }, over || {});

describe('qa 展示 · 形态', () => {
  it('问句进 `blockquote.qa-q`，回答是正文 —— 没有"问：/答："两张标签行', () => {
    const h = qa.appendHtml(entry());
    expect(h).toContain('<blockquote class="qa-q">');
    expect(h).toContain('<p>为什么慢？</p>');
    expect(h).toContain('<p>因为等锁。</p>');
    expect(h).not.toContain('<em>问：</em>');
    expect(h).not.toContain('<em>答：</em>');
  });

  it('来源标记（时间 + 模型）仍在最前面 —— 形态变了，"谁在什么时候问的"不能丢', () => {
    const h = qa.appendHtml(entry({ model: 'deepseek-v4.1-flash' }));
    expect(h.indexOf('AI 问答')).toBeGreaterThan(-1);
    expect(h.indexOf('AI 问答')).toBeLessThan(h.indexOf('<blockquote'));
    expect(h).toContain('deepseek-v4.1-flash');
    expect(h).toContain('2026-11-06 18:00');
  });

  it('没有提问文本（解释节点那一档）⇒ 一句说明，不生造一个空引用块', () => {
    const h = qa.appendHtml(entry({ q: '' }));
    expect(h).not.toContain('<blockquote');
    expect(h).toContain('我没有提问文本');
    expect(h).toContain('<p>因为等锁。</p>');
  });

  it('多行问句整段进引用块（不截断、不丢行）', () => {
    const h = qa.appendHtml(entry({ q: '第一行\n\n第二行', a: '答' }));
    const block = h.slice(h.indexOf('<blockquote'), h.indexOf('</blockquote>'));
    expect(block).toContain('第一行');
    expect(block).toContain('第二行');
  });
});

describe('qa 展示 · 仍然只是白名单里的东西', () => {
  it('新形态用到的标签都在 ALLOW_TAGS 里（没有新增标签/协议）', () => {
    const h = qa.appendHtml(entry({ q: '[看这个](javascript:alert(1))', a: '好的' }));
    const tags = Array.from(h.matchAll(/<\/?([a-z][a-z0-9]*)\b/gi)).map((m) => m[1].toLowerCase());
    const bad = Array.from(new Set(tags)).filter((t) => !W.isAllowedTag(t));
    expect(bad, '这些标签不在正文白名单里：' + bad.join(',')).toEqual([]);
    expect(h).not.toContain('href="javascript');
  });

  it('追加语义不变：两条记录之间用 `<hr>` 隔开（重复写入堆叠不覆盖）', () => {
    const one = qa.appendToDetail('', entry());
    const two = qa.appendToDetail(one, entry({ q: '第二个问题' }));
    expect(two.split('<hr>').length).toBe(2);
    expect(two).toContain('第二个问题');
  });
});
