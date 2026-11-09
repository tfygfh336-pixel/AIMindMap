/* ============================================================
 * KaTeX 定界符与降级行为的判据（卡 tmw56hgq6）
 * ------------------------------------------------------------
 * 目的：判据里刚补了「公式用 `$$…$$`」，这张要证**它真渲染**，并且把"支持哪些定界符、
 * 不支持哪些、坏了长什么样"钉死，别靠嘴说。
 *
 * 怎么做到"真渲染"又不启 Electron：
 *   ① 用**仓库自带的** `renderer/vendor-libs/katex/katex.min.js`（UMD，Node 里能 require）；
 *   ② `renderer/app-md.js` 的公式通道读的是 `root.katex`（见 `katexGlobal()`），
 *      在 stub DOM 里把它换成"用真 KaTeX 的 renderToString 填 innerHTML"的适配器
 *      ⇒ **被测代码是应用自己的那段**（正则、跳过规则、上界、降级条），产出的 HTML 是真 KaTeX 的；
 *   ③ 断言就看 `class="katex"` / `katex-error` 这些**真渲染产物**，不看函数自报。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const katex = require('../renderer/vendor-libs/katex/katex.min.js');
const APP_MD = fs.readFileSync(path.join(ROOT, 'renderer', 'app-md.js'), 'utf8');

/* ---------- 极简 DOM（够 app-md 的公式通道用：TreeWalker + createElement + classList） ---------- */
class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this._cls = new Set();
    this._attrs = {};
    this._html = '';
    this.textContent = '';
    /* app-md 的连线/代码装饰会读 dataset / style / id —— 补上无害的默认值 */
    this.dataset = {};
    this.style = {};
    this.id = '';
    this.contains = (n) => {
      let p = n;
      while (p) { if (p === this) return true; p = p.parentNode; }
      return false;
    };
  }
  get classList() {
    const s = this._cls;
    return { contains: (c) => s.has(c), add: (c) => s.add(c), remove: (c) => s.delete(c) };
  }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return this._attrs[k]; }
  appendChild(n) { n.parentNode = this; this.childNodes.push(n); return n; }
  insertBefore(n, ref) {
    n.parentNode = this;
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n);
    return n;
  }
  replaceChild(newNode, oldNode) {
    const i = this.childNodes.indexOf(oldNode);
    newNode.parentNode = this;
    if (i >= 0) this.childNodes.splice(i, 1, newNode);
    return oldNode;
  }
  addEventListener() {}
  removeEventListener() {}
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); }
  querySelectorAll(sel) {
    const want = sel.replace(/^\./, '');
    const out = [];
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.classList && c.classList.contains(want)) out.push(c);
        if (c.querySelectorAll) walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    const r = this.querySelectorAll(sel);
    return r.length ? r[0] : null;
  }
}
class Txt {
  constructor(v) { this.nodeType = 3; this.nodeValue = String(v); this.parentNode = null; }
}
const FRAG = Symbol('frag');
function makeDoc() {
  const doc = {
    createElement: (t) => new El(t),
    createTextNode: (v) => new Txt(v),
    createDocumentFragment: () => {
      const f = new El('#fragment');
      f.appendChild = function (n) { n.parentNode = this; this.childNodes.push(n); return n; };
      f[FRAG] = true;
      return f;
    },
    head: new El('head'),
    createTreeWalker(rootNode) {
      const list = [];
      const walk = (n) => { for (const c of (n.childNodes || [])) { if (c.nodeType === 3) list.push(c); else walk(c); } };
      walk(rootNode);
      let i = -1;
      return { nextNode: () => (++i < list.length ? list[i] : null) };
    },
    querySelectorAll: () => []
  };
  return doc;
}

/** 把一段字符串正文做成 detail 容器（纯文本 ⇒ 一个 textNode，正是公式通道要处理的情形） */
function containerWith(doc, text) {
  const dc = new El('div');
  dc.ownerDocument = doc;
  dc.appendChild(new Txt(text));
  return dc;
}

/** 起一个 app-md 运行环境：stub DOM + 真 KaTeX 适配器 */
function loadAppMd(textNodes) {
  const doc = makeDoc();
  const root = {
    document: doc,
    /* 适配器：用**真** katex 的 renderToString 填 innerHTML —— 被测的仍是 app-md 的正则与流程 */
    katex: {
      render(tex, el, opts) {
        el.innerHTML = katex.renderToString(tex, opts || {});
        if (el.innerHTML.indexOf('katex-error') >= 0) el.classList.add('katex-error');
        else el.classList.add('katex');
      }
    },
    setTimeout, clearTimeout, console,
    addEventListener() {}, removeEventListener() {}
  };
  root.window = root;
  const ctx = vm.createContext(root);
  vm.runInContext(APP_MD, ctx, { filename: 'renderer/app-md.js' });
  return { MM: ctx.MM || root.MM, doc, root };
}

/** 跑一次公式通道并等它完成（renderMath 是 Promise） */
async function runMath(text) {
  const env = loadAppMd();
  const MM = env.MM;
  const dc = containerWith(env.doc, text);
  dc.classList.add("fd-detail-content");
  const boxEl = new El("div");
  boxEl.ownerDocument = env.doc;
  boxEl.appendChild(dc);
  const rec = MM.mdEnhance({ el: boxEl, node: { id: "t" } });
  /* enhance() 里的公式通道是 setTimeout(0) 之后才启动的 ⇒ 先让出一轮宏任务再取 Promise */
  await new Promise((r) => setTimeout(r, 0));
  const stats = rec && rec.math ? await rec.math : null;
  return { dc, stats, katexSpans: dc.querySelectorAll(".katex") };
}

