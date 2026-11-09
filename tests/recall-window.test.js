/* ============================================================
 * tests/recall-window.test.js — 中文长问句的「汉字连续窗口」兜底（卡 tmw88rg1z）
 * ------------------------------------------------------------
 * 这张卡要证明的四件事，逐条落成断言：
 *   ① **算法只写一处**：`src/recall-window.js` 是唯一实现，`search` / `search-all` / `ask`
 *      三个命令都 require 它，且**没有**各自第二份窗口生成（结构断言，不是口头承诺）；
 *   ② 轮次顺序固定：汉字 8→4 字（长→短）→ 查询里显式写出的英文术语（TCP/TLS…）；
 *   ③ **不许凑**：3 字窗口不参与（实测「运行时」会命中「运行时间选项」）、语料没有就 0；
 *   ④ 确定性：同一查询两次同一集合（顺序也相同）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const rw = require('../src/recall-window.js');
const invokeSync = require('../cli/main.js').invokeSync;

const ROOT = process.cwd();
const corpus = (texts) => texts.map((t, i) => ({ key: 'n' + i, text: rw.normFace(t) }));

describe('A. 候选发现（plan）：轮次、黑名单、3 字不参与', () => {
  it('长窗口优先：语料里既有「拥塞控制」又有 tcp ⇒ 取 4 字那轮（不是 ascii 轮）', () => {
    const p = rw.plan('这本书里讲拥塞控制的是哪几节？TCP 呢', corpus(['3.6–3.7 拥塞控制原理与 TCP 拥塞控制']));
    expect(p.used).toBe(true);
    expect(p.kind).toBe('cn');
    expect(p.windowLen).toBe(4);
    expect(p.windows).toEqual(['拥塞控制']);
  });

  it('问句里显式写出的英文术语本身是检索词（TLS 在语料里 ⇒ ascii 轮接回）', () => {
    const p = rw.plan('这本书里讲 TLS 加密与证书的是哪几节？', corpus(['第 8 章 TLS：安全传输']));
    expect(p.used).toBe(true);
    expect(p.kind).toBe('ascii');
    expect(p.windows).toEqual(['tls']);
  });

  it('问句外壳不进候选（「什么是/这本书/列出/节点」这类窗口被丢掉）', () => {
    const wins = rw.windowsAt(rw.chineseRuns('这本书里讲的是什么？列出节点'), 4);
    expect(wins).not.toContain('这本书里');
    expect(wins).not.toContain('的是什么');
  });

  it('**3 字窗口不参与**：语料只有「运行时间选项」而问句要「运行时」⇒ 不接（宁漏不凑）', () => {
    const p = rw.plan('这本书里讲 Rust 异步运行时 Tokio 的调度器吗', corpus(['21.9. 运行时间选项', '4. 查看运行时状态']));
    expect(p.used).toBe(false);
    expect(rw.MIN_LEN).toBe(4);
  });

  it('语料里确实没有 ⇒ used:false、windows 空（不许凭空造候选）', () => {
    const p = rw.plan('Kubernetes 服务网格怎么做灰度', corpus(['第 3 章 传输层', 'TCP 拥塞控制']));
    expect(p.used).toBe(false);
    expect(p.windows).toEqual([]);
  });

  it('英文术语的两条限制：**小写/编号不算**（`W1这个…<tag>` 这类零结果针不许被救活）、≥3 字符', () => {
    /* 实测两个误伤源：集成断言的零结果针（`W1`/`W6` + `Date.now().toString(36)` 的 tag） */
    const tagged = corpus(['被 m3k9x2 标记的探针节点']);
    expect(rw.plan('W1这个词谁都不命中m3k9x2', tagged).used).toBe(false);
    expect(rw.plan('W6这个词谁都不命中w6abc', tagged).used).toBe(false);
    /* 大写缩写才算"用户点名的术语"：TLS / TCP / VLAN / SDN / MAC / QUIC */
    expect(rw.plan('这本书里讲 TLS 的', corpus(['第 8 章 TLS']))).toMatchObject({ used: true, windows: ['tls'] });
    /* 小写术语不接（宁漏不凑：接不回来就当没命中，不许硬拼） */
    expect(rw.plan('这本书里讲 tls 的', corpus(['第 8 章 TLS'])).used).toBe(false);
    expect(rw.asciiTerms('W1 与 tls 与 TCP 与 mac')).toEqual(['tcp']);
  });

  it('确定性：同一查询两次逐字节相同（顺序也相同）', () => {
    const q = '这本书里讲拥塞控制的是哪几节？';
    const c = corpus(['拥塞控制', '拥塞控制原理']);
    expect(JSON.stringify(rw.plan(q, c))).toBe(JSON.stringify(rw.plan(q, c)));
  });
});

