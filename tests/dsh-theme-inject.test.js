/**
 * 卡 tmwd72cqz：`src/dsh-theme-inject.js` 的判据。
 *
 * 四条（对应卡片 ③）：
 *   ① 6 套组合各产出非空 CSS，且含 REQUIRED 里的每一个必需变量（少一个就红）
 *   ② light 与 dark 的 `--dsw-alias-bg-base` 值不同（证明两档真的是两套色）
 *   ③ **防手抄漂移**：用模块自己的 `parseSkinCss()` 重新解析 `renderer/skins/*.css`，
 *      与内联表逐值比对 ⇒ 任何一边改了没同步，这里立刻红
 *   ④ `verifyCss().expect` 与 `buildThemeCss()` 产出的值自洽（写的和判的是同一份）
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const T = require('../src/dsh-theme-inject.js');
const ROOT = path.resolve(__dirname, '..');

/** 从 buildThemeCss 的文本里抠出 `--var: value;` 表（不另写解析器判据，就按产物读） */
function varsFromCss(css) {
  const out = {};
  /* 不只 alias：圆角(--dsw-radius-*)与字号(--dsw-font-*-font-size)也要能读到 */
  const re = /(--dsw-[a-z0-9-]+)\s*:\s*([^;]+);/g;
  let m;
  while ((m = re.exec(String(css)))) out[m[1]] = m[2].trim();
  return out;
}

