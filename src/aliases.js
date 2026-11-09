/* ============================================================
 * src/aliases.js —— 检索的**别名表**（用户会怎么说 → 库里怎么写）
 * ------------------------------------------------------------
 * 为什么需要它：`T-079` 的检索基准（`.review/20261108-检索基准/`）量出来的**唯一**硬缺口是
 *   **词表不匹配** —— 7 道"标题里有唯一关键词"的题全中、5 道"同义词/大概意思"的题**全不中**。
 *   这一格不是"检索坏了"，是"用户说的词库里没有"。
 *
 * 三条纪律（判据直接钉它们）：
 *   ① **方向只有一个**：`aliases` 里的词是**用户会说**的，`term` 是**库里实际用**的。
 *      别写成同义词百科（把库里术语也塞进 aliases 会让展开链自激、也会掩盖真实词表缺口）。
 *   ② **只扩查询，不改命中逻辑**：展开出的是**或**语义（原词 ∪ 别名对应的库内词），
 *      命中判定、排序、热度、预算**一个字节都不动**（`src/item-index.js` / `src/palette-rank.js` 不碰）。
 *   ③ **不许静默改词**：结果里要标出 `经别名命中：<用户词> → <库内词>`；`--json` 给 `alias{}` 字段。
 *      （否则用户以为自己搜的词真的在库里，而实际上是替他换了词。）
 *
 * 可维护性：
 *   · 每条都带 `why`（为什么加）与 `ref`（依据：基准题号 / 观察）；
 *   · `alias-list` 命令列出现有全部别名（含 why/ref），加词必须同时给理由；
 *   · 环境变量 `AI_MINDMAP_NO_ALIASES=1` ⇒ **整表停用**（判别力自检用：停用后那 5 题必须回落）——
 *     这个开关只在"证明别名真的起了作用"时用，不是给用户日常关的。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MMAliases = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * 别名表。`term` = **库里的词**（展开后拿它去搜）；`aliases` = 用户可能说的词。
   * ⚠️ 加新条目的门槛：必须能指出"哪一道基准题/哪一次真实输入"证明了它 —— 写进 `ref`。
   */
  /* 【tmw4yy72t】用户别名（alias add 写进 userData/aliases.json）—— 与内置表**合并参与展开**，
   * 但 list() 仍只回内置表（维护命令自己区分 builtin/user）。 */
  let USER_ENTRIES = [];
  function setUserEntries(list) { USER_ENTRIES = Array.isArray(list) ? list : []; }

  const ENTRIES = Object.freeze([
    { term: 'TCP拥塞', aliases: ['网堵', '网络卡住掉速', '卡顿', '掉速', '变慢'],
      why: '用户按"现象"描述（网堵/掉速），库里按"机制"命名（TCP 拥塞控制）；展开到能唯一命中那一章的写法',
      ref: 'T-079 基准 #8' },
    { term: 'Netfilter', aliases: ['地址翻译', '地址转换'],
      why: 'NAT/地址翻译在库里落在 Netfilter 那一章（五个挂接点）；直接用 "NAT" 会命中 191 条噪声且不含目标',
      ref: 'T-079 基准 #9' },
    { term: 'TCP连接建立', aliases: ['来回三次', '三次交互', '握手过程'],
      why: '用户说"来回三次"，库里写"TCP 连接建立过程：两个队列与三次握手"',
      ref: 'T-079 基准 #10' },
    { term: 'RSS', aliases: ['内存不够挪走页面', '页面挪走', '内存回收'],
      why: '用户说"内存不够要把页面挪走"，库里那一节讲的是 free 之后 RSS 为什么不降（回收是否真的发生）',
      ref: 'T-079 基准 #11' },
    { term: '0x7c00', aliases: ['加电到第一个进程', '开机过程', '引导过程'],
      why: '用户说"从加电到第一个进程"，库里那一回从 0x7c00 讲到 0x90000（实模式加载）',
      ref: 'T-079 基准 #12' },

    /* ---- 第二批（扩到 13 组里的新增 8 组）：每组都有一条**构造用例**（`.review/20261108-别名表/verify-alias-cases.js`），
     *      并在 comnet 上实测过命中条数。挑词依据 = `contents` 概念清单里真实存在的词 + 探针读数（`probe-terms3.js`）。 ---- */
    { term: '可靠传输', aliases: ['丢包重传', '重传机制', '怎么保证不丢', '丢包怎么办'],
      why: '用户按"现象/机制"说（丢包重传），库里那一节叫「可靠传输」',
      ref: '构造用例 + comnet 实测 4 条' },
    { term: '路由选择', aliases: ['路由器怎么选路', '选路算法'],
      why: '用户说"怎么选路"，库里是「路由选择算法：链路状态与距离向量」「第6章 高级路由选择」',
      ref: '构造用例 + comnet 实测 8 条' },
    { term: '漫游与移动性', aliases: ['换基站不断线', '走到另一个 AP', '漫游'],
      why: '用户按场景说（换个 AP 不断线），库里那一节叫「漫游与移动性管理」',
      ref: '构造用例 + comnet 实测 1 条' },
    { term: '收发包路径', aliases: ['一个包从网卡到进程', '收包开销', '中断分布'],
      why: '用户按过程说（网卡到进程），库里是「收发包路径的 CPU 开销与中断分布」',
      ref: '构造用例 + comnet 实测 1 条' },
    { term: '应用层协议', aliases: ['HTTP 那类', '上层协议', 'DNS 怎么解析'],
      why: '用户举例子（HTTP/DNS），库里是「应用层协议原理」「协议定位：应用层协议配置网络层参数」',
      ref: '构造用例 + comnet 实测 4 条' },
    { term: 'ARP与邻居', aliases: ['IP 换成 MAC', '邻居表', 'ip 地址怎么变 mac'],
      why: '用户说"IP 换成 MAC"，库里那一节叫「ARP 与邻居表（neighbour）」',
      ref: '构造用例 + comnet 实测 1 条' },
    { term: '拥塞控制', aliases: ['窗口越调越大', '慢启动', '发送速率怎么定'],
      why: '用户按算法特征说（慢启动/窗口增长），库里是「拥塞控制的基本原理」「拥塞控制算法的演变」',
      ref: '构造用例 + comnet 实测 12 条' },
    { term: '分层与协议栈', aliases: ['四层模型', '协议栈在哪层', 'OSI 七层'],
      why: '用户说"四层/七层"，库里那一节叫「分层模型与协议栈落点」',
      ref: '构造用例 + comnet 实测 1 条' },

    /* ---- 第三批（`alias-candidates.md` 表里「建议加」的 10 组）：依据 = `contents` 概念的 count/nodes + comnet 实测命中条数，
     *      每组一条构造用例。候选表里「建议不加」的 8 行按理由**没有**进来（见该 md）。 ---- */
    { term: 'NAT', aliases: ['端口映射', '公网私网互转', '内网穿透'],
      why: '用户按用途说（端口映射/内网穿透），库里按机制命名（NAT）',
      ref: 'alias-candidates #1 · contents count=131 · comnet 实测 269 条' },
    { term: 'VLAN', aliases: ['划分网段', '802.1q', '一个交换机分几个网'],
      why: '用户按操作说（划分网段），库里是 VLAN 这一套',
      ref: 'alias-candidates #2 · contents count=95 · 实测 39 条' },
    { term: 'DNSSEC', aliases: ['域名防伪', 'DNS 防篡改'],
      why: '用户按目的说（域名防伪），库里是 DNSSEC',
      ref: 'alias-candidates #3 · contents count=80 · 实测 22 条' },
    { term: 'dnsmasq', aliases: ['本地 DNS 服务', '路由器上的 DNS'],
      why: '用户说"路由器上的 DNS"，库里那一节就是 dnsmasq',
      ref: 'alias-candidates #4 · contents count=115 · 实测 15 条' },
    { term: 'opkg', aliases: ['装软件包', '路由器装插件'],
      why: '用户说装包/装插件，库里是 opkg 命令',
      ref: 'alias-candidates #5 · contents count=67 · 实测 9 条' },
    { term: '以太网层', aliases: ['二层', '链路层帧'],
      why: '用户按层号说（二层），库里写「以太网层」',
      ref: 'alias-candidates #6 · contents count=65 · 实测 6 条' },
    { term: 'IP 层', aliases: ['三层', '网络层转发'],
      why: '用户按层号说（三层），库里写「IP 层」',
      ref: 'alias-candidates #7 · contents count=415 · 实测 16 条' },
    { term: 'USB', aliases: ['优盘', '外设排查'],
      why: '用户说优盘/外设，库里是 USB 排查那一节',
      ref: 'alias-candidates #8 · contents count=70 · 实测 23 条' },
    { term: 'uci', aliases: ['改配置', 'uci 命令怎么用'],
      why: '用户说"改配置"，本库的配置入口就是 uci',
      ref: 'alias-candidates #9 · contents count=254 · 实测 141 条' },
    { term: 'logread', aliases: ['看防火墙日志', '连接日志'],
      why: '用户说看日志，库里那一节是 logread（防火墙与连接日志）',
      ref: 'alias-candidates #10 · contents count=112 · 实测 11 条' },

    /* ---- 第四批（`.review/20261113-别名决策/README.md` 决策表里判为「加」的 3 组）：---- */
    { term: 'image', aliases: ['固件', '镜像', '构建产物'],
      why: '用户说固件/镜像，库里那一套叫 image（构建产物）',
      ref: 'alias-propose comnet #16 · count=108 · 落点 4 节点 · 实测 28 条' },
    { term: 'patches', aliases: ['补丁', '补丁列表'],
      why: '用户说补丁，库里那一节叫 patches',
      ref: 'alias-propose comnet #19 · count=82 · 落点 2 节点 · 实测 2 条' },
    { term: 'Configuration', aliases: ['配置文件', '改参数'],
      why: '用户说改参数/配置文件，库里是 Configuration 那一节',
      ref: 'alias-propose comnet #10 · count=149 · 落点 3 节点 · 实测 19 条' }
  ]);

  const norm = (s) => String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();

  /** 判别力开关：`AI_MINDMAP_NO_ALIASES=1` ⇒ 整表停用（只在自检时用） */
  function disabled() {
    const v = String(process && process.env ? (process.env.AI_MINDMAP_NO_ALIASES || '') : '').toLowerCase();
    return v === '1' || v === 'true' || v === 'yes';
  }

  /**
   * 展开一个用户输入。
   * @param {string} input 用户键入的关键词
   * @returns {{matched:boolean,input:string,terms:string[],hits:Array<{alias:string,term:string}>}}
   *   `matched:false` ⇒ `terms` 为空（调用方保持原行为，一个字节都不变）。
   *   命中判据：输入（归一化后）**等于**某个 alias，或**包含**某个 alias（"网堵怎么办"也认）。
   */
  function expand(input) {
    const raw = String(input === undefined || input === null ? '' : input);
    const k = norm(raw);
    const out = { matched: false, input: raw, terms: [], hits: [] };
    if (!k || disabled()) return out;
    ENTRIES.concat(USER_ENTRIES).forEach((e) => {
      e.aliases.forEach((a) => {
        const ak = norm(a);
        if (!ak) return;
        if (k === ak || k.indexOf(ak) >= 0) {
          out.hits.push({ alias: a, term: e.term });
          if (out.terms.indexOf(e.term) < 0) out.terms.push(e.term);
        }
      });
    });
    out.matched = out.terms.length > 0;
    return out;
  }

  /** 供 `alias-list` 用：整表（含 why / ref），按库里出现的顺序 */
  function list() {
    return ENTRIES.map((e) => ({ term: e.term, aliases: e.aliases.slice(), why: e.why, ref: e.ref }));
  }

  return { ENTRIES: ENTRIES, expand: expand, list: list, disabled: disabled, norm: norm, setUserEntries: setUserEntries };
});
