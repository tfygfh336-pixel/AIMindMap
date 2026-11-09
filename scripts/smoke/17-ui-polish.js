/* ============================================================
 * scripts/smoke/17-ui-polish.js —— 体验四项（2026-09-29 用户反馈）
 * ------------------------------------------------------------
 *   ① 节点标题里的行内 Markdown（`**加粗**`）应**渲染成粗体**，且**绝不写回数据**；
 *   ② 折叠默认：打开项目**只展开根**（数据说前两层展开也得收起）—— "视图归一、不写数据"；
 *   ③ 展开/收起按钮要大（原来 jsMind 默认 11×11px，按不准）；
 *   ④ 文件预览（PDF/md）铺满大画布，且 PDF 带 `#zoom=page-width`。
 * 每条都附一条**截图落盘**（$TEMP），便于人眼复核视觉类改动 —— 视觉缺陷靠断言只能挡一半。
 * ⚠️ 本文件里的注释不要写成 `// ①` 这种**行内标记形态**：G9 会把它当成判定条数去数。
 * ============================================================ */

/* ============================================================
 * 【夹具化 2026-11-22，`T-092`】本域原来**一条夹具都没有**：它验的是"前一个域留下的那个真实项目"
 * （`SMOKE_ONLY=17` 里就是 `comnet`，5429 节点）。两条红的成因都落在**数据前提**上，不在判据上，
 * 也不在渲染层上 —— 诊断（`T-092` 已记账，本批没有重新论证，只把它变成可复跑的读数）：
 *
 *   · ① 的 `DOM 粗体=0`：带 `**` 的 19 个节点是**模型**里的节点，而"打开项目只展开根"把深层的
 *     它们**挡在 DOM 之外** ⇒ `document.querySelectorAll('jmnode')` 根本数不到。
 *     同一条报文的另一半（`探针渲染="<strong>粗体标题</strong>与普通字" 视口内=true`）就是
 *     "渲染函数是好的"的**直接证据**。⇒ 夹具里放一个**顶层**节点，标题自带 `**粗体标题**`：
 *     打开项目它就挂在 DOM 上，"DOM 里真能数到 `<strong>`"在构造上成立。
 *
 *   · ② 的 `可见 L1/L2/L3/L4=false/false/false/false`：`visible()` 有**四条**失败分支
 *     （元素不在 / rect 0×0 / 视口外 / 被盖住），旧报文只说 `false` ⇒ **还不能定案**。
 *     本批先做"让报文能自证"：四条分支各给一个**可读标识**（`no-el` / `zero-rect` /
 *     `offscreen` / `covered`，`covered` 还会点名**盖住它的那个元素**），见 `VIS_WHY_JS`。
 *     判据本体一个字节都没放宽：`visible()` 仍回 `true` / `false` / `null`（只有 `no-el` 是 `null`），
 *     标识只是**同一份读数**的第二种说法，**不是第二份判据**。
 *     ⇒ 夹具做成 **4 层**：`root → p1 → p2 → p3 → p4`，打开（只展开根）后**只有 p1 该可见**，
 *     正好对上 `true/false/false/false`；目标节点小树（5 个节点 ≪ 视口裁剪阈值）⇒ 布局与几何可控。
 *
 * 三条口径（照 `10-assoc.js` / `31-sel-outline.js` / `34-user-paths.js` / `37-*.js`）：
 *   ① 5 个节点 ≪ `renderer/viewport-cull.js` 的 `MIN_NODES=800` ⇒ 视口裁剪**一律不介入**
 *      （元素全挂、几何全真 —— ② 才有"`display:none` 的 0×0"与"可见"这种干净的对照）；
 *   ② 夹具写进冒烟沙箱（`AI_MINDMAP_PROJECTS_DIR`，`main.js` 在 `--smoke` 下注入）；
 *      缺失或指向真 `projects/` ⇒ **抛**（宁可红，也不许把测试数据写进真实数据）；
 *   ③ 文件类夹具（④ 要的那份 PDF）走 `main.js:308-309` 明说的那条路：写进**沙箱项目目录**的
 *      `assets/`；做法与 `20-preview-buttons.js` 的 `MINIMAL_PDF` 同一份（不必是真的能读的 PDF，
 *      ④ 判的是 `<embed>` 的**框与 src**，不判像素）。
 *
 * 夹具项目 `zz-smoke-17-ui-polish`（5 个节点，深度 4）：
 *   root
 *   └─ p1  `**粗体标题**与普通字`   ← ① 的 DOM 证据（顶层 ⇒ 打开即在 DOM 里）；② 的 L1
 *       └─ p2  第二层              ← ② 的 L2（打开后必须不可见）
 *           └─ p3  `**第三层**加粗`  ← ② 的 L3；也是 ① 的"模型里有 `**` 但没挂 DOM"那半个读数
 *               └─ p4  第四层（带附件） ← ② 的 L4；④ 的 PDF 附件就挂在它身上
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

// 冒烟共用工具（收尾纪律与用法见 scripts/smoke-assertions.js 顶部）：本域第 ④ 条会打开文件预览，
// 收尾必须关掉（跨域存活会盖住后面域的命中测试）
const mm = require('../smoke-assertions.js');
// 写盘唯一出口（夹具 JSON 也只从这一个出口落盘，避免第二份原子写）
const { writeFileAtomic } = require('../../src/data-store.js');
// 等**两个真帧**：离屏窗口的 rAF 被节流到 ~0.5fps（见 `scripts/smoke/_wait.js` 头注）；
// 折叠默认那条断言要在"视口真的落定"之后才量可见性，否则量到的是重排中间态
const WAIT = require('./_wait.js');

const settle = 'new Promise(function (r) { setTimeout(r, 260); })';
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t && typeof t.unref === 'function') t.unref(); });

/** 沙箱项目 JSON 的**盘上原文**（第 ② 条要判"打开项目不写数据"，只能对着原文比 —— 命令回显是第二份表述）
 *  `AI_MINDMAP_PROJECTS_DIR` 由 main.js 在 --smoke 下指向临时副本；取不到就抛（采不到真值 ⇒ 红） */
function readRaw(name) {
  const dir = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!dir) throw new Error('没有 AI_MINDMAP_PROJECTS_DIR（不是 --smoke 路径？）⇒ 取不到盘上真值');
  return fs.readFileSync(path.join(dir, name, name + '.json'), 'utf8');
}
/** 盘上某节点的展开态：**连键一起**（缺键 = 展开 ⇒ 只查值会把缺键读成"折叠" ✗） */
function expansionOf(name, id) {
  const proj = JSON.parse(readRaw(name));
  let hit = null;
  (function walk(n) {
    if (!n || hit) return;
    if (n.id === id) { hit = n; return; }
    (n.children || []).forEach(walk);
  })(proj && proj.data);
  if (!hit) return { found: false };
  return { found: true, hasKey: Object.prototype.hasOwnProperty.call(hit, 'expanded'), value: hit.expanded };
}

