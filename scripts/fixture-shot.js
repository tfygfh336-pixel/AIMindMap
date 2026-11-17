#!/usr/bin/env node
/**
 * scripts/fixture-shot.js —— **夹具页批量测量**（给观感判据 V-018…V-026 一条命令）
 *
 * 两种身份：
 *   · `node scripts/fixture-shot.js`        —— **调度档**：按清单逐个页面起 Electron 量一遍，打表
 *   · `electron scripts/fixture-shot.js <url>` —— **测量档**：在渲染进程外的主进程里开窗口、evaluate 量
 *
 * 量什么（与 V 库一一对应）：
 *   V-018 文字溢出块体 · V-019 文字两两重叠 · V-020 文字对比度 <4.5
 *   V-021 首帧无可见图形 · V-022 动画越界 · V-023 动画抖动（12 帧采样）
 *   V-024 命中区 <32px · V-025 文字撑出控件 · V-026 控件文字对比度 <4.5
 *
 * 用法：
 *   node scripts/fixture-shot.js                 # 默认量 pages/bad.html + pages/good.html
 *   node scripts/fixture-shot.js --page a.html --page b.html
 *   node scripts/fixture-shot.js --json
 *   node scripts/fixture-shot.js --selftest      # 自检：good 必须全 PASS、bad 必须全 FAIL
 *
 * 退出码：--selftest 时不符合期望 ⇒ 1；否则总是 0（只出表）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const IS_ELECTRON = !!process.versions.electron;

/* ============================ 测量档（Electron 主进程） ============================ */
if (IS_ELECTRON) {
  const { app, BrowserWindow } = require('electron');
  const url = process.argv.find((a) => /^(file|https?):/.test(a));
  app.disableHardwareAcceleration();
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ width: 900, height: 1200, show: false, webPreferences: { offscreen: true } });
    await win.loadURL(url);
    await new Promise((r) => setTimeout(r, 300));
    const res = await win.webContents.executeJavaScript(`(() => {
      const blocks=[...document.querySelectorAll('.blk')];
      const rectOf=(el)=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}};
      const inside=(a,b,tol=2)=>a.x>=(b.x-tol)&&a.y>=(b.y-tol)&&(a.x+a.w)<=(b.x+b.w+tol)&&(a.y+a.h)<=(b.y+b.h+tol);
      const inter=(a,b)=>{const x=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x));const y=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));return x*y;};
      const lum=(c)=>{const m=(c.match(/[0-9.]+/g)||[]).map(Number);if(m.length<3)return 1;const f=(v)=>{v=v/255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};return 0.2126*f(m[0])+0.7152*f(m[1])+0.0722*f(m[2]);};
      const ratio=(fg,bg)=>{const a=lum(fg),b=lum(bg);const hi=Math.max(a,b),lo=Math.min(a,b);return (hi+0.05)/(lo+0.05);};
      try{ for(const el of document.querySelectorAll('.outanim *')){ if(el.getAnimations) for(const a of el.getAnimations()){ try{ a.pause(); a.currentTime=600; }catch(e){} } } }catch(e){}
      const out={overflow:0,overlap:0,lowContrast:0,firstFrameBlank:0,animOut:0,jitter:0,hitsmall:0,textOverflow:0,ctrlContrast:0,details:[]};
      for(const blk of blocks){
        const br=rectOf(blk);
        const texts=[...blk.querySelectorAll('span,p')];
        for(const t of texts){const r=rectOf(t);if(r.w<2||r.h<2)continue;
          if(!inside(r,br)){out.overflow++;out.details.push('overflow:'+t.textContent.slice(0,10));}
          const cs=getComputedStyle(t);const bs=getComputedStyle(blk);
          const rat=ratio(cs.color,bs.backgroundColor);
          if(rat<4.5){out.lowContrast++;out.details.push('contrast:'+rat.toFixed(2)+':'+t.textContent.slice(0,8));}
        }
        for(let i=0;i<texts.length;i++)for(let j=i+1;j<texts.length;j++){
          const a=rectOf(texts[i]),b=rectOf(texts[j]);
          if(a.w<2||b.w<2||a.h<2||b.h<2)continue;
          if(inter(a,b)>4){out.overlap++;out.details.push('overlap');}
        }
        const btn=blk.querySelector('button');
        if(btn){const r=rectOf(btn);if(Math.min(r.w,r.h)<32){out.hitsmall++;out.details.push('hit:'+Math.round(Math.min(r.w,r.h)));}
          if(btn.scrollWidth>btn.clientWidth+1||btn.scrollHeight>btn.clientHeight+1){out.textOverflow++;out.details.push('btnOverflow');}
          const cs=getComputedStyle(btn),bs=getComputedStyle(blk);
          if(ratio(cs.color,bs.backgroundColor)<4.5){out.ctrlContrast++;out.details.push('ctrlContrast');}
        }
        const anim=blk.querySelector('.box');
        if(anim){const r=rectOf(anim);const op=Number(getComputedStyle(anim).opacity||1);
          if((r.w<=1||r.h<=1)&&op<0.05){out.firstFrameBlank++;}
          if(!inside(r,br)){out.animOut++;out.details.push('animOut');}
        }
      }
      /* s1：整页没有任何可见图形（夹具里表现为没有 .anim 的可见 box） */
      const boxes=[...document.querySelectorAll('.box')];
      if(!boxes.length) out.firstFrameBlank++;
      /* s3：12 帧抖动采样 */
      const jb=document.querySelector('.jitter .box');
      return new Promise((resolve)=>{
        const pos=[];
        const el=jb||null;
        let n=0;
        function step(){ if(el) pos.push(el.getBoundingClientRect().x); n++; if(n<12){requestAnimationFrame(step);} else {
          let back=0,jump=0;
          for(let i=1;i<pos.length;i++){const d=pos[i]-pos[i-1]; if(d<-1.5)back++; if(Math.abs(d)>12)jump++;}
          out.jitter=back+jump; out.jitterBack=back; out.jitterJump=jump;
          resolve(JSON.stringify(out));
        }}
        requestAnimationFrame(step);
      });
    })()`);
    console.log('RESULT ' + res);
    win.destroy();
    app.quit();
  });
  return;
}

