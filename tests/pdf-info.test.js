/**
 * tests/pdf-info.test.js —— 【tmw4la2zp】`pdf-info`（PDF 元数据摘要 + 逻辑切分）
 *
 * 守三件事：
 *   ① **摘要的数字与 helper 同源**（页数/标题数/层级分布直接来自 `stats`，不另算一份）；
 *   ② **切分按 `md` 的 # 层级 + `pages[i]`**，**不是**目录页那份 `toc`（这是最容易搞错的一处）；
 *   ③ **只读**：不写盘；物理切分明确不做（不产 PDF）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
const pdfReport = require('../src/pdf-report.js');
const mcp = require('../scripts/mcp-server.js');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const REAL_PDF = path.join(ROOT, 'projects', 'comnet', 'attachments', 'mumuhe9jafs5.pdf');

function run(argv) {
  const r = invokeSync(argv);
  return { code: r.code, out: String(r.stdout || '') + String(r.stderr || '') };
}
const json = (r) => { try { return JSON.parse(r.out); } catch (e) { return null; } };

/* helper 的 JSON 形状（夹具里手搓，跑得快且不依赖 pdfjs） */
const FIXTURE = {
  ok: true,
  source: 'text',
  md: [
    '# 顶层标题',
    '## 第一章',
    '### 1.1 小节',
    '## 第二章',
    '### 2.1 小节',
    '### 2.2 小节'
  ].join('\n'),
  pages: [1, 1, 2, 3, 4, 6],
  notes: ['剔除页眉 3 行'],
  stats: { pages: 8, chars: 1200, headings: 6, paragraphs: 20, levelCounts: { 1: 1, 2: 2, 3: 3 }, suspectPages: [7], repeatedLines: 3 },
  toc: { entries: [{ title: '1. 顶层标题', printedPage: null, page: 1, raw: '1. 顶层标题' }] }
};

describe('A 纯函数：摘要与切分', () => {
  it('A1 摘要数字与 helper 同源（页数/字数/标题/层级分布/可疑页/重复行都读 stats）', () => {
    const s = pdfReport.summarize(FIXTURE);
    expect(s.pages).toBe(8);
    expect(s.chars).toBe(1200);
    expect(s.headings).toBe(6);
    expect(s.outlineLevels).toEqual([1, 2, 3]);
    expect(s.suspectPages).toEqual([7]);
    expect(s.repeatedLines).toBe(3);
    expect(s.source).toBe('text');
    expect(s.tocEntries).toBe(1);
    expect(s.tocWithPrintedPage).toBe(0);
  });

  it('A2 切分按 `md` 的 # 层级 + `pages[i]`（**不是**目录页那份 toc）', () => {
    const s2 = pdfReport.splitsOf(FIXTURE, 2);
    expect(s2.why).toBe(null);
    expect(s2.sections.map((x) => x.title)).toEqual(['第一章', '第二章']);
    expect(s2.sections[0]).toMatchObject({ pageFrom: 1, pageTo: 2, headings: 2 });   // 第一章：1.1 → 到第二章起页 3 之前
    expect(s2.sections[1]).toMatchObject({ pageFrom: 3, pageTo: 8, headings: 3 });   // 末段到总页数
    const s3 = pdfReport.splitsOf(FIXTURE, 3);
    expect(s3.sections.map((x) => x.title)).toEqual(['1.1 小节', '2.1 小节', '2.2 小节']);
  });

  it('A3 那一层没有标题 ⇒ 如实说"切不出来、该换哪层"，不返回假分段', () => {
    const s = pdfReport.splitsOf(FIXTURE, 4);
    expect(s.sections).toEqual([]);
    expect(s.why).toContain('第 4 层没有标题');
  });

  it('A4 一个标题都没有 ⇒ 明说"可能没有文字层"', () => {
    const s = pdfReport.splitsOf({ md: '纯正文没有标题', pages: [] }, 2);
    expect(s.sections).toEqual([]);
    expect(s.why).toContain('没有文字层');
  });
});

