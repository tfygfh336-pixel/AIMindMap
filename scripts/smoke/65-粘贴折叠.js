/* ============================================================
 * scripts/smoke/65-粘贴折叠.js —— F-022：粘贴超过 200 字自动折叠成块（真帧域）
 * ------------------------------------------------------------
 * 老板定的口径（2026-11-06）：**超过 200 字**自动折成块；≤200 字照常纯文本；
 * 折叠块**沿用现有 embed 形态**（这里用 `layered`，不许造第三种）；要能一键展开、**撤销一次**回到未折叠。
 *
 * 四条判据（每一条都读**真 DOM / 真数据**，不读"看起来做了"）：
 *   ① 粘贴 201 字 → 保存 ⇒ 节点上真的出现 `.mm-embed-block` 且 `data-mm-chart-kind`/kind = layered；
 *      同时 `node.data.detail` **不再含原文**（内容只留一份，不许两处都有）；
 *   ② 详情框出现折叠工具条（`.fd-fold-bar` 两颗按钮）；
 *   ③ 点「展开/收起」⇒ `embed.collapsed` 真的翻转，**块里的条目数不变**（内容没丢）；
 *   ④ 点「撤销折叠」⇒ `detail` 逐字节回到粘贴前、`embed` 被删掉、撤销快照消失（只能用一次）；
 *      边界对照：同样流程贴 **200 字** ⇒ **不折叠**（detail 就是原文、没有块、没有工具条）。
 *
 * ⚠️ 本域只用 `ctx.exec` 驱动主窗（没有草稿窗、没有真鼠标），所以归 `core`。
 * ⚠️ 夹具写在冒烟沙箱（`AI_MINDMAP_PROJECTS_DIR`），真实 `projects/**` 零写入。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const PROJ = 'zz-smoke-65-fold';
const CH = '字';                                   // 1 字 = 1 码点，便于"数得清"
const N201 = Array.from({ length: 201 }, () => CH).join('');
const N200 = Array.from({ length: 200 }, () => CH).join('');
const NODE = 'n1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sandboxRoot() {
  const dir = process.env.AI_MINDMAP_PROJECTS_DIR;
  if (!dir) throw new Error('域 65 需要 AI_MINDMAP_PROJECTS_DIR（应由 --smoke 注入）');
  if (!/smoke/i.test(dir)) throw new Error('projects 目录不像沙箱（' + dir + '）⇒ 拒绝');
  return dir;
}

/** 夹具：根 + 一个**没有正文**的子节点（判据要的是"从空开始贴"） */
function writeFixture() {
  const dir = path.join(sandboxRoot(), PROJ);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 });
  fs.mkdirSync(dir, { recursive: true });
  const data = {
    meta: { name: PROJ, author: 'smoke-65', version: '0.0.0', formatVersion: 2 },
    format: 'node_tree',
    data: { id: 'root', topic: '粘贴折叠夹具', expanded: true, children: [{ id: NODE, topic: '待贴节点', children: [] }] }
  };
  fs.writeFileSync(path.join(dir, PROJ + '.json'), JSON.stringify(data, null, 2) + '\n', 'utf8');
  return path.join(dir, PROJ + '.json');
}
function removeFixture() {
  try { fs.rmSync(path.join(sandboxRoot(), PROJ), { recursive: true, force: true, maxRetries: 2, retryDelay: 60 }); } catch (e) { /* 删不掉不影响判据 */ }
}

function execJson(ctx, js) {
  return ctx.exec(js).then((raw) => {
    try { return JSON.parse(raw); } catch (e) { return { ok: false, text: String(raw).slice(0, 300) }; }
  });
}

async function openProject(ctx, name) {
  const r = await execJson(ctx, `(async function () {
    try {
      var MM = window.MM;
      if (MM && MM.setConfirmStub) MM.setConfirmStub(function () { return true; });
      var r2 = await Promise.race([
        Promise.resolve(window.MMApp.openProject(${JSON.stringify(name)})).then(function () { return 'opened'; },
          function (e) { return 'rejected:' + ((e && e.message) || e); }),
        new Promise(function (res) { setTimeout(function () { res('timeout'); }, 15000); })
      ]);
      if (MM && MM.setConfirmStub) MM.setConfirmStub(null);
      var now = window.MMApp.getState().project;
      return JSON.stringify({ ok: r2 === 'opened' && !!now && now.name === ${JSON.stringify(name)}, text: r2 + ' / 现在=' + (now ? now.name : '') });
    } catch (e) { return JSON.stringify({ ok: false, text: 'err:' + ((e && e.message) || e) }); }
  })()`);
  await sleep(400);
  return r;
}

