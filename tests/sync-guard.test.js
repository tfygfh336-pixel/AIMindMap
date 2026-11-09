/* 同步前体检 + 写盘调用形态（卡 tmw5bxcqc 衍生）
 * 两条判据都来自同一次真实事故：`fs.writeFileSync(path, 'utf8')` 把文件写成 4 字节，
 * 没有前置检查的同步工具再把它忠实复制成两份。 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const G = require('../scripts/sync-guard.js');
const ROOT = path.resolve(__dirname, '..');

function tmpWith(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-syncguard-'));
  const f = path.join(dir, 'x.js');
  fs.writeFileSync(f, content, 'utf8');
  return { dir, f };
}

describe('同步前体检（scripts/sync-guard.js）', () => {
  it('拒绝：4 字节、内容恰是编码名「utf8」（事故指纹）', () => {
    const { dir, f } = tmpWith('utf8');
    const r = G.checkFile(f);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('编码名');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('拒绝：< 200 B 的碎片（哪怕内容不是编码名）', () => {
    const { dir, f } = tmpWith('module.exports = {}');
    expect(G.checkFile(f).ok).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('放行：正常大小的源文件', () => {
    const body = '// ' + 'x'.repeat(300) + '\nmodule.exports = 1;\n';
    const { dir, f } = tmpWith(body);
    expect(G.checkFile(f).ok).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('真仓库：本卡涉及的三个文件都能通过体检', () => {
    for (const rel of ['scripts/collateral-check.js', 'scripts/reopen-track.js', 'main.js']) {
      const r = G.checkFile(path.join(ROOT, rel));
      expect(r.ok, rel + ' 体检不过：' + r.reason).toBe(true);
    }
  });

  it('判别力：把 collateral-check 复制成 4 字节「utf8」⇒ 必须拒绝', () => {
    const { dir, f } = tmpWith('utf8');
    expect(G.checkFile(f).ok).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

/* ② 写坏形态的静态判据：`writeFileSync(path, 'utf8')` —— 第二参是**编码**、没有内容。
 *    这种调用在 JS 里语法完全合法（写进去的就是 'utf8' 这四个字符），所以只能机械扫形态。 */
function codeFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) codeFiles(p, out);
    else if (/\.(js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('写盘调用形态：不许再出现「第二参是编码名、没有内容」', () => {
  const SURFACES = ['scripts', 'src', 'cli', 'renderer', 'tests'].map((d) => path.join(ROOT, d));
  const ENC = '(?:utf8|utf-8|ascii|latin1|binary|base64|hex|ucs2|utf16le)';
  // 只认"恰好两个实参、且第二实参就是编码名字面量"的形态
  const BAD = new RegExp('writeFile(?:Sync)?\\s*\\(\\s*[^,()]+,\\s*[\'"]' + ENC + '[\'"]\\s*\\)', 'g');

  it('真仓库：0 处这种调用', () => {
    const hits = [];
    for (const root of SURFACES) {
      if (!fs.existsSync(root)) continue;
      for (const f of codeFiles(root)) {
        const rel = path.relative(ROOT, f).split(path.sep).join('/');
        if (rel === 'scripts/sync-guard.js' || rel === 'tests/sync-guard.test.js') continue;   // 判据自己的说明文字不算
        /* 另一份截断防护测试（qa 的 tests/truncation-guard.test.js）里把坏形态当**夹具字符串**，
         * 那是"被扫描的对象"，不是真实写盘调用 ⇒ 跳过夹具文件（它自己也守同一件事）。 */
        if (/truncation-guard/.test(rel)) continue;
        const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        let m; BAD.lastIndex = 0;
        while ((m = BAD.exec(src))) hits.push(rel + ' -> ' + m[0].slice(0, 60));
      }
    }
    expect(hits, '出现了 writeFileSync(path, "utf8") 这种"没有内容"的写盘形态').toEqual([]);
  });

  it('判别力：喂一段坏形态 ⇒ 正则会命中（证明扫描不是空转）', () => {
    const sample = "fs.writeFileSync(p, 'utf8');";
    BAD.lastIndex = 0;
    expect(BAD.test(sample)).toBe(true);
  });
});


/* ③ 静态判据：**出现复制/同步调用却没引 sync-guard ⇒ 红**。
 * 把"记得调"变成"不得不调"：只能通过 SG.copyGuarded / SG.copyTreeGuarded 走，或显式豁免并写理由。 */
describe('复制/同步调用必须经 sync-guard', () => {
  const SURFACES = ['scripts', 'src', 'cli', 'renderer'].map((d) => path.join(ROOT, d));
  const COPY = /\b(?:fs\.)?(?:copyFileSync|cpSync)\s*\(/;
  const ALLOW = new Set(['scripts/sync-guard.js']);   // 出口本体自己

  it('真仓库：0 处裸 copyFileSync / cpSync（全部走 SG.*Guarded）', () => {
    const hits = [];
    for (const root of SURFACES) {
      if (!fs.existsSync(root)) continue;
      for (const f of codeFiles(root)) {
        const rel = path.relative(ROOT, f).split(path.sep).join('/');
        if (ALLOW.has(rel)) continue;
        const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        let m; COPY.lastIndex = 0;
        if (COPY.test(src)) hits.push(rel);
      }
    }
    expect(hits, '这些文件里还有裸复制调用 —— 源文件没经过 sync-guard 体检').toEqual([]);
  });

  it('六个真实同步点都引了 sync-guard（不是"记得调"而是"必须调"）', () => {
    const hooks = [
      'scripts/cli-integration.js', 'scripts/dsh-embedded-overrides.js', 'scripts/mutate-gates.js',
      'scripts/p1-seams-demo.js', 'scripts/probe-draft-shots.js', 'scripts/vendor-dsh.js'
    ];
    for (const rel of hooks) {
      expect(fs.readFileSync(path.join(ROOT, rel), 'utf8'), rel).toContain("require('./sync-guard.js')");
    }
  });

  it('判别力：把 copyFileSync 写回任一接入点 ⇒ 必红', () => {
    const sample = 'fs.copyFileSync(a, b);';
    expect(COPY.test(sample)).toBe(true);
    COPY.lastIndex = 0;
  });
});