/* cli/commands/aliases-cmd.js —— 【别名表】只读命令：列出现有别名与"为什么加"
 * 用法：alias-list [--json]
 * 数据在同一处：`src/aliases.js` 的 `ENTRIES`（唯一登记处；本文件不另存一份清单）。
 */
'use strict';

const aliases = require('../../src/aliases.js');

module.exports = {
  aliasList(ctx) {
    const rows = aliases.list();
    if (ctx.args.json) {
      ctx.outJson({
        count: rows.length,
        disabled: aliases.disabled(),
        note: '方向 = 用户会怎么说（aliases）→ 库里怎么写（term）。别名只扩查询（或语义），'
          + '命中判定与排序不变；结果里会标「经别名命中」。',
        entries: rows
      });
      return;
    }
    ctx.out('检索别名表：' + rows.length + ' 条（用户会怎么说 → 库里怎么写）'
      + (aliases.disabled() ? '　⚠ 本次 `AI_MINDMAP_NO_ALIASES` 已把整表停用' : ''));
    rows.forEach((e) => {
      ctx.out('  ' + e.aliases.join('、') + '  →  ' + e.term);
      ctx.out('      为什么：' + e.why);
      ctx.out('      依据：' + e.ref);
    });
    ctx.out('（只读。别名**只扩查询**：你的词在库里没有时，会同时用库内词再搜一遍，'
      + '并在结果里标「经别名命中」—— 命中判定、排序、热度、预算一个字节都没动。）');
  }
};
