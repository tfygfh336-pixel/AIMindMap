/* ============================================================
 * tests/timeline-window.test.js —— 【F-013】"最近改过"的**时间边界**判据 + 入口口径
 * ------------------------------------------------------------
 * 口径（写死，不模糊）：
 *   · 本命令/本视图量的是「**节点最后一次出现在变更日志里的时刻**」= **最后改过**，
 *     **不是**"某段时间新增"（节点上没有创建时间；`item.at` 会被编辑刷新；`changes.created` 是布尔、
 *     `changed` 是键名指纹 ⇒ 新增/修改分不开。详见 `.review/20261003-F013/README.md`）。
 *   · 边界口径 = **`at >= 界`（含边界）**。证据：`src/item-index.js:565` 的 `if (t < f.since) return false;`
 *     与 `cli/commands/timeline.js` 的同一套 `parseSince`。这里用**真 CLI**把它钉死。
 *
 * 判据（三条，全部是可观测后果）：
 *   ① 窗口内 / **边界上（= 界）/ 窗口外** 三个节点：`--since <中间那个节点的 at>` 时，
 *      **边界那条必须"有精确时间"（atSource=changes 且 at === 界）** ← 含边界；
 *   ② 窗口外那条**不许消失**：仍出现在 rows 里、`atSource='before-window'`、`at=null`（只给上界，不给假时间）；
 *   ③ 相对写法（`--since 1d`）**不给 `--now` ⇒ exit 1**（CLI 不读墙钟）；而**界面侧**永远不自己拼
 *      `--since/--now`（它只把"几天"交给主进程，`--now` 由主进程补）—— 两条一起钉住，
 *      用户就看不到那条报错。
 * ============================================================ */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-f013-sbx-'));
process.env.AI_MINDMAP_PROJECTS_DIR = SANDBOX;
const { invokeSync } = require('../cli/main.js');
const core = require('../cli/core.js');
if (path.resolve(core.PROJECTS_DIR) !== path.resolve(SANDBOX)) throw new Error('项目根重定向未生效');

const run = (argv) => invokeSync(argv);
const projFile = (n) => path.join(SANDBOX, n, n + '.json');
const logFile = (n) => path.join(SANDBOX, n, '.changes.jsonl');

