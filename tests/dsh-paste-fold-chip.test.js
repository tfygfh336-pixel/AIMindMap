/**
 * 卡 tmwbpvtfm ③：**对话栏粘贴折叠**的判据（199 / 200 / 201 三个边界 + 撤销一次）。
 *
 * 口径来自 `renderer/paste-fold.js`（单一来源）：按 Unicode 码点数、先 trim、**严格大于**阈值。
 * 这里跑的是**真载荷**（`src/dsh-chip-feed.js` 产出的 `CLIENT_JS`），用一个假 document 接住
 * 它注册的 paste / keydown 监听 ⇒ 断言的是插件真会怎么反应，不是另一份"看起来像"的实现。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const chip = require('../src/dsh-chip-feed.js');
const pasteFold = require('../renderer/paste-fold.js');

/* ── 假 document：只实现 add/removeEventListener 与事件派发 ───────────────── */
function fakeDocument() {
  const handlers = new Map();
  return {
    addEventListener(type, fn) {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const a = handlers.get(type) || [];
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);
    },
    fire(type, ev) {
      const a = (handlers.get(type) || []).slice();
      for (const fn of a) fn(ev);
    },
    count(type) { return (handlers.get(type) || []).length; }
  };
}

/** 假可见输入框元素：`closest` 命中 contenteditable（插件就靠这条认"这是对话栏"） */
function composerEl() {
  return { closest: (sel) => (String(sel).indexOf('contenteditable') >= 0 ? { id: 'composer' } : null) };
}

async function waitUntil(pred, ms) {
  const t0 = Date.now();
  const budget = ms === undefined ? 1500 : ms;
  while (Date.now() - t0 < budget) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return pred();
}

function pasteEvent(text) {
  const ev = {
    target: composerEl(),
    defaultPrevented: false,
    preventDefault() { ev.defaultPrevented = true; },
    clipboardData: { getData: (k) => (k === 'text/plain' ? text : '') }
  };
  return ev;
}

function keyEvent(key, mods) {
  const ev = {
    key,
    ctrlKey: !!(mods && mods.ctrl),
    metaKey: !!(mods && mods.meta),
    shiftKey: !!(mods && mods.shift),
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { ev.defaultPrevented = true; },
    stopPropagation() { ev.propagationStopped = true; }
  };
  return ev;
}

/** 假内核：记录插入与草稿写入（与 chip-feed 单测里的 fakeKernel 同形，只留需要的部分） */
function fakeKernel() {
  const calls = { insertReference: [], addFiles: [], setDraft: [], focus: 0 };
  const occurrences = [];
  const input = {
    state: { getSnapshot: () => ({ draft: `draft-${calls.setDraft.length}`, occurrences: occurrences.slice() }) },
    focus() { calls.focus += 1; },
    /* 内核契约：insertReference 的 span 来自 actions.captureInsertion()，start/end 必须是数字 */
    actions: { captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }) },
    setDraft(t) { calls.setDraft.push(t); },
    insertReference(ref, span) {
      calls.insertReference.push({ ref, span });
      occurrences.push({ source: ref.source, appearance: ref.appearance, ref: ref.ref,
        clipboardText: ref.clipboardText, label: ref.label });
      return true;
    },
    /* 故意返回 false：内核的路线是 addFiles 优先、失败落 insertReference；
     * 本卡要校验的是 insertReference 那条（reference 源 = 死 chip 红线所在）。 */
    addFiles(refs) { calls.addFiles.push(refs); return false; }
  };
  const scope = {
    /* 内核契约：mainSessionId() 读 sessions.list.getSnapshot().byId[*].retainedBy.mainView */
    sessions: {
      list: { getSnapshot: () => ({ byId: { 'sess-1': { id: 'sess-1', retainedBy: { mainView: 1 } } } }) },
      scope: () => ({ retained: true })
    },
    conversation: { input: { for: (actx) => { if (!actx || actx.retained !== true) throw new Error('no scope'); return input; } } }
  };
  return { scope, input, calls, occurrences };
}

/* ── 每个用例一份干净的插件实例 ─────────────────────────────────────────── */
let doc, kernel, ctx;

function boot() {
  doc = fakeDocument();
  const regs = [];
  const win = { __ModuleLoader__: { load: (r) => regs.push(r) } };
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', chip.CLIENT_JS)(win, doc);
  const mod = regs[0].factory(() => { throw new Error('no modules'); });
  kernel = fakeKernel();
  const disposers = [];
  ctx = {
    inject: (deps, cb) => cb(kernel.scope),
    effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
    disposeAll: () => { for (const d of disposers.splice(0)) d(); }
  };
  mod.apply(ctx);
  return mod;
}