describe('B 端到端（真库那份 30 页 PDF，只读）', () => {
  const hasPdf = fs.existsSync(REAL_PDF);
  it('B1 真跑：页数/层级/切分都出得来，且**不写盘**', () => {
    if (!hasPdf) return;                       // 真库没那份 PDF 就跳过（不假装通过）
    const before = fs.statSync(REAL_PDF).mtimeMs;
    const r = json(run(['pdf-info', REAL_PDF, '--split', '2', '--json']));
    expect(r, '必须给合法 JSON').toBeTruthy();
    expect(r.ok).toBe(true);
    expect(r.summary.pages).toBe(30);
    expect(r.split.sections.length).toBeGreaterThan(5);
    expect(r.split.sections[0]).toHaveProperty('pageFrom');
    expect(r.split.sections[0]).toHaveProperty('pageTo');
    expect(fs.statSync(REAL_PDF).mtimeMs).toBe(before);   // 只读：源文件没被碰
  });

  it('B2 不是 PDF / 文件不存在 ⇒ 响亮拒绝并给出路', () => {
    const notPdf = run(['pdf-info', 'README.md']);
    expect(notPdf.code).not.toBe(0);
    expect(notPdf.out).toContain('只认 .pdf');
    const noFile = run(['pdf-info', 'D:/绝不存在/x.pdf']);
    expect(noFile.code).not.toBe(0);
    expect(noFile.out).toContain('文件不存在');
  });
});

describe('C 登记口径', () => {
  it('C1 只读命令；MCP `pdf_info` 在册、必填 file、不挂 dry_run', () => {
    expect(core.WRITE_COMMANDS).not.toContain('pdf-info');
    expect(core.DRY_RUN_COMMANDS).not.toContain('pdf-info');
    const t = mcp.TOOLS.filter((x) => x.name === 'pdf_info')[0];
    expect(t).toBeTruthy();
    expect(t.inputSchema.required).toEqual(['file']);
    expect(t.inputSchema.properties.dry_run).toBeUndefined();
  });
});

/* 页数三源（卡 tmw54p5vb）：声明页数 / 实际页数 / 有文字层内容的页数。
 * 为什么单独锁：这三条最容易被写成"同一个数对同一个数"（页树 /Count 与 pdfjs numPages 恒等），
 * 那种判据永远不会红 ⇒ 必须用"书签路不许伪造文字层页数"这类断言把它钉住。 */
describe('D 页数三源：声明 / 实际 / 文字层可用', () => {
  const d = pdfReport.declaredPagesOf;

  it('D1 从文件名抽声明页数；抽不到就是 null（不猜）', () => {
    expect(d('D:/x/深入理解Linux网络-出版社样章24页.pdf')).toBe(24);
    expect(d('D:/x/样章8页.PDF')).toBe(8);
    expect(d('D:/x/mumuhe9jafs5.pdf')).toBe(null);
    expect(d('')).toBe(null);
    expect(d(undefined)).toBe(null);
  });

  it('D2 文字层路：textLayerPages = 页数 - 文字层过少的页', () => {
    const s = pdfReport.summarize({
      source: 'text', md: '', pages: [1, 2],
      stats: { pages: 3, chars: 500, headings: 2, paragraphs: 4, suspectPages: [2] },
      notes: []
    }, 'D:/x/无页数.pdf');
    expect(s.textLayerPages).toBe(2);
    expect(s.declaredPages).toBe(null);
  });

  it('D3 文字层全不可用 ⇒ textLayerPages=0 且必须出现"扫描件/OCR"提示', () => {
    const s = pdfReport.summarize({
      source: 'text', md: '', pages: [], stats: { pages: 4, chars: 10, headings: 0, paragraphs: 0, suspectPages: [1, 2, 3, 4] }, notes: []
    }, 'D:/x/a.pdf');
    expect(s.textLayerPages).toBe(0);
    expect(s.notes.join('|')).toContain('扫描件');
    expect(s.notes.join('|')).toContain('OCR');
  });

  it('D4 书签路：不许伪造文字层页数（必须 null + 说清"未评估"）', () => {
    const s = pdfReport.summarize({
      source: 'outline', md: '# a', pages: [1], stats: {}, notes: []
    }, 'D:/x/样章8页.pdf');
    expect(s.textLayerPages).toBe(null);
    expect(s.notes.join('|')).toContain('没有评估文字层');
  });

  it('D5 声明与实际不一致 ⇒ 必须点名两个数（"以实际为准"）', () => {
    const s = pdfReport.summarize({
      source: 'outline', md: '# a', pages: [1], stats: { pages: 1 }, notes: []
    }, 'D:/x/深入理解Linux进程与内存-出版社样章8页.pdf');
    expect(s.pages).toBe(1);
    expect(s.declaredPages).toBe(8);
    expect(s.notes.join('|')).toContain('文件名声明 8 页，实际 1 页');
  });

  it('D6 声明与实际一致 ⇒ 不出不一致提示（别制造假红）', () => {
    const s = pdfReport.summarize({
      source: 'text', md: '', pages: [1], stats: { pages: 30, chars: 28534, headings: 76, paragraphs: 320, suspectPages: [] }, notes: []
    }, 'D:/x/某书30页.pdf');
    expect(s.declaredPages).toBe(30);
    expect(s.notes.join('|')).not.toContain('不一致');
  });
});

