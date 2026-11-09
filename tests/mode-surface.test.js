/* ============================================================
 * tests/mode-surface.test.js —— 「画图模式 × 工具栏控件」的机械判据（卡 tmw6x0in6）
 * ------------------------------------------------------------
 * 它守四件事（都只有一处真源，本文件不另立一套）：
 *   ① **接线**：`renderer/app-core.js` 的 `CAP_CONTROLS` 里每个 `target: '#x'`，在 `renderer/index.html`
 *      里**真有**那个 id（改名/删按钮却忘了改控件表 ⇒ 这里红，而不是"藏不住也没人发现"）；
 *   ② **能力 id 有效**：每个 `cap` 在 `src/diagram/profiles.js` 的 76 行里真的存在（写错一个字母 ⇒ 红）；
 *   ③ **隐藏必须不占位**：`renderer/style.css` 必须有**未被收窄作用域**的
 *      `[data-cap-off] { display: none !important; }` —— 收窄成 `#profile-bar [data-cap-off]`
 *      会让工具栏按钮藏不住（源码注释里记着这次事故）；
 *   ④ **矩阵**：5 剖面 × 6 控件逐格断言（哪格该 ✗ 就写死在期望里 ⇒ 改矩阵必须连同这张表一起改，
 *      否则"悄悄把某个控件的隐藏去掉"不会被任何人看见）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const P = require('../src/diagram/profiles.js');

/** 从 app-core.js 的 CAP_CONTROLS 里取 {id, cap, target}（与 .review/20261108-画图模式收敛/gen.js 同一口径） */
function capControls() {
  const lines = read('renderer/app-core.js').split('\n');
  const start = lines.findIndex((l) => l.indexOf('const CAP_CONTROLS') >= 0);
  const out = [];
  for (let i = start; i < start + 120; i++) {
    const m = (lines[i] || '').match(/\{\s*id:\s*'([^']+)',\s*cap:\s*'([^']+)'/);
    if (!m) continue;
    const win = lines.slice(i, i + 3).join(' ');
    const t = win.match(/target:\s*'#([^']+)'/);
    const graphHidden = /graphHidden:\s*true/.test(win);
    if (out.some((c) => c.id === m[1])) continue;
    out.push({ id: m[1], cap: m[2], target: t ? t[1] : null, graphHidden: graphHidden });
  }
  return out;
}

describe('画图模式 × 工具栏控件：接线与口径', () => {
  it('① CAP_CONTROLS 的每个 target 在 index.html 里真实存在', () => {
    const html = read('renderer/index.html');
    const missing = capControls().filter((c) => c.target && !new RegExp('id="' + c.target + '"').test(html));
    expect(missing.map((c) => c.id + '→#' + c.target)).toEqual([]);
  });

  it('② 每个 cap 都能在能力矩阵里查到（写错一个字母就红）', () => {
    const bad = capControls().filter((c) => {
      try { return typeof P.markOf('complex', c.cap) !== 'string'; } catch (e) { return true; }
    });
    expect(bad.map((c) => c.id + '→' + c.cap)).toEqual([]);
  });

  it('③ 隐藏机制：存在**未被收窄**的 [data-cap-off]{display:none!important}', () => {
    const css = read('renderer/style.css');
    expect(css).toMatch(/\[data-cap-off\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
    /* 收窄作用域的形态（会藏不住工具栏按钮）——出现即红 */
    expect(css).not.toMatch(/#profile-bar\s+\[data-cap-off\]\s*\{\s*display/);
  });

  it('④ 矩阵逐格：5 剖面 × 6 控件（期望写死；改矩阵必须同步改这里）', () => {
    const EXPECT = {
      'search-locate':  ['✓', '○', '✓', '✓', '✓'],
      'view-reset':     ['✓', '✓', '✓', '✓', '✓'],
      'offsets-clear':  ['✓', '✗', '✗', '○', '✓'],
      'radial-sunflower': ['○', '✗', '✗', '✗', '✗']
    };
    const mark = (cap, p) => P.markOf(p, cap);
    const actual = {};
    capControls().forEach((c) => { actual[c.id] = P.PROFILES.map((p) => mark(c.cap, p)); });
    expect(actual).toEqual(EXPECT);
  });

  it('⑤ 裁决 A：见"图渲染器下点了没反应"而隐藏的控件，恰好是 收起全部 + 径向', () => {
    const gh = capControls().filter((c) => c.graphHidden).map((c) => c.id).sort();
    expect(gh).toEqual(['radial-sunflower']);   // 【tmw90mtv8】「收起全部」按钮已按老板要求删除
    expect(capControls().map((c) => c.id)).not.toContain('fold-expand');
  });

  it('⑤b 运行时确实按渲染器再藏一次（app-core 里有 graphHidden ∧ capDrawsGraph 的分支）', () => {
    const src = read('renderer/app-core.js');
    expect(src).toMatch(/hiddenByRenderer\s*=\s*!!\(c\.graphHidden && graphNow\)/);
  });

  it('④b 全覆盖模式（complex）零隐藏：没有任何控件在它那一列是 ✗', () => {
    const hidden = capControls().filter((c) => P.markOf('complex', c.cap) === P.REJECTED);
    expect(hidden.map((c) => c.id)).toEqual([]);
  });
});

/* 「隐藏 ⇒ element count = 0」的那一条要做**真帧**（本仓没有 jsdom）：
 *   node scripts/check-mode-surface.js --profile logic     ⇒ 期望 "隐藏 2 · DOM 命中 0"
 * 本文件只守"数据面 + 机制存在"，不假装它能读 DOM。 */
