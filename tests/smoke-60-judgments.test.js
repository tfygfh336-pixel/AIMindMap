/* ============================================================
 * tests/smoke-60-judgments.test.js —— 域 60 的**判据形态锁** + 夹具自述与事实一致
 * 运行：npx vitest run tests/smoke-60-judgments.test.js
 * ------------------------------------------------------------
 * ## 为什么有这条测试（2026-11-05 恒绿审计的收口）
 *
 * 域 60 的四条断言在 2026-11-05 被加严过（0×0 svg / `data-embed-error` 失败态 /
 * 拒绝档只留一句恒真的话 / `embedGesture().writes` 恒 0）。当时的判别力证明是**假页面探针**
 * （`.review/20261105-域60加严/probe-假页面-17场景.js`，17 场景 × 4 条 = 68 格，逐格对期望）。
 *
 * 问题：**那份探针不在任何门禁链上**（`npm run verify` 的 13 步里没有一步跑它；它本身要 2 分 10 秒，
 * 也进不了 G3 的 90 s 预算）。⇒ 谁把某一条判据悄悄改回"恒绿形态"（例如把 `r.w > 0` 删掉、
 * 或者把正向对照整段删掉），**全链仍然全绿** —— 因为产品此刻是对的，"比产品更弱的判据"也过。
 * 这正是本工程最恨的那一类：**检查还在跑，但已经打不红了**。
 *
 * ⇒ 本文件是那份证明的**链上下限**（G3，毫秒级）：判据形状被削弱 ⇒ 立刻红，不必等那 2 分钟探针。
 *
 * ## 三层分工（别把任何一层当成全部）
 *   · 本文件（G3）：判据**还在不在**（形态 / 反面形态 / 自述与事实一致）；
 *   · 冒烟域 60（G5，真 Electron）：判据在**真页面**上是不是绿的（`SMOKE_ONLY=60 npm run smoke`）；
 *   · 假页面探针（`.review/`，手动，2m10s）：判据**会不会红**（17 个缺陷场景逐格对期望）。
 *
 * ⚠️ 扫源码前**必须剥注释**（实测踩过）：`status-bar` / `out.reason` / `hasSvg` 这些**旧形态**
 *   在今天只活在注释里（注释在讲"以前错在哪"）。不剥注释的"反向前置"会被注释喂饱 ⇒
 *   那本身又是一种恒绿。本文件用 `strip()` 只留代码（字符串保留：判据里 `#status-text` 等
 *   选择器就住在模板字符串里）。
 * ============================================================ */
'use strict';

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ROOT = path.resolve(__dirname, '..');
const DOMAIN_REL = 'scripts/smoke/60-render-blocks.js';
const DOMAIN = path.join(ROOT, DOMAIN_REL);

/** 剥注释（保留字符串 / 模板串，保留换行）。与 `tests/apply-assoc-ops.test.js` 同一条理由：
 *  查"实现形态"时注释里的历史形态不算实现，而选择器字面量本身要留着。 */