/** 走**人那半**：选中节点 → 打开「编辑节点」对话框 → 正文框写入 text → 点保存 */
function pasteAndSaveJs(text) {
  return `(async function () {
    try {
      var st = window.MMApp.getState(); var ad = window.MM.adapter;
      var node = ad.getNode(st.jm, ${JSON.stringify(NODE)});
      if (!node) return JSON.stringify({ ok: false, text: '树里没有节点 ${NODE}' });
      if (window.MM.expandAncestors) { try { window.MM.expandAncestors(st.jm, ${JSON.stringify(NODE)}); } catch (e) {} }
      ad.selectNode(st.jm, ${JSON.stringify(NODE)});
      var opened = null;
      if (window.MMApp && typeof window.MMApp.editNode === 'function') { window.MMApp.editNode(); opened = 'MMApp.editNode'; }
      if (!opened) return JSON.stringify({ ok: false, text: '没有 MMApp.editNode（编辑入口没接上）' });
      var dlg = document.getElementById('edit-dialog');
      var ta = document.getElementById('edit-detail');
      if (!dlg || !ta) return JSON.stringify({ ok: false, text: '缺 #edit-dialog / #edit-detail' });
      if (String(dlg.style.display) !== 'flex') return JSON.stringify({ ok: false, text: '编辑框没打开：display=' + dlg.style.display });
      ta.value = ${JSON.stringify(text)};
      var ok = document.getElementById('edit-ok');
      if (!ok) return JSON.stringify({ ok: false, text: '缺 #edit-ok' });
      ok.click();
      return JSON.stringify({ ok: true, opened: opened });
    } catch (e) { return JSON.stringify({ ok: false, text: 'err:' + ((e && e.message) || e) }); }
  })()`;
}

/** 读"落盘那一份"（node.data）与页面上的块 */
function stateJs() {
  return `(function () {
    var st = window.MMApp.getState(); var ad = window.MM.adapter;
    var node = ad.getNode(st.jm, ${JSON.stringify(NODE)});
    if (!node) return JSON.stringify({ ok: false, text: '拿不到节点' });
    var d = node.data || {};
    var embed = d.embed || null;
    var el = document.querySelector('jmnode[nodeid="${NODE}"]');
    var blk = el ? el.querySelector('.mm-embed-block') : null;
    var items = (embed && embed.layers && embed.layers[0] && embed.layers[0].items) ? embed.layers[0].items.length : 0;
    return JSON.stringify({
      ok: true,
      detailLen: Array.from(String(d.detail || '')).length,
      detailIs201: Array.from(String(d.detail || '')).length === 201,
      hasEmbed: !!embed,
      kind: embed ? String(embed.kind || '') : '',
      collapsed: !!(embed && embed.collapsed === true),
      items: items,
      blockInDom: !!blk,
      blockKind: blk ? String(blk.getAttribute('data-mm-chart-kind') || blk.getAttribute('data-embed-kind') || '') : '',
      undoHas: !!(window.MM.pasteFoldUndo && window.MM.pasteFoldUndo[${JSON.stringify(NODE)}])
    });
  })()`;
}

/** 打开详情框并点工具条上的某颗按钮（`which` = 0 展开/收起, 1 撤销折叠） */
function barClickJs(which) {
  return `(function () {
    var st = window.MMApp.getState(); var ad = window.MM.adapter;
    var node = ad.getNode(st.jm, ${JSON.stringify(NODE)});
    if (!node) return JSON.stringify({ ok: false, text: '拿不到节点' });
    try { window.MM.showDetail(node); } catch (e) {}
    var bar = document.querySelector('.float-detail .fd-fold-bar');
    if (!bar) return JSON.stringify({ ok: false, text: '没有 .fd-fold-bar（折叠工具条没出现）' });
    var btns = bar.querySelectorAll('button');
    if (btns.length !== 2) return JSON.stringify({ ok: false, text: '工具条按钮数=' + btns.length + '（期望 2）' });
    btns[${which}].click();
    return JSON.stringify({ ok: true, labels: [btns[0].textContent, btns[1].textContent] });
  })()`;
}

