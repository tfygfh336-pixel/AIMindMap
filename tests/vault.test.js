/**
 * tests/vault.test.js —— 【W12】Obsidian 库直进：`src/doc-import.js` 的那一段纯逻辑
 * 运行：npx vitest run tests/vault.test.js
 *
 * 这一批的判据分两层：**产品真路径**在 `scripts/smoke/44-obsidian-vault.js`（真跑 CLI + 真读盘 +
 * 既有读命令对拍）；本文件盯的是那一层判据**背后的判定逻辑**，尤其是"哪个分档算哪一档"——
 * 那些分档一旦错，冒烟那边只会说"数量不对"，说不清是哪一条错了。
 *
 * 四个状态必须**可分辨**（B4c）：
 *   ① 目标存在            ⇒ 接上一条边（`linked` +1）；
 *   ② 目标不存在/认不出   ⇒ 进 `unresolved`（**不是**静默丢，也**不是**写一条悬空边）；
 *   ③ 同名多篇            ⇒ 进 `ambiguous`（**不挑一个**：挑错比不接更坏）；
 *   ④ 目标在库里、但不在本次范围 ⇒ 进 `unresolved` 并说明"库里**有**它"（与 ② 分开，修法不同）。
 *
 * 另有三条硬口径在这里钉死（它们在冒烟里不好造）：
 *   · **frontmatter** 剥掉之后正文一个字都不少（`body` 与"没有 frontmatter"时的输入一致）；
 *   · **围栏代码块里**的 `[[…]]` 一律不解析（那是代码，不是链接）；
 *   · **默认档**（不传 transform）与从前**逐字节相同** —— 用同一个目录跑两遍对拍字段。
 */
import { describe, it, expect, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { makeTmp, cleanupAll } from './_tmp-cleanup.js';

const require = createRequire(import.meta.url);
const docImport = require('../src/doc-import.js');
const schema = require('../src/schema.js');

/** 造一个临时 vault（**不碰真实 projects/**） */
function makeVault(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-vault-test-'));
  Object.keys(files).forEach((rel) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    if (files[rel] === null) { fs.mkdirSync(abs, { recursive: true }); return; }
    fs.writeFileSync(abs, files[rel], 'utf8');
  });
  return root;
}
function runVault(files, opts) {
  const root = makeVault(files);
  try {
    const scan = docImport.scanImportDir(root, { ext: ['.md'], vault: true });
    const r = docImport.applyVault(scan, Object.assign({
      project: 'p', at: '2026-01-01T00:00:00.000Z'
    }, opts || {}));
    return { root, scan, built: r.built, vault: r.vault };
  } finally { /* 调用方决定何时删；这里不删（下面统一 afterEach）*/ }
}
const tmpRoots = [];
function runVaultKeep(files, opts) {
  const out = runVault(files, opts);
  tmpRoots.push(out.root);
  return out;
}
function cleanup() {
  while (tmpRoots.length) {
    const r = tmpRoots.pop();
    try { fs.rmSync(r, { recursive: true, force: true }); } catch (e) { /* 清不掉不影响判据 */ }
  }
}
function allNodes(children) {
  const out = [];
  (function walk(n) { if (!n) return; out.push(n); (n.children || []).forEach(walk); })({ id: 'root', topic: 'root', children: children });
  return out;
}
const nodeByTopic = (children, topic) => allNodes(children).filter((n) => n.topic === topic)[0] || null;
const linksOf = (children) => {
  const out = [];
  allNodes(children).forEach((n) => (n.links || []).forEach((l) => out.push({ from: n.id, fromTopic: n.topic, link: l })));
  return out;
};

