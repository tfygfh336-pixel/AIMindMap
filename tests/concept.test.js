/* ============================================================
 * tests/concept.test.js —— 概念目录后半：候选清单 + **逐条**建为节点（卡 tmwcejyyc）
 * ------------------------------------------------------------
 * 守的四件事：
 *   ① `src/concept-ignore.js`（本机忽略清单）：读不懂不崩、幂等加删、**刷新后读数不变**；
 *   ② `concept-promote` 单条：节点 +1、提及处补成链接（links 计数前后可对）、**幂等**；
 *   ③ 批量入口**不存在**：`--name "a,b"` 明确拒绝；`--dry-run` 一个字节都不写；
 *   ④ `concept-candidates` 与 `contents` 同一份口径（同一条概念在两边都出现），`--ignore` 只过滤显示。
 * 沙箱：`AI_MINDMAP_PROJECTS_DIR` 必须在 require cli/main.js **之前**生效（否则会写进真实 projects/）。
 * ============================================================ */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const IGN = require('../src/concept-ignore.js');

const SBX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-concept-sbx-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SBX;
const core = require('../cli/core.js');
const invokeSync = require('../cli/main.js').invokeSync;
if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SBX)) {
  throw new Error('项目根重定向未生效，拒绝运行（否则会写真实 projects/）：' + core.PROJECTS_DIR);
}

const P = 'concept-probe';
const leaf = (id, topic, extra) => Object.assign({ id, topic, children: [] }, extra || {});

function writeProbe() {
  const dir = path.join(SBX, P);
  fs.mkdirSync(dir, { recursive: true });
  const tree = {
    id: 'root', topic: '探针', expanded: true,
    children: [
      /* 概念自己有一个"落地节点"（`conceptCatalog` 的口径：概念名 = 标题去章节号；同名合并）——
       * 候选清单列的是**这些概念**，`concept-promote` 再给它建一个独立的概念页节点并把提及处连过去。 */
      leaf('c0', '拥塞控制', { detail: '<p>概念的落地页。</p>' }),
      leaf('a1', '笔记一', { detail: '<p>这里提到了拥塞控制的做法：先慢启动。</p>' }),
      leaf('a2', '笔记二', { detail: '<p>另一处也提到拥塞控制，还有快重传。</p>' }),
      leaf('a3', '笔记三', { detail: '<p>没有提到那个词。</p>' }),
    ],
  };
  const doc = { meta: { name: P, author: '', version: '0.19.0', formatVersion: 2, view: { x: 0, y: 0, s: 1 } }, format: 'node_tree', data: tree };
  fs.writeFileSync(path.join(dir, P + '.json'), JSON.stringify(doc, null, 2), 'utf8');
}

const run = (args) => {
  const r = invokeSync(args);
  const text = String(r.stdout || '') + String(r.stderr || '');
  let j = null;
  try { j = JSON.parse(text); } catch (e) { /* 文本档 */ }
  return { code: r.code, text: text, json: j };
};
/** 读盘：节点数 / 总 links 数 / 某概念节点 / 指向它的链接数 */
function snapshot(name) {
  const f = path.join(SBX, P, P + '.json');
  const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
  let nodes = 0, links = 0;
  const inLinks = [];
  (function walk(n) {
    nodes += 1;
    (n.links || []).forEach((l) => { links += 1; if (l && l.id === name) inLinks.push(String(n.id)); });
    (n.children || []).forEach(walk);
  })(doc.data);
  return { nodes: nodes, links: links, inLinks: inLinks.sort() };
}

describe('A. 忽略清单（src/concept-ignore.js）：本机偏好、读不懂不崩、刷新不变', () => {
  it('A1 parse：坏存档当空清单；字符串数组去重（大小写折叠）、保留原名与顺序', () => {
    expect(IGN.parse('not json')).toEqual([]);
    expect(IGN.parse('{"a":1}')).toEqual([]);
    expect(IGN.parse('["TCP","tcp","  TCP  ","",  123]')).toEqual(['TCP']);
  });

  it('A2 add/remove 幂等，serialize 两跑逐字节相同（刷新后读数不变）', () => {
    let list = [];
    list = IGN.add(list, '拥塞控制');
    list = IGN.add(list, '拥塞控制');
    expect(list).toEqual(['拥塞控制']);
    const s1 = IGN.serialize(list);
    expect(IGN.parse(s1)).toEqual(['拥塞控制']);
    expect(IGN.serialize(IGN.parse(s1))).toBe(s1);       // ⇐ "刷新后仍不出现"的判据：存档与解析稳定
    expect(IGN.has(IGN.parse(s1), ' 拥塞控制 ')).toBe(true);
    expect(IGN.remove(list, '拥塞控制')).toEqual([]);
    expect(IGN.remove([], '不存在')).toEqual([]);
  });

  it('A3 filterOut：按名字折叠过滤；名字缺失的条目原样保留（不误伤）', () => {
    const items = [{ name: 'TCP' }, { name: 'UDP' }, { name: '' }, {}];
    expect(IGN.filterOut(items, ['tcp'])).toEqual([{ name: 'UDP' }, { name: '' }, {}]);
  });
});