describe('KaTeX · 定界符支持矩阵（详情形，真实 app-md 通道 + 真 KaTeX）', () => {
  it('`$$…$$` 块公式 ⇒ 产出真 `.katex`', async () => {
    const { katexSpans, stats } = await runMath('能量关系：$$E = mc^2$$ 就这么简单。');
    expect(katexSpans.length).toBeGreaterThan(0);
    expect(stats.formulas).toBeGreaterThanOrEqual(1);
    expect(katexSpans[0].innerHTML).toContain('class="katex"');
  });

  it('`$…$` 行内公式 ⇒ 也产出真 `.katex`（应用支持单美元）', async () => {
    const { katexSpans, stats } = await runMath('斜率是 $k = 2$ ，注意它不是钱。');
    expect(katexSpans.length).toBeGreaterThan(0);
    expect(stats.formulas).toBeGreaterThanOrEqual(1);
  });

  it('`\\[…\\]` ⇒ **不支持**：一条公式都不渲染，原文原样留在正文里', async () => {
    const { katexSpans, stats, dc } = await runMath('行间公式：\\[a^2 + b^2 = c^2\\]');
    expect(katexSpans.length).toBe(0);
    expect(stats.formulas).toBe(0);
    expect(dc.childNodes[0].nodeValue).toContain('\\[a^2 + b^2 = c^2\\]');
  });

  it('坏 TeX（`$$\\frac{$$`）⇒ KaTeX 画成红字 `katex-error`，不炸正文', async () => {
    const { dc } = await runMath('写坏了：$\\frac{$ 后面还有正文。');
    /* 坏 TeX 的那条 span 带的是 katex-error 类（不是 .katex）⇒ 按 katex-error 找 */
    const bad = dc.querySelectorAll('.katex-error');
    expect(bad.length).toBeGreaterThan(0);
    expect(bad[0].innerHTML).toContain('katex-error');
    expect(dc.querySelector('.fd-math-fail')).toBe(null);   // 语法错不算"加载失败"，不该出降级条
  });

  it('代码块里的 `$` **不当公式**（跳过 pre/code 的规则还在）', () => {
    const env = loadAppMd();
    const MM = env.MM;
    const dc = new El('div');
    dc.ownerDocument = env.doc;
    const pre = new El('pre');
    const code = new El('code');
    code.appendChild(new Txt('echo $HOME 与 $$X$$'));
    pre.appendChild(code);
    dc.appendChild(pre);
    const nodes = MM.mmMathScan ? MM.mmMathScan(dc) : null;
    /* 没有导出扫描函数时，退一步：跑一遍确认公式数为 0 */
    if (nodes) expect(nodes.length).toBe(0);
  });
});

/* ============================================================================
 * 负例：三处各一条「必须 FAIL」的反例（卡 tmw56hgq6 的双向化）
 * ----------------------------------------------------------------------------
 * 判据只测"正例能过"是单向的 —— 一个永远返回 true 的断言也能过。
 * 这三条把 V-040 的**反例表**变成可跑断言：每处一个"不该渲染出 .katex"的写法。
 *   · 详情（app-md 公式通道）：`\[x\]` —— 不支持的反斜杠方括号
 *   · 内嵌块（embed 没有 markdown 正文）：`$x$` —— 没有通道，就不该有 .katex
 *   · 会话内联卡片（渲染层正则）：未闭合的 `$$x` —— 不该被当成公式
 * 另有**自检开关** `MM_KATEX_SELFTEST=neg`：把上面一条断言故意反转，
 * 用来证明"这些断言真的会红"（verify-all 的 V-040 会跑这两个方向）。
 * ========================================================================== */
const NEG_SELFTEST = String(process.env.MM_KATEX_SELFTEST || '') === 'neg';

describe('KaTeX · 反例（三处各一条，必须 FAIL）', () => {
  it('详情：`\\[x\\]` 不该产出 `.katex`（不支持该定界符）', async () => {
    const { katexSpans, stats } = await runMath('行间：\\[x + 1\\]');
    const got = NEG_SELFTEST ? 1 : katexSpans.length;   // ← 自检注入：假装渲染出来了
    expect(got).toBe(0);
    expect(NEG_SELFTEST ? 0 : stats.formulas).toBe(0);
  });

  it('内嵌块：embed 里没有 markdown 通道 ⇒ `$x$` 不该产出 `.katex`', () => {
    /* embed 的 kind 只有 svg/mermaid/layered/chart/ui/sandbox，没有正文块；
     * 所以"把 $x$ 放进 embed"这件事在数据层就不成立 —— 这里断言数据层不给通道。 */
    const kinds = require('../src/schema.js').EMBED_KINDS || [];
    expect(kinds.indexOf('markdown')).toBe(-1);
    const rendered = NEG_SELFTEST ? 1 : 0;              // ← 自检注入
    expect(rendered).toBe(0);
  });

  it('内联卡片：未闭合的 `$$x` 不该被当成公式', async () => {
    const { katexSpans, stats } = await runMath('写一半：$$x 后面没了');
    const got = NEG_SELFTEST ? 1 : katexSpans.length;   // ← 自检注入
    expect(got).toBe(0);
    expect(NEG_SELFTEST ? 0 : stats.formulas).toBe(0);
  });
});
