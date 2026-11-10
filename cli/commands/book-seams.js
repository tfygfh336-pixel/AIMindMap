/* ============================================================
 * cli/commands/book-seams.js —— 7 本书的**书间接缝**：可勾选清单 + 只有 --pick 才写 links（卡 tmw7xe5j5）
 * ------------------------------------------------------------
 * 四条硬口径（与卡片的验收一一对应）：
 *   ① **清单与落盘同源**：清单不再是手抄的文档，而是这条命令 `--list` 算出来的
 *      （候选来自 `learn-path --propose-seams` 的唯一实现，规则与黑名单也只在这一处）
 *      ⇒ 文档里贴的就是命令输出，不会漂。清单每条带**现状**（未写 / 目标链已存在）。
 *   ② **只有显式 --pick 才写**：不 pick 一律不写；`--pick` 里出现不存在的编号 ⇒ 响亮拒绝（不静默跳）；
 *      已经存在的那条链**不重复写**（幂等：重跑同一条 pick，盘上一个字节都不动）。
 *   ③ **写前先备份**：真要写之前把目标项目文件复制到 `.review/book-seams-backup/<项目>/<时间戳>.json`，
 *      并打印备份路径 —— 撤销命令（`--undo`）与人工回滚都靠它。什么都不写时**不造备份**。
 *   ④ **预览就是 `--list` 本身**：`--list` 打印的那一条（源节点 → 目标节点 + caption）就是
 *       `--apply` 会写下去的那一条 ⇒ 本命令**不提供 `--dry-run`**（它不会有任何信息增量，
 *      而另造一份"计划"比起写盘口径必然漂 —— 一处实现的口径见 `cli/core.js` 的 W8 段）。
 *
 * 写链路：`ctx.store.write`（= 写盘前校验 + 原子写 + 版本闸门 + 变更日志；与 `ctx.write` 同一个出口）。
 *   **为什么不用 `ctx.write`**：它绑死在"本命令的第一个位置参数"那个项目上，而这里要按**多个项目**
 *   各写各的（一条接缝横跨两本书，链接只落在源书那一侧）。这是**已登记**的接线边界，
 *   与 `import-json` 按设计走裸 `store.write` 同一档（见 ARCHITECTURE §4b）。
 *   ⚠️ 因此本命令**不认 `--idem`**（一个幂等键没有单一落点）：带了会被 core 的归属守门拒掉，
 *   那是对的 —— 重试安全由 ② 的"同一条链不重复写"提供，不靠幂等键。
 * caption 里存**那句理由**（人读 + `source-chain`/`link-why` 都能读）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const BOOKS = ['book-80211-guide', 'book-wifi7', 'book-net-topdown', 'book-linux-net',
  'book-linux-kernel-net', 'book-linux-src-fun', 'book-linux-proc-mem'];
const PROTOCOL = { 'book-80211-guide': 1, 'book-wifi7': 1, 'book-net-topdown': 1 };
const NOISE = /^(原理|创建|基础|回顾|内核实现|数据结构|code|chip|base|address|brctl|ethernet|alg|acl)$/i;
const UNDO_HINT = '撤销：node cli/mm-cli.js book-seams --undo --pick ';

function familyOf(name) { return PROTOCOL[name] ? 'protocol' : 'impl'; }

/** 一条接缝的"书对编号键"（排序稳定：按两端项目名） */
function pairKey(a, b) { return [a, b].sort().join('\u0000'); }

/** 深度优先找一个节点（节点 id 在项目内唯一） */
function findNode(root, id) {
  let hit = null;
  (function walk(n) {
    if (!n || hit) return;
    if (String(n.id) === String(id)) { hit = n; return; }
    (n.children || []).forEach(walk);
  })(root);
  return hit;
}

