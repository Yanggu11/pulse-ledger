#!/usr/bin/env node
/**
 * PulseLedger Frontend Unit Tests (Node.js built-in assert, zero dependencies)
 * Verifies assets/rules.js, assets/importer.js, and assets/analytics.js.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Rules = require("../assets/rules.js");
const Importer = require("../assets/importer.js");
const Analytics = require("../assets/analytics.js");

// 1. P0-1: Buy 300, Refund 300 -> net expense 0, income 0
{
  const txs = [
    { id: "a", date: "2026-12-07", time: "12:00", type: "expense", amount: 300, category: "购物", merchant: "优衣库", account: "微信", tags: [] },
    { id: "b", date: "2026-12-08", time: "15:00", type: "refund", amount: 300, category: "购物", merchant: "优衣库", account: "微信", tags: ["退款冲减"] },
  ];
  const tot = Analytics.computeTotals(txs);
  assert.equal(tot.income, 0);
  assert.equal(tot.expense, 0);
  assert.equal(tot.refunds, 300);
  const cats = Analytics.computeCategoryBreakdown(txs);
  assert.equal(cats.total, 0);
  assert.equal(cats.list.length, 0);
}

// 2. P0-2: Transfer preserves account balances without affecting income/expense
{
  const txs = [
    { id: "i1", date: "2026-12-01", time: "09:00", type: "income", amount: 5000, category: "工资", merchant: "发薪", account: "银行卡", tags: [] },
    { id: "t1", date: "2026-12-02", time: "10:00", type: "transfer", amount: 1200, category: "转账", merchant: "银行卡 → Revolut", account: "银行卡", toAccount: "Revolut", tags: [] },
  ];
  const tot = Analytics.computeTotals(txs);
  assert.equal(tot.income, 5000);
  assert.equal(tot.expense, 0);
  assert.equal(tot.transfers, 1200);
  const balances = Object.fromEntries(Analytics.computeAccountBalances(txs, { Revolut: 300 }).map((b) => [b.account, b.balance]));
  assert.equal(balances["银行卡"], 3800);
  assert.equal(balances["Revolut"], 1500);
}

// 3. P0-4: Unified latte threshold === 50 CNY
{
  assert.equal(Rules.latteThresholdCny, 50);
  const txs = [
    { id: "c1", date: "2026-12-01", type: "expense", amount: 49, category: "餐饮", merchant: "瑞幸咖啡", note: "", tags: [] },
    { id: "c2", date: "2026-12-02", type: "expense", amount: 51, category: "餐饮", merchant: "瑞幸咖啡", note: "", tags: [] },
  ];
  const latte = Analytics.computeLatteFactor(txs, Rules.latteThresholdCny);
  assert.equal(latte.count, 1);
  assert.equal(latte.total, 49);
}

// 4. P1: Importer parses refund, transfer, multi-currency, and learned custom rule
{
  const matrix = [
    ["ID", "时间", "分类", "类型", "金额", "币种", "账户1", "账户2", "备注"],
    ["qj1", "2026-12-10 10:00", "其它", "支出", "10", "EUR", "Revolut", "", "极客咖啡豆"],
    ["qj2", "2026-12-11 10:00", "旅行", "退款", "10", "EUR", "Revolut", "", "押金"],
    ["qj3", "2026-12-12 10:00", "其它", "转账", "20", "EUR", "BNP", "Revolut", ""],
  ];
  const { imported } = Importer.parseMatrix(matrix, {
    fxRates: { CNY: 1, EUR: 8 },
    customRules: [{ keyword: "极客咖啡豆", category: "餐饮" }],
  });
  assert.equal(imported.length, 3);
  assert.equal(imported[0].category, "餐饮");
  assert.equal(imported[0].amount, 80);
  assert.equal(imported[1].type, "refund");
  assert.equal(imported[1].category, "旅行");
  assert.equal(imported[2].type, "transfer");
  assert.equal(imported[2].toAccount, "Revolut");
}

// 5. P1: Smart prefill & Action rule verification
{
  const history = [
    { type: "expense", merchant: "瑞幸咖啡", category: "餐饮", account: "微信", origCurrency: "CNY", origAmount: 19.9, amount: 19.9 },
  ];
  const sug = Importer.suggestFromHistory(history, "瑞幸咖啡");
  assert.equal(sug.category, "餐饮");
  assert.equal(sug.account, "微信");
  assert.equal(sug.origAmount, 19.9);

  const ev = Analytics.evaluateActionRule(
    { metric: "max_category_spend", category: "餐饮", target: 100, op: "<=" },
    [{ date: "2026-12-01", type: "expense", amount: 80, category: "餐饮", merchant: "食堂", note: "", tags: [] }],
    "2026-12"
  );
  assert.equal(ev.passed, true);
  assert.equal(ev.actual, 80);
}

console.log("ALL FRONTEND UNIT TESTS PASSED!");
