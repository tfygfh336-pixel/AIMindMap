'use strict';
/**
 * probe-selection.js —— 在应用进程内读"系统级选区"（koffi 直接调 COM：UIA TextPattern）。
 *
 *   node tools/probe-selection.js            # 前台窗口
 *   node tools/probe-selection.js --hwnd N   # 指定窗口（夹具/自证）
 *
 * 成功：{"text":"…","rect":{left,top,right,bottom},"ms":N,"hwnd":N,"route":"uia","len":N}
 * 失败：{"error":"<步骤>","slot":<vtable 槽位>,"hr":<HRESULT>}
 *
 * 只用仓库自带的 vendor/dsh/app/node_modules/koffi；不注入键鼠、不抢前台。
 *
 * 槽位（都是实测定位出来的，别凭记忆改）：
 *   IUIAutomation:            ElementFromHandle 6、ElementFromPoint 7、GetRootElement 5、CreateTrueCondition 17
 *   IUIAutomationElement:     FindAll 6、GetCurrentPattern 16
 *   IUIAutomationElementArray:get_Length 3、GetElement 4
 *   IUIAutomationTextPattern: GetSelection 5
 *   IUIAutomationTextRange:   GetBoundingRectangles 10、GetText 12
 */
const path = require('path');
const koffi = require(path.join(__dirname, '..', 'vendor', 'dsh', 'app', 'node_modules', 'koffi'));

const ole32 = koffi.load('ole32.dll');
const oleaut32 = koffi.load('oleaut32.dll');
const user32 = koffi.load('user32.dll');

const CoInitializeEx = ole32.func('long __stdcall CoInitializeEx(void *pv, uint32 coInit)');
const CoCreateInstance = ole32.func('long __stdcall CoCreateInstance(void *rclsid, void *punkOuter, uint32 ctx, void *riid, _Out_ void **out)');
const SysFreeString = oleaut32.func('void __stdcall SysFreeString(void *bstr)');
const SysStringLen = oleaut32.func('uint32 __stdcall SysStringLen(void *bstr)');
const GetForegroundWindow = user32.func('void * __stdcall GetForegroundWindow()');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32 *pid)');

const UIA_TextPatternId = 10014;
const CLSID_CUIAutomation = '{FF48DBA4-60EF-4201-AA87-54103EEF594E}';
const IID_IUIAutomation = '{30CBE57D-D9D0-452A-AB13-7AC5AC4825EE}';

function guid(str) {
  const s = str.replace(/[{}]/g, '');
  const p = s.split('-');
  const b = Buffer.alloc(16);
  b.writeUInt32LE(parseInt(p[0], 16), 0);
  b.writeUInt16LE(parseInt(p[1], 16), 4);
  b.writeUInt16LE(parseInt(p[2], 16), 6);
  const rest = p[3] + p[4];
  for (let i = 0; i < 8; i++) b[8 + i] = parseInt(rest.substr(i * 2, 2), 16);
  return b;
}

const readPtr = (a) => koffi.decode(a, 'void *');
const addrOf = (p) => Number(koffi.address(p));
const trace = (m) => { if (process.env.PS_TRACE) console.error('[trace] ' + m); };

/* koffi 的函数类型名是全局唯一的：同名再注册会抛 ⇒ 名字后挂自增序号 */
const protos = new Map();
let protoSeq = 0;
function protoFor(sig, slot) {
  const key = slot + '|' + sig;
  if (!protos.has(key)) {
    const m = sig.match(/^(\w+)\s+(\w+)\(([\s\S]*)$/);
    const seq = ++protoSeq;
    const renamed = m ? (m[1] + ' Slot' + slot + '_' + m[2] + '_' + seq + '(' + m[3]) : sig;
    protos.set(key, koffi.proto(renamed));
  }
  return protos.get(key);
}
function slotCall(obj, slot, sig, ...args) {
  const vt = addrOf(readPtr(obj));
  const fn = readPtr(vt + slot * 8);
  return koffi.call(fn, protoFor(sig, slot), obj, ...args);
}
function die(step, slot, hr) {
  console.log(JSON.stringify({ error: step, slot: slot === undefined ? null : slot, hr: hr === undefined ? null : hr }));
  process.exit(3);
}
const outPtr = () => koffi.alloc('void *', 1);

const t0 = Date.now();
const argv = process.argv.slice(2);
let hwndArg = 0;
let selectN = 0;
let ownPid = 0; // --select 只允许作用在我们自己的窗口上 // 默认不跑 --select：它会用 UIA 改掉目标应用的选区，与"不改选区"的边界冲突，需老板点头
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--hwnd') hwndArg = Number(argv[i + 1]);
  if (argv[i] === '--select') selectN = Number(argv[i + 1]);
  if (argv[i] === '--own-pid') ownPid = Number(argv[i + 1]);
}