describe('【W12】frontmatter：解析（最小子集，边界写死）', () => {
  it('块级列表 + 行内列表 + 引号 + 注释都认；body 就是"去掉那一段之后"的正文', () => {
    const src = '---\ntags: [工具, 网络]\naliases:\n  - 主页\n  - 首页\n# 注释行\ntitle: "带 引号"\n---\n# 正文标题\n';
    const fm = docImport.parseFrontmatter(src);
    expect(fm.has).toBe(true);
    expect(fm.fields.tags).toEqual(['工具', '网络']);
    expect(fm.fields.aliases).toEqual(['主页', '首页']);
    expect(fm.fields.title).toBe('带 引号');
    expect(fm.body).toBe('# 正文标题\n');
    expect(fm.warns).toEqual([]);
  });

  it('没有 frontmatter ⇒ `body` 与入参**逐字节相同**（不许顺手改一个字）', () => {
    const src = '# 标题\n\n正文\n\n> 引用\n';
    const fm = docImport.parseFrontmatter(src);
    expect(fm.has).toBe(false);
    expect(fm.body).toBe(src);
  });

  it('只有开头的 `---` 没收尾 ⇒ 按"没有 frontmatter"处理，但**响亮记一笔**（不许静默当成有）', () => {
    const src = '---\ntags: [a]\n\n# 标题\n';
    const fm = docImport.parseFrontmatter(src);
    expect(fm.has).toBe(false);
    expect(fm.body).toBe(src);
    expect(fm.warns.length).toBe(1);
    expect(fm.warns[0]).toContain('没找到收尾');
  });

  it('认不出的行**跳过并记一笔**（不猜、也不把别人的值写进标签）', () => {
    const fm = docImport.parseFrontmatter('---\nnested:\n  a: 1\ntags: [x]\n---\nbody\n');
    expect(fm.fields.tags).toEqual(['x']);
    expect(fm.warns.length).toBeGreaterThan(0);
  });
});

describe('【W12】wiki 语法：三种变体 + 嵌入 + 代码块免疫', () => {
  const F = '```';
  const md = [
    '# 标题',
    '[[页]] 与 [[页|别名]] 与 [[页#节]] 与 [[页#一 段/子段|带别名]]',
    '单独片段：[[#本节标题]]',
    '嵌入：![[img.png]] 与 ![[笔记甲]]',
    F,
    '[[不该被识别]]  ![[也不该.png]]',
    F,
    '空：[[   ]]'
  ].join('\n');

  it('四种写法都解析成 token（目标 / 片段 / 别名各就各位），围栏里的一个都不认', () => {
    const r = docImport.convertWikiSyntax(md);
    const raw = r.tokens.map((t) => t.raw);
    expect(raw).toContain('[[页]]');
    expect(raw).toContain('[[页|别名]]');
    expect(raw).toContain('[[页#节]]');
    expect(raw).toContain('[[页#一 段/子段|带别名]]');
    expect(raw).toContain('[[#本节标题]]');
    expect(raw).toContain('![[img.png]]');
    expect(raw).toContain('![[笔记甲]]');
    expect(raw.some((s) => s.indexOf('不该被识别') >= 0)).toBe(false);
    expect(raw.some((s) => s.indexOf('也不该.png') >= 0)).toBe(false);
    const byRaw = {};
    r.tokens.forEach((t) => { byRaw[t.raw] = t; });
    expect(byRaw['[[页|别名]]'].display).toBe('别名');
    expect(byRaw['[[页|别名]]'].target).toBe('页');
    expect(byRaw['[[页#节]]'].heading).toBe('节');
    expect(byRaw['[[#本节标题]]'].target).toBe('');           // 只给片段 ⇒ 目标为空（在**本文**里找那个标题）
    expect(byRaw['[[#本节标题]]'].heading).toBe('本节标题');
    expect(byRaw['![[img.png]]'].kind).toBe('resource');       // 有扩展名 ⇒ 走**既有**资源行
    expect(byRaw['![[笔记甲]]'].kind).toBe('embed-note');      // 没扩展名 ⇒ 笔记嵌入（按链接处理）
  });

  it('正文转换：可见文字保留（别名优先），`[[…]]` 变成标准 Markdown 链接，代码块原样', () => {
    const r = docImport.convertWikiSyntax(md);
    expect(r.md).toContain('[页](mm-obsidian:%E9%A1%B5)');
    expect(r.md).toContain('[别名](mm-obsidian:%E9%A1%B5)');
    expect(r.md).toContain('[[不该被识别]]');       // 围栏里原样（它本来就是 markdown 代码块的内容）
    expect(r.md).toContain('![[也不该.png]]');
  });
});