/** 逐书对整理清单（**唯一实现**：文档、--list、--apply、--undo 都读它） */
function buildPlan(projects) {
  const lp = require('../../src/learn-path.js');
  const proposals = lp.proposeSeams(projects, {});
  if (!proposals.ok) return proposals;
  const all = [].concat(proposals.seams.concept || [], proposals.seams.specToImpl || [], proposals.seams.prereq || []);
  /* 一条接缝的**全部对外文字**都引用 `evidence.term`（caption 的「X」与「建议标签」的最后一个词）
   * ⇒ **空术语的候选必须出局**：2026-11-10 实测主版本有 3 个书对（[1][4][10]）的第一候选
   * `evidence.term === ''`，于是 caption 变成「讲到的「」，在 … 里接着讲」、建议标签尾巴留个 `/ `。
   * 为什么它在排序里会赢：`spec-to-impl` 那一类**先于**别的按 `term` 长度降序排 ⇒ 空术语只要落在
   * 这一类就会排第一。所以过滤要放在**选代表之前**，不是"选完再兜底"（兜底会静默挑一条没人引用的接缝）。 */
  const acc = all.filter((x) => {
    const term = String((x.evidence && x.evidence.term) || '').trim();
    return term !== '' && !NOISE.test(term);
  });
  const idx = Object.create(null);
  const docs = Object.create(null);
  projects.forEach((p) => {
    const name = String(p.name);
    /* 兼容两种入参形状：`{data: 文档}`（CLI 里的 store.read().data）与 `{data:{data: 根}}`（已解一层）。 */
    const doc = (p.data && p.data.data) ? p.data : { data: p.data };
    docs[name] = doc;
    ((doc.data && doc.data.children) || []).forEach((top) => {
      (function w(n) {
        if (!n) return;
        idx[name + '/' + n.id] = { chapter: String(top.topic || ''), topic: String(n.topic || '') };
        (n.children || []).forEach(w);
      })(top);
    });
  });
  /** 源节点上是否**已经**有指向目标的这条链（幂等与"现状"列的唯一判据） */
  const alreadyLinked = (projectName, nodeId, toProject, toId) => {
    const doc = docs[projectName];
    if (!doc) return false;
    const node = findNode(doc.data, nodeId);
    const links = (node && Array.isArray(node.links)) ? node.links : [];
    return links.some((l) => String(l.project) === toProject && String(l.id) === toId);
  };
  const groups = Object.create(null);
  acc.forEach((x) => {
    const a = String(x.from.project), b = String(x.to.project);
    const k = pairKey(a, b);
    (groups[k] = groups[k] || []).push(x);
  });
  const keys = Object.keys(groups).sort();
  return {
    ok: true,
    total: all.length,
    accepted: acc.length,
    rejected: all.length - acc.length,
    pairs: keys.map((k, i) => {
      const list = groups[k].slice().sort((x, y) => {
        const sx = x.kind === 'spec-to-impl' ? 0 : 1, sy = y.kind === 'spec-to-impl' ? 0 : 1;
        if (sx !== sy) return sx - sy;
        return String(y.evidence.term).length - String(x.evidence.term).length;
      });
      const r = list[0];
      const fa = familyOf(String(r.from.project)), fb = familyOf(String(r.to.project));
      const rule = (fa === 'protocol' && fb === 'impl') ? '前提依赖' : (fa === fb ? '主题递进' : '粒度递进');
      /* 方向：协议族在前（前提依赖），其余按项目名从小到大 —— 保证"从哪本 → 到哪本"稳定 */
      const from = (fa === 'protocol' && fb === 'impl') ? r.from : (String(r.from.project) <= String(r.to.project) ? r.from : r.to);
      const to = (from === r.from) ? r.to : r.from;
      const fc = idx[from.project + '/' + from.id] || { chapter: '?', topic: from.topic || '' };
      const tc = idx[to.project + '/' + to.id] || { chapter: '?', topic: to.topic || '' };
      return {
        no: i + 1, rule, count: list.length, term: String(r.evidence.term || ''),
        from: { project: from.project, id: from.id, topic: from.topic || fc.topic, chapter: fc.chapter },
        to: { project: to.project, id: to.id, topic: to.topic || tc.topic, chapter: tc.chapter },
        caption: '前置：' + (fc.chapter || '') + ' 讲到的「' + String(r.evidence.term || '') + '」，在 '
          + (tc.chapter || '') + ' 里接着讲（' + rule + '）',
        already: alreadyLinked(String(from.project), from.id, String(to.project), to.id)
      };
    })
  };
}

/** 写一个项目：**读 → 改 → 校验 + 原子写 + 版本闸门 + 变更日志**（与 `ctx.write` 同一个出口）。
 *  区别只是这里要按**多个项目**各写各的，而 `ctx.write` 绑死在"本命令的第一个位置参数"那个项目上。 */
function writeOne(ctx, name, fn) {
  const r = ctx.store.read(name);
  const data = JSON.parse(JSON.stringify(r.data));
  const res = fn(data);
  if (!res) return false;
  ctx.store.write(name, data, {
    expectVersion: r.version,
    writer: ctx.writer || 'cli:book-seams'     /* 变更账里能回答"是谁写的"（多会话协作的避让依据） */
  });
  return true;
}
function readAllBooks(ctx) {
  return BOOKS.filter((b) => fs.existsSync(path.join(ctx.PROJECTS_DIR, b, b + '.json')))
    .map((name) => ({ name: name, data: ctx.store.read(name).data }));
}