CoInitializeEx(null, 2); // STA；RPC_E_CHANGED_MODE 也无碍

const uiaSlot = outPtr();
const hrCreate = CoCreateInstance(guid(CLSID_CUIAutomation), null, 1, guid(IID_IUIAutomation), uiaSlot);
if (hrCreate !== 0) die('CoCreateInstance(IUIAutomation)', null, hrCreate);
const uia = koffi.decode(uiaSlot, 'void *');

const hwnd = hwndArg || addrOf(GetForegroundWindow());
if (!hwnd) die('GetForegroundWindow', null, null);

const elSlot = outPtr();
const hrEl = slotCall(uia, 6, 'long ElementFromHandle(void *self, void *hwnd, void *out)', hwnd, elSlot);
if (hrEl !== 0) die('ElementFromHandle', 6, hrEl);
const win = koffi.decode(elSlot, 'void *');

function tryPattern(el) {
  const p = outPtr();
  const hr = slotCall(el, 16, 'long GetCurrentPattern(void *self, int id, void *out)', UIA_TextPatternId, p);
  const pat = hr === 0 ? koffi.decode(p, 'void *') : null;
  return { hr, pat };
}

/* 从 TextPattern 读"第一个非空选区"：文本 + 矩形 */
function readFromPattern(pat) {
  const arrSlot = outPtr();
  const hrSel = slotCall(pat, 5, 'long GetSelection(void *self, void *out)', arrSlot);
  if (hrSel !== 0) return { hr: hrSel, step: 'GetSelection', slot: 5 };
  const arr = koffi.decode(arrSlot, 'void *');
  if (!arr) return { hr: 0, step: 'no-array', slot: 5 };
  const lenSlot = koffi.alloc('int', 1);
  const hrLen = slotCall(arr, 3, 'long get_Length(void *self, void *out)', lenSlot);
  if (hrLen !== 0) return { hr: hrLen, step: 'get_Length', slot: 3 };
  const n = koffi.decode(lenSlot, 'int');
  if (n < 1) return { hr: 0, step: 'empty', slot: 3 };
  if (process.env.PS_RANGES) {
    for (let ri = 0; ri < n && ri < 6; ri++) {
      const rs = outPtr();
      if (slotCall(arr, 4, 'long GetElement(void *self, int idx, void *out)', ri, rs) !== 0) { trace('range ' + ri + ' 取不到'); continue; }
      const rg = koffi.decode(rs, 'void *');
      const bs = outPtr();
      const hrT = slotCall(rg, 12, 'long GetText(void *self, int maxLen, void *out)', -1, bs);
      let tx = '';
      const bp = hrT === 0 ? koffi.decode(bs, 'void *') : null;
      if (bp) { try { const L = SysStringLen(bp); tx = String.fromCharCode.apply(null, Array.prototype.slice.call(koffi.decode(bp, 'uint16', L))); } catch (e) { tx = '?'; } try { SysFreeString(bp); } catch (e) {} }
      const bs2 = outPtr();
      const hrR = slotCall(rg, 10, 'long GetBoundingRectangles(void *self, void *out)', bs2);
      trace('range ' + ri + ' textLen=' + tx.length + ' text=' + JSON.stringify(tx.slice(0, 30)) + ' rectHr=' + hrR);
    }
  }
  const rangeSlot = outPtr();
  const hrEl2 = slotCall(arr, 4, 'long GetElement(void *self, int idx, void *out)', 0, rangeSlot);
  if (hrEl2 !== 0) return { hr: hrEl2, step: 'GetElement', slot: 4 };
  const range = koffi.decode(rangeSlot, 'void *');

  const bstrSlot = outPtr();
  const hrText = slotCall(range, 12, 'long GetText(void *self, int maxLen, void *out)', -1, bstrSlot);
  if (hrText !== 0) return { hr: hrText, step: 'GetText', slot: 12 };
  const bstr = koffi.decode(bstrSlot, 'void *');
  let text = '';
  if (bstr) {
    try {
      const len = SysStringLen(bstr);
      const units = koffi.decode(bstr, 'uint16', len);
      text = String.fromCharCode.apply(null, Array.prototype.slice.call(units));
    } catch (e) { text = ''; }
    try { SysFreeString(bstr); } catch (e) {}
  }

  let rect = null;
  const rectSlot = outPtr();
  const hrRect = slotCall(range, 10, 'long GetBoundingRectangles(void *self, void *out)', rectSlot);
  if (hrRect === 0) {
    const sa = koffi.decode(rectSlot, 'void *');
    if (sa) {
      const dv = new DataView(koffi.view(sa, 32));
      const cnt = dv.getUint32(24, true);
      const pv = Number(dv.getBigUint64(16, true));
      if (cnt >= 4 && pv) {
        const db = new DataView(koffi.view(BigInt(pv), cnt * 8));
        const l = db.getFloat64(0, true), tp = db.getFloat64(8, true);
        const w = db.getFloat64(16, true), h = db.getFloat64(24, true);
        rect = { left: Math.round(l), top: Math.round(tp), right: Math.round(l + w), bottom: Math.round(tp + h) };
      }
    }
  }
  return { hr: 0, text, rect, ranges: n };
}

