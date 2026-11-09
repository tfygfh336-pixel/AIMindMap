/* tests/search-suggest.test.js — 零结果相近词建议（tmw4zxtnq） */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const suggest = require('../src/search-suggest.js');
const main = require('../cli/main.js');

const POOL = {
  aliases: [{ term: 'TCP拥塞', aliases: ['卡顿', '掉速'] }],
  vocab: ['无线安全'],
  tags: ['无线'],
  titles: ['无线网络的三大特色', '拥塞控制的基本原理']
};

describe('search-suggest', () => {
  it('A1 整词包含优先：别名/标签/词表/标题各给出来源', () => {
    expect(suggest.suggest('掉速', POOL)[0].term).toBe('TCP拥塞');
    expect(suggest.suggest('无线', POOL).map((x) => x.term)).toContain('无线网络的三大特色');
  });
  it('A2 全空时兜底：共享 ≥2 个连续片段才建议，否则空', () => {
    expect(suggest.suggest('量子纠缠', POOL)).toEqual([]);
    expect(suggest.suggest('无线网卡', POOL).length).toBeGreaterThan(0);
  });
  it('A3 零结果 exit 0 且文案明说"明确的零结果"，并带建议段或明说没有', () => {
    const r = main.invokeSync(['search', '量子纠缠', '--no-heat']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('明确的零结果');
    expect(r.stdout).toMatch(/相近词建议|没有相近词建议/);
  });
  it('A4 故障 exit 1（零结果与故障可区分）', () => {
    const r = main.invokeSync(['search', 'no-such-project', '关键词']);
    expect(r.code).toBe(1);
    expect(String(r.stderr || r.stdout)).toContain('项目不存在');
  });
});
