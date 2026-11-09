/* ============================================================
 * scripts/smoke/02-detail-media.js —— 冒烟断言分域 02：详情图片 / 灯箱 / 序列化 / 内存态编辑
 * （详情图片真实加载 / 灯箱双击+滚轮+关闭 / images 字段序列化 / 渲染层增删节点）
 *
 * 由入口 scripts/smoke-assertions.js 按顺序拼接执行。
 * 本文件是对拆分前单体 smoke-assertions.js 的逐字搬运，勿改断言文案与顺序。
 *
 * ------------------------------------------------------------
 * 【2026-11-18 夹具化】本域原来**一条项目都不打开**：它吃的是"前一个域留在界面上的那个真实项目"，
 * 并且要求三件本域自己没保证过的事同时成立 ——
 *   ① 当前项目里有个 `tcp-handshake` 节点（断言 3/4 的 id 写死）
 *   ② 那个节点的详情框**正开着**（断言 1/2 从 `.float-detail .fd-images-content` 里取 `<img>`）
 *   ③ 那个节点上**真的有图**、且图片文件真的在项目目录里
 * 实测（`SMOKE_ONLY=02`，夹具化之前）8/12：域 01 八条全绿、本域四条全红：
 *   [FAIL] detail images :: no img in detail
 *   [FAIL] image lightbox :: no img
 *   [FAIL] serialized images :: {"liveDataKeys":null,"liveImages":"no","serializedImages":"node-not-found"}
 *   [FAIL] edit via in-app API :: err:Cannot read properties of null (reading 'children')
 * 现在改成**自带夹具** `zz-smoke-02-media`：
 *   · 写进冒烟沙箱（`AI_MINDMAP_PROJECTS_DIR`，`main.js` 在 `--smoke` 下注入；**缺失或指向真
 *     `projects/` 就抛** —— 宁可红，也不许悄悄写进真实数据）；
 *   · 断言里写死的 id `tcp-handshake` **原样保留**（做夹具的**顶层**节点）⇒ 四条判据与文案一字未改；
 *   · 节点带 `images`（形状与真实项目一致：`[{file, caption}]`，判据见 `src/schema.js` 的
 *     `node.images` 那一段），并把图片**真的落到沙箱的 `assets/` 下**；
 *   · 断言 1/2 需要**详情框开着**：第一条断言里显式 `app.showDetail(节点)`（**前提准备，不是改判据**）；
 *   · 其余断言只 `ensureOpen`（项目没变就**不重开** —— 重开会把详情框清掉，断言 2 就没图了）；
 *   · **最后一条断言的出口**删掉夹具并核 `gone`（放出口是为了不新增断言 ⇒ 断言总数一个数不变）。
 *
 * 为什么"沙箱里的图能加载"这件事现在成立（前置事实，`T-093`，2026-11-17 落地）：
 *   `<img src>` 不再由渲染侧拼 `../projects/…`（那是**相对 renderer/index.html** ⇒ 永远指仓库），
 *   而是由主进程只读 IPC `app:asset-base` 给的**资源基址**拼（`main.js` 的 `assetBaseUrlOf(PROJECTS_DIR)`，
 *   冒烟时 `PROJECTS_DIR` = 沙箱根）⇒ 串是 `file://…/沙箱/projects/<项目>/assets/<文件>`。
 *   唯一实现仍在 `src/path-chain.js` 的 `rendererUrlOf`（本文件不拼串、不改渲染层）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
/** 写盘**唯一出口**（见 `docs/ARCHITECTURE.md` §6 横切规矩 ①）：夹具的 JSON 也走它，不自己写第二份原子写 */
const { writeFileAtomic } = require('../../src/data-store.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= 夹具（沙箱项目；收尾删干净） =================
 * 夹具名：`zz-` 前缀是冒烟夹具的约定（一眼看出是夹具，且不与真实项目撞名）。
 * 树只求满足四条断言的结构前提（判据本身一条都不动）：
 *   · **顶层** `tcp-handshake`：断言 3/4 写死了这个 id；顶层 ⇒ 打开项目只展开根时它也进 DOM；
 *   · 它有一个子节点：断言 4 要"加一个临时子节点再删掉"，`before/afterRemove` 才有意义；
 *   · 它带 `images`（**节点级**，与真实项目同形状）且 `file` 指向落进沙箱 `assets/` 的真文件。
 * 展开态：只展开根（与产品"打开只展开根"一致）；本域四条断言全靠 API/DOM 读，不靠点节点。 */
const FIXTURE = 'zz-smoke-02-media';
/** 判据锚点（断言里写死的 id —— 逐字不变） */
const NODE = 'tcp-handshake';
/** 图片在项目内的**相对**路径（`imageLinkOf` 的判据要求：相对、且不得逃出项目目录，见 `src/path-chain.js` 的 `path-escape`） */
const IMG_FILE = 'assets/' + FIXTURE + '-handshake.png';
/** 图片的 `caption`：schema 要求非空（"AI 理解图片的备注"），也是详情框里 `.img-caption` 的内容 */
const IMG_CAPTION = '冒烟夹具图片（1×1 最小合法 PNG）：用来验证详情图片真实加载、灯箱双击与滚轮缩放';

/** 1×1 PNG 的 base64（70 字节；`89 50 4E 47` 魔数 + IHDR/IDAT/IEND 齐全 ⇒ Chromium 真能解码、
 *  `naturalWidth` = 1 > 0）。**不用 SVG/占位图**：断言 1 判的是 `naturalWidth`，必须是**解码成功**的位图。 */
const IMG_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function fixtureData() {
  return {
    meta: { name: FIXTURE, author: '', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: {
      id: 'root', topic: '根（冒烟夹具 · 详情图片）', expanded: true,
      children: [
        {
          id: NODE, topic: '三次握手（冒烟夹具）',
          detail: '<p>夹具正文：用来验证详情框渲染的正文本体。</p>',
          images: [{ file: IMG_FILE, caption: IMG_CAPTION }],
          children: [{ id: 'tcp-reliable', topic: '可靠传输（冒烟夹具）', children: [] }]
        }
      ]
    }
  };
}

/** 冒烟沙箱根。**只认** `main.js` 在 `--smoke` 下注入的 `AI_MINDMAP_PROJECTS_DIR`；
 *  缺失或指向真 `projects/` ⇒ 抛（宁可红，也不许悄悄写进真实数据）。 */
function sandboxRoot() {
  const raw = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!raw) throw new Error('没有 AI_MINDMAP_PROJECTS_DIR（不在 --smoke 沙箱路径里？）⇒ 拒绝落夹具');
  const root = path.resolve(raw);
  const real = path.resolve(__dirname, '..', '..', 'projects');
  if (root === real) throw new Error('AI_MINDMAP_PROJECTS_DIR 指向真实项目根（' + root + '）⇒ 拒绝写夹具项目');
  return root;
}

/** 图片的**绝对**落点（沙箱 `<项目目录>/assets/…`）—— 唯一推导处（写夹具与自检都读它） */
function imagePath() { return path.join(sandboxRoot(), FIXTURE, IMG_FILE); }

/** 写夹具（幂等：先删后写 ⇒ 每次都是同一份字节）。
 *  · 项目 JSON 走唯一写出口 `writeFileAtomic`（受管文本只有这一个写出口）；
 *  · PNG 是**二进制**，而 `writeFileAtomic` 的契约就收 `string|Buffer`（见 `src/data-store.js` 的函数注释）⇒ 图片同样走这个受管出口，
 *    并在同一处 `mkdirSync` 出 `assets/`（图片必须真在盘上，否则 `<img>` 必裂、断言 1 红得有道理）。 */
function writeFixture() {
  const dir = path.join(sandboxRoot(), FIXTURE);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  writeFileAtomic(path.join(dir, IMG_FILE), Buffer.from(IMG_PNG_B64, 'base64'));   // 受管出口（文本与 Buffer 都收）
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

/** 确认"当前打开的就是夹具"；不是就打开它。**不重写夹具** —— 重写会抹掉前一条断言留下的状态
 *  （尤其是**详情框**：断言 2 直接吃断言 1 打开的那个框）。 */
async function ensureOpen(ctx) {
  const cur = await ctx.exec('(function () { var s = window.MMApp.getState(); return (s && s.project && s.project.name) || ""; })()');
  if (String(cur).trim() === FIXTURE) return { opened: false, current: FIXTURE };
  await ctx.exec('window.MMApp.openProject(' + JSON.stringify(FIXTURE) + ')');
  await sleep(300);
  return { opened: true, current: FIXTURE };
}

/** 把 `tcp-handshake` 的详情框**打开**（断言 1/2 的前提准备；判据里那一行 `showDetail` 不会被它替代）。
 *  打开后等 `.fd-images-content img[data-full]` 真的出现在 DOM 里再交给判据 —— 断言 1 的第一拍读到
 *  `no img in detail` 会**立即判红**（那不是"图没加载完"，是"框里没图"），所以这段等待必须留在前提里，
 *  不能塞进判据。等不到也照常返回（让判据自己把 `no img` 说出来，报文才诚实）。 */
async function openDetail(ctx) {
  await ctx.exec(
    `(function () {
       var app = window.MMApp;
       var jm = app && app.getState ? app.getState().jm : null;
       var n = jm && jm.get_node ? jm.get_node(${JSON.stringify(NODE)}) : null;
       if (n) app.showDetail(n);
       return 1;
     })()`
  );
  for (let i = 0; i < 20; i++) {
    const has = await ctx.exec(`!!document.querySelector('.float-detail .fd-images-content img[data-full]')`);
    if (has) return true;
    await sleep(150);
  }
  return false;
}

/** 详情框里已经有图就**不动**（不重开框：重开会把刚加载好的那张图换掉，断言 2 要的是同一个 `<img>`）。 */
async function ensureDetail(ctx) {
  const has = await ctx.exec(`!!document.querySelector('.float-detail .fd-images-content img[data-full]')`);
  if (has) return false;
  await openDetail(ctx);
  return true;
}

const assertions = [
  {
    name: 'detail images',
    run: async (ctx) => {
      writeFixture();                                  // 幂等：先删后写，落进冒烟沙箱（指向真 projects/ 就抛）
      await ensureOpen(ctx);                           // 夹具化：本域自己打开自己造的项目
      await openDetail(ctx);                           // 前提准备：详情框开着（判据没动，见 openDetail 的注释）
      // 校验浮动详情里图片真实加载（naturalWidth > 0）；图片为异步加载，轮询等待
      for (let i = 0; i < 15; i++) {
        const chk = await ctx.exec(
          `(function () {
            var imgs = document.querySelectorAll('.float-detail .fd-images-content img[data-full]');
            if (!imgs.length) return 'no img in detail';
            var ws = Array.from(imgs).map(function (i) { return i.naturalWidth; });
            return 'imgs=' + imgs.length + ' naturalW=' + ws.join(',');
          })()`
        );
        if (/^imgs=\d+ naturalW=/.test(chk) && !/naturalW=0/.test(chk)) return { ok: true, text: chk };
        if (chk.indexOf('no img') >= 0) return { ok: false, text: chk };
        await sleep(200);
      }
      return { ok: false, text: 'timeout waiting images load' };
    }
  },
  {
    name: 'image lightbox: dblclick → wheel zoom → close',
    run: async (ctx) => {
      await ensureOpen(ctx);                           // 夹具化：不再依赖"前一个域打开的是哪个项目"
      await ensureDetail(ctx);                         // 前提准备：框开图在（已开则不动 —— 见 ensureDetail）
      // 双击图片打开灯箱；灯箱内滚轮缩放；Esc/双击关闭
      const chk = await ctx.exec(
        `(function () {
          var app = window.MMApp;
          var img = document.querySelector('.float-detail .fd-images-content img[data-full]');
          if (!img) return 'no img';
          img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
          var lb = document.getElementById('lightbox');
          if (!lb || lb.style.display !== 'flex') return 'lightbox not open';
          var lbImg = document.getElementById('lightbox-img');
          var before = lbImg.style.transform;
          lb.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
          var after = lbImg.style.transform;
          app.closeLightbox();
          var closed = lb.style.display === 'none';
          return JSON.stringify({ opened: true, before: before, after: after, closed: closed });
        })()`
      );
      const ok = /"opened":true/.test(chk) && /"closed":true/.test(chk) && !/before":"scale\(1\)","after":"scale\(1\)"/.test(chk);
      return { ok, text: chk };
    }
  },
  {
    name: 'serialized images',
    run: async (ctx) => {
      await ensureOpen(ctx);                           // 夹具化：不再依赖"前一个域打开的是哪个项目"
      // 验证 get_data('node_tree') 序列化时 images 扩展字段被平铺输出（界面保存链路依赖）
      const chk = await ctx.exec(
        `(function () {
          var app = window.MMApp;
          var jm = app && app.getState ? app.getState().jm : null;
          if (!jm) return 'no jm';
          var live = jm.get_node('tcp-handshake');
          var tree = app.serializeTree ? app.serializeTree() : null;
          var found = null;
          (function walk (n) { if (!found) { if (n.id === 'tcp-handshake') found = n; (n.children || []).forEach(walk); } })(tree && tree.data);
          return JSON.stringify({
            liveDataKeys: live && live.data ? Object.keys(live.data) : null,
            liveImages: live && (live.images || (live.data && live.data.images)) ? 'yes' : 'no',
            serializedImages: found ? (found.images ? 'yes:' + found.images.length : 'no') : 'node-not-found'
          });
        })()`
      );
      return { ok: /"serializedImages":"yes:\d+"/.test(chk), text: chk };
    }
  },
  {
    name: 'edit via in-app API (add + remove, no trace)',
    run: async (ctx) => {
      await ensureOpen(ctx);                           // 夹具化：不再依赖"前一个域打开的是哪个项目"
      // 渲染层编辑链路无需人工/鼠标：加一个临时子节点再删除，验证可用且不留痕
      const chk = await ctx.exec(
        `(function () {
          try {
            var app = window.MMApp;
            var jm = app && app.getState ? app.getState().jm : null;
            if (!jm) return { ok: false, text: 'no jm' };
            var before = (jm.get_node('tcp-handshake').children || []).length;
            jm.add_node('tcp-handshake', 'smoke-tmp', 'smoke-tmp', { detail: '<p>tmp</p>' });
            var added = !!jm.get_node('smoke-tmp');
            var afterAdd = (jm.get_node('tcp-handshake').children || []).length;
            jm.remove_node('smoke-tmp');
            var removed = !jm.get_node('smoke-tmp');
            var afterRemove = (jm.get_node('tcp-handshake').children || []).length;
            return {
              ok: added && removed && before === afterRemove,
              text: 'before=' + before + ' add=' + added + '(' + afterAdd + ') remove=' + removed + '(' + afterRemove + ')'
            };
          } catch (e) { return { ok: false, text: 'err:' + e.message }; }
        })()`
      );
      /* 收尾：删掉本域夹具并核 gone。放在**最后一条断言的出口**（不新增断言 ⇒ 冒烟断言总数不变）；
       * 收尾失败并入 ok —— 夹具留在沙箱里会让下游域读到"不该存在"的项目，那是跨域污染，必须说出来。 */
      const fixtureGone = removeFixture();
      const ok = !!(chk && chk.ok) && fixtureGone;
      const text = ((chk && chk.text) || String(chk)) + ' ｜ 夹具已删=' + fixtureGone;
      return { ok, text };
    }
  }
];

/* 夹具元信息（与 `01-core.js` / `03-edit-search.js` / `10-assoc.js` 同形）：一份数据 / 一处写盘 / 一处删除；
 * 供自检与文档引用，**不参与断言**（也不会被 `name: '…', run:` 的正则数成第 5 条断言）。 */
assertions.fixture = {
  name: FIXTURE, node: NODE, imageFile: IMG_FILE, imageCaption: IMG_CAPTION,
  png: () => Buffer.from(IMG_PNG_B64, 'base64'), imagePath: imagePath,
  data: fixtureData, write: writeFixture, remove: removeFixture, sandboxRoot: sandboxRoot
};

module.exports = assertions;
