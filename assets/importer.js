/**
 * PulseLedger Importer — Unified .xlsx / .csv Parser & Smart Classification
 * Uses shared PulseRules (rules/categories.json) + learned config.customRules.
 * Supports: expense, income, refund (offsets original category!), transfer (account -> toAccount).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./rules.js"), null);
  } else {
    root.PulseImporter = factory(root.PulseRules, root.PulseXlsx);
  }
})(typeof globalThis !== "undefined" ? globalThis : window, function (Rules, Xlsx) {
  const LATTE_THRESHOLD_CNY = (Rules && Rules.latteThresholdCny) || 50;
  const EXPENSE_RULES = (Rules && Rules.expenseRules) || [];
  const INCOME_RULES = (Rules && Rules.incomeRules) || [];
  const CATEGORY_MAP = (Rules && Rules.categoryMap) || {};
  const LATTE_KEYWORDS = (Rules && Rules.latteKeywords) || [];
  const DEFAULT_FX = (Rules && Rules.defaultFxRates) || { CNY: 1 };

  function hashId(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return "tx_" + (h >>> 0).toString(16).padStart(8, "0");
  }

  function cleanPlaceholder(val) {
    const s = String(val ?? "").trim();
    return ["/", "-", "--", "无", "null", "None"].includes(s) ? "" : s;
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

  function parseDateCell(rawDate) {
    const s = String(rawDate ?? "").trim();
    if (!s) return null;
    if (/^\d{5}(?:\.\d+)?$/.test(s) && Xlsx && Xlsx.excelSerialToDateTime) {
      const converted = Xlsx.excelSerialToDateTime(s);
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

  function classifyTransaction(type, merchant, note, rawCat, customRules = []) {
    if (type === "transfer") return "转账";
    const blob = `${merchant} ${note} ${rawCat}`.toLowerCase();

    for (const rule of customRules || []) {
      const kw = String(rule.keyword || "").toLowerCase().trim();
      if (kw && blob.includes(kw)) return rule.category || "其他";
    }

    if (type === "income") {
      for (const [cat, kws] of INCOME_RULES) {
        if (kws.some((k) => blob.includes(k))) return cat;
      }
      return rawCat && !["/", "-", "收入", "其它", "其他"].includes(rawCat) ? rawCat : "其他收入";
    }

    // Both expense and refund resolve to the spending category
    if (EXPENSE_RULES.length && EXPENSE_RULES[0][1].some((k) => blob.includes(k))) {
      return "订阅";
    }
    if (rawCat && CATEGORY_MAP[rawCat]) return CATEGORY_MAP[rawCat];
    const knownTargets = new Set([...EXPENSE_RULES.map(([c]) => c), ...Object.values(CATEGORY_MAP)]);
    if (rawCat && knownTargets.has(rawCat)) return rawCat;

    for (const [cat, kws] of EXPENSE_RULES) {
      if (kws.some((k) => blob.includes(k))) return cat;
    }
    if (rawCat && !["", "/", "-", "其它", "其他", "商户消费", "支出", "消费"].includes(rawCat)) {
      return rawCat.slice(0, 8);
    }
    return "其他";
  }

  function parseMatrix(matrix, opts = {}) {
    const {
      fileName = "import",
      fxRates = DEFAULT_FX,
      customRules = [],
      existingIds = new Set(),
    } = opts;

    if (!matrix || !matrix.length) return { imported: [], dupCount: 0 };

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
    const iToAcc = findCol(["账户2", "转入账户", "目标账户", "toaccount", "to_account"]);
    const iStatus = findCol(["当前状态", "交易状态", "状态", "status"]);
    const iFeel = findCol(["感受", "情绪", "feeling"]);
    const iLinked = findCol(["关联账单", "linkedid"]);

    const rates = { ...DEFAULT_FX, ...(fxRates || {}) };
    const imported = [];
    let dupCount = 0;

    for (let r = headerIdx + 1; r < matrix.length; r++) {
      const cols = matrix[r];
      if (!cols || !cols.length) continue;
      const status = iStatus >= 0 ? cols[iStatus] || "" : "";
      const rawType = iType >= 0 ? cols[iType] || "" : "";
      if (/交易关闭|已撤销|失败/.test(status)) continue;
      if (/已退款|退款成功/.test(status) && !/退款/.test(rawType)) continue;
      if (/不计收支|中性交易/.test(rawType)) continue;

      const dt = parseDateCell(iDate >= 0 ? cols[iDate] : "");
      if (!dt) continue;
      const { date, time } = dt;

      const numAmt = parseFloat(((iAmt >= 0 ? cols[iAmt] : "0") || "").replace(/[¥￥$€£,\s]/g, ""));
      if (!numAmt || isNaN(numAmt)) continue;

      let type = "expense";
      if (/转账|还款|提现|transfer/i.test(rawType)) type = "transfer";
      else if (/退款|refund/i.test(rawType)) type = "refund";
      else if (/收入|income|credit|\+/i.test(rawType)) type = "income";
      else if (/支出|expense|debit|-/i.test(rawType)) type = "expense";

      const origAmount = Math.round(Math.abs(numAmt) * 100) / 100;
      const origCurrency = iCur >= 0 && cleanPlaceholder(cols[iCur]) ? cleanPlaceholder(cols[iCur]).toUpperCase() : "CNY";
      const rate = Number(rates[origCurrency]) || 1;
      const amount = Math.round(origAmount * rate * 100) / 100;

      const cMerch = cleanPlaceholder(iMerch >= 0 ? cols[iMerch] : "");
      const cItem = cleanPlaceholder(iItem >= 0 ? cols[iItem] : "");
      const cMemo = cleanPlaceholder(iMemo >= 0 ? cols[iMemo] : "");
      const cNote = cItem && cMemo && cItem !== cMemo ? `${cItem} · ${cMemo}` : (cItem || cMemo);
      const cCat = cleanPlaceholder(iCat >= 0 ? cols[iCat] : "");
      const cAcc = cleanPlaceholder(iAcc >= 0 ? cols[iAcc] : "");
      const cToAcc = cleanPlaceholder(iToAcc >= 0 ? cols[iToAcc] : "");

      let account = cAcc || "默认账户";
      if (account === "默认账户" && /微信/i.test(fileName)) account = "微信";
      else if (account === "默认账户" && /支付宝|alipay/i.test(fileName)) account = "支付宝";

      let toAccount = "";
      let merchant, note, category;
      if (type === "transfer") {
        toAccount = cToAcc || "其他账户";
        merchant = `${account} → ${toAccount}`;
        note = cNote;
        category = "转账";
      } else {
        merchant = cMerch || cNote || cCat || "未命名商户";
        note = cNote && cNote !== merchant ? cNote : (type === "refund" && cCat ? `${cCat}退款冲减` : "");
        category = classifyTransaction(type, merchant, note, cCat, customRules);
      }

      const feeling = cleanPlaceholder(iFeel >= 0 ? cols[iFeel] : "");
      const linkedId = cleanPlaceholder(iLinked >= 0 ? cols[iLinked] : "");

      const tags = [];
      const hr = parseInt(time.split(":")[0], 10);
      if (type === "refund") tags.push("退款冲减");
      else if (type === "transfer") tags.push("账户互转");
      else if (type === "expense") {
        if (hr >= 22 || hr < 5) tags.push("深夜消费");
        if (amount >= 500) tags.push("大额");
        if (category === "订阅") tags.push("固定订阅");
        if (amount <= LATTE_THRESHOLD_CNY && LATTE_KEYWORDS.some((k) => `${merchant} ${note}`.toLowerCase().includes(k))) {
          tags.push("拿铁因子");
        }
      }
      if (origCurrency !== "CNY" && !tags.includes(origCurrency)) tags.push(origCurrency);
      if (/两人|四人|三人|AA|代垫/.test(`${merchant} ${note}`) && !tags.includes("多人分摊")) tags.push("多人分摊");

      const rawId = iId >= 0 ? cleanPlaceholder(cols[iId]) : "";
      const id = rawId && /^qj/.test(rawId) ? rawId : hashId(`${date}|${time}|${type}|${amount.toFixed(2)}|${merchant}|${account}|${toAccount}`);
      if (existingIds.has(id)) {
        dupCount++;
        continue;
      }
      existingIds.add(id);

      imported.push({
        id, date, time, type, amount, origAmount, origCurrency,
        category, subcategory: cCat && cCat !== category ? cCat : "",
        merchant, account, toAccount, note, tags, feeling, linkedId, source: fileName,
      });
    }

    return { imported, dupCount };
  }

  async function extractRowsFromFile(file) {
    const buf = await file.arrayBuffer();
    const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    const isXlsx = /\.xlsx$/i.test(file.name) || (head[0] === 0x50 && head[1] === 0x4b);
    if (/\.xls$/i.test(file.name)) {
      throw new Error("暂不支持旧版二进制 .xls，请另存为 .xlsx 或 .csv 后导入");
    }
    if (isXlsx) {
      if (!Xlsx) throw new Error("XLSX 解析模块未加载");
      return await Xlsx.parseXlsxToRows(buf);
    }
    let text = new TextDecoder("utf-8").decode(buf);
    if ((text.match(/\uFFFD/g) || []).length > 3) {
      try { text = new TextDecoder("gb18030").decode(buf); } catch (_) {}
    }
    const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const sample = lines.slice(0, 40).join("\n");
    const delim = sample.split("\t").length > sample.split(",").length ? "\t" : ",";
    return lines.map((line) => parseCsvLine(line, delim)).filter((row) => row.some((c) => c !== ""));
  }

  // Smart prefill helper: find most frequent historical category, account, currency & median amount for a merchant
  function suggestFromHistory(transactions, merchantName) {
    const q = String(merchantName || "").trim().toLowerCase();
    if (!q) return null;
    const hits = transactions.filter(
      (t) => t.type !== "transfer" && (t.merchant || "").toLowerCase() === q
    );
    if (!hits.length) return null;

    const freq = (arr) => {
      const m = new Map();
      arr.forEach((v) => m.set(v, (m.get(v) || 0) + 1));
      return Array.from(m.entries()).sort((a, b) => b[1] - a[1])[0][0];
    };
    const latest = hits[hits.length - 1];
    return {
      type: freq(hits.map((h) => h.type)),
      category: freq(hits.map((h) => h.category)),
      account: freq(hits.map((h) => h.account)),
      origCurrency: latest.origCurrency || "CNY",
      origAmount: latest.origAmount != null ? latest.origAmount : latest.amount,
    };
  }

  return {
    hashId,
    cleanPlaceholder,
    parseCsvLine,
    parseDateCell,
    classifyTransaction,
    parseMatrix,
    extractRowsFromFile,
    suggestFromHistory,
  };
});
