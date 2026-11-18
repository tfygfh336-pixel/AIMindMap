/* ============================================================
 * src/mini-merge.js —— 小窗（持久项目）并入主画布（卡 tmwbxri7l）
 * ------------------------------------------------------------
 * 为什么单独成模块：并入要能**在无 GUI 的情况下被证明**（谁都能跑一遍读数），
 * 而 `main-mini-tool.js` 的 handler 需要 electron 才能加载。这里只做纯逻辑 + 一次 CLI 调用。
 *
 * 三条硬约束（与卡一致）：
 *   ① 写盘出口唯一 = CLI `apply --ops-file`（一次事务：全成或全不动）；本模块**不写项目文件**；
 *   ② 失败整份拒绝：apply 非 0 ⇒ 返回失败，盘上零改动（由 CLI 事务语义保证）；
 *   ③ 同一份内容重复并入 ⇒ 拒绝并**指名**（账本 `projects/<目标>/.mini-merges.json`，
 *      与"项目内产物"同一处，不落 projects/ 之外）。
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

/** 把源树摊平成 apply 的 add ops（显式 id ⇒ 批内前后引用可在预检期校验） */
function buildOps(srcRoot, opts) {
  const o = opts || {};
  const parent = String(o.parentId || 'root');
  const topId = o.topId || ('mm-' + crypto.createHash('sha1').update(String(o.sourceProject || '') + ':' + Date.now()).digest('hex').slice(0, 8));
  const ops = [{ op: 'add', parent: parent, id: topId, topic: String(srcRoot.topic || o.sourceProject || '小窗') }];
  if (srcRoot.detail) ops[0].detail = srcRoot.detail;
  let seq = 0;   /* 用递增序号保证唯一：hash 截断会撞（实测 1309 条时撞了，整批被拒） */
  const walk = (n, pid) => {
    (n.children || []).forEach((c, i) => {
      seq += 1;
      const id = topId + '-' + seq;
      const op = { op: 'add', parent: pid, id: id, topic: String(c.topic || '') };
      if (c.detail) op.detail = c.detail;
      if (c.expanded !== undefined) op.expanded = c.expanded;
      if (c.shape) op.shape = c.shape;
      if (c.embed) op.embed = c.embed;
      ops.push(op);
      walk(c, id);
    });
  };
  walk(srcRoot, topId);
  return { topId: topId, ops: ops };
}

function fingerprint(ops) {
  return crypto.createHash('sha256').update(JSON.stringify(ops)).digest('hex');
}

function readLedger(ledgerPath) {
  try { return JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) || []; } catch (e) { return []; }
}

/**
 * 并入。返回 {ok, topId, ops, rev} 或 {ok:false, reason|dup}。
 * @param {{root:string, sourceProject:string, targetProject:string, parentId?:string, topId?:string}} o
 */
function mergeInto(o) {
  const root = o.root;
  const projects = path.join(root, 'projects');
  const srcFile = path.join(projects, o.sourceProject, o.sourceProject + '.json');
  const tgtDir = path.join(projects, o.targetProject);
  if (!fs.existsSync(srcFile)) return { ok: false, reason: '源项目不存在：' + o.sourceProject };
  if (!fs.existsSync(tgtDir)) return { ok: false, reason: '目标项目不存在：' + o.targetProject };
  if (o.sourceProject === o.targetProject) return { ok: false, reason: '源与目标是同一个项目（并入会自己套自己）' };

  const src = JSON.parse(fs.readFileSync(srcFile, 'utf8'));
  if (!src || !src.data) return { ok: false, reason: '源项目没有 data 根' };

  const built = buildOps(src.data, o);
  /* 指纹取**内容**（源树 + 父节点），不取生成的 id —— 否则同一次并入换个 topId 就绕过去重，
   * 结果靠 apply 的"同父同题同内容"去兜底报错，报错文案也不是"并入过"（实测踩到）。 */
  const fp = crypto.createHash('sha256')
    .update(JSON.stringify({ src: o.sourceProject, parent: String(o.parentId || 'root'), tree: src.data }))
    .digest('hex');
  const ledgerPath = path.join(tgtDir, '.mini-merges.json');
  const ledger = readLedger(ledgerPath);
  const seen = ledger.find((x) => x && x.fp === fp);
  if (seen) return { ok: false, dup: true, reason: '同一份内容已经并入过：' + o.targetProject + '（' + (seen.at || '时间未知') + '，源 ' + (seen.source || '?') + '）' };

  const cli = path.join(root, 'cli', 'mm-cli.js');
  /* ⚠️ 在 **Electron 主进程**里 process.execPath 是 electron.exe：直接拿它跑 CLI 脚本会去开一个应用窗口
   * 而不是跑 node（实测：退出码非 0、stdout/stderr 全空）。开 ELECTRON_RUN_AS_NODE=1 才等价于 node。 */
  const env = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' });
  const r = spawnSync(process.execPath, [cli, 'apply', o.targetProject, '--ops-file', JSON.stringify({ version: 1, ops: built.ops }), '--json'],
    { encoding: 'utf8', cwd: root, env });
  let parsed = null;
  try { parsed = JSON.parse(String(r.stdout || '').trim().split('\n').filter(Boolean).pop()); } catch (e) { parsed = null; }
  /* apply 的 --json 目前仍打人类可读回执（不像别的命令那样出单行 JSON）⇒ **以退出码为准**，
   * 回执只作为失败时的说明；这不影响「一次事务、全成或全不动」的语义（那是 CLI 的事）。 */
  if (r.status !== 0 || (parsed && parsed.ok === false)) {
    return { ok: false, reason: 'apply 失败（盘上零改动）：' + String((parsed && (parsed.error || parsed.reason)) || r.stderr || r.stdout || ('status=' + r.status + ' error=' + ((r.error && r.error.code) || ''))).slice(0, 300) };
  }

  ledger.push({ fp: fp, source: o.sourceProject, target: o.targetProject, topId: built.topId, ops: built.ops.length, at: new Date().toISOString() });
  /* 【卡 tmwlcqfrd】台账写盘**走唯一出口**：原来自己 "tmp + rename" 是自造一份原子写
   * （门禁判的就是这个：出口本体之外的裸写不许降级成裸 fs 调用）。
   * writeFileAtomic 自带 fsync + 换名重试 + 失败清理，本文件的语义不变（还更强）。 */
  require("./data-store.js").writeFileAtomic(ledgerPath, JSON.stringify(ledger, null, 2));
  return { ok: true, topId: built.topId, ops: built.ops.length, rev: (parsed && parsed.rev) || null, ledger: ledgerPath, receipt: String(r.stdout || '').split('\n').filter(Boolean).slice(-1)[0] || '' };
}

module.exports = { buildOps, fingerprint, mergeInto, readLedger };