describe('【W12】落点：links[]（既有字段）+ 分档可分辨', () => {
  const base = {
    '.obsidian/app.json': '{}',
    '甲.md': '# 甲\n\n## 小节\n\n正文\n',
    '子目录/乙.md': '# 乙\n\n## 外层\n\n### 深层\n\n正文\n'
  };

  it('① 接上：`[[甲]]` / `[[甲|别名]]` / `[[甲#小节]]` ⇒ 落在**发源笔记的节点**上，指向目标节点；带片段时指向**那个标题节点**', () => {
    const r = runVaultKeep(Object.assign({}, base, {
      '索引.md': '# 索引\n\n[[甲]] 与 [[甲|小甲]] 与 [[甲#小节]]\n'
    }));
    cleanup();
    const links = linksOf(r.built.children);
    const idx = nodeByTopic(r.built.children, '索引');
    const a = nodeByTopic(r.built.children, '甲');
    const sec = nodeByTopic(r.built.children, '小节');
    expect(links.length).toBe(3);
    expect(links.every((x) => x.from === idx.id)).toBe(true);
    expect(links.every((x) => x.link.project === 'p')).toBe(true);       // 同项目引用（schema 支持）
    expect(links.map((x) => x.link.id)).toEqual([a.id, a.id, sec.id]);
    expect(links.every((x) => typeof x.link.caption === 'string' && x.link.caption.length > 0)).toBe(true);
    expect(links[2].link.caption).toContain('小节');
  });

  it('② 目标不存在 ⇒ 进 `unresolved`（逐条点名）、**一条边都不写**；正文里那句话原样留着', () => {
    const r = runVaultKeep(Object.assign({}, base, {
      '索引.md': '# 索引\n\n[[根本没有这篇]]\n'
    }));
    cleanup();
    expect(linksOf(r.built.children).length).toBe(0);
    expect(r.vault.danglingTotal).toBe(1);
    expect(r.vault.dangling[0].raw).toBe('[[根本没有这篇]]');
    expect(r.vault.dangling[0].file).toBe('索引.md');
    expect(r.vault.linked).toBe(0);
    /* 正文**没丢**：那句链接文字仍在这棵树里。
     * ⚠️ 它落在**标题节点**（`# 索引` 生成的「索引正文」）的 detail 上，**不是**文件节点 ——
     * 文件节点只是"这篇笔记"的容器（落点契约见 `src/doc-import.js` 的 ⓪⁶ 段）⇒ 判据要遍历全树。 */
    const allDetail = allNodes(r.built.children).map((n) => String(n.detail || '')).join('\n');
    expect(allDetail).toContain('根本没有这篇');
  });

  it('③ 同名多篇 ⇒ 进 `ambiguous`（**不挑一个**），两个候选都点出来', () => {
    const r = runVaultKeep(Object.assign({}, base, {
      '索引.md': '# 索引\n\n[[同名]]\n',
      '一/同名.md': '# 同名\n',
      '二/同名.md': '# 同名二\n'
    }));
    cleanup();
    expect(linksOf(r.built.children).length).toBe(0);
    expect(r.vault.ambiguous.length).toBe(1);
    expect(r.vault.ambiguous[0].target).toBe('同名');
    expect(r.vault.ambiguous[0].hits.sort()).toEqual(['一/同名.md', '二/同名.md']);
  });

  it('④ 目标在库里、但这一批没导它（`only` 过滤）⇒ 与"不存在"分开报，且说清"库里有它"', () => {
    const files = Object.assign({}, base, {
      '索引.md': '# 索引\n\n[[甲]]\n'
    });
    const root = makeVault(files);
    tmpRoots.push(root);
    const scan = docImport.scanImportDir(root, { ext: ['.md'], vault: true });
    const only = new Set();                                 // 只导"索引.md"（甲.md 被排除）
    scan.files.forEach((f) => { if (f.rel === '索引.md') only.add(f.rel); });
    const r = docImport.applyVault(scan, { project: 'p', only: only });
    cleanup();
    expect(linksOf(r.built.children).length).toBe(0);
    expect(r.vault.dangling.length).toBe(1);
    expect(r.vault.dangling[0].why).toContain('甲.md');
    expect(r.vault.dangling[0].why).toContain('没有它');
  });

  it('自环（指向本文）不写成边，也**不静默**：如实进 unresolved', () => {
    const r = runVaultKeep(Object.assign({}, base, { '索引.md': '# 索引\n\n[[索引]]\n' }));
    cleanup();
    expect(linksOf(r.built.children).length).toBe(0);
    expect(r.vault.dangling[0].why).toContain('自己');
  });
});