function strip(src) {
  const text = String(src);
  let out = '';
  let i = 0;
  let state = 'code';
  while (i < text.length) {
    const c = text[i];
    const c2 = text[i + 1];
    if (state === 'code') {
      if (c === '/' && c2 === '/') { state = 'line'; i += 2; continue; }
      if (c === '/' && c2 === '*') { state = 'block'; i += 2; continue; }
      if (c === "'" || c === '"' || c === '`') {
        state = c === "'" ? 'sq' : (c === '"' ? 'dq' : 'tpl');
        out += c; i++; continue;
      }
      out += c; i++; continue;
    }
    if (state === 'line') { if (c === '\n') { state = 'code'; out += c; } i++; continue; }
    if (state === 'block') {
      if (c === '*' && c2 === '/') { state = 'code'; i += 2; continue; }
      if (c === '\n') out += c;
      i++; continue;
    }
    if (c === '\\') { out += c + (c2 === undefined ? '' : c2); i += 2; continue; }
    if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') || (state === 'tpl' && c === '`')) {
      state = 'code'; out += c; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

const count = (hay, needle) => String(hay).split(needle).length - 1;

/* ============================================================
 * 模板串完整性检查（2026-11-05 真帧那条 `THREW: detail is not defined` 的**机械门禁**）
 *
 * ## 它防的是什么
 * 本域的页面脚本全部住在**模板字符串**里（`ctx.exec(...)` 的参数、`GEO_JS` / `JS_READ` 之类）。
 * 只要模板内容里出现一个反引号（典型来源：注释里给选择器加反引号，写成 `` `.float-detail` ``），
 * 模板就**当场截断**：前半段成了字符串，后半段被当成**代码**执行。
 * 于是 `.float-detail` 变成"取属性再减去标识符 detail" ⇒ 运行时 `ReferenceError: detail is not defined`，
 * 断言直接 THREW（连"红得有理"都做不到）。
 *
 * ## 为什么 `node --check` / 语法检查抓不到
 * 截断后的残句**仍然是合法 JS**（`x.float - detail` + 一个独立的模板串）⇒ 语法检查一句不报。
 * 本节按 JS 语义把每个模板串取出来、逐个编译成表达式：被截断的那半段必然编译不过
 * （典型报错 "Invalid or unexpected token" / "unterminated comment"）⇒ 立刻红。
 *
 * ## 口径
 *   · 只看源码文本，不跑断言（毫秒级，能进 G3）；
 *   · 含 `${` 的模板**跳过**：那种模板的内容不是"一整段代码"，编译判定不适用（本文件当前 0 个）；
 *   · 只要求"能编译成表达式"——本文件所有页面脚本都是 `(function(){…})()` 这种表达式。
 * ============================================================ */
function templateCompileFaults(src) {
  const text = String(src);
  const faults = [];
  let i = 0;
  let line = 1;
  const bump = (seg) => { line += (seg.match(/\n/g) || []).length; };
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {                    // 行注释
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {                    // 块注释
      const j = text.indexOf('*/', i + 2);
      const seg = text.slice(i, j < 0 ? text.length : j + 2);
      bump(seg); i = (j < 0 ? text.length : j + 2);
      continue;
    }
    if (c === "'" || c === '"') {                              // 普通字符串
      const q = c;
      let j = i + 1;
      while (j < text.length && text[j] !== q) {
        if (text[j] === '\\') j++;
        if (text[j] === '\n') break;
        j++;
      }
      const seg = text.slice(i, j + 1);
      bump(seg); i = j + 1;
      continue;
    }
    if (c === '`') {                                           // 模板串：顶到**下一个未转义反引号**（JS 语义）
      const startLine = line;
      let j = i + 1;
      while (j < text.length && text[j] !== '`') {
        if (text[j] === '\\') { j += 2; continue; }
        j++;
      }
      const body = text.slice(i + 1, j);
      if (body.indexOf('${') < 0) {                            // 有插值的模板不在这里判（说明见头注）
        try { new Function('return (' + body + '\n);'); }      // eslint-disable-line no-new, no-new-func
        catch (e) { faults.push({ line: startLine, message: String((e && e.message) || e) }); }
      }
      const seg = text.slice(i, j + 1);
      bump(seg); i = j + 1;
      continue;
    }
    if (c === '\n') line++;
    i++;
  }
  return faults;
}


const assertions = require(DOMAIN);
const RAW = fs.readFileSync(DOMAIN, 'utf8');
const CODE = strip(RAW);

/** 数夹具里的节点（自述 `nodes: 3` 要与它一致） */
function countNodes(n) {
  if (!n || typeof n !== 'object') return 0;
  let k = 1;
  (n.children || []).forEach((c) => { k += countNodes(c); });
  return k;
}

describe('域 60：自述与事实一致（自述腐坏是恒绿的同族）', () => {
  it('五条断言还在，且 `fixture.asserts` 是现算的而不是抄来的', () => {
    expect(Array.isArray(assertions)).toBe(true);
    expect(assertions.length).toBe(5);
    expect(assertions.fixture).toBeTruthy();
    // ★ 这一格以前是**没人读的数字**（grep 全仓：除定义外 0 处消费者）⇒ 加一条第 5 条断言、
    //   或删掉一条，它都照样说 4。现在它与实际条数硬绑定。
    expect(assertions.fixture.asserts).toBe(assertions.length);
  });

  it('`fixture.name` / `fixture.nodes` 与 `fixture.data()` 现算一致', () => {
    const f = assertions.fixture;
    expect(typeof f.data).toBe('function');   // 夹具本身要可读，否则"夹具是准"无从核
    const d = f.data();
    expect(d.meta.name).toBe(f.name);
    expect(countNodes(d.data)).toBe(f.nodes);
  });

  it('夹具形状是断言的前提（文件头说的就是夹具，不是反过来）：mermaid 展开 / 分层收纳', () => {
    const d = assertions.fixture.data();
    const kids = d.data.children;
    const layered = kids.filter((n) => n.id === 'b-layered')[0];
    const mermaid = kids.filter((n) => n.id === 'b-mermaid')[0];
    expect(layered).toBeTruthy();
    expect(mermaid).toBeTruthy();
    // ① 要在块体里读到真 svg ⇒ mermaid 必须**展开**（收纳态只画一条摘要横条）
    expect(mermaid.embed.collapsed).toBeUndefined();
    // ② 要"展开有把手 / 收纳没把手"，两档同时在场上 ⇒ 分层块**收纳**
    expect(layered.embed.collapsed).toBe(true);
  });
});

