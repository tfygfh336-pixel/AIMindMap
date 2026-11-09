#!/usr/bin/env node
/* ============================================================
 * scripts/dsh-company-sync.js —— 把**真团队数据**单向同步进内置实例（卡 tmw55sw1h）
 * ------------------------------------------------------------
 * 病象：内置实例的 dsh-company 插件报 `loaded, members=0` —— 因为它读的是
 * `<userData>/dsh-home/dsh-company/`，而那里只有一张空壳 `teams/main.json`；
 * 真数据在 **`~/.dsh/dsh-company/`**：`teams.json(active=tmw24cy4i)` + `teams/tmw24cy4i.json`（13 人）。
 *
 * 口径（为什么选"复制"而不是让实例指向全局）：
 *   ① 内置实例是**自带 home 的独立实例**（DSH_HOME=<userData>/dsh-home）：让它指向全局 =
 *      两个实例共写同一份团队库 ⇒ 双写风险（谁改的都可能是对方的下一次保存）；
 *   ② Windows 下符号链接还要管理员权限；复制最稳；
 *   ③ **单向**：只 全局 → 实例，实例侧**永不回写**（团队面板在内置侧是只读视图）。
 *      同步时机 = **启动前一次** + 源指纹变了才真写（指纹写 `.sync.json`，同指纹直接跳过）。
 *
 * ⚠️ 已知边界（不在本脚本职责内，写在这里免得下一个人当 bug）：
 *   同步只带**花名册与任务**，不带**会话日志**。内置实例的 sessions 目录里没有团队会话，
 *   所以面板里 13 个人的状态点全是 `dshco-status-off`（状态未知 · 找不到会话日志）。
 *   要真实状态得让实例读得到全局会话日志（双写风险），那是另一张卡的取舍，不要在这里悄悄挂 junction。
 *
 * 用法：
 *   node scripts/dsh-company-sync.js                      # 只报读数（dry run）
 *   node scripts/dsh-company-sync.js --apply              # 真写（默认目标 = 本工程 .appdata/dsh-home）
 *   node scripts/dsh-company-sync.js --to <dir> [--from <dir>] [--apply] [--force]
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
/* 【tmw55sw1h ③】`--with-sessions`：把 13 个成员的会话日志**单向镜像**进实例的 sessions 目录。
 * 为什么要这个开关：面板的状态点（工作中/空闲/报错/未知）**只**由 `<home>\sessions\**\session-*.jsonl.zstd`
 * 里的 `turn/end.reason.kind` 判（dsh-company/index.js 的 statusSourceOf），同步只带花名册 ⇒ 13 人全"未知"。
 * 为什么是**复制**不是 junction：junction 会让两个 DSH 进程共写同一批会话日志（半帧/坏帧风险）；
 * 复制只读，实例侧写坏也只坏副本。代价 = 状态滞后到上次同步（这是取舍，不是 bug）。
 * 落点固定 `<home>\sessions\--team-mirror--\<sessionId>\`：桶名自解释，且 dsh-company 的 findSessionLog 遍历全部桶。 */
const WITH_SESSIONS = process.argv.includes('--with-sessions');
const MIRROR_BUCKET = '--team-mirror--';
const HOME = process.env.USERPROFILE || process.env.HOME || '';
const FROM = arg('from', path.join(HOME, '.dsh', 'dsh-company'));
const DEFAULT_TO = path.join(__dirname, '..', '.appdata', 'dsh-home', 'dsh-company');
const TO = arg('to', DEFAULT_TO);

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }
function membersOf(file) {
  const j = readJson(file);
  if (!j || !j.members) return 0;
  return Array.isArray(j.members) ? j.members.length : Object.keys(j.members).length;
}
function fingerprint(dir) {
  const files = [];
  (function walk(d) {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    list.forEach((x) => {
      const full = path.join(d, x.name);
      if (x.isDirectory()) walk(full); else if (/\.json$/.test(x.name)) files.push(full);
    });
  })(dir);
  files.sort();
  const h = crypto.createHash('sha256');
  files.forEach((f) => { h.update(path.relative(dir, f).replace(/\\/g, '/')); h.update('\0'); h.update(fs.readFileSync(f)); h.update('\0'); });
  return { sha: h.digest('hex'), files: files.length };
}

function teamMembersOf(file) {
  const j = readJson(file);
  return j && j.members && typeof j.members === 'object' ? j.members : {};
}
/** 在源 home 的 sessions 里找一个会话日志（桶名不固定，按 sessionId 逐桶找）。 */
function findSessionLog(sessionsRoot, sid) {
  let buckets = [];
  try {
    buckets = fs.readdirSync(sessionsRoot, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name);
  } catch (e) { return null; }
  for (const b of buckets) {
    const p = path.join(sessionsRoot, b, sid, 'session.v4.jsonl.zstd');
    if (fs.existsSync(p)) return p;
  }
  return null;
}
/** 成员的会话日志**单向镜像**进实例（`<home>\sessions\--team-mirror--\<sid>\`）。
 *  幂等口径 = 大小 + mtime（源更新才再拷）；拷完把 dst 的 mtime 对齐 src，下次比对才有意义。 */
