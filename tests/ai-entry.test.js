/**
 * tests/ai-entry.test.js —— 【tmw4las30】AI 入口清单与"走哪个平面"的唯一判定
 *
 * 守四件事：
 *   A **清单不漂**：6 个入口，每条的 `site`（文件 + 标记串）**真去文件里找**，找不到就红 ——
 *     这张表不会变成"文档里一句好听话"。
 *   B **平面判定唯一**：`planeOf()` 只认两种用法，未知值抛错（不静默退回默认平面）。
 *   C **调用点收敛**：`buildAskArgs` 与 dry-run 预览都不再写死平面名，而是从 `aiEntry` 取。
 *   D **现状如实**：6 个入口里只有 1 个带预设（侧栏），其余 5 个的计划面是 headless（没装预设插件）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const aiEntry = require('../src/ai-entry.js');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('A 清单：6 个入口，且每条 site 都能在文件里找到', () => {
  it('A1 恰好 6 条、id 唯一 —— 与"AI 有 6 个入口"这句话对得上', () => {
    expect(aiEntry.ENTRIES.length).toBe(6);
    expect(new Set(aiEntry.ENTRIES.map((e) => e.id)).size).toBe(6);
  });

  it('A2 每条入口的 `site` 都**真的存在**（文件在、标记串在）—— 表不会漂', () => {
    aiEntry.ENTRIES.forEach((e) => {
      const p = path.join(ROOT, e.site.file);
      expect(fs.existsSync(p), e.id + ' 的 site 文件不存在：' + e.site.file).toBe(true);
      expect(read(e.site.file).includes(e.site.marker), e.id + ' 的标记串在 ' + e.site.file + ' 里找不到：' + e.site.marker).toBe(true);
    });
  });

  it('A3 每个入口的 plane 都在 PLANES 里，且 preset 与 PLANES 一致（不各写各的）', () => {
    aiEntry.ENTRIES.forEach((e) => {
      const p = aiEntry.PLANES[e.plane];
      expect(p, e.id + ' 的平面不在 PLANES 里：' + e.plane).toBeTruthy();
      expect(e.preset).toBe(p.preset);
    });
  });
});

describe('B 平面判定唯一', () => {
  it('B1 两种用法的映射写死：one-shot ⇒ headless、multi-turn ⇒ web', () => {
    expect(aiEntry.planeOf('one-shot').id).toBe('headless');
    expect(aiEntry.planeOf('multi-turn').id).toBe('web');
    expect(aiEntry.planeOf('one-shot').multiTurn).toBe(false);
    expect(aiEntry.planeOf('multi-turn').multiTurn).toBe(true);
  });

  it('B2 未知用法 ⇒ **抛错**（不静默退回默认平面）', () => {
    expect(() => aiEntry.planeOf('three-shot')).toThrow(/未知的 AI 入口用法/);
  });
});

describe('C 调用点收敛：不再写死平面名', () => {
  it('C1 `src/dsh-ask.js` 的 buildAskArgs 从 aiEntry 取平面（函数体里没有平面名字面量）', () => {
    const s = read('src/dsh-ask.js');
    expect(s).toContain("aiEntry.planeOf('one-shot').id");
    const body = s.slice(s.indexOf('function buildAskArgs'));
    const fn = body.slice(0, body.indexOf('\n}') + 2);
    expect(fn).not.toContain("'headless'");
    expect(fn).toContain('ASK_PLANE');
  });

  it('C2 dry-run 预览那行也不再写死（用 ASK_PLANE）', () => {
    const s = read('cli/commands/dsh-ask.js');
    expect(s).not.toContain('--profile headless --patch');
    expect(s).toContain('dshAsk.ASK_PLANE');
  });
});

describe('D 现状如实：6 个入口**都带** aimindmap 人设（两种到达方式）', () => {
  it('D1 summary：6 条、**6 个都带**、不带 0；两个平面', () => {
    const s = aiEntry.summary();
    expect(s.entries).toBe(6);
    expect(s.withPreset).toBe(6);
    expect(s.withoutPreset).toBe(0);
    expect(s.planes.sort()).toEqual(['headless', 'web']);
  });

  it('D2 同一套人设、两种到达方式：web 靠平面声明、headless 靠随提示词（不是"没有"）', () => {
    const t = aiEntry.table();
    t.forEach((x) => expect(x.preset).toBe('aimindmap'));
    const web = t.filter((x) => x.plane === 'web')[0];
    const heads = t.filter((x) => x.plane === 'headless');
    expect(web.presetVia).toBe('preset');
    expect(web.presetNote).toContain('平面声明');
    expect(heads.length).toBe(5);
    heads.forEach((x) => {
      expect(x.presetVia).toBe('prompt');
      expect(x.presetNote).toContain('随提示词');
    });
  });

  it('D3 人设文本只有一个来源：overrides 脚本读的就是 ai-entry 那一份（逐字节相同）', () => {
    const overrides = require('../scripts/dsh-embedded-overrides.js');
    /* 【tmw522tcf】preset 里存的是"人设 + 判据"：判据由**共享函数**拼上去（`personaWithSkillRules`），
     * 不是脚本自己又抄一段。所以这里比"共享函数的输出"，并证明人设原文**一字未改**地在最前面。 */
    const expected = aiEntry.personaWithSkillRules(aiEntry.PERSONA.aimindmap);
    expect(overrides.PRESETS.aimindmap.persona).toBe(expected);
    expect(overrides.PRESETS.aimindmap.persona.startsWith(aiEntry.PERSONA.aimindmap)).toBe(true);
    expect(overrides.PRESETS.aimindmap.persona).toContain(aiEntry.SKILL_RULES_MARK);
  });

  it('D4 一次性问答的提示词**真的**挂上了人设（banner 在、准则在、且只挂一次）', () => {
    const dshAsk = require('../src/dsh-ask.js');
    const p = dshAsk.buildAskPrompt({ kind: 'ask', projectLevel: true });
    expect(p.indexOf(aiEntry.PERSONA_BANNER)).toBe(0);              // 在最前面
    expect(p).toContain('先读指针技能');
    expect(p.split(aiEntry.PERSONA_BANNER).length - 1).toBe(1);     // 开场 banner 只出现一次
    /* 稳定：同一入参两次调用**逐字节相同**（否则同一次问答重试会得到不同提示词，读数就不可比） */
    expect(dshAsk.buildAskPrompt({ kind: 'ask', projectLevel: true })).toBe(p);
  });
});