beforeEach(() => { boot(); });
afterEach(() => {
  ctx.disposeAll();
  delete globalThis[chip.HANDLE];
  delete globalThis[chip.READY];
});

describe('对话栏粘贴折叠：199 / 200 / 201 三个边界', () => {
  it('P1 粘贴 199 字 ⇒ **不折**（事件不拦、一个 chip 都不插）', async () => {
    const text = '甲'.repeat(199);
    const ev = pasteEvent(text);
    doc.fire('paste', ev);
    expect(ev.defaultPrevented, '199 字不该被拦').toBe(false);
    expect(kernel.calls.insertReference.length).toBe(0);
    expect(kernel.calls.setDraft.length).toBe(0);
  });

  it('P2 粘贴 200 字 ⇒ **不折**（老板口径"超过 200"= 严格大于）', async () => {
    const text = '乙'.repeat(pasteFold.THRESHOLD);
    const ev = pasteEvent(text);
    doc.fire('paste', ev);
    expect(ev.defaultPrevented, '正好 200 字不该被拦').toBe(false);
    expect(kernel.calls.insertReference.length).toBe(0);
  });

  it('P3 粘贴 201 字 ⇒ **折成 1 个 chip**，ref 是原文、label 带「已折叠」', async () => {
    const text = '丙'.repeat(pasteFold.THRESHOLD + 1);
    const ev = pasteEvent(text);
    doc.fire('paste', ev);
    expect(ev.defaultPrevented, '201 字必须被拦下来，否则会落成纯文本').toBe(true);
    await waitUntil(() => kernel.calls.insertReference.length > 0);
    expect(kernel.calls.insertReference.length, '应当插入 1 个 chip').toBe(1);
    const ref = kernel.calls.insertReference[0].ref;
    expect(ref.source, '死 chip 红线：只许内置 reference 源').toBe('reference');
    expect(ref.ref, 'ref 必须是原文（codec 恒等 ⇒ 模型收到的就是它）').toBe(text);
    expect(ref.label, '标题 = 首行摘要 +（N 字），与节点编辑栏块标题同形').toBe("丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙丙…（201 字）");
    expect(ref.clipboardText, '剪贴板要给回原文').toBe(text);
  });

  it('P4 阈值只有一个来源：载荷里的 THRESHOLD 必须等于 renderer/paste-fold.js 的', () => {
    const m = /var THRESHOLD = (\d+);/.exec(chip.CLIENT_JS);
    expect(m, '载荷里必须有 THRESHOLD').toBeTruthy();
    expect(Number(m[1])).toBe(pasteFold.THRESHOLD);
  });
});

describe('撤销一次 ⇒ 恢复成纯文本', () => {
  it('U1 折叠后按一次 Ctrl+Z ⇒ setDraft 收到原文、事件被拦；再按一次交给内核', async () => {
    const text = '丁'.repeat(pasteFold.THRESHOLD + 20);
    doc.fire('paste', pasteEvent(text));
    /* 等**插件自己的交接完成**（lastChars 只在 insertRefs 成功回调里写），
     * 不是只看 insertReference 被调到 —— 那只是发起了，撤销要的是已落地。 */
    await waitUntil(() => globalThis[chip.HANDLE]({ op: 'pasteFoldState' }).lastChars > 0);
    expect(kernel.calls.insertReference.length).toBe(1);

    const z1 = keyEvent('z', { ctrl: true });
    doc.fire('keydown', z1);
    expect(z1.defaultPrevented, '第一次撤销要被我们接住').toBe(true);
    expect(kernel.calls.setDraft.length, '撤销必须把原文写回草稿').toBe(1);
    expect(kernel.calls.setDraft[0]).toContain(text);

    const z2 = keyEvent('z', { ctrl: true });
    doc.fire('keydown', z2);
    expect(z2.defaultPrevented, '第二次撤销交还内核（不许无限接管）').toBe(false);
  });

  it('U2 读数出口：pasteFoldState 给出阈值/折叠次数/最近一次结果', async () => {
    const before = globalThis[chip.HANDLE]({ op: 'pasteFoldState' });
    expect(before.threshold).toBe(pasteFold.THRESHOLD);
    expect(before.folds).toBe(0);
    doc.fire('paste', pasteEvent('戊'.repeat(pasteFold.THRESHOLD + 5)));
    await waitUntil(() => globalThis[chip.HANDLE]({ op: 'pasteFoldState' }).last
      && globalThis[chip.HANDLE]({ op: 'pasteFoldState' }).last.label);
    const after = globalThis[chip.HANDLE]({ op: 'pasteFoldState' });
    expect(after.folds).toBe(1);
    expect(after.last.folded).toBe(true);
    expect(after.last.label).toBe("戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊戊…（205 字）");
  });
});