/* ============================ 调度档（node） ============================ */
const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const selftest = args.includes('--selftest');
const pages = [];
for (let i = 0; i < args.length; i++) if (args[i] === '--page') pages.push(args[++i]);
const DIRF = path.join(ROOT, '.review', '20261107-弱判据夹具', 'pages');
if (!pages.length) pages.push(path.join(DIRF, 'bad.html'), path.join(DIRF, 'good.html'));

const KEYS = [
  ['V-018', 'overflow', '文字溢出块体条数', 'bad >0 / good =0'],
  ['V-019', 'overlap', '文字重叠对数', 'bad >0 / good =0'],
  ['V-020', 'lowContrast', '文字对比度 <4.5 条数', 'bad >0 / good =0'],
  ['V-021', 'firstFrameBlank', '首帧无可见图形条数', 'bad >0 / good =0'],
  ['V-022', 'animOut', '动画越界条数', 'bad >0 / good =0'],
  ['V-023', 'jitter', '抖动/跳帧次数', 'bad >0 / good =0'],
  ['V-024', 'hitsmall', '命中区 <32px 控件数', 'bad >0 / good =0'],
  ['V-025', 'textOverflow', '文字撑出控件数', 'bad >0 / good =0'],
  ['V-026', 'ctrlContrast', '控件文字对比度 <4.5 数', 'bad >0 / good =0']
];

function runOne(file) {
  const electron = require(path.join(ROOT, 'node_modules', 'electron'));
  const env = Object.assign({}, process.env);
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NO_PROXY', 'no_proxy']) delete env[k];
  const ud = path.join(ROOT, '.mm-runtime', 'fixture-shot-userdata-' + process.pid);
  fs.mkdirSync(ud, { recursive: true });
  const url = 'file:///' + file.replace(/\\/g, '/').replace(/^\//, '');
  const r = spawnSync(electron, [__filename, url, '--no-sandbox', '--headless-control', '--user-data-dir=' + ud], { cwd: ROOT, env, encoding: 'utf8', timeout: 120000 });
  const out = (r.stdout || '') + (r.stderr || '');
  const m = out.match(/RESULT (\{[\s\S]*\})/);
  if (!m) return { ok: false, raw: out.slice(-400) };
  try { return { ok: true, data: JSON.parse(m[1]) }; } catch { return { ok: false, raw: out.slice(-400) }; }
}

const rows = [];
let failMeasure = 0;
const results = {};
for (const p of pages) {
  const r = runOne(path.resolve(p));
  const kind = /bad/i.test(path.basename(p)) ? 'bad' : 'good';
  if (!r.ok) { failMeasure++; results[kind] = null; console.error('[fixture-shot] 量不出：' + p + '：' + (r.raw || '')); continue; }
  results[kind] = r.data;
  for (const [id, key, label, expect] of KEYS) {
    const v = Number(r.data[key] || 0);
    const shouldFail = kind === 'bad';
    const verdict = shouldFail ? (v > 0 ? 'FAIL（符合预期：坏页被抓到）' : 'PASS（不符预期：坏页没抓到）')
      : (v === 0 ? 'PASS' : 'FAIL（不符预期：好页被误报）');
    rows.push({ id, kind, value: v, label, expect, verdict, ok: shouldFail ? v > 0 : v === 0 });
  }
}

if (wantJson) {
  console.log(JSON.stringify({ at: new Date().toISOString(), pages, rows }, null, 2));
} else {
  console.log('| V编号 | 夹具 | 测量值 | 预期值 | 判定 |');
  console.log('|---|---|---|---|---|');
  for (const r of rows) console.log('| ' + r.id + ' | ' + r.kind + ' | ' + r.value + '（' + r.label + '） | ' + r.expect + ' | ' + r.verdict + ' |');
  const bad = rows.filter((r) => !r.ok);
  console.log('-'.repeat(70));
  console.log('共 ' + rows.length + ' 行（9 条 × ' + pages.length + ' 页）｜符合预期 ' + (rows.length - bad.length) + ' ｜不符 ' + bad.length);
  if (failMeasure) console.log('另有 ' + failMeasure + ' 个页面量不出来（见上）');
}
if (selftest && rows.some((r) => !r.ok)) process.exit(1);
