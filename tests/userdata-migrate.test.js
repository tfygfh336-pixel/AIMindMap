/**
 * tests/userdata-migrate.test.js —— 【tmw4pc14x】首次启动把旧 dsh-home 拷进来
 * 守四件事：①目标已初始化就不动 ②源不存在就跳过 ③正常拷（文件数/字节可核）
 * ④**源只读**（拷完源侧哈希不变）
 */
import { describe, it, expect, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const mig = require('../src/userdata-migrate.js');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-mig-'));
afterAll(() => { try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响结论 */ } });

const hashTree = (dir) => {
  const acc = [];
  (function w(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const q = path.join(d, e.name);
      if (e.isDirectory()) w(q);
      else acc.push(path.relative(dir, q) + ':' + crypto.createHash('sha256').update(fs.readFileSync(q)).digest('hex'));
    }
  })(dir);
  return crypto.createHash('sha256').update(acc.join('\n')).digest('hex');
};

describe('migrateDshHome', () => {
  it('源不存在 ⇒ skipped-no-source（不建目标目录）', () => {
    const r = mig.migrateDshHome({ from: path.join(ROOT, 'nope'), to: path.join(ROOT, 't1') });
    expect(r.action).toBe('skipped-no-source');
    expect(r.files).toBe(0);
  });

  it('目标已初始化（有 profiles）⇒ skipped-not-empty，一个文件都不写', () => {
    const to = path.join(ROOT, 't2');
    fs.mkdirSync(path.join(to, 'profiles', 'web'), { recursive: true });
    fs.writeFileSync(path.join(to, 'profiles', 'web', 'package.json'), '{}');
    const before = hashTree(to);
    const r = mig.migrateDshHome({ from: path.join(ROOT, 'src'), to });
    expect(r.action).toBe('skipped-not-empty');
    expect(hashTree(to)).toBe(before);
  });

  it('正常拷：文件数/字节数对得上，内容逐字节相同；**源不变**', () => {
    const from = path.join(ROOT, 'src');
    fs.mkdirSync(path.join(from, 'profiles', 'web'), { recursive: true });
    fs.mkdirSync(path.join(from, 'storages'), { recursive: true });
    fs.writeFileSync(path.join(from, 'profiles', 'web', 'a.json'), '{"a":1}');
    fs.writeFileSync(path.join(from, 'storages', 'b.json'), '{"b":2}');
    const srcHash = hashTree(from);
    const to = path.join(ROOT, 't3');
    const r = mig.migrateDshHome({ from, to });
    expect(r.action).toBe('copied');
    expect(r.files).toBe(2);
    expect(r.bytes).toBe(Buffer.byteLength('{"a":1}') + Buffer.byteLength('{"b":2}'));
    expect(hashTree(to)).toBe(srcHash);      // 内容一致
    expect(hashTree(from)).toBe(srcHash);    // 源只读证明
  });

  it('源里有链接 ⇒ 跳过并记在 skipped（不跟链接，与迁移 skill 同一口径）', () => {
    const from = path.join(ROOT, 'src2');
    fs.mkdirSync(from, { recursive: true });
    fs.writeFileSync(path.join(from, 'x.txt'), 'x');
    try { fs.symlinkSync(path.join(from, 'x.txt'), path.join(from, 'link.txt'), 'file'); } catch (e) { /* 无权限则跳过本断言 */ }
    const r = mig.migrateDshHome({ from, to: path.join(ROOT, 't4') });
    expect(r.action).toBe('copied');
    expect(r.files).toBe(1);
    if (fs.existsSync(path.join(from, 'link.txt'))) expect(r.skipped.length).toBeGreaterThanOrEqual(1);
  });
});

describe('relinkPlugins（迁移后补插件链接）', () => {
  it('plugins/<pkg> 有真身、node_modules 没有 ⇒ 建 junction；已有的不动', () => {
    const home = path.join(ROOT, 'h1');
    fs.mkdirSync(path.join(home, 'plugins', 'p-one'), { recursive: true });
    fs.writeFileSync(path.join(home, 'plugins', 'p-one', 'index.js'), 'x');
    fs.mkdirSync(path.join(home, 'profiles', 'node_modules'), { recursive: true });
    const r1 = mig.relinkPlugins(home);
    expect(r1.linked).toBe(1);
    const st = fs.lstatSync(path.join(home, 'profiles', 'node_modules', 'p-one'));
    expect(st.isSymbolicLink()).toBe(true);
    const r2 = mig.relinkPlugins(home);      // 再跑一次：不动
    expect(r2.linked).toBe(0);
    expect(r2.kept).toBe(1);
  });
  it('scoped 包（@scope/name）也能补', () => {
    const home = path.join(ROOT, 'h2');
    fs.mkdirSync(path.join(home, 'plugins', '@s', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(home, 'profiles', 'node_modules'), { recursive: true });
    const r = mig.relinkPlugins(home);
    expect(r.linked).toBe(1);
    expect(fs.lstatSync(path.join(home, 'profiles', 'node_modules', '@s', 'pkg')).isSymbolicLink()).toBe(true);
  });
});