function syncSessions(out, active, apply) {
  const team = teamMembersOf(path.join(FROM, 'teams', active + '.json'));
  const srcRoot = path.join(FROM, '..', 'sessions');
  const stats = { wanted: 0, copied: 0, skipped: 0, bytes: 0, missing: [], to: path.join(TO, '..', 'sessions', MIRROR_BUCKET) };
  if (!fs.existsSync(srcRoot)) { stats.error = '源 sessions 目录不存在：' + srcRoot; out.sessions = stats; return; }
  const dstRoot = stats.to;
  for (const [id, m] of Object.entries(team)) {
    const sid = String((m && m.sessionId) || '');
    if (!sid) { stats.missing.push(id + ':无会话'); continue; }
    stats.wanted++;
    const srcFile = findSessionLog(srcRoot, sid);
    if (!srcFile) { stats.missing.push(id + ':' + sid.slice(0, 14)); continue; }
    let st = null;
    try { st = fs.statSync(srcFile); } catch (e) { stats.missing.push(id + ':读不到'); continue; }
    const dstDir = path.join(dstRoot, sid);
    const dstFile = path.join(dstDir, 'session.v4.jsonl.zstd');
    let same = false;
    try { const d = fs.statSync(dstFile); same = d.size === st.size && d.mtimeMs >= st.mtimeMs; } catch (e) { /* 没拷过 */ }
    if (same) { stats.skipped++; continue; }
    if (!apply) { stats.wouldCopy = (stats.wouldCopy || 0) + 1; continue; }
    fs.mkdirSync(dstDir, { recursive: true });
    fs.copyFileSync(srcFile, dstFile);
    try { const t = new Date(st.mtimeMs); fs.utimesSync(dstFile, t, t); } catch (e) { /* 对齐 mtime 失败只影响下次是否重拷 */ }
    stats.copied++; stats.bytes += st.size;
  }
  out.sessions = stats;
}

function main() {
  const src = { dir: FROM, teams: path.join(FROM, 'teams.json') };
  const dst = { dir: TO, teams: path.join(TO, 'teams.json') };
  const srcTeams = readJson(src.teams) || {};
  const active = srcTeams.active || '';
  const srcTeamFile = active ? path.join(FROM, 'teams', active + '.json') : '';
  const out = {
    from: FROM, to: TO, active: active,
    fromMembers: srcTeamFile ? membersOf(srcTeamFile) : 0,
    toMembersBefore: active ? membersOf(path.join(TO, 'teams', active + '.json')) : 0,
    applied: false, withSessions: WITH_SESSIONS
  };
  if (!srcTeamFile || !fs.existsSync(srcTeamFile)) {
    out.error = '源团队文件不存在：' + (srcTeamFile || '(active 为空)');
    console.log(JSON.stringify(out, null, 1));
    process.exit(2);
  }
  const fp = fingerprint(FROM);
  out.sourceFingerprint = fp.sha.slice(0, 12) + '/' + fp.files;
  const prev = readJson(path.join(TO, '.sync.json')) || {};
  out.prevFingerprint = prev.fingerprint ? String(prev.fingerprint).slice(0, 12) : null;
  out.same = prev.fingerprint === fp.sha;

  /* 团队数据没变就不重写（幂等）；但**会话镜像照做** —— 花名册不变不代表会话没长。 */
  if (APPLY) {
    if (out.same && !FORCE) {
      out.skipped = '团队数据源指纹未变，不重写（要强制重写加 --force）';
    } else {
      fs.mkdirSync(path.join(TO, 'teams'), { recursive: true });
      fs.copyFileSync(src.teams, dst.teams);                       // teams.json（含 active）
      fs.copyFileSync(srcTeamFile, path.join(TO, 'teams', active + '.json'));
      fs.writeFileSync(path.join(TO, '.sync.json'), JSON.stringify({
        from: FROM, active: active, fingerprint: fp.sha, files: fp.files, at: new Date().toISOString(),
        policy: 'one-way（全局 → 实例）；实例侧不回写'
      }, null, 1));
      out.applied = true;
    }
    out.toMembersAfter = membersOf(path.join(TO, 'teams', active + '.json'));
  }
  if (WITH_SESSIONS) syncSessions(out, active, APPLY);
  console.log(JSON.stringify(out, null, 1));
}
main();
