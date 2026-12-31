/**
 * PulseLedger UI Controller v2.1
 * Modular thin controller built on:
 *   PulseRules (rules/categories.json), PulseStorage (IndexedDB + local sync),
 *   PulseImporter (.xlsx/.csv + smart prefill), PulseAnalytics (pure math), PulseCharts (SVG).
 * Implements P0 Data Integrity + P1 Core UX (<10s Quick-Add, 5s Undo, Recurring Bills, Auto-Verify, Rule Learning).
 */
(function () {
  const Rules = window.PulseRules;
  const Storage = window.PulseStorage;
  const Importer = window.PulseImporter;
  const Analytics = window.PulseAnalytics;
  const {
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
  } = window.PulseCharts;
  const sfIcon = window.sfIcon;

  const PREF_KEY = "pulse_ledger_hig_prefs_v2";
  const LAST_TX_KEY = "pulse_ledger_last_quick_tx_v1";
  const FEELINGS = ["", "超值", "刚需", "一般", "后悔"];
  const FEELING_LABELS = { "": "+ 标记", 超值: "超值", 刚需: "刚需", 一般: "一般", 后悔: "后悔" };
  const CUR_SYMBOLS = { CNY: "¥", EUR: "€", GBP: "£", USD: "$", CHF: "CHF " };
  const DEFAULT_FX = Rules.defaultFxRates;

  const TAB_META = {
    overview: { title: "财务总览", sub: "4 大核心指标、预算消耗与当月行动建议" },
    insights: { title: "深度洞察", sub: "资金流向、消费生物钟、生命工时与互动沙盘" },
    radar: { title: "刺客与周期", sub: "自动续费雷达、周期账单、拿铁因子与消费情绪" },
    review: { title: "建议与复盘", sub: "五维财务体检、行动项自动核验与 AI 复盘档案" },
    ledger: { title: "账本明细与账户", sub: "多账户余额、XLSX/CSV 导入与交易检查器" },
  };

  const DEFAULT_GOALS = [
    { id: "g_emergency", name: "应急备用金", target: 30000, saved: 8000, color: "var(--sys-green)" },
    { id: "g_travel", name: "年度旅行基金", target: 12000, saved: 2500, color: "var(--sys-blue)" },
  ];

  const state = {
    storageEngine: "demo",
    period: "all",
    displayCurrency: "CNY",
    activeTab: "overview",
    editingOriginalCat: "",
    undoSnapshot: null,
    prefs: { theme: "system", reduceTransparency: false, highContrast: false },
    whatIf: { latteCutPct: 40, lateNightCutPct: 60, subTrimMonthly: 25 },
    config: {
      currency: "¥",
      baseCurrency: "CNY",
      fxRates: { ...DEFAULT_FX },
      monthlyBudget: 8000,
      monthlyIncome: 12000,
      workHoursPerMonth: 176,
      hourlyWage: 68.18,
      categoryBudgets: {
        餐饮: 2000, 旅行: 2500, 居住: 2500, 购物: 1200,
        交通: 400, 娱乐: 500, 订阅: 200, 学习: 600, 社交: 800, 医疗: 300,
      },
      accountInitialBalances: {},
      recurringTemplates: [],
      customRules: [],
      goals: DEFAULT_GOALS,
    },
    transactions: [],
    reviews: [],
    filters: { search: "", type: "all", category: "all", feeling: "all", sort: "date_desc", onlyUnnotedLarge: false },
  };

  const $ = (id) => document.getElementById(id);
  const tooltipEl = $("chartTooltip");
  const toastEl = $("toast");
  let toastTimer = null;

  function hydrateStaticIcons() {
    document.querySelectorAll("[data-sf]").forEach((el) => {
      el.innerHTML = sfIcon(el.getAttribute("data-sf"), Number(el.getAttribute("data-size")) || 16);
    });
  }

  // P1: Instant feedback toast with optional 5-second Undo button
  function showToast(msg, undoAction = null) {
    clearTimeout(toastTimer);
    if (undoAction) {
      toastEl.innerHTML = `<span>${esc(msg)}</span><button class="toast-undo-btn" id="btnToastUndo" type="button">撤销</button>`;
      $("btnToastUndo").addEventListener("click", async () => {
        clearTimeout(toastTimer);
        toastEl.classList.add("hidden");
        await undoAction();
      });
      toastEl.classList.remove("hidden");
      toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 5200);
    } else {
      toastEl.textContent = msg;
      toastEl.classList.remove("hidden");
      toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 2600);
    }
  }

  function showTip(x, y, html) {
    tooltipEl.innerHTML = html;
    tooltipEl.classList.remove("hidden");
    const pad = 14;
    const rect = tooltipEl.getBoundingClientRect();
    let left = x + pad, top = y + pad;
    if (left + rect.width > window.innerWidth - 10) left = x - rect.width - pad;
    if (top + rect.height > window.innerHeight - 10) top = y - rect.height - pad;
    tooltipEl.style.left = Math.max(8, left) + "px";
    tooltipEl.style.top = Math.max(8, top) + "px";
  }

  function hideTip() { tooltipEl.classList.add("hidden"); }

  function cloneStateForUndo() {
    return {
      transactions: JSON.parse(JSON.stringify(state.transactions)),
      reviews: JSON.parse(JSON.stringify(state.reviews)),
      config: JSON.parse(JSON.stringify(state.config)),
    };
  }

  async function restoreUndoSnapshot(snap, msg = "已撤销刚才的操作") {
    state.transactions = snap.transactions;
    state.reviews = snap.reviews;
    state.config = snap.config;
    await persistAll();
    renderAll();
    showToast(msg);
  }

  // ==================== APPEARANCE & ACCESSIBILITY ====================
  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREF_KEY);
      if (raw) {
        state.prefs = { ...state.prefs, ...JSON.parse(raw) };
      } else {
        if (window.matchMedia && window.matchMedia("(prefers-reduced-transparency: reduce)").matches) state.prefs.reduceTransparency = true;
        if (window.matchMedia && window.matchMedia("(prefers-contrast: more)").matches) state.prefs.highContrast = true;
      }
    } catch (_) {}
    applyAppearance();
  }

  function savePrefs() {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(state.prefs)); } catch (_) {}
    applyAppearance();
  }

  function applyAppearance() {
    const root = document.documentElement;
    root.setAttribute("data-theme", state.prefs.theme || "system");
    root.setAttribute("data-reduce-transparency", String(Boolean(state.prefs.reduceTransparency)));
    root.setAttribute("data-high-contrast", String(Boolean(state.prefs.highContrast)));

    const iconName = state.prefs.theme === "dark" ? "moon.stars" : state.prefs.theme === "light" ? "sun.max" : "circle.lefthalf.filled";
    const slot = $("themeIconSlot");
    if (slot) slot.innerHTML = sfIcon(iconName, 16);

    document.querySelectorAll("#appearanceSegmented .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-theme-val") === state.prefs.theme);
    });
    if ($("a11yReduceTransparency")) $("a11yReduceTransparency").checked = Boolean(state.prefs.reduceTransparency);
    if ($("a11yHighContrast")) $("a11yHighContrast").checked = Boolean(state.prefs.highContrast);
  }

  // ==================== CURRENCY CONVERSION (P0-3) ====================
  function getFxRateToCny(code) {
    const rates = { ...DEFAULT_FX, ...(state.config.fxRates || {}) };
    return Number(rates[(code || "CNY").toUpperCase()]) || 1;
  }

  function getDisplaySymbol() {
    return CUR_SYMBOLS[state.displayCurrency] || state.config.currency || "¥";
  }

  function convertFromCny(cnyVal) {
    const n = Number(cnyVal) || 0;
    if (state.displayCurrency === "CNY") return n;
    return Math.round((n / getFxRateToCny(state.displayCurrency)) * 100) / 100;
  }

  function getDisplayTx(t) {
    let amt;
    if (t.origCurrency && t.origAmount != null) {
      if (t.origCurrency === state.displayCurrency) amt = Number(t.origAmount);
      else {
        const cny = Number(t.origAmount) * getFxRateToCny(t.origCurrency);
        amt = state.displayCurrency === "CNY" ? cny : cny / getFxRateToCny(state.displayCurrency);
      }
      amt = Math.round(amt * 100) / 100;
    } else {
      amt = convertFromCny(t.amount);
    }
    return { ...t, amount: amt };
  }

  function getAllDisplayTransactions() { return state.transactions.map(getDisplayTx); }

  function getAllMonths() {
    const set = new Set();
    state.transactions.forEach((t) => { if (t.date && t.date.length >= 7) set.add(t.date.slice(0, 7)); });
    return Array.from(set).sort();
  }

  function getScopedTransactions() {
    const all = getAllDisplayTransactions();
    if (state.period === "all") return all;
    if (state.period === "recent3") {
      const months = getAllMonths().slice(-3);
      return all.filter((t) => months.includes(t.date.slice(0, 7)));
    }
    return all.filter((t) => t.date && t.date.startsWith(state.period));
  }

  function getPrevMonthTransactions() {
    if (!/^\d{4}-\d{2}$/.test(state.period)) return [];
    const months = getAllMonths();
    const idx = months.indexOf(state.period);
    if (idx <= 0) return [];
    const prev = months[idx - 1];
    return getAllDisplayTransactions().filter((t) => t.date && t.date.startsWith(prev));
  }

  function getHourlyWage() {
    const w = Number(state.config.hourlyWage);
    const cnyHourly = w > 0 ? w : (Number(state.config.monthlyIncome) || 12000) / Math.max(1, Number(state.config.workHoursPerMonth) || 176);
    return Math.max(0.1, convertFromCny(cnyHourly));
  }

  function fmtWorkHours(amount) {
    const hrs = (Number(amount) || 0) / getHourlyWage();
    if (hrs < 1) return `${Math.round(hrs * 60)} 分钟`;
    if (hrs >= 24) return `${hrs.toFixed(1)}h (${(hrs / 8).toFixed(1)}工作日)`;
    return `${hrs.toFixed(1)} 小时`;
  }

  // ==================== DATA LOADING & PERSISTENCE ====================
  async function loadInitialData() {
    const fileData = window.__PULSE_LEDGER_DATA__;
    const demoData = window.__PULSE_LEDGER_DEMO__;

    const serverData = await Storage.tryFetchLocalServer();
    if (serverData && Array.isArray(serverData.transactions)) {
      applyDataset(serverData, "server");
      return;
    }

    const idbData = await Storage.idbGet();
    if (idbData && Array.isArray(idbData.transactions)) {
      if (
        fileData &&
        Array.isArray(fileData.transactions) &&
        fileData.generatedAt &&
        (!idbData.bundleSyncedAt || fileData.generatedAt > idbData.bundleSyncedAt)
      ) {
        const merged = mergeDatasets(idbData, fileData);
        merged.bundleSyncedAt = fileData.generatedAt;
        applyDataset(merged, "indexeddb");
        await Storage.idbPut(merged);
        return;
      }
      applyDataset(idbData, "indexeddb");
      return;
    }

    if (fileData && Array.isArray(fileData.transactions) && fileData.transactions.length > 0) {
      applyDataset(fileData, "local_file");
    } else if (demoData && Array.isArray(demoData.transactions)) {
      applyDataset(demoData, "demo");
    }
  }

  function mergeDatasets(existing, incoming) {
    const txMap = new Map((existing.transactions || []).map((t) => [t.id, t]));
    (incoming.transactions || []).forEach((t) => { if (!txMap.has(t.id)) txMap.set(t.id, t); });
    const revMap = new Map((existing.reviews || []).map((r) => [r.period, r]));
    (incoming.reviews || []).forEach((r) => { if (!revMap.has(r.period)) revMap.set(r.period, r); });
    return {
      config: { ...(incoming.config || {}), ...(existing.config || {}) },
      transactions: Array.from(txMap.values()),
      reviews: Array.from(revMap.values()),
    };
  }

  function applyDataset(data, engine) {
    state.storageEngine = engine;
    const cfg = data.config || {};
    state.config = {
      ...state.config,
      ...cfg,
      fxRates: { ...DEFAULT_FX, ...(cfg.fxRates || {}) },
      categoryBudgets: { ...state.config.categoryBudgets, ...(cfg.categoryBudgets || {}) },
      accountInitialBalances: { ...(cfg.accountInitialBalances || {}) },
      recurringTemplates: Array.isArray(cfg.recurringTemplates) ? cfg.recurringTemplates : [],
      customRules: Array.isArray(cfg.customRules) ? cfg.customRules : [],
      goals: Array.isArray(cfg.goals) && cfg.goals.length ? cfg.goals : DEFAULT_GOALS,
    };
    state.transactions = (data.transactions || []).map((t) => ({ ...t, tags: [...(t.tags || [])] }));
    state.reviews = (data.reviews || []).map((r) => ({ ...r, actions: (r.actions || []).map((a) => ({ ...a })) }));
    sortTransactionsChrono();
    const months = getAllMonths();
    state.period = months.length > 0 ? months[months.length - 1] : "all";
  }

  async function persistAll() {
    const snapshot = {
      version: "2.1.0",
      savedAt: new Date().toISOString(),
      bundleSyncedAt: (window.__PULSE_LEDGER_DATA__ && window.__PULSE_LEDGER_DATA__.generatedAt) || null,
      config: state.config,
      transactions: state.transactions,
      reviews: state.reviews,
    };
    if (state.storageEngine === "demo" || state.storageEngine === "local_file") {
      state.storageEngine = "indexeddb";
    }
    await Storage.idbPut(snapshot);
    if (state.storageEngine === "server") {
      const ok = await Storage.tryPushLocalServer(snapshot);
      if (!ok) state.storageEngine = "indexeddb";
    }
    renderStorageChrome();
  }

  function sortTransactionsChrono() {
    state.transactions.sort((a, b) => `${a.date} ${a.time} ${a.id}`.localeCompare(`${b.date} ${b.time} ${b.id}`));
  }

  function refreshMerchantDatalist() {
    const uniq = Array.from(new Set(state.transactions.filter((t) => t.type !== "transfer").map((t) => t.merchant).filter(Boolean))).slice(0, 120);
    $("merchantSuggestions").innerHTML = uniq.map((m) => `<option value="${esc(m)}"></option>`).join("");
  }

  // ==================== RENDERING ====================
  function renderStorageChrome() {
    $("navTxCount").textContent = String(state.transactions.length);
    const dot = $("storageDot"), lbl = $("storageLabel"), sub = $("storageSub"), banner = $("statusBanner");

    if (state.storageEngine === "demo") {
      dot.className = "storage-dot demo";
      lbl.textContent = "演示账本模式";
      sub.textContent = "导入账单或点击开始记自己的账";
      banner.className = "aux-banner demo";
      banner.innerHTML = `
        <div><strong>当前为内置演示账本</strong>：你可以导入手机 <code>.xlsx/.csv</code> 账单，或直接清空示例开始记录你自己的账本。</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="hig-btn hig-btn-secondary hig-btn-sm" id="btnStartMyOwn" type="button">开始记我自己的账</button>
          <button class="hig-btn hig-btn-primary hig-btn-sm" id="btnBannerImport" type="button">导入账单</button>
        </div>
      `;
      banner.classList.remove("hidden");
      $("btnBannerImport").addEventListener("click", () => switchTab("ledger"));
      $("btnStartMyOwn").addEventListener("click", async () => {
        const snap = cloneStateForUndo();
        state.transactions = [];
        state.reviews = [];
        state.storageEngine = "indexeddb";
        await persistAll();
        renderAll();
        openTxDialog(null);
        showToast("已切换为你的空白私人账本", () => restoreUndoSnapshot(snap, "已恢复演示账本"));
      });
    } else if (state.storageEngine === "server") {
      dot.className = "storage-dot server";
      lbl.textContent = "本地服务实时同步";
      sub.textContent = "修改直写 data/ · 零外网上传";
      banner.classList.add("hidden");
    } else if (state.storageEngine === "indexeddb") {
      dot.className = "storage-dot";
      lbl.textContent = "IndexedDB 自动保存";
      sub.textContent = `本机持久库 · ${state.config.customRules.length} 条学习规则`;
      banner.classList.add("hidden");
    } else {
      dot.className = "storage-dot";
      lbl.textContent = "本地 data/bundle.js";
      sub.textContent = "已载入 AI CLI 账本 · 零外网上传";
      banner.classList.add("hidden");
    }
  }

  function renderPeriodSelect() {
    const sel = $("periodSelect");
    const months = getAllMonths();
    const opts = [
      `<option value="all">全部时间 (${state.transactions.length} 笔)</option>`,
      ...(months.length >= 3 ? [`<option value="recent3">最近 3 个月</option>`] : []),
      ...months.slice().reverse().map((m) => `<option value="${m}">${m}</option>`),
    ];
    sel.innerHTML = opts.join("");
    if (Array.from(sel.options).some((o) => o.value === state.period)) sel.value = state.period;
    else { state.period = "all"; sel.value = "all"; }
  }

  function renderOverview(txs, daily) {
    const cur = getDisplaySymbol();
    const totals = Analytics.computeTotals(txs);
    const savingsRate = totals.income > 0 ? (totals.net / totals.income) * 100 : 0;

    const prevTotals = Analytics.computeTotals(getPrevMonthTransactions());
    let expDeltaHtml = "";
    if (prevTotals.expense > 0) {
      const pct = ((totals.expense - prevTotals.expense) / prevTotals.expense) * 100;
      expDeltaHtml = `<span class="delta-pill ${pct <= 0 ? "delta-good" : "delta-bad"}">${pct > 0 ? "+" : ""}${pct.toFixed(1)}% 环比</span>`;
    }

    const activeDays = Math.max(1, daily.length);
    const avgDaily = totals.expense / activeDays;
    const noSpend = Analytics.computeNoSpendStats(daily);
    const refundNote = totals.refunds > 0 ? `（已冲减退款 ${fmtMoney(totals.refunds, cur)}）` : "";

    // Progressive Disclosure: 4 focused hero KPI cards
    $("kpiGrid").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>本期净支出</span>${expDeltaHtml}</div>
        <div class="kpi-val expense">${fmtMoney(totals.expense, cur)}</div>
        <div class="kpi-sub">${sfIcon("clock", 13)} 约 ${fmtWorkHours(totals.expense)}${refundNote}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>本期总收入</span></div>
        <div class="kpi-val income">${fmtMoney(totals.income, cur)}</div>
        <div class="kpi-sub">不含退款冲减与账户互转</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>净结余</span><span class="delta-pill ${savingsRate >= 30 ? "delta-good" : savingsRate >= 15 ? "delta-neutral" : "delta-bad"}">储蓄率 ${savingsRate.toFixed(1)}%</span></div>
        <div class="kpi-val ${totals.net >= 0 ? "accent" : "expense"}">${totals.net >= 0 ? "+" : "-"}${fmtMoney(Math.abs(totals.net), cur)}</div>
        <div class="kpi-sub">${savingsRate >= 35 ? "储蓄节奏优秀" : savingsRate >= 15 ? "稳步积累中" : "结余偏低，建议复盘"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>日均支出 · 自律日</span></div>
        <div class="kpi-val">${fmtMoney(avgDaily, cur)}</div>
        <div class="kpi-sub">零消费日 <strong>${noSpend.totalZero} 天</strong> · 最长连击 ${noSpend.maxStreak} 天</div>
      </div>
    `;

    // 1 focused Actionable Strip (Priority: Due Recurring Bills -> Month-End Unclassified -> Unnoted Large)
    const strip = $("overviewActionStrip");
    const dueRec = Analytics.computeUpcomingRecurring(state.config.recurringTemplates, state.transactions).filter((r) => r.dueSoon);
    const checklist = Analytics.computeMonthEndChecklist(txs, convertFromCny(200));
    if (dueRec.length > 0) {
      strip.innerHTML = `
        <div class="action-strip-msg">${sfIcon("calendar", 15)} <span><strong>周期账单提醒</strong>：本月有 <strong>${dueRec.length}</strong> 笔周期账单即将到期（如 ${esc(dueRec[0].name)}），可一键入账。</span></div>
        <button class="hig-btn hig-btn-primary hig-btn-sm" id="btnStripGoRec" type="button">前往处理</button>
      `;
      strip.classList.remove("hidden");
      $("btnStripGoRec").addEventListener("click", () => switchTab("radar"));
    } else if (checklist.unclassifiedCount > 0 || checklist.unnotedLargeCount > 0) {
      const parts = [];
      if (checklist.unclassifiedCount > 0) parts.push(`<strong>${checklist.unclassifiedCount}</strong> 笔待分类（「其他」）`);
      if (checklist.unnotedLargeCount > 0) parts.push(`<strong>${checklist.unnotedLargeCount}</strong> 笔大额待补备注`);
      strip.innerHTML = `
        <div class="action-strip-msg">${sfIcon("checklist", 15)} <span><strong>月度收尾提醒</strong>：当前周期还有 ${parts.join("、")}，顺手整理让复盘更精准。</span></div>
        <button class="hig-btn hig-btn-primary hig-btn-sm" id="btnStripFix" type="button">立即整理</button>
      `;
      strip.classList.remove("hidden");
      $("btnStripFix").addEventListener("click", () => {
        if (checklist.unclassifiedCount > 0) {
          state.filters.category = "其他";
          state.filters.type = "expense";
          state.filters.onlyUnnotedLarge = false;
        } else {
          state.filters.category = "all";
          state.filters.type = "expense";
          state.filters.onlyUnnotedLarge = true;
        }
        switchTab("ledger");
      });
    } else {
      strip.classList.add("hidden");
    }

    // Burn-Rate Forecast Strip
    const monthsCount = Math.max(1, new Set(txs.map((t) => t.date.slice(0, 7))).size);
    const budget = convertFromCny((Number(state.config.monthlyBudget) || 8000) * monthsCount);
    const usedPct = budget > 0 ? (totals.expense / budget) * 100 : 0;

    let timePct = 100, forecastText = "", safeDailyText = "";
    if (/^\d{4}-\d{2}$/.test(state.period)) {
      const [y, m] = state.period.split("-").map(Number);
      const daysInMonth = new Date(y, m, 0).getDate();
      const latestDay = daily.length > 0 ? Number(daily[daily.length - 1].date.slice(8, 10)) : daysInMonth;
      timePct = Math.min(100, (latestDay / daysInMonth) * 100);
      const projected = (totals.expense / Math.max(1, latestDay)) * daysInMonth;
      const remainDays = Math.max(0, daysInMonth - latestDay);
      const remainBudget = Math.max(0, budget - totals.expense);
      forecastText = `月底预计 <strong>${fmtMoney(projected, cur)}</strong>`;
      safeDailyText = remainDays > 0
        ? `剩余 ${remainDays} 天安全日限额 <strong>${fmtMoney(remainBudget / remainDays, cur)}/天</strong>`
        : `本月已收官，预算${totals.expense <= budget ? "节余" : "超支"} <strong>${fmtMoney(Math.abs(budget - totals.expense), cur)}</strong>`;
    } else {
      forecastText = `周期总预算 <strong>${fmtMoney(budget, cur)}</strong>`;
      safeDailyText = `已消耗 <strong>${usedPct.toFixed(1)}%</strong>`;
    }

    const barCls = usedPct > 100 ? "danger" : usedPct > timePct + 12 ? "warn" : "";
    const lblAlign = timePct > 85 ? "align-right" : timePct < 15 ? "align-left" : "";
    $("burnRateCard").innerHTML = `
      <div class="burn-top">
        <div class="burn-title">${sfIcon("flame", 15)} 预算消耗速度仪</div>
        <div class="burn-metrics">
          <span>已用 <strong>${fmtMoney(totals.expense, cur)} / ${fmtMoney(budget, cur)} (${usedPct.toFixed(1)}%)</strong></span>
          <span>${forecastText}</span>
          <span>${safeDailyText}</span>
        </div>
      </div>
      <div class="burn-track">
        <div class="burn-fill ${barCls}" style="width:${Math.min(100, usedPct).toFixed(1)}%"></div>
        ${/^\d{4}-\d{2}$/.test(state.period) ? `<div class="burn-time-marker" style="left:${timePct.toFixed(1)}%"><span class="burn-time-label ${lblAlign}">时间进度 ${Math.round(timePct)}%</span></div>` : ""}
      </div>
    `;

    renderMonthlyBarLine($("chartMonthly"), Analytics.computeMonthlySeries(getAllDisplayTransactions()), {
      cur, activeMonth: state.period,
      onSelectMonth: (m) => { state.period = state.period === m ? "all" : m; renderAll(); },
      showTip, hideTip,
    });

    const { list: cats, total: totalExp } = Analytics.computeCategoryBreakdown(txs);
    renderDonut($("chartDonut"), cats, totalExp, {
      cur, showTip, hideTip,
      onSelectCategory: (cat) => { state.filters.category = cat; state.filters.type = "expense"; state.filters.onlyUnnotedLarge = false; switchTab("ledger"); },
    });

    const catBudgets = state.config.categoryBudgets || {};
    $("categoryBars").innerHTML = cats.length
      ? cats
          .map((c, idx) => {
            const pct = totalExp > 0 ? (c.amount / totalExp) * 100 : 0;
            const color = getCategoryColor(c.category, idx);
            const catBud = convertFromCny((catBudgets[c.category] || 0) * monthsCount);
            const hrsShort = (c.amount / getHourlyWage()).toFixed(1) + "h";
            const budPct = catBud > 0 ? Math.round((c.amount / catBud) * 100) : 0;
            const budHtml = catBud > 0 ? `<span class="${budPct > 100 ? "over-bud" : ""}">预算 ${budPct}%</span>` : `<span>${c.count} 笔</span>`;
            const refTag = c.refunded > 0 ? ` · 退${fmtMoney(c.refunded, cur)}` : "";
            return `
              <div class="cat-row" data-jump-cat="${esc(c.category)}">
                <div class="cat-row-top">
                  <span class="cat-name"><i class="cat-dot" style="background:${color}"></i>${esc(c.category)} <span style="color:var(--label-tertiary);font-weight:400">(${c.count})</span></span>
                  <span class="cat-amt">${fmtMoney(c.amount, cur)}</span>
                </div>
                <div class="cat-sub-meta">
                  <span>${pct.toFixed(1)}% · ${hrsShort}${refTag}</span>
                  ${budHtml}
                </div>
                <div class="cat-track"><div class="cat-fill" style="width:${pct.toFixed(1)}%;background:${color}"></div></div>
              </div>
            `;
          })
          .join("")
      : `<div class="empty-state">当前周期暂无支出分类</div>`;

    $("categoryBars").querySelectorAll("[data-jump-cat]").forEach((el) => {
      el.addEventListener("click", () => {
        state.filters.category = el.getAttribute("data-jump-cat");
        state.filters.type = "expense";
        state.filters.onlyUnnotedLarge = false;
        switchTab("ledger");
      });
    });

    renderDailyTrend($("chartDailyTrend"), daily, { cur, showTip, hideTip });
  }

  function renderInsights(txs, daily) {
    const cur = getDisplaySymbol();
    const totals = Analytics.computeTotals(txs);

    const incByCat = new Map();
    txs.forEach((t) => {
      if (t.type === "income") incByCat.set(t.category, (incByCat.get(t.category) || 0) + t.amount);
    });
    const leftNodes = Array.from(incByCat.entries()).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
    const totalFlow = Math.max(totals.income, totals.expense);
    if (totals.expense > totals.income && totals.expense - totals.income > 1) leftNodes.push({ name: "动用积蓄", value: totals.expense - totals.income });
    if (!leftNodes.length && totals.expense > 0) leftNodes.push({ name: "资金来源", value: totals.expense });

    const { list: catList } = Analytics.computeCategoryBreakdown(txs);
    const rightNodes = catList.slice(0, 6).map((c) => ({ name: c.category, value: c.amount }));
    if (catList.length > 6) rightNodes.push({ name: "其余分类", value: catList.slice(6).reduce((s, x) => s + x.amount, 0) });
    if (totals.income > totals.expense) rightNodes.unshift({ name: "净结余", value: totals.income - totals.expense });

    renderSankey($("chartSankey"), { leftNodes, midNode: { name: "本期资金池" }, rightNodes, totalFlow }, { cur, showTip, hideTip });

    const bio = Analytics.computeBioClock(txs);
    const pills = [];
    if (bio.peak.amount > 0) pills.push(`<span class="insight-pill hot">${sfIcon("flame", 13)} 最高峰：${bio.dayLabels[bio.peak.r]} · ${bio.slotLabels[bio.peak.c]} (${fmtMoney(bio.peak.amount, cur)})</span>`);
    if (bio.lateNightCount > 0) pills.push(`<span class="insight-pill">${sfIcon("moon.stars", 13)} 深夜消费：${bio.lateNightCount} 笔共 ${fmtMoney(bio.lateNightAmt, cur)}</span>`);
    const wkRatio = bio.weekendAmt + bio.weekdayAmt > 0 ? (bio.weekendAmt / (bio.weekendAmt + bio.weekdayAmt)) * 100 : 0;
    pills.push(`<span class="insight-pill">${sfIcon("calendar", 13)} 周末占比：${wkRatio.toFixed(1)}% ${wkRatio > 40 ? "(周末爆发型)" : "(工作日平稳型)"}</span>`);
    $("bioClockInsights").innerHTML = pills.join("");
    renderBioClock($("chartBioClock"), bio.matrix, bio.dayLabels, bio.slotLabels, { cur, showTip, hideTip });

    const hourly = getHourlyWage();
    const { list: cats, total } = Analytics.computeCategoryBreakdown(txs);
    const totalHrs = total / hourly;
    $("workHoursPanel").innerHTML = `
      <div class="wh-hero">
        <div>
          <div style="font-size:12px;color:var(--label-secondary)">本期净支出等价工作时间 (时薪 ${fmtMoney(hourly, cur)}/h)</div>
          <div class="wh-big">${totalHrs.toFixed(1)} 小时 <span style="font-size:13.5px;font-weight:600;color:var(--label-secondary)">≈ ${(totalHrs / 8).toFixed(1)} 工作日</span></div>
        </div>
        <div style="font-size:12px;color:var(--label-secondary);text-align:right">每一笔花销，<br/>都在用时间买单</div>
      </div>
      <div class="wh-list">
        ${cats.slice(0, 7).map((c) => `
          <div class="wh-row">
            <strong>${esc(c.category)}</strong>
            <div class="wh-bar-track"><div class="wh-bar-fill" style="width:${total > 0 ? ((c.amount / total) * 100).toFixed(1) : 0}%"></div></div>
            <span class="wh-hours">${(c.amount / hourly).toFixed(1)}h · ${fmtMoney(c.amount, cur)}</span>
          </div>
        `).join("")}
      </div>
    `;

    renderWhatIfPanel(txs, bio);
    renderGoalsPanel();

    const noSpend = Analytics.computeNoSpendStats(daily);
    $("noSpendBadges").innerHTML = `
      <span class="leg-item"><i class="sw" style="background:var(--sys-green)"></i>零消费 (${noSpend.totalZero}天)</span>
      <span class="leg-item"><i class="sw" style="background:var(--sys-orange)"></i>适中</span>
      <span class="leg-item"><i class="sw" style="background:var(--sys-red)"></i>高消费</span>
    `;
    renderCalendarHeatmap($("chartCalendar"), txs);
  }

  function renderWhatIfPanel(txs, bio) {
    const cur = getDisplaySymbol();
    const latteThreshold = convertFromCny(Rules.latteThresholdCny);
    const latte = Analytics.computeLatteFactor(txs, latteThreshold);
    const monthsSpan = Math.max(1, new Set(txs.map((t) => t.date.slice(0, 7))).size);
    const lateMonthly = bio.lateNightAmt / monthsSpan;
    const subs = Analytics.detectSubscriptions(getAllDisplayTransactions());
    const maxSub = Math.max(50, Math.round(subs.reduce((s, x) => s + x.monthlyCost, 0)));

    const monthlySaved =
      latte.monthlyAvg * (state.whatIf.latteCutPct / 100) +
      lateMonthly * (state.whatIf.lateNightCutPct / 100) +
      Math.min(maxSub, state.whatIf.subTrimMonthly);
    const annualSaved = monthlySaved * 12;
    const r = 0.04 / 12;
    const fv5y = monthlySaved * ((Math.pow(1 + r, 60) - 1) / r);

    $("whatIfPanel").innerHTML = `
      <div class="whatif-results">
        <div class="whatif-stat"><small>月均额外省下</small><strong>${fmtMoney(monthlySaved, cur)}</strong></div>
        <div class="whatif-stat"><small>一年累计多存</small><strong>${fmtMoney(annualSaved, cur)}</strong></div>
        <div class="whatif-stat"><small>5年 4% 复利可达</small><strong style="color:var(--sys-blue-text)">${fmtMoney(fv5y, cur)}</strong></div>
      </div>
      <div class="whatif-sliders">
        <div>
          <div class="slider-row-head"><span>减少拿铁小额 (≤ ${fmtMoney(latteThreshold, cur)}，月均 ${fmtMoney(latte.monthlyAvg, cur)})</span><strong>砍掉 ${state.whatIf.latteCutPct}%</strong></div>
          <input type="range" class="hig-slider" id="slLatte" min="0" max="100" step="5" value="${state.whatIf.latteCutPct}" />
        </div>
        <div>
          <div class="slider-row-head"><span>拦截 22:00 后深夜消费 (月均 ${fmtMoney(lateMonthly, cur)})</span><strong>拦截 ${state.whatIf.lateNightCutPct}%</strong></div>
          <input type="range" class="hig-slider" id="slLate" min="0" max="100" step="5" value="${state.whatIf.lateNightCutPct}" />
        </div>
        <div>
          <div class="slider-row-head"><span>退订低频自动续费会员</span><strong>月省 ${fmtMoney(Math.min(maxSub, state.whatIf.subTrimMonthly), cur)}</strong></div>
          <input type="range" class="hig-slider" id="slSub" min="0" max="${maxSub}" step="5" value="${Math.min(maxSub, state.whatIf.subTrimMonthly)}" />
        </div>
      </div>
    `;
    ["slLatte:latteCutPct", "slLate:lateNightCutPct", "slSub:subTrimMonthly"].forEach((pair) => {
      const [id, key] = pair.split(":");
      $(id).addEventListener("input", (e) => { state.whatIf[key] = Number(e.target.value); renderWhatIfPanel(txs, bio); });
    });
  }

  function renderGoalsPanel() {
    const cur = getDisplaySymbol();
    const goals = state.config.goals || [];
    const monthlySeries = Analytics.computeMonthlySeries(getAllDisplayTransactions());
    const totalNetAll = monthlySeries.reduce((s, m) => s + Math.max(0, m.net), 0);
    const avgMonthlyNet = monthlySeries.length > 0 ? totalNetAll / monthlySeries.length : 0;

    if (!goals.length) {
      $("goalsPanel").innerHTML = `<div class="empty-state">点击右上角「添加目标」建立储蓄进度环</div>`;
      return;
    }

    const perGoalShare = totalNetAll / goals.length;
    $("goalsPanel").innerHTML = goals
      .map((g, idx) => {
        const current = convertFromCny(Number(g.saved) || 0) + perGoalShare;
        const target = Math.max(1, convertFromCny(Number(g.target) || 10000));
        const pct = Math.min(100, (current / target) * 100);
        const remain = Math.max(0, target - current);
        const monthsEta = avgMonthlyNet > 0 ? Math.ceil(remain / (avgMonthlyNet / goals.length)) : null;
        const etaStr = remain <= 0 ? "已达成目标" : monthsEta ? `按当前结余约 ${monthsEta} 个月达成` : "等待结余积累";
        return `
          <div class="goal-card">
            <button class="goal-del" data-del-goal="${esc(g.id)}" title="删除目标" type="button">${sfIcon("xmark", 12)}</button>
            ${renderGoalRing(pct, g.color || (idx % 2 === 0 ? "var(--sys-green)" : "var(--sys-blue)"))}
            <div class="goal-info">
              <div class="goal-name">${esc(g.name)}</div>
              <div class="goal-nums">${fmtMoney(current, cur)} / ${fmtMoney(target, cur)}</div>
              <div class="goal-eta">${etaStr}</div>
            </div>
          </div>
        `;
      })
      .join("");

    $("goalsPanel").querySelectorAll("[data-del-goal]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const snap = cloneStateForUndo();
        const gid = btn.getAttribute("data-del-goal");
        state.config.goals = (state.config.goals || []).filter((g) => g.id !== gid);
        await persistAll();
        renderGoalsPanel();
        showToast("已移除储蓄目标", () => restoreUndoSnapshot(snap));
      });
    });
  }

  function renderCalendarHeatmap(container, txs) {
    const cur = getDisplaySymbol();
    const byDate = new Map();
    const monthsSet = new Set();
    txs.forEach((t) => {
      if (!t.date || t.type === "transfer") return;
      monthsSet.add(t.date.slice(0, 7));
      if (t.type !== "expense" && t.type !== "refund") return;
      if (!byDate.has(t.date)) byDate.set(t.date, { amount: 0, count: 0, items: [] });
      const row = byDate.get(t.date);
      if (t.type === "expense") {
        row.amount += t.amount;
        row.count++;
        row.items.push(`${t.merchant} ${fmtMoney(t.amount, cur)}`);
      } else {
        row.amount = Math.max(0, row.amount - t.amount);
        row.items.push(`退款 -${fmtMoney(t.amount, cur)}`);
      }
    });

    const months = Array.from(monthsSet).sort().slice(-6);
    if (!months.length) { container.innerHTML = `<div class="empty-state">暂无日历数据</div>`; return; }

    const allAmts = Array.from(byDate.values()).map((d) => d.amount).sort((a, b) => a - b);
    const p50 = allAmts[Math.floor(allAmts.length * 0.5)] || 80;
    const p80 = allAmts[Math.floor(allAmts.length * 0.8)] || 220;
    const p95 = allAmts[Math.floor(allAmts.length * 0.92)] || 500;
    const latestDateInScope = txs.filter((t) => t.type !== "transfer").map((t) => t.date).filter(Boolean).sort().slice(-1)[0] || "";

    container.innerHTML = `<div class="cal-months-grid">${months.map((ym) => {
      const [y, m] = ym.split("-").map(Number);
      const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;
      const daysCount = new Date(y, m, 0).getDate();
      let zeroCnt = 0, cells = "";
      for (let i = 0; i < firstDow; i++) cells += `<div class="cal-cell cal-empty"></div>`;
      for (let d = 1; d <= daysCount; d++) {
        const ds = `${ym}-${String(d).padStart(2, "0")}`;
        if (latestDateInScope && ds > latestDateInScope) {
          cells += `<div class="cal-cell cal-future" data-tip="<strong>${ds}</strong><br/>尚无账单记录">${d}</div>`;
          continue;
        }
        const hit = byDate.get(ds);
        const amt = hit ? hit.amount : 0;
        let lv = "cal-lv0";
        if (amt === 0) zeroCnt++;
        else if (amt <= p50) lv = "cal-lv1";
        else if (amt <= p80) lv = "cal-lv2";
        else if (amt <= p95) lv = "cal-lv3";
        else lv = "cal-lv4";
        const topItems = hit ? "<br/>" + hit.items.slice(0, 3).map(esc).join("<br/>") : "<br/>零消费自律日";
        cells += `<div class="cal-cell ${lv}" data-tip="${esc(`<strong>${ds}</strong><br/>净支出：${fmtMoney(amt, cur)}${topItems}`)}">${d}</div>`;
      }
      return `
        <div class="cal-month-box">
          <div class="cal-month-title"><span>${ym}</span><span style="color:var(--sys-green);font-weight:600">${zeroCnt} 天零消费</span></div>
          <div class="cal-dow"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
          <div class="cal-days">${cells}</div>
        </div>
      `;
    }).join("")}</div>`;

    container.querySelectorAll("[data-tip]").forEach((el) => {
      el.addEventListener("mousemove", (e) => showTip(e.clientX, e.clientY, el.getAttribute("data-tip")));
      el.addEventListener("mouseleave", hideTip);
    });
  }

  function renderRadarTab(txs) {
    const cur = getDisplaySymbol();
    const subs = Analytics.detectSubscriptions(getAllDisplayTransactions());
    $("subAnnualBadge").textContent = `年化固定支出 ≈ ${fmtMoney(subs.reduce((s, x) => s + x.annualCost, 0), cur)}`;

    $("subscriptionList").innerHTML = subs.length
      ? subs.map((s) => `
          <div class="sub-item">
            <div>
              <div class="sub-title">${esc(s.merchant)} <span class="tag-chip info">${esc(s.category)}</span></div>
              <div class="sub-meta">出现 ${s.count} 次 (跨 ${s.distinctMonths} 个月) · 最近 ${s.lastDate} · 预计下次 ${s.nextDate}</div>
            </div>
            <div class="sub-price"><strong>${fmtMoney(s.monthlyCost, cur)}/月</strong><span>年化 ${fmtMoney(s.annualCost, cur)}</span></div>
          </div>
        `).join("")
      : `<div class="empty-state">暂未侦测到跨月固定扣款或订阅项目</div>`;

    // Unified Latte Threshold (P0-4)
    const latteThreshold = convertFromCny(Rules.latteThresholdCny);
    $("latteSubtitle").textContent = `聚焦 ≤ ${fmtMoney(latteThreshold, cur)}（统一阈值 ¥${Rules.latteThresholdCny}）的高频小额弹性消费，测算工时与 5 年复利机会成本`;
    const latte = Analytics.computeLatteFactor(txs, latteThreshold);
    $("latteAnnualBadge").textContent = `年化 ≈ ${fmtMoney(latte.annual, cur)}`;
    $("lattePanel").innerHTML = `
      <div class="latte-hero-grid">
        <div class="latte-stat"><small>本期拿铁小额 (${latte.count} 笔)</small><strong>${fmtMoney(latte.total, cur)}</strong></div>
        <div class="latte-stat"><small>等价工作时长</small><strong>${fmtWorkHours(latte.total)}</strong></div>
        <div class="latte-stat"><small>5年 4% 复利成本</small><strong style="color:var(--sys-blue-text)">${fmtMoney(latte.fv5y, cur)}</strong></div>
      </div>
      <div class="radar-list">
        ${latte.topMerchants.length ? latte.topMerchants.map((m) => `
          <div class="sub-item">
            <div><div class="sub-title">${esc(m.merchant)}</div><div class="sub-meta">高频小额 ${m.count} 次 · 均价 ${fmtMoney(m.total / m.count, cur)}</div></div>
            <div class="sub-price"><strong>${fmtMoney(m.total, cur)}</strong><span>${fmtWorkHours(m.total)}</span></div>
          </div>
        `).join("") : `<div class="empty-state">本期没有明显高频小额拿铁因子</div>`}
      </div>
    `;

    // P1: Recurring Templates
    const recItems = Analytics.computeUpcomingRecurring(state.config.recurringTemplates, state.transactions);
    $("recurringList").innerHTML = recItems.length
      ? recItems.map((r) => `
          <div class="sub-item">
            <div>
              <div class="sub-title">
                ${esc(r.name)}
                <span class="tag-chip info">${esc(r.category)}</span>
                ${r.posted ? `<span class="tag-chip" style="color:var(--sys-green)">本月已入账</span>` : r.dueSoon ? `<span class="tag-chip warn">即将到期 (${r.dueDay}日)</span>` : `<span class="tag-chip">每月 ${r.dueDay} 日</span>`}
              </div>
              <div class="sub-meta">${r.type === "income" ? "收入" : "支出"} · ${esc(r.account)} · ${r.origAmount} ${esc(r.origCurrency || "CNY")}</div>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              ${!r.posted ? `<button class="hig-btn hig-btn-primary hig-btn-sm" data-post-rec="${esc(r.id)}" type="button">入账本月</button>` : ""}
              <button class="hig-btn hig-btn-icon hig-btn-sm" data-del-rec="${esc(r.id)}" title="删除模板" type="button">${sfIcon("trash", 13)}</button>
            </div>
          </div>
        `).join("")
      : `<div class="empty-state">暂无周期账单模板。可以把房租、生活费/工资、固定订阅加进来，每月到期前 3 天自动提醒并一键入账。</div>`;

    $("recurringList").querySelectorAll("[data-post-rec]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const rid = btn.getAttribute("data-post-rec");
        const item = recItems.find((x) => x.id === rid);
        if (!item) return;
        const snap = cloneStateForUndo();
        const curCode = item.origCurrency || "CNY";
        const origAmt = Number(item.origAmount) || 0;
        const cnyAmt = Math.round(origAmt * getFxRateToCny(curCode) * 100) / 100;
        const date = `${item.ym}-${String(item.dueDay).padStart(2, "0")}`;
        state.transactions.push({
          id: item.recId, date, time: "09:00", type: item.type,
          amount: cnyAmt, origAmount: origAmt, origCurrency: curCode,
          category: item.category, subcategory: "", merchant: item.name,
          account: item.account, toAccount: "", note: "周期账单入账",
          tags: curCode !== "CNY" ? ["周期账单", curCode] : ["周期账单"],
          feeling: "刚需", linkedId: "", source: "recurring",
        });
        sortTransactionsChrono();
        await persistAll();
        renderAll();
        showToast(`已入账「${item.name}」`, () => restoreUndoSnapshot(snap));
      });
    });

    $("recurringList").querySelectorAll("[data-del-rec]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const snap = cloneStateForUndo();
        const rid = btn.getAttribute("data-del-rec");
        state.config.recurringTemplates = (state.config.recurringTemplates || []).filter((x) => x.id !== rid);
        await persistAll();
        renderAll();
        showToast("已删除周期账单模板", () => restoreUndoSnapshot(snap));
      });
    });

    // Emotion ROI
    const expTxs = txs.filter((t) => t.type === "expense");
    const emoStats = {
      超值: { count: 0, amount: 0, icon: "star.fill", color: "var(--sys-green)", desc: "花得最值、幸福感最高" },
      刚需: { count: 0, amount: 0, icon: "checkmark.circle.fill", color: "var(--sys-blue-text)", desc: "生活必要支出" },
      一般: { count: 0, amount: 0, icon: "circle.lefthalf.filled", color: "var(--label-secondary)", desc: "体验平平" },
      后悔: { count: 0, amount: 0, icon: "exclamationmark.triangle", color: "var(--sys-red)", desc: "冲动/事后后悔消费" },
    };
    let taggedExp = 0;
    const regretByCat = new Map();
    expTxs.forEach((t) => {
      if (t.feeling && emoStats[t.feeling]) {
        emoStats[t.feeling].count++;
        emoStats[t.feeling].amount += t.amount;
        taggedExp += t.amount;
        if (t.feeling === "后悔") regretByCat.set(t.category, (regretByCat.get(t.category) || 0) + t.amount);
      }
    });
    const topRegret = Array.from(regretByCat.entries()).sort((a, b) => b[1] - a[1])[0];
    const happyRatio = taggedExp > 0 ? ((emoStats["超值"].amount + emoStats["刚需"].amount) / taggedExp) * 100 : 0;

    $("emotionPanel").innerHTML = `
      <div class="emotion-grid">
        ${Object.entries(emoStats).map(([k, v]) => `
          <div class="emotion-card">
            <div class="em-top"><strong style="color:${v.color};display:inline-flex;align-items:center;gap:5px">${sfIcon(v.icon, 14)} ${k}</strong><span class="tag-chip">${v.count} 笔</span></div>
            <div class="em-amt">${fmtMoney(v.amount, cur)}</div>
            <div class="em-sub">${v.desc}</div>
          </div>
        `).join("")}
      </div>
      <div class="insight-pills">
        <span class="insight-pill">${sfIcon("heart.text.square", 13)} 花钱幸福率（超值+刚需）：<strong>${taggedExp > 0 ? happyRatio.toFixed(1) + "%" : "待标记"}</strong></span>
        ${topRegret ? `<span class="insight-pill hot">${sfIcon("exclamationmark.triangle", 13)} 后悔重灾区：${esc(topRegret[0])} (${fmtMoney(topRegret[1], cur)})</span>` : `<span class="insight-pill">暂无后悔消费记录</span>`}
      </div>
    `;
  }

  function renderReviewTab(txs, daily) {
    const cur = getDisplaySymbol();
    const subs = Analytics.detectSubscriptions(getAllDisplayTransactions());
    const monthlyBudgetDisplay = convertFromCny(state.config.monthlyBudget || 8000);
    const health = Analytics.computeHealthMetrics(txs, daily, subs, monthlyBudgetDisplay);

    $("healthScoreBadge").textContent = `${health.overall} 分`;
    renderHealthRadar($("chartHealthRadar"), health.axes, { showTip, hideTip });

    const { list: cats, total: expense } = Analytics.computeCategoryBreakdown(txs);
    const bio = Analytics.computeBioClock(txs);
    const latte = Analytics.computeLatteFactor(txs, convertFromCny(Rules.latteThresholdCny));
    const highlights = [], warnings = [], prescriptions = [];

    if (health.savingsRate >= 0.3) highlights.push(`本期储蓄率达 <strong>${(health.savingsRate * 100).toFixed(1)}%</strong>，资金积累稳健。`);
    else if (health.savingsRate > 0) highlights.push(`本期实现正结余，储蓄率 <strong>${(health.savingsRate * 100).toFixed(1)}%</strong>。`);
    if (health.noSpend.totalZero >= 4) highlights.push(`达成 <strong>${health.noSpend.totalZero} 天零消费自律日</strong>，最长连击 ${health.noSpend.maxStreak} 天。`);
    if (health.budgetRatio <= 1) highlights.push(`总支出位于预算线以内（已用 <strong>${(health.budgetRatio * 100).toFixed(1)}%</strong>）。`);
    if (!highlights.length) highlights.push("坚持记录账单本身就是建立财务掌控感的第一步。");

    if (health.budgetRatio > 1) warnings.push(`净支出超出设定预算 <strong>${((health.budgetRatio - 1) * 100).toFixed(1)}%</strong>，建议排查大额或跨月预付项。`);
    if (bio.lateNightCount >= 3) warnings.push(`侦测到 <strong>${bio.lateNightCount} 笔深夜消费</strong>（共 ${fmtMoney(bio.lateNightAmt, cur)}）。`);
    if (latte.total >= convertFromCny(150)) warnings.push(`高频拿铁小额累计 <strong>${fmtMoney(latte.total, cur)}</strong>，5 年复利成本 ${fmtMoney(latte.fv5y, cur)}。`);
    if (cats[0] && expense > 0 && cats[0].amount / expense > 0.42) warnings.push(`「${esc(cats[0].category)}」占净支出 <strong>${((cats[0].amount / expense) * 100).toFixed(1)}%</strong>，结构偏集中。`);
    if (!warnings.length) warnings.push("本期未触发高危消费警报，节奏良好。");

    if (latte.total > convertFromCny(80)) prescriptions.push(`拿铁小额削减 30% → 下月预计立省 <strong>${fmtMoney(latte.monthlyAvg * 0.3, cur)}</strong>。`);
    if (subs.length >= 2) prescriptions.push(`复查 <strong>${subs.length} 项周期订阅</strong>，退订 1 项低频会员 → 年度可省 <strong>${fmtMoney(subs.reduce((s, x) => s + x.monthlyCost, 0) * 3, cur)}</strong>。`);
    if (bio.lateNightCount > 0) prescriptions.push(`执行「22:00 后购物 15 分钟冷静期」→ 预计拦截 <strong>${fmtMoney(bio.lateNightAmt * 0.5, cur)}</strong> 冲动花销。`);
    prescriptions.push(`可通过本地 MCP Server (<code>scripts/mcp_server.py</code>) 让 AI 直接读写复盘并自动核验行动项。`);

    $("autoDiagnosisPanel").innerHTML = `
      <div class="diag-col"><h4 style="color:var(--sys-green)">${sfIcon("checkmark.circle.fill", 15)} 值得保持的亮点</h4><ul>${highlights.map((h) => `<li>${h}</li>`).join("")}</ul></div>
      <div class="diag-col"><h4 style="color:var(--sys-orange)">${sfIcon("exclamationmark.triangle", 15)} 需要警惕的信号</h4><ul>${warnings.map((w) => `<li>${w}</li>`).join("")}</ul></div>
      <div class="diag-col"><h4 style="color:var(--sys-blue-text)">${sfIcon("sparkles", 15)} 可量化省钱处方</h4><ul>${prescriptions.map((p) => `<li>${p}</li>`).join("")}</ul></div>
    `;

    const journal = $("reviewJournalList");
    if (!state.reviews.length) {
      journal.innerHTML = `<div class="empty-state">还没有复盘档案。点击右上角「写一条复盘」，或通过 MCP/CLI 让 AI 写入月度复盘。</div>`;
      return;
    }

    journal.innerHTML = state.reviews
      .map((rev, rIdx) => {
        const acts = rev.actions || [];
        // Live P1 auto-verification for any action carrying a machine-checkable `rule`
        const evaluated = acts.map((act) => {
          const ev = act.rule ? Analytics.evaluateActionRule(act.rule, state.transactions, rev.period) : act.autoCheck || null;
          const isDone = Boolean(act.done || (ev && ev.passed));
          return { act, ev, isDone };
        });
        const totalActs = evaluated.length;
        const doneActs = evaluated.filter((x) => x.isDone).length;
        const pct = totalActs > 0 ? Math.round((doneActs / totalActs) * 100) : 0;

        return `
          <article class="review-card">
            <div class="review-head">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="review-period">${esc(rev.period)}</span>
                <h4 class="review-title">${esc(rev.title)}</h4>
              </div>
              <div class="review-meta">${esc(rev.author || "AI 复盘教练")} · ${esc(rev.createdAt || "")} · 评分 <strong>${rev.score ?? "--"}</strong></div>
            </div>
            <p class="review-summary">${esc(rev.summary)}</p>
            ${(rev.highlights?.length || rev.warnings?.length) ? `
              <div class="review-cols">
                <div class="review-subbox"><strong>亮点回顾</strong><ul>${(rev.highlights || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li>无</li>"}</ul></div>
                <div class="review-subbox"><strong>问题复盘</strong><ul>${(rev.warnings || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li>无</li>"}</ul></div>
              </div>` : ""}
            ${totalActs > 0 ? `
              <div class="action-list">
                <div class="action-list-head">
                  <span>下阶段复盘行动清单</span>
                  <span style="color:var(--sys-blue-text)">执行率 ${doneActs}/${totalActs} (${pct}%)</span>
                </div>
                ${evaluated.map(({ act, ev, isDone }, aIdx) => {
                  const evBadge = ev
                    ? `<span class="auto-verify-pill ${ev.passed ? "pass" : ""}">${ev.passed ? "自动达标" : "实测"} ${ev.actual}/${ev.target}${ev.unit}</span>`
                    : "";
                  return `
                    <label class="action-item ${isDone ? "done" : ""}">
                      <input type="checkbox" ${isDone ? "checked" : ""} data-rev-idx="${rIdx}" data-act-idx="${aIdx}" />
                      <span>${esc(act.text)}${evBadge}</span>
                    </label>
                  `;
                }).join("")}
              </div>` : ""}
          </article>
        `;
      })
      .join("");

    journal.querySelectorAll("input[type=checkbox][data-rev-idx]").forEach((cb) => {
      cb.addEventListener("change", async () => {
        const ri = Number(cb.getAttribute("data-rev-idx"));
        const ai = Number(cb.getAttribute("data-act-idx"));
        state.reviews[ri].actions[ai].done = cb.checked;
        await persistAll();
        renderReviewTab(getScopedTransactions(), Analytics.computeDailySeries(getScopedTransactions(), state.period));
        showToast(cb.checked ? "行动项已标记完成" : "已取消勾选");
      });
    });
  }

  function renderLedgerTab(txs) {
    const cur = getDisplaySymbol();
    const engineLabels = {
      server: "本地服务自动直写 data/",
      indexeddb: "浏览器 IndexedDB 持久库",
      local_file: "本地 data/bundle.js",
      demo: "内置演示数据",
    };
    $("syncStats").innerHTML = `
      <span>引擎：<strong>${engineLabels[state.storageEngine] || "本机"}</strong></span>
      <span>总记录：<strong>${state.transactions.length} 笔</strong></span>
      <span>学习规则：<strong>${(state.config.customRules || []).length} 条</strong></span>
      <span>时薪：<strong>${fmtMoney(getHourlyWage(), cur)}/h</strong></span>
    `;

    // P0-2: Account Balances Panel
    const initInDisplay = {};
    Object.entries(state.config.accountInitialBalances || {}).forEach(([k, v]) => {
      initInDisplay[k] = convertFromCny(v);
    });
    const accounts = Analytics.computeAccountBalances(getAllDisplayTransactions(), initInDisplay);
    $("accountBalancesGrid").innerHTML = accounts.length
      ? accounts.map((a) => `
          <div class="acc-card">
            <div class="acc-name" title="${esc(a.account)}">${esc(a.account)}</div>
            <div class="acc-bal" style="color:${a.balance >= 0 ? "var(--label-primary)" : "var(--sys-red)"}">${fmtMoney(a.balance, cur)}</div>
            <div class="acc-sub">${a.txCount} 笔变动${a.transferNet !== 0 ? ` · 互转 ${a.transferNet > 0 ? "+" : ""}${fmtMoney(a.transferNet, cur)}` : ""}</div>
          </div>
        `).join("")
      : `<div class="empty-state">暂无账户数据</div>`;

    document.querySelectorAll("#typeSegmented .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-type") === state.filters.type);
    });

    const cats = Array.from(new Set(state.transactions.map((t) => t.category))).sort();
    const catSel = $("filterCategory");
    const prevCat = state.filters.category;
    catSel.innerHTML = `<option value="all">全部分类</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    catSel.value = cats.includes(prevCat) ? prevCat : "all";
    state.filters.category = catSel.value;

    const q = state.filters.search.trim().toLowerCase();
    let filtered = txs.filter((t) => {
      if (state.filters.type !== "all" && t.type !== state.filters.type) return false;
      if (state.filters.category !== "all" && t.category !== state.filters.category) return false;
      if (state.filters.onlyUnnotedLarge && (t.amount < convertFromCny(200) || Boolean(t.note))) return false;
      if (state.filters.feeling === "untagged" && t.feeling) return false;
      if (state.filters.feeling !== "all" && state.filters.feeling !== "untagged" && t.feeling !== state.filters.feeling) return false;
      if (q) {
        const hay = `${t.merchant} ${t.note} ${t.category} ${t.account} ${t.toAccount || ""} ${(t.tags || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const s = state.filters.sort;
    filtered.sort((a, b) => {
      if (s === "date_desc") return `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`);
      if (s === "date_asc") return `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`);
      if (s === "amount_desc") return b.amount - a.amount;
      if (s === "amount_asc") return a.amount - b.amount;
      return 0;
    });

    const ft = Analytics.computeTotals(filtered);
    const extraReset = state.filters.onlyUnnotedLarge ? ` · <button class="hig-btn hig-btn-subtle hig-btn-sm" id="btnClearSpecialFilter" type="button">清除大额待补备注筛选</button>` : "";
    $("tableMeta").innerHTML = `共筛选出 <strong>${filtered.length}</strong> 笔（点击任意行编辑/删除，支持 5 秒撤销） · 净支出 ${fmtMoney(ft.expense, cur)} · 收入 ${fmtMoney(ft.income, cur)}${ft.transfers > 0 ? ` · 转账 ${fmtMoney(ft.transfers, cur)}` : ""}${extraReset}`;
    if ($("btnClearSpecialFilter")) {
      $("btnClearSpecialFilter").addEventListener("click", () => { state.filters.onlyUnnotedLarge = false; renderLedgerTab(txs); });
    }

    $("ledgerTbody").innerHTML = filtered.length
      ? filtered.slice(0, 500).map((t) => {
          const color = getCategoryColor(t.category);
          const tagsHtml = (t.tags || []).map((tg) => `<span class="tag-chip ${tg === "深夜消费" || tg === "大额" ? "warn" : "info"}">${esc(tg)}</span>`).join("");
          const feel = t.feeling || "";
          const amtPrefix = t.type === "income" ? "+" : t.type === "refund" ? "↺ " : t.type === "transfer" ? "⇄ " : "-";
          const amtColor = t.type === "income" ? "var(--sys-green)" : t.type === "refund" ? "var(--sys-teal)" : t.type === "transfer" ? "var(--label-secondary)" : "var(--label-primary)";
          const feelCell =
            t.type === "expense"
              ? `<button class="feeling-btn f-${esc(feel)}" data-cycle-feel="${esc(t.id)}" type="button">${FEELING_LABELS[feel] || FEELING_LABELS[""]}</button>`
              : t.type === "refund"
              ? `<span class="type-badge-refund">退款冲减</span>`
              : t.type === "transfer"
              ? `<span class="type-badge-transfer">账户互转</span>`
              : `<span style="color:var(--label-tertiary);font-size:12px">入账</span>`;
          const accText = t.type === "transfer" && t.toAccount ? `${t.account} → ${t.toAccount}` : t.account || "";

          return `
            <tr data-inspect-id="${esc(t.id)}">
              <td style="white-space:nowrap;font-family:var(--font-mono);font-size:12px">${esc(t.date)} <span style="color:var(--label-tertiary)">${esc(t.time || "")}</span></td>
              <td><span class="cat-badge"><i class="cat-dot" style="background:${color}"></i>${esc(t.category)}</span></td>
              <td><div class="tx-merchant">${esc(t.merchant)}</div>${t.note ? `<div class="tx-note">${esc(t.note)}</div>` : ""}</td>
              <td style="color:var(--label-secondary);font-size:12px">${esc(accText)}</td>
              <td>${tagsHtml || `<span style="color:var(--label-tertiary)">—</span>`}</td>
              <td>${feelCell}</td>
              <td class="num">
                <strong style="color:${amtColor}">${amtPrefix}${fmtMoney(t.amount, cur)}</strong>
                ${t.origCurrency && t.origCurrency !== state.displayCurrency ? `<span class="tx-wh">${t.origAmount} ${esc(t.origCurrency)}</span>` : ""}
                ${t.type === "expense" ? `<span class="tx-wh">${fmtWorkHours(t.amount)}</span>` : ""}
              </td>
              <td class="col-act">${sfIcon("chevron.right", 13)}</td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="8" class="empty-state">没有匹配的账单记录</td></tr>`;

    $("ledgerTbody").querySelectorAll("[data-cycle-feel]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const tx = state.transactions.find((x) => x.id === btn.getAttribute("data-cycle-feel"));
        if (!tx) return;
        tx.feeling = FEELINGS[(FEELINGS.indexOf(tx.feeling || "") + 1) % FEELINGS.length];
        await persistAll();
        renderAll();
      });
    });

    $("ledgerTbody").querySelectorAll("tr[data-inspect-id]").forEach((row) => {
      row.addEventListener("click", () => {
        const tx = state.transactions.find((x) => x.id === row.getAttribute("data-inspect-id"));
        if (tx) openTxDialog(tx);
      });
    });
  }

  function renderAll() {
    renderStorageChrome();
    renderPeriodSelect();
    refreshMerchantDatalist();
    const txs = getScopedTransactions();
    const daily = Analytics.computeDailySeries(txs, state.period);
    renderOverview(txs, daily);
    renderInsights(txs, daily);
    renderRadarTab(txs);
    renderReviewTab(txs, daily);
    renderLedgerTab(txs);
  }

  // ==================== QUICK-ADD (<10s) & INSPECTOR ====================
  function syncTxDialogFields() {
    const isTransfer = $("txType").value === "transfer";
    $("txToAccountField").classList.toggle("hidden", !isTransfer);
    $("txCategoryField").classList.toggle("hidden", isTransfer);
    $("txMerchantField").classList.toggle("hidden", isTransfer);
    $("txAccountLabel").textContent = isTransfer ? "转出账户" : "账户";
  }

  function updateLearnRuleHint() {
    const editId = $("txEditId").value.trim();
    const newCat = $("txCategory").value.trim();
    const merch = $("txMerchant").value.trim();
    const show = Boolean(editId && merch && newCat && state.editingOriginalCat && newCat !== state.editingOriginalCat && $("txType").value !== "transfer");
    $("learnRuleWrap").classList.toggle("hidden", !show);
    if (show) {
      $("learnRuleLabel").textContent = `记住规则：以后包含「${merch}」的账单自动归入「${newCat}」`;
    }
  }

  function openTxDialog(tx = null) {
    const dlg = $("txDialog");
    if (tx) {
      $("txDialogTitle").textContent = "交易详情检查器";
      $("txEditId").value = tx.id;
      state.editingOriginalCat = tx.category || "";
      $("txDate").value = tx.date || "";
      $("txTime").value = tx.time || "12:00";
      $("txType").value = tx.type || "expense";
      $("txCurrency").value = tx.origCurrency || "CNY";
      $("txAmount").value = tx.origAmount != null ? tx.origAmount : tx.amount;
      $("txCategory").value = tx.category || "";
      $("txAccount").value = tx.account || "";
      $("txToAccount").value = tx.toAccount || "";
      $("txMerchant").value = tx.merchant || "";
      $("txNote").value = tx.note || "";
      $("txFeeling").value = tx.feeling || "";
      $("txTags").value = (tx.tags || []).join(", ");
      $("btnDeleteTx").classList.remove("hidden");
    } else {
      // P1: Quick-Add (<10s) remembers last used category, account & currency!
      let last = { category: "餐饮", account: "微信", currency: state.displayCurrency || "CNY" };
      try { last = { ...last, ...(JSON.parse(localStorage.getItem(LAST_TX_KEY) || "{}")) }; } catch (_) {}
      $("txDialogTitle").textContent = "快速记一笔（金额回车直存）";
      $("txEditId").value = "";
      state.editingOriginalCat = "";
      $("txDate").value = new Date().toISOString().slice(0, 10);
      $("txTime").value = new Date().toTimeString().slice(0, 5);
      $("txType").value = "expense";
      $("txCurrency").value = last.currency;
      $("txAmount").value = "";
      $("txCategory").value = last.category;
      $("txAccount").value = last.account;
      $("txToAccount").value = "";
      $("txMerchant").value = "";
      $("txNote").value = "";
      $("txFeeling").value = "";
      $("txTags").value = "";
      $("btnDeleteTx").classList.add("hidden");
    }
    syncTxDialogFields();
    updateLearnRuleHint();
    dlg.showModal();
    setTimeout(() => {
      if (!tx) $("txAmount").focus();
    }, 20);
  }

  async function submitTxDialog() {
    const editId = $("txEditId").value.trim();
    const date = $("txDate").value;
    const time = $("txTime").value || "12:00";
    const type = $("txType").value;
    const origCurrency = $("txCurrency").value || "CNY";
    const origAmount = parseFloat($("txAmount").value);
    const account = $("txAccount").value.trim() || "微信";
    const toAccount = type === "transfer" ? ($("txToAccount").value.trim() || "其他账户") : "";
    const merchant = type === "transfer" ? `${account} → ${toAccount}` : ($("txMerchant").value.trim() || $("txCategory").value.trim() || "未命名商户");
    const category = type === "transfer" ? "转账" : ($("txCategory").value.trim() || "其他");
    const note = $("txNote").value.trim();
    const feeling = $("txFeeling").value;
    const tags = $("txTags").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);

    if (!date || !origAmount || isNaN(origAmount)) {
      showToast("请填写日期与有效金额");
      return;
    }

    const snap = cloneStateForUndo();
    const amount = Math.round(Math.abs(origAmount) * getFxRateToCny(origCurrency) * 100) / 100;
    if (origCurrency !== "CNY" && !tags.includes(origCurrency)) tags.push(origCurrency);

    if (editId) {
      const tx = state.transactions.find((x) => x.id === editId);
      if (tx) Object.assign(tx, { date, time, type, amount, origAmount: Math.abs(origAmount), origCurrency, category, account, toAccount, merchant, note, feeling, tags });

      // P1 AI Rule Learning: persist rule when user changed category
      if (!$("learnRuleWrap").classList.contains("hidden") && $("txLearnRule").checked && merchant) {
        const rules = (state.config.customRules || []).filter((r) => (r.keyword || "").toLowerCase() !== merchant.toLowerCase());
        rules.unshift({ keyword: merchant, category, createdAt: new Date().toISOString().slice(0, 10) });
        state.config.customRules = rules;
      }
    } else {
      try { localStorage.setItem(LAST_TX_KEY, JSON.stringify({ category, account, currency: origCurrency })); } catch (_) {}
      const id = Importer.hashId(`${date}|${time}|${type}|${amount.toFixed(2)}|${merchant}|${account}|${toAccount}|${Date.now()}`);
      const newTx = { id, date, time, type, amount, origAmount: Math.abs(origAmount), origCurrency, category, subcategory: "", merchant, account, toAccount, note, tags, feeling, linkedId: "", source: "manual" };
      if (state.storageEngine === "demo") {
        state.transactions = [newTx];
        state.reviews = [];
      } else {
        state.transactions.push(newTx);
      }
    }

    sortTransactionsChrono();
    await persistAll();
    $("txDialog").close();
    renderAll();
    showToast(editId ? "已更新交易记录" : `已记账：${merchant} ${fmtMoney(Math.abs(origAmount), CUR_SYMBOLS[origCurrency] || "")}`, () => restoreUndoSnapshot(snap));
  }

  // ==================== IMPORT & BACKUP ====================
  async function handleBillImport(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const replacingDemo = state.storageEngine === "demo";
    const existingIds = new Set(replacingDemo ? [] : state.transactions.map((t) => t.id));
    let totalAdded = [], totalDups = 0;

    for (const file of files) {
      try {
        const matrix = await Importer.extractRowsFromFile(file);
        const { imported, dupCount } = Importer.parseMatrix(matrix, {
          fileName: file.name,
          fxRates: state.config.fxRates,
          customRules: state.config.customRules,
          existingIds,
        });
        totalAdded.push(...imported);
        totalDups += dupCount;
      } catch (err) {
        showToast(err && err.message ? err.message : `解析 ${file.name} 失败`);
      }
    }

    if (!totalAdded.length && totalDups === 0) {
      showToast("未识别到有效账单行，请确认表格包含日期与金额列");
      return;
    }

    const snap = cloneStateForUndo();
    if (replacingDemo) {
      state.transactions = totalAdded;
      state.reviews = [];
    } else {
      state.transactions.push(...totalAdded);
    }
    sortTransactionsChrono();
    await persistAll();
    const months = getAllMonths();
    state.period = months.length ? months[months.length - 1] : "all";
    renderAll();
    showToast(`已导入 ${totalAdded.length} 笔账单${totalDups ? `（跳过 ${totalDups} 笔重复）` : ""}`, () => restoreUndoSnapshot(snap));
  }

  async function exportJsonBackup() {
    const payload = { version: "2.1.0", exportedAt: new Date().toISOString(), config: state.config, transactions: state.transactions, reviews: state.reviews };
    const res = await Storage.saveFileNativeOrDownload(`pulse-ledger-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    if (res !== "cancelled") showToast("完整 JSON 备份已保存");
  }

  async function importJsonBackup(file) {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.transactions)) throw new Error("Invalid backup");
      applyDataset(data, "indexeddb");
      await persistAll();
      renderAll();
      showToast(`已恢复 ${state.transactions.length} 笔账单与 ${state.reviews.length} 篇复盘`);
    } catch (_) {
      showToast("备份文件格式无效");
    }
  }

  async function exportStandardCsv() {
    const header = "日期,时间,类型,分类,商户,原金额,币种,折合CNY,账户,转入账户,标签,体感,备注";
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const typeCn = { expense: "支出", income: "收入", refund: "退款", transfer: "转账" };
    const rows = state.transactions.map((t) =>
      [t.date, t.time, typeCn[t.type] || t.type, t.category, t.merchant, t.origAmount ?? t.amount, t.origCurrency || "CNY", t.amount, t.account, t.toAccount || "", (t.tags || []).join("|"), t.feeling || "", t.note || ""].map(q).join(",")
    );
    const res = await Storage.saveFileNativeOrDownload(`pulse-ledger-${new Date().toISOString().slice(0, 10)}.csv`, "\uFEFF" + [header, ...rows].join("\n"), "text/csv;charset=utf-8");
    if (res !== "cancelled") showToast("已导出标准 UTF-8 CSV 账单");
  }

  async function exportBundleJs() {
    const payload = { version: "2.1.0", isDemo: false, generatedAt: new Date().toLocaleString("zh-CN"), config: state.config, transactions: state.transactions, reviews: state.reviews };
    const res = await Storage.saveFileNativeOrDownload("bundle.js", `// Exported locally by PulseLedger.\nwindow.__PULSE_LEDGER_DATA__ = ${JSON.stringify(payload)};\n`, "application/javascript;charset=utf-8");
    if (res !== "cancelled") showToast("已导出 bundle.js");
  }

  async function exportJsonl() {
    const res = await Storage.saveFileNativeOrDownload("ledger.jsonl", state.transactions.map((t) => JSON.stringify(t)).join("\n") + "\n", "application/x-ndjson;charset=utf-8");
    if (res !== "cancelled") showToast("已导出 ledger.jsonl");
  }

  function copyAiPrompt() {
    const txs = getScopedTransactions();
    const cur = getDisplaySymbol();
    const tot = Analytics.computeTotals(txs);
    const { list: cats } = Analytics.computeCategoryBreakdown(txs);
    const bio = Analytics.computeBioClock(txs);
    const latte = Analytics.computeLatteFactor(txs, convertFromCny(Rules.latteThresholdCny));
    const prompt = [
      `请作为我的私人财务复盘教练，根据以下【${state.period}】本地脱敏消费摘要，写一份深度复盘并给出 3 条下月可量化行动挑战：`,
      `- 总收入：${fmtMoney(tot.income, cur)}，净支出：${fmtMoney(tot.expense, cur)}（已冲减退款 ${fmtMoney(tot.refunds, cur)}），净结余：${fmtMoney(tot.net, cur)}`,
      `- Top 分类：${cats.slice(0, 6).map((c) => `${c.category} ${fmtMoney(c.amount, cur)}(${c.count}笔)`).join("、")}`,
      `- 深夜消费：${bio.lateNightCount} 笔共 ${fmtMoney(bio.lateNightAmt, cur)}；拿铁小额 (≤¥${Rules.latteThresholdCny})：${latte.count} 笔共 ${fmtMoney(latte.total, cur)}`,
    ].join("\n");
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(prompt).then(() => showToast("已复制脱敏 AI 复盘提示词"));
  }

  // ==================== SETTINGS & NAVIGATION ====================
  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll(".nav-item, .bottom-tab").forEach((b) => {
      const active = b.getAttribute("data-tab") === tabId;
      b.classList.toggle("active", active);
      if (b.hasAttribute("aria-selected")) b.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabId}`));
    const meta = TAB_META[tabId] || TAB_META.overview;
    $("pageTitle").textContent = meta.title;
    $("pageSubtitle").textContent = meta.sub;
    if (tabId === "ledger") renderLedgerTab(getScopedTransactions());
  }

  function openSettingsDialog(expandSection = null) {
    applyAppearance();
    $("cfgMonthlyBudget").value = state.config.monthlyBudget || 8000;
    $("cfgMonthlyIncome").value = state.config.monthlyIncome || 12000;
    $("cfgWorkHours").value = state.config.workHoursPerMonth || 176;
    $("cfgHourlyWage").value = Number(state.config.hourlyWage || 68.18).toFixed(2);

    // P0-3 Editable FX rates
    const fxKeys = ["EUR", "CHF", "GBP", "USD", "HKD", "JPY"];
    const fx = { ...DEFAULT_FX, ...(state.config.fxRates || {}) };
    $("fxRateGrid").innerHTML = fxKeys.map((k) => `
      <label class="field"><span>1 ${k} = ? CNY</span><input type="number" class="hig-input" data-fx-key="${k}" step="0.01" value="${fx[k] || 1}" /></label>
    `).join("");

    // Category budgets
    const catBudgets = state.config.categoryBudgets || {};
    const catKeys = Array.from(new Set([...Object.keys(catBudgets), "餐饮", "旅行", "居住", "购物", "交通", "娱乐", "订阅", "学习", "社交", "医疗"]));
    $("catBudgetGrid").innerHTML = catKeys.map((k) => `
      <label class="field"><span>${esc(k)}预算 (CNY)</span><input type="number" class="hig-input" data-cat-bud="${esc(k)}" step="100" value="${catBudgets[k] || 0}" /></label>
    `).join("");

    // P0-2 Account initial balances
    const accSet = new Set(Object.keys(state.config.accountInitialBalances || {}));
    state.transactions.forEach((t) => { if (t.account) accSet.add(t.account); if (t.toAccount) accSet.add(t.toAccount); });
    const accKeys = Array.from(accSet).sort();
    $("accountInitGrid").innerHTML = accKeys.length
      ? accKeys.map((acc) => `
          <label class="field"><span>${esc(acc)} 期初 (CNY)</span><input type="number" class="hig-input" data-acc-init="${esc(acc)}" step="100" value="${(state.config.accountInitialBalances || {})[acc] || 0}" /></label>
        `).join("")
      : `<div class="empty-state" style="grid-column:1/-1;padding:10px">导入或记录账单后将自动列出所有账户</div>`;

    if (expandSection === "accounts") {
      const det = $("accountInitGrid").closest("details");
      if (det) det.open = true;
    }
    $("settingsDialog").showModal();
  }

  function bindEvents() {
    document.querySelectorAll(".nav-item, .bottom-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")));
    });

    // Display Currency Switcher (P0-3)
    document.querySelectorAll("#currencySegmented .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.displayCurrency = btn.getAttribute("data-cur");
        document.querySelectorAll("#currencySegmented .seg-btn").forEach((b) => b.classList.toggle("active", b.getAttribute("data-cur") === state.displayCurrency));
        renderAll();
        showToast(`显示币种已切换为 ${state.displayCurrency} (${getDisplaySymbol()})`);
      });
    });

    $("periodSelect").addEventListener("change", (e) => { state.period = e.target.value; renderAll(); });

    $("btnThemeCycle").addEventListener("click", () => {
      const order = ["system", "light", "dark"];
      state.prefs.theme = order[(order.indexOf(state.prefs.theme) + 1) % order.length];
      savePrefs();
      renderAll();
      showToast({ system: "外观：跟随系统", light: "外观：浅色模式", dark: "外观：深色模式" }[state.prefs.theme]);
    });

    document.querySelectorAll("#appearanceSegmented .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => { state.prefs.theme = btn.getAttribute("data-theme-val"); savePrefs(); renderAll(); });
    });
    $("a11yReduceTransparency").addEventListener("change", (e) => { state.prefs.reduceTransparency = e.target.checked; savePrefs(); showToast(e.target.checked ? "已开启：降低透明度" : "已恢复半透明材质"); });
    $("a11yHighContrast").addEventListener("change", (e) => { state.prefs.highContrast = e.target.checked; savePrefs(); renderAll(); showToast(e.target.checked ? "已开启：增强对比度" : "已恢复标准对比度"); });

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (state.prefs.theme === "system") renderAll(); });
    }

    $("btnOpenSettings").addEventListener("click", () => openSettingsDialog());
    $("btnOpenSettingsSidebar").addEventListener("click", () => openSettingsDialog());
    $("btnAdjustWage").addEventListener("click", () => openSettingsDialog());
    $("btnEditAccountInit").addEventListener("click", () => openSettingsDialog("accounts"));

    const autoCalcWage = () => {
      const inc = parseFloat($("cfgMonthlyIncome").value) || 0;
      const hrs = parseFloat($("cfgWorkHours").value) || 176;
      if (inc > 0 && hrs > 0) $("cfgHourlyWage").value = (inc / hrs).toFixed(2);
    };
    $("cfgMonthlyIncome").addEventListener("input", autoCalcWage);
    $("cfgWorkHours").addEventListener("input", autoCalcWage);

    $("btnSaveSettings").addEventListener("click", async () => {
      state.config.monthlyBudget = parseFloat($("cfgMonthlyBudget").value) || 8000;
      state.config.monthlyIncome = parseFloat($("cfgMonthlyIncome").value) || 12000;
      state.config.workHoursPerMonth = parseFloat($("cfgWorkHours").value) || 176;
      state.config.hourlyWage = parseFloat($("cfgHourlyWage").value) || 68.18;

      const fx = { ...DEFAULT_FX };
      $("fxRateGrid").querySelectorAll("[data-fx-key]").forEach((inp) => {
        const val = parseFloat(inp.value);
        if (val > 0) fx[inp.getAttribute("data-fx-key")] = val;
      });
      state.config.fxRates = fx;

      // Recalculate CNY amounts of existing multi-currency transactions using updated FX rates!
      state.transactions.forEach((t) => {
        if (t.origCurrency && t.origAmount != null) {
          t.amount = Math.round(Number(t.origAmount) * (fx[t.origCurrency] || 1) * 100) / 100;
        }
      });

      const catBud = { ...(state.config.categoryBudgets || {}) };
      $("catBudgetGrid").querySelectorAll("[data-cat-bud]").forEach((inp) => {
        catBud[inp.getAttribute("data-cat-bud")] = Math.max(0, parseFloat(inp.value) || 0);
      });
      state.config.categoryBudgets = catBud;

      const accInit = {};
      $("accountInitGrid").querySelectorAll("[data-acc-init]").forEach((inp) => {
        const v = parseFloat(inp.value) || 0;
        if (v !== 0) accInit[inp.getAttribute("data-acc-init")] = v;
      });
      state.config.accountInitialBalances = accInit;

      await persistAll();
      $("settingsDialog").close();
      renderAll();
      showToast("偏好、汇率与预算已更新");
    });

    // Quick-Add & Inspector events
    $("btnQuickAddTop").addEventListener("click", () => openTxDialog(null));
    $("btnQuickAddTx").addEventListener("click", () => openTxDialog(null));
    $("txType").addEventListener("change", () => { syncTxDialogFields(); updateLearnRuleHint(); });
    $("txCategory").addEventListener("input", updateLearnRuleHint);
    $("txMerchant").addEventListener("input", () => {
      updateLearnRuleHint();
      // P1 Smart Prefill when adding a new transaction
      if (!$("txEditId").value.trim()) {
        const hit = Importer.suggestFromHistory(state.transactions, $("txMerchant").value);
        if (hit) {
          $("txCategory").value = hit.category;
          $("txAccount").value = hit.account;
          $("txCurrency").value = hit.origCurrency;
          if (!$("txAmount").value) $("txAmount").value = hit.origAmount;
        }
      }
    });
    // Press Enter inside amount / merchant / note -> instant save (<10s Quick-Add!)
    ["txAmount", "txMerchant", "txNote"].forEach((id) => {
      $(id).addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); submitTxDialog(); }
      });
    });
    $("btnSubmitTx").addEventListener("click", submitTxDialog);

    // P1: Instant Delete with 5s Undo (no annoying confirmation modal!)
    $("btnDeleteTx").addEventListener("click", async () => {
      const editId = $("txEditId").value.trim();
      if (!editId) return;
      const snap = cloneStateForUndo();
      state.transactions = state.transactions.filter((x) => x.id !== editId);
      await persistAll();
      $("txDialog").close();
      renderAll();
      showToast("已删除该笔记录", () => restoreUndoSnapshot(snap));
    });

    // Import & Dropzone
    $("btnQuickImport").addEventListener("click", () => { switchTab("ledger"); $("csvFileInput").click(); });
    $("btnPickCsv").addEventListener("click", () => $("csvFileInput").click());
    $("csvFileInput").addEventListener("change", (e) => { handleBillImport(e.target.files); e.target.value = ""; });
    const dz = $("csvDropzone");
    ["dragenter", "dragover"].forEach((evt) => dz.addEventListener(evt, (e) => { e.preventDefault(); dz.classList.add("dragover"); }));
    ["dragleave", "drop"].forEach((evt) => dz.addEventListener(evt, (e) => { e.preventDefault(); dz.classList.remove("dragover"); }));
    dz.addEventListener("drop", (e) => handleBillImport(e.dataTransfer.files));

    // Recurring Bill Dialog (P1)
    $("btnAddRecurring").addEventListener("click", () => {
      $("recName").value = "";
      $("recAmount").value = "";
      $("recDay").value = "1";
      $("recurringDialog").showModal();
    });
    $("btnSubmitRecurring").addEventListener("click", async () => {
      const name = $("recName").value.trim();
      const origAmount = parseFloat($("recAmount").value);
      if (!name || !origAmount) { showToast("请填写项目名称和金额"); return; }
      state.config.recurringTemplates = [
        ...(state.config.recurringTemplates || []),
        {
          id: "tpl_" + Date.now(),
          name,
          type: $("recType").value,
          dayOfMonth: Math.max(1, Math.min(28, parseInt($("recDay").value, 10) || 1)),
          origAmount: Math.abs(origAmount),
          origCurrency: $("recCurrency").value || "CNY",
          category: $("recCategory").value.trim() || "居住",
          account: $("recAccount").value.trim() || "默认账户",
        },
      ];
      await persistAll();
      $("recurringDialog").close();
      renderAll();
      showToast(`已添加周期账单「${name}」`);
    });

    // Review Dialog
    $("btnNewReview").addEventListener("click", () => {
      $("revPeriod").value = /^\d{4}-\d{2}$/.test(state.period) ? state.period : new Date().toISOString().slice(0, 7);
      $("revTitle").value = ""; $("revSummary").value = ""; $("revActions").value = "";
      $("reviewDialog").showModal();
    });
    $("btnSubmitReview").addEventListener("click", async () => {
      const period = $("revPeriod").value.trim();
      const title = $("revTitle").value.trim();
      const summary = $("revSummary").value.trim();
      if (!period || !title || !summary) { showToast("请填写周期、标题与总结"); return; }
      const actions = $("revActions").value.split("\n").map((s) => s.trim()).filter(Boolean).map((text, idx) => ({ id: `${period}_u${idx + 1}`, text, done: false }));
      state.reviews = state.reviews.filter((r) => r.period !== period);
      state.reviews.unshift({ id: `rev_${period}`, period, title, author: "个人复盘", createdAt: new Date().toISOString().slice(0, 16).replace("T", " "), score: parseInt($("revScore").value, 10) || 82, summary, highlights: [], warnings: [], actions });
      await persistAll();
      $("reviewDialog").close();
      renderAll();
      showToast("复盘已保存");
    });

    // Goal Dialog
    $("btnAddGoal").addEventListener("click", () => { $("goalName").value = ""; $("goalTarget").value = ""; $("goalSaved").value = "0"; $("goalDialog").showModal(); });
    $("btnSubmitGoal").addEventListener("click", async () => {
      const name = $("goalName").value.trim();
      const target = parseFloat($("goalTarget").value);
      const saved = parseFloat($("goalSaved").value) || 0;
      if (!name || !target) { showToast("请填写目标名称和目标金额"); return; }
      const colors = ["var(--sys-green)", "var(--sys-blue)", "var(--sys-purple)", "var(--sys-teal)"];
      state.config.goals = [...(state.config.goals || []), { id: "g_" + Date.now(), name, target, saved, color: colors[(state.config.goals || []).length % colors.length] }];
      await persistAll();
      $("goalDialog").close();
      renderGoalsPanel();
      showToast("已添加储蓄目标");
    });

    // Ledger Filters
    $("searchInput").addEventListener("input", (e) => { state.filters.search = e.target.value; renderLedgerTab(getScopedTransactions()); });
    document.querySelectorAll("#typeSegmented .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => { state.filters.type = btn.getAttribute("data-type"); state.filters.onlyUnnotedLarge = false; renderLedgerTab(getScopedTransactions()); });
    });
    $("filterCategory").addEventListener("change", (e) => { state.filters.category = e.target.value; state.filters.onlyUnnotedLarge = false; renderLedgerTab(getScopedTransactions()); });
    $("filterFeeling").addEventListener("change", (e) => { state.filters.feeling = e.target.value; renderLedgerTab(getScopedTransactions()); });
    $("sortOrder").addEventListener("change", (e) => { state.filters.sort = e.target.value; renderLedgerTab(getScopedTransactions()); });

    // Exports & Reset
    $("btnExportJsonBackup").addEventListener("click", exportJsonBackup);
    $("btnImportJsonBackup").addEventListener("click", () => $("jsonBackupInput").click());
    $("jsonBackupInput").addEventListener("change", (e) => { importJsonBackup(e.target.files[0]); e.target.value = ""; });
    $("btnExportCsv").addEventListener("click", exportStandardCsv);
    $("btnExportBundle").addEventListener("click", exportBundleJs);
    $("btnExportJsonl").addEventListener("click", exportJsonl);
    $("btnCopyAiPrompt").addEventListener("click", copyAiPrompt);
    $("btnClearLocalCache").addEventListener("click", async () => {
      await Storage.idbClear();
      await loadInitialData();
      renderAll();
      showToast("已重置浏览器 IndexedDB 缓存");
    });

    // Keyboard shortcuts: / search, n quick-add, 1-5 tabs
    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || document.querySelector("dialog[open]")) return;
      if (e.key === "/") { e.preventDefault(); switchTab("ledger"); setTimeout(() => $("searchInput").focus(), 30); }
      else if (e.key.toLowerCase() === "n") { e.preventDefault(); openTxDialog(null); }
      else if (["1", "2", "3", "4", "5"].includes(e.key)) { switchTab(["overview", "insights", "radar", "review", "ledger"][Number(e.key) - 1]); }
    });
  }

  (async function boot() {
    hydrateStaticIcons();
    loadPrefs();
    await loadInitialData();
    bindEvents();
    renderAll();
  })();
})();