function finish(text, rect, extra) {
  console.log(JSON.stringify(Object.assign({
    text: text || '',
    rect: rect || null,
    ms: Date.now() - t0,
    hwnd,
    route: 'uia',
    len: (text || '').length
  }, extra || {})));
  process.exit(0);
}

/* 1) 窗口自己就是文本元素（夹具里的 RichEdit 就是这种） */
let r = tryPattern(win);
trace('tryPattern(win) hr=' + r.hr + ' pat=' + (r.pat ? 'ok' : 'null'));
if (r.hr === 0 && r.pat) {
  const got = readFromPattern(r.pat);
  trace('read from window pattern: ' + JSON.stringify(got).slice(0, 120));
  if (got.text && got.text.trim().length >= 2) finish(got.text, got.rect, { level: 0 });
}

/* 2) 子树里找（BFS，逐层 Children；Descendants 一次拉太多会崩）*/
const condSlot = outPtr();
const hrCond = slotCall(uia, 17, 'long CreateTrueCondition(void *self, void *out)', condSlot);
const cond = hrCond === 0 ? koffi.decode(condSlot, 'void *') : null;

function childrenOf(el) {
  const res = [];
  if (!cond) return res;
  const arrSlot = outPtr();
  const hr = slotCall(el, 6, 'long FindAll(void *self, int scope, void *cond, void *out)', 2, cond, arrSlot);
  if (hr !== 0) return res;
  const arr = koffi.decode(arrSlot, 'void *');
  if (!arr) return res;
  const lenSlot = koffi.alloc('int', 1);
  if (slotCall(arr, 3, 'long get_Length(void *self, void *out)', lenSlot) !== 0) return res;
  const n = koffi.decode(lenSlot, 'int');
  for (let i = 0; i < n; i++) {
    const one = outPtr();
    if (slotCall(arr, 4, 'long GetElement(void *self, int idx, void *out)', i, one) !== 0) continue;
    const child = koffi.decode(one, 'void *');
    if (child) res.push(child);
  }
  return res;
}

