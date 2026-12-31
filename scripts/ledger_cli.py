#!/usr/bin/env python3
"""
PulseLedger CLI v2.1 (Zero-Dependency, Python 3 Standard Library Only)
----------------------------------------------------------------------
- Loads unified classification rules & thresholds from rules/categories.json
- Supports expense, income, refund (offsets original category expense!), and transfer (tracks account balances!)
- Native .xlsx & .csv parser (QianJi, WeChat Pay, Alipay, Shark, generic)
- Multi-currency FX conversion (CNY/EUR/CHF/GBP/USD/HKD/JPY)
- AI workflow commands: import, add, summary, review-add, verify-actions, learn-rule, sync-rules, check-privacy, serve
"""

import argparse
import csv
import datetime
import hashlib
import io
import json
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
RULES_PATH = ROOT_DIR / "rules" / "categories.json"
RULES_JS_PATH = ROOT_DIR / "assets" / "rules.js"
DATA_DIR = ROOT_DIR / "data"
LEDGER_PATH = DATA_DIR / "ledger.jsonl"
REVIEWS_PATH = DATA_DIR / "reviews.json"
CONFIG_PATH = DATA_DIR / "config.json"
BUNDLE_PATH = DATA_DIR / "bundle.js"


def load_shared_rules():
    if RULES_PATH.exists():
        return json.loads(RULES_PATH.read_text(encoding="utf-8"))
    return {
        "version": "2.1.0",
        "latteThresholdCny": 50,
        "defaultFxRates": {"CNY": 1.0, "RMB": 1.0, "EUR": 7.8, "CHF": 8.3, "GBP": 9.2, "USD": 7.25},
        "expenseRules": [],
        "incomeRules": [],
        "categoryMap": {},
        "latteKeywords": [],
    }


SHARED_RULES = load_shared_rules()
DEFAULT_FX_RATES = dict(SHARED_RULES.get("defaultFxRates", {"CNY": 1.0}))
LATTE_THRESHOLD_CNY = float(SHARED_RULES.get("latteThresholdCny", 50))
CATEGORY_RULES = [tuple(x) for x in SHARED_RULES.get("expenseRules", [])]
INCOME_KEYWORDS = [tuple(x) for x in SHARED_RULES.get("incomeRules", [])]
CATEGORY_MAP = dict(SHARED_RULES.get("categoryMap", {}))
LATTE_KEYWORDS = list(SHARED_RULES.get("latteKeywords", []))

DEFAULT_CONFIG = {
    "currency": "¥",
    "baseCurrency": "CNY",
    "fxRates": DEFAULT_FX_RATES,
    "monthlyBudget": 8000,
    "monthlyIncome": 12000,
    "workHoursPerMonth": 176,
    "hourlyWage": 68.18,
    "categoryBudgets": {
        "餐饮": 2000,
        "旅行": 2500,
        "居住": 2500,
        "购物": 1200,
        "交通": 400,
        "娱乐": 500,
        "订阅": 200,
        "学习": 600,
        "社交": 800,
        "医疗": 300,
    },
    "accountInitialBalances": {},
    "recurringTemplates": [],
    "customRules": [],
    "userName": "本地账本",
}


def ensure_data_dir():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not CONFIG_PATH.exists():
        CONFIG_PATH.write_text(json.dumps(DEFAULT_CONFIG, ensure_ascii=False, indent=2), encoding="utf-8")
    if not REVIEWS_PATH.exists():
        REVIEWS_PATH.write_text(json.dumps([], ensure_ascii=False, indent=2), encoding="utf-8")
    if not LEDGER_PATH.exists():
        LEDGER_PATH.write_text("", encoding="utf-8")


def load_config():
    ensure_data_dir()
    try:
        cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        merged = dict(DEFAULT_CONFIG)
        merged.update(cfg)
        fx = dict(DEFAULT_FX_RATES)
        fx.update(cfg.get("fxRates") or {})
        merged["fxRates"] = fx
        return merged
    except Exception:
        return dict(DEFAULT_CONFIG)


def save_config(cfg):
    ensure_data_dir()
    CONFIG_PATH.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")


def load_ledger():
    ensure_data_dir()
    records = []
    with LEDGER_PATH.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    records.sort(key=lambda r: (r.get("date", ""), r.get("time", ""), r.get("id", "")))
    return records


