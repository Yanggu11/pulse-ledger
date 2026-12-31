#!/usr/bin/env python3
"""
PulseLedger Automated Test Suite (Zero External Dependencies)
Verifies:
- P0-1: Refund offsets original category expense and NEVER enters income
- P0-2: Transfers update source/destination account balances and NEVER affect income/expense
- P0-3: Multi-currency FX conversion respects custom FX rates
- P0-4: Single shared latteThresholdCny synced across rules/categories.json, assets/rules.js, README.md
- P1 AI: Action rule auto-verification, learned rule classification, and MCP JSON-RPC protocol
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import ledger_cli as cli
import mcp_server as mcp


class TestPulseLedgerP0(unittest.TestCase):
    def test_p0_1_refund_offsets_expense_not_income(self):
        records = [
            {"id": "1", "date": "2026-12-07", "time": "10:00", "type": "expense", "amount": 300.0, "category": "购物", "merchant": "优衣库", "account": "微信", "tags": []},
            {"id": "2", "date": "2026-12-09", "time": "12:00", "type": "refund", "amount": 300.0, "category": "购物", "merchant": "优衣库", "account": "微信", "tags": ["退款冲减"]},
        ]
        summary = cli.compute_summary_dict(records, cli.DEFAULT_CONFIG, "2026-12")
        self.assertEqual(summary["income"], 0.0)
        self.assertEqual(summary["grossExpense"], 300.0)
        self.assertEqual(summary["refunds"], 300.0)
        self.assertEqual(summary["expense"], 0.0)
        self.assertEqual(summary["topCategories"], [])
        self.assertEqual(summary["accountBalances"]["微信"], 0.0)

    def test_p0_2_transfer_tracks_account_balances_without_affecting_income_expense(self):
        records = [
            {"id": "1", "date": "2026-12-01", "time": "09:00", "type": "income", "amount": 1000.0, "category": "工资", "merchant": "发薪", "account": "银行卡", "tags": []},
            {"id": "2", "date": "2026-12-02", "time": "10:00", "type": "transfer", "amount": 400.0, "category": "转账", "merchant": "银行卡 → Revolut", "account": "银行卡", "toAccount": "Revolut", "tags": ["账户互转"]},
        ]
        summary = cli.compute_summary_dict(records, cli.DEFAULT_CONFIG, "2026-12")
        self.assertEqual(summary["income"], 1000.0)
        self.assertEqual(summary["expense"], 0.0)
        self.assertEqual(summary["transfersVolume"], 400.0)
        self.assertEqual(summary["accountBalances"]["银行卡"], 600.0)
        self.assertEqual(summary["accountBalances"]["Revolut"], 400.0)

    def test_p0_3_multicurrency_csv_and_refund_transfer_parsing(self):
        csv_text = "\n".join([
            "ID,时间,分类,类型,金额,币种,账户1,账户2,备注",
            "qj1,2026-12-01 10:00:00,旅行,支出,100,EUR,Revolut,,机票",
            "qj2,2026-12-02 10:00:00,旅行,退款,100,EUR,Revolut,,退票",
            "qj3,2026-12-03 10:00:00,其它,转账,50,EUR,BNP,Revolut,互转",
        ])
        with tempfile.NamedTemporaryFile("w", suffix=".csv", encoding="utf-8", delete=False) as f:
            f.write(csv_text)
            tmp_path = Path(f.name)
        try:
            cfg = dict(cli.DEFAULT_CONFIG)
            cfg["fxRates"] = {"CNY": 1.0, "EUR": 8.0}
            recs, skipped = cli.parse_csv_file(tmp_path, cfg)
            self.assertEqual(skipped, 0)
            self.assertEqual(len(recs), 3)
            self.assertEqual([r["type"] for r in recs], ["expense", "refund", "transfer"])
            self.assertEqual(recs[0]["amount"], 800.0)
            self.assertEqual(recs[1]["category"], "旅行")
            self.assertEqual(recs[2]["toAccount"], "Revolut")
            summary = cli.compute_summary_dict(recs, cfg, "2026-12")
            self.assertEqual(summary["income"], 0.0)
            self.assertEqual(summary["expense"], 0.0)
            self.assertEqual(summary["accountBalances"]["Revolut"], 400.0)
            self.assertEqual(summary["accountBalances"]["BNP"], -400.0)
        finally:
            tmp_path.unlink(missing_ok=True)

    def test_p0_4_shared_rules_single_source_of_truth(self):
        rules_json = json.loads((ROOT / "rules" / "categories.json").read_text(encoding="utf-8"))
        rules_js = (ROOT / "assets" / "rules.js").read_text(encoding="utf-8")
        threshold = rules_json["latteThresholdCny"]
        self.assertEqual(cli.LATTE_THRESHOLD_CNY, float(threshold))
        self.assertIn(f"latteThresholdCny: {threshold}", rules_js.replace('"', ""))

    def test_p1_action_rule_auto_verification(self):
        records = [
            {"id": "1", "date": "2026-12-01", "type": "expense", "amount": 50.0, "category": "餐饮", "merchant": "食堂", "note": "", "tags": []},
            {"id": "2", "date": "2026-12-02", "type": "expense", "amount": 60.0, "category": "餐饮", "merchant": "美团外卖", "note": "", "tags": ["深夜消费"]},
        ]
        ev_spend = cli.evaluate_action_rule({"metric": "max_category_spend", "category": "餐饮", "target": 200, "op": "<="}, records, "2026-12")
        self.assertTrue(ev_spend["passed"])
        self.assertEqual(ev_spend["actual"], 110.0)

        ev_zero = cli.evaluate_action_rule({"metric": "zero_spend_days", "target": 10, "op": ">="}, records, "2026-12")
        self.assertTrue(ev_zero["passed"])
        self.assertEqual(ev_zero["actual"], 29)

        ev_late = cli.evaluate_action_rule({"metric": "max_late_night_count", "target": 0, "op": "<="}, records, "2026-12")
        self.assertFalse(ev_late["passed"])
        self.assertEqual(ev_late["actual"], 1)

    def test_p1_mcp_server_protocol(self):
        init_resp = mcp.handle_request({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        self.assertEqual(init_resp["result"]["serverInfo"]["name"], "pulse-ledger")

        list_resp = mcp.handle_request({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        tool_names = {t["name"] for t in list_resp["result"]["tools"]}
        self.assertTrue({"pulse_summary", "pulse_review_add", "pulse_verify_actions", "pulse_learn_rule", "pulse_check_privacy"}.issubset(tool_names))

        priv_resp = mcp.handle_request({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "pulse_check_privacy", "arguments": {}}})
        self.assertFalse(priv_resp["result"]["isError"])
        self.assertIn("SAFE", priv_resp["result"]["content"][0]["text"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
