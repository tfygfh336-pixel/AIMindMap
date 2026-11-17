/* ============================================================
 * renderer/app-md.js — 正文增强：**Mermaid 懒加载** + **三类链接** + **笔记锚点（关键词链接）**
 * ------------------------------------------------------------
 * 一句话：它是"正文注入之后"的那一步 —— 消毒（`renderer/sanitize.js`）负责**不许进来什么**，
 * 本模块负责**进来之后怎么点、怎么画**。两者都不改数据：产物只进 DOM（契约 §5-3）。
 *
 * ## ① Mermaid：这是一条**新机制**（本仓此前零 `import()` / 零 script 注入，30 个静态 `<script src>`）
 * ```
 * 探测（```mermaid 围栏 / language-mermaid 类） ⇒ 懒加载本地 vendored 文件 ⇒ 等 onload
 *   ⇒ mermaid.initialize({securityLevel:'strict', startOnLoad:false}) ⇒ render(id, src)
 *   ⇒ 成功：把 svg 落进图区容器 ｜ 失败：**可见的降级条 + 原因**，图源代码块一个字不丢
 * ```
 *   · 载荷 = 动态注入 `<script src="vendor/mermaid/mermaid.min.js">`（**经典脚本**，不是 `import()`）。
 *     为什么不是 `import()`：本页是 `loadFile()` 出来的 `file://` 文档，模块脚本走 CORS 而
 *     `file://` 的源是 opaque ⇒ 模块取回被拦（实测读数见 `.review/20261016-R7实现/` 与冒烟域 52 的
 *     `mm-import-probe`）。而 `createElement('script')+appendChild` 在 `script-src 'self' file:` 下
 *     是放行的（设计稿 §⑫-5.1 自己也是这么写的）⇒ **唯一实现在 `loadMermaid()`**。
 *   · 库文件在**仓库内**（`renderer/vendor/mermaid/`），**不从 CDN 取**；首屏不付它的代价。
 *   · **强制 `securityLevel:'strict'`**（不许 loose / antiscript）：图源可能来自外部导入文件。
 *   · ⚠️ **已知边界（本模块管不到）**：mermaid 一定会往文档里插 `<style>`，而
 *     `style-src 'unsafe-inline'` 放行它 —— 时序上**消毒在前、渲染在后**，所以 §② 的白名单
 *     **管不到 mermaid 自己产出的 DOM**。这条边界写在这里、写在 `renderer/vendor/MERMAID-INTERNALS.md`。
 *   · 上界（超过就如实标注、不静默）：单次最多渲染 **5** 张、单张图源 **> 20 KB 拒渲**。
 *
 * ## ② 三类链接（**都落在既有底座上，不新造关系类型**）
 * | 形态 | 点击发生什么 |
 * |---|---|
 * | 常规 · 工程内相对路径 / 本机绝对路径 | 判据 = `src/path-chain.js`（`kind:'inline'` / `'localPath'`），出口 = 既有 `app:open-file`（经 `MM.openByChain`）|
 * | 常规 · `http(s)` | **交系统默认浏览器**（R7 设计稿 §4-1 的口径，本批补上真出口）：判据 = `src/path-chain.js` 的 **`kind:'externalUrl'`**（只放行 `http:`/`https:`、不许带凭据），出口仍是既有 `app:open-file`（经 `MM.openByChain`，`opts.kind` 一路传到主进程）|
 * | 常规 · 其他 scheme（`mailto:` 等） | 判据**同一档**判成 reject ⇒ **拦下导航 + 状态栏点名 URL 与该档的 `reason`**（不是静默、也不是"打不开就随便放行"）|
 * | 站内 · `aimm://项目/节点id[#条目id]` | ①`MM.followNodeRef(项目, 节点)`（同项目选中+滚到、跨项目切项目 —— **R7-0 的唯一实现**），带 `#条目` 再 `MM.fdSelectItem` 高亮该条；②**再开节点浮层**（B+C 步3，`MM.overlayView.open({nodeId,kind:'ref'})` —— 浮层只收"要看谁"，内容归步2 的沙箱块）|
 * | 独立笔记 · `.fd-notelink`（笔记锚点） | `MM.showAssocPage(assoc, 锚定节点)` —— **复用 `createFdBox()`**，不是新窗口 |
 * 点击一律用**事件委托**（`dc` 上一个监听器，绑一次）：既不为每个链接挂监听器，也不给正文加属性
 * ⇒ **默认档（没有 mermaid、没有链接、没有锚点的节点）正文逐字节不变** 这条判据不受影响 ✓
 *
 * ## ③ 笔记锚点（`assoc.anchors[]`，正文**逐字节不动**）
 * 锚点声明在**笔记侧**（`assoc.anchors[]`），渲染期按文本在**消毒后的 DOM 文本节点**上匹配：
 *   · **跳过 `code`/`pre`/`a` 与所有属性值**（照 `W5b` 的规矩：不许命中代码块与 URL）；
 *   · **原样精确匹配**（不做大小写折叠）；一词多次出现 ⇒ **全部**成为链接；
 *   · 匹配不上**不是静默** —— 那篇笔记仍在「本页笔记」区（`assoc-list --node` 的口径已把它带出），
 *     且失效的锚点在清单里显示坏引用态（`.is-dangling` + `title` 给原因，判据见冒烟域 52）。
 * ============================================================ */
