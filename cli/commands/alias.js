/* ============================================================
 * cli/commands/alias.js —— 别名表维护闭环（tmw4yy72t）
 * ------------------------------------------------------------
 *   alias list                      词 / 指向 / 依据 / 使用次数（= 库内标题含该指向词的节点数）
 *   alias add <别名> <指向词>        校验：空值 / 重复 / 指向不存在 都拒并给原因
 *   alias rm <别名>                 只删**用户加的**；内置条目拒删（保护别名表本体）
 *   alias suggest <词>              按历史用法给候选（内置别名 / TAGS 词表 / 库内标题），不引模型
 *
 * 用户加的别名存 `<userData>/aliases.json`（与工程内 .appdata 一致），
 * 检索时由 `src/aliases.js` 的 `setUserEntries()` 合并 —— 命中与排序逻辑不变。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const aliases = require('../../src/aliases.js');
const userDataMod = require('../../src/user-data-dir.js');
const vocab = require('../../src/vocab-terms.js');

function storeFile() {
  const rootDir = path.resolve(__dirname, '..', '..');
  const picked = userDataMod.resolveControlUserData({
    env: process.env, argv: process.argv, rootDir: rootDir, appData: process.env.APPDATA
  });
  return path.join(picked.dir, 'aliases.json');
}

function readStore() {
  try {
    const j = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    return Array.isArray(j.entries) ? j.entries : [];
  } catch (e) { return []; }
}
/* 【tmw5biymz】写盘只走**唯一出口** `src/data-store.js` 的 `writeFileAtomic`（tmp + fsync + rename 只在那一处）。
 * 这里原来自己写了一份 tmp+rename（第二实现）⇒ 已删；没有出口就显式抛错，不悄悄退回裸写。 */
function writeStore(ctx, entries) {
  const f = storeFile();
  const text = JSON.stringify({ version: 1, entries: entries }, null, 2) + '\n';
  if (!ctx || !ctx.store || typeof ctx.store.writeFileAtomic !== 'function') {
    throw new Error('写盘出口缺失：本次没有拿到 ctx.store.writeFileAtomic（不许自造原子写）');
  }
  ctx.store.writeFileAtomic(f, text);
}