describe('【W12】frontmatter 的落点：tags 进既有字段、aliases 参与解析', () => {
  it('`tags:`（行内/块级）与 `tag:`（单数键）都落到**那篇笔记的文件节点**；`#` 前缀被剥掉', () => {
    const r = runVaultKeep({
      '.obsidian/app.json': '{}',
      '甲.md': '---\ntags: [工具, "#网络"]\n---\n# 甲\n',
      '乙.md': '---\ntag: 单数键\n---\n# 乙\n'
    });
    cleanup();
    const a = nodeByTopic(r.built.children, '甲');
    const b = nodeByTopic(r.built.children, '乙');
    expect(a.tags).toEqual(['工具', '网络']);
    expect(b.tags).toEqual(['单数键']);
    expect(r.vault.taggedFiles).toBe(2);
    expect(r.vault.tags.sort()).toEqual(['单数键', '工具', '网络']);
  });

  it('`aliases` 当**候选名**：`[[别名]]` 能指到那篇笔记（别名本身不写进节点字段）', () => {
    const r = runVaultKeep({
      '.obsidian/app.json': '{}',
      '索引.md': '---\naliases: [主页]\n---\n# 索引\n',
      '甲.md': '# 甲\n\n[[主页]]\n'
    });
    cleanup();
    const links = linksOf(r.built.children);
    const idx = nodeByTopic(r.built.children, '索引');
    expect(links.length).toBe(1);
    expect(links[0].link.id).toBe(idx.id);
    expect(idx.aliases).toBe(undefined);            // 别名只在报告里（不落进数据）
    expect(r.vault.aliases).toEqual(['主页']);
  });

  it('别名解析**不受文件顺序影响**（别名写在后一篇里，前面的链接照样接得上）', () => {
    const r = runVaultKeep({
      '.obsidian/app.json': '{}',
      'a-先写的.md': '# 甲\n\n[[主页]]\n',
      'z-后写的.md': '---\naliases: 主页\n---\n# 索引\n'
    });
    cleanup();
    expect(linksOf(r.built.children).length).toBe(1);
  });
});