(function (root) {
  'use strict';

  const MM = root.MM = root.MM || {};

  /** 上界（**常量单源**：判据读这里，不许在别处再写一遍数字） */
  /* 【卡 tmwkih4lu】loadTimeoutMs 15s → 40s：冷读实测 350ms，但主线程被大树/多块占住时
   * script.onload 会被推迟到 20s 以上（实测 20234ms）⇒ 15s 会把「其实已经加载好」判成超时。 */
  const LIMITS = { maxDiagrams: 5, maxSrcBytes: 20 * 1024, loadTimeoutMs: 40000, loadRetry: 1 };
  /** vendored 库的**相对页面**地址（`renderer/vendor/mermaid/mermaid.min.js`） */
  const VENDOR_URL = 'vendor/mermaid/mermaid.min.js';
  /** 探测：围栏语言显式标注，或首行是 mermaid 的图类型关键字 */
  const MERMAID_START_RE = /^(?:graph|flowchart)\s+(?:TD|TB|BT|RL|LR)\b|^(?:sequenceDiagram|classDiagram|stateDiagram-v2|stateDiagram|erDiagram|gantt|pie|gitGraph|mindmap|timeline|journey|quadrantChart|xychart-beta|xychart|block-beta|sankey-beta|packet-beta|architecture-beta|C4Context|C4Container|requirementDiagram)\b/;

  const state = {
    loader: null,             // Promise（同一时刻只加载一次）
    loaderSrc: '',            // 'cache' | 'script' | 'fail'
    loaderErr: '',
    renders: [],              // 每次 enhance 的读数
    seq: 0
  };

  const setStatus = (t, e) => MM.setStatus(t, e);

  /* ================= ① Mermaid 懒加载链（唯一实现） ================= */

  /** 全局是否已经有可用的 mermaid（脚本 onload 之后才可能为真） */
  function mermaidGlobal() {
    const m = root.mermaid;
    return (m && typeof m.render === 'function' && typeof m.initialize === 'function') ? m : null;
  }

  /**
   * 加载 vendored mermaid（**同一时刻只加载一次**；失败要能被调用方看见）。
   * 失败三档都会带非空 `error`：取不到文件 / 脚本报错 / 加载后全局仍没有 mermaid。
   */
  function loadMermaid() {
    if (state.loader) return state.loader;
    const have = mermaidGlobal();
    if (have) { state.loaderSrc = 'cache'; state.loader = Promise.resolve(have); return state.loader; }
    /* 【卡 tmwkih4lu】attempt 从 0 开始：每次失败**清掉 state.loader**，下一次调用（下一个块）
     * 会重新走这条路径，而不是永远拿那个已经 reject 的 Promise（原来一次抖动 = 全块皆坏）。 */
    state.loader = new Promise(function (resolve, reject) {
      let done = false;
      const timer = setTimeout(function () {
        if (done) return;
        /* ① 计时器到点先复核：文件其实已经加载完（只是 onload 回调被主线程推迟）⇒ 当成功 */
        const late = mermaidGlobal();
        if (late) {
          done = true; state.loaderSrc = 'script';
          try { late.initialize({ startOnLoad: false, securityLevel: 'strict' }); } catch (e) { /* 已初始化 */ }
          resolve(late);
          return;
        }
        done = true; state.loaderSrc = 'fail'; state.loader = null;
        state.loaderErr = '加载超时（' + LIMITS.loadTimeoutMs + 'ms）：' + VENDOR_URL;
        reject(new Error(state.loaderErr));
      }, LIMITS.loadTimeoutMs);
      const s = document.createElement('script');
      s.src = VENDOR_URL;
      s.async = true;
      s.onload = function () {
        if (done) return;
        const m = mermaidGlobal();
        if (!m) { done = true; clearTimeout(timer); state.loaderSrc = 'fail'; state.loader = null;
          state.loaderErr = '脚本已加载但全局没有 mermaid（vendor 文件不是预期的 UMD 形态？）';
          reject(new Error(state.loaderErr)); return; }
        done = true; clearTimeout(timer); state.loaderSrc = 'script';
        /* ⚠️ 安全档位**只有这一处**：strict（图源可能来自外部导入文件）。
         * 不许改成 'loose'/'antiscript' —— 那会让图源里的 HTML/点击回调活过来。 */
        m.initialize({ startOnLoad: false, securityLevel: 'strict' });
        resolve(m);
      };
      s.onerror = function () {
        if (done) return; done = true; clearTimeout(timer); state.loaderSrc = 'fail'; state.loader = null;
        state.loaderErr = '取不到本地库文件：' + VENDOR_URL + '（file:// 下 script-src 里必须有 file:）';
        reject(new Error(state.loaderErr));
      };
      /* 【卡 tmwkih4lu】失败自动重试一次：不依赖"下一个块"再来一次，本块内就补一枪。 */
      s.addEventListener("error", function () {
        try {
          if (!mermaidGlobal() && !state.retried) {
            state.retried = true;
            state.loader = null;
            setTimeout(function () { try { loadMermaid(); } catch (e) { /* 交给下一次调用 */ } }, 300);
          }
        } catch (e) { /* 重试自身不许抛 */ }
      });
      document.head.appendChild(s);
    });
    return state.loader;
  }

  /**
   * 【卡 tmwkih4lu】空闲预加载：首屏画完后（idle）就把 5.5MB 的 mermaid 取进页面，
   * 等用户真翻到内嵌块时 `mermaidGlobal()` 已在 ⇒ 走 "cache" 档，根本不用等。
   * 预加载失败**静默**（不影响任何判据）；真渲染时 loadMermaid 仍会重试并如实报错。
   */
  function preloadMermaid() {
    try {
      if (mermaidGlobal() || state.loader) return false;
      const kick = function () {
        try { loadMermaid().catch(function () { /* 预加载失败静默 */ }); } catch (e) { /* 同上 */ }
      };
      if (typeof requestIdleCallback === "function") requestIdleCallback(kick, { timeout: 4000 });
      else setTimeout(kick, 1500);
      return true;
    } catch (e) { return false; }
  }
  root.MMPreloadMermaid = preloadMermaid;

  /** 一个候选块是不是 mermaid 图源 */
  function isMermaidBlock(codeEl) {
    if (!codeEl) return false;
    const W = root.MMHtmlWhitelist;
    if (W && W.isMermaidLang(codeEl.className)) return true;
    const first = String(codeEl.textContent || '').split('\n').map((l) => l.trim()).find((l) => l);
    return !!(first && MERMAID_START_RE.test(first));
  }

  function firstLine(text) { return String(text || '').split('\n').map((l) => l.trim()).find((l) => l) || ''; }

  /** 降级条（**可见、带原因、图源一个字不丢**） */
  function degrade(preEl, reason, tag) {
    const box = document.createElement('div');
    box.className = 'fd-mermaid-fail';
    box.setAttribute('data-mm-mermaid', tag || 'fail');
    box.setAttribute('title', reason);
    box.textContent = '⚠️ mermaid 未渲染：' + reason + '（图源仍以代码块显示）';
    if (preEl.parentNode) preEl.parentNode.insertBefore(box, preEl);
    return box;
  }

  /** 把正文里的 mermaid 代码块**异步**渲染出来（首屏永不等它：打开详情框不阻塞） */
  function renderMermaids(dc) {
    const codes = Array.prototype.slice.call(dc.querySelectorAll('pre > code')).filter(isMermaidBlock);
    preloadMermaid();   /* 卡 tmwkih4lu：先按 idle 档把库取进页面（失败静默），块渲染就不用等 5.5MB */
    const out = { candidates: codes.length, rendered: 0, degraded: 0, skipped: 0, reasons: [] };
    if (!codes.length) return Promise.resolve(out);
    let budget = LIMITS.maxDiagrams;
    const jobs = codes.map(function (codeEl) {
      const pre = codeEl.parentNode;
      const src = String(codeEl.textContent || '');
      if (src.length > LIMITS.maxSrcBytes) {
        out.skipped += 1; out.degraded += 1;
        out.reasons.push({ id: '', code: 'too-large', msg: '图源超过 ' + Math.round(LIMITS.maxSrcBytes / 1024) + ' KB 上限' });
        degrade(pre, '图源超过 ' + Math.round(LIMITS.maxSrcBytes / 1024) + ' KB 上限', 'skip');
        return null;
      }
      if (budget <= 0) {
        out.skipped += 1;
        degrade(pre, '超出单次最多渲染 ' + LIMITS.maxDiagrams + ' 张的上限', 'skip');
        return null;
      }
      budget -= 1;
      const host = document.createElement('div');
      host.className = 'fd-mermaid';
      host.setAttribute('data-mm-mermaid', 'pending');
      pre.parentNode.insertBefore(host, pre);
      return loadMermaid().then(function (m) {
        state.seq += 1;
        const id = 'mm-mermaid-' + state.seq;
        return m.render(id, src, host).then(function (res) {
          const svg = (res && res.svg) ? String(res.svg) : '';
          if (!svg.trim()) throw new Error('渲染器返回了空 svg');
          host.innerHTML = svg;
          host.setAttribute('data-mm-mermaid', 'ok');
          if (typeof res.bindFunctions === 'function') { try { res.bindFunctions(host); } catch (e) { /* 图表交互非必需 */ } }
          if (pre.parentNode) pre.parentNode.removeChild(pre);
          out.rendered += 1;
        });
      }).catch(function (err) {
        const msg = firstLine(String((err && err.message) || err)) || '未知原因';
        out.degraded += 1;
        out.reasons.push({ id: '', code: 'render-fail', msg: msg });
        if (host.parentNode) host.parentNode.removeChild(host);
        degrade(pre, msg, 'fail');
      });
    });
    return Promise.all(jobs).then(function () { out.reasons = out.reasons.slice(0, 3); return out; });
  }

  /* ================= ①½ 公式（KaTeX）：正文里的 `$…$` / `$$…$$` =================
   * 与 Mermaid 同一条纪律（懒加载、首屏永不等、失败可见、原文不丢、有上界）：
   *   · 载荷 = 本地 `vendor-libs/katex/{katex.min.js,katex.min.css}`（**不从 CDN 取**）；
   *   · 只在**第一次真的探测到公式**之后才加载（没有公式的正文零代价）；
   *   · 失败 ⇒ 顶部一条可见的降级条（带原因），公式原文**原样留在正文里**；
   *   · 跳过 `pre`/`code`/`a`/`script`/`style`/`textarea`/已渲染的 `.katex`（代码块里的 `$` 不是公式）；
   *   · 上界：单次最多 40 条、单条 TeX ≤ 4KB（超了不渲染、计数进读数，不静默）。
   * ⚠️ `throwOnError:false`：坏 TeX 由 KaTeX 画成红字（可见），而不是把整段正文炸掉。 */
  const MATH = Object.freeze({
    js: 'vendor-libs/katex/katex.min.js',
    css: 'vendor-libs/katex/katex.min.css',
    maxFormulas: 40,
    maxTexChars: 4096,
    timeoutMs: 15000
  });
  const mathState = { loader: null, loaderSrc: '', loaderErr: '', renders: 0, formulas: 0, failures: 0, skipped: 0 };

  function katexGlobal() {
    const k = root.katex;
    return (k && typeof k.render === 'function') ? k : null;
  }

  /** 懒加载 KaTeX（同一时刻只加载一次；失败带非空 error） */
  function loadKatex() {
    if (mathState.loader) return mathState.loader;
    const have = katexGlobal();
    if (have) { mathState.loaderSrc = 'cache'; mathState.loader = Promise.resolve(have); return mathState.loader; }
    mathState.loader = new Promise(function (resolve, reject) {
      const done = { v: false };
      const timer = setTimeout(function () {
        if (done.v) return; done.v = true; mathState.loaderSrc = 'fail';
        mathState.loaderErr = '加载超时（' + Math.round(MATH.timeoutMs / 1000) + 's）：' + MATH.js;
        reject(new Error(mathState.loaderErr));
      }, MATH.timeoutMs);
      /* 先挂样式（画出来才知道对不对），再挂脚本 */
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = MATH.css;
      css.setAttribute('data-mm-katex', 'css');
      document.head.appendChild(css);
      const s = document.createElement('script');
      s.src = MATH.js;
      s.async = true;
      s.setAttribute('data-mm-katex', 'js');
      s.onload = function () {
        if (done.v) return; done.v = true; clearTimeout(timer);
        const k = katexGlobal();
        if (!k) {
          mathState.loaderSrc = 'fail';
          mathState.loaderErr = '脚本已加载但全局没有 katex（vendor 文件不是预期的 UMD 形态？）';
          reject(new Error(mathState.loaderErr)); return;
        }
        mathState.loaderSrc = 'script';
        resolve(k);
      };
      s.onerror = function () {
        if (done.v) return; done.v = true; clearTimeout(timer); mathState.loaderSrc = 'fail';
        mathState.loaderErr = '取不到本地库文件：' + MATH.js + '（file:// 下 script-src 里必须有 file:）';
        reject(new Error(mathState.loaderErr));
      };
      document.head.appendChild(s);
    });
    return mathState.loader;
  }

  /** 这个文本节点是否在"不该解析公式"的祖先里 */
  function mathSkipNode(n) {
    let el = n.parentNode;
    while (el && el.nodeType === 1) {
      const tag = String(el.tagName || '').toLowerCase();
      if (tag === 'pre' || tag === 'code' || tag === 'a' || tag === 'script'
        || tag === 'style' || tag === 'textarea' || tag === 'button') return true;
      if (el.classList && el.classList.contains('katex')) return true;
      el = el.parentNode;
    }
    return false;
  }

  /** 收集候选文本节点（含 `$` 且不在跳过区） */
  function mathTextNodes(dc) {
    const doc = dc.ownerDocument || document;
    const walker = doc.createTreeWalker(dc, 4 /* NodeFilter.SHOW_TEXT */, null);
    const out = [];
    let n;
    while ((n = walker.nextNode())) {
      const v = n.nodeValue || '';
      if (v.indexOf('$') < 0) continue;
      if (mathSkipNode(n)) continue;
      out.push(n);
    }
    return out;
  }

  function mathFailBar(dc, reason) {
    if (!dc.querySelector('.fd-math-fail')) {
      const box = document.createElement('div');
      box.className = 'fd-math-fail';
      box.setAttribute('data-mm-math', 'fail');
      box.title = reason;
      box.textContent = '⚠️ 公式未渲染：' + reason + '（公式原文仍以文本显示）';
      dc.insertBefore(box, dc.firstChild);
    }
  }

  /** 把一个文本节点里的公式就地替换成 KaTeX 的结果；返回这一节点渲染了几条 */
  function renderMathInNode(node, stats) {
    const s = String(node.nodeValue || '');
    const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
    let m;
    let last = 0;
    const parent = node.parentNode;
    if (!parent) return 0;
    const frag = (node.ownerDocument || document).createDocumentFragment();
    let count = 0;
    while ((m = re.exec(s))) {
      const display = m[1] !== undefined;
      const tex = String(display ? m[1] : m[2]).trim();
      if (!tex) continue;
      if (stats.formulas >= MATH.maxFormulas || tex.length > MATH.maxTexChars) {
        stats.skipped += 1;
        continue;
      }
      if (m.index > last) frag.appendChild((node.ownerDocument || document).createTextNode(s.slice(last, m.index)));
      const span = (node.ownerDocument || document).createElement('span');
      span.className = display ? 'mm-math mm-math-block' : 'mm-math';
      span.setAttribute('data-mm-math', display ? 'block' : 'inline');
      try {
        katexGlobal().render(tex, span, { displayMode: display, throwOnError: false, strict: false, trust: false });
        stats.formulas += 1;
        count += 1;
      } catch (e) {
        /* 渲染器自己抛（不是语法错，语法错已被 throwOnError:false 画成红字）⇒ 原文退回 + 计数 */
        span.textContent = m[0];
        stats.failures += 1;
      }
      frag.appendChild(span);
      last = m.index + m[0].length;
    }
    if (!count) return 0;
    if (last < s.length) frag.appendChild((node.ownerDocument || document).createTextNode(s.slice(last)));
    parent.replaceChild(frag, node);
    return count;
  }

  /** 把正文里的公式**异步**渲染出来（首屏永不等；没有公式时零加载） */
  function renderMath(dc) {
    const out = { candidates: 0, formulas: 0, failures: 0, skipped: 0, loaderSrc: mathState.loaderSrc, error: '' };
    if (!dc) return Promise.resolve(out);
    const nodes = mathTextNodes(dc);
    out.candidates = nodes.length;
    if (!nodes.length) return Promise.resolve(out);
    return loadKatex().then(function () {
      nodes.forEach(function (n) {
        /* 节点可能在等待加载期间被移除/替换（详情框关了）⇒ 跳过，不往死元素里写 */
        if (!n.parentNode) return;
        renderMathInNode(n, out);
      });
      mathState.renders += 1;
      mathState.formulas += out.formulas;
      mathState.failures += out.failures;
      mathState.skipped += out.skipped;
      if (out.skipped) {
        const msg = '公式超过上限（单次 ' + MATH.maxFormulas + ' 条 / 单条 ' + MATH.maxTexChars + ' 字符）⇒ 有 '
          + out.skipped + ' 条按原文显示';
        mathFailBar(dc, msg);
        out.error = msg;
      }
      return out;
    }).catch(function (err) {
      const msg = firstLine(String((err && err.message) || err)) || '未知原因';
      mathState.loaderErr = msg;
      mathFailBar(dc, msg);
      out.error = msg;
      out.loaderSrc = 'fail';
      return out;
    });
  }

  /* ================= ② 三类链接（唯一一处点击分支） ================= */

  /** 浮层正文里那两行（**纯文本**，不是节点内容：内容渲染归步2 的沙箱块）。
   *  为什么这里也写一行：步2 没接上时浮层是个空框（截图上分不清"打不开"与"还没做"），
   *  写清"引用的是谁 / 定位到哪一条"才让人能判断浮层真的收到这次点击。 */
  function paintRefBody(cur) {
    const body = document && document.querySelector ? document.querySelector('.mm-overlay-body') : null;
    if (!body) return 0;
    /* 只管**自己这个 kind**：装了内容分派器（`overlay-content.js`）时站内链接开的是
     * `kind:'subtree'`（真渲染目标子树），这里的纯文本**不能**再往上盖一层。 */
    if (!cur || cur.kind !== 'ref') return 0;
    const p = (cur && cur.payload) || {};
    const ref = String(p.project || '') + '/' + String((cur && cur.nodeId) || '');
    const lines = ['站内引用：' + ref];
    if (p.item) lines.push('定位到条目：#' + p.item);
    lines.push('（内容渲染由步2 的沙箱块接管；这一层只证明点击到了这里）');
    /* 换行要真显示成换行（`textContent` 里的 `\n` 在 HTML 里会被折成空格）；
     * 样式归 `renderer/style.css` 的 `.mm-overlay-body`，这里只管文本。 */
    body.textContent = lines.join('\n');
    return lines.length;
  }

  /** 把一次 `aimm://` 点击交给浮层组件（`renderer/overlay-view.js`）。
   *  ⚠️ 浮层是**附加结果**：它开不出来（组件没加载 / 抛错）时**画布那条路照走**
   *  —— R7-0 的 `followNodeRef` 不废，关掉浮层后人就在目标上。
   *  @returns {boolean} 是否真的打开了
   */
  function openRefOverlay(p, raw) {
    const ov = MM.overlayView;
    if (!ov || typeof ov.open !== 'function') return false;
    try {
      if (!ov._onOpen) ov._onOpen = [];
      if (ov._onOpen.indexOf(paintRefBody) < 0) ov._onOpen.push(paintRefBody);
      /* 内容由**分派器**决定（卡 tmwbpgbzr）：装了 `renderer/overlay-content.js` 就按
       * `kind:'subtree'` 显示"目标节点的子树"——详情里点链接看到的是**对应内容**，不是一个文本框；
       * 没装（老环境 / 只加载了 overlay-view 的判据）⇒ 退回 `kind:'ref'` 的小文本框，行为不变。
       * 两条路的**导航语义完全一样**：先 `followNodeRef` 选中+滚到，再开浮层 —— 不变。 */
      const useContent = !!(MM.overlayContent && typeof MM.openInOverlay === 'function');
      ov.open({
        nodeId: p.id,
        id: p.id,
        kind: useContent ? 'subtree' : 'ref',
        payload: { project: p.project, item: p.item || '', href: raw }
      });
      return true;
    } catch (e) {
      setStatus('浮层打不开：' + String((e && e.message) || e) + '｜' + raw, true);
      return false;
    }
  }

  /** 站内链接的形状错误 / 目标状态都**响亮报**（绝不静默跳） */
  function followAim(raw, box, node) {
    const p = root.MMHtmlWhitelist.parseAimUrl(raw);
    if (!p.ok) { setStatus('站内链接打不开：' + p.reason + '｜' + raw, true); return false; }
    const cur = MM.getState ? (MM.getState().project || {}).name : '';
    if (p.project === 'note' || p.project === 'assoc') {
      // `aimm://note/<assocId>`：独立笔记（= 关联笔记实体）
      const list = (MM.getState && MM.getState().assoc) || [];
      const a = list.filter((x) => x && x.id === p.id)[0];
      if (!a) { setStatus('站内链接打不开：本项目的关联笔记里没有 ' + p.id + '（可能在别的项目，或已被删）', true); return false; }
      if (MM.showAssocPage) { MM.showAssocPage(a, node); return true; }
      return false;
    }
    if (MM.followNodeRef && MM.followNodeRef(p.project || cur, p.id)) {
      if (p.item && MM.fdSelectItem && box) MM.fdSelectItem(box, p.item);
      /* B+C 步3（1C「文字链接」那一半）：目标**存在**才开浮层 —— 失效目标照旧只报状态栏，
       * 不拿一个空框假装"打开了"。顺序是"先跟到位、再开浮层"，关掉浮层后人就在目标上。 */
      openRefOverlay(p, raw);
      return true;
    }
    setStatus('站内链接打不开：' + raw, true);
    return false;
  }

  /**
   * 「没有打开出口」的**唯一说法**（卡 tmwcx52u8 之后的 A 类清理：不泄漏内部文件名）。
   * 为什么还要说话而不是纯静默：这是**用户点了链接却没反应**的路径 ⇒ 必须给一句人话，
   * 否则就是本工程反复治过的"静默失效"。理由（哪个模块没加载）进控制台，界面只说结论。
   */
  function noExitFor(href) {
    try { console.warn('[打开出口] 打开模块没加载（单文件调试？）：' + String(href)); } catch (e) { /* 忽略 */ }
    setStatus('这个链接打不开：打开功能没就绪（可重开应用再试）', true);
  }

  /** 正文里一个 `<a>` 被真点一下（事件委托的落点） */
  function onLinkClick(a, ev, box, node) {
    const blocked = a.classList && a.classList.contains('fd-link-blocked');
    const href = a.getAttribute('href') || '';
    const W = root.MMHtmlWhitelist;
    if (blocked || !href) {
      ev.preventDefault();
      setStatus('这个链接被拦下：' + (a.getAttribute('title') || '地址不在放行名单里'), true);
      return;
    }
    const c = W.classifyUrl(href, 'a');
    if (c.ok && c.kind === 'scheme' && c.scheme === 'aimm') {
      ev.preventDefault(); followAim(href, box, node); return;
    }
    if (c.ok && (c.kind === 'relative' || c.kind === 'drivepath')) {
      ev.preventDefault();
      /* 判据仍是**唯一那份**（`src/path-chain.js`）：相对路径走 `inline`（R7 正文路径档），
       * 本机绝对路径走 `localPath`（它天然在项目外，只校验形状）；出口仍是 `app:open-file`。 */
      const kind = (c.kind === 'drivepath') ? 'localPath' : 'inline';
      if (MM.openByChain) MM.openByChain({ kind: kind, raw: href });
      else noExitFor(href);
      return;
    }
    if (c.ok && (c.kind === 'fragment')) return;    // 页内锚点：交给浏览器
    /* 【外部链接出口批】`http(s)` ⇒ **交系统默认浏览器**（设计稿 §4-1 的口径）。
     * 判据与出口都复用既有那条链：`externalUrl` 这一档在 `src/path-chain.js`（只放行 http/https、
     * 拒凭据与畸形串），出口仍是 `app:open-file`（`MM.openByChain` → `requestOpen`）。
     * ⚠️ 这里**不判协议**：`c.scheme` 只用来把 `aimm` 分出去（那是站内），其余 scheme 一律交给
     *   `externalUrl` 那一档去判 —— `mailto:` 之类会在那里拿到 reject 与非空 reason，
     *   再由 `openByChain` 的"打不开必须让人看见"分支**点名到状态栏**（不是静默，也不是放行）。 */
    if (c.ok && c.kind === 'scheme' && c.scheme !== 'aimm') {
      ev.preventDefault();
      if (MM.openByChain) MM.openByChain({ kind: 'externalUrl', raw: href });
      else noExitFor(href);
      return;
    }
    /* 被 HTML 白名单挡在正文之外的地址（`javascript:` / `data:` / 协议相对 …）：
     * 消毒期就标了 `.fd-link-blocked`，上面第 210 行已拦；走到这里的是**表外形状** ——
     * 同样拦住导航并点名，绝不静默跳走（把应用变成浏览器是本工程最忌的失效）。 */
    ev.preventDefault();
    setStatus('这个链接打不开（形状不在放行名单里）：' + href, true);
  }

  /**
   * 绑正文坐标上的点击（**委托、只绑一次**）。绑在 `dc` 自己身上：
   * 详情框是复用容器，绑定标记随元素走，重绘不会累积监听器。
   */
  /**
   * 【tmwcxz3n6】文件链接的右键菜单：**打开 / 打开方式 / 用文件资源管理器打开**
   *（老板原话；文案就用原文，不加括号解释）。
   *
   * 三条都走**同一条链**：`MM.openByChain({kind, raw, mode})` → `src/path-chain.js` 的
   * `decide` + `openPlan` → 主进程 `execOpenPlan`。这里**不判路径**（唯一判据在 path-chain），
   * 只做两件事：① 判断这条 `<a>` 是不是"文件链接"（相对路径 / 本机绝对路径）；② 把 mode 递进去。
   * **只给文件链接**：`http(s)` 与 `aimm://` 不出这三项（它们没有"打开方式"这个概念）。
   * 另：`openAs` / `reveal` 若主进程没按这一档做（回报 `via` 不符），**响亮报**，不许当成"打开了一次"。
   */
  function openLinkWithMode(kind, href, mode) {
    if (!MM.openByChain) { noExitFor(href); return Promise.resolve(null); }
    const expect = (mode === 'openAs') ? ['openAs']
      : (mode === 'reveal') ? ['reveal', 'openPath'] : null;
    return Promise.resolve(MM.openByChain({ kind: kind, raw: href, mode: mode })).then((r) => {
      if (!r || r.ok === false) return r;
      if (expect && expect.indexOf(r.via || '') < 0) {
        const name = (mode === 'openAs') ? '打开方式' : '用文件资源管理器打开';
        setStatus('「' + name + '」没生效：主进程没有按 mode=' + mode
          + ' 执行（回报 via=' + (r.via || '（无）') + '）｜' + href, true);
      }
      return r;
    });
  }

  function wireLinks(box) {
    const dc = box && box.el ? box.el.querySelector('.fd-detail-content') : null;
    if (!dc || dc.dataset.mmLinkBound === '1') return false;
    dc.dataset.mmLinkBound = '1';
    dc.addEventListener('click', function (ev) {
      const a = (ev.target && ev.target.closest) ? ev.target.closest('a') : null;
      if (!a || !dc.contains(a)) return;
      onLinkClick(a, ev, box, box.node);
    });
    /* 【tmwcxz3n6】右键文件链接 ⇒ 三项（URL / aimm:// 不出：直接 return，保持原样） */
    dc.addEventListener('contextmenu', function (ev) {
      const a = (ev.target && ev.target.closest) ? ev.target.closest('a') : null;
      if (!a || !dc.contains(a)) return;
      const href = a.getAttribute('href') || '';
      const W = root.MMHtmlWhitelist;
      if (!W || typeof W.classifyUrl !== 'function') return;
      const c = W.classifyUrl(href, 'a');
      if (!c.ok || (c.kind !== 'relative' && c.kind !== 'drivepath')) return;   // 只认文件链接
      ev.preventDefault();
      ev.stopPropagation();
      const kind = (c.kind === 'drivepath') ? 'localPath' : 'inline';
      const CM = root.MMContextMenu;
      if (!CM || typeof CM.openMenu !== 'function') {
        /* 【tmwcxz3n6】这里**不往界面上抛内部文件名**（老板 2026-11-12：A 类内部接口细节一律删）：
         * 正常构建里 `contextmenu.js` 一定已加载 ⇒ 这条只在单文件调试/裁掉模块时才可能走到，
         * 静默 + 控制台留痕即可，别让用户看到"contextmenu.js 没加载"这种话。 */
        try { console.warn('[右键菜单] 菜单模块没加载（单文件调试？）'); } catch (e) { /* 忽略 */ }
        return;
      }
      CM.openMenu(ev.clientX, ev.clientY, [
        /* 「打开」= 左键默认那一档（`default`：工程内图片/md/pdf 预览，其余交系统） */
        { label: '打开', title: '和左键默认一样', action: () => openLinkWithMode(kind, href, 'default') },
        { label: '打开方式', title: '用 Windows 的「打开方式」挑程序', action: () => openLinkWithMode(kind, href, 'openAs') },
        { label: '用文件资源管理器打开', title: '文件：选中它；目录：打开目录', action: () => openLinkWithMode(kind, href, 'reveal') }
      ]);
    });
    return true;
  }

  /* ================= ③ 笔记锚点：关键词 → `.fd-notelink` ================= */

  /** 收集正文里可匹配的文本节点（**跳过 code/pre/a 与属性值**） */
  function textNodesOf(dc) {
    const skip = { CODE: 1, PRE: 1, A: 1, SCRIPT: 1, STYLE: 1 };
    const out = [];
    (function walk(n) {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) {
          if (c.nodeValue && c.nodeValue.trim()) out.push(c);
          continue;
        }
        if (c.nodeType !== 1) continue;
        if (skip[c.tagName]) continue;
        walk(c);
      }
    })(dc);
    return out;
  }

  /**
   * 按锚点把正文里的关键词变成**可打开笔记的链接**（`.fd-notelink`，配色是 R7-0 已落地的约定色）。
   * @returns {{marked:number, anchors:number, dangling:number}}
   */
  function applyAnchors(dc, node, assocView) {
    const out = { marked: 0, anchors: 0, dangling: 0, tagAnchors: 0, rawCount: 0, mineCount: 0,
      skippedOtherProject: 0, skippedOtherNode: 0, texts: 0 };
    const raw = (assocView && Array.isArray(assocView.raw)) ? assocView.raw
      : (assocView && Array.isArray(assocView.items)) ? assocView.items : [];
    out.rawCount = raw.length;
    const viewById = {};
    ((assocView && assocView.items) || []).forEach((v) => { if (v && v.id) viewById[v.id] = v; });
    const selfName = (MM.getState && MM.getState().project) ? MM.getState().project.name : '';
    const mine = [];
    raw.forEach(function (a) {
      ((a && a.anchors) || []).forEach(function (an) {
        if (!an) return;
        out.anchors += 1;
        if (an.tag) { out.tagAnchors += 1; return; }
        const proj = an.project || '';
        if (proj && proj !== selfName) { out.skippedOtherProject += 1; return; }  // 跨项目的锚点不在本节点正文里找
        if (an.id && node && an.id !== node.id) { out.skippedOtherNode += 1; return; }  // 锚在别的节点上
        if (typeof an.text === 'string' && an.text) mine.push({ assoc: a, text: an.text });
      });
    });
    out.mineCount = mine.length;
    out.nodeId = (node && node.id) || '';
    out.selfName = selfName;
    out.textNodeCount = textNodesOf(dc).length;
    if (!mine.length) { state.lastAnchors = out; return out; }
    // 长的优先（否则短词会先把长词切碎）
    mine.sort((x, y) => y.text.length - x.text.length);
    textNodesOf(dc).forEach(function (tn) {
      let cur = tn;
      mine.forEach(function (m) {
        if (!cur.parentNode) return;
        const idx = String(cur.nodeValue || '').indexOf(m.text);
        if (idx < 0) return;
        const after = cur.splitText(idx);
        const hit = after.splitText(m.text.length);
        const a = document.createElement('a');
        a.className = 'fd-notelink';
        a.setAttribute('href', '#');
        a.setAttribute('data-assoc-id', m.assoc.id);
        const v = viewById[m.assoc.id];
        const state2 = (v && v.anchorState) || 'ok';
        if (state2 !== 'ok') { a.classList.add('is-dangling'); a.setAttribute('title', (v && v.anchorHint) || '锚点已失效'); out.dangling += 1; }
        a.textContent = m.text;
        /* ⚠️ 下面两行是**必须的**（少写它们 = 只把文本节点切成了三段、链接元素却留在文档外：
         * 读数上 `marked` 照样 +1，而 DOM 里根本没有 `.fd-notelink` —— 本批实测踩到过一次，
         * 冒烟域 52 的锚点判据当场红。**"计数增加了"不等于"元素进了 DOM"**。） */
        hit.parentNode.insertBefore(a, hit);
        hit.parentNode.removeChild(hit);
        a.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          const box = MM.fdPrimaryNodeBox ? MM.fdPrimaryNodeBox() : null;
          if (v && v.anchorState && v.anchorState !== 'ok') {
            setStatus('这篇笔记的锚点已失效（' + ((v && v.anchorHint) || '') + '）：' + m.assoc.id + ' —— 笔记仍可从「本页笔记」打开', true);
            return;
          }
          if (MM.showAssocPage) MM.showAssocPage(m.assoc, node);
          else setStatus('打不开笔记（没有 showAssocPage）：' + m.assoc.id, true);
          void box;
        });
        out.marked += 1;
        cur = hit;
      });
    });
    out.texts = 1;
    state.lastAnchors = out;
    return out;
  }

  /* ================= 站内链接的"坏引用态"（点击前就画出来） ================= */

  /** 异步给 `aimm://` 链接标出目标状态（同项目：内存树；跨项目：CLI 的 nodes 读口） */
  function markRefStates(dc) {
    const links = Array.prototype.slice.call(dc.querySelectorAll('a[href^="aimm://"]'));
    if (!links.length) return Promise.resolve({ checked: 0, dangling: 0, unreadable: 0 });
    const selfName = (MM.getState && MM.getState().project) ? MM.getState().project.name : '';
    const byProject = {};
    links.forEach(function (a) {
      const p = root.MMHtmlWhitelist.parseAimUrl(a.getAttribute('href') || '');
      if (!p.ok) { a.classList.add('is-dangling'); a.setAttribute('title', p.reason); return; }
      const key = p.project || selfName;
      (byProject[key] = byProject[key] || []).push({ el: a, ref: p });
    });
    return Promise.all(Object.keys(byProject).map(function (proj) {
      if (proj === selfName) {
        byProject[proj].forEach(function (it) {
          const jm = MM.getState && MM.getState().jm;
          const n = (jm && MM.adapter && MM.adapter.getNode) ? MM.adapter.getNode(jm, it.ref.id) : null;
          if (!n) { it.el.classList.add('is-dangling'); it.el.setAttribute('title', '目标节点不在当前树里：' + proj + '/' + it.ref.id); }
        });
        return Promise.resolve();
      }
      if (!root.desktop || !root.desktop.app || !root.desktop.app.nodes) return Promise.resolve();
      return Promise.resolve(root.desktop.app.nodes(proj)).then(function (r) {
        const nodes = (r && Array.isArray(r.nodes)) ? r.nodes : (Array.isArray(r) ? r : []);
        const ids = nodes.map((n) => (n && n.id) || n);
        byProject[proj].forEach(function (it) {
          if (ids.indexOf(it.ref.id) < 0) {
            it.el.classList.add('is-dangling');
            it.el.setAttribute('title', '目标节点不存在：' + proj + '/' + it.ref.id + '（目标项目读到了，节点不在）');
          }
        });
      }).catch(function (err) {
        byProject[proj].forEach(function (it) {
          it.el.classList.add('is-unreadable');
          it.el.setAttribute('title', '目标项目读不出来（不是"不存在"）：' + proj + '｜' + String((err && err.message) || err));
        });
      });
    })).then(function () {
      return { checked: links.length,
        dangling: dc.querySelectorAll('a.is-dangling').length,
        unreadable: dc.querySelectorAll('a.is-unreadable').length };
    });
  }

  /* ================= 入口：正文注入之后的那一步 ================= */

  /**
   * 对一个详情框的正文做增强（**同步部分立刻返回读数；mermaid 与坏引用态是异步的**）。
   * @returns {{links:number, anchors:object, mermaid:Promise|null}}
   */
  /** 详情里的代码块：补语言标签 + 复制控件（**只操作 DOM，不执行代码**；内容走 textContent）。
   *
   * ⚠️ **装饰层的两条硬约束**（都来自"正文容器的文字/标签只能来自 `detail`"这条既有判据，
   * 见 `scripts/smoke/52-详情渲染.js` 的"真实语料真渲染"）：
   *   ① **不往 DOM 里写文字**：语言名与"复制/已复制"一律走 CSS `content: attr()/字符串`
   *      —— 用 `textContent` 写就会让"可见文字 == stripHtml(detail)"判红（实测：多出"代码复制"四个字）。
   *   ② **只用白名单里的标签**：复制控件是 `span[role=button]`（`button` 不在
   *      `src/html-whitelist.js` 的 ALLOW_TAGS 里，写 `<button>` 会被"元素标签全在白名单内"判红）。
   * 这两条不是为过判据而设的样式洁癖：判据守的是"渲染层有没有偷偷改用户内容"，装饰件就不该进那个面。
   * 判据：`tests/code-copy.test.js`。 */
  function decorateCodeBlocks(dc) {
    let n = 0;
    Array.prototype.slice.call(dc.querySelectorAll('pre > code')).forEach(function (code) {
      const pre = code.parentNode;
      if (!pre || pre.dataset.mmCodeDecorated === '1') return;
      if (isMermaidBlock(code)) return;
      pre.dataset.mmCodeDecorated = '1';
      const doc = dc.ownerDocument;
      const wrap = doc.createElement('div');
      wrap.className = 'fd-code';
      const cls = String(code.className || '');
      /* ⚠️ 正则里的 `\w` 曾在一次批量改文件时被吃掉成 `[w+-]`（于是**任何语言名都取不到**，
       * 标签恒定显示"代码"——而界面上看不出异常，所以一直没人报）。判据 `tests/code-copy.test.js`
       * 现在钉着 `language-js ⇒ data-lang="js"`。 */
      const m = /language-([\w+-]+)/.exec(cls);
      const bar = doc.createElement('div');
      bar.className = 'fd-code-bar';
      /* 语言名放在属性上、由 CSS 画出来（`attr(data-lang)`）——**不进文字面** */
      const lang = doc.createElement('span');
      lang.className = 'fd-code-lang';
      lang.setAttribute('data-lang', m ? m[1] : '代码');
      lang.setAttribute('aria-label', m ? ('语言：' + m[1]) : '未标注语言');
      const btn = doc.createElement('span');
      btn.className = 'fd-code-copy';
      btn.setAttribute('role', 'button');
      btn.setAttribute('tabindex', '0');
      btn.setAttribute('aria-label', '复制这段代码');
      function doCopy() {
        const text = code.textContent || '';
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
          else {
            const ta = doc.createElement('textarea');
            ta.value = text;
            doc.body.appendChild(ta);
            ta.select();
            doc.execCommand('copy');
            ta.remove();
          }
          btn.classList.add('is-copied');
          setTimeout(function () { btn.classList.remove('is-copied'); }, 1200);
        } catch (e) {
          btn.classList.add('is-failed');
          setTimeout(function () { btn.classList.remove('is-failed'); }, 1800);
        }
      }
      btn.addEventListener('click', doCopy);
      btn.addEventListener('keydown', function (ev) {
        if (ev && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); doCopy(); }
      });
      bar.appendChild(lang); bar.appendChild(btn);
      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(bar); wrap.appendChild(pre);
      n += 1;
    });
    return n;
  }

  function enhance(box) {
    const dc = box && box.el ? box.el.querySelector('.fd-detail-content') : null;
    const node = box ? box.node : null;
    if (!dc) return { links: 0, anchors: null, mermaid: null };
    wireLinks(box);
    const codeCount = decorateCodeBlocks(dc);
    const links = dc.querySelectorAll('a[href], a.fd-link-blocked').length;
    const rec = { links: links, codeBlocks: codeCount, anchors: null, mermaid: null, math: null, refStates: null, at: Date.now() };
    state.renders.push(rec);
    // mermaid：**打开框之后异步**（照热度条的既有做法：首屏永不等渲染）
    setTimeout(function () {
      const p = renderMermaids(dc);
      rec.mermaid = p;
      p.catch(function () { /* 已在 renderMermaids 内部逐张降级 */ });
      /* 公式与 mermaid **互不等待**：一个块卡住不该拖住另一个（各自有自己的上界与降级条） */
      const q = renderMath(dc);
      rec.math = q;
      q.catch(function () { /* 已在 renderMath 内部降级（顶部一条可见的条） */ });
    }, 0);
    if (links) markRefStates(dc).then((r) => { rec.refStates = r; }).catch(() => {});
    return rec;
  }

  MM.mdEnhance = enhance;
  MM.mdApplyAnchors = applyAnchors;
  /** 上一次锚点标记的读数（冒烟断言与排查用；**不是**判据本身） */
  MM.mdAnchorState = function () { return state.lastAnchors ? JSON.parse(JSON.stringify(state.lastAnchors)) : null; };
  MM.mdMermaidStats = function () {
    const seen = state.renders.filter((r) => r.mermaid);
    return { loaderSrc: state.loaderSrc, loaderErr: state.loaderErr, renders: state.renders.length, seen: seen.length };
  };
  MM.mdLoadMermaid = loadMermaid;              // 冒烟域 52 的加载链判据直接调它（**唯一实现**）
  MM.mdLimits = LIMITS;
  MM.mdVendorUrl = VENDOR_URL;
  MM.mdIsMermaidBlock = isMermaidBlock;        // 探测函数的只读出口（判据不复制正则）
  /* —— 公式（KaTeX）：加载链与读数的只读出口（冒烟域直接调，判据不复制正则） —— */
  MM.mdLoadKatex = loadKatex;
  MM.mdMathStats = function () {
    return {
      loaderSrc: mathState.loaderSrc, loaderErr: mathState.loaderErr,
      renders: mathState.renders, formulas: mathState.formulas,
      failures: mathState.failures, skipped: mathState.skipped,
      limits: { maxFormulas: MATH.maxFormulas, maxTexChars: MATH.maxTexChars },
      url: { js: MATH.js, css: MATH.css }
    };
  };
  /** 纯探测出口：这段文本里有没有公式（冒烟可判"没有公式就不该加载库"） */
  MM.mdHasMath = function (text) { return /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/.test(String(text || '')); };
  /** 站内链接点击的**唯一实现**（`aimm://` ⇒ 画布 + 浮层）。判据直接调它，不复制一份分支。 */
  MM.mdFollowAim = followAim;
  /** 代码块装饰层（语言标签 + 复制控件）。判据直接调它 —— 验"不往正文塞文字 / 不用白名单外标签"。 */
  MM.mdDecorateCode = decorateCodeBlocks;
})(typeof window !== 'undefined' ? window : this);
