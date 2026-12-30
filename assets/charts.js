/**
 * PulseLedger Charts — Apple HIG Zero-Dependency Interactive SVG Chart Engine
 * Renders: Monthly Bar+Line, Category Donut, Daily Pulse + MA7,
 *          Money Flow Sankey, 2D Bio-Clock Heatmap, 5-Axis Health Radar, Activity Goal Ring.
 */
(function (global) {
  // Apple HIG System Palette
  const CAT_COLORS = {
    餐饮: "#ff453a",
    旅行: "#32ade6",
    购物: "#ff9500",
    居住: "#007aff",
    交通: "#30b0c7",
    娱乐: "#af52de",
    订阅: "#ff2d55",
    学习: "#5856d6",
    医疗: "#ff3b30",
    社交: "#ff9f0a",
    其他: "#8e8e93",
    工资: "#30d158",
    生活费: "#248a3d",
    奖金: "#34c759",
    副业: "#30b0c7",
    理财: "#0a84ff",
    退款: "#64d2ff",
    红包: "#ff2d55",
    净结余: "#248a3d",
  };

  const FALLBACK_PALETTE = [
    "#007aff", "#ff453a", "#30b0c7", "#ff9500", "#af52de",
    "#ff2d55", "#5856d6", "#34c759", "#64d2ff", "#8e8e93"
  ];

  function getCategoryColor(cat, idx = 0) {
    return CAT_COLORS[cat] || FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length];
  }

  function fmtMoney(v, cur = "¥") {
    const n = Number(v) || 0;
    return cur + n.toLocaleString("zh-CN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isHighContrast() {
    return (
      document.documentElement.getAttribute("data-high-contrast") === "true" ||
      (window.matchMedia && window.matchMedia("(prefers-contrast: more)").matches)
    );
  }

  function bindTooltips(root, showTip, hideTip) {
    root.querySelectorAll("[data-tip]").forEach((el) => {
      el.addEventListener("mousemove", (e) => {
        showTip(e.clientX, e.clientY, el.getAttribute("data-tip"));
      });
      el.addEventListener("mouseleave", hideTip);
    });
  }

  // 1. Monthly Income/Expense Grouped Bar + Net Savings Line
  function renderMonthlyBarLine(container, data, opts) {
    const { cur = "¥", activeMonth = "all", onSelectMonth, showTip, hideTip } = opts;
    if (!data.length) {
      container.innerHTML = `<div class="empty-state">暂无月度数据</div>`;
      return;
    }

    const hc = isHighContrast();
    const W = 580, H = 248;
    const pad = { top: 22, right: 20, bottom: 34, left: 54 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const maxVal = Math.max(
      100,
      ...data.map((d) => Math.max(d.income, d.expense, Math.abs(d.net)))
    ) * 1.12;
    const minVal = Math.min(0, ...data.map((d) => d.net)) * 1.15;
    const span = maxVal - minVal || 1;
    const yScale = (v) => pad.top + ch - ((v - minVal) / span) * ch;
    const zeroY = yScale(0);

    const groupW = cw / data.length;
    const barW = Math.min(20, Math.max(8, groupW * 0.28));

    let gridSvg = "";
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const val = minVal + (span * i) / ticks;
      const y = yScale(val);
      gridSvg += `
        <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--separator)" stroke-width="${hc ? 1.3 : 1}" stroke-dasharray="${Math.abs(val) < 1 ? "" : "3,3"}" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="var(--label-secondary)" font-size="10.5" font-family="var(--font-mono)">${Math.round(val >= 1000 ? val / 1000 : val)}${Math.abs(val) >= 1000 ? "k" : ""}</text>
      `;
    }

    let barsSvg = "";
    const linePts = [];

    data.forEach((d, i) => {
      const cx = pad.left + groupW * (i + 0.5);
      const isSelected = activeMonth === d.month;
      const incY = yScale(d.income);
      const expY = yScale(d.expense);
      const netY = yScale(d.net);
      linePts.push({ x: cx, y: netY, d });

      const tip = `<strong>${esc(d.month)}</strong><br/>收入：${fmtMoney(d.income, cur)}<br/>支出：${fmtMoney(d.expense, cur)}<br/>净结余：${fmtMoney(d.net, cur)}<br/><span style="opacity:.75">点击筛选或取消该月</span>`;
      const dimOpacity = hc ? 0.65 : 0.45;

      barsSvg += `
        <g class="month-group" data-month="${esc(d.month)}" style="cursor:pointer" data-tip="${esc(tip)}">
          ${isSelected ? `<rect x="${cx - groupW * 0.42}" y="${pad.top}" width="${groupW * 0.84}" height="${ch}" rx="8" fill="var(--sys-blue-fill)" />` : ""}
          <rect x="${cx - barW - 2}" y="${incY}" width="${barW}" height="${Math.max(1, zeroY - incY)}" rx="4" fill="var(--sys-green)" opacity="${isSelected || activeMonth === "all" ? 0.94 : dimOpacity}" />
          <rect x="${cx + 2}" y="${expY}" width="${barW}" height="${Math.max(1, zeroY - expY)}" rx="4" fill="var(--sys-red)" opacity="${isSelected || activeMonth === "all" ? 0.94 : dimOpacity}" />
          <text x="${cx}" y="${H - 10}" text-anchor="middle" fill="${isSelected ? "var(--sys-blue-text)" : "var(--label-secondary)"}" font-weight="${isSelected ? "700" : "500"}" font-size="11" font-family="var(--font-mono)">${esc(d.month.slice(2))}</text>
        </g>
      `;
    });

    const pathD = linePts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
    const dotsSvg = linePts
      .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="var(--surface-content)" stroke="var(--sys-blue)" stroke-width="2.4" pointer-events="none" />`)
      .join("");

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        ${gridSvg}
        ${barsSvg}
        ${linePts.length > 1 ? `<path d="${pathD}" fill="none" stroke="var(--sys-blue)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />` : ""}
        ${dotsSvg}
      </svg>
    `;

    bindTooltips(container, showTip, hideTip);
    if (onSelectMonth) {
      container.querySelectorAll(".month-group").forEach((g) => {
        g.addEventListener("click", () => onSelectMonth(g.getAttribute("data-month")));
      });
    }
  }

  // 2. Category Donut Chart
  function renderDonut(container, items, totalExpense, opts) {
    const { cur = "¥", showTip, hideTip, onSelectCategory } = opts;
    if (!items.length || totalExpense <= 0) {
      container.innerHTML = `<div class="empty-state">暂无支出</div>`;
      return;
    }

    const size = 172;
    const cx = size / 2, cy = size / 2;
    const r = 63, strokeW = 21;
    const circ = 2 * Math.PI * r;
    let offset = 0;

    const segs = items.map((item, idx) => {
      const frac = item.amount / totalExpense;
      const len = Math.max(0.5, frac * circ);
      const color = getCategoryColor(item.category, idx);
      const tip = `<strong>${esc(item.category)}</strong><br/>金额：${fmtMoney(item.amount, cur)} (${(frac * 100).toFixed(1)}%)<br/>笔数：${item.count} 笔 · 均价 ${fmtMoney(item.amount / item.count, cur)}`;
      const seg = `
        <circle
          cx="${cx}" cy="${cy}" r="${r}"
          fill="none"
          stroke="${color}"
          stroke-width="${strokeW}"
          stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 ${cx} ${cy})"
          style="cursor:pointer"
          data-cat="${esc(item.category)}"
          data-tip="${esc(tip)}"
        />
      `;
      offset += len;
      return seg;
    }).join("");

    container.innerHTML = `
      <svg viewBox="0 0 ${size} ${size}" width="172" height="172">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-aux-inset)" stroke-width="${strokeW}" />
        ${segs}
        <text x="${cx}" y="${cy - 6}" text-anchor="middle" fill="var(--label-secondary)" font-size="11">总支出</text>
        <text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="var(--label-primary)" font-size="15.5" font-weight="700" font-family="var(--font-mono)">${fmtMoney(totalExpense, cur)}</text>
      </svg>
    `;
    bindTooltips(container, showTip, hideTip);
    if (onSelectCategory) {
      container.querySelectorAll("[data-cat]").forEach((el) => {
        el.addEventListener("click", () => onSelectCategory(el.getAttribute("data-cat")));
      });
    }
  }

  // 3. Daily Spend Pulse + 7-Day Moving Average
  function renderDailyTrend(container, daily, opts) {
    const { cur = "¥", showTip, hideTip } = opts;
    if (!daily.length) {
      container.innerHTML = `<div class="empty-state">暂无每日明细</div>`;
      return;
    }

    const hc = isHighContrast();
    const W = 1120, H = 200;
    const pad = { top: 20, right: 20, bottom: 30, left: 54 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const maxVal = Math.max(50, ...daily.map((d) => d.amount)) * 1.15;
    const xStep = cw / Math.max(1, daily.length);
    const barW = Math.max(3, Math.min(18, xStep * 0.62));
    const yScale = (v) => pad.top + ch - (v / maxVal) * ch;

    let gridSvg = "";
    for (let i = 0; i <= 3; i++) {
      const val = (maxVal * i) / 3;
      const y = yScale(val);
      gridSvg += `
        <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--separator)" stroke-width="${hc ? 1.3 : 1}" stroke-dasharray="${i === 0 ? "" : "3,3"}" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="var(--label-secondary)" font-size="11" font-family="var(--font-mono)">${Math.round(val)}</text>
      `;
    }

    let barsSvg = "";
    const maPts = [];
    const labelStride = Math.max(1, Math.ceil(daily.length / 10));

    daily.forEach((d, i) => {
      const cx = pad.left + xStep * (i + 0.5);
      const y = yScale(d.amount);
      const h = d.amount === 0 ? 5 : Math.max(3, pad.top + ch - y);
      const barY = d.amount === 0 ? pad.top + ch - 5 : y;
      maPts.push(`${i === 0 ? "M" : "L"} ${cx.toFixed(1)} ${yScale(d.ma7).toFixed(1)}`);

      const tip = `<strong>${esc(d.date)}</strong><br/>当日支出：${fmtMoney(d.amount, cur)} (${d.count} 笔)<br/>7日均值：${fmtMoney(d.ma7, cur)}${d.amount === 0 ? "<br/>零消费自律日" : ""}`;
      barsSvg += `
        <rect x="${(cx - barW / 2).toFixed(1)}" y="${barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3"
          fill="${d.amount === 0 ? "var(--sys-green)" : "var(--sys-red)"}" opacity="${d.amount === 0 ? 0.72 : hc ? 0.92 : 0.78}"
          data-tip="${esc(tip)}" style="cursor:pointer" />
      `;
      if (i % labelStride === 0 || i === daily.length - 1) {
        barsSvg += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="var(--label-secondary)" font-size="10.5" font-family="var(--font-mono)">${esc(d.date.slice(5))}</text>`;
      }
    });

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        ${gridSvg}
        ${barsSvg}
        ${maPts.length > 1 ? `<path d="${maPts.join(" ")}" fill="none" stroke="var(--sys-teal)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />` : ""}
      </svg>
    `;
    bindTooltips(container, showTip, hideTip);
  }

  // 4. Interactive 3-Column Money Flow Sankey Diagram
  function renderSankey(container, flow, opts) {
    const { cur = "¥", showTip, hideTip } = opts;
    const { leftNodes, midNode, rightNodes, totalFlow } = flow;
    if (!totalFlow || totalFlow <= 0) {
      container.innerHTML = `<div class="empty-state">需要包含收支记录才能绘制资金流向桑基图</div>`;
      return;
    }

    const hc = isHighContrast();
    const maxNodes = Math.max(leftNodes.length, rightNodes.length, 4);
    const W = 1040, H = Math.max(360, maxNodes * 42 + 48);
    const padY = 26, gap = 14, nodeW = 16;
    const usableH = H - padY * 2;
    const colX = [165, 470, 765];

    function layoutColumn(nodes) {
      const totalGap = Math.max(0, nodes.length - 1) * gap;
      const sum = nodes.reduce((s, n) => s + n.value, 0) || 1;
      const minH = 22;
      const rawHeights = nodes.map((n) => Math.max(minH, (n.value / sum) * Math.max(60, usableH - totalGap)));
      const rawTotal = rawHeights.reduce((s, h) => s + h, 0) + totalGap;
      const scale = rawTotal > usableH ? (usableH - totalGap) / rawHeights.reduce((s, h) => s + h, 0) : 1;
      const heights = rawHeights.map((h) => Math.max(18, h * scale));
      const actualTotal = heights.reduce((s, h) => s + h, 0) + totalGap;
      let y = padY + Math.max(0, (usableH - actualTotal) / 2);
      return nodes.map((n, idx) => {
        const h = heights[idx];
        const out = { ...n, y, h, idx };
        y += h + gap;
        return out;
      });
    }

    const leftLayout = layoutColumn(leftNodes);
    const rightLayout = layoutColumn(rightNodes);
    const midH = Math.min(usableH, Math.max(120, usableH * 0.82));
    const midY = padY + (usableH - midH) / 2;

    let linksSvg = "";
    let nodesSvg = "";
    const ribbonOpacity = hc ? 0.44 : 0.26;

    let midInOffset = 0;
    const leftSum = leftLayout.reduce((s, n) => s + n.value, 0) || 1;
    leftLayout.forEach((ln, i) => {
      const color = getCategoryColor(ln.name, i);
      const bandH = (ln.value / leftSum) * midH;
      const x1 = colX[0] + nodeW;
      const x2 = colX[1];
      const mx = (x1 + x2) / 2;
      const y2Top = midY + midInOffset;
      const y2Bot = y2Top + bandH;
      midInOffset += bandH;

      const d = `M ${x1} ${ln.y} C ${mx} ${ln.y}, ${mx} ${y2Top}, ${x2} ${y2Top} L ${x2} ${y2Bot} C ${mx} ${y2Bot}, ${mx} ${ln.y + ln.h}, ${x1} ${ln.y + ln.h} Z`;
      const pct = ((ln.value / totalFlow) * 100).toFixed(1);
      const tip = `<strong>${esc(ln.name)} → 资金池</strong><br/>金额：${fmtMoney(ln.value, cur)} (${pct}%)`;
      linksSvg += `<path d="${d}" fill="${color}" opacity="${ribbonOpacity}" class="sankey-link" data-tip="${esc(tip)}" />`;

      const cy = ln.y + ln.h / 2;
      const labelHtml = ln.h >= 34
        ? `<text x="${colX[0] - 10}" y="${cy - 3}" text-anchor="end" fill="var(--label-primary)" font-size="12.5" font-weight="600">${esc(ln.name)}</text>
           <text x="${colX[0] - 10}" y="${cy + 12}" text-anchor="end" fill="var(--label-secondary)" font-size="11" font-family="var(--font-mono)">${fmtMoney(ln.value, cur)}</text>`
        : `<text x="${colX[0] - 10}" y="${cy + 4}" text-anchor="end" fill="var(--label-primary)" font-size="12" font-weight="600">${esc(ln.name)} <tspan fill="var(--label-secondary)" font-family="var(--font-mono)" font-size="11" font-weight="400">${fmtMoney(ln.value, cur)}</tspan></text>`;

      nodesSvg += `<rect x="${colX[0]}" y="${ln.y}" width="${nodeW}" height="${ln.h}" rx="4" fill="${color}" data-tip="${esc(tip)}" />${labelHtml}`;
    });

    let midOutOffset = 0;
    const rightSum = rightLayout.reduce((s, n) => s + n.value, 0) || 1;
    rightLayout.forEach((rn, i) => {
      const color = getCategoryColor(rn.name, i + 2);
      const bandH = (rn.value / rightSum) * midH;
      const x1 = colX[1] + nodeW;
      const x2 = colX[2];
      const mx = (x1 + x2) / 2;
      const y1Top = midY + midOutOffset;
      const y1Bot = y1Top + bandH;
      midOutOffset += bandH;

      const d = `M ${x1} ${y1Top} C ${mx} ${y1Top}, ${mx} ${rn.y}, ${x2} ${rn.y} L ${x2} ${rn.y + rn.h} C ${mx} ${rn.y + rn.h}, ${mx} ${y1Bot}, ${x1} ${y1Bot} Z`;
      const pct = ((rn.value / totalFlow) * 100).toFixed(1);
      const tip = `<strong>资金池 → ${esc(rn.name)}</strong><br/>金额：${fmtMoney(rn.value, cur)} (${pct}%)`;
      linksSvg += `<path d="${d}" fill="${color}" opacity="${ribbonOpacity + 0.03}" class="sankey-link" data-tip="${esc(tip)}" />`;

      const cy = rn.y + rn.h / 2;
      const labelHtml = rn.h >= 34
        ? `<text x="${colX[2] + nodeW + 10}" y="${cy - 3}" text-anchor="start" fill="var(--label-primary)" font-size="12.5" font-weight="600">${esc(rn.name)}</text>
           <text x="${colX[2] + nodeW + 10}" y="${cy + 12}" text-anchor="start" fill="var(--label-secondary)" font-size="11" font-family="var(--font-mono)">${fmtMoney(rn.value, cur)} (${pct}%)</text>`
        : `<text x="${colX[2] + nodeW + 10}" y="${cy + 4}" text-anchor="start" fill="var(--label-primary)" font-size="12" font-weight="600">${esc(rn.name)} <tspan fill="var(--label-secondary)" font-family="var(--font-mono)" font-size="11" font-weight="400">${fmtMoney(rn.value, cur)} (${pct}%)</tspan></text>`;

      nodesSvg += `<rect x="${colX[2]}" y="${rn.y}" width="${nodeW}" height="${rn.h}" rx="4" fill="${color}" data-tip="${esc(tip)}" />${labelHtml}`;
    });

    nodesSvg += `
      <rect x="${colX[1]}" y="${midY}" width="${nodeW}" height="${midH}" rx="5" fill="var(--sys-blue)" data-tip="<strong>${esc(midNode.name)}</strong><br/>总额：${fmtMoney(totalFlow, cur)}" />
      <text x="${colX[1] + nodeW / 2}" y="${midY - 8}" text-anchor="middle" fill="var(--label-primary)" font-size="12" font-weight="700">${esc(midNode.name)} · ${fmtMoney(totalFlow, cur)}</text>
    `;

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        <style>
          .sankey-link { transition: opacity 0.14s ease; cursor: pointer; }
          .sankey-link:hover { opacity: 0.72; }
        </style>
        ${linksSvg}
        ${nodesSvg}
      </svg>
    `;
    bindTooltips(container, showTip, hideTip);
  }

  // 5. 2D Bio-Clock Heatmap
  function renderBioClock(container, matrix, dayLabels, slotLabels, opts) {
    const { cur = "¥", showTip, hideTip } = opts;
    const hc = isHighContrast();
    const flatMax = Math.max(1, ...matrix.flat().map((c) => c.amount));
    const W = 540, H = 250;
    const padLeft = 46, padTop = 30;
    const cellW = 64, cellH = 26, gap = 5;

    let svg = "";
    slotLabels.forEach((sl, c) => {
      const x = padLeft + c * (cellW + gap) + cellW / 2;
      svg += `<text x="${x}" y="18" text-anchor="middle" fill="var(--label-secondary)" font-size="10.5">${esc(sl)}</text>`;
    });

    dayLabels.forEach((dl, r) => {
      const y = padTop + r * (cellH + gap);
      svg += `<text x="${padLeft - 8}" y="${y + cellH / 2 + 4}" text-anchor="end" fill="var(--label-secondary)" font-size="11.5" font-weight="600">${esc(dl)}</text>`;

      slotLabels.forEach((sl, c) => {
        const cell = matrix[r][c];
        const ratio = cell.amount / flatMax;
        let fill = "var(--surface-aux)";
        let txtColor = "var(--label-tertiary)";
        let stroke = hc ? "var(--separator)" : "none";
        if (cell.amount > 0) {
          const alpha = (hc ? 0.28 : 0.16) + ratio * (hc ? 0.72 : 0.78);
          fill = `rgba(255, 59, 48, ${Math.min(1, alpha).toFixed(2)})`;
          txtColor = ratio > 0.42 ? "#ffffff" : "var(--label-primary)";
        }
        const x = padLeft + c * (cellW + gap);
        const tip = `<strong>${dl} · ${sl}</strong><br/>消费金额：${fmtMoney(cell.amount, cur)}<br/>消费笔数：${cell.count} 笔`;
        svg += `
          <g data-tip="${esc(tip)}" style="cursor:pointer">
            <rect x="${x}" y="${y}" width="${cellW}" height="${cellH}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="${hc ? 1 : 0}" />
            <text x="${x + cellW / 2}" y="${y + cellH / 2 + 4}" text-anchor="middle" fill="${txtColor}" font-size="10.5" font-weight="${cell.amount > 0 ? "600" : "400"}" font-family="var(--font-mono)">${cell.amount > 0 ? Math.round(cell.amount) : "·"}</text>
          </g>
        `;
      });
    });

    container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg}</svg>`;
    bindTooltips(container, showTip, hideTip);
  }

  // 6. 5-Axis Health Radar Chart
  function renderHealthRadar(container, axes, opts) {
    const { showTip, hideTip } = opts;
    const hc = isHighContrast();
    const W = 320, H = 262;
    const cx = W / 2, cy = H / 2 + 6;
    const maxR = 84;
    const n = axes.length;

    const ptAt = (i, r) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      return { x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r };
    };

    let rings = "";
    [0.25, 0.5, 0.75, 1].forEach((lv) => {
      const pts = Array.from({ length: n }, (_, i) => {
        const p = ptAt(i, maxR * lv);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      }).join(" ");
      rings += `<polygon points="${pts}" fill="none" stroke="var(--separator)" stroke-width="${hc ? 1.3 : 1}" />`;
    });

    let spokes = "";
    let labels = "";
    const valPts = [];

    axes.forEach((ax, i) => {
      const outer = ptAt(i, maxR);
      const lbl = ptAt(i, maxR + 24);
      const vp = ptAt(i, (Math.max(5, Math.min(100, ax.score)) / 100) * maxR);
      valPts.push(vp);
      spokes += `<line x1="${cx}" y1="${cy}" x2="${outer.x.toFixed(1)}" y2="${outer.y.toFixed(1)}" stroke="var(--separator)" />`;
      labels += `<text x="${lbl.x.toFixed(1)}" y="${lbl.y.toFixed(1) + 4}" text-anchor="middle" fill="var(--label-primary)" font-size="11.5" font-weight="600">${esc(ax.label)} (${ax.score})</text>`;
    });

    const polyStr = valPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const dots = valPts.map((p, i) => {
      const ax = axes[i];
      const tip = `<strong>${esc(ax.label)}：${ax.score} / 100</strong><br/>${esc(ax.desc)}`;
      return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="var(--sys-blue)" stroke="var(--surface-content)" stroke-width="2" data-tip="${esc(tip)}" style="cursor:pointer" />`;
    }).join("");

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        ${rings}
        ${spokes}
        <polygon points="${polyStr}" fill="var(--sys-blue)" fill-opacity="${hc ? 0.30 : 0.20}" stroke="var(--sys-blue)" stroke-width="2.4" />
        ${dots}
        ${labels}
      </svg>
    `;
    bindTooltips(container, showTip, hideTip);
  }

  // 7. Apple Activity-Ring style Goal Progress SVG
  function renderGoalRing(pct, color = "var(--sys-green)") {
    const clamped = Math.max(0, Math.min(100, pct));
    const r = 24, circ = 2 * Math.PI * r;
    const dash = (clamped / 100) * circ;
    return `
      <svg width="60" height="60" viewBox="0 0 60 60" style="flex-shrink:0">
        <circle cx="30" cy="30" r="${r}" fill="none" stroke="var(--surface-aux-inset)" stroke-width="6.5" />
        <circle cx="30" cy="30" r="${r}" fill="none" stroke="${color}" stroke-width="6.5" stroke-linecap="round"
          stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 30 30)" />
        <text x="30" y="34" text-anchor="middle" fill="var(--label-primary)" font-size="11.5" font-weight="700" font-family="var(--font-mono)">${Math.round(clamped)}%</text>
      </svg>
    `;
  }

  global.PulseCharts = {
    getCategoryColor,
    fmtMoney,
    esc,
    renderMonthlyBarLine,
    renderDonut,
    renderDailyTrend,
    renderSankey,
    renderBioClock,
    renderHealthRadar,
    renderGoalRing,
  };
})(window);
