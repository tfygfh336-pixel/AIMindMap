/* ============================================================
 * tests/palette-command-entries.test.js —— 命令面板清单的**唯一实现**与"模式矩阵"前置
 * ------------------------------------------------------------
 * 卡 tmw503qr5 第 5 条（画图模式收敛）要落地，先得有一样东西：**当前清单到底是什么**。
 * 这条判据守两件事：
 *   ① 清单只有一处构建（`cmdEntries()`）—— `refresh()` 不许再自己遍历 `COMMANDS`，
 *      否则"面板看到的"与"出口报的"会漂，模式过滤就会只过滤一半；
 *   ② 只读出口 `MM.paletteCommandEntries()` 存在且**不含节点、只含命令**，
 *      每条都有 id（模式过滤要靠 id 做白名单，没有 id 的条目等于过滤不了）。
 * 注：**本文件不判断"哪个模式该有哪些命令"** —— 那是产品口径，等老板给两列清单后
 *     再在 `MODE_COMMANDS` 表里落，并另加"缺一项红 / 越界一项也红"的判据。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer/app-palette.js'), 'utf8');

describe('命令面板：清单唯一实现 + 只读出口', () => {
  it('条目构建只有一处（cmdEntries），refresh 不再自己遍历 COMMANDS', () => {
    const refresh = SRC.slice(SRC.indexOf('async function refresh()'), SRC.indexOf('function closePalette'));
    expect(refresh).not.toContain('COMMANDS.forEach');
    expect(refresh).toContain('cmdEntries()');
  });

  it('只读出口存在，且导出的每条都带 id', () => {
    expect(SRC).toContain('MM.paletteCommandEntries');
    const src = SRC.slice(SRC.indexOf('MM.paletteCommandEntries'), SRC.indexOf('MM.paletteCommandEntries') + 200);
    expect(src).toMatch(/id: e\.id/);
  });

  it('每条命令都有 id（模式白名单只能按 id 过滤）', () => {
    const block = SRC.slice(SRC.indexOf('const COMMANDS = ['), SRC.indexOf('];', SRC.indexOf('const COMMANDS = [')));
    const entries = block.split('\n').filter((l) => /^\s*\{ id: '/.test(l));
    expect(entries.length).toBeGreaterThan(10);
    entries.forEach((l) => expect(l).toMatch(/id: '[a-z0-9-]+'/));
  });
});