describe('B. 候选清单（concept-candidates）：与 contents 同一份口径 + --ignore 只过滤显示', () => {
  beforeAll(() => { writeProbe(); });

  it('B1 与 `contents` 同一份：两边都列出「拥塞控制」', () => {
    const cand = run(['concept-candidates', P, '--json']);
    const cont = run(['contents', P, '--json']);
    expect(cand.code).toBe(0);
    const names = (cand.json.items || []).map((x) => x.name);
    const contNames = (cont.json.items || []).map((x) => x.name);
    expect(names).toContain('拥塞控制');
    expect(contNames).toContain('拥塞控制');
  });

  it('B2 每条给 提及次数 与 项目列表（最多 3 个 + 等 N 个）', () => {
    const j = run(['concept-candidates', P, '--json']).json;
    const one = (j.items || []).find((x) => x.name === '拥塞控制');
    expect(one).toBeTruthy();
    expect(one.mentions).toBeGreaterThanOrEqual(2);
    expect(one.projectsText).toContain(P);
  });

  it('B3 `--ignore` 只过滤显示：该条从清单消失，但盘上数据一个字节不动', () => {
    const before = fs.readFileSync(path.join(SBX, P, P + '.json'), 'utf8');
    const j = run(['concept-candidates', P, '--ignore', '拥塞控制', '--json']).json;
    expect((j.items || []).some((x) => x.name === '拥塞控制')).toBe(false);
    expect(fs.readFileSync(path.join(SBX, P, P + '.json'), 'utf8')).toBe(before);
    expect(j.ignored).toEqual(['拥塞控制']);
  });
});

describe('D. 疑似标识符判定（src/concept-identifiers.js）：三条规则 + 白名单，只此一处', () => {
  const ID = require('../src/concept-identifiers.js');

  it('D1 卡片点名的三例：Makefile→疑似、IP 层→概念、TCP→概念（白名单）', () => {
    expect(ID.looksLikeIdentifier('Makefile')).toBe(true);   // 规则 a：全 ASCII、≤12、非白名单
    expect(ID.looksLikeIdentifier('IP 层')).toBe(false);     // 含中文 ⇒ 概念
    expect(ID.looksLikeIdentifier('TCP')).toBe(false);       // 白名单：缩写本身就是概念
    expect(ID.hit('Makefile')).toBe('a');
    expect(ID.hit('TCP')).toBe('');
  });

  it('D2 规则 b（常见编程词）与规则 c（单个全小写英文词）各自可达', () => {
    expect(ID.hit('list')).toBe('b');                        // 词表命中
    expect(ID.hit('call')).toBe('b');
    expect(ID.hit('internationalization')).toBe('c');        // >12 字符、全小写、单个英文词
    expect(ID.hit('OPEN')).toBe('b');                        // 词表大小写不敏感
  });

  it('D3 annotate 不删条目、只加标注；conceptFirst 只改顺序（组内保序）', () => {
    const items = [
      { name: 'Makefile', mentions: 9 }, { name: 'IP 层', mentions: 8 },
      { name: 'list', mentions: 7 }, { name: '拥塞控制', mentions: 6 },
    ];
    const ann = ID.annotate(items);
    expect(ann.length).toBe(4);                              // **一条都没删**
    const ordered = ID.conceptFirst(ann);
    expect(ordered.map((x) => x.name)).toEqual(['IP 层', '拥塞控制', 'Makefile', 'list']);
    expect(ordered[0].identifier).toBe(false);
    expect(ordered[2].identifier).toBe(true);
  });

  it('D4 白名单与词表各只有一处（导出即唯一来源）', () => {
    expect(ID.ABBREV_WHITELIST.length).toBeGreaterThan(30);
    expect(ID.CODE_WORDS).toContain('list');
    const fsx = require('node:fs');
    const src = fsx.readFileSync(require('node:path').join(process.cwd(), 'src', 'concept-identifiers.js'), 'utf8');
    expect(src).toContain('ABBREV_WHITELIST');
    // 别的文件不许再写一份同样的词表（否则就是"同一逻辑两处表达"）
    const others = ['cli/commands/concept.js', 'renderer/app-concepts.js'].map((p) => fsx.readFileSync(require('node:path').join(process.cwd(), p), 'utf8'));
    expect(others.some((t) => t.indexOf("'makefile'") >= 0)).toBe(false);
  });
});

