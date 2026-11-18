/* ============================================================
 * tests/file-kind.test.js — "哪个变化值得提示"的判据（卡 tmwlvlmwh）
 * ------------------------------------------------------------
 * 背景：绑定目录里混着大量素材时，`--check` 会报出上千条"新增"。
 * 提示只报**笔记类**（.md/.markdown），素材（日志/文档/图片）只进读数。
 * 判据只有一处：`src/doc-import.js` 的 `classifyBindingFileKind`。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const docImport = require('../src/doc-import.js');

const kindOf = (p) => docImport.classifyBindingFileKind(p).kind;

describe('classifyBindingFileKind', () => {
  it('手写笔记（.md / .markdown）⇒ note（值得提示）', () => {
    expect(kindOf('M1/Week1/openwrt.md')).toBe('note');
    expect(kindOf('notes/大纲.markdown')).toBe('note');
    expect(docImport.BINDING_NOTIFY_KINDS).toEqual(['note']);
  });

  it('纯文本（.txt/.text）⇒ log（素材侧，不提示）', () => {
    expect(kindOf('serial/串口log.txt')).toBe('log');
    expect(kindOf('a/b.text')).toBe('log');
  });

  it('文档 / 视频入口（.docx/.pdf/.m3u8）⇒ doc（素材侧）', () => {
    expect(kindOf('手册/规格书.pdf')).toBe('doc');
    expect(kindOf('curriculum/第1课.docx')).toBe('doc');
    expect(kindOf('video/index.m3u8')).toBe('doc');
  });

  it('图片 / 附件 ⇒ asset（素材侧）', () => {
    expect(kindOf('imgs/a.png')).toBe('asset');
    expect(kindOf('imgs/b.JPG')).toBe('asset');
    expect(kindOf('pack.zip')).toBe('asset');
  });

  it('不认识的扩展名 ⇒ other（也算素材侧，不提示）', () => {
    expect(kindOf('scripts/run.py')).toBe('other');
    expect(kindOf('Makefile')).toBe('other');
  });

  it('大小写与反斜杠都不影响判定', () => {
    expect(kindOf('A\\\\B\\\\NOTE.MD')).toBe('note');
    expect(kindOf('A\\B\\note.Md')).toBe('note');
  });

  it('三类（note/log/doc）合起来覆盖可导入的扩展名 —— 分类不是白名单拍脑袋', () => {
    /* IMPORTABLE_EXT 的每一项都必须被判成 note/log/doc 之一（不能落到 other） */
    const importable = ['.md', '.markdown', '.txt', '.text', '.docx', '.pdf', '.m3u8'];
    for (const ext of importable) {
      const k = kindOf('x' + ext);
      expect(['note', 'log', 'doc'], ext + ' 应属于 note/log/doc 之一，实际 ' + k).toContain(k);
    }
  });

  it('每个 kind 都有中文说明（读数里能直接给人看）', () => {
    for (const k of ['note', 'log', 'doc', 'asset']) {
      expect(typeof docImport.BINDING_KINDS[k]).toBe('string');
      expect(docImport.BINDING_KINDS[k].length).toBeGreaterThan(0);
    }
  });
});