describe('【W12】默认档不变（不传 transform ⇒ 与 vault 那一路只差"解析"）', () => {
  const files = {
    '.obsidian/app.json': '{}',
    '甲.md': '# 甲\n',
    '索引.md': '---\ntags: [工具]\n---\n# 索引\n\n[[甲]] 一句\n'
  };

  it('同一个目录：vault 那一路有 links，**不给 --vault** 那一路一条都没有、tags 也没有', () => {
    const vaultRes = runVaultKeep(files);
    expect(linksOf(vaultRes.built.children).length).toBe(1);
    const idxV = nodeByTopic(vaultRes.built.children, '索引');
    expect(idxV.tags).toEqual(['工具']);
    expect(vaultRes.vault.linked).toBe(1);

    const root = makeVault(files);
    tmpRoots.push(root);
    const plainScan = docImport.scanImportDir(root, { ext: ['.md'] });      // **不传 vault**
    const plainBuilt = docImport.buildDirImportTree(plainScan, { tool: 'import-dir' });
    cleanup();
    expect(linksOf(plainBuilt.children).length).toBe(0);
    const idxP = nodeByTopic(plainBuilt.children, '索引');
    expect(idxP.tags).toBe(undefined);
    /* ⚠️ 这个夹具的正文以 `---` 开头 —— 默认档下它是一个**普通段落**（`markdownToTree` 的围栏只认
     *   ```/~~~ ⇒ 从那一行起被当代码收进 detail）。这不是本批引入的行为，本项只判"默认档**不解析**
     *   wiki 语法与 frontmatter"：没有 links、没有 tags，正文照旧一字不丢。 */
    expect(typeof idxP.detail).toBe('string');
    expect(idxP.detail.length).toBeGreaterThan(0);
  });

  it('默认档**不解析 wiki**：`[[甲]]` 原样留在正文里（一个字都没被改写）', () => {
    const root = makeVault({ 'note.md': '# 笔记\n\n[[甲]] 一句\n' });
    tmpRoots.push(root);
    const scan = docImport.scanImportDir(root, { ext: ['.md'] });
    const built = docImport.buildDirImportTree(scan, {});
    cleanup();
    expect(linksOf(built.children).length).toBe(0);
    const note = nodeByTopic(built.children, '笔记');
    // `convert.markdownToHtml` 只转义 `& < > "`（方括号不是 HTML 特殊字符）⇒ 这里就是原样的两个方括号
    expect(note.detail).toContain('[[甲]]');
    expect(note.detail).not.toContain('mm-obsidian');
    expect(nodeByTopic(built.children, '笔记').tags).toBe(undefined);
  });

  it('默认档**不走 transform**：源文件一个字节都没读过第二次（指纹算的是原样正文）', () => {
    const root = makeVault({ 'a.md': '# A\n' });
    tmpRoots.push(root);
    const scan = docImport.scanImportDir(root, { ext: ['.md'] });
    let called = 0;
    const built = docImport.buildDirImportTree(scan, { transform: (f, md) => { called += 1; return md; } });
    expect(called).toBe(1);
    expect(built.files).toBe(1);
    const scan2 = docImport.scanImportDir(root, { ext: ['.md'] });
    const plain = docImport.buildDirImportTree(scan2, {});
    cleanup();
    // 两个入口的**来源指纹**必须相同（同一个文件、同一份正文）
    expect(plain.entries[0].sha256).toBe(docImport.outlineSha256('# A\n'));
  });
});

describe('【W12】与既有契约相容：挂上 links 之后 `validate` 仍然通过', () => {
  it('同项目 links（`project` = 本次项目名）不是悬挂 —— schema 按"即将落盘的那份 data"判', () => {
    const r = runVaultKeep({
      '.obsidian/app.json': '{}',
      '甲.md': '# 甲\n\n[[乙]]\n',
      '乙.md': '# 乙\n\n[[甲]]\n'
    }, { project: 'proj-x' });
    cleanup();
    const data = {
      meta: { name: 'proj-x', author: '', version: '0.0.0', formatVersion: 2 },
      format: 'node_tree',
      data: { id: 'root', topic: 'proj-x', expanded: true, children: r.built.children }
    };
    const res = schema.validateProject(data, null, 'proj-x');
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(linksOf(r.built.children).length).toBe(2);
  });
});

describe('【W12】附件/图片 `![[…]]`：走**既有**资源行语法（不另写一套）', () => {
  it('转换出来的那一行就是 `markdown.resourceLine` 的输出（同一处语法 ⇒ 与导入导出成对）', () => {
    const markdown = require('../src/markdown.js');
    const r = docImport.convertWikiSyntax('# 带图\n\n![[assets/图.png]]\n');
    expect(r.md).toContain(markdown.resourceLine('file', 'assets/图.png', 'assets/图.png'));
    expect(r.tokens[0].kind).toBe('resource');
  });

  it('落不成项目内文件的那一条 ⇒ 报告里逐条点名（**不是**静默丢）', () => {
    const root = makeVault({ '带图.md': '# 带图\n\n![[没有这张图.png]]\n' });
    tmpRoots.push(root);
    const scan = docImport.scanImportDir(root, { ext: ['.md'], vault: true });
    const markdown = require('../src/markdown.js');
    const r = docImport.applyVault(scan, {
      project: 'p',
      resolveRefs: (baseDir, node) => {
        const rows = markdown.resolveImportRefs(node, { baseDir: baseDir, onMissing: 'detail', dryRun: true });
        return rows;
      }
    });
    cleanup();
    expect(r.vault.resourceUnresolved.length).toBe(1);
    expect(r.vault.resourceUnresolved[0].raw).toBe('没有这张图.png');
    expect(r.vault.resourceTotal).toBe(1);
  });
});

