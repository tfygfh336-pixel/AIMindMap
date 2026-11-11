/* ============================================================
 * 单一渲染核心（卡 tmwbpg5qf）
 * ------------------------------------------------------------
 * 守三件事：
 *   ① **同一份画法**：`renderer/vendor/mm-visual/client.js`（浏览器侧内联体）
 *      与 `renderer/vendor/mm-visual/core.js`（Node 侧模块）里的核心段逐字节相同；
 *   ② 四种 kind 各画一次都能出 SVG（且带尺寸）；
 *   ③ 超上限**必须报错并说原因**（不静默截断）。
 * 不测宿主那半边（可见性/防抖/缓存/挂载）—— 那是 client.js 的宿主段，不在核心范围内。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'renderer', 'vendor', 'mm-visual', 'core.js');
const CLIENT = path.join(ROOT, 'renderer', 'vendor', 'mm-visual', 'client.js');

const core = await import('file:///' + CORE.replace(/\\/g, '/'));

const SAMPLES = {
  tree: `# 结构\n- 根\n  - 子1\n  - 子2`,
  layers: JSON.stringify({ kind: 'layers', layers: [{ title: 'A', items: [{ label: 'a1' }, { label: 'a2' }] }] }),
  flow: JSON.stringify({ kind: 'flow', steps: [{ label: '一' }, { label: '二' }] }),
  sketch: JSON.stringify({
    kind: 'sketch',
    items: [{ id: 'a', label: 'A', x: 10, y: 10, w: 100, h: 40 }, { id: 'b', label: 'B', x: 200, y: 10, w: 100, h: 40 }],
    arrows: [{ from: 'a', to: 'b' }]
  })
};

describe('mm-visual 单一渲染核心', () => {
  it('四种 kind 各画一次都能出 SVG（带宽高）', () => {
    for (const [kind, body] of Object.entries(SAMPLES)) {
      const r = core.render(body);
      expect(r.ok, kind + ' 应当画成功').toBe(true);
      expect(r.kind).toBe(kind);
      expect(r.svg.startsWith('<svg')).toBe(true);
      expect(r.svg.endsWith('</svg>')).toBe(true);
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
    }
  });

  it('超上限必须报错并说清原因（flow 上限 9 步）', () => {
    const body = JSON.stringify({ kind: 'flow', steps: Array.from({ length: 12 }, (_, i) => ({ label: 'S' + i })) });
    const r = core.render(body);
    expect(r.ok).toBe(false);
    expect(String(r.reason)).toMatch(/上限/);
  });

  it('client.js 内联的核心段与 core.js 逐字节一致（同一份画法）', () => {
    const src = fs.readFileSync(CLIENT, 'utf8');
    const coreSrc = fs.readFileSync(CORE, 'utf8');
    const start = src.indexOf('/* ===== 以下到「纯绘制核心结束」');
    const end = src.indexOf('/* ===== 纯绘制核心结束 ===== */');
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const inlined = src.slice(start, end);
    /* core.js 的核心体（去掉文件头、render 包装与 export 段） */
    const coreBody = coreSrc.slice(coreSrc.indexOf('  /** 认哪些 fenced 语言'), coreSrc.indexOf('\nexport {'));
    expect(inlined).toContain(coreBody.trim());
  });
});