describe('E. 开关读数（CLI）：默认只显示概念类，`--include-identifiers` 才全显示', () => {
  beforeAll(() => {
    /* 探针里再加一个"疑似标识符"概念（`makefile`）+ 一处提及，用来验"默认不显示 / 开了才显示" */
    const f = path.join(SBX, P, P + '.json');
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
    doc.data.children.push(leaf('mk0', 'makefile', { detail: '<p>这一段在讲 makefile 怎么写。</p>' }));
    /* 让「makefile」有提及（否则 mentions=0，压根进不了候选清单 —— 实测这个坑） */
    const a3 = doc.data.children.find((n) => n.id === 'a3');
    a3.detail = '<p>没有提到那个词，但提到了 makefile。</p>';
    fs.writeFileSync(f, JSON.stringify(doc, null, 2), 'utf8');
  });

  it('E1 默认：疑似标识符不显示；带开关：条数回到全部', () => {
    const def = run(['concept-candidates', P, '--json', '--limit', '50']).json;
    const all = run(['concept-candidates', P, '--json', '--limit', '50', '--include-identifiers']).json;
    expect(def.items.some((x) => x.name === 'makefile')).toBe(false);
    expect(all.items.some((x) => x.name === 'makefile')).toBe(true);
    expect(def.total).toBeLessThan(all.total);                 // 582 → N → 582 的同一条判据
    expect(all.identifiers).toBeGreaterThanOrEqual(1);
    expect(all.includeIdentifiers).toBe(true);
  });

  it('E2 全显示时概念类在前、标识符在后，且条目带 `[疑似标识符]` 依据字段', () => {
    const all = run(['concept-candidates', P, '--json', '--limit', '50', '--include-identifiers']).json;
    const names = all.items.map((x) => x.name);
    const firstId = names.findIndex((n) => n === 'makefile');
    const lastConcept = names.lastIndexOf('拥塞控制');
    expect(firstId).toBeGreaterThan(lastConcept);              // 标识符在概念之后
    expect(all.items[firstId].identifier).toBe(true);
  });
});

describe('C. 单条建为节点（concept-promote）：节点 +1、提及处变链接、幂等、拒绝批量', () => {
  const NODE_ID = 'concept-' + require('../src/mentions.js').shortHash(P + '/拥塞控制');

  it('C0 `--dry-run` 一个字节都不写（先给改前读数）', () => {
    const before = snapshot(NODE_ID);
    const r = run(['concept-promote', P, '--name', '拥塞控制', '--dry-run', '--json']);
    expect(r.code).toBe(0);
    const after = snapshot(NODE_ID);
    expect(after.nodes).toBe(before.nodes);
    expect(after.links).toBe(before.links);
  });

  it('C1 真跑：节点 +1、两处提及各补一条链接、caption 说明来源', () => {
    const before = snapshot(NODE_ID);
    const r = run(['concept-promote', P, '--name', '拥塞控制', '--json']);
    expect(r.code).toBe(0);
    const after = snapshot(NODE_ID);
    expect(after.nodes).toBe(before.nodes + 1);                 // 节点 +1
    expect(after.links).toBe(before.links + r.json.linked);     // links 增量 = 回执里说的数
    expect(r.json.linked).toBeGreaterThanOrEqual(2);
    expect(after.inLinks).toEqual(['a1', 'a2']);                // 两处提及都指向新节点
    const doc = JSON.parse(fs.readFileSync(path.join(SBX, P, P + '.json'), 'utf8'));
    const a1 = doc.data.children.find((n) => n.id === 'a1');
    expect(a1.links[0].caption).toContain('概念目录：拥塞控制');
  });

  it('C2 幂等：再跑一次 ⇒ 节点不增、链接不增、回执说"早已连过"', () => {
    const before = snapshot(NODE_ID);
    const r = run(['concept-promote', P, '--name', '拥塞控制', '--json']);
    expect(r.code).toBe(0);
    expect(r.json.created).toBe(false);
    expect(r.json.linked).toBe(0);
    expect(r.json.alreadyLinked).toBeGreaterThanOrEqual(2);
    const after = snapshot(NODE_ID);
    expect(after.nodes).toBe(before.nodes);
    expect(after.links).toBe(before.links);
  });

  it('C3 拒绝批量：`--name "A,B"` 明确报错且不写盘', () => {
    const before = snapshot(NODE_ID);
    const r = run(['concept-promote', P, '--name', '拥塞控制,快重传']);
    expect(r.code).not.toBe(0);
    expect(r.text).toContain('批量');
    const after = snapshot(NODE_ID);
    expect(after.nodes).toBe(before.nodes);
    expect(after.links).toBe(before.links);
  });

  it('C4 不存在的概念 ⇒ 明确报错并给相近词（不静默建空节点）', () => {
    const before = snapshot(NODE_ID);
    const r = run(['concept-promote', P, '--name', '根本不存在的概念xyz']);
    expect(r.code).not.toBe(0);
    expect(r.text).toContain('没有这个概念');
    expect(snapshot(NODE_ID).nodes).toBe(before.nodes);
  });
});

