#!/usr/bin/env node
/**
 * scripts/intake-check.js —— **入库体检**（合并进主仓之前跑的一条命令）
 *
 * 它回答四个问题（每类都要能点名到具体文件/命令/字段，不许只说"有几处"）：
 *   A 新增源文件：`src/**` `renderer/**` `cli/**` 里存在、但 `docs/ARCHITECTURE.md` 的**登记表行**里没有的
 *   B 新增命令  ：《`cli/registry.js` 有》而《`docs/EXTENSIONS.md` §1.2 三级表没有》或《`docs/CLI.md` 里没有》
 *   C 新增字段  ：`src/schema.js` 的字段表有、`docs/DATA-FORMAT.md` 契约表没有的
 *   D 未生成物  ：`docs/CLI.md` / `docs/VERIFY.md` 与真值对不上（提示该跑哪条生成命令）
 *
 * 三条设计约束：
 *   1. **只读**：本脚本不写任何文件（没有 `--fix`）。要改就照它点名的位置人工/走生成命令改。
 *   2. **不重复实现判据**：能复用门禁自己的纯函数就复用（`parseStabilityTable` / 契约覆盖判定），
 *      免得"体检说没问题、门禁说有问题"—— 那是第二份会漂的副本。
 *   3. **不 spawn**：本机沙箱禁管道 stdio（台账 `T-059` ①），所有判定走 `require()` 进程内调用。
 *
 * 退出码：0 = 四类都干净；1 = 有欠账（逐条列出）；2 = 采不到真值（读不到 registry / schema / 文档）。
 * 用法：`node scripts/intake-check.js`（全跑）· `--only=files|commands|fields|artifacts`
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 目录 ⇒ 该登记到 ARCHITECTURE 的哪张表（建议值，不是判据） */
const TABLE_HINT = {
  'src': '§2.3 核心模块',
  'renderer': '§2.1 渲染层',
  'cli': '§2.2 / §2.3 命令层',
  'scripts': '§2.6 脚本层',
};
const SCAN_DIRS = ['src', 'renderer', 'cli', 'scripts'];

/* ---------------- A 新增源文件 ---------------- */