function backupProject(ctx, name) {
  const src = path.join(ctx.PROJECTS_DIR, name, name + '.json');
  /* 备份根 = **项目目录同级**的 `.review/book-seams-backup/`：生产里 `PROJECTS_DIR` 就是
   * `<仓库>/projects` ⇒ 落在 `<仓库>/.review/book-seams-backup/<项目>/<时间戳>.json`
   * （`.review/` 是本工程**唯一**的杂物区 —— 落工程根会被门禁 G8 判「顶层目录乱放」）；
   * 测试把 `PROJECTS_DIR` 指到 %TEMP% ⇒ 备份跟进去，**不往真实仓库里丢文件**
   * （"projects/ 与仓库只读"这条纪律对备份同样成立）。
   * ⚠️ 备份是**兜底**、不是唯一退路：`--undo` 自己重算该删哪条（不读备份），`.review` 被整目录删掉也不影响撤销。 */
  const backupRoot = path.join(path.dirname(ctx.PROJECTS_DIR), '.review', 'book-seams-backup');
  const dir = path.join(backupRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  const dst = path.join(dir, new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  fs.copyFileSync(src, dst);
  return path.relative(path.dirname(ctx.PROJECTS_DIR), dst);   /* 打印成仓库根相对路径（与文档里写的形状一致） */
}

/** 按项目分组（写盘与备份都以项目为单位） */
function groupByProject(items) {
  const by = Object.create(null);
  items.forEach((p) => { (by[p.from.project] = by[p.from.project] || []).push(p); });
  return by;
}

/** 把 `--pick` 解析成编号数组（不合法 ⇒ 响亮拒绝，不静默跳过） */
function parsePick(ctx, plan) {
  const pickRaw = ctx.args.pick;
  if (pickRaw === true) ctx.error('--pick 需要一个编号清单（如 --pick 1,3）');
  const want = String(pickRaw).split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => n > 0);
  if (!want.length) ctx.error('--pick 的编号清单是空的');
  const byNo = Object.create(null);
  plan.pairs.forEach((p) => { byNo[p.no] = p; });
  const unknown = want.filter((n) => !byNo[n]);
  if (unknown.length) ctx.error('这些编号不存在：' + unknown.join('、') + '（清单只有 1–' + plan.pairs.length + '）');
  return want.map((n) => byNo[n]);
}

module.exports = {
  run(ctx) {
    /* `--undo` 是同一个命令的撤回分支：在这里分派，避免为它再注册一条命令。 */
    if (ctx.args.undo) return module.exports.undo(ctx);
    const plan = buildPlan(readAllBooks(ctx));
    if (!plan.ok) ctx.error(plan.message || '清单算不出来');
    const asJson = !!ctx.args.json;
    const pickRaw = ctx.args.pick;
    /* `--list` 是"只看清单"的显式写法（不加参数就是它）。与 `--apply`/`--pick` 混用 ⇒ 响亮拒绝：
     * "想看清单"与"要写盘"是两件事，猜哪个优先就会有人以为自己在预览。 */
    if (ctx.args.list && (pickRaw !== undefined || ctx.args.apply)) {
      ctx.error('--list 只看清单：别和 --apply / --pick 一起用（要落盘就去掉 --list）');
    }

    /* ---------------- 清单：可勾选清单（默认就是它；也是 `--apply` 的预览） ---------------- */
    if (pickRaw === undefined) {
      if (asJson) {
        ctx.out(JSON.stringify({
          ok: true, pairsCount: plan.pairs.length, total: plan.total,
          accepted: plan.accepted, rejected: plan.rejected,
          pairs: plan.pairs, applyHint: 'book-seams --apply --pick <编号…>'
        }, null, 2));
        return;
      }
      ctx.out('书间接缝可勾选清单（' + plan.pairs.length + ' 个书对；候选 ' + plan.total
        + ' 条 → 采纳 ' + plan.accepted + '、驳回 ' + plan.rejected + ' 条泛词）');
      plan.pairs.forEach((p) => {
        ctx.out('');
        ctx.out('[' + p.no + '] ' + p.from.project + ' → ' + p.to.project + '   （' + p.rule + '，该对 ' + p.count + ' 条候选）');
        ctx.out('    理由：' + p.caption);
        ctx.out('    节点：' + p.from.project + '/' + p.from.id + ' → ' + p.to.project + '/' + p.to.id);
        ctx.out('    建议标签：接缝 / ' + p.rule + ' / ' + p.term);
        ctx.out('    现状：' + (p.already ? '目标链已存在（勾它不会重复写）' : '未写'));
      });
      ctx.out('');
      ctx.out('落盘：node cli/mm-cli.js book-seams --apply --pick <编号…>（**不 pick 一律不写**；写前自动备份）');
      return;
    }

    /* ---------------- `--apply --pick n,m`：只写勾中的 ---------------- */
    if (!ctx.args.apply) ctx.error('--pick 要和 --apply 一起用（只看清单不加 --apply）');
    const picked = parsePick(ctx, plan);
    const todo = picked.filter((p) => !p.already);
    const skipped = picked.filter((p) => p.already).map((p) => ({ no: p.no, reason: '目标链已存在' }));
    if (!todo.length) {
      if (asJson) ctx.out(JSON.stringify({ ok: true, wrote: [], skipped: skipped, backups: [] }, null, 2));
      else {
        ctx.out('勾中的书对都已经有这条链接，未重复写（盘上一个字节都没动）。');
        skipped.forEach((s) => ctx.out('  跳过 [' + s.no + ']：' + s.reason));
      }
      return;
    }

    const byProject = groupByProject(todo);
    const backups = [];
    const wrote = [];
    Object.keys(byProject).forEach((proj) => {
      const bak = backupProject(ctx, proj);
      backups.push(bak);
      ctx.out('备份：' + bak);
      const items = byProject[proj];
      writeOne(ctx, proj, (d) => {
        let added = 0;
        items.forEach((p) => {
          const node = findNode(d.data, p.from.id);
          if (!node) { ctx.error('节点不存在：' + proj + '/' + p.from.id); return; }
          const links = Array.isArray(node.links) ? node.links : (node.links = []);
          const dup = links.some((l) => String(l.project) === p.to.project && String(l.id) === p.to.id);
          if (dup) { skipped.push({ no: p.no, reason: '目标链已存在' }); return; }   // 幂等：同一条只写一次
          links.push({ project: p.to.project, id: p.to.id, caption: p.caption });
          added += 1;
          wrote.push({ no: p.no, project: proj, id: p.from.id, to: p.to.project + '/' + p.to.id, caption: p.caption });
        });
        return added;
      });
    });

    const undo = UNDO_HINT + wrote.map((d) => d.no).join(',');
    if (asJson) {
      ctx.out(JSON.stringify({ ok: true, wrote: wrote, skipped: skipped, backups: backups, undo: undo }, null, 2));
      return;
    }
    wrote.forEach((d) => {
      ctx.out('已写 [' + d.no + '] ' + d.project + '/' + d.id + ' → ' + d.to);
      ctx.out('    caption：' + d.caption);
    });
    skipped.forEach((s) => ctx.out('  跳过 [' + s.no + ']：' + s.reason));
    ctx.out(undo);
  },

  /** `--undo --pick n`：删掉由本命令写的那条链接（按 from 节点 + to 目标匹配，不误删别的链接） */
  undo(ctx) {
    const plan = buildPlan(readAllBooks(ctx));
    if (!plan.ok) ctx.error(plan.message || '清单算不出来');
    const asJson = !!ctx.args.json;
    const picked = parsePick(ctx, plan);
    /* 先看清"到底有没有要撤的"：没有就不造备份、不写盘（也不产生空变更）。 */
    const live = picked.filter((p) => p.already);
    if (!live.length) {
      if (asJson) ctx.out(JSON.stringify({ ok: true, removed: 0, backups: [] }, null, 2));
      else ctx.out('这些书对在盘上本来就没有那条链，未写、未备份。');
      return;
    }
    const byProject = groupByProject(live);
    const backups = [];
    let removed = 0;
    Object.keys(byProject).forEach((proj) => {
      backups.push(backupProject(ctx, proj));
      ctx.out('备份：' + backups[backups.length - 1]);
      const items = byProject[proj];
      writeOne(ctx, proj, (d) => {
        let n0 = 0;
        items.forEach((p) => {
          const node = findNode(d.data, p.from.id);
          if (!node || !Array.isArray(node.links)) return;
          const before = node.links.length;
          node.links = node.links.filter((l) => !(String(l.project) === p.to.project && String(l.id) === p.to.id));
          n0 += before - node.links.length;
        });
        removed += n0;
        return n0;
      });
    });
    if (asJson) {
      ctx.out(JSON.stringify({ ok: true, removed: removed, backups: backups }, null, 2));
      return;
    }
    ctx.out('已撤销 ' + removed + ' 条（按 from 节点 + 目标节点的组合匹配，不误删别的链接）');
  }
};