describe('域 60 ①：0×0 的 svg 与失败态都必须判红', () => {
  it('"画出来了"同时要求 svg + 实际宽高 > 0 + 不在占位', () => {
    // 两处（等待循环内、判定处）都要有；只留一处会让另一条路径恒绿
    expect(count(CODE, 'w > 0 && r.h > 0')).toBeGreaterThanOrEqual(2);
    expect(CODE).toContain('const drawn = r.svg && r.w > 0 && r.h > 0 && !r.pending;');
    expect(CODE).toContain('const drawn = !!(r && r.svg && r.w > 0 && r.h > 0 && !r.pending);');
  });

  it('失败态（`data-embed-error`）不许算"画出来了"', () => {
    expect(CODE).toContain("blk.getAttribute('data-embed-error')");
    expect(CODE).toContain('const ok = drawn && !errNow && clip.ok;');   // 2026-11-06：并进裁切判据
    expect(CODE).toContain('judgeClipped(');
  });

  it('旧形态 `hasSvg` 不许回来（那是"标签在就绿"）', () => {
    expect(count(CODE, 'hasSvg')).toBe(0);
  });
});

describe('域 60 ②：把手只在展开态出现（两档一起判）', () => {
  it('按类名读把手，且展开/收纳两档都取样', () => {
    expect(CODE).toContain("blk.querySelector('.mm-embed-resize')");
    expect(CODE).toContain("expanded: probe('b-mermaid')");
    expect(CODE).toContain("collapsed: probe('b-layered')");
    expect(CODE).toContain('r.collapsed.block && !r.collapsed.handle');
  });
});

describe('域 60 ③：拒绝档读真载体，且必须有正向对照', () => {
  it('拒绝档读的是真页面那个 `#status-text`（旧选择器在 index.html 里 0 命中）', () => {
    expect(CODE).toContain("querySelector('#status-text')");
    expect(count(CODE, "document.querySelector('#status-text')")).toBeGreaterThanOrEqual(2);
  });

  it('"可读"必须来自载体，不许拿返回值里的 reason 顶替；且要求相对清空后有变化', () => {
    expect(CODE).toContain("window.MM.setStatus('')");
    expect(CODE).toContain('const readable =');
    expect(CODE).toContain('const changed =');
    expect(count(CODE, 'out.reason')).toBe(0);
  });

  it('正向对照三件齐全：ok:true / 偏移表变了 / 块位置变了（防"功能删了只留一句拒绝"）', () => {
    expect(CODE).toContain('out2.ok === true');
    expect(CODE).toContain('Number(out2.count) === 2');
    expect(CODE).toContain('!!g.offChanged');
    expect(CODE).toContain('!!g.boxesChanged');
    expect(CODE).toContain('const posOk =');
  });

  it('旧选择器 `#status-bar/.status-bar/#status` 不许回来', () => {
    expect(count(CODE, 'status-bar')).toBe(0);
  });
});