def save_ledger(records):
    ensure_data_dir()
    records.sort(key=lambda r: (r.get("date", ""), r.get("time", ""), r.get("id", "")))
    with LEDGER_PATH.open("w", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n")


def load_reviews():
    ensure_data_dir()
    try:
        return json.loads(REVIEWS_PATH.read_text(encoding="utf-8"))
    except Exception:
        return []


def save_reviews(reviews):
    ensure_data_dir()
    reviews.sort(key=lambda r: r.get("period", ""), reverse=True)
    REVIEWS_PATH.write_text(json.dumps(reviews, ensure_ascii=False, indent=2), encoding="utf-8")


def make_tx_id(date_str, time_str, tx_type, amount, merchant, account, to_account=""):
    raw = f"{date_str}|{time_str}|{tx_type}|{amount:.2f}|{merchant.strip()}|{account.strip()}|{to_account.strip()}"
    return "tx_" + hashlib.sha1(raw.encode("utf-8")).hexdigest()[:12]


def clean_amount(val):
    if val is None:
        return 0.0
    s = re.sub(r"[¥￥$€£,\s]", "", str(val).strip())
    if not s:
        return 0.0
    try:
        return float(s)
    except ValueError:
        m = re.search(r"-?\d+(?:\.\d+)?", s)
        return float(m.group(0)) if m else 0.0


def _clean_placeholder(val):
    s = (val or "").strip()
    return "" if s in ("/", "-", "--", "无", "null", "None") else s


def excel_serial_to_datetime(serial):
    try:
        n = float(serial)
    except (TypeError, ValueError):
        return "", "12:00"
    if not (25000 <= n <= 75000):
        return "", "12:00"
    whole_days = int(n)
    frac_day = n - whole_days
    base = datetime.datetime(1899, 12, 30) + datetime.timedelta(days=whole_days, seconds=round(frac_day * 86400))
    return base.strftime("%Y-%m-%d"), base.strftime("%H:%M")


def parse_datetime_fields(raw_dt):
    s = str(raw_dt or "").strip()
    if not s:
        return "", "12:00"
    if re.match(r"^\d{5}(?:\.\d+)?$", s):
        d, t = excel_serial_to_datetime(s)
        if d:
            return d, t
    s = s.replace("/", "-").replace("年", "-").replace("月", "-").replace("日", "")
    s = re.sub(r"\s+", " ", s).strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d", "%Y%m%d %H:%M:%S", "%Y%m%d"):
        try:
            dt = datetime.datetime.strptime(s, fmt)
            return dt.strftime("%Y-%m-%d"), (dt.strftime("%H:%M") if "%H" in fmt else "12:00")
        except ValueError:
            continue
    m_date = re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
    m_time = re.search(r"(\d{1,2}):(\d{2})", s)
    if m_date:
        d = f"{int(m_date.group(1)):04d}-{int(m_date.group(2)):02d}-{int(m_date.group(3)):02d}"
        t = f"{int(m_time.group(1)):02d}:{int(m_time.group(2)):02d}" if m_time else "12:00"
        return d, t
    return "", "12:00"


def classify_transaction(tx_type, merchant, note, raw_cat, config):
    if tx_type == "transfer":
        return "转账"

    blob = f"{merchant} {note} {raw_cat}".lower()

    # Learned user/AI custom rules take highest priority
    for rule in config.get("customRules", []):
        kw = str(rule.get("keyword", "")).lower().strip()
        if kw and kw in blob:
            return rule.get("category", "其他")

    if tx_type == "income":
        for cat, keywords in INCOME_KEYWORDS:
            if any(k in blob for k in keywords):
                return cat
        return raw_cat if raw_cat and raw_cat not in ("/", "-", "其他", "其它", "收入") else "其他收入"

    # Both expense and refund classify into the spending category (so refund offsets that category!)
    if CATEGORY_RULES:
        for k in CATEGORY_RULES[0][1]:
            if k in blob:
                return "订阅"

    rc = (raw_cat or "").strip()
    if rc in CATEGORY_MAP:
        return CATEGORY_MAP[rc]
    known_targets = {cat for cat, _ in CATEGORY_RULES} | set(CATEGORY_MAP.values())
    if rc in known_targets:
        return rc

    for cat, keywords in CATEGORY_RULES:
        if any(k in blob for k in keywords):
            return cat

    if rc and rc not in ("", "/", "-", "其它", "其他", "商户消费", "扫二维码付款", "消费", "支出"):
        return rc[:8]
    return "其他"


def auto_tags(date_str, time_str, tx_type, amount_cny, category, merchant, note):
    tags = []
    if tx_type == "refund":
        tags.append("退款冲减")
        return tags
    if tx_type == "transfer":
        tags.append("账户互转")
        return tags
    if tx_type != "expense":
        return tags

    try:
        hour = int(time_str.split(":")[0])
        if hour >= 22 or hour < 5:
            tags.append("深夜消费")
    except Exception:
        pass
    try:
        dt = datetime.datetime.strptime(date_str, "%Y-%m-%d")
        if dt.weekday() >= 5:
            tags.append("周末")
    except Exception:
        pass
    if amount_cny >= 500:
        tags.append("大额")
    elif amount_cny <= LATTE_THRESHOLD_CNY and category in ("餐饮", "娱乐", "购物"):
        blob = f"{merchant} {note}".lower()
        if any(k in blob for k in LATTE_KEYWORDS):
            tags.append("拿铁因子")
    if category == "订阅":
        tags.append("固定订阅")
    return tags


# ==================== XLSX & CSV READERS ====================
BUILTIN_XLSX_DATE_FMTS = {14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57}


def _col_letters_to_index(ref):
    m = re.match(r"^([A-Za-z]+)", ref or "")
    if not m:
        return -1
    idx = 0
    for ch in m.group(1).upper():
        idx = idx * 26 + (ord(ch) - 64)
    return idx - 1


def _local_tag(tag):
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _is_date_fmt_code(code):
    if not code:
        return False
    cleaned = re.sub(r'"[^"]*"', "", code)
    cleaned = re.sub(r"\[[^\]]*\]", "", cleaned).lower()
    if re.search(r"[¥￥$€£%]", cleaned):
        return False
    return bool(re.search(r"[ymdhs]", cleaned)) and not re.match(r"^0+(?:\.0+)?$", cleaned.strip())


def read_xlsx_rows(xlsx_path):
    path = Path(xlsx_path)
    if path.read_bytes()[:4] == b"\xd0\xcf\x11\xe0":
        raise ValueError("该文件为加密文档或旧版 .xls 二进制格式，请先另存为无密码 .xlsx 或 .csv")

    with zipfile.ZipFile(path, "r") as zf:
        names = set(zf.namelist())
        shared_strings = []
        if "xl/sharedStrings.xml" in names:
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root:
                if _local_tag(si.tag) != "si":
                    continue
                parts = []
                for child in si:
                    ct = _local_tag(child.tag)
                    if ct == "t":
                        parts.append(child.text or "")
                    elif ct == "r":
                        for sub in child:
                            if _local_tag(sub.tag) == "t":
                                parts.append(sub.text or "")
                shared_strings.append("".join(parts))

        date_styles = set()
        if "xl/styles.xml" in names:
            st_root = ET.fromstring(zf.read("xl/styles.xml"))
            custom_fmts = {}
            for el in st_root.iter():
                if _local_tag(el.tag) == "numFmt":
                    fid = el.attrib.get("numFmtId")
                    if fid and fid.isdigit():
                        custom_fmts[int(fid)] = el.attrib.get("formatCode", "")
            for el in st_root:
                if _local_tag(el.tag) == "cellXfs":
                    xfs = [c for c in el if _local_tag(c.tag) == "xf"]
                    for idx, xf in enumerate(xfs):
                        fid = xf.attrib.get("numFmtId", "")
                        if fid.isdigit():
                            fi = int(fid)
                            if fi in BUILTIN_XLSX_DATE_FMTS or _is_date_fmt_code(custom_fmts.get(fi, "")):
                                date_styles.add(idx)

        sheet_path = None
        if "xl/workbook.xml" in names and "xl/_rels/workbook.xml.rels" in names:
            wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
            rel_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
            rel_map = {
                el.attrib.get("Id"): el.attrib.get("Target", "")
                for el in rel_root
                if _local_tag(el.tag) == "Relationship"
            }
            for el in wb_root.iter():
                if _local_tag(el.tag) == "sheet":
                    rid = next((v for k, v in el.attrib.items() if k.endswith("}id") or k == "r:id"), None)
                    if rid and rid in rel_map:
                        target = rel_map[rid].lstrip("/")
                        if not target.startswith("xl/"):
                            target = "xl/" + target
                        if target in names:
                            sheet_path = target
                            break
        if not sheet_path:
            if "xl/worksheets/sheet1.xml" in names:
                sheet_path = "xl/worksheets/sheet1.xml"
            else:
                sheets = sorted(n for n in names if re.match(r"^xl/worksheets/sheet\d+\.xml$", n, re.I))
                sheet_path = sheets[0] if sheets else None
        if not sheet_path:
            raise ValueError("未在 .xlsx 文件中找到工作表")

        sh_root = ET.fromstring(zf.read(sheet_path))
        matrix = []
        for row_el in sh_root.iter():
            if _local_tag(row_el.tag) != "row":
                continue
            row_vals = []
            next_col = 0
            for cell in row_el:
                if _local_tag(cell.tag) != "c":
                    continue
                col_idx = _col_letters_to_index(cell.attrib.get("r", ""))
                if col_idx < 0:
                    col_idx = next_col
                next_col = col_idx + 1
                while len(row_vals) <= col_idx:
                    row_vals.append("")

                ctype = cell.attrib.get("t", "")
                s_attr = cell.attrib.get("s", "")
                style_idx = int(s_attr) if s_attr.isdigit() else -1

                val = ""
                if ctype == "s":
                    v_el = next((c for c in cell if _local_tag(c.tag) == "v"), None)
                    if v_el is not None and (v_el.text or "").strip().isdigit():
                        idx = int(v_el.text.strip())
                        val = shared_strings[idx] if 0 <= idx < len(shared_strings) else ""
                elif ctype == "inlineStr":
                    val = "".join(sub.text or "" for sub in cell.iter() if _local_tag(sub.tag) == "t")
                else:
                    v_el = next((c for c in cell if _local_tag(c.tag) == "v"), None)
                    raw = (v_el.text or "").strip() if v_el is not None else ""
                    if raw and ctype != "str" and style_idx in date_styles:
                        d, t = excel_serial_to_datetime(raw)
                        val = f"{d} {t}" if d else raw
                    else:
                        val = raw
                row_vals[col_idx] = val.strip()
            if any(x != "" for x in row_vals):
                matrix.append(row_vals)

    header_keywords = ["交易时间", "日期", "时间", "date", "金额", "amount", "收/支", "收支", "类型", "type", "分类", "category"]
    header_idx = 0
    for idx, r in enumerate(matrix[:45]):
        joined = " ".join(r).lower()
        if sum(1 for kw in header_keywords if kw in joined) >= 2 and len([c for c in r if c]) >= 3:
            header_idx = idx
            break
    if header_idx >= len(matrix):
        return []
    headers = [h.strip() for h in matrix[header_idx]]
    dict_rows = []
    for r in matrix[header_idx + 1:]:
        d = {h: (r[i].strip() if i < len(r) else "") for i, h in enumerate(headers) if h}
        if any(d.values()):
            dict_rows.append(d)
    return dict_rows


def decode_csv_bytes(raw_bytes):
    for enc in ("utf-8-sig", "utf-8", "gb18030", "gbk"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def detect_header_and_rows(text):
    lines = text.splitlines()
    header_keywords = ["交易时间", "日期", "时间", "date", "金额", "amount", "收/支", "收支", "类型", "type", "分类", "category"]
    header_idx = 0
    for idx, line in enumerate(lines[:40]):
        low = line.lower()
        if sum(1 for kw in header_keywords if kw in low) >= 2 and ("," in line or "\t" in line):
            header_idx = idx
            break
    trimmed = "\n".join(lines[header_idx:])
    sample = "\n".join(lines[header_idx:header_idx + 5])
    delimiter = "\t" if sample.count("\t") > sample.count(",") else ","
    return list(csv.DictReader(io.StringIO(trimmed), delimiter=delimiter))


def pick_field(row, candidates):
    norm_map = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
    for cand in candidates:
        c = cand.lower()
        if c in norm_map and _clean_placeholder(str(norm_map[c])) != "":
            return str(norm_map[c]).strip()
    for cand in candidates:
        c = cand.lower()
        for k, v in norm_map.items():
            if c in k and _clean_placeholder(str(v)) != "":
                return str(v).strip()
    return ""


def parse_csv_file(csv_path, config, source_label=None):
    path = Path(csv_path)
    if path.suffix.lower() == ".xlsx":
        rows = read_xlsx_rows(path)
    else:
        rows = detect_header_and_rows(decode_csv_bytes(path.read_bytes()))
    source = source_label or path.name

    parsed = []
    skipped = 0
    fx_rates = dict(DEFAULT_FX_RATES)
    fx_rates.update(config.get("fxRates") or {})

    for row in rows:
        if not row:
            continue
        raw_id = pick_field(row, ["ID", "id", "交易单号", "账单ID"])
        raw_date = pick_field(row, ["交易时间", "日期", "时间", "记账时间", "创建时间", "date", "time", "datetime"])
        raw_time_only = pick_field(row, ["具体时间", "时刻", "clock"])
        raw_amount = pick_field(row, ["金额(元)", "金额", "交易金额", "消费金额", "amount", "money", "price"])
        raw_currency = pick_field(row, ["币种", "货币", "currency"]).upper() or "CNY"
        raw_type = pick_field(row, ["收/支", "收支", "收支类型", "类型", "交易方向", "type", "direction"])
        raw_cat = pick_field(row, ["交易分类", "分类", "类别", "一级分类", "交易类型", "category"])
        raw_subcat = pick_field(row, ["二级分类", "子分类", "subcategory"])
        raw_merchant = pick_field(row, ["交易对方", "商户", "商家", "商品", "商品说明", "对方", "merchant", "payee", "title"])
        raw_note = pick_field(row, ["商品说明", "备注", "说明", "商品", "note", "memo", "description"])
        raw_account = pick_field(row, ["支付方式", "收/付款方式", "账户1", "账户", "付款方式", "account", "payment"])
        raw_to_account = pick_field(row, ["账户2", "转入账户", "目标账户", "to_account", "toAccount"])
        raw_status = pick_field(row, ["当前状态", "交易状态", "状态", "status"])
        raw_feeling = pick_field(row, ["感受", "情绪", "feeling", "mood"])
        raw_tags = pick_field(row, ["标签", "tags"])
        raw_linked = pick_field(row, ["关联账单", "linkedId"])

        # Skip cancelled/closed/failed rows (keep explicit refund rows so they offset original expense!)
        if raw_status and any(x in raw_status for x in ["交易关闭", "已撤销", "失败"]):
            skipped += 1
            continue
        # WeChat "已全额退款" / "已退款" status on an original expense row where no separate refund row exists -> skip
        if raw_status and any(x in raw_status for x in ["已退款", "退款成功"]) and "退款" not in raw_type:
            skipped += 1
            continue
        if raw_type and any(x in raw_type for x in ["不计收支", "中性交易"]):
            skipped += 1
            continue

        date_str, time_str = parse_datetime_fields(raw_date)
        if not date_str:
            skipped += 1
            continue
        if raw_time_only and re.match(r"^\d{1,2}:\d{2}", raw_time_only):
            parts = raw_time_only.split(":")
            time_str = f"{int(parts[0]):02d}:{int(parts[1]):02d}"

        amt_val = clean_amount(raw_amount)
        if amt_val == 0:
            skipped += 1
            continue

        rt = raw_type.lower()
        if any(k in rt for k in ["转账", "还款", "提现", "transfer"]):
            tx_type = "transfer"
        elif any(k in rt for k in ["退款", "refund"]):
            tx_type = "refund"
        elif any(k in rt for k in ["收入", "收", "income", "credit", "+"]):
            tx_type = "income"
        elif any(k in rt for k in ["支出", "支", "expense", "debit", "-"]):
            tx_type = "expense"
        else:
            tx_type = "income" if amt_val > 0 and "收入" in f"{raw_cat}{raw_note}" else "expense"

        orig_amount = round(abs(amt_val), 2)
        orig_currency = raw_currency if raw_currency in fx_rates else "CNY"
        rate = float(fx_rates.get(orig_currency, 1.0))
        amount = round(orig_amount * rate, 2)

        c_merchant = _clean_placeholder(raw_merchant)
        c_note = _clean_placeholder(raw_note)
        c_cat = _clean_placeholder(raw_cat)
        c_acc = _clean_placeholder(raw_account)
        c_to_acc = _clean_placeholder(raw_to_account)

        account = c_acc or "默认账户"
        if "微信" in source.lower() and account == "默认账户":
            account = "微信"
        elif ("支付宝" in source.lower() or "alipay" in source.lower()) and account == "默认账户":
            account = "支付宝"

        if tx_type == "transfer":
            to_account = c_to_acc or "其他账户"
            merchant = f"{account} → {to_account}"
            note = c_note
            category = "转账"
            subcat = raw_type or "转账"
        else:
            to_account = ""
            merchant = c_merchant or c_note or c_cat or "未命名商户"
            note = c_note if c_note != merchant else ""
            if tx_type == "refund" and c_cat and not note:
                note = f"{c_cat}退款冲减"
            category = classify_transaction(tx_type, merchant, note, c_cat, config)
            subcat = raw_subcat or (c_cat if c_cat and c_cat != category and c_cat not in ("其它", "其他", "商户消费") else "")

        tags = auto_tags(date_str, time_str, tx_type, amount, category, merchant, note)
        if orig_currency != "CNY" and orig_currency not in tags:
            tags.append(orig_currency)
        if "平账" in f"{merchant} {note}" and "平账" not in tags:
            tags.append("平账")
        if any(k in f"{merchant} {note}" for k in ["两人", "四人", "三人", "AA", "代垫"]) and "多人分摊" not in tags:
            tags.append("多人分摊")
        if raw_tags:
            for tg in re.split(r"[,，|/\s]+", raw_tags):
                if tg.strip() and tg.strip() not in tags:
                    tags.append(tg.strip())

        tx_id = raw_id if raw_id and raw_id.startswith("qj") else make_tx_id(date_str, time_str, tx_type, amount, merchant, account, to_account)

        rec = {
            "id": tx_id,
            "date": date_str,
            "time": time_str,
            "type": tx_type,
            "amount": amount,
            "origAmount": orig_amount,
            "origCurrency": orig_currency,
            "category": category,
            "subcategory": subcat,
            "merchant": merchant,
            "account": account,
            "toAccount": to_account,
            "note": note,
            "tags": tags,
            "feeling": raw_feeling or "",
            "linkedId": raw_linked or "",
            "source": source,
        }
        parsed.append(rec)

    return parsed, skipped


# ==================== ANALYTICS & ACCOUNT BALANCES ====================
def compute_account_balances(records, config):
    initial = config.get("accountInitialBalances") or {}
    balances = defaultdict(float)
    for acc, val in initial.items():
        balances[acc] += float(val or 0)

    for r in records:
        amt = float(r.get("amount", 0))
        acc = r.get("account") or "默认账户"
        t = r.get("type")
        if t == "income":
            balances[acc] += amt
        elif t == "expense":
            balances[acc] -= amt
        elif t == "refund":
            balances[acc] += amt
        elif t == "transfer":
            balances[acc] -= amt
            to_acc = r.get("toAccount") or "其他账户"
            balances[to_acc] += amt

    return {k: round(v, 2) for k, v in sorted(balances.items(), key=lambda kv: kv[1], reverse=True)}


def compute_summary_dict(records, config, month=None):
    all_records = records
    if month:
        records = [r for r in records if r.get("date", "").startswith(month)]

    income = sum(r["amount"] for r in records if r["type"] == "income")
    gross_expense = sum(r["amount"] for r in records if r["type"] == "expense")
    refunds = sum(r["amount"] for r in records if r["type"] == "refund")
    transfers = sum(r["amount"] for r in records if r["type"] == "transfer")
    net_expense = round(max(0.0, gross_expense - refunds), 2)

    by_cat = defaultdict(float)
    by_merchant = defaultdict(float)
    late_night = 0.0
    latte_count = 0
    latte_total = 0.0
    unclassified_count = 0

    for r in records:
        if r["type"] == "expense":
            by_cat[r["category"]] += r["amount"]
            by_merchant[r["merchant"]] += r["amount"]
            if r["category"] == "其他":
                unclassified_count += 1
            if "深夜消费" in r.get("tags", []):
                late_night += r["amount"]
            if r["amount"] <= LATTE_THRESHOLD_CNY and ("拿铁因子" in r.get("tags", []) or any(k in f"{r['merchant']} {r.get('note','')}".lower() for k in LATTE_KEYWORDS)):
                latte_count += 1
                latte_total += r["amount"]
        elif r["type"] == "refund":
            by_cat[r["category"]] -= r["amount"]

    clean_cats = [
        {"category": k, "amount": round(max(0.0, v), 2)}
        for k, v in by_cat.items()
        if round(v, 2) > 0
    ]
    clean_cats.sort(key=lambda x: x["amount"], reverse=True)

    hourly = max(float(config.get("hourlyWage", 68)), 1.0)
    return {
        "period": month or "ALL",
        "count": len(records),
        "income": round(income, 2),
        "grossExpense": round(gross_expense, 2),
        "refunds": round(refunds, 2),
        "expense": net_expense,
        "transfersVolume": round(transfers, 2),
        "net": round(income - net_expense, 2),
        "savingsRatePct": round(((income - net_expense) / income * 100), 1) if income > 0 else 0.0,
        "workHoursSpent": round(net_expense / hourly, 1),
        "lateNightExpense": round(late_night, 2),
        "latteThresholdCny": LATTE_THRESHOLD_CNY,
        "latteFactor": {"count": latte_count, "total": round(latte_total, 2)},
        "unclassifiedCount": unclassified_count,
        "topCategories": clean_cats[:10],
        "topMerchants": sorted(
            [{"merchant": k, "amount": round(v, 2)} for k, v in by_merchant.items()],
            key=lambda x: x["amount"], reverse=True
        )[:8],
        "accountBalances": compute_account_balances(all_records, config),
    }


def evaluate_action_rule(rule, month_records, month_str):
    """Evaluate a machine-checkable review action rule against actual ledger transactions."""
    if not isinstance(rule, dict):
        return None
    metric = rule.get("metric")
    target = float(rule.get("target", 0))
    op = rule.get("op", "<=")

    # Date span for zero-spend / no-takeout checks
    if month_str and re.match(r"^\d{4}-\d{2}$", month_str):
        y, m = map(int, month_str.split("-"))
        next_m = datetime.date(y + (1 if m == 12 else 0), 1 if m == 12 else m + 1, 1)
        last_day = (next_m - datetime.timedelta(days=1)).day
        all_days = {f"{month_str}-{d:02d}" for d in range(1, last_day + 1)}
    else:
        all_days = {r["date"] for r in month_records if r.get("date")}

    actual = 0.0
    unit = ""
    if metric == "zero_spend_days":
        spend_days = {r["date"] for r in month_records if r["type"] == "expense"}
        actual = len(all_days - spend_days)
        unit = "天"
    elif metric == "no_takeout_days":
        takeout_days = {
            r["date"] for r in month_records
            if r["type"] == "expense" and any(k in f"{r['merchant']} {r.get('note','')}".lower() for k in ["外卖", "美团外卖", "饿了么"])
        }
        actual = len(all_days - takeout_days)
        unit = "天"
    elif metric == "max_category_spend":
        cat = rule.get("category", "")
        exp = sum(r["amount"] for r in month_records if r["type"] == "expense" and r["category"] == cat)
        ref = sum(r["amount"] for r in month_records if r["type"] == "refund" and r["category"] == cat)
        actual = round(max(0.0, exp - ref), 2)
        unit = "¥"
    elif metric == "max_late_night_count":
        actual = sum(1 for r in month_records if r["type"] == "expense" and "深夜消费" in r.get("tags", []))
        unit = "笔"
    elif metric == "max_latte_count":
        actual = sum(
            1 for r in month_records
            if r["type"] == "expense" and r["amount"] <= LATTE_THRESHOLD_CNY and ("拿铁因子" in r.get("tags", []) or any(k in f"{r['merchant']} {r.get('note','')}".lower() for k in LATTE_KEYWORDS))
        )
        unit = "笔"
    else:
        return None

    passed = (actual >= target) if op == ">=" else (actual <= target)
    return {
        "metric": metric,
        "actual": actual,
        "target": target,
        "op": op,
        "unit": unit,
        "passed": passed,
    }


def build_bundle(output_path=BUNDLE_PATH, transactions=None, reviews=None, config=None, is_demo=False):
    if transactions is None:
        transactions = load_ledger()
    if reviews is None:
        reviews = load_reviews()
    if config is None:
        config = load_config()

    payload = {
        "version": "2.1.0",
        "isDemo": is_demo,
        "generatedAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "config": config,
        "transactions": transactions,
        "reviews": reviews,
    }
    var_name = "__PULSE_LEDGER_DEMO__" if is_demo else "__PULSE_LEDGER_DATA__"
    js_content = (
        "// Auto-generated by PulseLedger CLI. Stored strictly locally.\n"
        f"window.{var_name} = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n"
    )
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    Path(output_path).write_text(js_content, encoding="utf-8")
    return len(transactions)


# ==================== CLI COMMANDS ====================
def cmd_import(args):
    config = load_config()
    existing = load_ledger()
    existing_ids = {r["id"] for r in existing}
    new_records, skipped = parse_csv_file(args.csv_file, config, args.source)
    added = 0
    duplicates = 0
    for rec in new_records:
        if rec["id"] in existing_ids:
            duplicates += 1
        else:
            existing.append(rec)
            existing_ids.add(rec["id"])
            added += 1
    save_ledger(existing)
    total = build_bundle(transactions=existing, config=config)
    print(json.dumps({
        "status": "ok",
        "file": str(args.csv_file),
        "added": added,
        "duplicates_skipped": duplicates,
        "rows_ignored": skipped,
        "total_records": total,
        "bundle_updated": str(BUNDLE_PATH),
    }, ensure_ascii=False, indent=2))


def cmd_add(args):
    config = load_config()
    existing = load_ledger()
    date_str, time_str = parse_datetime_fields(args.date + (" " + args.time if args.time else ""))
    if not date_str:
        print("Error: invalid --date format (expected YYYY-MM-DD)", file=sys.stderr)
        sys.exit(1)

    fx = config.get("fxRates") or DEFAULT_FX_RATES
    orig_cur = (args.currency or "CNY").upper()
    orig_amt = round(abs(float(args.amount)), 2)
    amount = round(orig_amt * float(fx.get(orig_cur, 1.0)), 2)
    to_account = args.to_account or ""
    merchant = f"{args.account} → {to_account}" if args.type == "transfer" and not args.merchant else args.merchant
    category = "转账" if args.type == "transfer" else (args.category or classify_transaction(args.type, merchant, args.note, "", config))
    tags = [t.strip() for t in args.tags.split(",") if t.strip()] if args.tags else auto_tags(
        date_str, time_str, args.type, amount, category, merchant, args.note
    )
    if orig_cur != "CNY" and orig_cur not in tags:
        tags.append(orig_cur)
    tx_id = make_tx_id(date_str, time_str, args.type, amount, merchant, args.account, to_account)
    rec = {
        "id": tx_id,
        "date": date_str,
        "time": time_str,
        "type": args.type,
        "amount": amount,
        "origAmount": orig_amt,
        "origCurrency": orig_cur,
        "category": category,
        "subcategory": args.subcategory or "",
        "merchant": merchant,
        "account": args.account,
        "toAccount": to_account,
        "note": args.note or "",
        "tags": tags,
        "feeling": args.feeling or "",
        "linkedId": "",
        "source": "ai_direct",
    }
    existing = [r for r in existing if r["id"] != tx_id]
    existing.append(rec)
    save_ledger(existing)
    build_bundle(transactions=existing, config=config)
    print(json.dumps({"status": "ok", "record": rec}, ensure_ascii=False, indent=2))


def cmd_review_add(args):
    reviews = load_reviews()
    highlights = json.loads(args.highlights) if args.highlights else []
    warnings = json.loads(args.warnings) if args.warnings else []
    raw_actions = json.loads(args.actions) if args.actions else []
    actions = []
    for idx, a in enumerate(raw_actions):
        if isinstance(a, str):
            actions.append({"id": f"{args.period}_a{idx+1}", "text": a, "done": False})
        elif isinstance(a, dict):
            item = {
                "id": a.get("id", f"{args.period}_a{idx+1}"),
                "text": a.get("text", ""),
                "done": bool(a.get("done", False)),
            }
            if "rule" in a:
                item["rule"] = a["rule"]
            actions.append(item)

    entry = {
        "id": f"rev_{args.period}",
        "period": args.period,
        "title": args.title,
        "author": args.author or "AI 复盘教练",
        "createdAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "score": args.score,
        "summary": args.summary,
        "highlights": highlights,
        "warnings": warnings,
        "actions": actions,
        "userNote": args.user_note or "",
    }
    reviews = [r for r in reviews if r.get("period") != args.period]
    reviews.append(entry)
    save_reviews(reviews)
    build_bundle(reviews=reviews)
    print(json.dumps({"status": "ok", "review": entry}, ensure_ascii=False, indent=2))


def cmd_verify_actions(args):
    records = load_ledger()
    reviews = load_reviews()
    results = []
    changed = False
    for rev in reviews:
        target_period = args.month or rev.get("period")
        if args.month and rev.get("period") != args.month and args.only_matching:
            continue
        scoped = [r for r in records if r.get("date", "").startswith(target_period)]
        for act in rev.get("actions", []):
            if "rule" in act:
                ev = evaluate_action_rule(act["rule"], scoped, target_period)
                if ev:
                    act["autoCheck"] = ev
                    if ev["passed"] and not act.get("done"):
                        act["done"] = True
                    changed = True
                    results.append({"period": rev.get("period"), "action": act["text"], **ev})
    if changed:
        save_reviews(reviews)
        build_bundle(reviews=reviews)
    print(json.dumps({"status": "ok", "verified": results}, ensure_ascii=False, indent=2))


def cmd_learn_rule(args):
    config = load_config()
    kw = args.keyword.strip()
    cat = args.category.strip()
    rules = [r for r in config.get("customRules", []) if r.get("keyword", "").lower() != kw.lower()]
    rules.insert(0, {"keyword": kw, "category": cat, "createdAt": datetime.datetime.now().strftime("%Y-%m-%d")})
    config["customRules"] = rules
    save_config(config)

    updated = 0
    records = load_ledger()
    if args.apply:
        kw_low = kw.lower()
        for r in records:
            if r.get("type") in ("expense", "refund"):
                blob = f"{r.get('merchant','')} {r.get('note','')}".lower()
                if kw_low in blob and r.get("category") != cat:
                    r["category"] = cat
                    updated += 1
        if updated:
            save_ledger(records)

    build_bundle(transactions=records, config=config)
    print(json.dumps({"status": "ok", "rule": {"keyword": kw, "category": cat}, "historical_updated": updated}, ensure_ascii=False, indent=2))


def cmd_sync_rules(_args):
    rules = load_shared_rules()
    js = (
        "/**\n"
        " * PulseLedger Shared Rules (Auto-synced from rules/categories.json)\n"
        " */\n"
        "(function (root, factory) {\n"
        "  if (typeof module === \"object\" && module.exports) {\n"
        "    module.exports = factory();\n"
        "  } else {\n"
        "    root.PulseRules = factory();\n"
        "  }\n"
        "})(typeof globalThis !== \"undefined\" ? globalThis : window, function () {\n"
        "  return " + json.dumps(rules, ensure_ascii=False, indent=2) + ";\n"
        "});\n"
    )
    RULES_JS_PATH.write_text(js, encoding="utf-8")
    print(json.dumps({"status": "ok", "synced": str(RULES_JS_PATH)}, ensure_ascii=False))


def cmd_summary(args):
    records = load_ledger()
    config = load_config()
    out = compute_summary_dict(records, config, args.month)
    print(json.dumps(out, ensure_ascii=False, indent=2))


def cmd_build(_args):
    n = build_bundle()
    print(json.dumps({"status": "ok", "records": n, "bundle": str(BUNDLE_PATH)}, ensure_ascii=False))


def check_privacy_dict():
    try:
        tracked = subprocess.check_output(["git", "ls-files"], cwd=ROOT_DIR, text=True).splitlines()
    except Exception as e:
        return {"status": "not_a_git_repo", "detail": str(e)}

    risky = []
    for f in tracked:
        if f.startswith("data/") and f != "data/.gitkeep":
            risky.append(f)
        if f.endswith((".csv", ".xlsx", ".xls", ".jsonl")) and f != "examples/sample_mobile_export.csv":
            risky.append(f)
    if risky:
        return {"status": "WARNING_PRIVACY_LEAK", "tracked_private_files": risky}
    return {"status": "SAFE", "message": "Zero private ledger files tracked by Git."}


def cmd_check_privacy(_args):
    res = check_privacy_dict()
    print(json.dumps(res, ensure_ascii=False, indent=2))
    if res.get("status") == "WARNING_PRIVACY_LEAK":
        sys.exit(2)


def cmd_serve(args):
    import http.server
    import socketserver

    ensure_data_dir()
    port = args.port

    class LedgerHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *h_args, **h_kwargs):
            super().__init__(*h_args, directory=str(ROOT_DIR), **h_kwargs)

        def do_GET(self):
            if self.path == "/api/data":
                payload = {
                    "version": "2.1.0",
                    "serverSync": True,
                    "generatedAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    "config": load_config(),
                    "transactions": load_ledger(),
                    "reviews": load_reviews(),
                }
                body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            super().do_GET()

        def do_POST(self):
            if self.path == "/api/data":
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                try:
                    data = json.loads(raw.decode("utf-8"))
                    if isinstance(data.get("config"), dict):
                        save_config(data["config"])
                    if isinstance(data.get("transactions"), list):
                        save_ledger(data["transactions"])
                    if isinstance(data.get("reviews"), list):
                        save_reviews(data["reviews"])
                    build_bundle()
                    resp = json.dumps({"status": "ok"}).encode("utf-8")
                    self.send_response(200)
                except Exception as exc:
                    resp = json.dumps({"status": "error", "detail": str(exc)}).encode("utf-8")
                    self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)
                return
            self.send_error(404)

    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", port), LedgerHandler) as httpd:
        print(f"PulseLedger local sync server running at http://127.0.0.1:{port}/index.html")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