describe('【W12】库识别与目录边界', () => {
  it('`isVaultDir`：有 `.obsidian/` 才是库（文件同名不算）', () => {
    const a = makeVault({ '.obsidian/app.json': '{}' });
    const b = makeVault({ '.obsidian': 'not-a-dir' });
    const c = makeVault({ 'a.md': '# A\n' });
    tmpRoots.push(a, b, c);
    expect(docImport.isVaultDir(a)).toBe(true);
    expect(docImport.isVaultDir(b)).toBe(false);
    expect(docImport.isVaultDir(c)).toBe(false);
    cleanup();
  });

  it('`--vault` 时不导附件库目录（`assets/` / `attachments/`）—— 如实记进 `skippedDirs`，不计进跳过原因', () => {
    const files = { '.obsidian/app.json': '{}', 'a.md': '# A\n', 'assets/x.png': 'p', 'attachments/y.bin': 'b' };
    const root = makeVault(files);
    tmpRoots.push(root);
    const v = docImport.scanImportDir(root, { ext: ['.md'], vault: true });
    const p = docImport.scanImportDir(root, { ext: ['.md'] });        // 默认档：照旧当普通目录走查
    cleanup();
    expect(v.files.map((f) => f.rel)).toEqual(['a.md']);
    expect(v.skippedDirs).toEqual(['assets', 'attachments']);
    expect(v.counts['skip-dir']).toBe(undefined);
    expect(p.skippedDirs).toBe(undefined);
    /* 默认档：`assets/` / `attachments/` 是**普通目录** ⇒ 逐个走查、逐条说"里面没有可导入的文件"。
     * 判据用**排序后的字符串**比（数组比较对顺序的要求会随断言库实现变，字符串不会；
     * 而这里真正要钉的是"**每个**跳过原因都在、且**没有多出**一条"）。 */
    expect(p.skipped.map((s) => s.rel + ':' + s.reason).sort().join(' | '))
      .toBe(['.obsidian:hidden', 'assets:no-importable', 'assets/x.png:unsupported-ext',
        'attachments:no-importable', 'attachments/y.bin:unsupported-ext'].sort().join(' | '));
  });
});

/* ============================================================================
 * 【W12 收口】T-053 / T-054（2026-10-31）
 * ----------------------------------------------------------------------------
 * 为什么要在单测层补（而不是继续只靠冒烟 `scripts/smoke/44-obsidian-vault.js`）：
 *   · **T-053**：`--dry-run` 的"盘上零变化"在冒烟里只靠**间接前提**（"丙 的 dry-run 没动盘"
 *     这句话是后一条用例能跑的前提），**没有一条断言真的比过盘** ⇒ 谁把预览改成"先建项目"，
 *     盘上就会多出东西而**没有东西会红**。
 *   · **T-054**：幂等（同库重复导 ⇒ 拒绝并指名）只在冒烟里；它是**最容易被重构碰到**的一处
 *     （`origin` 指纹 / 目录清单指纹），必须有单测层判据。
 *
 * 判据面（都只看**可观测后果**，不看返回值形状）：
 *   · T-053：沙箱项目根的**逐文件**快照（相对路径 + 字节数 + sha256）跑前跑后逐字节相同；
 *     项目目录**没有**被建出来；＋**负例对照**（真导必须建出项目 json 与节点 —— 否则
 *     "零写盘"可能只是"这条命令什么都没做"的空转绿）。
 *   · T-054：第二次导**退出码非 0** 且报文**点名**"已经导入过" + 第一次的项目名；
 *     项目 json 的 sha256、节点/条目/图片/附件计数、以及"有没有第二个项目 json"全不变。
 *
 * ⚠️ 两个**口径**必须先说清（否则下一个人会以为是漏判）：
 *   ① 快照只收**文件**：任何一次 CLI 调用都会在项目根建一个空的 `.visits/`（既有的 visits
 *      记账目录，`list` 也会建）—— 它**不是** W12 写出来的东西，故不计入字节面；
 *   ② **已知缺陷 T-055**（不在本单修，`cli/` 与 `src/` 都在本单边界外）：**被拒的第二次导入
 *      仍会把 `![[…]]` 的资源复制进 `<新项目>/attachments/`** —— 因为 `applyVault` 在
 *      `cli/commands/project.js:1566` 就落地了资源，而幂等闸门在 `:1621-1635` 才判，
 *      于是拒绝发生在**复制之后**，留下**孤儿目录 + 资源副本**。本单只钉"节点/条目/资源
 *      计数与项目 json 不变"（T-054 的定义面）；"整个项目根一个字节都不多"这条更强的判据
 *      要等 T-055 修完再加，**现在加会让整条链红**。
 *
 * 为什么端到端用进程内 `invokeSync`（不起子进程）：本工程既有惯例（见
 * `tests/import-dir-refs.test.js:33`）—— 受限环境里管道 stdio 会 `EPERM` 假失败；
 * `invokeSync` 走的是**同一条 CLI 命令体**，判据不降级。
 * ========================================================================= */
