#!/usr/bin/env node
/* 补帧脚本（卡 tmw7kl96u）：把**当前**项目 json 按 `src/keyframes.js` 的规则落一帧。
 * 用途：① 验收演示（给项目补几帧，好让时间轴能真的回放出"树在长"）；② 迁移老项目（历史帧没法补，
 * 只能从现在开始落）。
 * 口径：只写 `projects/<项目>/.snapshots/rev-<n>.json`，**不碰**项目 json、不改日志、不改任何其它文件。
 * 用法：node scripts/seal-frames.js <项目名> [rev]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('../src/keyframes.js');

const ROOT = path.resolve(__dirname, '..');
const PROJECTS_DIR = path.join(ROOT, 'projects');
const name = process.argv[2];
const revArg = process.argv[3];

if (!name) {
  console.error('用法：node scripts/seal-frames.js <项目名> [rev]');
  process.exit(2);
}
const jsonFile = path.join(PROJECTS_DIR, name, name + '.json');
if (!fs.existsSync(jsonFile)) { console.error('没有这个项目：' + jsonFile); process.exit(2); }

const bytes = fs.statSync(jsonFile).size;
const dir = path.join(PROJECTS_DIR, name, '.snapshots');
const existing = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^rev-\d+\.json$/.test(n)) : [];
const rev = revArg ? Number(revArg) : (existing.length ? Number((existing.sort()[existing.length - 1].match(/\d+/)[0])) + K.stepFor(bytes) : 1);
const d = K.decide({ rev: rev, payloadBytes: bytes, existing: existing });
if (!d.write) { console.log('不写：' + d.reason + '（rev=' + rev + ' step=' + d.step + '）'); process.exit(0); }
fs.mkdirSync(dir, { recursive: true });
const out = path.join(dir, K.frameName(rev));
fs.copyFileSync(jsonFile, out);
console.log('已落帧 ' + out + '（' + bytes + ' 字节，step=' + d.step + '，reason=' + d.reason + '）');