describe('B. 救援（rescue）：只调引擎确认命中层的窗口，且调用次数封顶', () => {
  it('命中层的窗口各调一次引擎；顺序 = 窗口顺序（确定性）', () => {
    const calls = [];
    const r = rw.rescue('这本书里讲拥塞控制与慢启动的是哪几节', {
      corpus: corpus(['拥塞控制', '慢启动与拥塞避免']),
      search: (w) => { calls.push(w); return [{ nodeId: 'x-' + w, itemId: null }]; },
    });
    expect(r.used).toBe(true);
    expect(calls.length).toBe(r.calls);
    expect(r.hits.map((h) => h.nodeId)).toEqual(calls.map((w) => 'x-' + w));
    expect(r.groups.length).toBeGreaterThan(0);          // 证据段要知道"这条是哪个窗口接回来的"
    expect(r.groups[0].term).toBe(calls[0]);
  });

  it('调用次数封顶：窗口多于 maxCalls 时只确认前几个（不无限打引擎）', () => {
    const calls = [];
    const r = rw.rescue('拥塞控制慢启动拥塞避免快重传快恢复', {
      corpus: corpus(['拥塞控制', '慢启动', '拥塞避免', '快重传', '快恢复']),
      maxCalls: 2,
      search: (w) => { calls.push(w); return []; },
    });
    expect(calls.length).toBeLessThanOrEqual(2);
    expect(r.calls).toBeLessThanOrEqual(2);
  });

  it('语料没有 ⇒ 一次引擎都不调（救援不能变成"多打几次就有"）', () => {
    let n = 0;
    const r = rw.rescue('Kubernetes 服务网格怎么做灰度', { corpus: corpus(['TCP 拥塞控制']), search: () => { n += 1; return []; } });
    expect(r.used).toBe(false);
    expect(n).toBe(0);
    expect(r.hits).toEqual([]);
  });
});

describe('C. 语料（treeCorpus）：面与检索引擎同形，不造跨面拼接', () => {
  it('topic 与 detail **不拼接**：不会凭空造出「以太网帧」（实测踩过这个坑）', () => {
    const tree = { id: 'a', topic: '第6章 以太网', detail: '<p>帧结构与 MAC 地址</p>', children: [] };
    const c = rw.treeCorpus(tree);
    expect(c.map((x) => x.text).join('|')).not.toContain('以太网帧');
    // 默认档（不给 --full）只算 topic ⇒ detail 不进语料（引擎默认也不搜它）
    expect(c.length).toBe(1);
    // --full 档才把 detail 加进来（但仍是**单独一格**，不与 topic 拼接）
    const cf = rw.treeCorpus(tree, '', { full: true });
    expect(cf.length).toBe(2);
    expect(cf[1].text).toContain('帧结构');
  });

  it('条目化节点：items 逐个成格（前缀 = 项目名/节点id，跨库不串号）', () => {
    const tree = { id: 'n1', topic: 'TCP', items: [{ id: 'i1', html: '<p>三次握手</p>' }], children: [] };
    const c = rw.treeCorpus(tree, 'book-a');
    expect(c.map((x) => x.key)).toEqual(['book-a/n1', 'book-a/n1#i1']);
    expect(c[1].text).toBe('三次握手');
  });
});

describe('D. 算法只写一处（结构断言）', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  it('三个命令都 require src/recall-window.js，且各自**没有**第二份窗口生成', () => {
    ['cli/commands/project.js', 'cli/commands/dsh-ask.js'].forEach((rel) => {
      const src = read(rel);
      expect(src).toContain("require('../../src/recall-window.js')");
      expect(src).not.toContain('function cnWindows');        // 第二份窗口生成本身
      expect(src).not.toContain('function chineseRuns');
    });
    // 窗口生成与问句外壳黑名单的字面量只允许出现在这一个文件里
    const mod = read('src/recall-window.js');
    expect(mod).toContain('function windowsAt');
    expect(mod).toContain('function plan');
    expect(mod).toContain('function rescue');
  });

  it('`literal` 档在引擎一侧：item-index 里只有一处判"字面连续"的入口', () => {
    const ii = read('src/item-index.js');
    expect(ii).toContain('const literal = !!o.literal');
    expect(ii).toContain('const litOk =');                  // 判定本体：**只此一处**
    const uses = ii.split('litOk(').length - 1;             // 两个使用点：节点面 / 条目面
    expect(uses).toBe(2);
    expect(ii).toContain('literal ? faces.filter((x) => litOk(x.text)) : faces');
  });
});