/* FindAll 主路径（Descendants）；条件对象槽位修好后它才是"全量"的：msedge 128 节点 / 11 带 TP */
let findAllStats = null;
if (cond) {
  const allSlot = outPtr();
  const hrAll = slotCall(win, 6, 'long FindAll(void *self, int scope, void *cond, void *out)', 4, cond, allSlot);
  trace('FindAll(Descendants) hr=' + hrAll);
  if (hrAll === 0) {
    const arr = koffi.decode(allSlot, 'void *');
    const lenSlot2 = koffi.alloc('int', 1);
    if (arr && slotCall(arr, 3, 'long get_Length(void *self, void *out)', lenSlot2) === 0) {
      const n = koffi.decode(lenSlot2, 'int');
      trace('Descendants 节点数=' + n);
      let tpFound2 = 0;
      const cap = Math.min(n, Number(process.env.PS_MAX || 5000));
      for (let i = 0; i < cap; i++) {
        const one = outPtr();
        if (slotCall(arr, 4, 'long GetElement(void *self, int idx, void *out)', i, one) !== 0) continue;
        const el = koffi.decode(one, 'void *');
        const t = tryPattern(el);
        if (t.hr !== 0 || !t.pat) continue;
        tpFound2++;
        const got = readFromPattern(t.pat);
        if (got.text && got.text.trim().length >= 2) finish(got.text, got.rect, { level: 2, index: i, nodesSeen: n, tpFound: tpFound2 });
      }
      findAllStats = { nodes: n, tp: tpFound2, ranges: 0 };
      trace('Descendants 里带 TextPattern=' + tpFound2);
    }
  }
}

if (findAllStats) {
  console.log(JSON.stringify({ text: '', rect: null, ms: Date.now() - t0, hwnd, route: 'uia', len: 0, nodesSeen: findAllStats.nodes, tpFound: findAllStats.tp, ranges: findAllStats.ranges, via: 'findall' }));
  process.exit(0);
}

const MAX_NODES = Number(process.env.PS_MAX || 400);
const queue = [{ el: win, level: 0 }];
let seen = 0;
let tpFound = 0;
let rangesSeen = 0;
while (queue.length && seen < MAX_NODES) {
  const cur = queue.shift();
  seen++;
  const t = tryPattern(cur.el);
  if (selectN > 0 && t.hr === 0 && t.pat) {
    /* 边界：只许改我们自己的选区（第三方应用一律拒绝） */
    const pidBuf = koffi.alloc('uint32', 1);
    GetWindowThreadProcessId(BigInt(hwnd), pidBuf);
    const targetPid = koffi.decode(pidBuf, 'uint32');
    const allowed = targetPid === ownPid || targetPid === process.pid;
    trace('--select 目标 pid=' + targetPid + ' ownPid=' + ownPid);
    if (!allowed) {
      console.log(JSON.stringify({ error: 'select-refused', why: 'target pid ' + targetPid + ' is not ours; refusing to change a third-party selection', hwnd, pid: targetPid }));
      process.exit(4);
    }
    /* 只做 DocumentRange + Select（槽 4 / 16）——MoveEndpoint* 那两个槽位一调就崩，不用 */
    const docSlot = outPtr();
    const hrDoc = slotCall(t.pat, 7, 'long get_DocumentRange(void *self, void *out)', docSlot);
    if (hrDoc === 0) {
      const doc = koffi.decode(docSlot, 'void *');
      const tSlot = outPtr();
      slotCall(doc, 12, 'long GetText(void *self, int maxLen, void *out)', -1, tSlot);
      const bp2 = koffi.decode(tSlot, 'void *');
      let docTextLen = 0;
      if (bp2) { try { docTextLen = SysStringLen(bp2); } catch (e) {} try { SysFreeString(bp2); } catch (e) {} }
      trace('docTextLen=' + docTextLen);
      const sh = outPtr();
      slotCall(t.pat, 5, 'long GetSelection(void *self, void *out)', sh);
      trace('Select 前 ranges 数组=' + (koffi.decode(sh, 'void *') ? 'ok' : 'null'));
      const hrSel2 = slotCall(doc, 16, 'long Select(void *self)');
      trace('DocumentRange+Select hr=' + hrSel2);
    } else {
      trace('get_DocumentRange hr=' + hrDoc);
    }
  }
  if (t.hr === 0 && t.pat) {
    tpFound++;
    const got = readFromPattern(t.pat);
    if (got.ranges) rangesSeen += got.ranges;
    if (got.text && got.text.trim().length >= 2) finish(got.text, got.rect, { level: cur.level, nodesSeen: seen, tpFound });
  }
  if (cur.level < (Number(process.env.PS_DEPTH) || 12)) {
    for (const c of childrenOf(cur.el)) queue.push({ el: c, level: cur.level + 1 });
  }
}
trace('bfs 结束：seen=' + seen);

console.log(JSON.stringify({ text: '', rect: null, ms: Date.now() - t0, hwnd, route: 'uia', len: 0, nodesSeen: seen, tpFound, ranges: rangesSeen }));
process.exit(0);
