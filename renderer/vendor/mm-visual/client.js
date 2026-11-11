/**
 * dsh-inline-visual —— 浏览器侧：把 ```mm-visual 代码块换成一张**内联小卡片**。
 *
 * ⚠️ **本文件由 `scripts/build-client.cjs` 生成**：文件里的「纯绘制核心」段与
 * `lib/core.js` **逐字节相同**（同一份画法）；宿主段（可见性/防抖/缓存/挂载/主题）留在本文件。
 * 改画法 ⇒ 改 `lib/core.js` 后重跑 `node scripts/build-client.cjs`；`--check` 会在门禁里比对。
 */

(() => {
  "use strict";
  /* ===== 以下到「纯绘制核心结束」：与 lib/core.js 逐字节一致（构建脚本内联，勿在此单独改） ===== */
  /** 认哪些 fenced 语言；`mm-draft` 与项目里的「草稿图」同名，方便模型沿用旧习惯。 */
  const LANGS = ["mm-visual", "mmv", "mm-card", "mm-draft"];
  /** 卡片宽度（逻辑单位）：高度按内容算，宽度固定，换行才可预测。 */
  const CARD_W = 560;
  /** 上限：超过就**不画**并明确说原因（不静默截断） */
  const LIMITS = { body: 20000, nodes: 64, depth: 4, layers: 8, itemsPerLayer: 12, steps: 9, sketchItems: 24 };
  /** 配色：四种类型各一档强调色（浅深主题都能用，文字色仍走主题变量） */
  const ACCENT = ["#5b7cfa", "#2f9e6b", "#d3862a", "#8a63d2", "#c2417a"];
  const KIND_META = {
    tree: { label: "结构" },
    layers: { label: "分层" },
    flow: { label: "逻辑" },
    sketch: { label: "草图" }
  };
  const TEXT = "var(--dsw-alias-label-primary,#1f2329)";
  const MUTED = "var(--dsw-alias-label-tertiary,#6b7280)";
  const LINE = "#aab2c0";

  const doc = typeof document !== "undefined" ? document : null;

  /* ============================== 文本度量 ============================== */

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /** 粗略字宽：CJK 按 1em，西文按 0.56em —— 只服务于换行判断，不追求字体度量。 */
  function charW(ch, fs) {
    if (ch === " " || ch === "\t") return fs * 0.34;
    if ("iIl1.,;:'!|()[]{}".indexOf(ch) >= 0) return fs * 0.34;
    if ("mMwW@%".indexOf(ch) >= 0) return fs * 0.86;
    if (ch.charCodeAt(0) > 0x2e7f) return fs;
    return fs * 0.56;
  }

  function textW(text, fs) {
    let width = 0;
    for (const ch of String(text)) width += charW(ch, fs);
    return width;
  }

  function wrapLines(text, maxWidth, fs) {
    const lines = [];
    for (const para of String(text == null ? "" : text).split("\n")) {
      let line = "";
      let width = 0;
      for (const ch of para) {
        const cw = charW(ch, fs);
        if (width + cw > maxWidth && line !== "") {
          lines.push(line);
          line = "";
          width = 0;
        }
        line += ch;
        width += cw;
      }
      lines.push(line);
    }
    return lines.length ? lines : [""];
  }

  /** 截到 maxLines 行；超出时最后一行补省略号（**画不下就说画不下**，不装）。 */
  function clampLines(lines, maxLines, maxWidth, fs) {
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 0 && textW(last + "…", fs) > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = last + "…";
    return kept;
  }

  function textBlock(lines, x, top, fs, fill, weight) {
    let out = "";
    for (let i = 0; i < lines.length; i += 1) {
      out += '<text x="' + x + '" y="' + (top + fs * 0.86 + i * (fs + 3.5)).toFixed(1) + '" font-size="' + fs +
        '" fill="' + (fill || TEXT) + '"' + (weight ? ' font-weight="' + weight + '"' : "") + ">" +
        esc(lines[i]) + "</text>";
    }
    return out;
  }

  function roundRect(x, y, w, h, r, fill, stroke, strokeOpacity) {
    return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) +
      '" rx="' + r + '" fill="' + fill + '" stroke="' + stroke + '"' +
      (strokeOpacity == null ? "" : ' stroke-opacity="' + strokeOpacity + '"') + "/>";
  }

  function tinted(x, y, w, h, r, color, opacity) {
    return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) +
      '" rx="' + r + '" fill="' + color + '" fill-opacity="' + opacity + '"/>';
  }

  let markerSeq = 0;

  function arrowMarker(color) {
    const id = "mmv-arrow-" + (++markerSeq);
    return {
      id,
      defs: '<marker id="' + id + '" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
        '<path d="M0,0 L10,5 L0,10 z" fill="' + color + '"/></marker>'
    };
  }

  /* ============================== 解析 ============================== */

  /**
   * 认这一块正文是什么。
   * - 以 `{` 开头 → 严格 JSON；
   * - 以 `#` / `-` / `*` 开头 → 缩进列表（结构树的最短写法）；
   * - 其余一律判失败（并保留源码），**不猜**。
   */
  function parseCard(body) {
    const text = String(body == null ? "" : body).trim();
    if (text === "") return { ok: false, reason: "空的" };
    if (text.length > LIMITS.body) return { ok: false, reason: "正文 " + text.length + " 字符，超过上限 " + LIMITS.body };

    let spec;
    try {
      if (text.charAt(0) === "{") spec = JSON.parse(text);
      else if (/^[#\-*]/.test(text)) spec = Object.assign({ kind: "tree" }, parseTreeList(text));
      else return { ok: false, reason: "既不是 JSON，也不是 - 列表" };
    } catch (error) {
      return { ok: false, reason: "JSON 解析失败：" + (error && error.message ? error.message : String(error)) };
    }
    return normalizeSpec(spec);
  }

  /** 缩进列表 → {title, root}。缩进单位取"最小正缩进"，避免 2/4 空格混写时判错层。 */
  function parseTreeList(text) {
    const items = [];
    let title = "";
    let unit = 0;
    for (const line of text.split("\n")) {
      const trimmed = line.replace(/\s+$/, "");
      if (!trimmed.trim()) continue;
      if (/^\s*#\s+/.test(trimmed)) {
        title = trimmed.replace(/^\s*#\s+/, "").trim();
        continue;
      }
      const m = /^(\s*)[-*]\s+(.*)$/.exec(trimmed);
      if (!m) continue;
      const indent = m[1].length;
      if (indent > 0 && (unit === 0 || indent < unit)) unit = indent;
      items.push({ indent, label: m[2].replace(/^\s+/, "") });
    }
    if (!items.length) throw new Error("列表里没有可用的条目");
    if (unit === 0) unit = 1;
    const root = { label: items[0].label, children: [] };
    const stack = [{ node: root, level: 0 }];
    for (let i = 1; i < items.length; i += 1) {
      const level = Math.max(1, Math.round(items[i].indent / unit));
      const node = { label: items[i].label, children: [] };
      while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
      stack[stack.length - 1].node.children.push(node);
      stack.push({ node, level });
    }
    return { title, root };
  }

  function asNode(value, depth) {
    if (value == null) return null;
    if (typeof value === "string" || typeof value === "number") return { label: String(value), children: [] };
    if (typeof value !== "object") return null;
    const label = value.label != null ? value.label : (value.topic != null ? value.topic : value.text);
    if (label == null) return null;
    const children = Array.isArray(value.children) ? value.children : (Array.isArray(value.nodes) ? value.nodes : []);
    if (depth > LIMITS.depth) return null;
    return {
      label: String(label),
      children: children.map((child) => asNode(child, depth + 1)).filter(Boolean)
    };
  }

  function countNodes(node) {
    return 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0);
  }

  function normalizeSpec(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "卡片数据必须是一个对象" };
    let kind = String(raw.kind || raw.type || "").trim().toLowerCase();
    if (!kind) {
      if (raw.root || raw.topic) kind = "tree";
      else if (raw.layers) kind = "layers";
      else if (raw.steps) kind = "flow";
      else if (raw.items) kind = "sketch";
    }
    if (kind === "mindmap") kind = "tree";
    if (!KIND_META[kind]) {
      return { ok: false, reason: "不认识的 kind「" + esc(kind || "(空)") + "」（支持 tree / layers / flow / sketch）" };
    }
    const title = raw.title == null ? "" : String(raw.title);

    if (kind === "tree") {
      const root = asNode(raw.root || raw.topic || raw.tree, 0);
      if (!root) return { ok: false, reason: "tree 缺少 root（或嵌套超过 " + LIMITS.depth + " 层）" };
      const total = countNodes(root);
      if (total > LIMITS.nodes) return { ok: false, reason: "树的节点 " + total + " 个，超过上限 " + LIMITS.nodes };
      return { ok: true, kind, title, root, total };
    }

    if (kind === "layers") {
      const layers = Array.isArray(raw.layers) ? raw.layers : null;
      if (!layers || !layers.length) return { ok: false, reason: "layers 缺少 layers 数组" };
      if (layers.length > LIMITS.layers) return { ok: false, reason: "层数 " + layers.length + " 超过上限 " + LIMITS.layers };
      const out = [];
      for (const layer of layers) {
        const items = Array.isArray(layer && layer.items) ? layer.items : [];
        if (items.length > LIMITS.itemsPerLayer) {
          return { ok: false, reason: "「" + ((layer && layer.title) || "某层") + "」有 " + items.length + " 个条目，超过上限 " + LIMITS.itemsPerLayer };
        }
        out.push({
          title: String((layer && layer.title) || ""),
          items: items.map((item) => {
            if (item == null) return { label: "" };
            if (typeof item === "string") return { label: item, note: "" };
            return {
              label: String(item.label != null ? item.label : item.text != null ? item.text : ""),
              note: item.note == null ? "" : String(item.note)
            };
          })
        });
      }
      if (!out.some((layer) => layer.items.length)) return { ok: false, reason: "layers 里一个条目都没有" };
      return { ok: true, kind, title, layers: out };
    }

    if (kind === "flow") {
      const steps = Array.isArray(raw.steps) ? raw.steps : (Array.isArray(raw.items) ? raw.items : null);
      if (!steps || !steps.length) return { ok: false, reason: "flow 缺少 steps 数组" };
      if (steps.length > LIMITS.steps) return { ok: false, reason: "步骤 " + steps.length + " 个，超过上限 " + LIMITS.steps };
      return {
        ok: true, kind, title,
        steps: steps.map((step) => {
          if (step == null) return { label: "", note: "" };
          if (typeof step === "string") return { label: step, note: "" };
          return {
            label: String(step.label != null ? step.label : step.text != null ? step.text : ""),
            note: step.note == null ? "" : String(step.note)
          };
        })
      };
    }

    const items = Array.isArray(raw.items) ? raw.items : null;
    if (!items || !items.length) return { ok: false, reason: "sketch 缺少 items 数组" };
    if (items.length > LIMITS.sketchItems) return { ok: false, reason: "草图元素 " + items.length + " 个，超过上限 " + LIMITS.sketchItems };
    const boxes = items.map((item, index) => ({
      id: String(item && item.id != null ? item.id : "n" + index),
      label: String(item && item.label != null ? item.label : ""),
      x: Number(item && item.x) || 0,
      y: Number(item && item.y) || 0,
      w: Math.max(40, Number(item && item.w) || 120),
      h: Math.max(24, Number(item && item.h) || 36),
      kind: item && item.kind === "note" ? "note" : "box"
    }));
    const arrows = (Array.isArray(raw.arrows) ? raw.arrows : []).slice(0, 24).map((arrow) => ({
      from: String((arrow && arrow.from) || ""),
      to: String((arrow && arrow.to) || ""),
      label: String((arrow && arrow.label) || "")
    }));
    return { ok: true, kind, title, boxes, arrows };
  }

  /* ============================== 画 ============================== */

  function svgOpen(width, height, label, inner) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width.toFixed(0) + " " + height.toFixed(0) +
      '" role="img" aria-label="' + esc(label) + '">' + inner + "</svg>";
  }

  function renderTree(spec) {
    const padX = 14;
    const padY = 12;
    const nodeW = 158;
    const gapX = 28;
    const nodes = [];
    const edges = [];
    const recs = new Map();
    let cursorY = padY;
    let maxDepth = 0;

    function place(node, depth) {
      maxDepth = Math.max(maxDepth, depth);
      const lines = clampLines(wrapLines(node.label, nodeW - 18, 12), 2, nodeW - 18, 12);
      const height = Math.max(30, lines.length * 15 + 14);
      let y;
      if (!node.children.length) {
        y = cursorY + height / 2;
        cursorY += height + 9;
      } else {
        const childYs = node.children.map((child) => place(child, depth + 1));
        y = (childYs[0] + childYs[childYs.length - 1]) / 2;
      }
      const rec = { depth, x: padX + depth * (nodeW + gapX), y, h: height, lines };
      recs.set(node, rec);
      nodes.push(rec);
      return y;
    }

    place(spec.root, 0);

    // 边在**全部坐标定下来之后**再连：父节点的 rec 是在子节点之后登记的，
    // 在 place 里顺手连会拿到 undefined（曾经就是这样丢掉了所有连线）。
    (function link(node) {
      for (const child of node.children) {
        edges.push([recs.get(node), recs.get(child)]);
        link(child);
      }
    })(spec.root);

    const width = padX * 2 + nodeW + maxDepth * (nodeW + gapX);
    const height = Math.max(84, cursorY + padY - 9);
    let out = "";

    for (const [from, to] of edges) {
      out += '<path d="M' + (from.x + nodeW).toFixed(1) + " " + from.y.toFixed(1) + " C" + (from.x + nodeW + 16).toFixed(1) + " " +
        from.y.toFixed(1) + ", " + (to.x - 16).toFixed(1) + " " + to.y.toFixed(1) + ", " + to.x.toFixed(1) + " " + to.y.toFixed(1) +
        '" fill="none" stroke="' + LINE + '" stroke-opacity=".55" stroke-width="1.2"/>';
    }

    for (const rec of nodes) {
      const accent = ACCENT[rec.depth % ACCENT.length];
      out += roundRect(rec.x, rec.y - rec.h / 2, nodeW, rec.h, 8, "none", accent, 0.5);
      out += tinted(rec.x, rec.y - rec.h / 2, nodeW, rec.h, 8, accent, 0.08);
      out += textBlock(rec.lines, rec.x + 9, rec.y - (rec.lines.length * 15) / 2 + 2, 12, TEXT, rec.depth === 0 ? "600" : "");
    }

    return { svg: svgOpen(width, height, "结构树：" + (spec.title || spec.root.label), out), width, height };
  }

  function renderLayers(spec) {
    const W = CARD_W;
    const padX = 12;
    const labelW = 76;
    const chipGap = 8;
    const rowH = 28;
    let out = "";
    let y = 10;
    let rowsTotal = 0;

    for (let li = 0; li < spec.layers.length; li += 1) {
      const layer = spec.layers[li];
      const accent = ACCENT[li % ACCENT.length];
      let row = 0;
      let cx = padX + labelW + 10;
      const chips = [];
      for (const item of layer.items) {
        const label = item.note ? item.label + " · " + item.note : item.label;
        const lines = clampLines(wrapLines(label, 150, 11), 1, 150, 11);
        const chipW = Math.min(158, Math.max(52, textW(lines[0], 11) + 18));
        if (cx + chipW > padX + W - 10 && chips.length) {
          row += 1;
          cx = padX + labelW + 10;
        }
        chips.push({ x: cx, y: y + 8 + row * rowH, w: chipW, lines });
        cx += chipW + chipGap;
      }
      const rows = row + 1;
      rowsTotal += rows;
      const bandH = rows * rowH + 8;
      out += roundRect(padX, y, W - padX * 2, bandH, 10, "none", accent, 0.4);
      out += tinted(padX, y, W - padX * 2, bandH, 10, accent, 0.06);
      const titleLines = clampLines(wrapLines(layer.title || "第 " + (li + 1) + " 层", labelW - 14, 11), 2, labelW - 14, 11);
      out += textBlock(titleLines, padX + 10, y + bandH / 2 - (titleLines.length * 14) / 2 + 1, 11, accent, "600");
      for (const chip of chips) {
        out += roundRect(chip.x, chip.y, chip.w, 22, 6, "var(--dsw-alias-bg-layer-1,#ffffff)", accent, 0.22);
        out += textBlock(chip.lines, chip.x + 8, chip.y + 3.5, 11, TEXT, "");
      }
      y += bandH + 8;
    }

    const height = Math.max(70, y - 2);
    return { svg: svgOpen(W, height, "分层：" + (spec.title || spec.layers[0].title), out), width: W, height };
  }

  function renderFlow(spec) {
    const W = CARD_W;
    const padX = 12;
    const pillW = 150;
    const pillH = 44;
    const gapX = 26;
    const gapY = 20;
    const perRow = 3;
    let out = "";
    const pos = [];

    spec.steps.forEach((step, index) => {
      const row = Math.floor(index / perRow);
      const col = index % perRow;
      pos.push({
        x: padX + col * (pillW + gapX) + (row % 2 === 1 ? 10 : 0),
        y: 10 + row * (pillH + gapY)
      });
    });

    for (let i = 1; i < pos.length; i += 1) {
      const prev = pos[i - 1];
      const cur = pos[i];
      if (Math.abs(prev.y - cur.y) < 0.5) {
        out += '<path d="M' + (prev.x + pillW) + " " + (prev.y + pillH / 2) + " L" + (cur.x - 5) + " " + (cur.y + pillH / 2) +
          '" stroke="' + LINE + '" stroke-width="1.4" fill="none"/>';
      } else {
        const midX = W - padX - 6;
        out += '<path d="M' + (prev.x + pillW) + " " + (prev.y + pillH / 2) + " H" + midX + " V" + (cur.y - 12) + " H" +
          (cur.x + pillW / 2) + " V" + (cur.y + 1) + '" stroke="' + LINE + '" stroke-width="1.4" fill="none" stroke-linejoin="round"/>';
      }
    }

    spec.steps.forEach((step, index) => {
      const at = pos[index];
      const accent = index === 0 ? ACCENT[0] : (index === spec.steps.length - 1 ? ACCENT[1] : ACCENT[2]);
      out += roundRect(at.x, at.y, pillW, pillH, 10, "var(--dsw-alias-bg-layer-1,#ffffff)", accent, 0.55);
      out += textBlock(clampLines(wrapLines(step.label, pillW - 26, 11.5), 1, pillW - 26, 11.5), at.x + 12, at.y + 6, 11.5, TEXT, "500");
      out += '<text x="' + (at.x + pillW - 10) + '" y="' + (at.y + pillH - 7) + '" text-anchor="end" font-size="9.5" fill="' + MUTED + '">' +
        String(index + 1) + "</text>";
      if (step.note) {
        out += textBlock(clampLines(wrapLines(step.note, pillW - 26, 9.5), 1, pillW - 26, 9.5), at.x + 12, at.y + 25, 9.5, MUTED, "");
      }
    });

    const rows = Math.ceil(spec.steps.length / perRow);
    const height = Math.max(64, 10 + rows * pillH + (rows - 1) * gapY + 12);
    return { svg: svgOpen(W, height, "逻辑链：" + (spec.title || spec.steps[0].label), out), width: W, height };
  }

  function renderSketch(spec) {
    const padX = 10;
    const padY = 10;
    let maxX = 0;
    let maxY = 0;
    for (const box of spec.boxes) {
      maxX = Math.max(maxX, box.x + box.w);
      maxY = Math.max(maxY, box.y + box.h);
    }
    const width = Math.max(220, Math.min(CARD_W, maxX + padX * 2));
    const height = Math.max(80, Math.min(360, maxY + padY * 2));
    const byId = new Map(spec.boxes.map((box) => [box.id, box]));
    const marker = arrowMarker(LINE);
    let out = marker.defs;

    for (const edge of spec.arrows) {
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      if (!from || !to) continue;
      const start = borderPoint(from, { x: to.x + to.w / 2, y: to.y + to.h / 2 });
      const end = borderPoint(to, { x: from.x + from.w / 2, y: from.y + from.h / 2 });
      const mx = (start.x + end.x) / 2;
      const my = (start.y + end.y) / 2;
      out += '<path d="M' + start.x.toFixed(1) + " " + start.y.toFixed(1) + " Q" + mx.toFixed(1) + " " + my.toFixed(1) + " " +
        end.x.toFixed(1) + " " + end.y.toFixed(1) + '" fill="none" stroke="' + LINE + '" stroke-width="1.3" marker-end="url(#' + marker.id + ')"/>';
      if (edge.label) {
        out += '<text x="' + mx.toFixed(1) + '" y="' + (my - 4).toFixed(1) + '" text-anchor="middle" font-size="9.5" fill="' + MUTED + '">' +
          esc(edge.label) + "</text>";
      }
    }

    for (const box of spec.boxes) {
      const accent = box.kind === "note" ? ACCENT[4] : ACCENT[0];
      out += roundRect(box.x, box.y, box.w, box.h, 8, "var(--dsw-alias-bg-layer-1,#ffffff)", accent, 0.5);
      if (box.kind === "note") out += tinted(box.x, box.y, box.w, box.h, 8, accent, 0.06);
      const lines = clampLines(wrapLines(box.label, box.w - 16, 11), 2, box.w - 16, 11);
      out += textBlock(lines, box.x + 8, box.y + box.h / 2 - (lines.length * 14.5) / 2 + 1, 11, TEXT, "");
    }

    return { svg: svgOpen(width, height, "草图：" + (spec.title || "示意图"), out), width, height };
  }

  function borderPoint(box, toward) {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const dx = toward.x - cx;
    const dy = toward.y - cy;
    if (!dx && !dy) return { x: cx, y: cy };
    const sx = dx ? (box.w / 2) / Math.abs(dx) : Infinity;
    const sy = dy ? (box.h / 2) / Math.abs(dy) : Infinity;
    const s = Math.min(sx, sy);
    return { x: cx + dx * s, y: cy + dy * s };
  }

  function renderSpec(spec) {
    if (spec.kind === "tree") return renderTree(spec);
    if (spec.kind === "layers") return renderLayers(spec);
    if (spec.kind === "flow") return renderFlow(spec);
    return renderSketch(spec);
  }

