/**
 * tests/user-data-dir.test.js —— 【tmw4pc14x】应用数据目录的唯一判定
 * 守三件事：优先级（env > arg > default）、两种 arg 写法都认、**默认行为与从前一致**。
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ud = require('../src/user-data-dir.js');

describe('优先级', () => {
  it('默认：没有 env / 没有 arg ⇒ 原样返回 current（与从前一致）', () => {
    const r = ud.pickUserDataDir({ env: {}, argv: [], current: 'C:/AppData/AI MindMap' });
    expect(r.source).toBe('default');
    expect(r.dir).toBe('C:/AppData/AI MindMap');
  });

  it('环境变量最高优先（连 arg 一起给也听 env）', () => {
    const r = ud.pickUserDataDir({
      env: { [ud.ENV_KEY]: 'D:/.appdata' }, argv: ['--user-data-dir=D:/other'], current: 'C:/def'
    });
    expect(r.source).toBe('env');
    expect(r.dir).toBe('D:/.appdata');
  });

  it('没有 env 时认 --user-data-dir，且**不重复 setPath**（只报告）', () => {
    const r = ud.pickUserDataDir({ env: {}, argv: ['--user-data-dir=D:/x'], current: 'C:/def' });
    expect(r.source).toBe('arg');
    expect(r.dir).toBe('D:/x');
  });

  it('两种写法都认：`=值` 与 空格分隔', () => {
    expect(ud.argUserDataDir(['--user-data-dir=D:/a'])).toBe('D:/a');
    expect(ud.argUserDataDir(['--user-data-dir', 'D:/b'])).toBe('D:/b');
    expect(ud.argUserDataDir(['--user-data-dir'])).toBe(null);
    expect(ud.argUserDataDir(['--user-data-dir', '--other'])).toBe(null);
  });

  it('空字符串的 env 不算"给了"（避免误把空白目录当重定向）', () => {
    const r = ud.pickUserDataDir({ env: { [ud.ENV_KEY]: '   ' }, argv: [], current: 'C:/def' });
    expect(r.source).toBe('default');
  });
});

describe('resolveControlUserData（CLI 侧控制通道目录，卡 tmw4rj1xh）', () => {
  const inc = (needle) => (p) => String(p).replace(/\\/g, '/').indexOf(needle) >= 0;

  it('① 环境变量最高优先（连 --user-data-dir 一起给也听 env）', () => {
    const r = ud.resolveControlUserData({
      env: { [ud.ENV_KEY]: 'D:/by-env' }, argv: ['--user-data-dir=D:/by-arg'],
      rootDir: 'D:/proj', appData: 'C:/AppData', exists: inc('.appdata/control')
    });
    expect(r.source).toBe('env');
    expect(r.dir).toBe('D:/by-env');
  });

  it('② 没有 env 时认 --user-data-dir（两种写法）', () => {
    const a = ud.resolveControlUserData({ env: {}, argv: ['--user-data-dir=D:/x'], rootDir: 'D:/proj', exists: inc('.appdata/control') });
    expect(a.source).toBe('arg');
    expect(a.dir).toBe('D:/x');
    const b = ud.resolveControlUserData({ env: {}, argv: ['--user-data-dir', 'D:/y'], rootDir: 'D:/proj' });
    expect(b.dir).toBe('D:/y');
  });

  it('③ 工程内 .appdata 存在（有 control/ 或 dsh-home/）⇒ 用它', () => {
    const viaControl = ud.resolveControlUserData({ env: {}, argv: [], rootDir: 'D:/proj', exists: inc('.appdata/control') });
    expect(viaControl.source).toBe('project');
    expect(viaControl.dir).toMatch(/\.appdata$/);
    const viaHome = ud.resolveControlUserData({ env: {}, argv: [], rootDir: 'D:/proj', exists: inc('.appdata/dsh-home') });
    expect(viaHome.source).toBe('project');
  });

  it('④ 工程内没有 .appdata ⇒ 退回旧默认 %APPDATA%\\AI MindMap', () => {
    const r = ud.resolveControlUserData({ env: { APPDATA: 'C:/AppData' }, argv: [], rootDir: 'D:/proj', exists: () => false });
    expect(r.source).toBe('legacy');
    expect(r.dir.replace(/\\/g, '/')).toBe('C:/AppData/AI MindMap');
  });

  it('⑤ 空字符串的 env 不算"给了"（否则会把控制通道指到一个空目录）', () => {
    const r = ud.resolveControlUserData({
      env: { [ud.ENV_KEY]: '  ', APPDATA: 'C:/AppData' }, argv: [], rootDir: 'D:/nope', exists: () => false
    });
    expect(r.source).toBe('legacy');
  });
});