const SANDBOX = makeTmp('mm-w12-sbx-');      // 项目根沙箱（`AI_MINDMAP_PROJECTS_DIR`）
const WORK = makeTmp('mm-w12-work-');        // vault 夹具目录
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;   // ← 必须在 require cli/main.js **之前**
const { invokeSync } = require('../cli/main.js');
const cliCore = require('../cli/core.js');
if (path.resolve(cliCore.PROJECTS_DIR) !== path.resolve(SANDBOX)) {
  throw new Error('项目根重定向未生效（cli/core.js 已被更早加载）：PROJECTS_DIR='
    + cliCore.PROJECTS_DIR + ' 期望=' + SANDBOX + ' —— 本文件拒绝运行，以免写进真实 projects/');
}

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x57, 0x31, 0x32]);
/** 真目录形式的 Obsidian 库：`.obsidian/` 是库标记；两篇 md（三条 wiki 变体）+ 一张根级图 */
function mkVaultDir(label) {
  const dir = path.join(WORK, label);
  fs.mkdirSync(path.join(dir, '.obsidian'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.obsidian', 'app.json'), '{ "legacyEditor": false }\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'pic.png'), PNG_BYTES);
  fs.writeFileSync(path.join(dir, '甲.md'), [
    '# 甲', '', '指向乙：[[乙]]', '带别名：[[乙|别名乙]]', '带片段：[[乙#小节]]', '', '嵌入图：![[pic.png]]', ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, '乙.md'), ['# 乙', '', '## 小节', '', '正文', ''].join('\n'), 'utf8');
  return dir;
}
const w12ProjDir = (name) => path.join(SANDBOX, name);
const w12ProjFile = (name) => path.join(w12ProjDir(name), name + '.json');
const w12Sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
/** 沙箱项目根的**逐文件**快照（相对路径 + 字节数 + sha256；空目录不收，口径见上面 ①） */
function snapshotProjectFiles() {
  const out = [];
  (function walk(dir) {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      const b = fs.readFileSync(p);
      out.push(path.relative(SANDBOX, p) + ' ' + b.length + ' ' + w12Sha256(b));
    }
  })(SANDBOX);
  return out;
}
/** 项目内的可观测计数（节点 / 图片 / 附件 / 关联 / 合计资源） */
function projectCounts(name) {
  const data = JSON.parse(fs.readFileSync(w12ProjFile(name), 'utf8')).data;
  const c = { nodes: 0, images: 0, files: 0, links: 0 };
  (function walk(n) {
    if (!n) return;
    c.nodes++;
    c.images += (n.images || []).length;
    c.files += (n.files || []).length;
    c.links += (n.links || []).length;
    (n.children || []).forEach(walk);
  })(data);
  return c;
}
const w12Run = (argv) => invokeSync(argv);