describe('域 60 ④：真指针手势 + 各 +1 + 数据真的变了', () => {
  it('走真输入管线（`ctx.input.drag`），拖块与拖把手各一次', () => {
    expect(count(CODE, 'ctx.input.drag')).toBeGreaterThanOrEqual(2);
  });

  /* ★ 2026-11-05 修的两处真 bug —— 各留一条形态锁，别让它们悄悄回退 */
  it('拖动前必须有命中前置（`elementFromPoint`），落点被谁吃掉要能指名', () => {
    // 块正文与把手各一处；缺了它，"offsets 增量 0" 与"产品坏了"分不开
    expect(count(CODE, 'elementFromPoint')).toBeGreaterThanOrEqual(2);
    expect(CODE).toContain("var canHit = !!(at && typeof blk.contains === 'function');");
    expect(CODE).toContain('var inBlock = canHit && blk.contains(at);');
    expect(CODE).toContain("var canHit = !!(at && typeof hd.contains === 'function');");
    expect(CODE).toContain('var inHandle = canHit && hd.contains(at);');
    expect(CODE).toContain('if (!geo.inBlock) return { ok: false, text:');
    expect(CODE).toContain('if (!geo2.inHandle) return { ok: false, text:');
  });

  it('退出拖动模式必须**回读**（`dragModeActive`），回读不到就判红', () => {
    expect(CODE).toContain('window.MMApp.dragModeActive()');
    expect(CODE).toContain('if (pre.after !== false) {');
    expect(CODE).toContain("（须 false；改前=");
  });

  it('数据尺寸的 walk 从 `tree.data` 起（`serializeTree()` 是 `{meta,format,data}` 包装）', () => {
    // 旧写法从最外层起走 ⇒ n.id 恒 undefined ⇒ emb 恒 null ⇒ ④ 结构性恒红
    expect(CODE).toContain('})(tree && tree.data ? tree.data : tree);');
    expect(CODE).toContain("String(n.id) === 'b-mermaid'");
  });

  it('增量必须是**恰好 1**（不是"字段是 number"）', () => {
    expect(CODE).toContain('const okDrag = dOffsets === 1 && offChanged;');
    expect(CODE).toContain('const okResize = dSizes === 1 && sizeInData && sizeDiffers;');
  });

  it('尺寸要落进序列化数据（与 lastResize 报的对上，且与拖动前不同）', () => {
    expect(CODE).toContain('Number(afterResize.dataW) === Number(lr.w)');
    expect(CODE).toContain('const sizeDiffers =');
  });

  it('旧形态（只看 `writes` 是 number）不许回来', () => {
    expect(count(CODE, 'typeof w.writes.offsets')).toBe(0);
    expect(count(CODE, 'typeof w.writes.sizes')).toBe(0);
  });

  /* ★ 2026-11-05 真帧第三次红：`命中的是 {"tag":"BODY","cls":"dsh-sidebar-on"}` ——
   *   侧栏展开时 `#main` 的右外边距 420px ⇒ 画布只剩 ~780px，而判据仍拿 `window.innerWidth` 当中心。 */
  it('几何口径按**画布**（`#jsmind_container`），不是窗口（侧栏展开时两者差 420px）', () => {
    expect(count(CODE, "document.getElementById('jsmind_container')")).toBeGreaterThanOrEqual(2); // GEO_JS / GEO2_JS 各一份
    expect(count(CODE, 'function canvasBox()')).toBe(2);      // 两段页面脚本各一份（刻意不共享，理由见源码注释）
    expect(count(CODE, 'canvas: cv')).toBeGreaterThanOrEqual(2);
  });

  it('够不到不许降级成"没验"：先把块挪进画布（产品唯一偏移入口），挪三次仍够不到才判红', () => {
    expect(CODE).toContain('await nudgeBlock(');
    expect(CODE).toContain("window.MM.nudgeOffsetRoot('b-mermaid', o ? { x: o.x, y: o.y } : null, DX, DY);");
    expect(CODE).toContain('handleMoved');
    expect(CODE).toContain('geoMoved');
    expect(count(CODE, 'unverified')).toBe(0);               // 这一条只许"红"，不许"未验证"
  });

  it('报文能分开「把手不存在 / 尺寸 0 / 落在画布外」三种，且都带 handleRect 与 canvas', () => {
    expect(CODE).toContain('handleRect');
    expect(CODE).toContain('handleSize');
    expect(CODE).toContain('没渲染出来 / 被裁成 0');
    expect(CODE).toContain('落在**画布之外**');
  });
});

/* ============================================================
 * 域 60（全四条）：页面脚本模板不许被反引号截断
 * `node --check` 抓不到这一类：截断后的残句仍合法，只是**运行时**才炸
 * （2026-11-05 真帧：`:: THREW: detail is not defined`，第 450 行注释里的反引号把 GEO_JS 截断）。
 * ============================================================ */
describe('域 60：页面脚本模板不许被反引号截断（`node --check` 抓不到的那一类）', () => {
  it('源码里每个模板串都能**整体**编译成表达式（一个坏的都不许有）', () => {
    expect(templateCompileFaults(RAW)).toEqual([]);
  });

  it('判别力自检：把那条真出过事的注释注入回去 ⇒ 本检查必须报出来', () => {
    /* 注入的是**真事故的原始写法**（注释里给选择器加反引号）⇒ 它截断 GEO_JS，
     * 断言体在真帧上抛 ReferenceError。本测试证明"这个检查不是恒绿"。 */
    const broken = RAW.replace('（「.float-detail」内部）', '（`.float-detail` 内部）');
    expect(broken).not.toBe(RAW);                        // 注入点还在，否则自检本身会静默空转
    const faults = templateCompileFaults(broken);
    expect(faults.length).toBeGreaterThan(0);            // 截断的模板编译不过 ⇒ 抓到了
  });
});

