/**
 * PulseLedger Analytics — Pure Financial Calculation Engine (Browser + Node.js testable)
 * Enforces P0 Data Integrity:
 * - Refunds (type="refund") offset their original spending category and NEVER inflate income
 * - Transfers (type="transfer") update account balances and NEVER affect income or expense
 * - Unified latte threshold from PulseRules (rules/categories.json)
 * - Auto-verifies review action rules against actual ledger behavior
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./rules.js"));
  } else {
    root.PulseAnalytics = factory(root.PulseRules);
  }
})(typeof globalThis !== "undefined" ? globalThis : window, function (Rules) {
  const LATTE_THRESHOLD_CNY = (Rules && Rules.latteThresholdCny) || 50;
  const LATTE_KEYWORDS = (Rules && Rules.latteKeywords) || [];

  function computeTotals(txs) {
    let income = 0;
    let grossExpense = 0;
    let refunds = 0;
    let transfers = 0;
    txs.forEach((t) => {
      const a = Number(t.amount) || 0;
      if (t.type === "income") income += a;
      else if (t.type === "expense") grossExpense += a;
      else if (t.type === "refund") refunds += a;
      else if (t.type === "transfer") transfers += a;
    });
    const expense = Math.max(0, Math.round((grossExpense - refunds) * 100) / 100);
    income = Math.round(income * 100) / 100;
    const net = Math.round((income - expense) * 100) / 100;
    return { income, grossExpense: Math.round(grossExpense * 100) / 100, refunds: Math.round(refunds * 100) / 100, expense, transfers: Math.round(transfers * 100) / 100, net };
  }

  function computeAccountBalances(allDisplayTxs, initialBalancesInDisplayCur = {}) {
    const map = new Map();
    const touch = (acc) => {
      const key = acc || "默认账户";
      if (!map.has(key)) map.set(key, { account: key, balance: 0, income: 0, expense: 0, transferNet: 0, txCount: 0 });
      return map.get(key);
    };

    Object.entries(initialBalancesInDisplayCur || {}).forEach(([acc, val]) => {
      const row = touch(acc);
      row.balance += Number(val) || 0;
    });

    allDisplayTxs.forEach((t) => {
      const a = Number(t.amount) || 0;
      const src = touch(t.account);
      src.txCount++;
      if (t.type === "income") {
        src.balance += a;
        src.income += a;
      } else if (t.type === "expense") {
        src.balance -= a;
        src.expense += a;
      } else if (t.type === "refund") {
        src.balance += a;
        src.expense -= a;
      } else if (t.type === "transfer") {
        src.balance -= a;
        src.transferNet -= a;
        const dst = touch(t.toAccount || "其他账户");
        dst.balance += a;
        dst.transferNet += a;
        dst.txCount++;
      }
    });

    return Array.from(map.values())
      .map((r) => ({ ...r, balance: Math.round(r.balance * 100) / 100 }))
      .sort((a, b) => b.balance - a.balance);
  }

  function computeMonthlySeries(allDisplayTxs) {
    const map = new Map();
    allDisplayTxs.forEach((t) => {
      const m = (t.date || "").slice(0, 7);
      if (!m) return;
      if (!map.has(m)) map.set(m, { month: m, income: 0, grossExpense: 0, refunds: 0, expense: 0, net: 0 });
      const row = map.get(m);
      const a = Number(t.amount) || 0;
      if (t.type === "income") row.income += a;
      else if (t.type === "expense") row.grossExpense += a;
      else if (t.type === "refund") row.refunds += a;
      row.expense = Math.max(0, Math.round((row.grossExpense - row.refunds) * 100) / 100);
      row.net = Math.round((row.income - row.expense) * 100) / 100;
    });
    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
  }

  function computeCategoryBreakdown(txs) {
    const map = new Map();
    txs.forEach((t) => {
      if (t.type !== "expense" && t.type !== "refund") return;
      if (!map.has(t.category)) map.set(t.category, { category: t.category, gross: 0, refunded: 0, amount: 0, count: 0 });
      const row = map.get(t.category);
      const a = Number(t.amount) || 0;
      if (t.type === "expense") {
        row.gross += a;
        row.count += 1;
      } else {
        row.refunded += a;
      }
      row.amount = Math.max(0, Math.round((row.gross - row.refunded) * 100) / 100);
    });
    const list = Array.from(map.values())
      .filter((x) => x.amount > 0)
      .sort((a, b) => b.amount - a.amount);
    const total = Math.round(list.reduce((s, x) => s + x.amount, 0) * 100) / 100;
    return { list, total };
  }

  function computeDailySeries(txs, period) {
    const relevant = txs.filter((t) => t.type !== "transfer");
    if (!relevant.length) return [];
    const byDate = new Map();
    relevant.forEach((t) => {
      if (t.type !== "expense" && t.type !== "refund") return;
      if (!byDate.has(t.date)) byDate.set(t.date, { amount: 0, count: 0 });
      const row = byDate.get(t.date);
      if (t.type === "expense") {
        row.amount += Number(t.amount) || 0;
        row.count += 1;
      } else {
        row.amount -= Number(t.amount) || 0;
      }
    });

    const dates = relevant.map((t) => t.date).filter(Boolean).sort();
    let startStr = dates[0];
    let endStr = dates[dates.length - 1];
    if (/^\d{4}-\d{2}$/.test(period || "")) {
      const [y, m] = period.split("-").map(Number);
      startStr = `${period}-01`;
      const lastDay = new Date(y, m, 0).getDate();
      const maxTxDay = Number(endStr.slice(8, 10)) || lastDay;
      endStr = `${period}-${String(Math.min(lastDay, maxTxDay)).padStart(2, "0")}`;
    }

    const out = [];
    const curD = new Date(startStr + "T00:00:00");
    const endD = new Date(endStr + "T00:00:00");
    let guard = 0;
    while (curD <= endD && guard++ < 400) {
      const ds = `${curD.getFullYear()}-${String(curD.getMonth() + 1).padStart(2, "0")}-${String(curD.getDate()).padStart(2, "0")}`;
      const hit = byDate.get(ds) || { amount: 0, count: 0 };
      out.push({ date: ds, amount: Math.max(0, Math.round(hit.amount * 100) / 100), count: hit.count, ma7: 0 });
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

  function computeLatteFactor(txs, thresholdDisplay = LATTE_THRESHOLD_CNY) {
    const hits = txs.filter((t) => {
      if (t.type !== "expense") return false;
      if (t.amount > thresholdDisplay) return false;
      if ((t.tags || []).includes("拿铁因子")) return true;
      const blob = `${t.merchant} ${t.note}`.toLowerCase();
      return LATTE_KEYWORDS.some((k) => blob.includes(k));
    });

    const total = Math.round(hits.reduce((s, t) => s + t.amount, 0) * 100) / 100;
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
    return { count: hits.length, total, monthlyAvg, annual, fv5y, topMerchants, threshold: thresholdDisplay };
  }

  function computeHealthMetrics(txs, daily, subs, monthlyBudgetDisplay) {
    const { income, expense } = computeTotals(txs);
    const monthsCount = Math.max(1, new Set(txs.map((t) => t.date.slice(0, 7))).size);
    const budgetTotal = (Number(monthlyBudgetDisplay) || 8000) * monthsCount;

    const savingsRate = income > 0 ? (income - expense) / income : 0;
    const savingsScore = Math.round(Math.max(10, Math.min(100, savingsRate * 165 + 20)));

    const budgetRatio = budgetTotal > 0 ? expense / budgetTotal : 1;
    const budgetScore = Math.round(budgetRatio <= 0.85 ? 95 : budgetRatio <= 1 ? 82 : Math.max(15, 82 - (budgetRatio - 1) * 120));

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

  // Auto-verify review action rules against actual ledger data
  function evaluateActionRule(rule, allRawCnyTxs, periodStr) {
    if (!rule || !rule.metric) return null;
    const scoped = periodStr ? allRawCnyTxs.filter((t) => (t.date || "").startsWith(periodStr)) : allRawCnyTxs;
    const daily = computeDailySeries(scoped, periodStr);
    const metric = rule.metric;
    const target = Number(rule.target) || 0;
    const op = rule.op || "<=";

    let actual = 0;
    let unit = "";
    if (metric === "zero_spend_days") {
      actual = computeNoSpendStats(daily).totalZero;
      unit = "天";
    } else if (metric === "no_takeout_days") {
      const takeoutDays = new Set(
        scoped
          .filter((t) => t.type === "expense" && /外卖|美团外卖|饿了么/.test(`${t.merchant} ${t.note}`))
          .map((t) => t.date)
      );
      actual = Math.max(0, daily.length - takeoutDays.size);
      unit = "天";
    } else if (metric === "max_category_spend") {
      const cat = rule.category || "";
      const exp = scoped.filter((t) => t.type === "expense" && t.category === cat).reduce((s, t) => s + t.amount, 0);
      const ref = scoped.filter((t) => t.type === "refund" && t.category === cat).reduce((s, t) => s + t.amount, 0);
      actual = Math.round(Math.max(0, exp - ref) * 100) / 100;
      unit = "¥";
    } else if (metric === "max_late_night_count") {
      actual = scoped.filter((t) => t.type === "expense" && (t.tags || []).includes("深夜消费")).length;
      unit = "笔";
    } else if (metric === "max_latte_count") {
      actual = computeLatteFactor(scoped, LATTE_THRESHOLD_CNY).count;
      unit = "笔";
    } else {
      return null;
    }

    const passed = op === ">=" ? actual >= target : actual <= target;
    return { metric, actual, target, op, unit, passed };
  }

  function computeMonthEndChecklist(txs, largeThresholdDisplay = 200) {
    const unclassified = txs.filter((t) => t.type === "expense" && t.category === "其他");
    const unnotedLarge = txs.filter((t) => t.type === "expense" && t.amount >= largeThresholdDisplay && !t.note);
    return { unclassifiedCount: unclassified.length, unnotedLargeCount: unnotedLarge.length };
  }

  function computeUpcomingRecurring(templates, allTxs, todayStr) {
    if (!Array.isArray(templates) || !templates.length) return [];
    const today = todayStr ? new Date(todayStr + "T00:00:00") : new Date();
    const ym = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    const dayNow = today.getDate();

    return templates.map((tpl) => {
      const recId = `rec_${ym}_${tpl.id}`;
      const posted = allTxs.some((t) => t.id === recId);
      const dueDay = Math.max(1, Math.min(28, Number(tpl.dayOfMonth) || 1));
      const daysUntil = dueDay - dayNow;
      const dueSoon = !posted && daysUntil >= -5 && daysUntil <= 3;
      return { ...tpl, recId, ym, dueDay, daysUntil, posted, dueSoon };
    });
  }

  return {
    LATTE_THRESHOLD_CNY,
    computeTotals,
    computeAccountBalances,
    computeMonthlySeries,
    computeCategoryBreakdown,
    computeDailySeries,
    computeNoSpendStats,
    computeBioClock,
    detectSubscriptions,
    computeLatteFactor,
    computeHealthMetrics,
    evaluateActionRule,
    computeMonthEndChecklist,
    computeUpcomingRecurring,
  };
});