/* ==========================================================================
 * E. 两个命令的端到端行为（`--no-heat`：不依赖本机热度日志，跑得更稳）
 * --------------------------------------------------------------------------
 * 锁四件事：① 长问句 0→非 0；② 反例仍 0（不许凑）；③ 本来有命中的查询**不触发**兜底
 * （= 排序/预算/输出一个字节都没动）；④ 有命中时的**顺序**与引擎逐条相同（排序键未变）。
 * ======================================================================== */
describe('E. 端到端：search / search-all 的中文长问句兜底', () => {
  const BOOK = path.join(ROOT, 'projects', 'book-net-topdown', 'book-net-topdown.json');
  const hasBook = fs.existsSync(BOOK);
  const LONG_Q = '这本书里讲拥塞控制的是哪几节？把节点标题和节点 id 列出来。';
  const MISS_Q = 'Kubernetes 服务网格怎么做灰度';
  const runJson = (args) => {
    const r = invokeSync(args.concat(['--json', '--no-heat']));
    return JSON.parse(String(r.stdout || '') + String(r.stderr || ''));
  };

  it('① search：整句 0 命中 ⇒ 兜底接回 td-ch3-cc（并如实报 windowLen/windows）', () => {
    if (!hasBook) return;
    const j = runJson(['search', 'book-net-topdown', LONG_Q, '--limit', '5']);
    expect(j.hitCount).toBeGreaterThan(0);
    expect(j.hits[0].nodeId).toBe('td-ch3-cc');
    expect(j.recallFallback).toBeTruthy();
    expect(j.recallFallback.windowLen).toBe(4);
    expect(j.recallFallback.windows).toEqual(['拥塞控制']);
  });

  it('② 反例：库里确实没有的长问句 ⇒ 仍 0 命中，且**不出现** recallFallback', () => {
    if (!hasBook) return;
    const j = runJson(['search', 'book-net-topdown', MISS_Q]);
    expect(j.hitCount).toBe(0);
    expect(j.hits).toEqual([]);
    expect(j.recallFallback).toBeUndefined();
  });

  it('③ 不退化：本来就有命中的查询**不触发**兜底（排序/预算/输出一个字节都没动）', () => {
    if (!hasBook) return;
    const j = runJson(['search', 'book-net-topdown', '拥塞控制']);
    expect(j.hitCount).toBeGreaterThan(0);
    expect(j.recallFallback).toBeUndefined();
  });

  it('④ 排序键未变：有命中时命中顺序 = 引擎 rankRows 的顺序（命令层没有二次重排）', () => {
    if (!hasBook) return;
    const j = runJson(['search', 'book-net-topdown', 'TCP']);
    const itemIndex = require('../src/item-index.js');
    const data = JSON.parse(fs.readFileSync(BOOK, 'utf8'));
    const direct = itemIndex.searchItems(data.data || data, { keyword: 'TCP', limit: 50, maxBytes: 65536 });
    expect(j.hits.map((h) => h.nodeId)).toEqual(direct.hits.map((h) => h.nodeId));
  });

  it('⑤ search-all：同一长问句跨库也 0→非 0', () => {
    if (!hasBook) return;
    const j = runJson(['search-all', LONG_Q, '--limit', '5', '--scope', 'book-net-topdown,comnet']);
    expect(j.hitCount).toBeGreaterThan(0);
    expect(j.recallFallback).toBeTruthy();
  });

  it('⑥ `ask --top-k` 未变：给了 k 就只喂 k 条（兜底层也守这个上限）', () => {
    if (!hasBook) return;
    const r = invokeSync(['ask', 'book-net-topdown', '--question', 'TCP 三次握手为什么是三次，不是两次？',
      '--kind', 'ask', '--evidence', '--no-skill-rules', '--verify-first', '0', '--top-k', '2', '--dry-run', '--json']);
    const j = JSON.parse(String(r.stdout || '') + String(r.stderr || ''));
    expect(j.presearch.fed.length).toBeLessThanOrEqual(2);
  });
});


