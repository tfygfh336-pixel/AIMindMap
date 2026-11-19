/* scripts/manifest-scan.js —— 子进程里扫一份目录清单并比对（卡 tmwn0o2lb）
 * 为什么放子进程：E:\markdown 实测 readdir+stat 3122ms，放主进程会把界面卡住。
 * 用法：node scripts/manifest-scan.js <dir> <prevManifestFile> <outManifestFile>
 * 输出（stdout，单行 JSON）：{ ok, dir, count, truncated, scanMs, diff:{added,modified,deleted,unchanged,changedTotal} }
 */
'use strict';
const fs = require('fs');
const path = require('path');
const m = require('../src/dir-manifest.js');

function main() {
  const [, , dir, prevFile, outFile] = process.argv;
  if (!dir) { process.stdout.write(JSON.stringify({ ok: false, error: '缺少目录' })); return; }
  const prev = prevFile ? m.readManifest(prevFile) : null;
  const next = m.scanManifest(dir, {});
  const diff = m.diffManifest(prev, next);
  if (outFile) {
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, JSON.stringify(next), 'utf8');
    } catch (e) { /* 写不了清单不影响本次结论 */ }
  }
  process.stdout.write(JSON.stringify({
    ok: true, dir: next.dir, count: next.count, truncated: next.truncated,
    scanMs: next.scanMs, hadPrev: !!prev, diff: diff
  }));
}

main();
