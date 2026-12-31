#!/usr/bin/env python3
"""
PulseLedger Zero-Dependency MCP Server (JSON-RPC 2.0 over stdio)
----------------------------------------------------------------
Exposes PulseLedger's local accounting & reflection engine directly to MCP-compatible
AI assistants (Antigravity, Claude Desktop, Cursor, etc.) with ZERO external packages.

Tools exposed:
- pulse_summary: Get structured monthly/all-time financial summary & account balances
- pulse_import: Import a local .xlsx or .csv mobile bill export with auto-dedup
- pulse_add_transaction: Record an expense, income, refund, or account transfer
- pulse_review_add: Write a periodic AI review + verifiable action checklist
- pulse_verify_actions: Auto-verify review action rules against actual ledger data
- pulse_learn_rule: Persist a keyword -> category rule and optionally backfill history
- pulse_check_privacy: Verify zero personal ledger files are tracked by Git
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ledger_cli as cli

SERVER_INFO = {"name": "pulse-ledger", "version": "2.1.0"}
PROTOCOL_VERSION = "2024-11-05"

TOOLS = [
    {
        "name": "pulse_summary",
        "description": "Get structured financial summary (net of refunds, excluding transfers, account balances, unclassified count).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "month": {"type": "string", "description": "Optional YYYY-MM filter; omit for all-time."}
            },
        },
    },
    {
        "name": "pulse_import",
        "description": "Import a local .xlsx or .csv bill export (QianJi, WeChat, Alipay, generic) into local data/ledger.jsonl.",
        "inputSchema": {
            "type": "object",
            "required": ["file_path"],
            "properties": {
                "file_path": {"type": "string", "description": "Absolute local path to .xlsx or .csv file"},
                "source": {"type": "string", "description": "Optional source label"},
            },
        },
    },
    {
        "name": "pulse_add_transaction",
        "description": "Add a single transaction (expense, income, refund, or transfer) in any currency.",
        "inputSchema": {
            "type": "object",
            "required": ["date", "type", "amount"],
            "properties": {
                "date": {"type": "string", "description": "YYYY-MM-DD"},
                "time": {"type": "string", "description": "HH:MM"},
                "type": {"type": "string", "enum": ["expense", "income", "refund", "transfer"]},
                "amount": {"type": "number"},
                "currency": {"type": "string", "description": "ISO currency code e.g. CNY, EUR, USD, GBP, CHF"},
                "category": {"type": "string"},
                "merchant": {"type": "string"},
                "account": {"type": "string"},
                "to_account": {"type": "string"},
                "note": {"type": "string"},
            },
        },
    },
    {
        "name": "pulse_review_add",
        "description": "Write a monthly AI reflection review with highlights, warnings, and verifiable action checklist.",
        "inputSchema": {
            "type": "object",
            "required": ["period", "title", "summary"],
            "properties": {
                "period": {"type": "string", "description": "YYYY-MM"},
                "title": {"type": "string"},
                "summary": {"type": "string"},
                "score": {"type": "integer"},
                "highlights": {"type": "array", "items": {"type": "string"}},
                "warnings": {"type": "array", "items": {"type": "string"}},
                "actions": {"type": "array", "description": "Strings or {text, rule} objects"},
            },
        },
    },
    {
        "name": "pulse_verify_actions",
        "description": "Automatically check review action rules (zero_spend_days, no_takeout_days, max_category_spend, max_late_night_count, max_latte_count) against actual ledger.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "month": {"type": "string", "description": "Optional YYYY-MM period to evaluate"}
            },
        },
    },
    {
        "name": "pulse_learn_rule",
        "description": "Save a learned merchant/note keyword -> category rule into config.json and optionally reclassify history.",
        "inputSchema": {
            "type": "object",
            "required": ["keyword", "category"],
            "properties": {
                "keyword": {"type": "string"},
                "category": {"type": "string"},
                "apply": {"type": "boolean", "description": "Also reclassify matching historical transactions"},
            },
        },
    },
    {
        "name": "pulse_check_privacy",
        "description": "Check that zero private ledger files or raw CSV/XLSX exports are tracked by Git.",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def execute_tool(name, args):
    args = args or {}
    if name == "pulse_summary":
        return cli.compute_summary_dict(cli.load_ledger(), cli.load_config(), args.get("month"))

    if name == "pulse_import":
        config = cli.load_config()
        existing = cli.load_ledger()
        ids = {r["id"] for r in existing}
        new_recs, skipped = cli.parse_csv_file(args["file_path"], config, args.get("source"))
        added, dup = 0, 0
        for rec in new_recs:
            if rec["id"] in ids:
                dup += 1
            else:
                existing.append(rec)
                ids.add(rec["id"])
                added += 1
        cli.save_ledger(existing)
        total = cli.build_bundle(transactions=existing, config=config)
        return {"status": "ok", "added": added, "duplicates_skipped": dup, "rows_ignored": skipped, "total_records": total}

    if name == "pulse_add_transaction":
        config = cli.load_config()
        existing = cli.load_ledger()
        date_str, time_str = cli.parse_datetime_fields(f"{args['date']} {args.get('time', '12:00')}")
        fx = config.get("fxRates") or cli.DEFAULT_FX_RATES
        cur = (args.get("currency") or "CNY").upper()
        orig_amt = round(abs(float(args["amount"])), 2)
        amt = round(orig_amt * float(fx.get(cur, 1.0)), 2)
        tx_type = args["type"]
        account = args.get("account") or "微信"
        to_account = args.get("to_account") or ""
        merchant = args.get("merchant") or (f"{account} → {to_account}" if tx_type == "transfer" else "未命名商户")
        note = args.get("note") or ""
        category = "转账" if tx_type == "transfer" else (args.get("category") or cli.classify_transaction(tx_type, merchant, note, "", config))
        tags = cli.auto_tags(date_str, time_str, tx_type, amt, category, merchant, note)
        if cur != "CNY" and cur not in tags:
            tags.append(cur)
        tx_id = cli.make_tx_id(date_str, time_str, tx_type, amt, merchant, account, to_account)
        rec = {
            "id": tx_id, "date": date_str, "time": time_str, "type": tx_type,
            "amount": amt, "origAmount": orig_amt, "origCurrency": cur,
            "category": category, "subcategory": "", "merchant": merchant,
            "account": account, "toAccount": to_account, "note": note,
            "tags": tags, "feeling": "", "linkedId": "", "source": "mcp",
        }
        existing = [r for r in existing if r["id"] != tx_id]
        existing.append(rec)
        cli.save_ledger(existing)
        cli.build_bundle(transactions=existing, config=config)
        return {"status": "ok", "record": rec}

    if name == "pulse_review_add":
        reviews = cli.load_reviews()
        period = args["period"]
        actions = []
        for idx, a in enumerate(args.get("actions") or []):
            if isinstance(a, str):
                actions.append({"id": f"{period}_a{idx+1}", "text": a, "done": False})
            elif isinstance(a, dict):
                item = {"id": a.get("id", f"{period}_a{idx+1}"), "text": a.get("text", ""), "done": bool(a.get("done", False))}
                if "rule" in a:
                    item["rule"] = a["rule"]
                actions.append(item)
        entry = {
            "id": f"rev_{period}", "period": period, "title": args["title"],
            "author": "AI 复盘教练 (MCP)", "createdAt": cli.datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
            "score": int(args.get("score", 80)), "summary": args["summary"],
            "highlights": args.get("highlights") or [], "warnings": args.get("warnings") or [],
            "actions": actions, "userNote": "",
        }
        reviews = [r for r in reviews if r.get("period") != period]
        reviews.append(entry)
        cli.save_reviews(reviews)
        cli.build_bundle(reviews=reviews)
        return {"status": "ok", "review": entry}

    if name == "pulse_verify_actions":
        records = cli.load_ledger()
        reviews = cli.load_reviews()
        results = []
        changed = False
        for rev in reviews:
            period = args.get("month") or rev.get("period")
            scoped = [r for r in records if r.get("date", "").startswith(period)]
            for act in rev.get("actions", []):
                if "rule" in act:
                    ev = cli.evaluate_action_rule(act["rule"], scoped, period)
                    if ev:
                        act["autoCheck"] = ev
                        if ev["passed"] and not act.get("done"):
                            act["done"] = True
                        changed = True
                        results.append({"period": rev.get("period"), "action": act["text"], **ev})
        if changed:
            cli.save_reviews(reviews)
            cli.build_bundle(reviews=reviews)
        return {"status": "ok", "verified": results}

    if name == "pulse_learn_rule":
        config = cli.load_config()
        kw = args["keyword"].strip()
        cat = args["category"].strip()
        rules = [r for r in config.get("customRules", []) if r.get("keyword", "").lower() != kw.lower()]
        rules.insert(0, {"keyword": kw, "category": cat, "createdAt": cli.datetime.datetime.now().strftime("%Y-%m-%d")})
        config["customRules"] = rules
        cli.save_config(config)
        updated = 0
        records = cli.load_ledger()
        if args.get("apply"):
            for r in records:
                if r.get("type") in ("expense", "refund") and kw.lower() in f"{r.get('merchant','')} {r.get('note','')}".lower():
                    if r.get("category") != cat:
                        r["category"] = cat
                        updated += 1
            if updated:
                cli.save_ledger(records)
        cli.build_bundle(transactions=records, config=config)
        return {"status": "ok", "rule": {"keyword": kw, "category": cat}, "historical_updated": updated}

    if name == "pulse_check_privacy":
        return cli.check_privacy_dict()

    raise ValueError(f"Unknown tool: {name}")


def handle_request(req):
    req_id = req.get("id")
    method = req.get("method")
    params = req.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        }
    if method == "notifications/initialized":
        return None
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        tname = params.get("name")
        targs = params.get("arguments") or {}
        try:
            out = execute_tool(tname, targs)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(out, ensure_ascii=False, indent=2)}],
                    "isError": False,
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": f"Error: {exc}"}],
                    "isError": True,
                },
            }
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}


def main():
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            resp = handle_request(req)
            if resp is not None:
                sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
                sys.stdout.flush()
        except Exception as exc:
            err = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": str(exc)}}
            sys.stdout.write(json.dumps(err, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