def main():
    parser = argparse.ArgumentParser(description="PulseLedger zero-dependency local accounting CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_imp = sub.add_parser("import", help="Import .xlsx or .csv into data/ledger.jsonl")
    p_imp.add_argument("csv_file", help="Path to .xlsx or .csv export file")
    p_imp.add_argument("--source", default=None)
    p_imp.set_defaults(func=cmd_import)

    p_add = sub.add_parser("add", help="Add a normalized transaction (expense/income/refund/transfer)")
    p_add.add_argument("--date", required=True, help="YYYY-MM-DD")
    p_add.add_argument("--time", default="12:00")
    p_add.add_argument("--type", choices=["expense", "income", "refund", "transfer"], default="expense")
    p_add.add_argument("--amount", required=True, type=float)
    p_add.add_argument("--currency", default="CNY")
    p_add.add_argument("--category", default="")
    p_add.add_argument("--subcategory", default="")
    p_add.add_argument("--merchant", default="")
    p_add.add_argument("--account", default="微信")
    p_add.add_argument("--to-account", default="")
    p_add.add_argument("--note", default="")
    p_add.add_argument("--tags", default="")
    p_add.add_argument("--feeling", default="")
    p_add.set_defaults(func=cmd_add)

    p_rev = sub.add_parser("review-add", help="Write AI or personal periodic review to data/reviews.json")
    p_rev.add_argument("--period", required=True)
    p_rev.add_argument("--title", required=True)
    p_rev.add_argument("--summary", required=True)
    p_rev.add_argument("--score", type=int, default=80)
    p_rev.add_argument("--author", default="AI 复盘教练")
    p_rev.add_argument("--highlights", default="[]")
    p_rev.add_argument("--warnings", default="[]")
    p_rev.add_argument("--actions", default="[]")
    p_rev.add_argument("--user-note", default="")
    p_rev.set_defaults(func=cmd_review_add)

    p_ver = sub.add_parser("verify-actions", help="Auto-verify review action rules against actual ledger")
    p_ver.add_argument("--month", default=None)
    p_ver.add_argument("--only-matching", action="store_true")
    p_ver.set_defaults(func=cmd_verify_actions)

    p_lrn = sub.add_parser("learn-rule", help="Save a merchant keyword -> category rule for future auto-classification")
    p_lrn.add_argument("--keyword", required=True)
    p_lrn.add_argument("--category", required=True)
    p_lrn.add_argument("--apply", action="store_true", help="Also reclassify existing matching transactions")
    p_lrn.set_defaults(func=cmd_learn_rule)

    p_syn = sub.add_parser("sync-rules", help="Sync rules/categories.json to assets/rules.js")
    p_syn.set_defaults(func=cmd_sync_rules)

    p_sum = sub.add_parser("summary", help="Print structured JSON summary for AI review")
    p_sum.add_argument("--month", default=None)
    p_sum.set_defaults(func=cmd_summary)

    p_bld = sub.add_parser("build", help="Compile data/ into data/bundle.js")
    p_bld.set_defaults(func=cmd_build)

    p_chk = sub.add_parser("check-privacy", help="Verify no private data files are tracked by Git")
    p_chk.set_defaults(func=cmd_check_privacy)

    p_srv = sub.add_parser("serve", help="Run local 127.0.0.1 server with live auto-save to data/")
    p_srv.add_argument("--port", type=int, default=8765)
    p_srv.set_defaults(func=cmd_serve)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
