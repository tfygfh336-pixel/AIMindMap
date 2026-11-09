/* ============================================================
 * tests/mm-visual-gate.test.js —— mm-visual 内联渲染门禁的**自检**（2026-11-06）
 * 守两件事：
 *   ① 静态判据：插件源码里的三条不变量（四种围栏语言 / ok 分支 / error 分支 + 原因节点）
 *   ② 运行期判据：正例=卡片、负例=原因，且**两种场景下原文都不许裸露**
 * 每组都配"坏值必须红"——否则这条门禁自己就是恒绿。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { judgeSource, judgeSnapshot } = require('../scripts/smoke/mm-visual-judge.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));

/** 插件源码：优先读副本实例里的那份；读不到就跳过静态那组（并**响亮**说明原因） */
const PLUGIN = path.join('D:', '\\', '.user_skills', 'ai-mind-map', '.appdata', 'dsh-home',
  'plugins', 'dsh-inline-visual', 'lib', 'client.js');
const pluginSrc = fs.existsSync(PLUGIN) ? fs.readFileSync(PLUGIN, 'utf8') : '';

describe('静态判据：插件源码里的三条不变量', () => {
  it.skipIf(!pluginSrc)('真实插件源码 ⇒ 三条全在', () => {
    const r = judgeSource(pluginSrc);
    expect(r.why).toBe('');
    expect(r.ok).toBe(true);
    expect(r.checks.hasErrPath).toBe(true);
    expect(r.checks.hasErrNode).toBe(true);
  });

  it('坏值：把 error 分支删掉 ⇒ 必须红', () => {
    const broken = String(pluginSrc || 'const x = "mm-visual"; dataset.state = "ok"; dsh-mmv-err; createElement("figure");')
      .replace(/dataset\.state\s*=\s*["']error["']/g, '/* removed */');
    const r = judgeSource(broken);
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/hasErrPath/);
  });

  it('坏值：围栏语言少一种（只剩 mm-visual）⇒ 必须红', () => {
    const broken = 'const LANGS = ["mm-visual"]; dataset.state = "ok"; dataset.state = "error"; dsh-mmv-err; createElement("figure");';
    const r = judgeSource(broken);
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/hasLangs/);
  });
});

describe('运行期判据：正例渲染成卡片、负例显示原因、原文都不裸露', () => {
  it('正例：1 张卡 + state=ok + 卡内有 svg + 原文 0 ⇒ 绿', () => {
    const r = judgeSnapshot({ cards: 1, state: 'ok', svgCount: 1, rawFences: 0 }, 'positive');
    expect(r.ok).toBe(true);
  });

  it('正例坏值：原文还裸露（rawFences=1）⇒ 红', () => {
    const r = judgeSnapshot({ cards: 1, state: 'ok', svgCount: 1, rawFences: 1 }, 'positive');
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/裸露原文=1/);
  });

  it('正例坏值：卡片没渲染（cards=0）⇒ 红', () => {
    expect(judgeSnapshot({ cards: 0, state: '', rawFences: 1 }, 'positive').ok).toBe(false);
  });

  it('正例坏值：卡是空的（卡内 svg=0）⇒ 红', () => {
    expect(judgeSnapshot({ cards: 1, state: 'ok', svgCount: 0, rawFences: 0 }, 'positive').ok).toBe(false);
  });

  it('负例：1 张错误卡 + 有原因 + 原文 0 ⇒ 绿', () => {
    const r = judgeSnapshot({ errCards: 1, errText: '✗ JSON 解析失败：Unexpected token · 下方保留原始代码', rawFences: 0 }, 'negative');
    expect(r.ok).toBe(true);
  });

  it('负例坏值：错误卡没有原因（空文本）⇒ 红', () => {
    const r = judgeSnapshot({ errCards: 1, errText: '', rawFences: 0 }, 'negative');
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/原因文本/);
  });

  it('负例坏值：坏 JSON 直接把原文裸出来（没有错误卡）⇒ 红', () => {
    const r = judgeSnapshot({ errCards: 0, errText: '', rawFences: 1 }, 'negative');
    expect(r.ok).toBe(false);
  });
});

describe('口径修正《链接口径修正》：详情 https 允许 / 内嵌禁网 / 装饰件豁免', () => {
  const { judgeLinkPolicy, judgeDecor } = require('../scripts/smoke/mm-visual-judge.js');

  it('详情里的 https 链接 ⇒ 交系统浏览器 = 允许（handoff）', () => {
    const r = judgeLinkPolicy('https://example.com/a', 'detail');
    expect(r.ok).toBe(true);
    expect(r.verdict).toBe('handoff');
  });

  it('内嵌 HTML 里的 https ⇒ 必须被拒且给原因', () => {
    const r = judgeLinkPolicy('https://example.com/a', 'embedded');
    expect(r.ok).toBe(false);
    expect(r.verdict).toBe('reject');
    expect(r.why).toMatch(/禁网/);
  });

  it('两种宿主下 javascript: 都拒', () => {
    expect(judgeLinkPolicy('javascript:alert(1)', 'detail').ok).toBe(false);
    expect(judgeLinkPolicy('javascript:alert(1)', 'embedded').ok).toBe(false);
  });

  it('装饰/操作件：点了有反馈 ⇒ 绿，且标 exempt（不走禁网判据）', () => {
    const r = judgeDecor({ tag: 'button', role: 'button' }, true);
    expect(r.ok).toBe(true);
    expect(r.exempt).toBe(true);
  });

  it('装饰/操作件：点了没反馈 ⇒ 红（只判这一条）', () => {
    const r = judgeDecor({ tag: 'button', role: 'button' }, false);
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/没有反馈/);
  });

  it('带 href 的按钮不享受装饰件豁免（按链接口径判）', () => {
    const r = judgeDecor({ tag: 'button', href: 'https://x' }, true);
    expect(r.ok).toBe(false);
    expect(r.exempt).toBe(false);
  });
});

describe('静态加严：退化回裸文本的两种形状', () => {
  it('真实插件源码 ⇒ 七条不变量全在（含 藏原始块 / 插卡片）', () => {
    const r = judgeSource(pluginSrc);
    expect(r.checks.hasHideRaw).toBe(true);
    expect(r.checks.hasInsertCard).toBe(true);
    expect(r.ok).toBe(true);
  });

  it('坏值：去掉 data-mmv-hidden（原文不再被藏）⇒ 红', () => {
    const broken = String(pluginSrc).replace(/data-mmv-hidden/g, '/* removed */');
    const r = judgeSource(broken);
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/hasHideRaw/);
  });

  it('坏值：去掉 insertBefore（卡片不插入消息流）⇒ 红', () => {
    const broken = String(pluginSrc).replace(/insertBefore\(/g, '/* removed */(');
    const r = judgeSource(broken);
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/hasInsertCard/);
  });
});
