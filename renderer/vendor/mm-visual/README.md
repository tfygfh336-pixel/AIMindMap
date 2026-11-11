# mm-visual 渲染器（vendor 快照）

本目录是 **dsh-inline-visual** 的运行时快照，**逐字节拷自**插件目录，不要手改：

| 文件 | 来源 | 作用 |
|---|---|---|
| `core.js` | `D:\.user_skills\dsh-inline-visual\lib\core.js` | **纯绘制核心**（零 DOM、零宿主依赖）：`parseCard` → `renderSpec` → SVG。Node 里可直接 import 做单测 |
| `client.js` | `D:\.user_skills\dsh-inline-visual\lib\client.js` | 浏览器侧：把 ```mm-visual 块换成卡片（**内联了同一份 core**，由插件的 `scripts/build-client.cjs` 生成） |

## 为什么是"拷贝"而不是外链
MindMap 运行时不保证 dsh-inline-visual 插件目录存在。拷贝能保证"同一份实现"可控可审计：
`scripts/check-mm-visual-vendor.js` 用 sha256 钉住（默认档比快照，`--live` 比上游插件源）。

## 升级动作（三件一起换，顺序不能反）

```bash
# 1) 上游插件侧：改 lib/core.js 后重新生成 client.js
cd D:\.user_skills\dsh-inline-visual && node scripts/build-client.cjs
# 2) 拷两份到本目录（core 在前 client 在后）
cp lib/core.js   D:\.user_skills\ai-mind-map\renderer\vendor\mm-visual\core.js
cp lib/client.js D:\.user_skills\ai-mind-map\renderer\vendor\mm-visual\client.js
# 3) 跑一致性：快照钉值 + 上游实比 + 单测
cd D:\.user_skills\ai-mind-map
node scripts/check-mm-visual-vendor.js --live
npx vitest run tests/mm-visual-core.test.js
```

## 判据（卡 tmwbpg5qf）
- 同一份输入 × 对话侧/详情侧 ⇒ SVG **逐字节相同**（`tests/mm-visual-core.test.js` 盯"client.js 内联段 == core.js 核心体"）；
- 四种 kind 各画一次、超上限必须报错（同一条测试）。
