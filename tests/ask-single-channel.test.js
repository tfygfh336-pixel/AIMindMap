/* ============================================================
 * tests/ask-single-channel.test.js —— ④「解释」与「问问AI」**同一条通道**
 * ------------------------------------------------------------
 * 卡 tmw503qr5 第 4 条：两个按钮要统一走**同一个一次性问答通道**（`MM_ASK_STUB=1` dry-run 可验）。
 * 判据只看**可机械检查的三件事**（不靠"读代码觉得对"）：
 *   ① 通道只有一个入口：`renderer/app-ask.js` 里对 `desktop.app.ask` 的**取值点只有 1 处**
 *      （`askApply` 是另一条写盘通道，不算）；
 *   ② 两个按钮都落到同一个函数 `send(`：解释 = `send(box, '', 'explain')`，问答 = `send(box, q, 'ask')`；
 *   ③ 请求体里 `kind` 必须透传（同一通道靠它区分语义），且解释不带 question、问答必带。
 * 这条同时是"反例守门"：谁再给某个按钮接第二条通道（另写一个 ipc 调用），① 会立刻红。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer/app-ask.js'), 'utf8');
const LINES = SRC.split('\n');

/** 只数**取值点**（`window.desktop.app.ask`），不数错误文案里那种纯文字提及 */
const askHits = LINES.filter((l) => /window\.desktop\.app\.ask\b(?!Apply)/.test(l) && !/^\s*\*/.test(l));

describe('问答通道：解释 / 问问AI 必须同一条', () => {
  it('通道取值点只有一处（没有第二条 ask 通道）', () => {
    expect(askHits.length).toBe(1);
  });

  it('「解释」走 send(…, \'explain\')', () => {
    expect(SRC).toMatch(/if \(kind === 'explain'\) send\(box, '', 'explain'\)/);
  });

  it('「问问AI」也走 send(…, \'ask\')（同一个 send）', () => {
    expect(SRC).toMatch(/send\(box, q, 'ask'\)/);
  });

  it('send() 是同一条通道，且把 kind 原样透传给 api', () => {
    const i = SRC.indexOf('function send(box, question, kind)');
    expect(i).toBeGreaterThan(-1);
    const body = SRC.slice(i, i + 1600);
    expect(body).toContain('window.desktop.app.ask');
    expect(body).toMatch(/kind: kind/);
    /* 解释不塞问题文本（空串走 undefined），问答必须带 —— 两种语义在同一通道里分得开 */
    expect(body).toMatch(/question: question \|\| undefined/);
  });

  it('没有第二条"直接 invoke app:ask"的野路子', () => {
    expect(SRC).not.toMatch(/ipcRenderer[\s\S]{0,80}app:ask['"]/);
  });
});
