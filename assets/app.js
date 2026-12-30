/**
 * PulseLedger App — Apple HIG + Relaxed Local Storage (IndexedDB + Optional Server Sync)
 * Features:
 * - Seamless IndexedDB persistence (auto-saves every import, edit, delete, goal, review, and preference)
 * - Automatic sync with optional `ledger_cli.py serve` local server or CLI-built `data/bundle.js`
 * - Native <dialog> sheets: Settings & Accessibility, Transaction Inspector/Editor, Review, Savings Goal
 * - Apple HIG Appearance (System/Light/Dark), Reduce Transparency & Increase Contrast support
 * - Interactive What-If Savings Simulator & Activity-Ring Savings Goals
 */
(function () {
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
  const Storage = window.PulseStorage;
  const sfIcon = window.sfIcon;

  const PREF_KEY = "pulse_ledger_hig_prefs_v2";
  const FEELINGS = ["", "超值", "刚需", "一般", "后悔"];
  const FEELING_LABELS = {
    "": "+ 标记",
    超值: "超值",
    刚需: "刚需",
    一般: "一般",
    后悔: "后悔",
  };

  const TAB_META = {
    overview: { title: "财务总览", sub: "收支结构、预算消耗速度与核心指标" },
    insights: { title: "深度洞察", sub: "资金流向、消费生物钟、生命工时与互动财务沙盘" },
    radar: { title: "刺客与情绪雷达", sub: "自动续费订阅、拿铁因子与消费情绪 ROI" },
    review: { title: "建议与复盘", sub: "五维财务体检、本地实时诊断与 AI 行动追踪" },
    ledger: { title: "账本明细与存储", sub: "CSV 自动导入、交易检查器与多格式备份" },
  };

  const DEFAULT_GOALS = [
    { id: "g_emergency", name: "应急备用金", target: 30000, saved: 8000, color: "var(--sys-green)" },
    { id: "g_travel", name: "年度旅行基金", target: 12000, saved: 2500, color: "var(--sys-blue)" },
  ];

  const DEFAULT_FX = { CNY: 1, RMB: 1, EUR: 7.8, CHF: 8.3, GBP: 9.2, USD: 7.25, HKD: 0.93, JPY: 0.048 };
  const CUR_SYMBOLS = { CNY: "¥", EUR: "€", GBP: "£", USD: "$", CHF: "CHF " };

  const state = {
    storageEngine: "demo", // "server" | "indexeddb" | "local_file" | "demo"
    period: "all",
    displayCurrency: "CNY",
    activeTab: "overview",
    prefs: {
      theme: "system", // "system" | "light" | "dark"
      reduceTransparency: false,
      highContrast: false,
    },
    whatIf: {
      latteCutPct: 40,
      lateNightCutPct: 60,
      subTrimMonthly: 25,
    },
    config: {
      currency: "¥",
      baseCurrency: "CNY",
      fxRates: DEFAULT_FX,
      monthlyBudget: 8000,
      monthlyIncome: 12000,
      workHoursPerMonth: 176,
      hourlyWage: 68.18,
      categoryBudgets: {
        餐饮: 2000, 旅行: 2500, 居住: 2500, 购物: 1200,
        交通: 400, 娱乐: 500, 订阅: 200, 学习: 600, 社交: 800, 医疗: 300,
      },
      goals: DEFAULT_GOALS,
    },
    transactions: [],
    reviews: [],
    filters: {
      search: "",
      type: "all",
      category: "all",
      feeling: "all",
      sort: "date_desc",
    },
  };

  const $ = (id) => document.getElementById(id);
  const tooltipEl = $("chartTooltip");
  const toastEl = $("toast");
  let toastTimer = null;

  function hydrateStaticIcons() {
    document.querySelectorAll("[data-sf]").forEach((el) => {
      const name = el.getAttribute("data-sf");
      const size = Number(el.getAttribute("data-size")) || 16;
      el.innerHTML = sfIcon(name, size);
    });
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 2600);
  }

  function showTip(x, y, html) {
    tooltipEl.innerHTML = html;
    tooltipEl.classList.remove("hidden");
    const pad = 14;
    const rect = tooltipEl.getBoundingClientRect();
    let left = x + pad;
    let top = y + pad;
    if (left + rect.width > window.innerWidth - 10) left = x - rect.width - pad;
    if (top + rect.height > window.innerHeight - 10) top = y - rect.height - pad;
    tooltipEl.style.left = Math.max(8, left) + "px";
    tooltipEl.style.top = Math.max(8, top) + "px";
  }

  function hideTip() {
    tooltipEl.classList.add("hidden");
  }

  // ==================== APPEARANCE & ACCESSIBILITY ====================
  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREF_KEY);
      if (raw) {
        state.prefs = { ...state.prefs, ...JSON.parse(raw) };
      } else {
        // Initialize from OS media queries when no manual override exists
        if (window.matchMedia && window.matchMedia("(prefers-reduced-transparency: reduce)").matches) {
          state.prefs.reduceTransparency = true;
        }
        if (window.matchMedia && window.matchMedia("(prefers-contrast: more)").matches) {
          state.prefs.highContrast = true;
        }
      }
    } catch (_) {}
    applyAppearance();
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(state.prefs));
    } catch (_) {}
    applyAppearance();
  }

  function applyAppearance() {
    const root = document.documentElement;
    root.setAttribute("data-theme", state.prefs.theme || "system");
    root.setAttribute("data-reduce-transparency", String(Boolean(state.prefs.reduceTransparency)));
    root.setAttribute("data-high-contrast", String(Boolean(state.prefs.highContrast)));

    const iconName =
      state.prefs.theme === "dark"
        ? "moon.stars"
        : state.prefs.theme === "light"
        ? "sun.max"
        : "circle.lefthalf.filled";
    const slot = $("themeIconSlot");
    if (slot) slot.innerHTML = sfIcon(iconName, 16);

    // Sync segmented buttons inside Settings dialog
    document.querySelectorAll("#appearanceSegmented .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-theme-val") === state.prefs.theme);
    });
    const rt = $("a11yReduceTransparency");
    const hc = $("a11yHighContrast");
    if (rt) rt.checked = Boolean(state.prefs.reduceTransparency);
    if (hc) hc.checked = Boolean(state.prefs.highContrast);
  }

  // ==================== DATA LOADING & PERSISTENCE (RELAXED LOCAL STORAGE) ====================
  async function loadInitialData() {
    const fileData = window.__PULSE_LEDGER_DATA__;
    const demoData = window.__PULSE_LEDGER_DEMO__;

    // 1. Check optional live localhost sync server (`python3 scripts/ledger_cli.py serve`)
    const serverData = await Storage.tryFetchLocalServer();
    if (serverData && serverData.transactions.length > 0) {
      applyDataset(serverData, "server");
      return;
    }

    // 2. Check IndexedDB workspace (primary browser-native high-capacity store)
    const idbData = await Storage.idbGet();
    if (idbData && Array.isArray(idbData.transactions) && idbData.transactions.length > 0) {
      // If user also ran AI CLI more recently than IDB, merge new file records cleanly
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

    // 3. Fall back to local CLI bundle.js, then built-in demo dataset
    if (fileData && Array.isArray(fileData.transactions) && fileData.transactions.length > 0) {
      applyDataset(fileData, "local_file");
    } else if (demoData && Array.isArray(demoData.transactions)) {
      applyDataset(demoData, "demo");
    }
  }

  function mergeDatasets(existing, incoming) {
    const txMap = new Map((existing.transactions || []).map((t) => [t.id, t]));
    (incoming.transactions || []).forEach((t) => {
      if (!txMap.has(t.id)) txMap.set(t.id, t);
    });
    const revMap = new Map((existing.reviews || []).map((r) => [r.period, r]));
    (incoming.reviews || []).forEach((r) => {
      if (!revMap.has(r.period)) revMap.set(r.period, r);
    });
    return {
      config: { ...(incoming.config || {}), ...(existing.config || {}) },
      transactions: Array.from(txMap.values()),
      reviews: Array.from(revMap.values()),
    };
  }

  function applyDataset(data, engine) {
    state.storageEngine = engine;
    state.config = {
      ...state.config,
      ...(data.config || {}),
      categoryBudgets: {
        ...state.config.categoryBudgets,
        ...((data.config && data.config.categoryBudgets) || {}),
      },
      goals: (data.config && Array.isArray(data.config.goals) && data.config.goals.length)
        ? data.config.goals
        : DEFAULT_GOALS,
    };
    state.transactions = (data.transactions || []).map((t) => ({ ...t, tags: [...(t.tags || [])] }));
    state.reviews = (data.reviews || []).map((r) => ({
      ...r,
      actions: (r.actions || []).map((a) => ({ ...a })),
    }));
    sortTransactionsChrono();
    const months = getAllMonths();
    state.period = months.length > 0 ? months[months.length - 1] : "all";
  }

  async function persistAll() {
    const snapshot = {
      version: "2.0.0",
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
    state.transactions.sort((a, b) =>
      `${a.date} ${a.time} ${a.id}`.localeCompare(`${b.date} ${b.time} ${b.id}`)
    );
  }

  function getAllMonths() {
    const set = new Set();
    state.transactions.forEach((t) => {
      if (t.date && t.date.length >= 7) set.add(t.date.slice(0, 7));
    });
    return Array.from(set).sort();
  }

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
    // Convert each transaction cleanly into current displayCurrency using origAmount/origCurrency when present
    let amt;
    if (t.origCurrency && t.origAmount != null) {
      if (t.origCurrency === state.displayCurrency) {
        amt = Number(t.origAmount);
      } else {
        const cny = Number(t.origAmount) * getFxRateToCny(t.origCurrency);
        amt = state.displayCurrency === "CNY" ? cny : cny / getFxRateToCny(state.displayCurrency);
      }
      amt = Math.round(amt * 100) / 100;
    } else {
      amt = convertFromCny(t.amount);
    }
    return { ...t, amount: amt };
  }

  function getAllDisplayTransactions() {
    return state.transactions.map(getDisplayTx);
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
    return convertFromCny(cnyHourly);
  }

  function fmtWorkHours(amount) {
    const hrs = (Number(amount) || 0) / getHourlyWage();
    if (hrs < 1) return `${Math.round(hrs * 60)} 分钟`;
    if (hrs >= 24) return `${hrs.toFixed(1)}h (${(hrs / 8).toFixed(1)}工作日)`;
    return `${hrs.toFixed(1)} 小时`;
  }

  // ==================== ANALYTICS ====================
  function computeMonthlySeries() {
    const map = new Map();
    getAllDisplayTransactions().forEach((t) => {
      const m = (t.date || "").slice(0, 7);
      if (!m) return;
      if (!map.has(m)) map.set(m, { month: m, income: 0, expense: 0, net: 0 });
      const row = map.get(m);
      if (t.type === "income") row.income += t.amount;
      else row.expense += t.amount;
      row.net = row.income - row.expense;
    });
    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
  }

  function computeCategoryBreakdown(txs) {
    const map = new Map();
    let total = 0;
    txs.forEach((t) => {
      if (t.type !== "expense") return;
      total += t.amount;
      if (!map.has(t.category)) map.set(t.category, { category: t.category, amount: 0, count: 0 });
      const row = map.get(t.category);
      row.amount += t.amount;
      row.count += 1;
    });
    const list = Array.from(map.values()).sort((a, b) => b.amount - a.amount);
    return { list, total };
  }

  function computeDailySeries(txs) {
    if (!txs.length) return [];
    const byDate = new Map();
    txs.forEach((t) => {
      if (t.type !== "expense") return;
      if (!byDate.has(t.date)) byDate.set(t.date, { amount: 0, count: 0 });
      const row = byDate.get(t.date);
      row.amount += t.amount;
      row.count += 1;
    });

    const dates = txs.map((t) => t.date).filter(Boolean).sort();
    let startStr = dates[0];
    let endStr = dates[dates.length - 1];
    if (/^\d{4}-\d{2}$/.test(state.period)) {
      const [y, m] = state.period.split("-").map(Number);
      startStr = `${state.period}-01`;
      const lastDay = new Date(y, m, 0).getDate();
      const maxTxDay = Number(endStr.slice(8, 10)) || lastDay;
      endStr = `${state.period}-${String(Math.min(lastDay, maxTxDay)).padStart(2, "0")}`;
    }

    const out = [];
    const curD = new Date(startStr + "T00:00:00");
    const endD = new Date(endStr + "T00:00:00");
    let guard = 0;
    while (curD <= endD && guard++ < 400) {
      const ds = `${curD.getFullYear()}-${String(curD.getMonth() + 1).padStart(2, "0")}-${String(curD.getDate()).padStart(2, "0")}`;
      const hit = byDate.get(ds) || { amount: 0, count: 0 };
      out.push({ date: ds, amount: hit.amount, count: hit.count, ma7: 0 });
      curD.setDate(curD.getDate() + 1);
    }
    out.forEach((d, idx) => {
      const slice = out.slice(Math.max(0, idx - 6), idx + 1);
      d.ma7 = slice.reduce((s, x) => s + x.amount, 0) / slice.length;
    });
    return out;
  }

  function computeNoSpendStats(daily) {
    let totalZero = 0, streak = 0, maxStreak = 0;
    daily.forEach((d) => {
      if (d.amount === 0) {
        totalZero++;
        streak++;
        if (streak > maxStreak) maxStreak = streak;
      } else {
        streak = 0;
      }
    });
    return { totalZero, maxStreak, totalDays: daily.length };
  }

  function computeBioClock(txs) {
    const dayLabels = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    const slotLabels = ["凌晨 0-5", "早晨 6-9", "午间 10-13", "下午 14-17", "傍晚 18-20", "晚间 21-22", "深夜 23+"];
    const matrix = Array.from({ length: 7 }, () =>
      Array.from({ length: 7 }, () => ({ amount: 0, count: 0 }))
    );

    let lateNightAmt = 0, lateNightCount = 0;
    let weekendAmt = 0, weekdayAmt = 0;

    txs.forEach((t) => {
      if (t.type !== "expense" || !t.date) return;
      const dt = new Date(t.date + "T00:00:00");
      if (isNaN(dt)) return;
      const dow = (dt.getDay() + 6) % 7;
      const hr = parseInt((t.time || "12:00").split(":")[0], 10);
      let slot = 2;
      if (hr < 6) slot = 0;
      else if (hr < 10) slot = 1;
      else if (hr < 14) slot = 2;
      else if (hr < 18) slot = 3;
      else if (hr < 21) slot = 4;
      else if (hr < 23) slot = 5;
      else slot = 6;

      matrix[dow][slot].amount += t.amount;
      matrix[dow][slot].count += 1;

      if (hr >= 22 || hr < 5) {
        lateNightAmt += t.amount;
        lateNightCount++;
      }
      if (dow >= 5) weekendAmt += t.amount;
      else weekdayAmt += t.amount;
    });

    let peak = { r: 0, c: 0, amount: 0 };
    matrix.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (cell.amount > peak.amount) peak = { r, c, amount: cell.amount };
      })
    );

    return { matrix, dayLabels, slotLabels, peak, lateNightAmt, lateNightCount, weekendAmt, weekdayAmt };
  }

  function detectSubscriptions(allTxs) {
    const byMerchant = new Map();
    allTxs.forEach((t) => {
      if (t.type !== "expense") return;
      const key = (t.merchant || "").trim();
      if (!key) return;
      if (!byMerchant.has(key)) byMerchant.set(key, []);
      byMerchant.get(key).push(t);
    });

    const subs = [];
    byMerchant.forEach((list, merchant) => {
      const months = new Set(list.map((t) => t.date.slice(0, 7)));
      const isSubCat = list.some((t) => t.category === "订阅" || (t.tags || []).includes("固定订阅"));
      const amounts = list.map((t) => t.amount);
      const avg = amounts.reduce((s, a) => s + a, 0) / amounts.length;
      const maxDiff = Math.max(...amounts.map((a) => Math.abs(a - avg)));
      const consistentAmount = maxDiff <= Math.max(5, avg * 0.12);

      if (isSubCat || (months.size >= 2 && consistentAmount && list.length <= months.size * 2)) {
        const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
        const last = sorted[sorted.length - 1];
        const nextDt = new Date(last.date + "T00:00:00");
        nextDt.setDate(nextDt.getDate() + 30);
        const nextDate = `${nextDt.getFullYear()}-${String(nextDt.getMonth() + 1).padStart(2, "0")}-${String(nextDt.getDate()).padStart(2, "0")}`;

        subs.push({
          merchant,
          category: last.category,
          monthlyCost: avg,
          annualCost: avg * 12,
          count: list.length,
          distinctMonths: months.size,
          lastDate: last.date,
          nextDate,
          account: last.account,
        });
      }
    });

    subs.sort((a, b) => b.annualCost - a.annualCost);
    return subs;
  }

  function computeLatteFactor(txs) {
    const latteKws = ["咖啡", "奶茶", "瑞幸", "星巴克", "茶姬", "喜茶", "奈雪", "蜜雪", "库迪", "便利店", "罗森", "全家", "零食", "饮料", "甜品", "烘焙", "外卖"];
    const hits = txs.filter((t) => {
      if (t.type !== "expense") return false;
      if (t.amount > 55) return false;
      if ((t.tags || []).includes("拿铁因子")) return true;
      const blob = `${t.merchant} ${t.note}`;
      return latteKws.some((k) => blob.includes(k));
    });

    const total = hits.reduce((s, t) => s + t.amount, 0);
    const monthsSpan = Math.max(1, new Set(txs.map((t) => t.date.slice(0, 7))).size);
    const monthlyAvg = total / monthsSpan;
    const annual = monthlyAvg * 12;
    const r = 0.04 / 12;
    const fv5y = monthlyAvg * ((Math.pow(1 + r, 60) - 1) / r);

    const byMerchant = new Map();
    hits.forEach((t) => {
      if (!byMerchant.has(t.merchant)) byMerchant.set(t.merchant, { merchant: t.merchant, count: 0, total: 0 });
      const row = byMerchant.get(t.merchant);
      row.count++;
      row.total += t.amount;
    });
    const topMerchants = Array.from(byMerchant.values()).sort((a, b) => b.total - a.total).slice(0, 5);

    return { count: hits.length, total, monthlyAvg, annual, fv5y, topMerchants };
  }

  function computeHealthMetrics(txs, daily, subs) {
    const income = txs.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
    const expense = txs.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
    const monthsCount = Math.max(1, new Set(txs.map((t) => t.date.slice(0, 7))).size);
    const budgetTotal = convertFromCny((Number(state.config.monthlyBudget) || 8000) * monthsCount);

    const savingsRate = income > 0 ? (income - expense) / income : 0;
    const savingsScore = Math.round(Math.max(10, Math.min(100, savingsRate * 165 + 20)));

    const budgetRatio = budgetTotal > 0 ? expense / budgetTotal : 1;
    const budgetScore = Math.round(
      budgetRatio <= 0.85 ? 95 : budgetRatio <= 1 ? 82 : Math.max(15, 82 - (budgetRatio - 1) * 120)
    );

    const noSpend = computeNoSpendStats(daily);
    const zeroRatio = noSpend.totalDays > 0 ? noSpend.totalZero / noSpend.totalDays : 0;
    const disciplineScore = Math.round(Math.max(20, Math.min(100, zeroRatio * 220 + 25)));

    const subMonthly = subs.reduce((s, x) => s + x.monthlyCost, 0);
    const fixedRatio = income > 0 ? (subMonthly * monthsCount) / income : 0.05;
    const fixedScore = Math.round(Math.max(25, Math.min(98, 100 - fixedRatio * 450)));

    const expDays = daily.map((d) => d.amount);
    const mean = expDays.reduce((s, v) => s + v, 0) / Math.max(1, expDays.length);
    const variance = expDays.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / Math.max(1, expDays.length);
    const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
    const stabilityScore = Math.round(Math.max(25, Math.min(96, 100 - cv * 22)));

    const axes = [
      { label: "储蓄力", score: savingsScore, desc: `当前储蓄率 ${(savingsRate * 100).toFixed(1)}%` },
      { label: "预算纪律", score: budgetScore, desc: `已用预算 ${(budgetRatio * 100).toFixed(1)}%` },
      { label: "自律度", score: disciplineScore, desc: `零消费日 ${noSpend.totalZero}/${noSpend.totalDays} 天` },
      { label: "订阅可控", score: fixedScore, desc: `侦测到 ${subs.length} 项周期支出` },
      { label: "平稳度", score: stabilityScore, desc: `日消费波动系数 ${cv.toFixed(2)}` },
    ];
    const overall = Math.round(axes.reduce((s, a) => s + a.score, 0) / axes.length);
    return { overall, axes, savingsRate, budgetRatio, noSpend };
  }

  // ==================== RENDERING ====================
  function renderStorageChrome() {
    $("navTxCount").textContent = String(state.transactions.length);
    const dot = $("storageDot");
    const lbl = $("storageLabel");
    const sub = $("storageSub");
    const banner = $("statusBanner");

    if (state.storageEngine === "demo") {
      dot.className = "storage-dot demo";
      lbl.textContent = "演示账本模式";
      sub.textContent = "拖入 CSV 即自动切为私人账本";
      banner.className = "aux-banner demo";
      banner.innerHTML = `
        <div><strong>当前为内置演示账本</strong>：拖入你的手机 <code>.xlsx</code> 或 <code>.csv</code> 账单（支持微信/支付宝/鲨鱼/钱迹）即可自动导入并持久化至本机。</div>
        <button class="hig-btn hig-btn-primary hig-btn-sm" id="btnBannerImport" type="button">立即导入账单</button>
      `;
      banner.classList.remove("hidden");
      $("btnBannerImport").addEventListener("click", () => switchTab("ledger"));
    } else if (state.storageEngine === "server") {
      dot.className = "storage-dot server";
      lbl.textContent = "本地服务实时同步";
      sub.textContent = "修改直写 data/ 目录 · 零外网上传";
      banner.classList.add("hidden");
    } else if (state.storageEngine === "indexeddb") {
      dot.className = "storage-dot";
      lbl.textContent = "IndexedDB 自动保存";
      sub.textContent = "大容量本机持久库 · 支持随时备份";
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
      ...months
        .slice()
        .reverse()
        .map((m) => `<option value="${m}">${m}</option>`),
    ];
    sel.innerHTML = opts.join("");
    if (Array.from(sel.options).some((o) => o.value === state.period)) {
      sel.value = state.period;
    } else {
      state.period = "all";
      sel.value = "all";
    }
  }

  function renderOverview(txs, daily) {
    const cur = getDisplaySymbol();
    const income = txs.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
    const expense = txs.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
    const net = income - expense;
    const savingsRate = income > 0 ? (net / income) * 100 : 0;

    const prevTxs = getPrevMonthTransactions();
    const prevExp = prevTxs.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
    let expDeltaHtml = "";
    if (prevExp > 0) {
      const pct = ((expense - prevExp) / prevExp) * 100;
      const cls = pct <= 0 ? "delta-good" : "delta-bad";
      expDeltaHtml = `<span class="delta-pill ${cls}">${pct > 0 ? "+" : ""}${pct.toFixed(1)}% 环比</span>`;
    }

    const activeDays = Math.max(1, daily.length);
    const avgDaily = expense / activeDays;
    const noSpend = computeNoSpendStats(daily);
    const maxTx = txs.filter((t) => t.type === "expense").sort((a, b) => b.amount - a.amount)[0];

    $("kpiGrid").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>本期总支出</span>${expDeltaHtml}</div>
        <div class="kpi-val expense">${fmtMoney(expense, cur)}</div>
        <div class="kpi-sub">${sfIcon("clock", 13)} 相当于工作 <strong>${fmtWorkHours(expense)}</strong></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>本期总收入</span></div>
        <div class="kpi-val income">${fmtMoney(income, cur)}</div>
        <div class="kpi-sub">共 ${txs.filter((t) => t.type === "income").length} 笔入账</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>净结余</span><span class="delta-pill ${savingsRate >= 30 ? "delta-good" : savingsRate >= 15 ? "delta-neutral" : "delta-bad"}">储蓄率 ${savingsRate.toFixed(1)}%</span></div>
        <div class="kpi-val ${net >= 0 ? "accent" : "expense"}">${net >= 0 ? "+" : "-"}${fmtMoney(Math.abs(net), cur)}</div>
        <div class="kpi-sub">${savingsRate >= 35 ? "储蓄节奏优秀" : savingsRate >= 15 ? "稳步积累中" : "结余偏低，建议复盘"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>日均支出</span></div>
        <div class="kpi-val">${fmtMoney(avgDaily, cur)}</div>
        <div class="kpi-sub">最大单笔：${maxTx ? `${esc(maxTx.merchant)} (${fmtMoney(maxTx.amount, cur)})` : "—"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>零消费自律日</span></div>
        <div class="kpi-val income">${noSpend.totalZero} 天</div>
        <div class="kpi-sub">占比 ${noSpend.totalDays > 0 ? Math.round((noSpend.totalZero / noSpend.totalDays) * 100) : 0}% · 最长连击 ${noSpend.maxStreak} 天</div>
      </div>
    `;

    // Burn-Rate Forecast Strip
    const monthsCount = Math.max(1, new Set(txs.map((t) => t.date.slice(0, 7))).size);
    const budget = convertFromCny((Number(state.config.monthlyBudget) || 8000) * monthsCount);
    const usedPct = budget > 0 ? (expense / budget) * 100 : 0;

    let timePct = 100, forecastText = "", safeDailyText = "";
    if (/^\d{4}-\d{2}$/.test(state.period)) {
      const [y, m] = state.period.split("-").map(Number);
      const daysInMonth = new Date(y, m, 0).getDate();
      const latestDay = daily.length > 0 ? Number(daily[daily.length - 1].date.slice(8, 10)) : daysInMonth;
      timePct = Math.min(100, (latestDay / daysInMonth) * 100);
      const projected = (expense / Math.max(1, latestDay)) * daysInMonth;
      const remainDays = Math.max(0, daysInMonth - latestDay);
      const remainBudget = Math.max(0, budget - expense);
      forecastText = `按当前速度月底预计 <strong>${fmtMoney(projected, cur)}</strong>`;
      safeDailyText = remainDays > 0
        ? `剩余 ${remainDays} 天安全日限额 <strong>${fmtMoney(remainBudget / remainDays, cur)}/天</strong>`
        : `本月已收官，预算${expense <= budget ? "节余" : "超支"} <strong>${fmtMoney(Math.abs(budget - expense), cur)}</strong>`;
    } else {
      forecastText = `周期总预算 <strong>${fmtMoney(budget, cur)}</strong>`;
      safeDailyText = `当前消耗 <strong>${usedPct.toFixed(1)}%</strong>`;
    }

    const barCls = usedPct > 100 ? "danger" : usedPct > timePct + 12 ? "warn" : "";
    const lblAlign = timePct > 85 ? "align-right" : timePct < 15 ? "align-left" : "";
    $("burnRateCard").innerHTML = `
      <div class="burn-top">
        <div class="burn-title">${sfIcon("flame", 15)} 预算消耗速度仪</div>
        <div class="burn-metrics">
          <span>已用 <strong>${fmtMoney(expense, cur)} / ${fmtMoney(budget, cur)} (${usedPct.toFixed(1)}%)</strong></span>
          <span>${forecastText}</span>
          <span>${safeDailyText}</span>
        </div>
      </div>
      <div class="burn-track">
        <div class="burn-fill ${barCls}" style="width:${Math.min(100, usedPct).toFixed(1)}%"></div>
        ${/^\d{4}-\d{2}$/.test(state.period) ? `<div class="burn-time-marker" style="left:${timePct.toFixed(1)}%"><span class="burn-time-label ${lblAlign}">时间进度 ${Math.round(timePct)}%</span></div>` : ""}
      </div>
    `;

    renderMonthlyBarLine($("chartMonthly"), computeMonthlySeries(), {
      cur,
      activeMonth: state.period,
      onSelectMonth: (m) => {
        state.period = state.period === m ? "all" : m;
        renderAll();
      },
      showTip,
      hideTip,
    });

    const { list: cats, total: totalExp } = computeCategoryBreakdown(txs);
    renderDonut($("chartDonut"), cats, totalExp, {
      cur,
      showTip,
      hideTip,
      onSelectCategory: (cat) => {
        state.filters.category = cat;
        state.filters.type = "expense";
        switchTab("ledger");
      },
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
            return `
              <div class="cat-row" data-jump-cat="${esc(c.category)}">
                <div class="cat-row-top">
                  <span class="cat-name"><i class="cat-dot" style="background:${color}"></i>${esc(c.category)} <span style="color:var(--label-tertiary);font-weight:400">(${c.count})</span></span>
                  <span class="cat-amt">${fmtMoney(c.amount, cur)}</span>
                </div>
                <div class="cat-sub-meta">
                  <span>${pct.toFixed(1)}% · ${hrsShort}</span>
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
        switchTab("ledger");
      });
    });

    renderDailyTrend($("chartDailyTrend"), daily, { cur, showTip, hideTip });
  }

  function renderInsights(txs, daily) {
    const cur = getDisplaySymbol();

    // 1. Sankey
    const incByCat = new Map();
    let totalIncome = 0, totalExpense = 0;
    const expByCat = new Map();

    txs.forEach((t) => {
      if (t.type === "income") {
        totalIncome += t.amount;
        incByCat.set(t.category, (incByCat.get(t.category) || 0) + t.amount);
      } else {
        totalExpense += t.amount;
        expByCat.set(t.category, (expByCat.get(t.category) || 0) + t.amount);
      }
    });

    const leftNodes = Array.from(incByCat.entries()).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
    const totalFlow = Math.max(totalIncome, totalExpense);
    if (totalExpense > totalIncome && totalExpense - totalIncome > 1) leftNodes.push({ name: "动用积蓄", value: totalExpense - totalIncome });
    if (!leftNodes.length && totalExpense > 0) leftNodes.push({ name: "资金来源", value: totalExpense });

    const sortedExp = Array.from(expByCat.entries()).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
    const rightNodes = sortedExp.slice(0, 6);
    if (sortedExp.length > 6) rightNodes.push({ name: "其余分类", value: sortedExp.slice(6).reduce((s, x) => s + x.value, 0) });
    if (totalIncome > totalExpense) rightNodes.unshift({ name: "净结余", value: totalIncome - totalExpense });

    renderSankey($("chartSankey"), { leftNodes, midNode: { name: "本期资金池" }, rightNodes, totalFlow }, { cur, showTip, hideTip });

    // 2. Bio-Clock
    const bio = computeBioClock(txs);
    const pills = [];
    if (bio.peak.amount > 0) {
      pills.push(`<span class="insight-pill hot">${sfIcon("flame", 13)} 最高峰：${bio.dayLabels[bio.peak.r]} · ${bio.slotLabels[bio.peak.c]} (${fmtMoney(bio.peak.amount, cur)})</span>`);
    }
    if (bio.lateNightCount > 0) {
      pills.push(`<span class="insight-pill">${sfIcon("moon.stars", 13)} 深夜消费：${bio.lateNightCount} 笔共 ${fmtMoney(bio.lateNightAmt, cur)}</span>`);
    }
    const wkRatio = bio.weekendAmt + bio.weekdayAmt > 0 ? (bio.weekendAmt / (bio.weekendAmt + bio.weekdayAmt)) * 100 : 0;
    pills.push(`<span class="insight-pill">${sfIcon("calendar", 13)} 周末占比：${wkRatio.toFixed(1)}% ${wkRatio > 40 ? "(周末爆发型)" : "(工作日平稳型)"}</span>`);
    $("bioClockInsights").innerHTML = pills.join("");
    renderBioClock($("chartBioClock"), bio.matrix, bio.dayLabels, bio.slotLabels, { cur, showTip, hideTip });

    // 3. Work Hours
    const hourly = getHourlyWage();
    const { list: cats, total } = computeCategoryBreakdown(txs);
    const totalHrs = total / hourly;
    $("workHoursPanel").innerHTML = `
      <div class="wh-hero">
        <div>
          <div style="font-size:12px;color:var(--label-secondary)">本期支出等价工作时间 (时薪 ${fmtMoney(hourly, cur)}/h)</div>
          <div class="wh-big">${totalHrs.toFixed(1)} 小时 <span style="font-size:13.5px;font-weight:600;color:var(--label-secondary)">≈ ${(totalHrs / 8).toFixed(1)} 工作日</span></div>
        </div>
        <div style="font-size:12px;color:var(--label-secondary);text-align:right">每一笔花销，<br/>都在用时间买单</div>
      </div>
      <div class="wh-list">
        ${cats
          .slice(0, 7)
          .map((c) => {
            const hrs = c.amount / hourly;
            const pct = total > 0 ? (c.amount / total) * 100 : 0;
            return `
              <div class="wh-row">
                <strong>${esc(c.category)}</strong>
                <div class="wh-bar-track"><div class="wh-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
                <span class="wh-hours">${hrs.toFixed(1)}h · ${fmtMoney(c.amount, cur)}</span>
              </div>
            `;
          })
          .join("")}
      </div>
    `;

    // 4. What-If Simulator
    renderWhatIfPanel(txs, bio);

    // 5. Activity-Ring Savings Goals
    renderGoalsPanel();

    // 6. Calendar
    const noSpend = computeNoSpendStats(daily);
    $("noSpendBadges").innerHTML = `
      <span class="leg-item"><i class="sw" style="background:var(--sys-green)"></i>零消费 (${noSpend.totalZero}天)</span>
      <span class="leg-item"><i class="sw" style="background:var(--sys-orange)"></i>适中</span>
      <span class="leg-item"><i class="sw" style="background:var(--sys-red)"></i>高消费</span>
    `;
    renderCalendarHeatmap($("chartCalendar"), txs);
  }

  function renderWhatIfPanel(txs, bio) {
    const cur = getDisplaySymbol();
    const latte = computeLatteFactor(txs);
    const monthsSpan = Math.max(1, new Set(txs.map((t) => t.date.slice(0, 7))).size);
    const lateMonthly = bio.lateNightAmt / monthsSpan;
    const subs = detectSubscriptions(getAllDisplayTransactions());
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
        <div class="whatif-stat">
          <small>月均额外省下</small>
          <strong id="wiMonthly">${fmtMoney(monthlySaved, cur)}</strong>
        </div>
        <div class="whatif-stat">
          <small>一年累计多存</small>
          <strong id="wiAnnual">${fmtMoney(annualSaved, cur)}</strong>
        </div>
        <div class="whatif-stat">
          <small>5年 4% 复利可达</small>
          <strong id="wiFv5y" style="color:var(--sys-blue-text)">${fmtMoney(fv5y, cur)}</strong>
        </div>
      </div>
      <div class="whatif-sliders">
        <div>
          <div class="slider-row-head">
            <span>减少高频拿铁因子 (月均基数 ${fmtMoney(latte.monthlyAvg, cur)})</span>
            <strong>砍掉 ${state.whatIf.latteCutPct}%</strong>
          </div>
          <input type="range" class="hig-slider" id="slLatte" min="0" max="100" step="5" value="${state.whatIf.latteCutPct}" />
        </div>
        <div>
          <div class="slider-row-head">
            <span>拦截 22:00 后深夜消费 (月均基数 ${fmtMoney(lateMonthly, cur)})</span>
            <strong>拦截 ${state.whatIf.lateNightCutPct}%</strong>
          </div>
          <input type="range" class="hig-slider" id="slLate" min="0" max="100" step="5" value="${state.whatIf.lateNightCutPct}" />
        </div>
        <div>
          <div class="slider-row-head">
            <span>退订低频自动续费会员</span>
            <strong>月省 ${fmtMoney(Math.min(maxSub, state.whatIf.subTrimMonthly), cur)}</strong>
          </div>
          <input type="range" class="hig-slider" id="slSub" min="0" max="${maxSub}" step="5" value="${Math.min(maxSub, state.whatIf.subTrimMonthly)}" />
        </div>
      </div>
    `;

    const bind = (id, key) => {
      $(id).addEventListener("input", (e) => {
        state.whatIf[key] = Number(e.target.value);
        renderWhatIfPanel(txs, bio);
      });
    };
    bind("slLatte", "latteCutPct");
    bind("slLate", "lateNightCutPct");
    bind("slSub", "subTrimMonthly");
  }

  function renderGoalsPanel() {
    const cur = getDisplaySymbol();
    const goals = state.config.goals || [];
    const monthlySeries = computeMonthlySeries();
    const totalNetAll = monthlySeries.reduce((s, m) => s + Math.max(0, m.net), 0);
    const avgMonthlyNet = monthlySeries.length > 0 ? totalNetAll / monthlySeries.length : 0;

    if (!goals.length) {
      $("goalsPanel").innerHTML = `<div class="empty-state">点击右上角「添加目标」建立你的储蓄进度环</div>`;
      return;
    }

    const perGoalShare = goals.length > 0 ? totalNetAll / goals.length : 0;
    $("goalsPanel").innerHTML = goals
      .map((g, idx) => {
        const current = convertFromCny(Number(g.saved) || 0) + perGoalShare;
        const target = Math.max(1, convertFromCny(Number(g.target) || 10000));
        const pct = Math.min(100, (current / target) * 100);
        const remain = Math.max(0, target - current);
        const monthsEta = avgMonthlyNet > 0 ? Math.ceil(remain / (avgMonthlyNet / goals.length)) : null;
        const etaStr = remain <= 0 ? "已达成目标" : monthsEta ? `按当前结余约 ${monthsEta} 个月达成` : "等待结余积累";
        const color = g.color || (idx % 2 === 0 ? "var(--sys-green)" : "var(--sys-blue)");
        return `
          <div class="goal-card">
            <button class="goal-del" data-del-goal="${esc(g.id)}" title="删除目标" type="button">${sfIcon("xmark", 12)}</button>
            ${renderGoalRing(pct, color)}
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
        const gid = btn.getAttribute("data-del-goal");
        state.config.goals = (state.config.goals || []).filter((g) => g.id !== gid);
        await persistAll();
        renderGoalsPanel();
        showToast("已移除储蓄目标");
      });
    });
  }

  function renderCalendarHeatmap(container, txs) {
    const cur = getDisplaySymbol();
    const byDate = new Map();
    const monthsSet = new Set();
    txs.forEach((t) => {
      if (!t.date) return;
      monthsSet.add(t.date.slice(0, 7));
      if (t.type !== "expense") return;
      if (!byDate.has(t.date)) byDate.set(t.date, { amount: 0, count: 0, items: [] });
      const row = byDate.get(t.date);
      row.amount += t.amount;
      row.count++;
      row.items.push(`${t.merchant} ${fmtMoney(t.amount, cur)}`);
    });

    const months = Array.from(monthsSet).sort().slice(-6);
    if (!months.length) {
      container.innerHTML = `<div class="empty-state">暂无日历数据</div>`;
      return;
    }

    const allAmts = Array.from(byDate.values()).map((d) => d.amount).sort((a, b) => a - b);
    const p50 = allAmts[Math.floor(allAmts.length * 0.5)] || 80;
    const p80 = allAmts[Math.floor(allAmts.length * 0.8)] || 220;
    const p95 = allAmts[Math.floor(allAmts.length * 0.92)] || 500;
    const latestDateInScope = txs.map((t) => t.date).filter(Boolean).sort().slice(-1)[0] || "";

    const html = months
      .map((ym) => {
        const [y, m] = ym.split("-").map(Number);
        const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;
        const daysCount = new Date(y, m, 0).getDate();
        let zeroCnt = 0;
        let cells = "";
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
          const tip = `<strong>${ds}</strong><br/>支出：${fmtMoney(amt, cur)}${topItems}`;
          cells += `<div class="cal-cell ${lv}" data-tip="${esc(tip)}">${d}</div>`;
        }

        return `
          <div class="cal-month-box">
            <div class="cal-month-title">
              <span>${ym}</span>
              <span style="color:var(--sys-green);font-weight:600">${zeroCnt} 天零消费</span>
            </div>
            <div class="cal-dow"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
            <div class="cal-days">${cells}</div>
          </div>
        `;
      })
      .join("");

    container.innerHTML = `<div class="cal-months-grid">${html}</div>`;
    container.querySelectorAll("[data-tip]").forEach((el) => {
      el.addEventListener("mousemove", (e) => showTip(e.clientX, e.clientY, el.getAttribute("data-tip")));
      el.addEventListener("mouseleave", hideTip);
    });
  }

  function renderRadarTab(txs) {
    const cur = getDisplaySymbol();
    const subs = detectSubscriptions(getAllDisplayTransactions());
    const annualSub = subs.reduce((s, x) => s + x.annualCost, 0);
    $("subAnnualBadge").textContent = `年化固定支出 ≈ ${fmtMoney(annualSub, cur)}`;

    $("subscriptionList").innerHTML = subs.length
      ? subs
          .map(
            (s) => `
            <div class="sub-item">
              <div>
                <div class="sub-title">${esc(s.merchant)} <span class="tag-chip info">${esc(s.category)}</span></div>
                <div class="sub-meta">已出现 ${s.count} 次 (跨 ${s.distinctMonths} 个月) · 最近 ${s.lastDate} · 预计下次 ${s.nextDate}</div>
              </div>
              <div class="sub-price">
                <strong>${fmtMoney(s.monthlyCost, cur)}/月</strong>
                <span>年化 ${fmtMoney(s.annualCost, cur)}</span>
              </div>
            </div>
          `
          )
          .join("")
      : `<div class="empty-state">暂未侦测到跨月固定扣款或订阅项目</div>`;

    const latte = computeLatteFactor(txs);
    $("latteAnnualBadge").textContent = `年化 ≈ ${fmtMoney(latte.annual, cur)}`;
    $("lattePanel").innerHTML = `
      <div class="latte-hero-grid">
        <div class="latte-stat">
          <small>本期拿铁小额 (${latte.count} 笔)</small>
          <strong>${fmtMoney(latte.total, cur)}</strong>
        </div>
        <div class="latte-stat">
          <small>等价工作时长</small>
          <strong>${fmtWorkHours(latte.total)}</strong>
        </div>
        <div class="latte-stat">
          <small>5年 4% 复利成本</small>
          <strong style="color:var(--sys-blue-text)">${fmtMoney(latte.fv5y, cur)}</strong>
        </div>
      </div>
      <div class="radar-list">
        ${
          latte.topMerchants.length
            ? latte.topMerchants
                .map(
                  (m) => `
                <div class="sub-item">
                  <div>
                    <div class="sub-title">${esc(m.merchant)}</div>
                    <div class="sub-meta">高频小额出现 ${m.count} 次 · 均价 ${fmtMoney(m.total / m.count, cur)}</div>
                  </div>
                  <div class="sub-price">
                    <strong>${fmtMoney(m.total, cur)}</strong>
                    <span>${fmtWorkHours(m.total)}</span>
                  </div>
                </div>
              `
                )
                .join("")
            : `<div class="empty-state">本期没有明显高频小额拿铁因子</div>`
        }
      </div>
    `;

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
        ${Object.entries(emoStats)
          .map(
            ([k, v]) => `
            <div class="emotion-card">
              <div class="em-top"><strong style="color:${v.color};display:inline-flex;align-items:center;gap:5px">${sfIcon(v.icon, 14)} ${k}</strong><span class="tag-chip">${v.count} 笔</span></div>
              <div class="em-amt">${fmtMoney(v.amount, cur)}</div>
              <div class="em-sub">${v.desc}</div>
            </div>
          `
          )
          .join("")}
      </div>
      <div class="insight-pills">
        <span class="insight-pill">${sfIcon("heart.text.square", 13)} 花钱幸福率（超值+刚需）：<strong>${taggedExp > 0 ? happyRatio.toFixed(1) + "%" : "待标记"}</strong></span>
        ${topRegret ? `<span class="insight-pill hot">${sfIcon("exclamationmark.triangle", 13)} 后悔重灾区：${esc(topRegret[0])} (${fmtMoney(topRegret[1], cur)})</span>` : `<span class="insight-pill">暂无后悔消费记录</span>`}
      </div>
    `;
  }

  function renderReviewTab(txs, daily) {
    const cur = getDisplaySymbol();
    const subs = detectSubscriptions(getAllDisplayTransactions());
    const health = computeHealthMetrics(txs, daily, subs);

    $("healthScoreBadge").textContent = `${health.overall} 分`;
    renderHealthRadar($("chartHealthRadar"), health.axes, { showTip, hideTip });

    const { list: cats, total: expense } = computeCategoryBreakdown(txs);
    const bio = computeBioClock(txs);
    const latte = computeLatteFactor(txs);
    const highlights = [], warnings = [], prescriptions = [];

    if (health.savingsRate >= 0.3) highlights.push(`本期储蓄率达 <strong>${(health.savingsRate * 100).toFixed(1)}%</strong>，资金积累稳健。`);
    else if (health.savingsRate > 0) highlights.push(`本期实现正结余，储蓄率 <strong>${(health.savingsRate * 100).toFixed(1)}%</strong>。`);
    if (health.noSpend.totalZero >= 4) highlights.push(`达成 <strong>${health.noSpend.totalZero} 天零消费自律日</strong>，最长连击 ${health.noSpend.maxStreak} 天。`);
    if (health.budgetRatio <= 1) highlights.push(`总支出位于预算线以内（已用 <strong>${(health.budgetRatio * 100).toFixed(1)}%</strong>）。`);
    if (!highlights.length) highlights.push("坚持记录账单本身就是建立财务掌控感的第一步。");

    if (health.budgetRatio > 1) warnings.push(`总支出已超出预算 <strong>${((health.budgetRatio - 1) * 100).toFixed(1)}%</strong>，建议收紧弹性支出。`);
    if (bio.lateNightCount >= 3) warnings.push(`侦测到 <strong>${bio.lateNightCount} 笔深夜消费</strong>（共 ${fmtMoney(bio.lateNightAmt, cur)}），深夜决策易冲动。`);
    if (latte.total >= 150) warnings.push(`高频拿铁小额累计 <strong>${fmtMoney(latte.total, cur)}</strong>，5 年复利机会成本 ${fmtMoney(latte.fv5y, cur)}。`);
    if (cats[0] && expense > 0 && cats[0].amount / expense > 0.42) warnings.push(`「${esc(cats[0].category)}」占总支出 <strong>${((cats[0].amount / expense) * 100).toFixed(1)}%</strong>，支出结构偏集中。`);
    if (!warnings.length) warnings.push("本期未触发高危消费警报，节奏良好。");

    if (latte.total > 80) prescriptions.push(`拿铁因子削减 30% → 下月预计立省 <strong>${fmtMoney(latte.monthlyAvg * 0.3, cur)}</strong>（${fmtWorkHours(latte.monthlyAvg * 0.3)}）。`);
    if (subs.length >= 2) prescriptions.push(`复查 <strong>${subs.length} 项周期订阅</strong>，退订 1 项低频会员 → 年度预计可省 <strong>${fmtMoney(subs.reduce((s, x) => s + x.monthlyCost, 0) * 3, cur)}</strong>。`);
    if (bio.lateNightCount > 0) prescriptions.push(`执行「22:00 后购物 15 分钟冷静期」→ 预计拦截 <strong>${fmtMoney(bio.lateNightAmt * 0.5, cur)}</strong> 冲动花销。`);
    prescriptions.push(`在「深度洞察」中拖动互动财务沙盘，测试下月最舒服的省钱组合。`);

    $("autoDiagnosisPanel").innerHTML = `
      <div class="diag-col">
        <h4 style="color:var(--sys-green)">${sfIcon("checkmark.circle.fill", 15)} 值得保持的亮点</h4>
        <ul>${highlights.map((h) => `<li>${h}</li>`).join("")}</ul>
      </div>
      <div class="diag-col">
        <h4 style="color:var(--sys-orange)">${sfIcon("exclamationmark.triangle", 15)} 需要警惕的信号</h4>
        <ul>${warnings.map((w) => `<li>${w}</li>`).join("")}</ul>
      </div>
      <div class="diag-col">
        <h4 style="color:var(--sys-blue-text)">${sfIcon("sparkles", 15)} 可量化省钱处方</h4>
        <ul>${prescriptions.map((p) => `<li>${p}</li>`).join("")}</ul>
      </div>
    `;

    const journal = $("reviewJournalList");
    if (!state.reviews.length) {
      journal.innerHTML = `<div class="empty-state">还没有复盘档案。点击右上角「写一条复盘」，或让 AI 写入月度复盘报告。</div>`;
      return;
    }

    journal.innerHTML = state.reviews
      .map((rev, rIdx) => {
        const totalActs = (rev.actions || []).length;
        const doneActs = (rev.actions || []).filter((a) => a.done).length;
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
            ${
              (rev.highlights && rev.highlights.length) || (rev.warnings && rev.warnings.length)
                ? `<div class="review-cols">
                    <div class="review-subbox">
                      <strong>亮点回顾</strong>
                      <ul>${(rev.highlights || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li>无</li>"}</ul>
                    </div>
                    <div class="review-subbox">
                      <strong>问题复盘</strong>
                      <ul>${(rev.warnings || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li>无</li>"}</ul>
                    </div>
                  </div>`
                : ""
            }
            ${
              totalActs > 0
                ? `<div class="action-list">
                    <div class="action-list-head">
                      <span>下阶段复盘行动清单</span>
                      <span style="color:var(--sys-blue-text)">执行率 ${doneActs}/${totalActs} (${pct}%)</span>
                    </div>
                    ${rev.actions
                      .map(
                        (act, aIdx) => `
                        <label class="action-item ${act.done ? "done" : ""}">
                          <input type="checkbox" ${act.done ? "checked" : ""} data-rev-idx="${rIdx}" data-act-idx="${aIdx}" />
                          <span>${esc(act.text)}</span>
                        </label>
                      `
                      )
                      .join("")}
                  </div>`
                : ""
            }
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
        renderReviewTab(getScopedTransactions(), computeDailySeries(getScopedTransactions()));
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
      <span>当前引擎：<strong>${engineLabels[state.storageEngine] || "本机"}</strong></span>
      <span>总账单：<strong>${state.transactions.length} 笔</strong></span>
      <span>复盘档案：<strong>${state.reviews.length} 篇</strong></span>
      <span>时薪基准：<strong>${fmtMoney(getHourlyWage(), cur)}/h</strong></span>
    `;

    // Sync segmented type buttons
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
      if (state.filters.feeling === "untagged" && t.feeling) return false;
      if (state.filters.feeling !== "all" && state.filters.feeling !== "untagged" && t.feeling !== state.filters.feeling) return false;
      if (q) {
        const hay = `${t.merchant} ${t.note} ${t.category} ${t.account} ${(t.tags || []).join(" ")}`.toLowerCase();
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

    const fExp = filtered.filter((t) => t.type === "expense").reduce((sum, t) => sum + t.amount, 0);
    const fInc = filtered.filter((t) => t.type === "income").reduce((sum, t) => sum + t.amount, 0);
    $("tableMeta").innerHTML = `共筛选出 <strong>${filtered.length}</strong> 笔记录（点击任意行可打开详情检查器编辑或删除） · 支出 ${fmtMoney(fExp, cur)} · 收入 ${fmtMoney(fInc, cur)}`;

    $("ledgerTbody").innerHTML = filtered.length
      ? filtered
          .slice(0, 500)
          .map((t) => {
            const color = getCategoryColor(t.category);
            const tagsHtml = (t.tags || [])
              .map((tg) => `<span class="tag-chip ${tg === "深夜消费" || tg === "大额" ? "warn" : "info"}">${esc(tg)}</span>`)
              .join("");
            const feel = t.feeling || "";
            return `
              <tr data-inspect-id="${esc(t.id)}">
                <td style="white-space:nowrap;font-family:var(--font-mono);font-size:12px">
                  ${esc(t.date)} <span style="color:var(--label-tertiary)">${esc(t.time || "")}</span>
                </td>
                <td><span class="cat-badge"><i class="cat-dot" style="background:${color}"></i>${esc(t.category)}</span></td>
                <td>
                  <div class="tx-merchant">${esc(t.merchant)}</div>
                  ${t.note ? `<div class="tx-note">${esc(t.note)}</div>` : ""}
                </td>
                <td style="color:var(--label-secondary);font-size:12px">${esc(t.account || "")}</td>
                <td>${tagsHtml || `<span style="color:var(--label-tertiary)">—</span>`}</td>
                <td>
                  ${
                    t.type === "expense"
                      ? `<button class="feeling-btn f-${esc(feel)}" data-cycle-feel="${esc(t.id)}" type="button">${FEELING_LABELS[feel] || FEELING_LABELS[""]}</button>`
                      : `<span style="color:var(--label-tertiary);font-size:12px">入账</span>`
                  }
                </td>
                <td class="num">
                  <strong style="color:${t.type === "income" ? "var(--sys-green)" : "var(--label-primary)"}">${t.type === "income" ? "+" : "-"}${fmtMoney(t.amount, cur)}</strong>
                  ${t.origCurrency && t.origCurrency !== state.displayCurrency ? `<span class="tx-wh">${t.origAmount} ${esc(t.origCurrency)}</span>` : ""}
                  ${t.type === "expense" ? `<span class="tx-wh">${fmtWorkHours(t.amount)}</span>` : ""}
                </td>
                <td class="col-act">${sfIcon("chevron.right", 13)}</td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="8" class="empty-state">没有匹配的账单记录</td></tr>`;

    // Feeling quick-cycle button (stop propagation so it doesn't open Inspector)
    $("ledgerTbody").querySelectorAll("[data-cycle-feel]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute("data-cycle-feel");
        const tx = state.transactions.find((x) => x.id === id);
        if (!tx) return;
        const nextIdx = (FEELINGS.indexOf(tx.feeling || "") + 1) % FEELINGS.length;
        tx.feeling = FEELINGS[nextIdx];
        await persistAll();
        renderAll();
      });
    });

    // Row click -> open Apple HIG Transaction Inspector
    $("ledgerTbody").querySelectorAll("tr[data-inspect-id]").forEach((row) => {
      row.addEventListener("click", () => {
        const id = row.getAttribute("data-inspect-id");
        const tx = state.transactions.find((x) => x.id === id);
        if (tx) openTxDialog(tx);
      });
    });
  }

  function renderAll() {
    renderStorageChrome();
    renderPeriodSelect();
    const txs = getScopedTransactions();
    const daily = computeDailySeries(txs);
    renderOverview(txs, daily);
    renderInsights(txs, daily);
    renderRadarTab(txs);
    renderReviewTab(txs, daily);
    renderLedgerTab(txs);
  }

  // ==================== TRANSACTION INSPECTOR / EDITOR ====================
  function openTxDialog(tx = null) {
    const dlg = $("txDialog");
    if (tx) {
      $("txDialogTitle").textContent = "交易详情检查器";
      $("txEditId").value = tx.id;
      $("txDate").value = tx.date || "";
      $("txTime").value = tx.time || "12:00";
      $("txType").value = tx.type || "expense";
      $("txAmount").value = tx.amount;
      $("txCategory").value = tx.category || "";
      $("txAccount").value = tx.account || "";
      $("txMerchant").value = tx.merchant || "";
      $("txNote").value = tx.note || "";
      $("txFeeling").value = tx.feeling || "";
      $("txTags").value = (tx.tags || []).join(", ");
      $("btnDeleteTx").classList.remove("hidden");
    } else {
      $("txDialogTitle").textContent = "手动记一笔";
      $("txEditId").value = "";
      $("txDate").value = new Date().toISOString().slice(0, 10);
      $("txTime").value = new Date().toTimeString().slice(0, 5);
      $("txType").value = "expense";
      $("txAmount").value = "";
      $("txCategory").value = "餐饮";
      $("txAccount").value = "微信";
      $("txMerchant").value = "";
      $("txNote").value = "";
      $("txFeeling").value = "";
      $("txTags").value = "";
      $("btnDeleteTx").classList.add("hidden");
    }
    dlg.showModal();
  }

  // ==================== IN-BROWSER CSV IMPORTER ====================
  const BROWSER_CAT_RULES = [
    ["订阅", ["icloud", "apple.com/bill", "netflix", "spotify", "chatgpt", "openai", "claude", "github", "大会员", "视频会员", "黑胶会员", "会员续费", "会员费", "vip", "自动续费", "连续包月", "腾讯视频", "爱奇艺", "网易云", "88vip", "plus"]],
    ["餐饮", ["外卖", "瑞幸", "星巴克", "茶姬", "喜茶", "奈雪", "蜜雪", "麦当劳", "肯德基", "海底捞", "火锅", "烧烤", "咖啡", "奶茶", "食堂", "便利店", "罗森", "全家", "盒马", "菜", "水果", "餐饮", "早餐", "午餐", "晚餐"]],
    ["交通", ["滴滴", "打车", "地铁", "公交", "12306", "铁路", "航空", "机票", "加油", "停车", "单车", "高德", "交通"]],
    ["居住", ["房租", "物业", "水费", "电费", "燃气", "宽带", "话费", "移动", "联通", "电信", "房贷", "居住"]],
    ["医疗", ["医院", "药房", "药店", "体检", "牙科", "医疗", "诊所"]],
    ["学习", ["书店", "图书", "课程", "得到", "极客", "考试", "文具", "学习"]],
    ["娱乐", ["电影", "猫眼", "steam", "游戏", "酒店", "携程", "门票", "健身", "旅游", "娱乐"]],
    ["社交", ["红包", "礼物", "请客", "聚餐", "份子钱", "社交"]],
    ["购物", ["淘宝", "天猫", "京东", "拼多多", "抖音", "优衣库", "山姆", "超市", "宜家", "屈臣氏", "购物", "数码"]],
  ];

  function hashId(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return "tx_" + (h >>> 0).toString(16).padStart(8, "0");
  }

  function parseCsvLine(line, delim) {
    const res = [];
    let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === delim && !inQ) {
        res.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    res.push(cur.trim());
    return res;
  }

  function autoClassifyBrowser(type, merchant, note, rawCat) {
    const blob = `${merchant} ${note} ${rawCat}`.toLowerCase();
    if (type === "income") {
      if (/工资|薪资|发薪|salary/.test(blob)) return "工资";
      if (/生活费|奖学金|csc/.test(blob)) return "生活费";
      if (/奖金|绩效|补贴/.test(blob)) return "奖金";
      if (/副业|兼职|稿费/.test(blob)) return "副业";
      if (/理财|利息|收益|基金/.test(blob)) return "理财";
      if (/退款|报销|返现/.test(blob)) return "退款";
      if (/红包/.test(blob)) return "红包";
      return rawCat && !["/", "-", "收入", "其它", "其他"].includes(rawCat) ? rawCat : "其他收入";
    }
    const qianjiMap = {
      三餐: "餐饮", 零食: "餐饮", 美食: "餐饮",
      旅行: "旅行", 旅游: "旅行",
      住房: "居住", 话费网费: "居住",
      衣服: "购物", 日用品: "购物", 电器数码: "购物",
      发红包: "社交", 请客送礼: "社交",
      学习: "学习", 交通: "交通", 医疗: "医疗", 娱乐: "娱乐", 订阅: "订阅",
    };
    for (const [cat, kws] of BROWSER_CAT_RULES) {
      if (cat === "订阅" && kws.some((k) => blob.includes(k))) return "订阅";
    }
    if (rawCat && qianjiMap[rawCat]) return qianjiMap[rawCat];
    for (const [cat, kws] of BROWSER_CAT_RULES) {
      if (kws.some((k) => blob.includes(k))) return cat;
    }
    if (rawCat && !["", "/", "-", "其它", "其他", "商户消费", "支出", "消费"].includes(rawCat)) return rawCat.slice(0, 8);
    return "其他";
  }

  function cleanPlaceholder(val) {
    const s = String(val ?? "").trim();
    return ["/", "-", "--", "无", "null", "None"].includes(s) ? "" : s;
  }

  function parseDateCell(rawDate) {
    const s = String(rawDate ?? "").trim();
    if (!s) return null;
    // Handle raw Excel serial date number (e.g. 46020.53125)
    if (/^\d{5}(?:\.\d+)?$/.test(s) && window.PulseXlsx) {
      const converted = window.PulseXlsx.excelSerialToDateTime(s);
      const dm = converted.match(/(\d{4})-(\d{2})-(\d{2})/);
      const tm = converted.match(/(\d{2}):(\d{2})/);
      if (dm) return { date: `${dm[1]}-${dm[2]}-${dm[3]}`, time: tm ? `${tm[1]}:${tm[2]}` : "12:00" };
    }
    const norm = s.replace(/[\/年月]/g, "-").replace(/日/g, "");
    const dm = norm.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!dm) return null;
    const tm = s.match(/(\d{1,2}):(\d{2})/);
    return {
      date: `${dm[1]}-${dm[2].padStart(2, "0")}-${dm[3].padStart(2, "0")}`,
      time: tm ? `${tm[1].padStart(2, "0")}:${tm[2]}` : "12:00",
    };
  }

  async function extractRowsFromFile(file) {
    const buf = await file.arrayBuffer();
    const isXlsx = /\.xlsx$/i.test(file.name) || (new Uint8Array(buf, 0, 2)[0] === 0x50 && new Uint8Array(buf, 0, 2)[1] === 0x4b);
    if (/\.xls$/i.test(file.name)) {
      throw new Error("暂不支持旧版二进制 .xls，请用 Excel/WPS 另存为 .xlsx 或 .csv 后导入");
    }
    if (isXlsx) {
      if (!window.PulseXlsx) throw new Error("XLSX 解析模块未加载");
      return await window.PulseXlsx.parseXlsxToRows(buf);
    }

    let text = new TextDecoder("utf-8").decode(buf);
    if ((text.match(/\uFFFD/g) || []).length > 3) {
      try { text = new TextDecoder("gb18030").decode(buf); } catch (_) {}
    }
    const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const sample = lines.slice(0, 40).join("\n");
    const delim = sample.split("\t").length > sample.split(",").length ? "\t" : ",";
    return lines
      .map((line) => parseCsvLine(line, delim))
      .filter((row) => row.some((c) => c !== ""));
  }

  async function importCsvFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const replacingDemo = state.storageEngine === "demo";
    const existingIds = new Set(replacingDemo ? [] : state.transactions.map((t) => t.id));
    let imported = [], dupCount = 0;

    for (const file of files) {
      let matrix;
      try {
        matrix = await extractRowsFromFile(file);
      } catch (err) {
        showToast(err && err.message ? err.message : `解析 ${file.name} 失败`);
        continue;
      }

      if (!matrix || !matrix.length) continue;

      let headerIdx = 0;
      const headerKws = ["交易时间", "日期", "时间", "date", "金额", "amount", "收/支", "收支", "类型", "分类", "category"];
      for (let i = 0; i < Math.min(45, matrix.length); i++) {
        const joined = matrix[i].join(" ").toLowerCase();
        const nonEmpty = matrix[i].filter(Boolean).length;
        if (headerKws.filter((k) => joined.includes(k)).length >= 2 && nonEmpty >= 3) {
          headerIdx = i;
          break;
        }
      }

      const headers = matrix[headerIdx].map((h) => String(h || "").replace(/^\uFEFF/, "").trim().toLowerCase());
      const findCol = (cands) => {
        for (const c of cands) { const i = headers.indexOf(c); if (i !== -1) return i; }
        for (const c of cands) { const i = headers.findIndex((h) => h.includes(c)); if (i !== -1) return i; }
        return -1;
      };

      const iId = findCol(["id", "交易单号", "账单id"]);
      const iDate = findCol(["交易时间", "日期", "记账时间", "时间", "date", "datetime"]);
      const iAmt = findCol(["金额(元)", "金额", "交易金额", "amount", "money"]);
      const iCur = findCol(["币种", "货币", "currency"]);
      const iType = findCol(["收/支", "收支", "收支类型", "类型", "type"]);
      const iCat = findCol(["交易分类", "分类", "类别", "一级分类", "交易类型", "category"]);
      const iMerch = findCol(["交易对方", "商户", "商家", "商品", "merchant", "title"]);
      const iItem = findCol(["商品说明", "商品"]);
      const iMemo = findCol(["备注", "说明", "note", "memo"]);
      const iAcc = findCol(["支付方式", "收/付款方式", "账户1", "账户", "account"]);
      const iStatus = findCol(["当前状态", "交易状态", "状态", "status"]);
      const iFeel = findCol(["感受", "情绪", "feeling"]);

      for (let r = headerIdx + 1; r < matrix.length; r++) {
        const cols = matrix[r];
        if (!cols || !cols.length) continue;
        const status = iStatus >= 0 ? cols[iStatus] || "" : "";
        const rawType = iType >= 0 ? cols[iType] || "" : "";
        if (/交易关闭|已退款|退款成功|已撤销|失败/.test(status)) continue;
        if (/不计收支|中性交易|转账|提现|还款/.test(rawType)) continue;

        const dt = parseDateCell(iDate >= 0 ? cols[iDate] : "");
        if (!dt) continue;
        const { date, time } = dt;

        const numAmt = parseFloat(((iAmt >= 0 ? cols[iAmt] : "0") || "").replace(/[¥￥$€£,\s]/g, ""));
        if (!numAmt || isNaN(numAmt)) continue;

        const isRefund = /退款/.test(rawType);
        let type = "expense";
        if (isRefund || /收入|income|credit|\+/i.test(rawType)) type = "income";
        else if (/支出|expense|debit|-/i.test(rawType)) type = "expense";
        else if (numAmt < 0) type = "expense";

        const origAmount = Math.round(Math.abs(numAmt) * 100) / 100;
        const origCurrency = (iCur >= 0 && cleanPlaceholder(cols[iCur]) ? cleanPlaceholder(cols[iCur]).toUpperCase() : "CNY");
        const amount = Math.round(origAmount * getFxRateToCny(origCurrency) * 100) / 100;
        const cMerch = cleanPlaceholder(iMerch >= 0 ? cols[iMerch] : "");
        const cItem = cleanPlaceholder(iItem >= 0 ? cols[iItem] : "");
        const cMemo = cleanPlaceholder(iMemo >= 0 ? cols[iMemo] : "");
        const cNote = cItem && cMemo && cItem !== cMemo ? `${cItem} · ${cMemo}` : (cItem || cMemo);
        const cCat = cleanPlaceholder(iCat >= 0 ? cols[iCat] : "");
        const cAcc = cleanPlaceholder(iAcc >= 0 ? cols[iAcc] : "");
        const merchant = cMerch || cNote || cCat || "未命名商户";
        const note = cNote && cNote !== merchant ? cNote : (isRefund && cCat ? `${cCat}退款` : "");
        let account = cAcc || "默认账户";
        if (account === "默认账户" && /微信/i.test(file.name)) account = "微信";
        else if (account === "默认账户" && /支付宝|alipay/i.test(file.name)) account = "支付宝";
        const category = isRefund ? "退款" : autoClassifyBrowser(type, merchant, note, cCat);
        const feeling = cleanPlaceholder(iFeel >= 0 ? cols[iFeel] : "");

        const tags = [];
        const hr = parseInt(time.split(":")[0], 10);
        if (type === "expense" && (hr >= 22 || hr < 5)) tags.push("深夜消费");
        if (type === "expense" && amount >= 500) tags.push("大额");
        if (type === "expense" && category === "订阅") tags.push("固定订阅");
        if (origCurrency !== "CNY") tags.push(origCurrency);
        if (/两人|四人|三人|AA|代垫/.test(`${merchant} ${note}`)) tags.push("多人分摊");

        const rawId = iId >= 0 ? cleanPlaceholder(cols[iId]) : "";
        const id = rawId && /^qj/.test(rawId) ? rawId : hashId(`${date}|${time}|${type}|${amount.toFixed(2)}|${merchant}|${account}`);
        if (existingIds.has(id)) { dupCount++; continue; }
        existingIds.add(id);
        imported.push({ id, date, time, type, amount, origAmount, origCurrency, category, subcategory: cCat && cCat !== category ? cCat : "", merchant, account, note, tags, feeling, source: file.name });
      }
    }

    if (!imported.length && dupCount === 0) {
      showToast("未识别到有效账单行，请确认表格包含日期与金额列");
      return;
    }

    if (replacingDemo) {
      state.transactions = imported;
      state.reviews = [];
    } else {
      state.transactions.push(...imported);
    }
    sortTransactionsChrono();
    await persistAll();

    const months = getAllMonths();
    state.period = months.length ? months[months.length - 1] : "all";
    renderAll();
    showToast(`已导入 ${imported.length} 笔账单并自动持久化${dupCount ? `（跳过 ${dupCount} 笔重复）` : ""}`);
  }

  // ==================== BACKUP, RESTORE & EXPORT ====================
  async function exportJsonBackup() {
    const payload = {
      version: "2.0.0",
      exportedAt: new Date().toISOString(),
      config: state.config,
      transactions: state.transactions,
      reviews: state.reviews,
    };
    const res = await Storage.saveFileNativeOrDownload(
      `pulse-ledger-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8",
      "PulseLedger JSON Backup"
    );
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
      showToast("备份文件格式无效，请选择 PulseLedger JSON 备份");
    }
  }

  async function exportStandardCsv() {
    const header = "日期,时间,收支,分类,商户,金额,账户,标签,体感,备注";
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = state.transactions.map((t) =>
      [t.date, t.time, t.type === "income" ? "收入" : "支出", t.category, t.merchant, t.amount, t.account, (t.tags || []).join("|"), t.feeling || "", t.note || ""]
        .map(q)
        .join(",")
    );
    const res = await Storage.saveFileNativeOrDownload(
      `pulse-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
      "\uFEFF" + [header, ...rows].join("\n"),
      "text/csv;charset=utf-8",
      "CSV Spreadsheet"
    );
    if (res !== "cancelled") showToast("已导出标准 UTF-8 CSV 账单");
  }

  async function exportBundleJs() {
    const payload = {
      version: "2.0.0",
      isDemo: false,
      generatedAt: new Date().toLocaleString("zh-CN"),
      config: state.config,
      transactions: state.transactions,
      reviews: state.reviews,
    };
    const res = await Storage.saveFileNativeOrDownload(
      "bundle.js",
      `// Exported locally by PulseLedger.\nwindow.__PULSE_LEDGER_DATA__ = ${JSON.stringify(payload)};\n`,
      "application/javascript;charset=utf-8",
      "PulseLedger Bundle JS"
    );
    if (res !== "cancelled") showToast("已导出 bundle.js");
  }

  async function exportJsonl() {
    const content = state.transactions.map((t) => JSON.stringify(t)).join("\n") + "\n";
    const res = await Storage.saveFileNativeOrDownload("ledger.jsonl", content, "application/x-ndjson;charset=utf-8", "JSON Lines");
    if (res !== "cancelled") showToast("已导出 ledger.jsonl");
  }

  function copyAiPrompt() {
    const txs = getScopedTransactions();
    const cur = state.config.currency || "¥";
    const inc = txs.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
    const exp = txs.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
    const { list: cats } = computeCategoryBreakdown(txs);
    const bio = computeBioClock(txs);
    const latte = computeLatteFactor(txs);
    const prompt = [
      `请作为我的私人财务复盘教练，根据以下【${state.period}】本地脱敏消费摘要，写一份有洞察的复盘报告并给出 3 条下月可量化行动挑战：`,
      `- 总收入：${fmtMoney(inc, cur)}，总支出：${fmtMoney(exp, cur)}，净结余：${fmtMoney(inc - exp, cur)}（储蓄率 ${inc > 0 ? (((inc - exp) / inc) * 100).toFixed(1) : 0}%）`,
      `- 预算：${fmtMoney(state.config.monthlyBudget, cur)}/月，时薪：${fmtMoney(getHourlyWage(), cur)}/h（等价工时 ${fmtWorkHours(exp)}）`,
      `- Top 分类：${cats.slice(0, 6).map((c) => `${c.category} ${fmtMoney(c.amount, cur)}(${c.count}笔)`).join("、")}`,
      `- 深夜消费：${bio.lateNightCount} 笔共 ${fmtMoney(bio.lateNightAmt, cur)}；高频拿铁小额：${latte.count} 笔共 ${fmtMoney(latte.total, cur)}`,
    ].join("\n");

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(prompt).then(() => showToast("已复制脱敏 AI 复盘提示词"));
    } else {
      Storage.saveFileNativeOrDownload("ai_review_prompt.txt", prompt, "text/plain;charset=utf-8");
      showToast("已导出 AI 复盘提示词");
    }
  }

  // ==================== NAVIGATION & EVENTS ====================
  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll(".nav-item, .bottom-tab").forEach((b) => {
      const active = b.getAttribute("data-tab") === tabId;
      b.classList.toggle("active", active);
      if (b.hasAttribute("aria-selected")) b.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${tabId}`);
    });
    const meta = TAB_META[tabId] || TAB_META.overview;
    $("pageTitle").textContent = meta.title;
    $("pageSubtitle").textContent = meta.sub;
    if (tabId === "ledger") renderLedgerTab(getScopedTransactions());
  }

  function openSettingsDialog() {
    applyAppearance();
    $("cfgMonthlyBudget").value = state.config.monthlyBudget || 6000;
    $("cfgMonthlyIncome").value = state.config.monthlyIncome || 15000;
    $("cfgWorkHours").value = state.config.workHoursPerMonth || 176;
    $("cfgHourlyWage").value = Number(getHourlyWage()).toFixed(2);

    const catBudgets = state.config.categoryBudgets || {};
    const keys = Array.from(new Set([...Object.keys(catBudgets), "餐饮", "交通", "购物", "居住", "娱乐", "订阅", "学习", "医疗"]));
    $("catBudgetGrid").innerHTML = keys
      .map(
        (k) => `
        <label class="field">
          <span>${esc(k)}预算 (¥)</span>
          <input type="number" class="hig-input" data-cat-bud="${esc(k)}" step="100" value="${catBudgets[k] || 0}" />
        </label>
      `
      )
      .join("");

    $("settingsDialog").showModal();
  }

  function bindEvents() {
    // Sidebar + Mobile Bottom Tab Bar
    document.querySelectorAll(".nav-item, .bottom-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")));
    });

    // Display Currency Switcher (CNY ¥ <-> EUR €)
    document.querySelectorAll("#currencySegmented .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.displayCurrency = btn.getAttribute("data-cur");
        document.querySelectorAll("#currencySegmented .seg-btn").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-cur") === state.displayCurrency);
        });
        renderAll();
        showToast(`已切换显示币种：${state.displayCurrency} (${getDisplaySymbol()})`);
      });
    });

    // Period select
    $("periodSelect").addEventListener("change", (e) => {
      state.period = e.target.value;
      renderAll();
    });

    // Theme cycle (system -> light -> dark -> system)
    $("btnThemeCycle").addEventListener("click", () => {
      const order = ["system", "light", "dark"];
      const next = order[(order.indexOf(state.prefs.theme) + 1) % order.length];
      state.prefs.theme = next;
      savePrefs();
      renderAll();
      const labels = { system: "外观：跟随系统", light: "外观：浅色模式", dark: "外观：深色模式" };
      showToast(labels[next]);
    });

    // Appearance & A11y controls inside Settings dialog (live preview!)
    document.querySelectorAll("#appearanceSegmented .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.prefs.theme = btn.getAttribute("data-theme-val");
        savePrefs();
        renderAll();
      });
    });
    $("a11yReduceTransparency").addEventListener("change", (e) => {
      state.prefs.reduceTransparency = e.target.checked;
      savePrefs();
      showToast(e.target.checked ? "已开启：降低透明度" : "已恢复半透明材质");
    });
    $("a11yHighContrast").addEventListener("change", (e) => {
      state.prefs.highContrast = e.target.checked;
      savePrefs();
      renderAll();
      showToast(e.target.checked ? "已开启：增强对比度" : "已恢复标准对比度");
    });

    // Listen for live OS color-scheme changes
    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        if (state.prefs.theme === "system") renderAll();
      });
    }

    // Settings triggers
    $("btnOpenSettings").addEventListener("click", openSettingsDialog);
    $("btnOpenSettingsSidebar").addEventListener("click", openSettingsDialog);
    $("btnAdjustWage").addEventListener("click", openSettingsDialog);

    const autoCalcWage = () => {
      const inc = parseFloat($("cfgMonthlyIncome").value) || 0;
      const hrs = parseFloat($("cfgWorkHours").value) || 176;
      if (inc > 0 && hrs > 0) $("cfgHourlyWage").value = (inc / hrs).toFixed(2);
    };
    $("cfgMonthlyIncome").addEventListener("input", autoCalcWage);
    $("cfgWorkHours").addEventListener("input", autoCalcWage);

    $("btnSaveSettings").addEventListener("click", async () => {
      state.config.monthlyBudget = parseFloat($("cfgMonthlyBudget").value) || 6000;
      state.config.monthlyIncome = parseFloat($("cfgMonthlyIncome").value) || 15000;
      state.config.workHoursPerMonth = parseFloat($("cfgWorkHours").value) || 176;
      state.config.hourlyWage = parseFloat($("cfgHourlyWage").value) || 85;
      const newCatBud = { ...(state.config.categoryBudgets || {}) };
      $("catBudgetGrid").querySelectorAll("[data-cat-bud]").forEach((inp) => {
        newCatBud[inp.getAttribute("data-cat-bud")] = Math.max(0, parseFloat(inp.value) || 0);
      });
      state.config.categoryBudgets = newCatBud;
      await persistAll();
      $("settingsDialog").close();
      renderAll();
      showToast("偏好与预算已保存");
    });

    // Quick add & CSV import
    $("btnQuickAddTop").addEventListener("click", () => openTxDialog(null));
    $("btnQuickAddTx").addEventListener("click", () => openTxDialog(null));
    $("btnQuickImport").addEventListener("click", () => {
      switchTab("ledger");
      $("csvFileInput").click();
    });
    $("btnPickCsv").addEventListener("click", () => $("csvFileInput").click());
    $("csvFileInput").addEventListener("change", (e) => {
      importCsvFiles(e.target.files);
      e.target.value = "";
    });

    // Dropzone
    const dz = $("csvDropzone");
    ["dragenter", "dragover"].forEach((evt) => dz.addEventListener(evt, (e) => { e.preventDefault(); dz.classList.add("dragover"); }));
    ["dragleave", "drop"].forEach((evt) => dz.addEventListener(evt, (e) => { e.preventDefault(); dz.classList.remove("dragover"); }));
    dz.addEventListener("drop", (e) => importCsvFiles(e.dataTransfer.files));

    // Transaction Inspector Save & Delete
    $("btnSubmitTx").addEventListener("click", async () => {
      const editId = $("txEditId").value.trim();
      const date = $("txDate").value;
      const time = $("txTime").value || "12:00";
      const type = $("txType").value;
      const amount = parseFloat($("txAmount").value);
      const category = $("txCategory").value.trim() || "其他";
      const account = $("txAccount").value.trim() || "微信";
      const merchant = $("txMerchant").value.trim();
      const note = $("txNote").value.trim();
      const feeling = $("txFeeling").value;
      const tags = $("txTags").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);

      if (!date || !amount || !merchant) {
        showToast("请填写日期、金额与商户名称");
        return;
      }

      if (editId) {
        const tx = state.transactions.find((x) => x.id === editId);
        if (tx) {
          Object.assign(tx, { date, time, type, amount, category, account, merchant, note, feeling, tags });
        }
      } else {
        const id = hashId(`${date}|${time}|${type}|${amount.toFixed(2)}|${merchant}|${account}|${Date.now()}`);
        const newTx = { id, date, time, type, amount, category, subcategory: "", merchant, account, note, tags, feeling, source: "manual" };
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
      showToast(editId ? "已更新交易记录" : "已添加新记录");
    });

    $("btnDeleteTx").addEventListener("click", async () => {
      const editId = $("txEditId").value.trim();
      if (!editId) return;
      state.transactions = state.transactions.filter((x) => x.id !== editId);
      await persistAll();
      $("txDialog").close();
      renderAll();
      showToast("已删除该笔记录");
    });

    // Review Dialog
    $("btnNewReview").addEventListener("click", () => {
      $("revPeriod").value = /^\d{4}-\d{2}$/.test(state.period) ? state.period : new Date().toISOString().slice(0, 7);
      $("revTitle").value = "";
      $("revSummary").value = "";
      $("revActions").value = "";
      $("reviewDialog").showModal();
    });
    $("btnSubmitReview").addEventListener("click", async () => {
      const period = $("revPeriod").value.trim();
      const score = parseInt($("revScore").value, 10) || 82;
      const title = $("revTitle").value.trim();
      const summary = $("revSummary").value.trim();
      const actions = $("revActions").value.split("\n").map((s) => s.trim()).filter(Boolean).map((text, idx) => ({ id: `${period}_u${idx + 1}`, text, done: false }));
      if (!period || !title || !summary) {
        showToast("请填写周期、标题与总结");
        return;
      }
      state.reviews = state.reviews.filter((r) => r.period !== period);
      state.reviews.unshift({ id: `rev_${period}`, period, title, author: "个人复盘", createdAt: new Date().toISOString().slice(0, 16).replace("T", " "), score, summary, highlights: [], warnings: [], actions });
      await persistAll();
      $("reviewDialog").close();
      renderAll();
      showToast("复盘已保存");
    });

    // Savings Goal Dialog
    $("btnAddGoal").addEventListener("click", () => {
      $("goalName").value = "";
      $("goalTarget").value = "";
      $("goalSaved").value = "0";
      $("goalDialog").showModal();
    });
    $("btnSubmitGoal").addEventListener("click", async () => {
      const name = $("goalName").value.trim();
      const target = parseFloat($("goalTarget").value);
      const saved = parseFloat($("goalSaved").value) || 0;
      if (!name || !target) {
        showToast("请填写目标名称和目标金额");
        return;
      }
      const colors = ["var(--sys-green)", "var(--sys-blue)", "var(--sys-purple)", "var(--sys-teal)"];
      const list = [...(state.config.goals || [])];
      list.push({ id: "g_" + Date.now(), name, target, saved, color: colors[list.length % colors.length] });
      state.config.goals = list;
      await persistAll();
      $("goalDialog").close();
      renderGoalsPanel();
      showToast("已添加储蓄目标");
    });

    // Ledger Filters
    $("searchInput").addEventListener("input", (e) => { state.filters.search = e.target.value; renderLedgerTab(getScopedTransactions()); });
    document.querySelectorAll("#typeSegmented .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filters.type = btn.getAttribute("data-type");
        renderLedgerTab(getScopedTransactions());
      });
    });
    $("filterCategory").addEventListener("change", (e) => { state.filters.category = e.target.value; renderLedgerTab(getScopedTransactions()); });
    $("filterFeeling").addEventListener("change", (e) => { state.filters.feeling = e.target.value; renderLedgerTab(getScopedTransactions()); });
    $("sortOrder").addEventListener("change", (e) => { state.filters.sort = e.target.value; renderLedgerTab(getScopedTransactions()); });

    // Storage / Backup Actions
    $("btnExportJsonBackup").addEventListener("click", exportJsonBackup);
    $("btnImportJsonBackup").addEventListener("click", () => $("jsonBackupInput").click());
    $("jsonBackupInput").addEventListener("change", (e) => {
      importJsonBackup(e.target.files[0]);
      e.target.value = "";
    });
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

    // Keyboard Shortcuts (Apple macOS ergonomics: / search, 1-5 tabs)
    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || document.querySelector("dialog[open]")) return;
      if (e.key === "/") {
        e.preventDefault();
        switchTab("ledger");
        setTimeout(() => $("searchInput").focus(), 30);
      } else if (["1", "2", "3", "4", "5"].includes(e.key)) {
        const tabs = ["overview", "insights", "radar", "review", "ledger"];
        switchTab(tabs[Number(e.key) - 1]);
      }
    });
  }

  // Boot
  (async function boot() {
    hydrateStaticIcons();
    loadPrefs();
    await loadInitialData();
    bindEvents();
    renderAll();
  })();
})();