/** 截图落盘（headless 下 capturePage 仍出有效帧，见 14-headless-window.js） */
async function shot(ctx, win, name) {
  try {
    const img = await win.webContents.capturePage();
    const file = path.join(os.tmpdir(), 'mm-ui-' + name + '.png');
    writeFileAtomic(file, img.toPNG());
    return file;
  } catch (e) { return '（截图失败：' + (e && e.message) + '）'; }
}

/* ================= 夹具（沙箱项目；收尾删干净） ================= */
const FIXTURE = 'zz-smoke-17-ui-polish';

/** 夹具里的全部 id（`ensureOpen` 的形态闸门按它逐个核"模型里有、且该挂的挂了"） */
const FIXTURE_IDS = ['root', 'p1', 'p2', 'p3', 'p4'];
/** ① 的那一个顶层节点（标题里带行内 Markdown；`shot1` 按 `<strong>粗体标题</strong>` 认它） */
const BOLD_ID = 'p1';
/** ④ 的 PDF 附件（相对项目目录；与 `20-preview-buttons.js` 同一个相对路径习惯） */
const PDF_REL = 'assets/probe.pdf';

/** 一份"够被认成 PDF"的最小文件（同 `20-preview-buttons.js`：PDFium 容错，能打开就够我们验框与 src） */
const MINIMAL_PDF = [
  '%PDF-1.4',
  '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
  '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj',
  'trailer<</Root 1 0 R>>',
  '%%EOF', ''
].join('\n');

/** 夹具树（`zz-` 前缀 = 冒烟夹具的约定；改结构之前先读文件头那段推导 ——
 *  改一个 id / 加一个顶层主题，都会让 ② 的 `可见 L1/L2/L3/L4` 与 `visCount<=2` 一起变）。 */