/** 一次扫描全库：标题里含某个词的节点数（给"使用次数"与"指向是否存在"共用） */
function corpusIndex(ctx) {
  const names = fs.readdirSync(ctx.PROJECTS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const titles = [];
  names.forEach((n) => {
    const f = path.join(ctx.PROJECTS_DIR, n, n + '.json');
    if (!fs.existsSync(f)) return;
    try {
      const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
      (function walk(x) { titles.push(String(x.topic || '')); (x.children || []).forEach(walk); })(doc.data);
    } catch (e) { /* 坏项目跳过 */ }
  });
  return titles;
}
const hitsOf = (titles, term) => titles.filter((t) => t.toLowerCase().indexOf(String(term).toLowerCase()) >= 0).length;

function allEntries() {
  const builtin = aliases.list().map((e) => Object.assign({}, e, { builtin: true }));
  const user = readStore().map((e) => Object.assign({}, e, { builtin: false, why: e.why || '用户添加', ref: e.ref || 'aliases.json' }));
  return builtin.concat(user);
}

function table(rows) {
  const w = [18, 22, 10, 8];
  const line = (a, b, c, d) => String(a).padEnd(w[0]) + ' ' + String(b).padEnd(w[1]) + ' ' + String(c).padEnd(w[2]) + ' ' + d;
  const out = [line('词', '指向', '依据', '使用次数')];
  rows.forEach((r) => out.push(line(r.aliasText, r.term, r.whyShort, r.usage)));
  return out.join('\n');
}

module.exports = {
  alias(ctx) {
    const sub = String((ctx.args._ && ctx.args._[0]) || '').trim();
    const titles = corpusIndex(ctx);
    const entries = allEntries();

    if (sub === 'list' || sub === '') {
      const rows = entries.map((e) => ({
        aliasText: e.aliases.join('、'),
        term: e.term,
        whyShort: String(e.why || '').slice(0, 9),
        usage: hitsOf(titles, e.term)
      }));
      if (ctx.args.json) { ctx.outJson({ ok: true, count: rows.length, entries: rows }); return; }
      ctx.out('别名表：' + rows.length + ' 条（内置 ' + aliases.list().length + ' + 用户 ' + readStore().length + '）');
      ctx.out(table(rows));
      return;
    }

    if (sub === 'add') {
      const alias = String((ctx.args._ && ctx.args._[1]) || '').trim();
      const term = String((ctx.args._ && ctx.args._[2]) || '').trim();
      if (!alias) ctx.error('别名不能为空：用法 alias add <别名> <指向词>');
      if (!term) ctx.error('指向词不能为空：用法 alias add <别名> <指向词>');
      if (entries.some((e) => e.aliases.some((a) => a === alias))) {
        ctx.error('别名「' + alias + '」已存在（指向「' + entries.filter((e) => e.aliases.indexOf(alias) >= 0)[0].term + '」），不许重复添加');
      }
      if (!hitsOf(titles, term)) {
        ctx.error('指向不存在：库里没有任何节点的标题含「' + term + '」（先确认它确实在库里，再添加别名）');
      }
      const user = readStore();
      user.push({ term: term, aliases: [alias], why: '用户添加（alias add）', ref: 'aliases.json' });
      writeStore(ctx, user);
      ctx.out('已添加：' + alias + ' → ' + term + '（用户别名 ' + user.length + ' 条；检索时生效）');
      return;
    }

    if (sub === 'rm') {
      const alias = String((ctx.args._ && ctx.args._[1]) || '').trim();
      if (!alias) ctx.error('要删哪个别名？用法 alias rm <别名>');
      const user = readStore();
      const idx = user.findIndex((e) => e.aliases.indexOf(alias) >= 0);
      if (idx < 0) {
        const builtin = aliases.list().filter((e) => e.aliases.indexOf(alias) >= 0)[0];
        if (builtin) ctx.error('「' + alias + '」是**内置**别名（指向「' + builtin.term + '」），不能在这里删 —— 内置表单源在 src/aliases.js');
        ctx.error('没找到别名「' + alias + '」（用户别名表里没有它）');
      }
      const gone = user[idx];
      user.splice(idx, 1);
      writeStore(ctx, user);
      ctx.out('已删除：' + alias + ' → ' + gone.term + '（剩余用户别名 ' + user.length + ' 条）');
      return;
    }

    if (sub === 'suggest') {
      const word = String((ctx.args._ && ctx.args._[1]) || '').trim();
      if (!word) ctx.error('用法：alias suggest <词>');
      const out = [];
      aliases.list().forEach((e) => {
        if (e.aliases.some((a) => a.indexOf(word) >= 0 || word.indexOf(a) >= 0)) {
          out.push({ term: e.term, why: '内置别名里已有相近说法：' + e.aliases.join('、') });
        }
      });
      vocab.termsFor(word).forEach((t) => out.push({ term: t, why: 'TAGS 词表里的标签' }));
      titles.forEach((t) => {
        if (t.toLowerCase().indexOf(word.toLowerCase()) >= 0) out.push({ term: t, why: '库内标题命中（' + hitsOf(titles, t) + ' 个同名词节点）' });
      });
      const seen = new Set();
      const uniq = out.filter((x) => { if (seen.has(x.term)) return false; seen.add(x.term); return true; }).slice(0, 3);
      if (ctx.args.json) { ctx.outJson({ ok: true, word: word, candidates: uniq }); return; }
      if (!uniq.length) { ctx.out('没有候选：内置别名、TAGS 词表与库内标题里都没有含「' + word + '」的条目'); return; }
      ctx.out('「' + word + '」的候选（' + uniq.length + ' 条）：');
      uniq.forEach((x, i) => ctx.out('  ' + (i + 1) + '. ' + x.term + '  —— ' + x.why));
      return;
    }

    ctx.error('alias 只认 list / add / rm / suggest（收到 "' + sub + '"）');
  }
};