/* ============================================================
 * 域 60 ⑤：块不许叠（老板 2026-11-05 点名）
 * 形态锁守的是"三面 + complete"这件事还在，而不是"这条断言跑绿了"：
 *   · A 面（相交必报）/ B 面（分开转绿）/ C 面（复位回红）—— 少一面就有一类缺陷能藏进去：
 *     少了 A，"恒绿"过；少了 B，"恒红"过；少了 C，读数可能是被上面某一步喂成绿的；
 *   · `complete` 两条：`ok` 只看到 `pairs` 时，"一块都没量到"也会是 true（恒绿的另一种长相）。
 * ============================================================ */
describe('域 60 ⑤：块不许叠（相交必报 / 分开转绿 / 复位回红 + complete）', () => {
  it('调的是产品那个唯一出口 `MM.blockOverlapReport()`（不自己拼几何）', () => {
    expect(CODE).toContain('JSON.stringify(window.MM.blockOverlapReport())');
    // 不许在冒烟里重算"两块矩形相交"（第二份判据 = 与产品口径漂）
    expect(count(CODE, 'overlapArea')).toBeGreaterThanOrEqual(1);
    expect(count(CODE, 'rectA')).toBeGreaterThanOrEqual(1);
  });

  it('三面齐全：相交 ⇒ ok:false；分开 ⇒ ok:true；再叠回 ⇒ 又回到 false', () => {
    expect(CODE).toContain('if (a.ok !== false)');
    expect(CODE).toContain('if (b.ok !== true)');
    expect(CODE).toContain('if (c.ok !== false)');
    /* 位移必须走**既有**的树偏移唯一入口（不新开坐标表）：一面叠（-58）、一面分开（+300）、再叠回（-58） */
    expect(CODE).toContain('window.MM.nudgeOffsetRoot("b-mermaid", null, 0, ');
    expect(CODE).toContain('await nudge(-58);');
    expect(CODE).toContain('await nudge(300);');
  });

  it('★ A 面必须是**确定地叠**（自己位移），不许依赖"打开时本来就叠"', () => {
    /* 2026-11-05 真帧教训：原版依赖"两块本来就是兄弟、块比节点大 ⇒ 会叠"，而相交条件
     * （块高 H > 72）取决于 mermaid 实际渲染高度 ⇒ 判据建立在"大概会叠"上。
     * 现在 A 面先 `nudge(-58)`（= 兄弟中心距 38+20），把两块中心对齐 ⇒ 必然相交。
     * ⚠️ 别拿注释里的字样当锚（`strip()` 会把注释剥掉 ⇒ 索引 -1，本测试第一版就栽在这）。 */
    const iNudge = CODE.indexOf('await nudge(-58);');
    const iRead = CODE.indexOf('const a = await rep();');
    expect(iNudge).toBeGreaterThan(-1);
    expect(iRead).toBeGreaterThan(-1);
    expect(iNudge).toBeLessThan(iRead);          // 先叠、再量
    expect(count(CODE, 'await nudge(')).toBeGreaterThanOrEqual(3);
  });

  it('点名的必须是那两块，且重叠面积必须 >0（"报了但没说是谁/多大"不算判据）', () => {
    expect(CODE).toContain("'b-layered|b-mermaid'");
    expect(CODE).toContain('Number(pa.overlapArea) > 0');
    expect(CODE).toContain('if (!pa.rectA || !pa.rectB)');
  });

  it('`complete` 必须在 A/B 两面各判一次（量不到不许冒充"证明没叠"）', () => {
    expect(CODE).toContain('if (a.complete !== true)');
    expect(CODE).toContain('if (b.complete !== true)');
    expect(CODE).toContain('skippedIds');
  });

  it('取树来源必须**真取到**（`source` 是 none / 缺省 ⇒ 判红；2026-11-05 空报告的读数侧锁）', () => {
    /* 真帧旧读数：`blocks=0 / complete=false / ok=true` —— 产品省略 jm 时取了空报告。
     * 产品侧已改（`ok = complete && pairs===0` + `currentJm()` 三档），这条从**读数侧**再钉一次。 */
    expect(CODE).toContain("if (!a.source || a.source === 'none')");
  });
});
