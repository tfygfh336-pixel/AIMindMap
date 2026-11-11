/* ============================================================
 * ui-probe 目标选择（卡 tmwbsayzy）
 * ------------------------------------------------------------
 * 守的就是今天踩的那个坑：一个实例里有多个 page 目标（画布 / DSH 侧栏 / 空白页）时，
 * 不指定就**默认落第一个** ⇒ 读数全是 `MM undefined`。
 * 这里不需要真起应用：目标列表是假的，只测选择逻辑与报错文案。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { selectTarget, matcher } = require('../scripts/ui-probe.js');

const LIST = [
  { type: 'page', url: 'file:///D:/.user_skills/ai-mind-map/renderer/index.html', title: 'AI MindMap — 智能笔记工具' },
  { type: 'page', url: 'about:blank', title: '' },
  { type: 'page', url: 'http://127.0.0.1:3080/sidebar', title: 'DSH 侧栏' },
  { type: 'service_worker', url: 'file:///sw.js', title: '' }
];

describe('ui-probe 目标选择', () => {
  it('不传参数：优先 renderer/index.html，且多目标时给一行可见提示', () => {
    const r = selectTarget(LIST, {});
    expect(r.target.url).toContain('renderer/index.html');
    expect(r.hint).toContain('有 3 个目标');
    expect(r.hint).toContain('正在用第 1 个');
  });

  it('只传一个目标时不打提示（单目标场景无噪声）', () => {
    const r = selectTarget([LIST[0]], {});
    expect(r.target.url).toContain('renderer/index.html');
    expect(r.hint).toBe(null);
  });

  it('--url 子串能选中侧栏（不落回默认）', () => {
    expect(selectTarget(LIST, { url: 'sidebar' }).target.title).toBe('DSH 侧栏');
  });

  it('--url 支持 /正则/', () => {
    expect(selectTarget(LIST, { url: '/^file:.*renderer/' }).target.url).toContain('renderer/index.html');
  });

  it('--title 子串能选中', () => {
    expect(selectTarget(LIST, { title: '侧栏' }).target.url).toContain('sidebar');
  });

  it('--target 序号按 /json/list 顺序（0 基）', () => {
    expect(selectTarget(LIST, { target: '2' }).target.title).toBe('DSH 侧栏');
  });

  it('选不到：**抛错**并列出全部 page 目标（类型+URL+标题），不静默落回默认', () => {
    let err = null;
    try { selectTarget(LIST, { url: 'not-exist-anywhere' }); } catch (e) { err = e; }
    expect(err).toBeTruthy();
    expect(err.message).toContain('选不到目标');
    expect(err.message).toContain('当前目标清单');
    expect(err.message).toContain('renderer/index.html');
    expect(err.message).toContain('DSH 侧栏');
    /* service_worker 不算 page，不该出现在清单里 */
    expect(err.message).not.toContain('sw.js');
  });

  it('命中多个：抛错并要求收窄（不许自己挑一个）', () => {
    let err = null;
    try { selectTarget(LIST, { url: '' }); } catch (e) { err = e; }
    expect(err).toBeTruthy();
    expect(err.message).toContain('命中');
    expect(err.message).toContain('收窄');
  });

  it('--target 越界：报错并给出合法范围', () => {
    let err = null;
    try { selectTarget(LIST, { target: '9' }); } catch (e) { err = e; }
    expect(err).toBeTruthy();
    expect(err.message).toContain('超出范围');
    expect(err.message).toContain('0..2');
  });

  it('matcher：子串与正则两种形态', () => {
    expect(matcher('index')(  'file:///renderer/index.html')).toBe(true);
    expect(matcher('/INDEX/i')('file:///renderer/index.html')).toBe(true);
    expect(matcher('nope')('file:///renderer/index.html')).toBe(false);
  });
});