describe('【W12 收口】T-053 dry-run 零写盘 / T-054 幂等进单测', () => {
  afterAll(cleanupAll);

  it('T-053 · `import-dir --vault --dry-run` ⇒ 盘上逐文件字节不变、项目不建；但真导必须建（负例对照）', () => {
    const lib = mkVaultDir('dry');
    const before = snapshotProjectFiles();
    const r = w12Run(['import-dir', 'vault-dry', lib, '--vault', '--dry-run', '--json']);
    const after = snapshotProjectFiles();

    expect(r.code).toBe(0);
    const rep = JSON.parse(r.stdout);
    expect(rep.dryRun).toBe(true);
    expect(rep.vault && rep.vault.enabled).toBe(true);
    expect(rep.vault.files).toBe(2);                       // 两篇笔记都被扫到（预览的读数不是空的）
    expect(rep.vault.linked).toBe(3);                      // 三种 wiki 变体在预览里都接上了
    /* ⚠️ 这里**不**断言 stdout 里那句"只预览"：`--json` 的 stdout **只有那份 JSON**（多一行就解析不了）。
     * 那句话属于人读的档，判据不靠它 —— 零写盘靠下面两条**盘上**的断言。 */

    // ① 核心判据：盘上**逐文件**字节不变（多一个文件、改一个字节都会红）
    expect(after).toEqual(before);
    // ② 项目目录都没建出来（比"文件没变"更硬的一条）
    expect(fs.existsSync(w12ProjDir('vault-dry'))).toBe(false);

    /* ③ 负例对照（判别力的一半）：真导**必须**写盘。
     * 没有这一条，上两条可能只是"这条命令什么都没做"的空转绿。 */
    const r2 = w12Run(['import-dir', 'vault-real', lib, '--vault', '--json']);
    expect(r2.code).toBe(0);
    expect(fs.existsSync(w12ProjFile('vault-real'))).toBe(true);
    expect(projectCounts('vault-real').nodes).toBeGreaterThan(0);
  });

  it('T-054 · 同一份库连导两次 ⇒ 第二次被拒并指名；项目 json sha256 与节点/资源计数全不变', () => {
    const lib = mkVaultDir('idem');
    const r1 = w12Run(['import-dir', 'vault-idem', lib, '--vault', '--json']);
    expect(r1.code).toBe(0);
    const firstBytes = fs.readFileSync(w12ProjFile('vault-idem'));
    const firstCounts = projectCounts('vault-idem');
    expect(firstCounts.nodes).toBeGreaterThan(0);           // 第一次真导了东西（不是空项目）
    const afterFirst = snapshotProjectFiles();              // ← 第一次真导之后的**整盘**快照（T-055 的判据面）

    // 换个项目名再导同一个库：拦的必须是**指纹**，不是"名字撞了"
    const r2 = w12Run(['import-dir', 'vault-idem-2', lib, '--vault', '--json']);
    const said = (r2.stdout || '') + (r2.stderr || '');
    expect(r2.code).not.toBe(0);
    expect(said).toContain('已经导入过');                    // 点名"导过了"
    expect(said).toContain('vault-idem');                   // 且指名第一次落到哪个项目

    // 可观测后果：一个字节都不许变
    expect(w12Sha256(fs.readFileSync(w12ProjFile('vault-idem')))).toBe(w12Sha256(firstBytes));
    expect(projectCounts('vault-idem')).toEqual(firstCounts);
    // 也没有第二个项目 json（`--json` 的 stdout 之外，盘上同样不许有）
    expect(fs.existsSync(w12ProjFile('vault-idem-2'))).toBe(false);

    /* 【T-055】**拒绝是干净的**：整个项目根逐文件快照一个字节都不许多。
     * 修之前这条会红 —— 实测拒绝之后仍留下 `vault-idem-2/attachments/*.png`（孤儿资源副本），
     * 根因是 vault 的资源落地（`applyVault` 内）跑在幂等闸门之前。
     * 判别力：把闸门挪回建树之前/之后错位（即 `resolveRefs` 又带 `!!ctx.dryRun`）⇒ 这条必红，
     * 红在"新增 vault-idem-2/attachments/*.png"，而不是红在计数上。 */
    expect(snapshotProjectFiles()).toEqual(afterFirst);
  });
});