/** ARCHITECTURE 里"登记表行"的第一列：`| \`名字\` | …`（G8 ⑦ 的口径：只看表行，不看散文） */
function registeredNames(md) {
  const set = new Set();
  md.split(/\r?\n/).forEach((line) => {
    if (!/^\s*\|/.test(line)) return;
    const cells = line.split('|');
    if (cells.length < 3) return;
    const first = cells[1].replace(/\*\*/g, '');
    const re = /`([^`\n]+)`/g;
    let m;
    while ((m = re.exec(first)) !== null) {
      const raw = m[1].trim();
      set.add(raw);                                  // 完整相对路径（cli/commands/x.js）
      set.add(raw.split('/').pop());                 // 裸文件名（顶层表按文件名登记）
    }
  });
  return set;
}

function walkJs(dir, out) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  fs.readdirSync(abs, { withFileTypes: true }).forEach((e) => {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) return walkJs(rel, out);
    if (/\.js$/.test(e.name)) out.push(rel);
  });
  return out;
}

/** A 类：**复用门禁自己的** `checkModuleCoverage`（它就是"哪些 .js 没进登记表行"的权威判定，
 *  连整目录豁免（`scripts/smoke/*` / `scripts/vision/*` / `renderer/vendor/*`）都在它里面）。
 *  这里只额外补一句"建议登记到哪张表" —— 那句是人看的提示，不参与判定。
 *  ⚠️ 第一版我自己重写了一遍目录扫描 ⇒ 把 70 多个已豁免的 smoke 域全列成"未登记"（81 处假红）。
 *     这条注释就是留给下一个想"自己再扫一遍"的人：**别抄**，抄一次就漂一次。 */
function checkFiles(root, md) {
  const gate = require(path.join(ROOT, 'scripts', 'docs-registry-check.js'));
  const probs = gate.checkModuleCoverage(root, md) || [];
  return probs.map((p) => ({ rel: p.rel, table: TABLE_HINT[p.rel.split('/')[0]] || '（人工判断：父目录没有默认表）' }));
}

/* ---------------- B 新增命令 ---------------- */

/** 级别建议：数据读写/查询类（会被外部工具与 AI 依赖）⇒ 演进中；工程维护类 ⇒ 内部。
 *  刻意不写"猜"：这里只按名字前缀给建议，**最终以人判为准**（输出里带一句"建议"）。 */
const INTERNAL_PREFIX = /^(docs-gen|release|changelog|features|collab|ledger|debt|check|verify)/;
function suggestLevel(name) {
  return INTERNAL_PREFIX.test(name) ? '内部' : '演进中';
}

function checkCommands() {
  const gate = require(path.join(ROOT, 'scripts', 'docs-registry-check.js'));
  const registry = require(path.join(ROOT, 'cli', 'registry.js')).list().map((c) => c.name);
  const table = gate.parseStabilityTable(read('docs/EXTENSIONS.md'));
  if (!table) throw new Error('读不到 docs/EXTENSIONS.md §1.2 的稳定性三级表（采不到真值＝非 0 退出）');
  const cliMd = read('docs/CLI.md');
  const missing = [];
  registry.forEach((n) => {
    const inTable = table.cmds.has(n);
    const inCliDoc = new RegExp('`?' + n + '`?\\b').test(cliMd);
    if (inTable && inCliDoc) return;
    missing.push({ name: n, inTable: inTable, inCliDoc: inCliDoc, level: suggestLevel(n) });
  });
  return { missing, total: registry.length, tableCount: table.cmds.size };
}

/* ---------------- C 新增字段 ---------------- */

/** DATA-FORMAT 里"已经写进契约"的字段名：所有表格行第一列（裸名或 `` `名` `` 都算）。
 *  **不收**数据格式示例里的 JSON 键（那不算契约），也不收散文里提到的词。 */
function documentedFieldNames(md) {
  const set = new Set();
  md.split(/\r?\n/).forEach((line) => {
    if (!/^\s*\|/.test(line)) return;
    const cells = line.split('|');
    if (cells.length < 3) return;
    const first = cells[1].replace(/[`*]/g, '').trim();
    if (!/^[A-Za-z][\w.]*$/.test(first)) return;
    set.add(first);
    set.add(first.split('.').pop());                       // `meta.layout` 也记作 `layout`
  });
  return set;
}

/** 字段"算不算已写进契约"的三条口径（缺一条就会误报，实测栽过）：
 *  ① 表格行第一列**等于**它（`id` / `dir` …）；
 *  ② 表格行第一列**是它的子字段**（`meta.name` ⇒ 容器 `meta` 算已写 —— 容器本身不需要单独一行）；
 *  ③ 文档里出现**反引号包起来的它**（`` `items[]` `` / `` `detailMode` ``）—— 这条覆盖"本文档显式转指别的文档"
 *     的情形（`items[]` 与 `detailMode` 真源在 `docs/ITEM-MODEL.md`，DATA-FORMAT 里只留一句指针，不重复）。
 *     为什么不要求"表格行"：那样这 2 个字段会永远误报，而这正是体检最容易被当成"噪声"然后被关掉的原因。 */
function fieldDocumented(field, md, rowNames) {
  if (rowNames.has(field)) return true;
  for (const n of rowNames) if (n.indexOf(field + '.') === 0) return true;
  const re = new RegExp('`' + field + '(\\[\\])?`');
  return re.test(md);
}

/** C 类：**真值源是 `src/schema.js`**（`NODE_FIELDS` + `PROJECT_TOP_LEVEL_FIELDS`），不是门禁里那份常量副本。
 *  为什么不用门禁的 `SCHEMA_FIELDS`：那是**手抄的一份清单**（`[路径, 是否必填, 哪份文档]`），
 *  加字段的人只要忘了同步它，门禁依然是绿的 —— 而体检要问的正是"schema 里有、契约里没有"。
 *  ⚠️ 实测踩过：第一版直接复用门禁的判定 ⇒ 往 `NODE_FIELDS` 注入一个新字段，体检**没点名**（因为它读的是那份副本）。 */
function checkFields() {
  const schema = require(path.join(ROOT, 'src', 'schema.js'));
  const names = [].concat(
    (schema.NODE_FIELDS || []).map((f) => f.name),
    (schema.PROJECT_TOP_LEVEL_FIELDS || []).map((f) => f.name)
  );
  const dataFormat = read('docs/DATA-FORMAT.md');
  const documented = documentedFieldNames(dataFormat);
  const seen = new Set();
  const out = [];
  names.forEach((n) => {
    if (seen.has(n)) return;
    seen.add(n);
    if (!fieldDocumented(n, dataFormat, documented)) {
      out.push({ field: n, why: '`src/schema.js` 有 `' + n + '`，而 `docs/DATA-FORMAT.md` 既没有它的表格行、也没在正文里点名它' });
    }
  });
  return out;
}

/* ---------------- D 未生成物 ---------------- */

function checkArtifacts() {
  const out = [];
  // CLI.md：注册表里每条命令都要在生成物里出现（否则就是没重生成）
  const registry = require(path.join(ROOT, 'cli', 'registry.js')).list().map((c) => c.name);
  const cliMd = read('docs/CLI.md');
  const absent = registry.filter((n) => cliMd.indexOf(n) < 0);
  if (absent.length) out.push({ doc: 'docs/CLI.md', why: '缺命令 ' + absent.length + ' 条：' + absent.slice(0, 8).join('、'), fix: 'node cli/mm-cli.js docs-gen' });
  // VERIFY.md：在册的三个计数 vs 现场真值（`facts({noVitest:true})` 不跑 vitest ⇒ 不受本机限制）
  try {
    const facts = require(path.join(ROOT, 'scripts', 'doc-facts.js')).facts({ noVitest: true });
    const verify = read('docs/VERIFY.md');
    const pairs = [
      ['CLI 命令数', facts.commands],
      ['CLI 集成断言', facts.cliAssertions],
      ['冒烟断言', facts.smokeAssertions]
    ];
    pairs.forEach(([label, live]) => {
      const m = new RegExp('\\|\\s*' + label + '\\s*\\|\\s*(\\d+)\\s*\\|').exec(verify);
      if (!m) return out.push({ doc: 'docs/VERIFY.md', why: '读不到「' + label + '」那一行', fix: 'node scripts/doc-facts.js --write' });
      if (Number(m[1]) !== Number(live)) {
        out.push({ doc: 'docs/VERIFY.md', why: label + '：文档 ' + m[1] + ' vs 真值 ' + live, fix: 'node scripts/doc-facts.js --write' });
      }
    });
  } catch (e) {
    out.push({ doc: 'docs/VERIFY.md', why: '[采不到真值] ' + e.message, fix: 'node scripts/doc-facts.js --write' });
  }
  return out;
}

/* ---------------- 主流程 ---------------- */

function main(argv) {
  const only = (argv.find((a) => a.startsWith('--only=')) || '').slice(7);
  const want = (k) => !only || only === k;
  const md = read('docs/ARCHITECTURE.md');
  let debts = 0;
  const sections = [];

  if (want('files')) {
    const rows = checkFiles(ROOT, md);
    debts += rows.length;
    sections.push(['A 新增源文件（未登记）', rows.map((r) => '  · ' + r.rel + '  ⇒ 建议登记到 ' + r.table)]);
  }
  if (want('commands')) {
    const r = checkCommands();
    debts += r.missing.length;
    sections.push(['B 新增命令（表里缺 / 生成物缺） 注册表 ' + r.total + ' 条 · 三级表 ' + r.tableCount + ' 条',
      r.missing.map((x) => '  · `' + x.name + '` 三级表' + (x.inTable ? '有' : '**缺**') + ' · `docs/CLI.md`' + (x.inCliDoc ? '有' : '**缺**') + ' ⇒ 建议定级：' + x.level)]);
  }
  if (want('fields')) {
    const rows = checkFields();
    debts += rows.length;
    sections.push(['C 新增数据字段（契约缺行）', rows.map((x) => '  · `' + x.field + '` ⇒ 补 `docs/DATA-FORMAT.md` 的契约表行')]);
  }
  if (want('artifacts')) {
    const rows = checkArtifacts();
    debts += rows.length;
    sections.push(['D 未生成物 / 与真值不一致', rows.map((x) => '  · ' + x.doc + '：' + x.why + '  ⇒ 跑 `' + x.fix + '`')]);
  }

  console.log('== 入库体检（只读）==');
  sections.forEach(([title, lines]) => {
    console.log('\n[' + title + '] ' + (lines.length ? lines.length + ' 处' : '干净'));
    lines.forEach((l) => console.log(l));
  });
  console.log('\n合计欠账：' + debts + ' 处' + (debts ? ' ⇒ exit 1' : ' ⇒ 可合并'));
  return debts ? 1 : 0;
}

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error('[采不到真值] ' + (e && e.message ? e.message : String(e)));
    process.exit(2);
  }
}
module.exports = { checkFiles, checkCommands, checkFields, checkArtifacts, registeredNames, main };
