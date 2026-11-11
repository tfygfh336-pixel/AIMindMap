/* ============================================================
 * src/concept-identifiers.js —— 「这个概念名像不像代码标识符」**唯一判定处**
 * ------------------------------------------------------------
 * 卡片 tmwcf52t3。问题（实测）：`concept-candidates comnet` 582 条按提及次数降序，
 * 前 5 是 `Makefile 1512 / Open 452 / IP 层 410 / list 262 / call 255` ——
 * **Makefile / Open / list / call 是代码里的标识符或通用词**，不是概念 ⇒ 前排全是噪音，清单第一眼就没用。
 *
 * 口径：**纯启发式**（不引 NLP、不引模型），命中任一条即标「疑似标识符」——
 *   a) 全 ASCII、长度 ≤ 12、且**不在缩写白名单**里（TCP/UDP/IP/DNS/CPU/GPU/TLS/HTTP/SQL/JSON…）；
 *   b) 命中**常见编程词表**（open/list/call/get/set/add/… /true/false/null/if/else/for/while/…）；
 *   c) 全小写或全大写的**单个英文词**，且不含中文（`makefile` / `MAKEFILE` / `options` 这类）。
 * 为什么 a) 要 ≤12：真概念里确实有短英文（`SDN` / `5G`），但 8~12 个字符的全 ASCII 在本书里
 * 几乎都是命令名/字段名（实测 156/582 = 26.8% 全 ASCII，逐个看过去是 uci / dnsmasq / crashdemo 这类）。
 * 为什么白名单要单独列：**缩写本身就是概念**（TCP 是概念，`tcp` 只是它的写法），
 * 白名单是"允许保留的缩写"，不是"更聪明的判定" —— 判定只有这一处（CLI 与面板共用）。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMConceptIdentifiers = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 允许的缩写白名单（**这些是概念，不是标识符**）。比较时大小写不敏感。 */
  const ABBREV_WHITELIST = [
    'TCP', 'UDP', 'IP', 'ICMP', 'ARP', 'DNS', 'DHCP', 'HTTP', 'HTTPS', 'TLS', 'SSL', 'SSH', 'FTP', 'SMTP',
    'NAT', 'VPN', 'VLAN', 'MAC', 'MTU', 'TTL', 'QOS', 'SDN', 'CDN', 'NIC', 'AP', 'STA', 'SSID', 'BSS', 'ESS',
    'CPU', 'GPU', 'RAM', 'ROM', 'SSD', 'HDD', 'IO', 'IRQ', 'DMA', 'MMU', 'TLB', 'PCI', 'USB', 'UART', 'SPI',
    'I2C', 'GPIO', 'SOC', 'ARM', 'X86', 'FPGA', 'ASIC', 'NPU', 'DPU',
    'OS', 'VM', 'KVM', 'QEMU', 'IPC', 'PID', 'UID', 'GID', 'API', 'SDK', 'CLI', 'GUI', 'URI', 'URL', 'JSON',
    'XML', 'YAML', 'HTML', 'CSS', 'JS', 'SQL', 'CRUD', 'REST', 'GRPC', 'RPC', 'IPC', 'FIFO', 'LRU', 'OOM',
  ];

  /** 常见编程词表（**小写**比较；这些词在代码里是"动词/字段/关键字"，不是概念）。 */
  const CODE_WORDS = [
    'open', 'list', 'call', 'get', 'set', 'add', 'remove', 'create', 'update', 'delete', 'init', 'run',
    'start', 'stop', 'read', 'write', 'load', 'save', 'find', 'search', 'filter', 'map', 'reduce', 'index',
    'key', 'value', 'name', 'type', 'path', 'file', 'dir', 'true', 'false', 'null', 'undefined',
    'if', 'else', 'for', 'while', 'return', 'class', 'function', 'import', 'export', 'const', 'let', 'var',
    'configuration',
  ];

  const WL = new Set(ABBREV_WHITELIST.map((x) => x.toLowerCase()));
  const CW = new Set(CODE_WORDS.map((x) => x.toLowerCase()));
  const MAX_ASCII_LEN = 12;

  /** 是否全 ASCII（不含中文/全角字符） */
  function isAscii(s) { return /^[\x00-\x7F]+$/.test(String(s || '')); }
  /** 是否含中文（汉字或全角标点/全角字母） */
  function hasCJK(s) { return /[\u3400-\u4dbf\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(String(s || '')); }
  /** 单个"英文词"：只由字母（可带数字/连字符）+ 可选空白组成 */
  function isSingleLatinWord(s) { return /^[A-Za-z][A-Za-z0-9_-]*$/.test(String(s || '').trim()); }

  /**
   * 命中了哪一条（`''` = 不像标识符；否则 `a` / `b` / `c`）。
   * 规则顺序 = 判定优先级，也是"为什么被标"的说明来源（回执里要能说出命中哪条）。
   */
  function hit(name) {
    const raw = String(name === undefined || name === null ? '' : name).trim();
    if (!raw) return '';
    if (hasCJK(raw)) return '';                       // 含中文 ⇒ 不当标识符（`IP 层` 是概念）
    const low = raw.toLowerCase();
    if (WL.has(low)) return '';                       // 白名单优先：TCP/IP/NAT 是概念
    // b) 命中常见编程词表（**先于 a** 判：词表更具体，能解释"为什么被标"）
    if (CW.has(low)) return 'b';
    // a) 全 ASCII、长度 ≤ 12、不在白名单
    if (isAscii(raw) && raw.length <= MAX_ASCII_LEN) return 'a';
    // c) 全小写 / 全大写的单个英文词，且不含中文
    const one = isSingleLatinWord(raw);
    if (one && (raw === raw.toLowerCase() || raw === raw.toUpperCase())) return 'c';
    return '';
  }

  /** 对外：像不像代码标识符 */
  function looksLikeIdentifier(name) { return hit(name) !== ''; }

  /** 对外：给一批候选打标（**不删任何条目**，只加 `identifier` 字段） */
  function annotate(items) {
    return (Array.isArray(items) ? items : []).map((it) => {
      const why = hit(it && it.name);
      return Object.assign({}, it, { identifier: why !== '', identifierRule: why });
    });
  }

  /** 对外：概念类在前、疑似标识符在后（组内保持传入顺序 = 调用方已按提及次数降序排好） */
  function conceptFirst(items) {
    const arr = Array.isArray(items) ? items : [];
    return arr.filter((x) => !x.identifier).concat(arr.filter((x) => x.identifier));
  }

  return {
    ABBREV_WHITELIST: ABBREV_WHITELIST,
    CODE_WORDS: CODE_WORDS,
    MAX_ASCII_LEN: MAX_ASCII_LEN,
    hit: hit,
    looksLikeIdentifier: looksLikeIdentifier,
    annotate: annotate,
    conceptFirst: conceptFirst,
  };
});