describe('6 套主题 → 注入 CSS', () => {
  const combos = [];
  T.SKINS.forEach((s) => T.THEMES.forEach((th) => combos.push([s, th])));

  it('① 6 套组合齐、CSS 非空、且每个必需变量都在', () => {
    expect(combos.length).toBe(6);
    combos.forEach(([skin, theme]) => {
      const css = T.buildThemeCss(skin, theme);
      expect(css, skin + '/' + theme + ' 应当产出 CSS').toBeTruthy();
      expect(css.length, skin + '/' + theme + ' 的 CSS 不该是空壳').toBeGreaterThan(80);
      const vars = varsFromCss(css);
      const missing = T.REQUIRED.filter((k) => !(k in vars));
      expect(missing, skin + '/' + theme + ' 缺必需变量：' + missing.join(' / ')).toEqual([]);
      /* 每条都得是**具体颜色**，不许把 undefined / 空值写进去 */
      Object.keys(vars).forEach((k) => {
        /* 颜色是 #hex/rgb/hsl/var()；圆角与字号是 4px/16px 这类**长度** ⇒ 两种都合法，只要不是空 */
        expect(vars[k], skin + '/' + theme + ' 的 ' + k + ' 不该是空值且必须是具体值')
          .toMatch(/^(#|rgb|hsl|var\()|^[0-9.]+(px|rem|em)$/);
      });
    });
  });

  it('② light 与 dark 的 bg-base 必须不同（两档是两套色，不是同一份）', () => {
    T.SKINS.forEach((skin) => {
      const l = varsFromCss(T.buildThemeCss(skin, 'light'))['--dsw-alias-bg-base'];
      const d = varsFromCss(T.buildThemeCss(skin, 'dark'))['--dsw-alias-bg-base'];
      expect(l, skin + ' light 应有 bg-base').toBeTruthy();
      expect(d, skin + ' dark 应有 bg-base').toBeTruthy();
      expect(l, skin + ' 的 light/dark bg-base 不该相同').not.toBe(d);
    });
  });

  it('③ 内联色表与 renderer/skins/*.css 原文逐值一致（防手抄漂移）', () => {
    const parsed = {};
    T.SKINS.forEach((s) => {
      const file = path.join(ROOT, 'renderer', 'skins', s + '.css');
      expect(fs.existsSync(file), '缺皮肤文件：' + file).toBe(true);
      Object.assign(parsed, T.parseSkinCss(fs.readFileSync(file, 'utf8')));
    });
    expect(Object.keys(parsed).sort()).toEqual(['blueprint/dark', 'blueprint/light', 'modern/dark', 'modern/light', 'paper/dark', 'paper/light']);
    Object.keys(T.SKIN_TOKENS).forEach((key) => {
      const inline = T.SKIN_TOKENS[key];
      const fromCss = parsed[key] || {};
      Object.keys(inline).forEach((k) => {
        expect(inline[k], key + ' 的 ' + k + ' 与 CSS 原文不一致（有人在一边改了色值）').toBe(fromCss[k]);
      });
    });
  });

  it('④ verifyCss 的期望值与 buildThemeCss 产出一致（自洽，不会"写的和判的两回事"）', () => {
    combos.forEach(([skin, theme]) => {
      const written = varsFromCss(T.buildThemeCss(skin, theme));
      const expectMap = T.verifyCss(skin, theme).expect;
      Object.keys(expectMap).forEach((k) => {
        expect(written[k], skin + '/' + theme + ' 的 ' + k + ' 写入值与校验期望不一致').toBe(expectMap[k]);
      });
      expect(Object.keys(written).length, skin + '/' + theme + ' 写入条数应等于期望条数').toBe(Object.keys(expectMap).length);
    });
  });
});

describe('窗口属性与映射口径', () => {
  it('dark ⇒ 返回 data-ds-dark-theme；light ⇒ null（调用方据此加/去属性）', () => {
    expect(T.buildBodyAttr('dark')).toBe('data-ds-dark-theme');
    expect(T.buildBodyAttr('light')).toBe(null);
  });

  it('未知主题 ⇒ 响亮报错（不许静默产出一段空 CSS）', () => {
    expect(() => T.buildThemeCss('neon', 'light')).toThrow(/未知主题/);
    expect(() => T.buildThemeCss('paper', 'sepia')).toThrow(/未知主题/);
  });

  it('【tmwdkecqa】发送按钮 / 输入框底：两个变量 6 套都有值，且随皮肤变（不是恒白/恒蓝）', () => {
    /* 真机反推出来的两个真变量名（改名前它们是恒定的 #4176e6 / #ffffff）：
     *   · 发送按钮 `.uV2eYG_primary` 读 `--dsw-alias-button-info-fill`（不是 button-primary-fill）
     *   · 输入卡片 `.uV2eYG_card`      读 `--dsw-specific-input-major`（不是 bg-layer-1） */
    const KEYS = ['--dsw-alias-button-info-fill', '--dsw-specific-input-major'];
    const pairs = [];
    T.SKINS.forEach((sk) => T.THEMES.forEach((th) => pairs.push([sk, th])));
    pairs.forEach(([skin, theme]) => {
      const v = T.verifyCss(skin, theme).expect;
      KEYS.forEach((k) => {
        expect(v[k], skin + '/' + theme + ' 的 ' + k + ' 必须有值').toBeTruthy();
        expect(String(v[k]), skin + '/' + theme + ' 的 ' + k + ' 不许还是 DSH 旧值（#4176e6 / #ffffff）')
          .not.toBe('#4176e6');
      });
      /* light/dark 必须是两套色 */
      const l = T.verifyCss(skin, 'light').expect;
      const d = T.verifyCss(skin, 'dark').expect;
      KEYS.forEach((k) => expect(l[k], skin + ' 的 ' + k + ' 在 light/dark 应不同').not.toBe(d[k]));
    });
    /* 随皮肤变：同一主题下三套不许**全都相同**
     * ⚠️ 不硬要"三套两两不同"——`--surface` 是唯一来源，blueprint 与 modern 的浅色 `--surface`
     *    本来就都是 #ffffff（皮肤定义如此），输入框底跟着相同是**正确的**，不是没生效。 */
    T.THEMES.forEach((theme) => {
      KEYS.forEach((k) => {
        const vals = T.SKINS.map((sk) => T.verifyCss(sk, theme).expect[k]);
        expect(new Set(vals).size, theme + ' 下 ' + k + ' 三套全相同 ⇒ 映射没生效（' + vals.join('/') + '）')
          .toBeGreaterThan(1);
      });
      /* 发送按钮那条必须三套全不同（强调色三套确实不同） */
      const btn = T.SKINS.map((sk) => T.verifyCss(sk, theme).expect['--dsw-alias-button-info-fill']);
      expect(new Set(btn).size, theme + ' 下发送按钮三套应各不同').toBe(3);
    });
  });

  it('映射缺口如实标注：非一一对应的行必须写 why，GAPS 每条也要有 why', () => {
    const inexact = T.TABLE.filter((r) => r.exact === false);
    expect(inexact.length, '应当有一批借最近一档的映射').toBeGreaterThan(0);
    inexact.forEach((r) => expect(r.why, r.to + ' 必须写清借的是谁的什么').toBeTruthy());
    expect(T.GAPS.length, '缺口清单不能是空的（空=假装全覆盖）').toBeGreaterThan(0);
    T.GAPS.forEach((r) => expect(r.why, '缺口 ' + r.to + ' 必须写清为什么不动').toBeTruthy());
  });

  it('五条回读样本齐、且值来自注入的同一份（bg-base/label-primary/border-l1/button-primary-fill/radius）', () => {
    expect(T.SAMPLES.length).toBe(5);
    /* combos 只在上一个 describe 里；这里自己算，别跨块借变量 */
    const pairs = [];
    T.SKINS.forEach((sk) => T.THEMES.forEach((th) => pairs.push([sk, th])));
    pairs.forEach(([skin, theme]) => {
      const v = T.verifyCss(skin, theme);
      expect(Object.keys(v.samples).sort()).toEqual(T.SAMPLES.slice().sort());
      const written = varsFromCss(T.buildThemeCss(skin, theme));
      T.SAMPLES.forEach((k) => expect(v.samples[k]).toBe(written[k]));
    });
  });

  it('分组覆盖：底/文字/线/按钮与品牌/状态/圆角/字号 每组非空（防整组漏掉）', () => {
    const groups = new Set(T.TABLE.map((r) => r.group));
    ['底', '文字', '线', '按钮与品牌', '状态', '圆角', '字号'].forEach((g) => expect(groups.has(g), '缺分组：' + g).toBe(true));
  });

  it('零 IO：模块里不出现 require("fs") / require("path")（纯函数层的硬约束）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'dsh-theme-inject.js'), 'utf8');
    expect(/require\(['"]fs['"]\)/.test(src)).toBe(false);
    expect(/require\(['"]path['"]\)/.test(src)).toBe(false);
    expect(/readFileSync/.test(src)).toBe(false);
  });
});