/* 覆盖率体检（卡 tmw54p5xg）：三条指标唯一实现在 src/pdf-report.js 的 coverageOf。
 * 锁它是因为"单指标会撒谎"——页覆盖 94% 的那份正文只 1 页，标题 19 个的那份页码全丢。 */
describe('E 覆盖率体检：三条一起，缺一不判绿', () => {
  const cov = pdfReport.coverageOf;
  const TH = pdfReport.COVERAGE_THRESHOLDS;

  it('E1 阈值只有一处，且就是文档里那三个数', () => {
    expect(TH).toEqual({ pageFrom: 0.9, cover: 0.9, density: 1.0 });
  });

  it('E2 只有一级标题 ⇒ 自动回退第 1 层（不许因为层级选空就判"0 段"）', () => {
    const c = cov({ source: 'outline', md: '# A\n# B', pages: [1, 2], stats: { pages: 2, headings: 2, levelCounts: { 1: 2 }, suspectPages: [] }, notes: [] }, 2);
    expect(c.level).toBe(1);
    expect(c.sections).toBe(2);
  });

  it('E3 页码全丢 ⇒ pageFromRate 0 且 ok=false（这一份再怎么"标题多"也不许绿）', () => {
    const c = cov({ source: 'outline', md: '# a', pages: [], stats: { pages: 1, headings: 19, levelCounts: { 1: 1 }, suspectPages: [] }, notes: [] }, 2);
    expect(c.pageFromRate).toBe(0);
    expect(c.ok).toBe(false);
    expect(c.fails.join('|')).toContain('页码可得率');
  });

  it('E4 健康份：三条都够 ⇒ ok=true 且 fails 为空', () => {
    const md = '# A\n## A1\n## A2\n## A3\n## A4\n## A5';
    const c = cov({ source: 'text', md: md, pages: [1, 1, 2, 3, 4, 4],
      stats: { pages: 4, chars: 900, headings: 6, paragraphs: 10, levelCounts: { 1: 1, 2: 5 }, suspectPages: [] }, notes: [] }, 2);
    expect(c.ok).toBe(true);
    expect(c.fails).toEqual([]);
    expect(c.coverRate).toBe(100);
  });
});

/* 页数是 `?` 时必须说清为什么（卡 tmw54p5yp）：只甩问号 = 让人分不清"坏了"还是"本来就没有"。 */
describe('F 页码为 ? 时要给原因', () => {
  const sp = pdfReport.splitsOf;

  it('F1 书签没带页码 ⇒ segment.pageWhy 说"书签没带页码"（不再是裸 ?）', () => {
    const r = sp({ source: 'outline', md: '# A\n## B', pages: [], stats: { pages: 8 }, notes: [] }, 2);
    expect(r.sections.length).toBe(1);
    expect(r.sections[0].pageFrom).toBe(null);
    expect(r.sections[0].pageWhy).toContain('书签没带页码');
  });

  it('F2 总页数读不到 ⇒ 原因里点名"总页数读不到"', () => {
    const r = sp({ source: 'outline', md: '# A\n## B', pages: [2], stats: {}, notes: [] }, 2);
    expect(r.sections[0].pageWhy).toContain('总页数读不到');
  });

  it('F3 页码齐全时 pageWhy 必须是 null（不许无中生有）', () => {
    const r = sp({ source: 'text', md: '# A\n## B\n## C', pages: [1, 2, 4], stats: { pages: 5 }, notes: [] }, 2);
    expect(r.sections.length).toBe(2);
    expect(r.sections[0].pageFrom).toBe(2);
    expect(r.sections[0].pageWhy).toBe(null);
  });
});