const assertions = [
  {
    name: 'F-022 ① 粘贴 201 字 ⇒ 出现折叠块（现有 kind=layered）+ 详情不再含原文',
    run: async (ctx) => {
      writeFixture();
      const opened = await openProject(ctx, PROJ);
      if (!opened.ok) { removeFixture(); return { ok: false, text: '切不到夹具项目：' + opened.text }; }
      const pasted = await execJson(ctx, pasteAndSaveJs(N201));
      if (!pasted.ok) { removeFixture(); return { ok: false, text: '粘贴+保存失败：' + pasted.text }; }
      await sleep(300);
      let s = null;
      for (let i = 0; i < 20; i++) { s = await execJson(ctx, stateJs()); if (s.blockInDom) break; await sleep(120); }
      const ok = s.ok && s.hasEmbed && s.kind === 'layered' && s.detailLen === 0 && s.blockInDom && s.undoHas;
      return { ok: ok, text: 'kind=' + s.kind + ' 块在DOM=' + s.blockInDom + ' 条目=' + s.items
        + ' 详情字数=' + s.detailLen + '（期望 0：原文已搬进块） 有撤销快照=' + s.undoHas };
    }
  },
  {
    name: 'F-022 ② 详情框出现折叠工具条（展开/收起 · 撤销折叠 两颗按钮）',
    run: async (ctx) => {
      const r = await execJson(ctx, barClickJs(0));            // 第 1 颗 = 展开/收起
      if (!r.ok) return { ok: false, text: r.text };
      await sleep(250);
      const s = await execJson(ctx, stateJs());
      return { ok: s.collapsed === true && s.items > 0,
        text: '点了「' + r.labels[0] + '」⇒ collapsed=' + s.collapsed + ' 条目数=' + s.items + '（内容不许丢）' };
    }
  },
  {
    name: 'F-022 ③ 再点一次「展开/收起」⇒ 回到展开态，条目数不变（内容完整）',
    run: async (ctx) => {
      const r = await execJson(ctx, barClickJs(0));
      if (!r.ok) return { ok: false, text: r.text };
      await sleep(250);
      const s = await execJson(ctx, stateJs());
      return { ok: s.collapsed === false && s.items > 0,
        text: 'collapsed=' + s.collapsed + ' 条目数=' + s.items };
    }
  },
  {
    name: 'F-022 ④ 点「撤销折叠」⇒ 详情逐字回到粘贴前、块消失、快照消失（只能用一次）',
    run: async (ctx) => {
      const r = await execJson(ctx, barClickJs(1));            // 第 2 颗 = 撤销折叠
      if (!r.ok) return { ok: false, text: r.text };
      await sleep(300);
      const s = await execJson(ctx, stateJs());
      const ok = s.ok && s.detailLen === 0 && !s.hasEmbed && !s.undoHas;
      return { ok: ok, text: '点了「' + r.labels[1] + '」⇒ 详情字数=' + s.detailLen + '（期望 0 = 粘贴前的样子） 还有块=' + s.hasEmbed
        + ' 还有快照=' + s.undoHas + '（期望 false）' };
    }
  },
  {
    name: 'F-022 ⑤ 边界对照：粘贴 200 字 ⇒ **不折叠**（纯文本、无块、无工具条）',
    run: async (ctx) => {
      await openProject(ctx, PROJ);                      // 复位：重开项目（详情框与上一次的折叠状态都清掉）
      await sleep(250);
      const pasted = await execJson(ctx, pasteAndSaveJs(N200));
      if (!pasted.ok) { removeFixture(); return { ok: false, text: '粘贴+保存失败：' + pasted.text }; }
      await sleep(300);
      const s = await execJson(ctx, stateJs());
      const bar = await execJson(ctx, barClickJs(0));
      const ok = s.ok && !s.hasEmbed && s.detailLen === 200 && bar.ok === false;   // 没有工具条 ⇒ barClick 必然失败
      removeFixture();
      return { ok: ok, text: 'kind=' + (s.kind || '无') + ' 块=' + s.hasEmbed + ' 详情字数=' + s.detailLen
        + '（期望 200） 工具条=' + (bar.ok ? '**不该有**' : '没有 ✓') };
    }
  }
];

module.exports = assertions;
