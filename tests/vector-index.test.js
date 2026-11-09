/* ============================================================
 * tests/vector-index.test.js — 词法向量索引（`src/vector-index.js`）的单元测试
 * ------------------------------------------------------------
 * 判据口径（**期望值手算，不调产品同一个函数**）：
 *   · 分词：中文 bigram / 标点切断 / 英文小写；
 *   · 排序：与查询共享词项的文档在前；同分按文档顺序（不是"引擎恰好稳定"）；
 *   · 空查询 ⇒ 空结果（不许退化成"全返回"）；
 *   · 确定性：同一输入两次建索引 ⇒ 名次逐条相同（`--json` 两跑相同的前提）。
 * 不测"语义"—— 本模块没有语义能力，SB-09 那类零重叠查询它**应该**返回空。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { tokenize, buildIndex, search, rankIds, K1, B, TITLE_BOOST } from '../src/vector-index.js';

describe('A. 分词', () => {
  it('A1 中文按二元组切、标点切断、英文转小写', () => {
    // "硬中断、软中断与 NAPI" → 两段中文串：「硬中断」「软中断与」+ 英文 napi
    expect(tokenize('硬中断、软中断与 NAPI')).toEqual(['硬中', '中断', '软中', '中断', '断与', 'napi']);
  });

  it('A2 单字中文保留单字（不丢词）；空白与符号只是分隔符', () => {
    expect(tokenize('A 与 B')).toEqual(['a', '与', 'b']);
    expect(tokenize('')).toEqual([]);
    expect(tokenize(null)).toEqual([]);
  });
});

describe('B. 建索引与查询', () => {
  const DOCS = [
    { id: 'napi', title: '硬中断、软中断与 NAPI' },
    { id: 'zero', title: '零拷贝' },
    { id: 'buddy', title: '伙伴系统' }
  ];

  it('B1 共享词项的文档排第一（"中断下半部" 命中 "硬中断、软中断与 NAPI"）', () => {
    const idx = buildIndex(DOCS);
    const res = search(idx, '中断下半部');
    expect(res.length).toBeGreaterThan(0);
    expect(res[0].id).toBe('napi');
  });

  it('B2 一个词项都不共享 ⇒ 空结果（不假装命中）', () => {
    const idx = buildIndex(DOCS);
    expect(search(idx, '页面回收')).toEqual([]);
  });

  it('B3 空查询 ⇒ 空结果（不许退化成"全返回"）', () => {
    const idx = buildIndex(DOCS);
    expect(search(idx, '')).toEqual([]);
    expect(search(idx, '   ')).toEqual([]);
  });

  it('B4 同分按文档顺序（显式比较器，不靠 sort 的稳定性）', () => {
    const idx = buildIndex([{ id: 'first', title: '网络' }, { id: 'second', title: '网络' }]);
    expect(rankIds(idx, '网络')).toEqual(['first', 'second']);
  });

  it('B5 标题加权：同一条查询下，标题命中的文档压过正文命中的文档', () => {
    const idx = buildIndex([
      { id: 'body', title: '其他', body: '这里讲零拷贝' },
      { id: 'title', title: '零拷贝', body: '' }
    ]);
    expect(rankIds(idx, '零拷贝')[0]).toBe('title');
  });

  it('B6 limit 生效且不改变名次', () => {
    const idx = buildIndex(DOCS);
    const all = rankIds(idx, '中断');
    const two = rankIds(idx, '中断', 2);
    expect(two).toEqual(all.slice(0, 2));
  });
});

describe('C. 确定性（两跑逐条相同）', () => {
  it('C1 同一份文档建两次索引 ⇒ 名次完全相同', () => {
    const docs = [
      { id: 'a', title: '中断与 NAPI' },
      { id: 'b', title: '软中断' },
      { id: 'c', title: '中断下半部' }
    ];
    const r1 = rankIds(buildIndex(docs), '中断');
    const r2 = rankIds(buildIndex(docs), '中断');
    expect(r2).toEqual(r1);
  });
});

describe('D. 参数表（唯一一处）', () => {
  it('D1 BM25 参数与标题倍数在本文件钉住（改它们要有读数理由）', () => {
    expect(K1).toBe(1.2);
    expect(B).toBe(0.75);
    expect(TITLE_BOOST).toBe(3);
  });
});