/** 一句话入口：代码块正文 → 渲染结果（宿主只调这个） */
function render(body) {
  const spec = parseCard(String(body == null ? "" : body));
  if (!spec.ok) return spec;
  const out = renderSpec(spec);
  return { ok: true, kind: spec.kind, title: spec.title, svg: out.svg, width: out.width, height: out.height };
}

  /* ===== 纯绘制核心结束 ===== */

  /* ============================== 样式 ============================== */

  const CSS = [
    ".dsh-mmv{margin:8px 0 10px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.25));border-radius:10px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.05));overflow:hidden;contain:layout paint style}",
    ".dsh-mmv-bar{display:flex;align-items:center;gap:8px;min-height:26px;padding:3px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.04))}",
    ".dsh-mmv-badge{flex:none;font:11px/18px var(--ds-font-family-code,ui-monospace,monospace);color:var(--dsw-alias-label-tertiary,#6b7280);border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.28));border-radius:5px;padding:0 6px}",
    ".dsh-mmv-title{flex:1;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#4b5563);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".dsh-mmv-src{flex:none;appearance:none;border:0;background:none;color:var(--dsw-alias-label-tertiary,#6b7280);font:11px/20px inherit;padding:0 4px;cursor:pointer;border-radius:4px}",
    ".dsh-mmv-src:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,#1f2329)}",
    ".dsh-mmv-src:focus-visible{outline:2px solid var(--dsw-alias-button-primary-fill,#4c6ef5);outline-offset:1px}",
    ".dsh-mmv-body{padding:8px 10px 10px}",
    ".dsh-mmv-body svg{display:block;width:100%;height:auto;max-height:320px}",
    ".dsh-mmv[data-state='error'] .dsh-mmv-body{padding:10px 12px}",
    ".dsh-mmv-err{font:12px/1.6 var(--ds-font-family-code,ui-monospace,monospace);color:var(--dsw-alias-state-error-primary,#c0392b);white-space:pre-wrap;word-break:break-word}",
    ".dsh-mmv[data-kind='tree'] .dsh-mmv-badge{color:#5b7cfa;border-color:rgba(91,124,250,.35)}",
    ".dsh-mmv[data-kind='layers'] .dsh-mmv-badge{color:#2f9e6b;border-color:rgba(47,158,107,.35)}",
    ".dsh-mmv[data-kind='flow'] .dsh-mmv-badge{color:#b7791f;border-color:rgba(211,134,42,.4)}",
    ".dsh-mmv[data-kind='sketch'] .dsh-mmv-badge{color:#8a63d2;border-color:rgba(138,99,210,.4)}",
    ".dsh-mmv[data-kind='invalid'] .dsh-mmv-badge{color:var(--dsw-alias-state-error-primary,#c0392b);border-color:rgba(192,57,43,.4)}",
    ".dsh-mmv-code{display:none;margin:0;padding:10px 12px;overflow:auto;max-height:260px;font:12px/1.6 var(--ds-font-family-code,ui-monospace,monospace);white-space:pre;tab-size:4;color:var(--dsw-alias-label-secondary,#4b5563)}",
    ".dsh-mmv[data-view='code'] .dsh-mmv-body{display:none}",
    ".dsh-mmv[data-view='code'] .dsh-mmv-code{display:block}",
    "pre[data-mmv-hidden],.md-code-block[data-mmv-hidden]{display:none}",
    ".dsh-mmv-debug{position:fixed;right:12px;bottom:12px;z-index:2147483000;max-width:300px;padding:8px 10px;border-radius:8px;background:rgba(20,22,26,.92);color:#e8eaef;font:11px/1.55 ui-monospace,monospace;white-space:pre-wrap;box-shadow:0 6px 24px rgba(0,0,0,.32);pointer-events:none}"
  ].join("");

  const stats = { cards: 0, failed: 0, cacheHits: 0, totalMs: 0, maxMs: 0, skipped: 0 };

  function installStyles() {
    if (!doc || !doc.head) return null;
    const existing = doc.getElementById("dsh-mmv-style");
    if (existing) return existing;
    const tag = doc.createElement("style");
    tag.id = "dsh-mmv-style";
    tag.textContent = CSS;
    doc.head.appendChild(tag);
    return tag;
  }

  function debugEnabled() {
    try {
      if (typeof window === "undefined") return false;
      if (new URLSearchParams(window.location.search).get("mmVisualDebug") === "1") return true;
      return !!(window.localStorage && window.localStorage.getItem("mm-visual-debug") === "1");
    } catch {
      return false;
    }
  }

  /* ============================== 卡片 DOM ============================== */

  function createCardElement() {
    const fig = doc.createElement("figure");
    fig.className = "dsh-mmv";
    fig.dataset.state = "ok";
    fig.dataset.view = "diagram";
    const bar = doc.createElement("div");
    bar.className = "dsh-mmv-bar";
    const badge = doc.createElement("span");
    badge.className = "dsh-mmv-badge";
    badge.textContent = "结构";
    const title = doc.createElement("span");
    title.className = "dsh-mmv-title";
    const toggle = doc.createElement("button");
    toggle.type = "button";
    toggle.className = "dsh-mmv-src";
    toggle.textContent = "源码";
    toggle.setAttribute("aria-pressed", "false");
    bar.append(badge, title, toggle);
    const body = doc.createElement("div");
    body.className = "dsh-mmv-body";
    const codePane = doc.createElement("pre");
    codePane.className = "dsh-mmv-code";
    codePane.tabIndex = -1;
    fig.append(bar, body, codePane);
    toggle.addEventListener("click", () => {
      const showCode = fig.dataset.view !== "code";
      fig.dataset.view = showCode ? "code" : "diagram";
      toggle.setAttribute("aria-pressed", String(showCode));
    });
    return { fig, badge, title, toggle, body, codePane };
  }

  const svgCache = new Map();
  const SVG_CACHE_MAX = 120;

  function cachedRender(spec, text) {
    const key = spec.kind + "\u0000" + text;
    const hit = svgCache.get(key);
    if (hit) {
      stats.cacheHits += 1;
      return hit;
    }
    const started = typeof performance !== "undefined" ? performance.now() : Date.now();
    const drawn = renderSpec(spec);
    const cost = (typeof performance !== "undefined" ? performance.now() : Date.now()) - started;
    stats.cards += 1;
    stats.totalMs += cost;
    if (cost > stats.maxMs) stats.maxMs = cost;
    if (svgCache.size >= SVG_CACHE_MAX) svgCache.delete(svgCache.keys().next().value);
    svgCache.set(key, drawn);
    return drawn;
  }

  function paintState(state, text) {
    const parsed = parseCard(text);
    const card = state.card || (state.card = createCardElement());

    if (!parsed.ok) {
      stats.failed += 1;
      card.fig.dataset.kind = "invalid";
      card.fig.dataset.state = "error";
      card.badge.textContent = "画不了";
      card.title.textContent = "";
      card.body.textContent = "";
      const err = doc.createElement("div");
      err.className = "dsh-mmv-err";
      err.textContent = "✗ " + parsed.reason + " · 下方保留原始代码";
      card.body.append(err);
      card.codePane.textContent = text;
      card.fig.dataset.view = "diagram";
      card.toggle.setAttribute("aria-pressed", "false");
      state.showingCode = false;
      mountCard(state, card);
      return;
    }

    const drawn = cachedRender(parsed, text);
    card.fig.dataset.kind = parsed.kind;
    card.fig.dataset.state = "ok";
    card.badge.textContent = KIND_META[parsed.kind].label;
    card.title.textContent = parsed.title || "";
    card.body.innerHTML = drawn.svg;
    card.codePane.textContent = text;
    if (state.showingCode) {
      state.showingCode = false;
      card.fig.dataset.view = "diagram";
      card.toggle.setAttribute("aria-pressed", "false");
    }
    mountCard(state, card);
  }

  function mountCard(state, card) {
    if (!card.fig.isConnected) {
      // DSH 把代码块包在 `.md-code-block` 里（头栏「代码块 / 复制」+ pre）；
      // 连同外壳一起藏掉、卡片插在外壳后面，才是一张干净的卡。找不到外壳就退回 pre 后面。
      const host = (state.pre.closest && state.pre.closest(".md-code-block")) || state.pre;
      const hostTop = host.getBoundingClientRect().top;
      const hostH = host.getBoundingClientRect().height;
      state.host = host;
      host.parentNode.insertBefore(card.fig, host.nextSibling);
      host.setAttribute("data-mmv-hidden", "1");
      // 已经滚过去的卡片变高时，把滚动容器补回同样的高度：否则上方内容一变高，
      // 正在读的那一行就被往下推（这才是滚动里真正能感觉到的"跳"）。
      if (hostTop < 0) compensateScroll(host, card.fig.getBoundingClientRect().height - hostH);
    }
  }

  function compensateScroll(node, delta) {
    if (!delta) return;
    let box = node.parentElement;
    while (box && box !== doc.body) {
      const overflow = window.getComputedStyle(box).overflowY;
      if ((overflow === "auto" || overflow === "scroll" || overflow === "overlay") && box.scrollHeight > box.clientHeight) {
        box.scrollTop += delta;
        return;
      }
      box = box.parentElement;
    }
  }

  /* ============================== 接线 ============================== */

  /**
   * 没有语言类时（DSH 的 Markdown 高亮只认它认识的几十种语言，`mm-visual` 会被
   * 摘掉语言类、退成 `pre._plain`），只能按**长相**认。口径故意收窄：
   *   · JSON：必须能解析，且带 kind/type 或 root/layers/steps/items 之一；
   *   · 列表：第一行是 `# 标题`，其余**每一行**都是 `- ` 条目，且至少 3 条、至少 1 条缩进。
   * 宁可漏画（退回普通代码块）也不误伤普通代码 —— 误伤的代价是人得点一次"源码"。
   */
  function looksLikeCard(text) {
    const body = String(text || "").trim();
    if (!body) return false;
    if (body.charAt(0) === "{") {
      try {
        const spec = JSON.parse(body);
        if (!spec || typeof spec !== "object") return false;
        return !!(KIND_META[String(spec.kind || spec.type || "").toLowerCase()] ||
          spec.root || spec.topic || spec.layers || spec.steps || spec.items);
      } catch {
        return false;
      }
    }
    const lines = body.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "");
    if (lines.length < 4) return false;
    if (!/^#\s+\S/.test(lines[0].trim())) return false;
    let bullets = 0;
    let nested = 0;
    for (let i = 1; i < lines.length; i += 1) {
      const m = /^(\s*)[-*]\s+\S/.exec(lines[i]);
      if (!m) return false;
      bullets += 1;
      if (m[1].length > 0) nested += 1;
    }
    return bullets >= 3 && nested >= 1;
  }

  function isMmCode(codeEl) {
    if (!codeEl || codeEl.nodeName !== "CODE") return false;
    if (!codeEl.closest || !codeEl.closest("pre")) return false;
    const cls = String(codeEl.className || "");
    for (const lang of LANGS) if (cls.indexOf("language-" + lang) >= 0) return true;
    if (/language-/i.test(cls)) return false;
    return looksLikeCard(codeEl.textContent || "");
  }

  function createRuntime() {
    const states = new WeakMap();
    const registered = [];
    const queue = [];
    let running = false;
    let disposed = false;
    let debugTimer = null;
    let debugEl = null;

    const io = typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const state = states.get(entry.target);
          if (state) renderNow(state);
        }
      }, { rootMargin: "0px 0px 320px 0px" })
      : null;

    function schedule(state, delay) {
      if (disposed || state.disposed) return;
      if (state.timer) clearTimeout(state.timer);
      state.timer = setTimeout(() => {
        state.timer = null;
        if (disposed || state.disposed || !state.code.isConnected) return;
        const text = String(state.code.textContent || "").trim();
        if (!text || state.lastPainted === text) return;
        if (!state.queued) {
          state.queued = true;
          queue.push(state);
        }
        pump();
      }, delay);
    }

    function pump() {
      if (disposed || running || !queue.length) return;
      running = true;
      const run = (deadline) => {
        try {
          let drawn = 0;
          while (queue.length && drawn < 2) {
            if (drawn > 0 && deadline && typeof deadline.timeRemaining === "function" && deadline.timeRemaining() < 3) break;
            const state = queue.shift();
            state.queued = false;
            if (!state || state.disposed || !state.code.isConnected) continue;
            const text = String(state.code.textContent || "").trim();
            if (!text || state.lastPainted === text) continue;
            paintState(state, text);
            state.lastPainted = text;
            drawn += 1;
          }
        } finally {
          running = false;
          if (queue.length && !disposed) pump();
        }
      };
      if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 400 });
      else setTimeout(() => run(null), 16);
    }

    function renderNow(state) {
      if (disposed || state.disposed || !state.code.isConnected) return;
      const text = String(state.code.textContent || "").trim();
      if (!text || state.lastPainted === text) return;
      paintState(state, text);
      state.lastPainted = text;
    }

    function consider(codeEl) {
      if (!codeEl || states.has(codeEl)) return;
      if (!isMmCode(codeEl)) return;
      const pre = codeEl.closest("pre");
      if (!pre || !pre.parentNode) return;
      const state = { code: codeEl, pre, card: null, timer: null, lastPainted: null, queued: false, disposed: false, showingCode: false };
      states.set(codeEl, state);
      registered.push(state);
      if (io) {
        io.observe(codeEl);
        const rect = codeEl.getBoundingClientRect();
        // 视口内 / 刚好在下方一屏内的：**同步**画（还在 MutationObserver 的微任务里，
        // 浏览器还没画过这个代码块 ⇒ 卡片顶替它时不会产生可见的布局跳动）；
        // 视口上方（已经读过的历史）留给回滚时再画。
        if (rect.bottom > 0 && rect.top < window.innerHeight + 320) renderNow(state);
      } else {
        schedule(state, 0);
      }
    }

    function scan(root) {
      if (!root || root.nodeType !== 1) return;
      if (root.nodeName === "CODE") consider(root);
      const found = root.querySelectorAll ? root.querySelectorAll("pre code") : null;
      if (found) found.forEach(consider);
    }

    const mo = new MutationObserver((records) => {
      if (disposed) return;
      for (const record of records) {
        if (record.type === "childList") {
          for (const node of record.addedNodes) if (node.nodeType === 1) scan(node);
        } else if (record.type === "characterData") {
          const parent = record.target.parentElement;
          const codeEl = parent && (parent.nodeName === "CODE" ? parent : (parent.closest ? parent.closest("code") : null));
          if (!codeEl) continue;
          const state = states.get(codeEl);
          if (state) schedule(state, 180);
          else if (isMmCode(codeEl)) consider(codeEl);
        }
      }
    });

    mo.observe(doc.body, { childList: true, subtree: true, characterData: true });
    doc.querySelectorAll("pre code").forEach(consider);

    if (debugEnabled()) {
      debugEl = doc.createElement("div");
      debugEl.className = "dsh-mmv-debug";
      doc.body.appendChild(debugEl);
      const paint = () => {
        debugEl.textContent = "inline-visual\n卡片 " + stats.cards + " · 失败 " + stats.failed + " · 缓存命中 " + stats.cacheHits +
          "\n单张均耗时 " + (stats.cards ? (stats.totalMs / stats.cards).toFixed(2) : "0") + "ms · 最慢 " + stats.maxMs.toFixed(1) + "ms";
      };
      paint();
      debugTimer = setInterval(paint, 1000);
    }

    return function dispose() {
      disposed = true;
      mo.disconnect();
      if (io) io.disconnect();
      if (debugTimer) clearInterval(debugTimer);
      if (debugEl) debugEl.remove();
      queue.length = 0;
      for (const state of registered) {
        state.disposed = true;
        if (state.timer) clearTimeout(state.timer);
        if (state.card && state.card.fig) state.card.fig.remove();
        if (state.host) state.host.removeAttribute("data-mmv-hidden");
        if (state.pre) state.pre.removeAttribute("data-mmv-hidden");
      }
      registered.length = 0;
      svgCache.clear();
      const style = doc.getElementById("dsh-mmv-style");
      if (style) style.remove();
    };
  }

  /* ============================== 插件入口 ============================== */

  function apply(ctx) {
    if (!doc || !doc.body) return;
    installStyles();
    const dispose = createRuntime();
    if (ctx && typeof ctx.effect === "function") ctx.effect(() => dispose);
  }

  // 调试读数：控制台里 `__dshInlineVisual.stats` 可读（不是界面契约，只给排查用）
  if (typeof window !== "undefined") window.__dshInlineVisual = { stats, parseCard, renderSpec };

  window.__ModuleLoader__.load({
    id: "dsh-inline-visual",
    factory: () => ({
      name: "dsh-inline-visual",
      inject: [],
      apply
    })
  });
})();