function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '体验四项夹具', expanded: true,
      children: [
        {
          id: 'p1', topic: '**粗体标题**与普通字', expanded: true,
          children: [
            {
              id: 'p2', topic: '第二层', expanded: true,
              children: [
                {
                  id: 'p3', topic: '**第三层**加粗', expanded: true,
                  children: [
                    {
                      id: 'p4', topic: '第四层（带附件）', expanded: false,
                      files: [{ file: PDF_REL, caption: '探针 PDF（④ 的文件预览输入）' }]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    }
  };
}

/** 冒烟沙箱根：**只认** `main.js` 在 `--smoke` 下注入的 `AI_MINDMAP_PROJECTS_DIR`。
 *  缺失 / 空 / 指向真 `projects/` ⇒ 抛（宁可红，也不许悄悄写进真实数据）。 */
function sandboxRoot() {
  const raw = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!raw || !String(raw).trim()) {
    throw new Error('没有 AI_MINDMAP_PROJECTS_DIR（不在 --smoke 沙箱路径里？）⇒ 拒绝落夹具项目');
  }
  const root = path.resolve(String(raw));
  const real = path.resolve(__dirname, '..', '..', 'projects');
  if (root === real) throw new Error('AI_MINDMAP_PROJECTS_DIR 指向真实项目根（' + root + '）⇒ 拒绝写夹具项目');
  return root;
}

/** 写夹具（幂等：先删后写 ⇒ 每次都是同一份字节）。**两份文件都走唯一出口 `writeFileAtomic`**
 *  （受管出口：文本与 Buffer 都收 —— 上游 2026-11-22 同步本文件进主仓时把 PDF 那一行也改成它了，
 *  本批照办：夹具里的**文件类**附件与数据文件一视同仁，不再有第二条裸写盘路径）。 */
function writeFixture() {
  const dir = path.join(sandboxRoot(), FIXTURE);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  writeFileAtomic(path.join(dir, 'assets', 'probe.pdf'), MINIMAL_PDF);   // 受管出口（文本与 Buffer 都收）
  writeFileAtomic(path.join(dir, FIXTURE + '.json'), JSON.stringify(fixtureData(), null, 2) + '\n');
  return path.join(dir, FIXTURE + '.json');
}

/** 删夹具并核 `gone`（收尾用；不抛 —— 环境缺失时返回 false，由断言把话说出来） */
function removeFixture() {
  try {
    fs.rmSync(path.join(sandboxRoot(), FIXTURE), { recursive: true, force: true });
    return !fs.existsSync(path.join(sandboxRoot(), FIXTURE));
  } catch (e) {
    return false;
  }
}

/** 进来时开着哪个项目（只在**出口交还**时用；本条判据一个字节都不读它）。 */
let ENTRY_PROJECT = '';

/** 当前打开的项目名（**一处实现**：`ensureOpen` 与 `handBack` 都读它，别各写一份表达式） */
const CUR_PROJECT_JS = '(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()';

/** 形态闸门（**模型**那一半）：当前打开的就是夹具，且 5 个 id 在 `jm.mind.nodes` 里都在。
 *  为什么不能只看项目名：`renderMind` 是异步的（读盘 → 重建树），名字换了树还没换的那一拍
 *  读到的是上一个项目的节点 ⇒ 断言会以"找不到节点"那种错形状红掉，把"没打开"误读成"没这能力"。
 *  ⚠️ 这里**不判可见性**：可见性正是 ② 的判据，闸门先判了就变成"自己验自己"。 */
const FIXTURE_MODEL_JS = `(function () {
  var s = window.MMApp.getState();
  var jm = s && s.jm;
  var ids = ${JSON.stringify(FIXTURE_IDS)};
  var name = (s && s.project && s.project.name) || '';
  if (!jm) return { ok: false, project: name, missing: ids, mounted: false, text: '没有 jm（项目还没打开）' };
  var missing = ids.filter(function (id) { return !jm.get_node(id); });
  return { ok: name === ${JSON.stringify(FIXTURE)} && !missing.length, project: name, missing: missing,
    text: '项目=' + name + ' 缺节点=' + JSON.stringify(missing) };
})()`;

/** 形态闸门（**挂载**那一半，只有 ① 用）：顶层那个带 `**` 的节点**在 DOM 里且有真尺寸**。
 *  这是 ① 的前提（"DOM 里真能数到 `<strong>`"），**不是** ① 的判据 ——
 *  判据仍只认 `innerHTML` 里有没有 `<strong>粗体标题</strong>`（见断言 ① 的 `ok:`，逐字未改）。
 *  ⚠️ 故意不在这里查 `<strong>`：那会把 ① 变成"自己验自己"。
 *  ⚠️ 闸门只判"挂上了且有真尺寸"：`inView` **只进读数、不进闸门** —— ① 随后自己就会
 *  `resetView()`（= `centerOnRoot`）把视图摆正，视口位置不是 ① 的前提；把它塞进闸门只会
 *  把"视口偏了"变成 THREW，反而看不到 ① 的真实读数。 */
const FIXTURE_MOUNT_JS = `(function () {
  var s = window.MMApp.getState();
  var jm = s && s.jm;
  if (!jm) return { ok: false, mounted: false, rect: null, text: '没有 jm（项目还没打开）' };
  var el = document.querySelector('jmnode[nodeid="${BOLD_ID}"]');
  var b = el ? el.getBoundingClientRect() : null;
  var mounted = !!(b && b.width > 4 && b.height > 4);
  var rect = b ? [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)] : null;
  var inView = mounted ? (b.left < window.innerWidth && b.top < window.innerHeight
    && b.left + b.width > 0 && b.top + b.height > 0) : false;
  return { ok: mounted, mounted: mounted, inView: inView, rect: rect,
    text: '顶层加粗节点 ${BOLD_ID} 在 DOM=' + mounted + ' 视口内=' + inView + ' rect=' + JSON.stringify(rect) };
})()`;

/** 确认"当前打开的就是夹具、而且要用的画面真的就绪"；不是就打开它。
 *  · **沙箱里还没有这份夹具 ⇒ 先写**（有就不重写 —— 重写会抹掉前面断言留下的状态）；
 *  · `opts.reopen`：② 要验的正是"**打开项目**那一刻做的视图归一"，夹具已经被 ① 打开过 ⇒ 必须重开一次；
 *  · 顺便记下"离开的是哪个项目"⇒ 出口交还它（见 `handBack`）；
 *  · `opts.need`：`'mount'`（① 要顶层带 `**` 的节点挂在 DOM 上）/ `'pdf'`（④ 要夹具里那份 PDF 附件）
 *    额外的形态闸门；`'model'`（默认）只核模型；
 *  · 打不开 / 形态不对 ⇒ **响亮抛**（`main.js` 会记成 `THREW: …`）：不许让断言以"找不到节点"
 *    那种错形状红掉 —— 那会把"夹具没摆好"误读成"产品没这个能力"。 */
async function ensureOpen(ctx, opts) {
  const o = opts || {};
  const need = o.need || 'model';
  const root = sandboxRoot();   // 缺环境变量 / 指向真 projects/ ⇒ 这里抛（写夹具之前就把闸门立住）
  const jsonFile = path.join(root, FIXTURE, FIXTURE + '.json');
  const pdfFile = path.join(root, FIXTURE, 'assets', 'probe.pdf');
  if (!fs.existsSync(jsonFile) || !fs.existsSync(pdfFile)) writeFixture();
  const cur = String((await ctx.exec(CUR_PROJECT_JS)) || '').trim();
  if (o.reopen || cur !== FIXTURE) {
    if (!ENTRY_PROJECT) ENTRY_PROJECT = cur;
    /* 切项目要过一道 `confirmDiscardIfDirty`（`renderer/app-actions.js` 的 `openProject`）：
     * 上一域若在界面上留下未保存的改动，无头跑里**没人回答那个模态** ⇒ 整轮挂住
     * （`02-detail-media.js` / `33-*.js` / `34-user-paths.js` 都踩过同一处，做法都是"显式装一个打桩答案"）。
     * 这里只为**打开夹具**这一拍装桩、装完立刻复位（`window.confirm` 与 `setConfirmStub` 都复位）。 */
    await ctx.exec(
      '(function () {'
      + ' window.__origConfirm17 = window.confirm;'
      + ' window.confirm = function () { return true; };'          // 沙箱里"放弃改动"是安全的
      + ' if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(null);'
      + ' return 1; })()'
    );
    let opened = false;
    try {
      opened = (await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')')) === true;
    } finally {
      await ctx.exec(
        '(function () {'
        + ' window.confirm = window.__origConfirm17; delete window.__origConfirm17;'
        + ' if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(null);'   // 复位成本体
        + ' return 1; })()'
      );
    }
    for (let i = 0; i < 40; i++) {
      if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === FIXTURE) break;
      await sleep(100);
    }
    if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() !== FIXTURE) {
      throw new Error('夹具项目打不开：openProject(' + FIXTURE + ') 返回 ' + opened
        + '，4s 后当前项目仍不是它 ⇒ 采不到要验的画面，判红（不静默跳过）');
    }
  }
  /* 形态闸门：模型 → （① 还要）挂载；轮询到成立为止（`renderMind` 是异步的） */
  let last = null;
  for (let i = 0; i < 30; i++) {
    last = await readPageState(ctx, FIXTURE_MODEL_JS);
    if (last && last.ok) {
      if (need === 'mount') {
        const m = await readPageState(ctx, FIXTURE_MOUNT_JS);
        last = m;
        if (!(m && m.ok)) { await sleep(100); continue; }
      }
      await WAIT.frames(ctx, { delayMs: 60 });   // 重排落地（≥2 真帧）后才把画面交给断言
      return { opened: cur !== FIXTURE, current: FIXTURE, text: last.text };
    }
    await sleep(100);
  }
  throw new Error('夹具画面摆不出来（' + FIXTURE + '，need=' + need + '）：' + ((last && last.text) || '读数拿不到')
    + ' ⇒ 本条的前提不成立，判红（不静默跳过；先查夹具结构 / 打开后是否被折叠/裁剪）');
}

/** 取一次页面读数（`ctx.exec` 原生就把返回的**对象**带回来，本函数只负责"抛错也变成一条读数"）——
 *  为什么不让异常直接冒出去：形态闸门要**轮询**，某一拍页面正在重建时抛错属于"还没就绪"，不是"产品坏了"；
 *  真就绪不了交给闸门末端的 `throw`（那里会把最后一条读数一起打出来）。 */
async function readPageState(ctx, js) {
  try { return await ctx.exec(js); } catch (e) { return { ok: false, text: '取读数抛错：' + ((e && e.message) || e) }; }
}

/** 沙箱里有没有这个项目（交还目标必须**盘上真实存在**，否则 openProject 只会静默失败） */
function inSandbox(name) {
  try {
    if (!name) return false;
    return fs.existsSync(path.join(sandboxRoot(), name, name + '.json'));
  } catch (e) { return false; }
}

/** 出口：把界面**交还**给一个盘上真实存在的项目（优先进来时那个，其次 `comnet`）。
 * 为什么需要（不是洁癖，是**跨域污染**）：本域自己开了一个项目、又把它**删掉**了 ⇒ 若就这么收尾，
 * 下游域看到的是一个盘上已不存在的项目（它们也会读 `getState().project.name` 再真调
 * `app.related(<name>, id)` 之类的 IPC ⇒ 拿不到数据而被自己的判据判红）。那是**我们**造成的。
 * 两处细节（照 `31-sel-outline.js` / `34-user-paths.js` / `37-*.js` 的先例）：
 *   ① 脏状态下切项目会走守卫 `confirmDiscardIfDirty`（同步确认框）⇒ 无头跑里没人回答会**卡死**
 *      ⇒ 先 `MMApp.setConfirmStub(()=>true)`（自动化唯一的打桩口），用完**复位**；
 *   ② 目标项目盘上不存在 ⇒ 不切、如实打印。
 * 判"交还成功"读的是**界面真换过去了**（轮询当前项目名），不是 `openProject` 的返回值自证 ✓ */
async function handBack(ctx) {
  const target = [ENTRY_PROJECT, 'comnet'].filter(inSandbox)[0] || '';
  if (!target) return { ok: false, text: '未交还（沙箱里既没有进来时那个项目，也没有 comnet）' };
  try {
    await ctx.exec('(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(function () { return true; }); return 1; })()');
    const ret = (await ctx.exec('window.MMApp.openProject(' + JSON.stringify(target) + ')')) === true;
    for (let i = 0; i < 60; i++) {
      if (String((await ctx.exec(CUR_PROJECT_JS)) || '').trim() === target) {
        return { ok: true, text: target + '（已交还）' };
      }
      await sleep(100);
    }
    return { ok: false, text: target + '（**交还失败**：openProject 返回 ' + ret + '，6s 后当前项目仍不是它）' };
  } catch (e) {
    return { ok: false, text: target + '（**交还抛错**：' + ((e && e.message) || e) + '）' };
  } finally {
    try {
      await ctx.exec('(function () { if (window.MMApp && window.MMApp.setConfirmStub) window.MMApp.setConfirmStub(null); return 1; })()');
    } catch (e) { /* 复位失败不掩盖上面那条结论 */ }
  }
}

/* ================= ② 的可见性判据：**四条失败分支各给一个可读标识** =================
 * 旧形状只有 `true` / `false` / `null` 三种回答，报文里四条失败分支**长得一模一样**（都是一个 `false`）⇒
 * 读报文的人（和 AI）没法判断到底是"被折叠了"、"被摆到视口外"、还是"被浮层盖住"。`T-092` 把
 * "先让报文能自证"列为修法之一：本函数就是那一条 —— **判据本体一个字节都没放宽**。
 *
 * 四个标识（各对应代码里那条分支，顺序与代码一致）：
 *   · `no-el`     —— 元素根本不在面板 DOM 里（被折叠/被视口裁剪摘掉）⇒ 旧 `visible()` 回 `null`
 *   · `zero-rect` —— 元素在，但 `getBoundingClientRect()` 是 0×0（`display:none` 的形态）
 *   · `offscreen` —— 有真尺寸，但中心点落在视口外（`elementFromPoint` 会给 null 的那一档）
 *   · `covered`   —— 中心点在视口内，`elementFromPoint` 命中的**不是它自己/它的后代**（被浮层盖住）
 *                   ⇒ 这个标识**还会点名盖住它的那个元素**（`DIV.dialog-box` 这种），
 *                      那正是 `smoke-assertions.js:817-821` 记过的"模态跨域存活盖住画布"读数形态
 *   · `ok`        —— 命中它自己（判据通过）
 * ⚠️ 与 `visible()` 的对应关系必须**一处推导**：`ok → true` / `no-el → null` / 其余 → `false`
 *    （`visible()` 的三种返回值一个字都没改，② 的 `ok:` 因此可以逐字不动）。
 */
const VIS_WHY_JS = `function visWhyNode(id) {
  var jm = window.MMApp.getState().jm;
  var el = jm.view.e_panel.querySelector('jmnode[nodeid="' + id + '"]');
  if (!el) return { code: 'no-el', el: null, rect: null, text: '元素不在面板 DOM 里' };
  var b = el.getBoundingClientRect();
  var rect = [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
  if (!(b.width > 0 && b.height > 0)) {
    return { code: 'zero-rect', el: el, rect: rect, text: 'rect=' + rect[2] + 'x' + rect[3] };
  }
  var x = Math.round(b.left + b.width / 2), y = Math.round(b.top + b.height / 2);
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) {
    return { code: 'offscreen', el: el, rect: rect, x: x, y: y,
      text: '中心(' + x + ',' + y + ') 在视口 ' + window.innerWidth + 'x' + window.innerHeight + ' 外，rect=' + rect.join(',') };
  }
  var at = document.elementFromPoint(x, y);
  var hitSelf = !!(at && (at === el || el.contains(at) || (at.closest && at.closest('jmnode[nodeid]') === el)));
  if (!hitSelf) {
    return { code: 'covered', el: el, rect: rect, x: x, y: y, cover: visDescribeEl(at),
      text: '中心(' + x + ',' + y + ') 命中 ' + visDescribeEl(at) + '（不是它自己）' };
  }
  return { code: 'ok', el: el, rect: rect, x: x, y: y, cover: null,
    text: '中心(' + x + ',' + y + ') 命中的就是它自己，rect=' + rect.join(',') };
}
function visDescribeEl(el) {
  if (!el) return 'null（elementFromPoint 没给元素）';
  var t = String(el.tagName || '?').toLowerCase();
  if (el.id) t += '#' + el.id;
  var cls = (typeof el.className === 'string') ? el.className : '';
  if (cls.trim()) t += '.' + cls.trim().split(/\\s+/)[0];
  return t;
}`;

/* ================= ② 读数前的**前提卫生**：收掉"另一类"浮层 —— 悬浮详情框 =================
 * 为什么 `closeDialogs()` 不够（2026-11-22 真帧读数直接给的答案）：② 的红是
 *   `L1=covered[中心(551,389) 命中 span.fd-rs（不是它自己）]`
 * —— `span.fd-rs` 是**悬浮详情框的改大小把手**，它压在 L1 的位置上。而 `closeDialogs()`
 * 按它自己的口径只管"模态/浮层（`.overlay` 一族 + 命令面板 + 审计面板）"，
 * **明确写着浮动详情框不归它管**（`scripts/smoke-assertions.js:828-829`）⇒ 收掉的浮层=0 是对的，
 * 框还在。这类状态是**上一个域留下的**（域 01 点开了一个节点详情），属于跨域污染，不是产品缺陷。
 *
 * 口径三条（本批刻意如此）：
 *   ① 只用**产品既有的出口**：`MM.closeAllFloatDetail()`（app-detail.js:106/531 ——
 *      "关闭全部详情框"，含上锁的）。**不用** `MM.hideFloatDetail()`：那只关**未锁**的
 *      （`FD_LOCK.FOLLOW`），上锁的框会留下来继续盖住 —— 那会让这条前提变成"看运气"。
 *      也不自己造"逐个关"的接口：`fdBoxes` 是模块内部的数组，没有逐个关的公开出口
 *      （`MM.closeFdBox(box)` 要 box 对象，拿不到）。
 *   ② **两个独立读数**证明框真的走了：产品的 `MM.getFloatDetailState().boxes`（关前/关后）
 *      与 DOM 里 `.float-detail` 的个数（绕开产品自己记账的那一份）。
 *   ③ 判据不动：`visible()` 的四条分支语义**一个字都没改**（"被 UI 挡住也算不可见"这条
 *      正是它的价值）⇒ 若关掉框之后 L1 仍然 `covered`，报文会把**关框前/关框后**两个读数
 *      并排打出来，那才是"把手在框关闭后还留在页面上"的真缺陷形态（那时先上报，不在这里绕）。 */
const CLOSE_FLOAT_JS = `(function () {
  var MM = window.MM || {};
  var st = (MM.getFloatDetailState && MM.getFloatDetailState()) || null;
  var before = st ? (st.boxes | 0) : -1;
  var kinds = (st && st.kinds) ? st.kinds.slice(0) : [];
  var locks = (st && st.locks) ? st.locks.slice(0) : [];
  var api = '';
  if (typeof MM.closeAllFloatDetail === 'function') { MM.closeAllFloatDetail(); api = 'MM.closeAllFloatDetail'; }
  var st2 = (MM.getFloatDetailState && MM.getFloatDetailState()) || null;
  var after = st2 ? (st2.boxes | 0) : -1;
  var domLeft = document.querySelectorAll('.float-detail').length;
  var handles = document.querySelectorAll('.float-detail .fd-rs').length;
  return { before: before, after: after, kinds: kinds, locks: locks, api: api,
           domLeft: domLeft, handles: handles,
           text: '关前=' + before + '(kind=' + (kinds.join(',') || '-') + ' lock=' + (locks.join(',') || '-') + ')'
             + ' 出口=' + (api || '**没有可用的关闭出口**')
             + ' 关后=' + after + ' DOM.float-detail=' + domLeft + ' DOM.fd-rs=' + handles };
})()`;

/** 关框**之前**的 L1 分支读数（只取一条，用来在报文里并排证明"是那个框盖的"） */
const PROBE_L1_JS = `(function () {
  var jm = window.MMApp.getState().jm;
  ${VIS_WHY_JS}
  var w = visWhyNode('${BOLD_ID}');
  return { code: w.code, text: w.text };
})()`;

const assertions = [
  {
    name: '① 标题行内 Markdown：**加粗**渲染成 <strong>，数据里仍是原文（不写回 HTML）',
    run: async (ctx) => {
      /* 夹具化的理由见文件头：原来量 `comnet`，19 个带 `**` 的节点是**模型**、被"只展开根"挡在 DOM 外，
       * 于是 `DOM 粗体=0` 是数据前提红。夹具把那个探针节点搬到**顶层**（打开就在 DOM 里）。 */
      await ensureOpen(ctx, { need: 'mount' });
      await ctx.exec(settle);
      const r = await ctx.exec(`(function () {
        var jm = window.MMApp.getState().jm;
        var bold = 0, rawCount = 0, rawKept = 0, sampleId = '', sampleTopic = '', sampleHtml = '';
        Object.keys(jm.mind.nodes || {}).forEach(function (id) {
          var n = jm.mind.nodes[id];
          if (!n) return;
          if (/\\*\\*[^*]+\\*\\*/.test(n.topic || '')) {
            rawCount++;                                   // 数据模型里带字面 ** 的节点
            if (n.topic.indexOf('<strong>') < 0) rawKept++;
          }
        });
        document.querySelectorAll('jmnode').forEach(function (el) {
          if (/<strong>/.test(el.innerHTML)) {
            bold++;
            if (!sampleId) { sampleId = el.getAttribute('nodeid') || ''; sampleHtml = el.innerHTML.slice(0, 60); }
          }
        });
        var node = sampleId && jm.get_node(sampleId);
        sampleTopic = node ? node.topic : '';
        return { bold: bold, rawCount: rawCount, rawKept: rawKept, sampleId: sampleId, sampleTopic: sampleTopic, sampleHtml: sampleHtml };
      })()`);

      // **确定性**的那一帧：复位视图（打开后根居中 ⇒ 顶层节点必然在视口内）再按**内容**取元素。
      // 原来这里还要 `init zz-bold-probe` 自建一棵探针树（顺带验"用户自己编辑标题写 `**x**` 也会变粗"）；
      // 夹具化之后那个探针就是夹具的顶层节点 p1 —— 判据读的还是同一个 `shot1.html`，一个字没改。
      await ctx.exec('(function(){ try { window.MMApp.resetView && window.MMApp.resetView(); } catch (e) {} })()');
      // 关掉前序断言遗留的遮罩层：它们会盖住截图区域（实测"裁剪出来全白"就是被「编辑节点」弹窗盖住）
      await ctx.exec('Array.prototype.forEach.call(document.querySelectorAll(".overlay"), function (el) { el.style.display = "none"; })');
      await ctx.exec(settle);
      const shot1 = await ctx.exec(`(function () {
        // 按**内容**选元素：第一个 jmnode 是容器根（topic = 项目名），不是我要的加粗节点
        var el = Array.prototype.filter.call(document.querySelectorAll('jmnode'), function (x) {
          return /<strong>粗体标题<\\/strong>/.test(x.innerHTML);
        })[0];
        if (!el) return null;
        var b = el.getBoundingClientRect();
        var onScreen = b.width > 0 && b.x + b.width > 0 && b.y + b.height > 0
          && b.x < window.innerWidth && b.y < window.innerHeight;
        return { hasStrong: /<strong>/.test(el.innerHTML), html: el.innerHTML, onScreen: onScreen,
                 rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)],
                 crop: { x: Math.max(0, Math.round(b.x - 30)), y: Math.max(0, Math.round(b.y - 16)),
                         width: Math.round(b.width + 60), height: Math.round(b.height + 32) } };
      })()`);
      let file = '（无节点）';
      if (shot1 && shot1.onScreen) {
        try {
          // 用**整页**截图：隐藏窗口下 `capturePage(rect)` 裁出来是空白（实测 387 字节全白），
          // 整页则正常（见 14-headless-window.js）。节点矩形已在上面的 rect 里报出，便于按坐标核对。
          // 隐藏窗口的 capturePage **可能给旧帧**（实测拍到过上一个项目），故这张图只作参考、
          // 不作为判据；判定只认上面的 innerHTML（那才是"节点渲染成什么样"的直接证据）。
          // ⚠️ 不要在这里调 webContents.invalidate()：实测它会让隐藏窗口的 GPU 上下文崩掉
          // （GPU process exited unexpectedly: exit_code=3 → 卡到 SMOKE GUARD TIMEOUT）。
          await new Promise((r) => setTimeout(r, 220));
          const img = await ctx.win.webContents.capturePage();
          file = path.join(os.tmpdir(), 'mm-ui-1-bold.png');
          writeFileAtomic(file, img.toPNG());
        } catch (e) { file = '（截图失败：' + (e && e.message) + '）'; }
      } else { file = '（节点不在视口内，跳过截图）'; }

      return {
        ok: r.rawCount > 0 && r.bold > 0 && r.rawKept === r.rawCount && r.sampleTopic.indexOf('**') >= 0
          && shot1 && shot1.hasStrong === true && shot1.html.indexOf('<strong>粗体标题</strong>') >= 0,
        text: '夹具项目：带 ** 的节点=' + r.rawCount + '（未含 HTML=' + r.rawKept + '）· DOM 粗体=' + r.bold
          + ' · 例：' + JSON.stringify(r.sampleTopic.slice(0, 20)) + ' → ' + JSON.stringify(r.sampleHtml.slice(0, 40))
          + ' · 探针渲染=' + JSON.stringify(shot1 ? shot1.html.slice(0, 40) : null)
          + ' 视口内=' + (shot1 ? shot1.onScreen : null) + ' rect=' + JSON.stringify(shot1 ? shot1.rect : null)
          + ' · 参考截图（headless 下可能是旧帧，不作判据）' + file
      };
    }
  },

  {
    name: '② 折叠默认：打开项目**只展开根**（数据说前两层展开也得收起；可见性用 elementFromPoint 判，不用 getComputedStyle）',
    run: async (ctx) => {
      // **自带数据**：不依赖前序断言留在沙箱里的展开状态（实测读到过它们的残留，判据会假红）。
      // 夹具 4 层（root → p1 → p2 → p3 → p4），打开后**只该 p1 可见**，正好对上 true/false/false/false。
      // 盘上基线：**故意**让前两层展开（`expand-depth --depth 2` ⇒ p1/p2 = true，见集成 §45）。
      // 这正是"以数据为准"那条旧口径会照单全收的形态；新口径（折叠默认）要求打开项目时把它们收起来。
      await ensureOpen(ctx, { need: 'model' });   // 先把沙箱里的夹具摆好（下面会 force reopen）
      const norm = ctx.runCli(['expand-depth', FIXTURE, '--depth', '2']);
      const rawBefore = readRaw(FIXTURE);
      const diskP1Before = expansionOf(FIXTURE, 'p1');

      /* ⚠️ 这里必须**重开一次**：② 验的是"**打开项目**那一刻做的视图归一"，而夹具很可能已经被 ① 打开着
       * （`ensureOpen` 的常态路径是"已经开着就不动"）⇒ 不重开就根本没走到 `collapseBelowRoot`。 */
      await ensureOpen(ctx, { need: 'model', reopen: true });

      /* 读数前的**前提卫生**（不是判据）：把跨域存活的模态/浮层收掉。
       * 依据是 `scripts/smoke-assertions.js:817-821` 记过的那次事故：遗留的 `.dialog-box` 盖住画布 ⇒
       * 后面用 `elementFromPoint` 判可见性的域连锁红 11 条。② 与它们同一套判据 ⇒ 同一份卫生。
       * 收掉了几个、叫什么，**写进报文**（不静默）。 */
      const cleaned = await mm.closeDialogs(ctx);

      /* 【2026-11-22 补】再收**另一类**：悬浮详情框（`closeDialogs` 按自己的口径**明确不管**它，
       * 见 `smoke-assertions.js:828-829`）。真帧读数已经把这条前提点名了：
       *   `L1=covered[中心(551,389) 命中 span.fd-rs（不是它自己）]`
       * —— `span.fd-rs` 是**详情框的改大小把手**，压在那个位置上（框是上游域留下的，跨域污染）。
       * 收框**之前**先取一条 L1 读数，好在报文里并排证明"是这个框盖的"；
       * 收框只用产品既有出口 `MM.closeAllFloatDetail`（**不是**自己造接口，也不是只关未上锁的那种）。 */
      const preFloatL1 = (await ctx.exec(PROBE_L1_JS)) || { code: 'unknown', text: '取不到读数' };
      const floatBoxes = (await ctx.exec(CLOSE_FLOAT_JS))
        || { before: -1, after: -1, kinds: [], locks: [], api: '', domLeft: -1, handles: -1, text: '取不到读数' };
      await WAIT.frames(ctx, { delayMs: 120 });

      /* 一次读数 = 展开态 + 四层可见性（`visible()` 的三态原样保留）+ **每层的失败分支标识**。
       * `visible()` 与 `visWhyNode()` 是**同一份读数**的两种说法（映射见 `VIS_WHY_JS` 的注释），
       * 所以 ② 的 `ok:` 可以逐字不动。 */
      const MEASURE_JS = `(function () {
        var jm = window.MMApp.getState().jm;
        ${VIS_WHY_JS}
        var visible = function (id) {
          var w = visWhyNode(id);
          return w.code === 'ok' ? true : (w.code === 'no-el' ? null : false);
        };
        var visCount = 0, all = 0;
        Array.prototype.forEach.call(jm.view.e_panel.querySelectorAll('jmnode'), function (x) {
          all++;
          if (visible(x.getAttribute('nodeid'))) visCount++;
        });
        var exp = function (id) { var n = jm.get_node(id); return n ? n.expanded !== false : null; };
        var why = function (id) { var w = visWhyNode(id); return w.code + '[' + w.text + ']'; };
        return { p1: exp('p1'), p2: exp('p2'), p3: exp('p3'), root: exp('root'),
                 p1Visible: visible('p1'), p2Visible: visible('p2'),
                 p3Visible: visible('p3'), p4Visible: visible('p4'),
                 why1: why('p1'), why2: why('p2'), why3: why('p3'), why4: why('p4'),
                 code1: visWhyNode('p1').code,
                 visCount: visCount, all: all };
      })()`;
      const first = await ctx.exec(MEASURE_JS);
      let r = first;
      /* 若 L1 被判"视口外" ⇒ 用工程自带的**唯一一处**"把某个节点摆进视口"（`MM.centerOnNode`）把它摆到
       * 面板正中再复测一次 —— 小树（5 个节点）本来就该整棵落在视口内，这一跳是给极端视口/残留平移兜底。
       * `always:true` = 无条件居中（纯 fdView 平移，**不写盘**，不动 `expanded`）。
       * 初读与复测**都写进报文**（'初读 … ⇒ 摆到中央后 …'），所以这一跳不会把"视口外"这件事藏起来。 */
      let recentred = null;
      if (first && first.code1 === 'offscreen') {
        recentred = await ctx.exec('(function () {'
          + ' try { return !!(window.MM && window.MM.centerOnNode && window.MM.centerOnNode("p1", { always: true })); }'
          + ' catch (e) { return "THREW:" + (e && e.message); } })()');
        await WAIT.frames(ctx, { delayMs: 200 });
        r = await ctx.exec(MEASURE_JS);
      }
      const shotFile = await shot(ctx, ctx.win, '2-collapse-default');
      // "**不写数据**"：打开项目前后，盘上那份必须**逐字节相同**（视图归一不是数据归一）
      const rawAfter = readRaw(FIXTURE);
      const diskP1After = expansionOf(FIXTURE, 'p1');
      return {
        ok: /改写/.test(String(norm))
          && r.root === true && r.p1 === false                       // 打开 ⇒ 只展开根（顶层主题被收起）
          && r.p1Visible === true                                    // 被收起的是它的子节点，不是它自己
          && r.p2Visible === false && r.p3Visible === false && r.p4Visible === false
          && r.visCount < r.all && r.visCount <= 2
          && rawAfter === rawBefore                                  // 视图归一**不写盘**
          && diskP1After.value === true && diskP1Before.value === true
          && diskP1After.hasKey === true,
        text: '规范化=' + JSON.stringify(String(norm).slice(0, 36))
          + ' · 打开后 根/顶层主题 p1=' + r.root + '/' + r.p1 + '（须 true/false = 只展开根）'
          + ' · 可见 L1/L2/L3/L4=' + [r.p1Visible, r.p2Visible, r.p3Visible, r.p4Visible].join('/')
          + '（须 true/false/false/false）· 命中测试可见 ' + r.visCount + '/' + r.all
          + ' · 失败分支点名（no-el=元素不在 DOM ｜ zero-rect=rect 0×0 ｜ offscreen=视口外 ｜ covered=被浮层盖住）'
          + ' L1=' + r.why1 + ' L2=' + r.why2 + ' L3=' + r.why3 + ' L4=' + r.why4
          + ' · 盘上未变=' + (rawAfter === rawBefore)
          + '（盘上 p1 仍 = ' + diskP1After.value + '，键在=' + diskP1After.hasKey + '）'
          + ' · 前置：收掉的浮层=' + cleaned.n
          + (cleaned.names.length ? '(' + cleaned.names.join(',') + ')' : '')
          + ' · 收掉的悬浮框=' + floatBoxes.before + '→' + floatBoxes.after + '（' + floatBoxes.text + '）'
          + (floatBoxes.after === 0 ? '' : ' ⇒ **关不掉**：框还在页面上（这条前提立不住，先报上游）')
          + ' · 关框前 L1=' + preFloatL1.code + '[' + preFloatL1.text + ']'
          + (recentred === null ? '' : ' · 关框后视口外兜底：L1=' + first.why1 + ' ⇒ `MM.centerOnNode(p1)` 摆到面板正中后复测'
          + '（平移发生=' + JSON.stringify(recentred) + '）')
          + ' · 截图（headless 可能旧帧，仅参考）' + shotFile
      };
    }
  },

  {
    name: '③ 展开/收起按钮够大（≥16px 圆钮，原来 jsMind 默认 11×11px）',
    run: async (ctx) => {
      await ensureOpen(ctx, { need: 'model' });   // 自己把项目摆好，不吃"前一个域打开的那个"
      const r = await ctx.exec(`(function () {
        var els = document.querySelectorAll('jmexpander');
        var out = [], shown = 0;
        els.forEach(function (el) {
          var cs = window.getComputedStyle(el);
          if (cs.display === 'none') return;
          shown++;
          if (out.length < 3) {
            var b = el.getBoundingClientRect();
            out.push({ w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10,
                       fs: cs.fontSize, radius: cs.borderRadius, color: cs.color, bg: cs.backgroundColor, text: el.textContent });
          }
        });
        return { total: els.length, shown: shown, samples: out };
      })()`);
      const s = r.samples[0] || { w: 0, h: 0, fs: '0', radius: '', color: '', bg: '', text: '' };
      const file = await shot(ctx, ctx.win, '3-expander');
      return {
        ok: r.shown > 0 && s.w >= 16 && s.h >= 16 && parseFloat(s.fs) >= 12,
        text: '可见按钮=' + r.shown + '/' + r.total + ' · 实测 ' + s.w + '×' + s.h + 'px 字号=' + s.fs
          + ' 圆角=' + s.radius + ' 文字=' + JSON.stringify(s.text) + ' · 截图 ' + file
      };
    }
  },

  {
    name: '④ 文件预览：大画布（≥60% 视口）+ PDF 铺满 + #zoom=page-width',
    run: async (ctx) => {
      /* 夹具化（2026-11-22）：原来这条靠"当前项目（comnet）里那个 pdf 附件"当输入 —— 那正是
       * `main.js:308-309` 点名的"文件类夹具"场景（`runCli` 只能写数据，PDF 得自己写进沙箱）。
       * 夹具的 p4 上挂着 `assets/probe.pdf`，那份文件由 `writeFixture()` 写进沙箱项目目录
       * ⇒ 本域在**没有 comnet 的副本**里也能验完这条（判据一个字没改）。 */
      await ensureOpen(ctx, { need: 'pdf' });
      /* ⭐ **自建前置**（2026-10-18，G5 分层批）：这条断言隐含"页面没被侧栏让位吃掉宽度"这个
       * **跨域状态** —— 全量链里它是上游域（11/12/22）跑完留下的；而**分层抽样档只跑 `core` 域**
       * 时上游那几个域（在 `deep` 档）不在 ⇒ 实测假红：预览框 **698×752**（698/1424 = 49% < 60%）。
       * 修法照本工程既有的「入口前置复位」（`testing-for-ai` §G 第 3 条；同 04/06/09/29/30 域的"自建前置"）：
       * **判据一个字没改**（仍是 ≥60% 视口 + PDF 铺满 + `#zoom=page-width`），只是这里自己把前提摆好。
       *
       * ⚠️ **两种合格状态**（第一版只认默认宽，被全量链当场打红 —— 那次侧栏是**关着**的：
       *   `让位宽 694→0`，页面侧 CSS 变量就是 0，于是"必须是 420"这条前提根本不成立，
       *   而预览框其实有 1310×752（92% 视口）**判据本身是通过的** ⇒ 是前提写错了，不是产品坏了）：
       *   · **0** —— 侧栏关着（`body:not(.dsh-sidebar-on)` 的默认），预览拿整窗；
       *   · **产品默认宽**（`SIDEBAR_WIDTH`，单一权威在 `main-dsh-sidebar.js`）。
       *   **不合格**的只有一种：侧栏开着且被拖得很宽（那才是"大画布被挤小"）。
       *   遇到不合格就把它设回默认宽（量完还原），前后两个读数都写进报文（**前提立不住照样判红** ✗）。 */
      const sidebar = require(path.join(__dirname, '..', '..', 'main-dsh-sidebar.js'));
      const DEFAULT_W = sidebar.SIDEBAR_WIDTH;
      const readReserve = async () => {
        const n = parseInt(String(await ctx.exec(
          '(getComputedStyle(document.body).getPropertyValue("--dsh-sidebar-width")||"")')).trim(), 10);
        return Number.isFinite(n) ? n : 0;
      };
      const okReserve = (w) => w === 0 || w === DEFAULT_W;
      let preW = null, preBefore = null, preSet = null, preBack = null, preErr = null;
      try {
        preW = sidebar.getStatus().width;
        preBefore = await readReserve();
        if (!okReserve(preBefore)) {
          sidebar.setWidth(DEFAULT_W);
          // `setWidth` 是异步广播（主进程 → IPC → 渲染层改 CSS 变量）⇒ 轮询到落定；超时不抛，读数进报文
          for (let i = 0; i < 12; i++) {
            if (okReserve(await readReserve())) break;
            await new Promise((r2) => setTimeout(r2, 100));
          }
        }
        preSet = await readReserve();
      } catch (e) { preErr = String((e && e.message) || e); }
      const r = await ctx.exec(`(async () => {
        var jm = window.MMApp.getState().jm;
        var node = null, rel = '';
        Object.keys(jm.mind.nodes || {}).forEach(function (id) {
          var n = jm.mind.nodes[id];
          if (node || !n || !n.data || !n.data.files) return;
          n.data.files.forEach(function (f) { if (!node && /\\.pdf$/i.test(f.file)) { node = n; rel = f.file; } });
        });
        if (!node) return { found: false };
        window.MM.openFilePreview(node, rel);
        await new Promise(function (r) { setTimeout(r, 500); });
        var box = document.getElementById('file-preview');
        var body = document.getElementById('fp-body');
        var pdf = document.getElementById('fp-pdf');
        var b = box.getBoundingClientRect(), bb = body.getBoundingClientRect(), pb = pdf.getBoundingClientRect();
        var cs = window.getComputedStyle(pdf);
        return { found: true, rel: rel,
                 w: Math.round(b.width), h: Math.round(b.height), vw: window.innerWidth, vh: window.innerHeight,
                 bodyW: Math.round(bb.width), bodyDisplay: window.getComputedStyle(body).display,
                 pdfW: Math.round(pb.width), pdfH: Math.round(pb.height),
                 pdfFlex: cs.flex, pdfW2: cs.width, pdfDisplay: cs.display,
                 srcTail: String(pdf.getAttribute('src') || '').slice(-46) };
      })()`);
      const file = r.found ? await shot(ctx, ctx.win, '4-preview') : '（未打开）';
      // 收尾：本断言把**文件预览**打开了 ⇒ 当场关掉（它跨域存活会盖住后面域的命中测试 ——
      // 实测：不关它 ⇒ 域 18 开始时框架的干净前置收到 file-preview 并判红 ✗）。
      // 顺序刻意放在截图**之后**（截图要的就是"预览打开着"的画面）。
      const closed = await mm.closeDialogs(ctx);
      // 还原宽度（量完就还，别给下游域留状态）；还原结果进报文
      try { if (preW !== null) { sidebar.setWidth(preW); preBack = sidebar.getStatus().width; } }
      catch (e) { preErr = (preErr ? preErr + ' / ' : '') + String((e && e.message) || e); }
      const preOk = preErr === null && okReserve(preSet) && preBack === preW;
      const big = r.found && r.w >= r.vw * 0.6 && r.h >= r.vh * 0.6;
      const filled = r.found && r.pdfW >= r.bodyW * 0.95;
      /* 出口（本条 = 本域**最后一条**断言，不新增断言 ⇒ 条数不变）：
       *   ① 先把界面交还一个盘上真实存在的项目（否则下游域拿到"已被删掉的项目"⇒ 跨域污染，见 `handBack`）；
       *   ② 再删夹具并核 `gone`。顺序不能反：先删再切项目，切项目那一跳（① 复位过视图、② 展开过全树）
       *      可能把夹具再写回盘上 ⇒ `gone` 会变成假绿。`gone` 并入 `ok` —— 夹具留在沙箱里会让下一域
       *      读到"不该存在"的项目、也会让下一次跑吃到一堆陈旧夹具。 */
      const back = await handBack(ctx);
      const gone = removeFixture();
      return {
        ok: preOk && big && filled && /zoom=page-width/.test(String(r.srcTail)) && gone,
        text: r.found
          ? '前置（让位复位）：页面让位宽 ' + preBefore + '→' + preSet
            + '（合格 = 0 或默认 ' + DEFAULT_W + '）· 侧栏宽还原=' + preBack + '（原 ' + preW + '）'
            + ' · 异常=' + (preErr || '无')
            + ' ｜ 预览框 ' + r.w + '×' + r.h + '（视口 ' + r.vw + '×' + r.vh + '）· fp-body ' + r.bodyW + '(' + r.bodyDisplay + ')'
            + ' · PDF 框 ' + r.pdfW + '×' + r.pdfH + ' [flex=' + r.pdfFlex + ' width=' + r.pdfW2 + ' display=' + r.pdfDisplay + ']'
            + ' · src 尾=' + JSON.stringify(r.srcTail) + ' · 截图 ' + file
            + ' · 收尾关掉的浮层=' + closed.n
            + ' ｜ 交还项目=' + back.text + ' ｜ 夹具已删=' + gone
          : '没找到 pdf 附件（夹具 ' + FIXTURE + ' 应有 1 个，挂在 p4 上）'
      };
    }
  }
];

/* 夹具元信息（与 `01-core.js` / `10-assoc.js` / `31-sel-outline.js` / `34-user-paths.js` / `37-*.js` 同形）：
 * 一份数据 / 一处写盘 / 一处删除；供 `.review/20261122-域17/verify-17.js` 直接 require 来验，
 * 避免自检脚本里再抄一份夹具（抄一份就必然漂）。
 * ⚠️ 只**加属性**、不加元素 ⇒ `.length`（本域断言条数 = 4）一个数都不动。 */
assertions.fixture = {
  name: FIXTURE, ids: FIXTURE_IDS, boldId: BOLD_ID, pdfRel: PDF_REL,
  minPdf: MINIMAL_PDF,
  data: fixtureData, write: writeFixture, remove: removeFixture,
  sandboxRoot: sandboxRoot, ensureOpen: ensureOpen, handBack: handBack,
  entryProject: () => ENTRY_PROJECT,
  /* 判据/报文里那几个"可见性分支标识"的实现（verify-17 直接取它跑四个构造用例，
   * 不在这里抄第二份 —— 抄一份就必然与原实现漂） */
  visWhyJs: VIS_WHY_JS
};

module.exports = assertions;
