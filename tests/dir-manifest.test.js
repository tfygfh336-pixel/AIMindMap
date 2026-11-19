/* ============================================================
 * tests/dir-manifest.test.js —— "清单 + mtime + size" 快照与差分（卡 tmwn0o2lb）
 * ------------------------------------------------------------
 * 这是"打开项目时自动检测绑定目录"的核心判据：只比清单，不读内容。
 * 覆盖：新增 / 修改 / 删除 / 未变、隐藏文件与 node_modules 跳过、上限截断、
 * 以及"第二次扫描没有变化 ⇒ diff 为空"（防误报）。
 * ============================================================ */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const m = require('../src/dir-manifest.js');

let root = null;

function write(rel, text, mtime) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, 'utf8');
  if (mtime) fs.utimesSync(abs, mtime / 1000, mtime / 1000);
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-manifest-'));
  write('a/笔记一.md', '# 一');
  write('a/笔记二.md', '# 二');
  write('a/子/日志.txt', 'log');
  write('imgs/x.png', 'png');
});

afterAll(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});

describe('scanManifest / diffManifest', () => {
  it('扫出来的路径是相对路径，且不含隐藏文件与 node_modules', () => {
    write('.hidden/secret.md', 'x');
    write('node_modules/pkg/index.js', 'x');
    const snap = m.scanManifest(root);
    expect(Object.keys(snap.files)).toContain('a/笔记一.md');
    expect(Object.keys(snap.files).some((p) => p.includes('.hidden'))).toBe(false);
    expect(Object.keys(snap.files).some((p) => p.includes('node_modules'))).toBe(false);
    expect(snap.truncated).toBe(false);
  });

  it('没有任何变化 ⇒ diff 为空（这条防的是"每次打开都报有更新"的误报）', () => {
    const a = m.scanManifest(root);
    const b = m.scanManifest(root);
    const d = m.diffManifest(a, b);
    expect(d.changedTotal).toBe(0);
    expect(d.unchanged).toBeGreaterThan(0);
  });

  it('新增 / 修改 / 删除 各能被认出来（按 mtime+size 判定）', () => {
    const before = m.scanManifest(root);
    write('a/新增.md', '# 新');
    write('a/笔记一.md', '# 一（改长了一点）');
    fs.unlinkSync(path.join(root, 'a/子/日志.txt'));
    const after = m.scanManifest(root);
    const d = m.diffManifest(before, after);
    expect(d.added).toContain('a/新增.md');
    expect(d.modified).toContain('a/笔记一.md');
    expect(d.deleted).toContain('a/子/日志.txt');
  });

  it('内容相同、只动 mtime ⇒ 记为"修改"（清单只认这两个数，符合预期）', () => {
    const before = m.scanManifest(root);
    const abs = path.join(root, 'a/笔记二.md');
    const t = Date.now() / 1000 + 60;
    fs.utimesSync(abs, t, t);
    const after = m.scanManifest(root);
    const d = m.diffManifest(before, after);
    expect(d.modified).toContain('a/笔记二.md');
  });

  it('第一次（没有旧清单）⇒ 全部算新增、unchanged 为 0（调用方据此"只建基线不提示"）', () => {
    const snap = m.scanManifest(root);
    const d = m.diffManifest(null, snap);
    expect(d.unchanged).toBe(0);
    expect(d.added.length).toBe(Object.keys(snap.files).length);
  });

  it('达到上限就停并标 truncated（宁可少报，不许拖死）', () => {
    const snap = m.scanManifest(root, { maxFiles: 2 });
    expect(snap.truncated).toBe(true);
    expect(Object.keys(snap.files).length).toBeLessThanOrEqual(2);
  });

  it('清单能落盘再读回来（跨进程用）', () => {
    const snap = m.scanManifest(root);
    const file = path.join(root, '..', path.basename(root) + '.manifest.json');
    fs.writeFileSync(file, JSON.stringify(snap), 'utf8');
    const back = m.readManifest(file);
    expect(back).toBeTruthy();
    expect(Object.keys(back.files).length).toBe(Object.keys(snap.files).length);
    fs.unlinkSync(file);
  });

  it('坏清单 ⇒ readManifest 返回 null（按"第一次"处理，不抛）', () => {
    const file = path.join(root, '..', 'bad-manifest.json');
    fs.writeFileSync(file, '{ not json', 'utf8');
    expect(m.readManifest(file)).toBeNull();
    fs.unlinkSync(file);
  });
});