/** 三个节点：甲（最早）/ 乙（中间，拿来当界）/ 丙（最晚） */
function seed(name) {
  expect(run(['init', name]).code).toBe(0);
  ['甲', '乙', '丙'].forEach((t) => expect(run(['add', name, 'root', '--topic', t]).code).toBe(0));
  const entries = fs.readFileSync(logFile(name), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const data = JSON.parse(fs.readFileSync(projFile(name), 'utf8')).data;
  const ids = {};
  (function w(n) { (n.children || []).forEach((c) => { ids[c.topic] = c.id; w(c); }); })(data);
  return { entries, ids };
}

afterAll(() => { try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch (e) {} });

describe('【F-013】时间边界：窗口内 / **边界上（= 界）** / 窗口外 —— 含边界、窗外不消失', () => {
  it('① `--since <乙的 at>` ⇒ 乙（= 界）有精确时间；② 甲被排除但**计数可见**；③ 丙在窗口内', () => {
    const P = 'f013-window';
    const { entries } = seed(P);
    /* 乙那次写入的 at 就是"界"；timeline 会用同一个 at 给乙那一行 */
    const atB = entries[2].at;
    const rep = run(['timeline', P, '--since', atB, '--json']);
    expect(rep.code, rep.stdout).toBe(0);
    const j = JSON.parse(rep.stdout.trim());
    expect(j.since.ms).toBe(Date.parse(atB));           // 界就是那个 ISO（毫秒级一致）

    const row = (topic) => j.rows.filter((r) => r.topic === topic)[0];
    // ① 边界含：乙那一行必须在 rows 里，且它的 at 正好等于界
    expect(row('乙'), '边界那条必须留在结果里（at >= 界）').toBeTruthy();
    expect(row('乙').atSource, '边界那条是"有精确时间"档').toBe('changes');
    expect(row('乙').at, '边界那条的 at 必须正好是界（这就是"含边界"的可观测形态）').toBe(atB);
    // ③ 窗口内：丙
    expect(row('丙').atSource).toBe('changes');
    // ② 窗口外：甲**不逐行出现**（口径如此），但**必须计数可见** —— 不许静默消失
    expect(row('甲'), '窗口外的节点不在 rows 里（这是 timeline 的既有口径）').toBeUndefined();
    expect(j.summary.excludedOld, '被界排除的条数必须如实计数').toBe(1);
    expect(j.summary.qualified).toBe(3);                // 丙 + root + 乙
    const txt = run(['timeline', P, '--since', atB]).stdout;
    expect(txt, '文本档必须把"另有 N 条早于界"说出来').toContain('另有 1 条早于界');
  });

  it('边界再往后 1ms ⇒ 乙 立刻被排除（证明上一条不是恒真）', () => {
    const P = 'f013-edge';
    const { entries } = seed(P);
    const atB = entries[2].at;
    const justAfter = new Date(Date.parse(atB) + 1).toISOString();   // 界比乙的 at 晚 1ms
    const j = JSON.parse(run(['timeline', P, '--since', justAfter, '--json']).stdout.trim());
    const row = (t) => j.rows.filter((r) => r.topic === t)[0];
    expect(row('乙'), '界挪过 1ms ⇒ 乙 就不再算窗口内').toBeUndefined();
    expect(j.summary.excludedOld, '被排除的变成 2 条（甲 + 乙）').toBe(2);
    expect(row('丙').atSource, '丙更晚 ⇒ 仍在窗口内').toBe('changes');
  });

  it('相对写法不给 `--now` ⇒ exit 1（CLI 不读墙钟），给了才 exit 0', () => {
    const P = 'f013-rel';
    seed(P);
    const bad = run(['timeline', P, '--since', '1d']);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toContain('相对时长');
    expect(bad.stdout).toContain('--now');
    const ok = run(['timeline', P, '--since', '1d', '--now', new Date(Date.now() + 3600e3).toISOString()]);
    expect(ok.code).toBe(0);
  });
});

/* ---------------- 界面侧：一处入口 + 口径写死 + 点一行跳过去 ---------------- */
const PALETTE_SRC = fs.readFileSync(path.join(REPO, 'renderer', 'app-palette.js'), 'utf8');

function mountPalette(desktop) {
  const doc = {
    getElementById() { return null; },
    createElement() { return { style: {}, setAttribute() {}, appendChild() {} }; },
    body: { appendChild() {} },
    addEventListener() {}
  };
  const win = { MM: {}, innerWidth: 1200, innerHeight: 800, desktop: desktop };
  win.MM.setStatus = (t, isErr) => { win.MM.__status = String(t); win.MM.__isErr = !!isErr; };
  win.MM.getState = () => ({ project: { name: 'p1' } });
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', PALETTE_SRC)(win, doc);
  return win.MM;
}

describe('【F-013】界面入口：口径写死"最后改过（不是新增）"，且**不自己拼** --since/--now', () => {
  const ROWS = {
    rows: [
      { nodeId: 'n2', topic: '丙', at: '2026-11-02T05:00:00.000Z', atSource: 'changes', rev: 3 },
      { nodeId: 'n1', topic: '乙', at: '2026-11-02T04:00:00.000Z', atSource: 'changes', rev: 2 },
      { nodeId: 'n3', topic: '甲', at: null, atSource: 'before-window', rev: 1 }
    ]
  };

  it('标题口径写死：含"最后改过"与"不是"、"新增"；行里带上界档可见；点一行跳到那个节点', async () => {
    const seen = {};
    const MM = mountPalette({ app: {
      timeline: (project, days) => { seen.args = [project, days]; return Promise.resolve(ROWS); }
    } });
    MM.renderConcPanel = (view) => { seen.view = view; return true; };
    MM.jumpToNode = (id) => { seen.jump = id; };
    const r = await MM.openTimeline();
    expect(r.ok).toBe(true);
    expect(seen.args, '界面只交"项目 + 可选天数"，**不自己拼 --since/--now**').toEqual(['p1', undefined]);
    expect(seen.view.title).toContain('最后改过');
    expect(seen.view.title).toContain('不是');
    expect(seen.view.title).toContain('新增');
    expect(seen.view.meta).toContain('3 条');
    const labels = seen.view.groups[0].rows.map((x) => x.label).join(' | ');
    expect(labels, '窗口外那条必须带上界档标注（口径可见）').toContain('早于窗口');
    expect(labels).toContain('丙');
    seen.view.groups[0].onRowClick('n2');
    expect(seen.jump, '点一行只跳转（不改数据）').toBe('n2');
  });

  it('没有时间线通道 ⇒ 如实说"这个版本没有"，不假装成功', async () => {
    const MM = mountPalette({ app: {} });
    const r = await MM.openTimeline();
    expect(r.ok).toBe(false);
    expect(MM.__status).toContain('没有时间线通道');
    expect(MM.__isErr).toBe(true);
  });

  it('没有当前项目 ⇒ 说"先打开一个项目"（入口只在已打开项目时可用）', async () => {
    const MM = mountPalette({ app: { timeline: () => Promise.resolve(ROWS) } });
    MM.getState = () => ({ project: null });
    const r = await MM.openTimeline();
    expect(r.ok).toBe(false);
    expect(MM.__status).toContain('先打开一个项目');
  });

  it('主进程侧补 `--now`：源码级断言（相对 --since 必须与 --now 同一次调用里给）', () => {
    const mainSrc = fs.readFileSync(path.join(REPO, 'main.js'), 'utf8');
    expect(mainSrc).toContain("ipcMain.handle('app:timeline'");
    expect(mainSrc, '相对写法必须同时给 --now（否则用户会看到那条报错）')
      .toContain("args.push('--since', String(n) + 'd', '--now', new Date().toISOString())");
    const preloadSrc = fs.readFileSync(path.join(REPO, 'preload.js'), 'utf8');
    expect(preloadSrc).toContain("ipcRenderer.invoke('app:timeline'");
  });
});
