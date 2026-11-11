#!/usr/bin/env node
/* ============================================================
 * scripts/check-mm-visual-vendor.js —— vendor 一致性校验闸（卡 tmwbp48oj）
 * ------------------------------------------------------------
 * 老板的原话是「如果我们可以让他们的代码**一致**的话还差不多」。
 * 逐字节拷贝只是"一致"的**一次快照**；这道闸负责让它**一直**一致：
 *   比对 `renderer/vendor/mm-visual/client.js` 与插件源
 *   `D:\.user_skills\dsh-inline-visual\lib\client.js` 的 sha256，不一致 ⇒ 退出码 1 并打印升级命令。
 *
 * 三档口径（照 A5「采不到真值 = 红」的边界划）：
 *   · 一致            ⇒ 绿（打印两个 sha 的前 16 位）
 *   · 不一致          ⇒ **红**（退出码 1；打印升级命令与两边 sha）
 *   · 插件源不存在    ⇒ 黄（退出码 0，但明确打印"跳过了什么、为什么"——CI/别的机器上没有这个插件目录，
 *                        把它判红就等于让仓库在别人机器上必红；那不是真值口径，是环境差异）
 *
 * 用法：node scripts/check-mm-visual-vendor.js [--json]
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const VENDOR = path.join(ROOT, 'renderer/vendor/mm-visual/client.js');
/* 登记值 = 我们**实测跑通并交付**的那一版快照。默认档只比这一条（vendor 不许被改）；
 * 上游插件源在 tmwbpg5qf 抽离期间会变，拿它当默认档会让仓库在抽离窗口里恒红 ——
 * 那属于"上游在动"，不属于"我们的拷贝被改了"。想看上游是否已漂移：加 --live。 */
const PINNED_SHA = 'bbe007bcf629d8b072a5b9166f5deebd7d9eb6973ed7c9b4ecc9ad476a1b6ef6';
const PINNED_BYTES = 38668;
const SOURCE = process.env.MM_VISUAL_SRC || 'D:\\.user_skills\\dsh-inline-visual\\lib\\client.js';

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function main() {
  const json = process.argv.includes('--json');
  const out = { vendor: VENDOR, source: SOURCE, vendorSha: null, sourceSha: null, status: '', exit: 0 };
  if (!fs.existsSync(VENDOR)) {
    out.status = 'vendor-missing';
    out.exit = 1;
  } else {
    out.vendorSha = sha256(VENDOR);
    const bytes = fs.statSync(VENDOR).size;
    const wantLive = process.argv.includes('--live');
    out.pinnedSha = PINNED_SHA;
    out.pinnedMatch = out.vendorSha === PINNED_SHA && bytes === PINNED_BYTES;
    if (wantLive) {
      if (!fs.existsSync(SOURCE)) { out.status = 'source-missing'; }
      else {
        out.sourceSha = sha256(SOURCE);
        out.status = out.vendorSha === out.sourceSha ? 'match' : 'mismatch';
      }
    } else {
      out.status = out.pinnedMatch ? 'pinned' : 'pin-broken';
    }
    if (out.status === 'mismatch' || out.status === 'pin-broken' || out.status === 'vendor-missing') out.exit = 1;
    else out.exit = 0;
  }

  const upgrade = [
    '升级动作（三行，README 里也写了）：',
    '  cp "' + SOURCE + '" renderer/vendor/mm-visual/client.js',
    '  node -e "const c=require(\'crypto\'),fs=require(\'fs\');console.log(c.createHash(\'sha256\').update(fs.readFileSync(\'renderer/vendor/mm-visual/client.js\')).digest(\'hex\').slice(0,16))"',
    '  把新 sha 写进 renderer/vendor/mm-visual/README.md 的「换源前后 sha」那节'
  ].join('\n');

  if (json) {
    out.upgrade = upgrade;
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else {
    process.stdout.write('== mm-visual vendor 一致性 ==\n');
    if (out.status === 'vendor-missing') {
      process.stdout.write('✗ 找不到 vendor 拷贝：' + VENDOR + '\n');
    } else if (out.status === 'source-missing') {
      process.stdout.write('⚠ 跳过比对：本机没有插件源 ' + SOURCE + '\n');
      process.stdout.write('  （这不是"一致"，是"没法判定"；有插件源的机器上必须跑到 match）\n');
      process.stdout.write('  vendor sha256 = ' + out.vendorSha.slice(0, 16) + '…\n');
    } else if (out.status === 'pinned') {
      process.stdout.write('✓ 与登记快照一致：sha256 ' + out.vendorSha.slice(0, 16) + '…（' + PINNED_BYTES + ' B）\n');
      process.stdout.write('  （默认档只判"拷贝有没有被改"；要看上游插件源是否已漂移：加 --live）\n');
    } else if (out.status === 'pin-broken') {
      process.stdout.write('✗ 拷贝体被改过（与登记快照不符）：当前 ' + out.vendorSha.slice(0, 16) + '… ≠ 登记 ' + PINNED_SHA.slice(0, 16) + '…\n');
      process.stdout.write(upgrade + '\n');
    } else if (out.status === 'match') {
      process.stdout.write('✓ 一致：sha256 ' + out.vendorSha.slice(0, 16) + '…（' + fs.statSync(VENDOR).size + ' B）\n');
    } else {
      process.stdout.write('✗ 不一致（已经漂移，等于"看起来一样、其实两套"）：\n');
      process.stdout.write('  vendor = ' + out.vendorSha + '\n');
      process.stdout.write('  源     = ' + out.sourceSha + '\n');
      process.stdout.write(upgrade + '\n');
    }
  }
  process.exit(out.exit);
}

main();
