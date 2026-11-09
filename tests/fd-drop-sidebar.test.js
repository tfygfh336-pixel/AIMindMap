/* ============================================================
 * tests/fd-drop-sidebar.test.js — 「拖浮框（节点详情 / 关联笔记）到侧栏 + 画布鼠标状态复位」的**接线锁**
 * ------------------------------------------------------------
 * 由来（2026-11-05）：老板要的是"拖节点详情 / 关联笔记到侧边栏"，并且**拖完画布不许留残留**：
 *   虚线框元素数 = 0、光标回默认、拖拽标志 = false。
 *
 * 为什么用**结构断言**而不是只靠冒烟（域 61）：冒烟证明"这一条路径在真页面上跑得通"，
 *   证明不了"换个人把某个分支删了 / 调了顺序，还有没有东西会红"。这一单有三个**顺序性**的判据，
 *   删一行代码不会让任何界面读数变红，但会让缺陷以另一种形态回来：
 *     ① `fdDropFromSidebarIds` **必须**排在 `feedSelDrop` 之前 —— 反了就会把合成 id（`fdbox:…`）
 *        当节点送进侧栏（表现：侧栏收到空文本/报错，而不是那个节点）；
 *     ② 投喂前**必须先把框摆回原位** —— 反了就是"投喂 ≠ 移动"变成"投喂顺带把框挪走"；
 *     ③ 复位必须**三样都清**（虚线框 / `mm-dragging` / 手势标志）—— 少一样就是一种残留。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 剥注释（保留字符串/模板串）—— 与 `tests/smoke-60-judgments.test.js` 同一条理由：
 *  查"实现形态"时，注释里出现过的旧形态不算实现（否则"注释里写过"会被当绿）。 */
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
      if (c === "'" || c === '"' || c === '`') { state = c === "'" ? 'sq' : (c === '"' ? 'dq' : 'tpl'); out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (state === 'line') { if (c === '\n') { state = 'code'; out += c; } i++; continue; }
    if (state === 'block') { if (c === '*' && c2 === '/') { state = 'code'; i += 2; continue; } if (c === '\n') out += c; i++; continue; }
    if (c === '\\') { out += c + (c2 === undefined ? '' : c2); i += 2; continue; }
    if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') || (state === 'tpl' && c === '`')) {
      state = 'code'; out += c; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

const VIEW = strip(read('renderer/app-view.js'));
const DRAG = strip(read('renderer/app-detail-drag.js'));
const DETAIL = strip(read('renderer/app-detail.js'));
const ASK = strip(read('renderer/app-ask.js'));

describe('拖浮框到侧栏：① 合成 id 必须先被浮框那一路认领，再考虑节点投喂', () => {
  it('app-view 的 sel-drop 处理器里，`fdDropFromSidebarIds` 出现在 `feedSelDrop` **之前**', () => {
    /* 必须在**同一个处理器内部**比顺序：`feedSelDrop` 这个串在文件前面还有函数定义处，
     * 拿全文 indexOf 比会拿定义处当基准（本测试第一版就栽在这，读数 76139 < 9449 是假的）。 */
    const start = VIEW.indexOf('onSelDrop((ids) =>');
    expect(start).toBeGreaterThan(-1);
    const body = VIEW.slice(start, VIEW.indexOf('});', start));
    const a = body.indexOf('MM.fdDropFromSidebarIds');
    const b = body.indexOf('feedSelDrop(ids)');
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(-1);
    expect(a).toBeLessThan(b);          // ★ 顺序就是判据：反了 ⇒ 合成 id 会被当节点送
  });

  it('前缀只有一个来源（`fdbox:` 定义在 app-detail-drag，别处只经 MM.FD_DROP_PREFIX 读）', () => {
    expect(DRAG).toContain("const FD_DROP_PREFIX = 'fdbox:'");
    expect(DRAG).toContain('MM.FD_DROP_PREFIX = FD_DROP_PREFIX');
    /* view 里不许再写一份字面量（两份必然漂） */
    expect(VIEW.indexOf("'fdbox:'")).toBe(-1);
  });

  it('合成 id 的两个形状都在（node / assoc 各自的来源不同，不能只做一种）', () => {
    expect(DRAG).toContain("'fdbox:'");
    expect(DRAG).toContain("'node:' + String((box.node && box.node.id) || '')");
    expect(DRAG).toContain("'assoc:' + String((box.assoc && box.assoc.id) || '')");
  });
});

describe('拖浮框到侧栏：② 投喂 ≠ 移动（框必须先回原位）', () => {
  it('`fdDropToSidebar` 里"回原位"排在"投喂"之前', () => {
    const body = DRAG.slice(DRAG.indexOf('function fdDropToSidebar'));
    const restore = body.indexOf('box.el.style.left = Math.round(armed.l)');
    const feed = body.indexOf('fdFeedBox(box)');
    expect(restore).toBeGreaterThan(-1);
    expect(feed).toBeGreaterThan(-1);
    expect(restore).toBeLessThan(feed);   // ★ 顺序判据
  });

  it('投喂是**分发**不是重写：节点走 sendNodesToSidebar、关联走 sendAssocToSidebar', () => {
    const body = DRAG.slice(DRAG.indexOf('function fdFeedBox'));
    expect(body).toContain('MM.sendNodesToSidebar([box.node.id])');
    expect(body).toContain('MM.sendAssocToSidebar(box.assoc)');
  });

  it('起势时上报起点，且 fdDrag 有 x0/y0（用"当前点"算位移会让框追着光标飘）', () => {
    expect(DETAIL).toContain('if (MM.fdDragArm) MM.fdDragArm(box, { l: fdDrag.l, t: fdDrag.t })');
    expect(DETAIL).toContain('x0: e.clientX, y0: e.clientY');
    expect(DRAG).toContain('(e.clientX - fdDrag.x0)');
  });

  it('`fed` 闸：同一次拖拽只投一次（两条终点路先后到达也不重复投）', () => {
    expect(DRAG).toContain('if (!armed || armed.fed) return false;');
    expect(DRAG).toContain('if (armed.fed) return true;');
  });
});

describe('拖浮框到侧栏：③ 拖完画布鼠标状态复位（三样都要清，且可读）', () => {
  it('复位**三样**都在：虚线框隐藏 / 摘 `mm-dragging` / 清手势标志', () => {
    const body = VIEW.slice(VIEW.indexOf('function resetCanvasMouseState'));
    expect(body).toContain("document.body.classList.remove('mm-dragging')");
    expect(body).toContain('el.style.display = \'none\'');
    expect(body).toContain('fdRubber = null');
    expect(body).toContain('abortSelDrag');
  });

  it('读数覆盖用户看得见的三样，且"元素数"只数**可见**的（display:none 不算）', () => {
    const body = VIEW.slice(VIEW.indexOf('function canvasMouseState'));
    expect(body).toContain('dashedCount');
    expect(body).toContain('draggingClass');
    expect(body).toContain('cursor');
    expect(body).toContain("el.style.display === 'none'");
  });

  it('两个入口都导出了（判据/冒烟按名字读，别去摸内部变量）', () => {
    expect(VIEW).toContain('MM.canvasMouseState = canvasMouseState');
    expect(VIEW).toContain('MM.resetCanvasMouseState = resetCanvasMouseState');
    expect(DRAG).toContain('MM.fdDropState = () =>');
    expect(DRAG).toContain('MM.fdDragArm = fdDragArm');
    expect(DRAG).toContain('MM.fdDropToSidebar = fdDropToSidebar');
    expect(DRAG).toContain('MM.fdDropFromSidebarIds = fdDropFromSidebarIds');
  });

  it('普通收尾（没投喂）也复位 —— 复位不是"投喂那条路专属"', () => {
    const body = DRAG.slice(DRAG.indexOf('function fdEndDragSmart'));
    expect(body).toContain('MM.resetCanvasMouseState()');
    /* 反向：复位若被写进 fdDropToSidebar 就算了，但普通收尾里也必须有 ⇒ 上面那条已经覆盖；
       这里再钉"两处都有"这个事实（一条兜投喂、一条兜普通收尾）。 */
    expect((DRAG.match(/resetCanvasMouseState\(\)/g) || []).length).toBeGreaterThanOrEqual(2);
  });
});

describe('关联笔记的文本只有一处实现', () => {
  it('app-ask 只**调** buildAssocSidebarText，不自己拼（拼装逻辑不许复制到渲染层）', () => {
    expect(ASK).toContain('MMSidebarContext.buildAssocSidebarText');
    expect(ASK).toContain('MM.sendAssocToSidebar = sendAssocToSidebar');
    // 反向：渲染层不许出现"（关联笔记）"这个标记的字面量（那只属于 src/sidebar-context.js）
    expect(ASK.indexOf('（关联笔记）')).toBe(-1);
  });
});
