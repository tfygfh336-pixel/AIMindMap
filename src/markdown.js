/* ============================================================
 * src/markdown.js — Markdown ⇄ 节点树（UMD）
 * ------------------------------------------------------------
 * 职责：
 *   - markdownToTree(md, parentId, idGen)：md → 子树，追加到 parent 下
 *     （CLI import-md 使用）。支持两种形态，自动识别：
 *       · heading 形态：`# 标题` / `## 子标题`（# 数量 = 层级）
 *       · list 形态：`- 标题`（每级缩进 2 空格）
 *     正文处理：
 *       · `> ...` 引用块 → 还原为节点 detail（HTML），与导出成对
 *       · `![图：备注](assets/x.png)` → 节点 images；`[📎 备注 — attachments/x.md](…)` → 节点 files
 *         —— ⚠️ 这里只**登记引用字符串**（`parseResource` 的产物原样入树）；
 *         要把引用**落到项目里**（复制文件 + 改写成项目内相对路径）必须再走 `resolveImportRefs`
 *         （【W19】：不走的调用方就会留下悬空引用，见下面那一整段）
 *       · 其余非标题行 → 也转成 detail（HTML），保证 detail 始终是 HTML
 *   - treeToMarkdown(tree, {format, withDetail, withResources})：节点树 → 大纲
 *     （CLI export-md 使用）。**读向**导出：v3 之后加上的四样（`items` / `tags` /
 *     `verified` / `localPath`）**恒导出**、不受 `withDetail` 控制；有 `items` 的节点不导
 *     `detail`（派生缓存）。口径与理由见函数上方那一大段注释 + `cli/registry.js` 的 desc。
 *   - resolveImportRefs(roots, opts)：把节点上挂的图片/附件引用**落到项目里**
 *     （复制 + 改写成项目内相对路径；【W19】，见下面那一整段）
 * 说明：导入是「追加为子树」，因此整份导出再导入会把顶层标题也变成一个节点
 *   （导出文档的第一行标题 = 文档标题，不是父节点本身）。
 * ⚠️ fs / path 只在 **Node 分支**注入（UMD 的浏览器分支传 null）：`markdownToTree` /
 *   `treeToMarkdown` 依旧是纯函数、双端可用；只有「资源落地」这一件事是 Node/CLI 侧的。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    /* 【卡 tmwd77v6n】`SG` 以前**从没被 require 过** ⇒ 走到"把图片/附件复制进项目"那条分支必抛
     * `ReferenceError: SG is not defined`（2026-11-09 起，存量真 bug；全量单测 53 条红里大半是它）。
     * 处置与 fs/path 同一套：**Node 分支注入真模块，浏览器分支传 null**。
     * ⚠️ 浏览器分支本来就走不到拷贝那段（下面有 `if (!fs) throw …` 的守卫）⇒ 只有一处实现，
     *    不做"SG 为空就退回普通 copyFileSync"的第二套（那正是本工程最忌的两处表达）。 */
    module.exports = factory(require('./convert.js'), require('fs'), require('path'), require('./sync-guard.js'));
  } else {
    root.MMMarkdown = factory(root.MMConvert, null, null, null);
  }
})(typeof self !== 'undefined' ? self : this, function (convert, fs, path, SG) {
  'use strict';

  const H_RE = /^(#{1,6})\s+(.*)$/;
  const L_RE = /^(\s*)[-*]\s+(.*)$/;

  /**
   * 生成符合 id 规范的 id。
   *
   * `seq` 是**可选**的确定性序号（不传 = 老行为：时间戳 + 随机后缀，逐字节不变）——
   * `apply` 的一次事务里若有多个 `add`，产出的 id 必须**可复现**（同一份 ops 文件重跑得同一份数据），
   * 而"时间 + 随机"永远做不到。传了 `seq` 时 id 只由 `(标题, 序号)` 决定 ⇒ 重跑逐字节相同 ✓
   * （`add` 重试会造重复的另一半根因 —— 重试安全 —— 在 `cli/commands/edit.js` 的去重段与 `--idem`。）
   */
  function idGen(seed, seq) {
    const base = String(seed || 'n')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'n';
    if (seq !== undefined && seq !== null) {
      const n = Number(seq);
      if (Number.isInteger(n) && n > 0) return base + '-' + n;
    }
    return base + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  /** 首行形态判定：heading 优先，其次 list；引用块不参与判定 */
  function detectMode(lines) {
    for (const raw of lines) {
      const t = raw.trim();
      if (!t || /^>/.test(t)) continue;
      if (/^#{1,6}\s+/.test(t)) return 'heading';
      if (/^[-*]\s+/.test(t)) return 'list';
      return 'heading';
    }
    return 'heading';
  }

  /** 资源行（图片/附件）识别 —— 与 treeToMarkdown 的 withResources 输出成对 */
  function parseResource(t) {
    const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(t);
    if (img) {
      const file = img[2].trim();
      const cap = img[1].replace(/^图：/, '').trim();
      return { kind: 'image', file, caption: cap || file };
    }
    const f = /^\[([^\]]*)\]\(([^)]+)\)$/.exec(t);
    if (f && f[1].indexOf('📎') >= 0) {
      const file = f[2].trim();
      let cap = f[1].replace(/^📎\s*/, '').trim();
      const suffix = ' — ' + file;
      if (cap.slice(-suffix.length) === suffix) cap = cap.slice(0, -suffix.length).trim();
      return { kind: 'file', file, caption: cap || file };
    }
    return null;
  }

  /* ---------- 【20261001】"行内"引用：`前文 ![图：x](assets/a.png) 后文` ----------
   * 为什么要有它（本批修的洞）：`parseResource` 要求**整行**就是一条资源行（`^!\[…\]\(…\)$`），
   * 于是"夹在一行文字中间的图"既不进 `images/files`，也不会被 `collectResourceRefs` 扫到 ⇒
   * **不复制、不校验、报告里也不算它**；而那一行会被 `convert.markdownToHtml`（`src/convert.js`
   * 的 `inline`）渲成 `<img src="assets/a.png">` 落进 `node.detail` ⇒ 项目里没有那个文件 ⇒
   * **裂图**，`validate` 照样通过（实测读数见 `.review/20261001-行内引用/README.md`：
   * `resourceRefs total=1`、detail 里 `<img src="assets/y.png">`、该路径 `fs.existsSync`=false）。
   *
   * 语义取舍（只写在这里，别处不重复）：段落中间的图**仍然是图**，不是正文文本 ⇒
   * 照常登记成 `images/files`、走 `resolveImportRefs` 的复制/改名/校验/报告那一条流水线；
   * 同时把它从段落里摘掉（前后文字原样留下），免得同一张图既在 `images[]` 又在 `detail` 里裂一次。
   *
   * 判据边界（一律朝"宁可不认，也不改错"）：
   *   · **行内代码**（反引号）里的 `![…](…)` 是**字面**，不认（与 `convert.inline` 的代码区保护同向）；
   *   · 这一行里出现字面 `<code>` / `<pre>` ⇒ **整行不认**（本层切不开代码区：宁可留成正文，
   *     也不改动代码里的字节）；
   *   · 围栏代码块里的行到不了这里（`markdownToTree` 的围栏分支先把它吃掉了）；
   *   · **只认** `parseResource` 认得的那两种语法（就是本工程自己写得出的那两种）——
   *     别的写法（例如带 title 的 `![a](p "t")`）会被当成路径 `p "t"` 解析不到 ⇒ 由下游
   *     **如实点名/拒绝**，绝不静默改写成别的形状。
   * @param {string} line 一行正文（调用方已 trim）
   * @returns {{refs:Array<{kind,file,caption}>, text:string}} `refs` 为空 ⇒ `text` 与入参**逐字节相同**
   */
  function splitResourceRefs(line) {
    const s = String(line == null ? '' : line);
    if (s.indexOf('](') < 0) return { refs: [], text: s };            // 快速跳过：绝大多数行没有链接语法
    if (/<\/?(?:code|pre)\b/i.test(s)) return { refs: [], text: s };  // 代码区切不开 ⇒ 整行不认（见上）
    // 行内代码区（反引号）的区间：落在这里面的候选**原样留着**
    const spans = [];
    const cre = /`[^`]+`/g;
    let cm;
    while ((cm = cre.exec(s)) !== null) spans.push([cm.index, cm.index + cm[0].length]);
    const withinCode = (a, b) => spans.some((sp) => a >= sp[0] && b <= sp[1]);
    const refs = [];
    let out = '';
    let last = 0;
    const re = /\[([^\]\n]*)\]\(([^)\n]+)\)/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      const bang = m.index > 0 && s.charAt(m.index - 1) === '!';   // `!` 属于图片语法
      const start = bang ? m.index - 1 : m.index;
      if (withinCode(start, re.lastIndex)) continue;
      const parsed = parseResource(s.slice(start, re.lastIndex));  // ← "什么算资源"**只由这一处判**
      if (!parsed) continue;                                      // 普通链接 `[文字](url)` 不归资源管
      out += s.slice(last, start);
      last = re.lastIndex;
      refs.push(parsed);
    }
    if (!refs.length) return { refs: [], text: s };                // 没认出来 ⇒ 原样返回（逐字节不变）
    return { refs: refs, text: tidyResourceGap(out + s.slice(last)) };
  }

  /** 把"摘掉引用之后剩下的那段文字"收一收。只做三件事，**绝不改写文字本身**：
   *  ① 连续空白压成一个空格（`前文  ![..]  后文` ⇒ `前文 后文`）；
   *  ② 去首尾空白；
   *  ③ 剩下的**只是**列表/引用标记（`- ` / `> ` / `1. ` 这类 —— 即"这一行原本只有那张图"）
   *     ⇒ 返回空串：调用方据此按"整行资源行"处理，与改前的行为**逐字节相同**。 */
  function tidyResourceGap(s) {
    const t = String(s).replace(/[ \t]{2,}/g, ' ').replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
    return /^[>\-*+.\d()\s]*$/.test(t) ? '' : t;
  }

  /** 资源行的**写出**（唯一一处语法）：`treeToMarkdown` 与"把引用降级成正文"共用同一个函数，
   *  免得同一段语法在两地各写一遍（改一处忘一处 = 导出/导入不成对）。 */
  function resourceLine(kind, file, caption) {
    if (kind === 'file') return '[📎 ' + (caption || file) + ' — ' + file + '](' + file + ')';
    return '![图：' + (caption || file) + '](' + file + ')';
  }

  /* ================= 【W19】导入资源的引用解析与落地（**唯一实现**） =================
   * 要修的是什么：`import-md` / `import-project` 从前把 `parseResource` 的产物**直接落盘** ——
   * md 里的 `![图：备注](assets/x.png)` 被当作**原样字符串**写进 `images[].file`，而那个文件
   * **从没被复制进项目** ⇒ 悬空引用静默落盘。取证（临时沙箱实测，2026-10-12）：
   *   · `import-project w19a note.md` ⇒ exit 0、回显里一个字都没说、`projects/w19a/assets/` **不存在**、
   *     盘上 `images[].file = "assets/x.png"`（指向的文件不存在），而 `validate` **照样通过**
   *     （schema 只校验 file 是非空字符串 —— 所以"validate 绿"证明不了不留坏引用）；
   *   · 源文件真的不存在时同样 exit 0、同样静默（"这条引用坏了"没有任何可见痕迹）。
   * 正规通道的形状（`cli/commands/assets.js` 的 `addImage` / `addFile`）：
   *   ① 先判源文件在不在（不在 ⇒ **响亮报错**）→ ② 复制进 `projects/<name>/assets|attachments/`
   *   （名字 = 时间36进制 + 4 位随机 + 扩展名）→ ③ 引用写**项目内相对路径**（`assets/<新名>`）。
   * 本段把「这条引用指向哪、文件在不在、要不要复制」收成**一个函数** `resolveImportRefs`：
   * `import-md` 与 `import-project` 都调它，`import-dir` / W12（Obsidian 直进）将来也调同一个
   * —— 解析只有这一处，不许另起一套 ✗（两条路各写一套必然漂移）。
   * 与 `parseResource` 的分工：那边只管"这是不是一条资源行"（纯解析、不读盘），这边管"落到项目里"。
   *
   * 四种引用、四条口径（都在本函数里判；调用方只决定"坏引用要不要阻断"）：
   *   · **引用本来就是项目内的有效路径** ⇒ 原样保留（只把 `\` 规范成 `/`），**不复制**：
   *     最常见的场景是 export-md 导出的 md 又被 import-md 导回同一个项目 ——
   *     那时文件已经在 `assets/` 里了，再复制一份只会每次攒一个重复副本；
   *   · **能解析到源文件** ⇒ 按 assets.js 的既有规则复制进项目，引用改写成项目内相对路径 ✓；
   *   · **非本地引用**（`http(s):` / `data:` / 别的 scheme）⇒ **不挂进 images/files**：
   *     `file` 字段的规范是"相对 projects/<name>/ 的路径"，把 URL 写进去等于造一条**永远不可达**的
   *     引用（实测后果：GUI 去拼 `../projects/<项目>/https://…` ⇒ 裂图，export-html 把它当缺失资源）。
   *     这一行按**正文**并入该节点 detail（用 `convert.markdownToHtml`，与 detail 的其它来源同一处转换）
   *     ⇒ 内容不丢、也不落一条坏引用，并在回显里逐条点名 ✓；
   *   · **解析不到**（本地路径但盘上没有）⇒ 见 `opts.onMissing`：
   *     `'refuse'`（默认，两条 import 命令用）**拒绝整份导入**且**一个字节都不写**；
   *     `'detail'` ⇒ 与"非本地引用"同样按正文保留 + 逐条点名（给"整库导入不该为一条坏引用全灭"
   *     的场景预备；本次两条命令不用它，调用点写在 `cli/commands/project.js`）。
   *
   * 顺序上有一条硬约束：**先规划、后落地**（plan → apply）。判据不通过时**连复制都不做**，
   * 于是"拒绝了、却已经在 assets/ 里留了半份资源/半个项目"不会发生 ✓；`opts.dryRun` 就是
   * 只做规划、零副作用（不复制、不建目录、不改树）—— 预览与真导**同一份判据**，不会出现
   * "预览说能导、真导被拒"的落差。
   *
   * 落地时**新名字的唯一性**还有一道闸（【批9】）：撞名就**重摇**、**绝不覆盖**盘上已存在的文件、
   * 重摇带**上界**（连撞就响亮报错，不死循环）；**不撞名时与从前逐字节相同**（命名形状一个字没动）。
   * 为什么必须有、取证（修前实测：两条引用同名、先复制的那份内容静默消失）与三条口径
   * 见 `uniqueResourcePath` 的注释。
   */
  const RESOURCE_DIR = { image: 'assets', file: 'attachments' };
  /** 图片扩展名白名单 —— **与 `cli/commands/assets.js` 的 copyAsset 逐字同一条**
   *  （`tests/import-refs.test.js` 有一条防漂移断言把两处钉在一起：改一处不改另一处必红）。 */
  const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp)$/;
  /** 白名单的**人话版**（只用于报文）；由下面那条断言与正则钉在一起，不另立一套规则。 */
  const IMAGE_EXT_TEXT = 'png/jpg/jpeg/gif/webp/svg/bmp';
  /** 附件没有扩展名时的兜底（同 assets.js 的 copyAttachment） */
  const ATTACH_EXT_DEFAULT = '.bin';
  /** 资源文件的新名字 —— 命名规则的**唯一实现**（`【批10】`起 `cli/commands/assets.js` 的
   *  copyAsset / copyAttachment 不再各写一份，改成 require 本函数；见下面 `uniqueResourcePath` 的注释）：
   *  随机后缀防同毫秒重名覆盖；保留扩展名便于按类型预览/打开。 */
  function newResourceName(ext) {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + ext;
  }
  /** 【批9】"撞名就再摇一次"的**重摇上界**（同 `src/doc-import.js` 的 `uniqueIdGen()` 那一手，多一个上界）。
   *  为什么必须有上界：撞名本身是随机的，正常**一次重摇**就够；但若名字**不再随机**（`newResourceName`
   *  被动过或被打桩、两处命名规则漂移成同一个常量）⇒ 重摇会**永远撞下去**。上界把那时的行为定成
   *  **响亮报错**：既不是死循环，也不是"算了，覆盖掉吧"。连撞 8 次的概率 ≈ (1/36⁴)⁷ ≈ 0 ⇒ 真走到
   *  这里要查的是命名函数，不是运气。 */
  const RESOURCE_NAME_MAX_TRIES = 8;
  /** 在 `dir` 下要一个**盘上还不存在**的新资源名：见过（已存在）就**再摇一次**。
   *
   *  为什么要这道闸（【批8】实测登记、【批9】在产品侧修；取证与逐档读数在
   *  `tests/import-dir-refs.test.js` 的【批8】注 + `tests/import-refs.test.js` 的【批9】组）：
   *  新名 = `Date.now().toString(36)` + **4 位随机** + 扩展名 ⇒ 同一份 md 里的两条引用**必然在同一毫秒**
   *  被复制（相邻两次 `copyFileSync`，中间没有别的同步点）⇒ 只剩那 4 位随机在区分，撞上
   *  （1/36⁴ ≈ 1/1.68M）时第二次复制会**覆盖**第一次 ⇒ 两个**不同**源文件**静默丢一份**：
   *  实测读数是"盘上 1 个文件、两条 `images[].file` 同名、先复制的那份内容消失"，而回显里还写着
   *  "已复制 2 个文件进项目" —— 真·数据丢失，且盘上从外表看不出来。
   *  概率小不等于可以不管：整库导入一次会做很多次复制，而丢的那一份**没有任何报错**。
   *
   *  ⚠️ **正常路径逐字节不变**（这是本闸的硬口径）：不撞名时返回的就是
   *  `path.join(dir, newResourceName(ext))` 这**一个**值 —— 命名形状一个字都没动。
   *  【批10】起这条命名规则在**全工程只有这一份**：`cli/commands/assets.js` 的 copyAsset /
   *  copyAttachment 也调这里（它俩原来各写了一份同形表达式，是唯一还剩的同形副本，已并入本处）；
   *  判据从"两处表达式逐字同形"换成"**一处被两处调用**"（`tests/import-refs.test.js` D 组 +
   *  【批10】T7/T8 的行为等价：同一注入条件下两条路摇出的名字逐字节相同、且真调了本函数）。
   *  ⚠️ 撞名时**只换名字**，内容仍是那条引用自己的源文件；**绝不覆盖**已存在的文件（上界到了就抛）。
   *  ⚠️ `dir` 由调用方**算一次**再传进来（不在这里重复调 `dirFn()`）：那个函数内部会 `mkdirSync`
   *  （目录布局的单源在 `src/data-store.js`），重摇时不该反复建目录。
   */
  /* 【G-15 下沉 · 2026-10-22】撞名重摇的**逻辑主体**搬进 `uniqueResourcePathBy`，
   * `fs` 只剩在 `uniqueResourcePath` 这一行薄壳里回答一个问题："这个名字现在有人在用吗"。
   * 为什么值得切：判据（重摇几次、上界到了抛什么）是**纯计算**，而盘上只要有一个占位文件
   * 就能把它逼成"必须先造文件系统"的测试（`tests/import-refs.test.js` 【批9】T1/T3 就是那个形状：
   * 造源目录 + 造 dest 目录 + 写占位文件 + 钉 `Date.now`/`Math.random`）。
   * 切完：`uniqueResourcePathBy(taken, dir, ext, newName)` 喂两个函数就够（新增用例见
   * `tests/markdown-resource-path.test.js`）—— **既有断言一条都没改**，产品行为逐字节不变
   * （正常路径返回的就是 `path.join(dir, newName(ext))` 那一个值；上界与报文一个字都没动）。 */
  function uniqueResourcePathBy(taken, dir, ext, newName) {
    /* 浏览器分支的 `path` 是 null（见文件头）：先喊清楚"这是 Node 专属能力"，
     * 而不是让 `path.join` 抛出 `Cannot read properties of null` 那种漏形状
     * （与 `tests/g15-umd-dual.test.js` ⑥ 的口径同一条）。Node 侧 `path` 恒在 ⇒ 这条守卫不触发。 */
    if (!path || typeof path.join !== 'function') {
      throw new Error('src/markdown.js 的 uniqueResourcePathBy 需要 path（资源落地属 Node 侧；浏览器端请走 CLI / IPC）');
    }
    const nameOf = typeof newName === 'function' ? newName : newResourceName;
    const isTaken = typeof taken === 'function' ? taken : () => false;
    let dest = path.join(dir, nameOf(ext));
    for (let retries = 0; isTaken(dest); retries++) {
      if (retries >= RESOURCE_NAME_MAX_TRIES) {
        throw new Error('资源新名字连续 ' + (retries + 1) + ' 次都撞上盘上已存在的文件（' + path.basename(dest)
          + '）：这个命名函数已经不随机了（同毫秒 + 4 位随机后缀 = 1/36⁴，不该连撞这么多次）。'
          + '**绝不覆盖已有文件**，所以在这里停下 —— 请检查 src/markdown.js 的 newResourceName'
          + '（全工程只有这一处命名规则：import-md / import-project / import-dir 与 cli/commands/assets.js'
          + ' 的 copyAsset/copyAttachment 都调它；它若被打桩或不再随机，这里就会先炸）。');
      }
      dest = path.join(dir, nameOf(ext));
    }
    return dest;
  }

  /** IO 薄壳（**签名与行为都不变**）：`fs.existsSync` 是这里唯一与盘有关的一句。
   *  产品侧所有调用点（`resolveImportRefs` / `cli/commands/assets.js` 的 copyAsset·copyAttachment）
   *  都还调它 ⇒ 下游零改动 ✓ */
  function uniqueResourcePath(dir, ext) {
    return uniqueResourcePathBy((p) => fs.existsSync(p), dir, ext, newResourceName);
  }
  /** 非本地引用（URL scheme）。**≥2 个字符才算 scheme** —— Windows 的盘符只有一个字母，
   *  写成 `c:` 若也当协议，绝对路径 `C:\a\x.png` 会被误判成远程引用（那种误判会让文件永远不被复制）。
   *  反向误判（把真 scheme 当成本地路径）不会发生：盘上不会有叫 `https:` 的目录。 */
  const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]+:/i;
  /** 两种资源的人话名（回显/报文共用一处，免得"图片/附件"各写一套） */
  const KIND_LABEL = { image: '图片', file: '附件' };

  function toPosix(p) { return String(p).split('\\').join('/'); }

  /** `abs` 是否**严格位于** `dir` 内部（`rel` 非空且不越出）—— 判"这条引用是不是已经指向项目内"时用。
   *  为什么必须判：引用字符串来自 md 文件（不受我们控制），`../..` 能把它指到项目根之外。 */
  function insideDir(dir, abs) {
    const rel = path.relative(dir, abs);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  function isFile(p) {
    try { return fs.statSync(p).isFile(); } catch (e) { return false; }   // 目录/不存在/没权限 ⇒ 一律"不是文件"
  }

  /** 收集一棵（或多棵）子树上的资源引用（**纯函数**，不读盘）。
   *  @returns {Array<{node,nodeId,nodeTopic,entry,kind,file,caption}>} —— `entry` 是那个
   *   挂在节点上的对象本身（落地时**就地改写** `entry.file`，保证改的就是要写盘的那份数据）。 */
  function collectResourceRefs(roots) {
    const out = [];
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      ['image', 'file'].forEach((kind) => {
        ((kind === 'image' ? n.images : n.files) || []).forEach((entry) => {
          if (!entry || typeof entry.file !== 'string' || !entry.file) return;
          out.push({ node: n, nodeId: n.id, nodeTopic: n.topic, entry: entry,
            kind: kind, file: entry.file, caption: entry.caption });
        });
      });
      (n.children || []).forEach(walk);
    };
    (Array.isArray(roots) ? roots : [roots]).forEach(walk);
    return out;
  }

  /** 单条引用的**规划**（只读盘判断：不复制、不改树、不建目录）。 */
  function planResourceRef(ref, baseDir, projectDir) {
    const rec = {
      node: ref.node, nodeId: ref.nodeId, nodeTopic: ref.nodeTopic, entry: ref.entry,
      kind: ref.kind, raw: ref.file, caption: ref.caption, file: ref.file,
      srcPath: null, dest: null, candidates: [], status: '', reason: ''
    };
    const target = String(ref.file).trim();
    if (URL_SCHEME_RE.test(target)) {
      rec.status = 'remote';
      rec.reason = '不是本地文件（协议 ' + target.slice(0, target.indexOf(':') + 1) + '）—— 本工程不复制外链'
        + KIND_LABEL[ref.kind];
      return rec;
    }
    // ① 引用字符串本身就是**项目内**的有效路径 ⇒ 原样保留（只规范化分隔符），不复制
    if (projectDir) {
      const abs = path.resolve(projectDir, target);
      if (insideDir(projectDir, abs) && isFile(abs)) {
        rec.status = 'in-project';
        rec.srcPath = abs;
        rec.file = toPosix(path.relative(projectDir, abs));
        rec.reason = '已经在项目内';
        return rec;
      }
    }
    /* ② 源文件候选（按序试；**全部记进 rec.candidates**，报文里要逐条说清"为什么没解析到"）。
     *    顺序 = 最可能的布局优先：md 同目录（export-md 的文件夹导出、Obsidian 的"附件在笔记旁"）
     *    → md 同目录下的同名文件 → 当前工作目录（`import-md 项目 assets/x.png` 这种写法）。 */
    const cands = path.isAbsolute(target)
      ? [target]
      : [path.join(baseDir, target), path.join(baseDir, path.basename(target)), path.resolve(target)];
    cands.forEach((c) => {
      const a = path.resolve(c);
      if (rec.candidates.indexOf(a) < 0) rec.candidates.push(a);
    });
    const hit = rec.candidates.filter(isFile)[0];
    if (!hit) {
      rec.status = 'missing';
      rec.reason = '源文件不存在';
      return rec;
    }
    rec.srcPath = hit;
    const ext = path.extname(hit).toLowerCase();
    // 图片的格式闸与 add-image **同一条**（那边是 `不支持的图片格式: .tiff` + 非 0 退出）
    if (ref.kind === 'image' && !IMAGE_EXT_RE.test(ext)) {
      rec.status = 'bad-ext';
      rec.reason = '不是受支持的图片格式: ' + (ext || '（无扩展名）') + '（与 add-image 同一条规则）';
      return rec;
    }
    rec.status = 'copy';
    rec.reason = '将复制进 ' + RESOURCE_DIR[ref.kind] + '/';
    return rec;
  }

  /**
   * 把节点上挂的图片/附件引用**落到项目里**（解析 → 规划 → 复制 → 改写引用）。
   *
   * @param {object|Array} roots 要处理的子树（成功落地时**就地改写** `images[].file` / `files[].file`）
   * @param {{baseDir:string, projectDir?:string, dryRun?:boolean, onMissing?:'refuse'|'detail',
   *          assetDir?:()=>string, attachmentDir?:()=>string}} opts
   *   · `baseDir`      —— 相对引用的基准目录（= md 文件所在目录）
   *   · `projectDir`   —— 目标项目目录（判"引用是否已在项目内"；没有就不判）
   *   · `assetDir` / `attachmentDir` —— **惰性**取项目内目录（`() => ctx.store.assetDir(名称)`）：
   *     它们内部会 `mkdirSync`，惰性调用 ⇒ 拒绝/预览时**不建任何目录** ✓；
   *     路径拼法不许在这里再写一份（目录布局的单源在 `src/data-store.js`）。
   *     （本函数只保证"真要复制时那个目录一定在"——`mkdirSync(recursive)` 兜一下底，
   *     免得调用方给了一个还不存在的目录时，报出来的是一个指不到真因的 ENOENT。）
   * @returns {{ok:boolean, applied:boolean, dryRun:boolean, onMissing:string, refs:Array,
   *            copied:Array, inProject:Array, remote:Array, dropped:Array, blocked:Array}}
   *   `ok:false` ⇒ **什么都没改**（没复制、没改写、没建目录），`blocked` 是逐条的坏引用。
   */
  function resolveImportRefs(roots, opts) {
    const o = opts || {};
    if (!fs || !path) {
      throw new Error('resolveImportRefs 只有 Node 侧可用（浏览器分支没有 fs/path）—— 资源落地是导入命令的事');
    }
    const onMissing = o.onMissing === 'detail' ? 'detail' : 'refuse';
    const baseDir = path.resolve(o.baseDir || process.cwd());
    const projectDir = o.projectDir ? path.resolve(o.projectDir) : null;
    /* 【F-025】**前导区是另一条通道，档位恒为 `detail`**（`onMissing` 管不到它）。
     * 为什么必须分开（这条是实测回归买来的，别合并回去）：前导区是"第一个标题之前"的**正文式**内容 ——
     * 一份笔记开头那张图没带过来，不该让**整篇**进不去（正文/标题/其它图全都在）。
     * 从前它连"被认出来"都没有（⇒ 静默留裂图）；第一次修的时候把它并进了正文那条 `refuse` 档，
     * 结果是 `import-md` 只要前导区有一张图找不到就**整份拒绝** —— 比裂图更糟（实测：`import-md-landing`
     * 的 10 条既有契约全部变红）。⇒ 现在：**正文引用**（`roots`）走 `onMissing` 那一档，
     * **前导区引用**（`o.preambleNode`）恒走 `detail` 一档（摘下来 + 按正文保留 + 逐条点名）。
     * 两档共用同一次解析/复制/改名（本函数唯一实现），只有"坏引用怎么处置"不同。 */
    const bodyRefs = collectResourceRefs(roots).map((r) => planResourceRef(r, baseDir, projectDir));
    const preRefs = collectResourceRefs(o.preambleNode || [])
      .map((r) => planResourceRef(r, baseDir, projectDir))
      .map((r) => Object.assign(r, { channel: 'preamble' }));
    const refs = bodyRefs.concat(preRefs);
    // `blocked` 只收**正文通道**的坏引用 ⇒ 只有它们能触发"整份拒绝"（前导区永不被拦）
    const blocked = bodyRefs.filter((r) => r.status === 'missing' || r.status === 'bad-ext');
    const res = {
      ok: !(blocked.length && onMissing === 'refuse'),
      applied: false, dryRun: !!o.dryRun, onMissing: onMissing, baseDir: baseDir,
      refs: refs, blocked: blocked, copied: [], inProject: [], remote: [], dropped: []
    };
    // 判据不通过 ⇒ 规划就停在这里：**不复制、不改树、不建目录**（"拒绝"必须是干净的拒绝）
    if (!res.ok) return res;

    refs.forEach((r) => {
      if (r.status === 'in-project') {
        r.entry.file = r.file;                     // 规范化后的项目内相对路径（可能是 `./assets/x.png` → `assets/x.png`）
        res.inProject.push(r);
        return;
      }
      if (r.status === 'copy') {
        res.copied.push(r);
        if (o.dryRun) return;                      // 预览：不复制（新文件名真导时才生成）
        const dirFn = r.kind === 'image' ? o.assetDir : o.attachmentDir;
        if (typeof dirFn !== 'function') {
          throw new Error('缺少 ' + (r.kind === 'image' ? 'assetDir' : 'attachmentDir')
            + ' 参数：往哪复制由调用方给（项目内目录的单源是 ctx.store，别在这里再拼一份）');
        }
        const ext = r.kind === 'image'
          ? path.extname(r.srcPath).toLowerCase()
          : (path.extname(r.srcPath).toLowerCase() || ATTACH_EXT_DEFAULT);
        /* 目录算一次就传进去（`dirFn()` 内部会 mkdirSync，重摇时不该反复建目录）；
         * 【批9】撞名就重摇、绝不覆盖已存在的文件 —— 为什么必须有这道闸见 `uniqueResourcePath` 的注释
         * （同一毫秒的两条引用会撞名，从前第二次复制会**静默覆盖**掉第一次那份）。 */
        const dest = uniqueResourcePath(dirFn(), ext);
        fs.mkdirSync(path.dirname(dest), { recursive: true });   // 兜底：目录必须真在（见函数头）
        /* 【卡 tmwd77v6n】用户资产走 `sync-guard`，但要**显式关掉 200 B 下限**（minBytes:0）。
         * 理由：那条下限防的是"第一方代码/文档被 writeFileSync 写成 4 字节"，而**用户图片/附件**
         * 13 B（1×1 PNG、测试夹具、极小图标）是完全合法的素材 —— 拿 200 B 去卡它就是把正常素材判坏。
         * 关掉下限后仍保留 sync-guard 的两条真判据：读不了、内容恰是编码名。
         * 仍然**只有一处复制实现**（本文件不另写 fs.copyFileSync 兜底）。 */
        SG.copyGuarded(r.srcPath, dest, { minBytes: 0 });
        r.dest = RESOURCE_DIR[r.kind] + '/' + path.basename(dest);
        r.file = r.dest;
        r.entry.file = r.dest;
        return;
      }
      /* 三条落到这里的引用，**同一处置**（摘掉这一条 + 那一行按正文保留，内容不丢、不留坏引用）：
       *   · `remote`（非本地引用，永远走这一档）；
       *   · `missing` / `bad-ext` 且本通道是 `detail` 档（整库导入、以及**前导区通道**恒走这一档）。
       * 正文通道 + `refuse` 档的坏引用**到不了这里** —— 上面 `!res.ok` 就已经整份拒绝了。
       * ⚠️ 前导区的节点是调用方给的**一次性占位节点**：这里写进它的 `detail` 就是"按正文保留"的那份，
       *   由调用方并到真正的落点（`preambleNode.detail`）—— 别以为它会被丢掉。
       *
       * ⚠️ **`--dry-run` 也要真的改这棵（内存里的）树**（2026-10-31 修）：从前这里有一句
       *   `if (o.dryRun) { bucket.push(r); return; }` —— 于是预览**不模拟"摘掉"这一步**，而真跑会摘。
       *   后果实测到了：`import-md --dry-run` 的计划说"将改动 7 个对象（node 2）"，真跑只改 6 个
       *   （node 1）⇒ 正好撞上 W8 的判据③"预览与真跑同一份判据"（`tests/import-md-landing.test.js`
       *   的 G1 红：`expected {"node":1,…} to deeply equal {"node":2,…}`）。
       *   dry-run 的这棵树本来就是**调用方的一次性拷贝**（`ctx.mutate` 的 dry 分支就是"在拷贝上跑
       *   同一个改动函数"）⇒ 在这里改它与"真跑后的样子"一致，且一个字节都不会落盘。 */
      const list = r.kind === 'image' ? r.node.images : r.node.files;
      const bucket = r.status === 'remote' ? res.remote : res.dropped;
      const at = list ? list.indexOf(r.entry) : -1;
      if (at >= 0) list.splice(at, 1);
      if (list && !list.length) delete r.node[r.kind === 'image' ? 'images' : 'files'];   // 不留空数组
      /* ⚠️ 两条通道的"按正文保留"**写法不同**（故意的，理由见下，别合并）：
       *   · 正文通道：沿用既有那一行（`resourceLine` → `markdownToHtml`）—— 那是 W19 定的口径，
       *     行为不许在本批改变（`tests/import-refs.test.js` 的源码级断言就钉着这一行）。
       *   · **前导区通道：不往正文里写任何东西**。理由不是"省事"，是一条既有契约：
       *     `tests/import-md-landing.test.js` 的 B1 钉着"**落盘的前导文本与夹具前导原文逐字相等**"，
       *     而它的剥壳②明写"图片行**不给正文贡献文本**" ⇒ 前导区这条通道一旦往里塞一句解释
       *     （哪怕是"这里原本有张图"），B1 立刻红。⇒ 这条通道的可见性全部由**报告**承担：
       *     它照常进 `dropped` 桶（`printRefReport` 逐条点名：哪个节点 / 原样路径 / 为什么 /
       *     按序试过哪些路径），`--json` 的 `resourceRefs.dropped` 里也有——**不是静默丢**，
       *     只是"不在正文里留字"。 */
      const html = convert.markdownToHtml(resourceLine(r.kind, r.raw, r.caption));
      if (html && r.channel !== 'preamble') r.node.detail = r.node.detail ? r.node.detail + '\n' + html : html;
      bucket.push(r);
    });
    res.applied = !o.dryRun;
    return res;
  }

  /**
   * 提纲文本 → **逐行的围栏状态**（`markdownToTree` 与"数标题"共用**这唯一一份**围栏判定）。
   *
   * 为什么单独抽出来：围栏代码块里的 `# x` 是**代码注释**，不是标题。这条判定从前只活在
   * `markdownToTree` 的循环里，而别处（`src/doc-import.js` 的 `finishOutline`、`import-project`
   * 的 dry-run 预览）各自拿朴素正则 `/^(#{1,6})\s+\S/` 又数了一遍 ⇒ 同一件事两处口径、必然漂移：
   * 一份带 shell/python 代码的经验笔记，`--dry-run` 自报 **216** 个标题而真建 **72** 个节点
   * （差 144 = 围栏里的 `#`）。修法不是"把正则改聪明"，而是**只留一处判据**：
   * 谁要问"哪几行是标题"，都从这里过。
   *
   * 边界（与 `markdownToTree` 逐字一致，别在这里"顺手改进"）：
   *   · 围栏标记 = 去掉首尾空白后**以 ``` 开头**的行（四空格缩进的代码块**不**在此列，与既有行为一致）；
   *   · 开围栏与收围栏的那两行都算 `isFence`；`inFence` 表示**这一行处于围栏内部**
   *     （开围栏那行为 `false`、收围栏那行为 `true`）—— 消费方据此分辨"这是开还是收"；
   *   · 未闭合的围栏 ⇒ 其后所有行都算围栏内（与建树时"整段原样收集"同一结论）；
   *   · `line` 已剥掉行尾空白（`markdownToTree` 一直这么用），`raw` 是原样。
   *
   * @param {string} md 提纲文本
   * @returns {Generator<{raw:string, line:string, trimmed:string, isFence:boolean, inFence:boolean}>}
   */
  function* outlineLines(md) {
    let inFence = false;
    for (const raw of String(md == null ? '' : md).split(/\r?\n/)) {
      const line = raw.replace(/\s+$/, '');
      const trimmed = line.trim();
      const isFence = /^```/.test(trimmed);
      const inside = inFence;              // 这一行的**解读语境**（在围栏内 ⇒ 什么都不解读）
      if (isFence) inFence = !inFence;
      yield { raw: raw, line: line, trimmed: trimmed, isFence: isFence, inFence: inside };
    }
  }

  /**
   * 提纲文本 → **标题行清单**（`[{level, topic, line}]`，顺序 = 出现顺序）。判据全在 `outlineLines`。
   *
   * 与 `markdownToTree` 的建节点条件**逐条对齐**（否则"数出来的"与"建出来的"又会分叉）：
   *   · 只看 `heading` 形态的 `#`（列表形态的 `- 标题` 不算标题，它们由 `L_RE` 那条路处理）；
   *   · `H_RE` 要求 `#` 后至少一个空白，`topic` 为**去空白后非空**才建节点
   *     （`# ` 这种空标题建不出节点 ⇒ 这里也不数，否则就是虚高）。
   * ⇒ 同一份提纲：`outlineHeadingLines(md).length` **等于** `markdownToTree` 建出来的节点数
   *   （唯一的已知差：缺层时 `markdownToTree` 会补"（层级N）"**占位节点**，那不是标题 ——
   *   所以"标题数"与"节点数"若有差，差多少必须由调用方如实报出，不许把差值藏进口径里）。
   */
  function outlineHeadingLines(md) {
    const out = [];
    for (const it of outlineLines(md)) {
      if (it.inFence || it.isFence) continue;       // 围栏行与围栏内：一律不是标题
      const m = H_RE.exec(it.line);
      if (!m) continue;
      const topic = m[2].trim();
      if (!topic) continue;                          // 空标题：建不出节点 ⇒ 不数（与 openNode 同一判据）
      out.push({ level: m[1].length, topic: topic, line: it.line });
    }
    return out;
  }

  /**
   * 提纲文本 → `{headings, levelCounts}`（`--dry-run` 的"N 个标题"与 `stats.levelCounts` 的唯一来源）。
   * 纯派生：判据在 `outlineHeadingLines`（⇒ 在 `outlineLines`），本函数**不含任何第二份正则**。
   */
  function countOutlineHeadings(md) {
    const lines = outlineHeadingLines(md);
    const levelCounts = {};
    lines.forEach((h) => { levelCounts[h.level] = (levelCounts[h.level] || 0) + 1; });
    return { headings: lines.length, levelCounts: levelCounts };
  }

  /**
   * Markdown 大纲 → 追加到 parent 下的节点树
   * @returns {{data, addedCount, preamble, preambleRefs}} data 为新子树（根），addedCount 为新增节点数；
   *   `preamble` 是第一个标题之前的正文（HTML），`preambleRefs` 是那段正文里**认出来但没挂载**的
   *   资源引用（【F-025】：口径不变，只交给调用方去落地/报告）
   */
  function markdownToTree(md, parentId, genId) {
    const g = genId || idGen;
    const rawLines = String(md || '').split(/\r?\n/);
    const mode = detectMode(rawLines);
    // 栈：每层最近节点；栈底是 parent 占位
    const stack = [{ id: parentId, children: [] }];
    let addedCount = 0;
    let cur = null;
    let seg = null; // 期望写入 cur.detail 的连续片段 { kind, lines }
    /* 【W14】第一个标题**之前**的正文：原实现直接跳过（`if (!cur) continue`）⇒ **静默丢内容**。
     * 现在按"段"收集起来（与原 seg 同一套聚合规则），末尾转成 HTML 交回调用方，
     * 由调用方落到**本次导入的父/文件节点**的 detail 开头 —— 三条导入路同一条规则，落点在回显里说明。
     * 边界：前导区里的 `![图](…)` / `[附件](…)` **不当资源挂载**（那属导入资源的坏引用问题，W19），
     * 一律按正文处理 ⇒ 内容不丢，也不会凭空往 images/files 里塞一条指向不存在文件的引用。 */
    const preSegs = [];
    /** 【F-025】前导区里**认出来但没挂载**的资源引用（按出现顺序）：`[{kind, file, caption}]`。
     *  口径不变（**不进 `images/files`**、`preamble` 一个字节不改），只是把它们**交出去** ——
     *  "复制 + 计入报告"必须由调用方做，因为解析要的基准目录/项目目录在这一层根本没有
     *  （见下面 `if (!cur)` 分支里那段注释）。不交出来，调用方连"有这条引用"都不知道。 */
    const preRefs = [];

    function flushSeg() {
      if (seg && seg.lines.length) {
        const text = seg.lines.join('\n');
        if (cur) {
          const html = convert.markdownToHtml(text);
          if (html) cur.detail = cur.detail ? cur.detail + '\n' + html : html;
        } else {
          preSegs.push(text);          // 前导段：先收原文，末尾统一转换（与上面同一个 convert）
        }
      }
      seg = null;
    }

    function openNode(topic, level) {
      flushSeg();
      /* 展开状态的默认值：**【折叠默认】新产生的节点一律显式 `expanded:false`**。
       * 为什么：① 用户反馈"新开的树 / 新编辑的子树应当默认折叠"（打开一片全展开、要滚很久才找到东西）；
       *        ② `expanded` 是唯一"缺键即 true"的字段（见 `src/schema.js` 与 `docs/DATA-FORMAT.md`）
       *           ⇒ 想折叠**必须显式写 false**，靠省略永远折不起来 ✓；
       *        ③ 单源：渲染层不再兜底展开（`app-core.js` 的 `renderMind` 去掉了 `expand_to_depth(3)`，
       *           并在打开项目时做一次"只展开根"的**视图归一**）。
       * ⚠️ `level` 是**1 基**的（标题模式取 `#` 的个数、列表模式 `floor(缩进/2)+1`，见下面两处
       *    `openNode(...)` 调用）⇒ `level === 0` 恒不成立、这里**永远是 false**。写成这个形状是照
       *    实施规格的措辞（"只根为 true、其余 false"）：**根 = 调用方的 parent**，而 parent 的
       *    `expanded` 由本函数**一个字节都不写**（判据：import 后父节点逐字节未变）——
       *    别把它"顺手修"成 `level === 1`：那会把导入子树的第一层又展开，正是本批要治的形态。 */
      const node = { id: g(topic), topic, expanded: level === 0, children: [] };
      // 调整栈深度：level-1 层为父
      while (stack.length > level) stack.pop();
      while (stack.length < level) {
        // 中间缺层：用占位节点兜底，避免结构损坏。【折叠默认】占位节点同样是**新节点** ⇒ 显式 false
        const holder = { id: g('层级' + (stack.length + 1)), topic: '（层级' + (stack.length + 1) + '）', expanded: false, children: [] };
        stack[stack.length - 1].children.push(holder);
        stack.push(holder);
        addedCount++;
      }
      stack[stack.length - 1].children.push(node);
      stack.push(node);
      cur = node;
      addedCount++;
    }

    /* ⚠️ 围栏代码块必须**整段原样**收集 —— 围栏状态本身**只有一处实现**（`outlineLines`）：
     *   · 本循环消费它（下面这几支）；
     *   · 统计"提纲里有多少个 `#` 标题"（`outlineHeadingLines` / `countOutlineHeadings`）也消费它。
     *   ⇒ "这一行算不算标题"**只有一个判据**。从前统计用的是朴素正则 `/^(#{1,6})\s+\S/`，
     *   于是同一份带围栏的经验笔记：`--dry-run` 自报 **216** 个标题、真建 **72** 个节点（差 144，
     *   全是围栏里的 `#`）—— 那是 `A1`「同一件事只有一处实现」的违例形状，已按单源修掉。
     *
     * 围栏要隔绝三件事：
     *   ① 空行不得触发 flushSeg（否则跨空行的围栏被切成多段、各段独立转 HTML ⇒ 代码碎成 <p>/<li>）；
     *   ② 围栏内的 `# 标题` / `- 列表` / 图片附件语法**一律不解读**（C 的 `#include`、shell 的 `# 注释`
     *      都是代码，不是结构）；
     *   ③ 缩进与 `>` 前缀不做任何加工（`kind:'text'` 不 strip）。
     * 实测代价（本次导入 day3/day4 案例程序时才发现）：Makefile 源 7 行 → detail 只剩 1 行；
     * netlink_user.c 143 行 → 6 行 —— 属"静默损坏"类，比报错危险得多。
     * 收尾标记也要收进段里，`markdownToHtml` 才能把它渲染成 `<pre><code>`。 */
    for (const it of outlineLines(md)) {
      const line = it.line;
      if (it.inFence) {
        seg.lines.push(line);
        if (it.isFence) { flushSeg(); }                  // 收尾 ⇒ 整段立刻定格
        continue;
      }
      if (it.isFence) {                                  // 开围栏
        flushSeg();
        seg = { kind: 'text', lines: [line] };
        continue;
      }
      if (mode === 'heading') {
        const m = H_RE.exec(line);
        if (m) {
          const topic = m[2].trim();
          if (!topic) continue;
          openNode(topic, m[1].length);
          continue;
        }
      } else {
        const m = L_RE.exec(line);
        if (m && m[2].trim()) {
          const indent = m[1].replace(/\t/g, '  ').length;
          openNode(m[2].trim(), Math.floor(indent / 2) + 1);
          continue;
        }
      }
      const t = line.trim();
      if (!t) { flushSeg(); continue; }
      if (!cur) {
        // 【W14】第一个标题之前的正文 —— **不丢**：收进前导段（见上面 preSegs 的说明）
        /* 【F-025】前导区里的资源引用：**认定 + 交出 + 从正文里摘掉**（三条口径都写在这里）：
         *   ① 认定：用同一处判据 `splitResourceRefs`（整行 / 行内都认），不另写语法；
         *   ② 交出：`preambleRefs` 逐条交给调用方 —— 复制要有"基准目录 + 项目目录"，
         *      本层两者都没有（真在这里拼一套路径就是第二份实现 ✗）；
         *   ③ 摘掉：留在正文里必然渲成 `<img src="源目录相对路径">` 而项目里没有那个文件 ⇒ 裂图。
         *      "摘掉是不是静默删？"不是：这条引用**已经交出去了** —— 接管它的那一跳负责复制它；
         *      真落不了地（源文件不存在）时，接管方按既有口径**逐条点名**并降级成正文
         *      （`resolveImportRefs` 的 dropped + 报告），所以它不会被无声抹掉。
         *      ⚠️ 这一条与 W14 的"前导正文一个字都不丢"不冲突：丢的只是**资源语法**，
         *      它换成了 `images/files` 里的一条；文字一个字节没动。 */
        const preTook = splitResourceRefs(t);
        preTook.refs.forEach((r) => preRefs.push({ kind: r.kind, file: r.file, caption: r.caption }));
        /* 认出来的那条**从正文里摘掉**（【F-025】落地这一跳的必然结果）：留在正文里就会渲成
         * `<img src="源目录相对路径">`，而项目里没有那个文件 ⇒ **裂图**；何况这条引用已经交给
         * 调用方去复制，留在正文里等于同一件事表达两遍（其中一遍永远是坏的）。
         * 剩下的文字**原样保留**；整行只有那条引用 ⇒ 这一行不留 —— 即"图片行不给正文贡献文本"，
         * 与 `tests/import-md-landing.test.js` 的剥壳②同一条口径。 */
        const body = preTook.refs.length ? preTook.text : t;
        if (!body) continue;
        if (!seg || seg.kind !== 'text') { flushSeg(); seg = { kind: 'text', lines: [] }; }
        seg.lines.push(body);
        continue;
      }
      /* 【20261001】资源引用：**整行**（改前唯一认的形态）与**行内**（本批补的）走**同一处判据**
       * `splitResourceRefs` —— 改前这里是 `const res = parseResource(t)`，整行资源行照旧落成
       * images/files 一条、行为逐字节相同；差别只在"夹在文字中间"的那条现在也被认出来。 */
      const took = splitResourceRefs(t);
      if (took.refs.length && !took.text) {
        // 整行只有那张图（= 改前的"整行资源行"）：顺序与改前**逐字相同**（先断段、再登记）
        flushSeg();
        took.refs.forEach((res) => {
          if (res.kind === 'image') (cur.images = cur.images || []).push({ file: res.file, caption: res.caption });
          else (cur.files = cur.files || []).push({ file: res.file, caption: res.caption });
        });
        continue;
      }
      if (took.refs.length) {
        // 行内：先登记资源，段落**不打断**（剩下的文字接着往 seg 里收）
        took.refs.forEach((res) => {
          if (res.kind === 'image') (cur.images = cur.images || []).push({ file: res.file, caption: res.caption });
          else (cur.files = cur.files || []).push({ file: res.file, caption: res.caption });
        });
      }
      const body = took.refs.length ? took.text : t;
      const kind = /^>/.test(body) ? 'quote' : 'text';
      if (!seg || seg.kind !== kind) { flushSeg(); seg = { kind, lines: [] }; }
      seg.lines.push(kind === 'quote' ? body.replace(/^>\s?/, '') : body);
    }
    flushSeg();
    /* 【W14】前导正文 = 第一个标题之前的正文（整篇都没有标题时 = 全篇）。
     * 用**同一个** convert 转换（不另写解析）⇒ 与 detail 的其它来源同源。 */
    const preamble = preSegs.length ? convert.markdownToHtml(preSegs.join('\n\n')) : '';
    /* 【F-025】`preambleRefs` = 前导区里认出来的资源引用（`[{kind,file,caption}]`，按出现顺序）。
     * **只加字段**：`preamble` 与 `images/files` 的语义一个字节都没变 ⇒ 不消费它的调用方行为不变
     * （`tests/markdown.test.js` 的 W14 那组断言原样成立）。 */
    return { data: stack[0], addedCount, preamble: preamble, preambleRefs: preRefs };
  }

  /* ================= export-md 的「读向」标注（**唯一一处**语法；导入侧没有对应解析器） =================
   * 定位（同一段话也写进 `cli/registry.js` 的 `export-md` desc ⇒ 进生成物 `docs/CLI.md`）：
   *   `export-md` 是**读向**导出（给编辑器 / 人 / AI 读），**不是**可回灌的备份。
   *   ① 保证：读得懂、**不静默丢**（不导的东西逐条点名）；
   *   ② **不**保证 `export-md` → `import-md` 往返等价 —— 那是 `export-json` 的职责；
   *   ③ **不许**为了"往返好看"发明一套私有标记语法（那会变成第二份数据格式）。
   *
   * 原先**静默丢掉**的是 v3 之后加上的四样（改前实测：`exportMd` 函数体里 `items` / `tags` /
   * `verified` / `localPath` 的出现次数都是 0）：
   *   · `items[]`   ⇒ 节点下的**有序子列表**（`1.` 起头）。条目是"挂在节点上的多段内容"，
   *                   天然对应列表项；节点正文仍走 `>` 引用块 ⇒ 两者**结构上可分辨**
   *                   （读者不会把"条目"读成"正文的一部分" —— 这是本段最要紧的一条：
   *                   把 items 拼进 detail 后面，会让"有 items 的节点"与"detail 里恰好有
   *                   类似文字的节点"在导出物里**无法区分**）。
   *   · `tags`      ⇒ 行内 `#标签`（节点级挂在节点行尾、条目级挂在条目括注里），**不另起一节**。
   *   · `verified`  ⇒ 条目括注里恒显「已核 / 未核」。**未核也显示**：只显示"已核"的话，
   *                   读者分不清"这条未核"与"这一行丢了标注"；而**未核比例**正是这份导出
   *                   最该让人看见的东西（与 `health` 的读数口径一致）。
   *   · `localPath` ⇒ 行内**路径原文** + 一句失效说明（为什么不写成链接见 `nodeAnnotation`）。
   *
   * 三条**定死的取舍**（别在别处再解释一遍；口径与判据见 `tests/export-md-extras.test.js`）：
   *   ① `--with-detail` **只管 `detail`**，上面四样一律**不受它控制**：它们是**结构与标注**，
   *      不是"正文长文"。若把 items 也跟着关掉，条目化节点在缺省档下会变成"只有一个标题、
   *      零内容"—— 那比不导出更坏（静默丢内容）。
   *   ② 有 `items` 的节点**不导 `detail`**：按 `docs/ITEM-MODEL.md` §2，`detail` 逐字节等于
   *      `renderDetail(items)` ⇒ 导两遍就是同一份内容写两次，且读者无法知道哪份是真源。
   *   ③ 四样一个都没有 ⇒ 输出与**改动前逐字节相同**（下面每个标注点都以"有东西才写"为守卫）。
   */
  /** 说明行：只在**真有东西要解释**时出现（见上面 ③）。写成 HTML 注释 ⇒ 渲染视图里不占版面，
   *  但读源文件的人/AI 一眼能看到"`1.` 是什么、括注是什么、这份文件为什么不能回灌"。 */
  const EXPORT_LEGEND = '<!-- export-md（读向导出）：`#`/`-` 起头 = 节点；`>` 起头 = 节点正文（detail）；'
    + '`1.` 起头 = 该节点的条目（items），行尾括注 = 核验状态 · 出处 · 条目标签；'
    + '节点行 `｜` 之后 = 节点级标签与本机目录（localPath）。'
    + '本文件**不可回灌**（往返/备份请用 export-json），也不为往返发明标记语法。 -->';

  /** 压成**一行**（标注全都是行内的：换行会把一条标注劈成两行、被读成正文）。 */
  function inlineText(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  }

  /** 行内代码：能包就包。含反引号时**不包也不改写** —— 把用户的路径/标签改掉比少一对反引号更糟。 */
  function codeSpan(v) {
    const s = inlineText(v);
    if (!s) return '';
    return s.indexOf('`') < 0 ? '`' + s + '`' : s;
  }

  /** `tags` → `` `#a` `#b` ``；空数组 / 非数组 ⇒ 空串（**不产生标注** ⇒ 输出不多一个字节）。 */
  function tagSpans(tags) {
    if (!Array.isArray(tags)) return '';
    const out = [];
    tags.forEach((t) => {
      if (typeof t !== 'string') return;
      const s = inlineText(t);
      if (s) out.push(codeSpan('#' + s));
    });
    return out.join(' ');
  }

  /** 节点行尾的标注（`｜` 之后）：节点级标签 + `localPath`。两样都没有 ⇒ `''`。
   *
   *  为什么 `localPath` **不写成 markdown 链接**（口径要求"说清为什么打不开"）：
   *  它按 `docs/DATA-FORMAT.md` §2 是"**本机绝对路径**"（如 `E:\markdown\M1`），
   *  天生**不可能**出现在导出目录里 ⇒ 任何相对链接都必然指不到；写成 `file:///…` 只在
   *  "同一台机器 + 认这种链接的编辑器"里才可点，反而制造"别人点了没反应"的假象 ——
   *  与"说清为什么打不开"直接冲突。⇒ 给**路径原文**（可复制、可粘到资源管理器）+ 一句失效说明。
   */
  function nodeAnnotation(node) {
    const parts = [];
    const tags = tagSpans(node && node.tags);
    if (tags) parts.push(tags);
    const lp = node && typeof node.localPath === 'string' ? inlineText(node.localPath) : '';
    if (lp) {
      parts.push('本机目录 ' + codeSpan(lp)
        + '（本机绝对路径，不在导出目录内 —— 换机器/换盘即失效，别人打不开）');
    }
    return parts.length ? ' ｜ ' + parts.join(' ｜ ') : '';
  }

  /** `<li>…</li>`（**单条**外壳）剥掉。不剥的话 `htmlToMarkdown` 会再写一个列表标记，
   *  条目行变成 `1. - 内容`（同一行两个列表标记，读者以为是嵌套列表）。 */
  const LI_ONLY_RE = /^<li\b[^>]*>([\s\S]*)<\/li>\s*$/i;

  function stripSingleLi(html) {
    const s = String(html == null ? '' : html);
    const m = LI_ONLY_RE.exec(s);
    if (!m) return s;
    if (/<\/?li\b/i.test(m[1])) return s;   // 里面还有 <li> ⇒ 不是"单条外壳"，原样交给转换器
    return m[1];
  }

  /** 条目正文首行**不能**与序号挤在一行的情形（块级标记）：围栏 / 标题 / 引用 / 表格 / 列表项。
   *  不是排版洁癖：`1. ```c` 会让整段代码不再是围栏（内容还在，但读起来是乱的）。 */
  const BLOCK_HEAD_RE = /^(```|~~~|#{1,6}\s|>|\||[-*+]\s|\d+[.)]\s)/;

  /** 一条条目的正文 → markdown 行（**不含**序号与缩进）。多段（rich 条目：表格/代码/引文）⇒ 多行。
   *  ⚠️ 能力边界（如实登记）：续行只裁行尾空白，**保留行首缩进**（代码块的缩进是内容）；
   *  但条目正文里**块内**的相对缩进不会在这里重排 —— 本函数不改写内容，只摆放位置。 */
  function itemBodyLines(item) {
    if (!item || typeof item !== 'object') return [];
    if (item.type === 'qa') {
      const qa = item.qa && typeof item.qa === 'object' ? item.qa : {};
      const q = inlineText(qa.q);
      const a = String(qa.a == null ? '' : qa.a).split(/\r?\n/)
        .map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim());
      if (!a.length) return q ? ['问：' + q] : [];
      const head = (q ? '问：' + q + ' ｜ 答：' : '答：') + a[0].trim();
      return [head].concat(a.slice(1));
    }
    return convert.htmlToMarkdown(stripSingleLi(item.html))
      .split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim());
  }

  /** 条目行尾的括注：**核验状态（恒显）** · 出处 · 条目标签。 */
  function itemAnnotation(item) {
    const it = item && typeof item === 'object' ? item : {};
    const parts = [];
    const v = it.verified;
    if (v && typeof v === 'object') {
      const how = inlineText(v.how);
      parts.push(how ? '已核：' + how : '已核');
    } else {
      parts.push('未核');                    // 契约：缺失 = 未核（`docs/ITEM-MODEL.md` §1）
    }
    const src = (Array.isArray(it.src) ? it.src : [it.src])
      .filter((s) => typeof s === 'string').map((s) => inlineText(s)).filter(Boolean);
    if (src.length) parts.push('出处：' + src.join('、'));
    const tags = tagSpans(it.tags);
    if (tags) parts.push(tags);
    return '（' + parts.join(' · ') + '）';
  }

  /** 一个节点的条目块 → 行数组。
   *  @param {Array} items 该节点的 `items`（数组顺序 = 呈现顺序）
   *  @param {string} indent 节点行的缩进；条目再深一级（`1.` 前 +2 空格、块续行再 +2）
   *  @returns {string[]}
   */
  function itemLines(items, indent) {
    const out = [];
    (Array.isArray(items) ? items : []).forEach((item, i) => {
      const body = itemBodyLines(item);
      const ann = itemAnnotation(item);
      const seq = String(i + 1) + '.';
      const base = indent + '  ';
      if (!body.length) { out.push(base + seq + ' ' + ann); return; }
      const head = body[0].trim();
      if (body.length > 1 || BLOCK_HEAD_RE.test(head)) {
        // 序号独占一行，块原样缩进（序号留在标注里 ⇒ 核验状态仍然看得见）
        out.push(base + seq + ' ' + ann);
        body.forEach((l) => out.push(base + '  ' + l));
        return;
      }
      out.push(base + seq + ' ' + head + ann);
    });
    return out;
  }

  /**
   * 节点树 → Markdown 大纲
   *
   * **读向**导出（见上面那一大段）：`items` / `tags` / `verified` / `localPath` **恒导出**，
   * `--with-detail` 只管 `detail`；四样都没有的节点与改动前**逐字节相同**。
   * @param {object} root 根节点
   * @param {object} opts { format: 'heading'|'list', withDetail, withResources }
   * @returns {string}
   */
  function treeToMarkdown(root, opts) {
    const o = opts || {};
    const fmt = o.format === 'list' ? 'list' : 'heading';
    const out = [];
    let annotated = false;              // 有没有"需要解释的东西"（决定要不要加说明行，见 ③）
    const walk = (node, level) => {
      const indent = fmt === 'list' ? '  '.repeat(Math.max(0, level - 1)) : '';
      const ann = nodeAnnotation(node);
      if (ann) annotated = true;
      if (fmt === 'heading') {
        // Markdown 只支持 1–6 级标题（H_RE 也只认 1–6）。
        // 超过 6 层若继续 `'#'.repeat(level)`，会生成 `#######` —— 导入时**认不出来**，
        // 该节点被降级成父节点 detail 里的一行字面井号，即**静默丢节点**
        // （实测 8 层树往返后只剩 L1..L6）。故这里夹取到 6，并以缩进保留深度信息，
        // 使深层节点至少在视觉上可区分、且仍能被导入成节点。
        const lv = Math.min(6, Math.max(1, level));
        const extra = level > 6 ? '　'.repeat(level - 6) : '';
        out.push('#'.repeat(lv) + ' ' + extra + node.topic + ann);
      } else {
        out.push(indent + '- ' + node.topic + ann);
      }
      /* ③' 有 `items` ⇒ `detail` **不导**（见上面 ②）：它是 `renderDetail(items)` 的派生缓存，
       * 导两遍就是同一份内容写两次。这一条不受 `--with-detail` 影响（那是"要不要正文"，
       * 不是"要不要把同一份内容写两遍"）。 */
      const hasItems = Array.isArray(node.items);
      if (hasItems && node.items.length) annotated = true;
      if (o.withDetail && node.detail && !hasItems) {
        const quote = convert.detailToMarkdown(node.detail);
        if (quote) out.push(quote);
      }
      if (hasItems) itemLines(node.items, indent).forEach((l) => out.push(l));
      // withResources：把节点挂载的图片/附件写成相对路径链接
      // （配合 export-md 文件夹导出：md 与 assets/、attachments/ 同目录，链接可用）
      // ⚠️ 语法只有一处（`resourceLine`）：导入侧把"降级成正文"也复用它，导出/导入才成对
      if (o.withResources) {
        (node.images || []).forEach((img) => out.push(resourceLine('image', img.file, img.caption)));
        (node.files || []).forEach((f) => out.push(resourceLine('file', f.file, f.caption)));
      }
      (node.children || []).forEach((c) => walk(c, level + 1));
    };
    walk(root, 1);
    /* 说明行**只在真有东西要解释时**出现。这一条是"不误伤"判据的一半：
     * 四样一个都没有的树，下面这个 `if` 不成立 ⇒ 返回的就是改动前那句 `out.join('\n')`。 */
    if (annotated) out.unshift(EXPORT_LEGEND);
    return out.join('\n');
  }

  return {
    markdownToTree, treeToMarkdown, idGen,
    /* 说明行本身也给出去：判别力证明与"这份导出怎么读"的诊断要能引用**同一份**常量
     * （不在测试里另抄一份字符串 —— 抄一份就等着漂移）。 */
    EXPORT_LEGEND,
    /* 提纲的**逐行围栏状态**与"数标题"：`src/doc-import.js` 的 `finishOutline`（`--dry-run` 报的
     * "N 个标题"）与 `cli/commands/project.js` 的 dry-run 预览（`topHeadings`）都调这两项 ——
     * 三处问"这一行算不算标题"共用同一个判据，不许各自拿正则再数一遍（A1：同一件事只有一处实现）。 */
    outlineLines, outlineHeadingLines, countOutlineHeadings,
    // 【W19】导入资源的引用解析与落地（两条 import 命令 + 将来的 import-dir / W12 都调这里）
    resolveImportRefs, collectResourceRefs, resourceLine,
    /* 【20261001】行内引用的**判据本体**（纯函数：一行 → `{refs,text}`）。导出是为了两件事：
     * ① 单测能直接钉"哪一行算不算引用"（不必先造盘）；
     * ② 判别力证明能把它换成"永远不认"的实现（本次注入证明就这么做）。 */
    splitResourceRefs,
    RESOURCE_DIR, IMAGE_EXT_RE, IMAGE_EXT_TEXT, KIND_LABEL,
    /* 【批10】资源新名字的**唯一实现**（导出面只加这三项，命名/摇名逻辑一个字没动）：
     * 导出是为了让 `cli/commands/assets.js` 的 copyAsset / copyAttachment **调用同一处**
     * 而不是再写一份 —— `cli`(rank 2) → `src`(rank 1) 方向合法，单向门禁实跑无环。
     * 漏了这三项的话：`require` 进来是 `undefined`、`node --check` 照样绿，只有
     * **行为判据**（顶层 require 了这两个函数的模块，调用时必须走到这一处）才抓得住 ——
     * 见 `tests/import-refs.test.js` 的【批10】T7/T8。 */
    newResourceName, uniqueResourcePath, RESOURCE_NAME_MAX_TRIES,
    /* 【G-15 下沉】纯核心（`taken` / `newName` 全由调用方注入，函数体里没有 `fs`）——
     * 浏览器端也能加载，判据可喂两个函数就测（`tests/markdown-resource-path.test.js`）。 */
    uniqueResourcePathBy
  };
});
