#!/usr/bin/env python3
"""
PulseLedger CLI (Zero-Dependency, Python 3 Standard Library Only)
-----------------------------------------------------------------
Lightweight local-first accounting engine & AI database bridge.
- Imports CSV exports from WeChat Pay, Alipay, Shark/Qianji, and generic mobile apps
- Stores normalized transactions in data/ledger.jsonl (append-friendly, deduplicated)
- Stores periodic reviews & action plans in data/reviews.json
- Stores personal config (budget, hourly wage, rules) in data/config.json
- Compiles data/bundle.js so index.html works offline via file:// with ZERO server!
"""

import argparse
import csv
import datetime
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
LEDGER_PATH = DATA_DIR / "ledger.jsonl"
REVIEWS_PATH = DATA_DIR / "reviews.json"
CONFIG_PATH = DATA_DIR / "config.json"
BUNDLE_PATH = DATA_DIR / "bundle.js"

DEFAULT_FX_RATES = {
    "CNY": 1.0,
    "RMB": 1.0,
    "EUR": 7.80,
    "CHF": 8.30,
    "GBP": 9.20,
    "USD": 7.25,
    "HKD": 0.93,
    "JPY": 0.048,
}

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
    "customRules": [],
    "userName": "本地账本",
}

# Built-in smart categorization rules (checked against merchant + note + raw category)
CATEGORY_RULES = [
    ("订阅", [
        "icloud", "apple.com/bill", "netflix", "spotify", "youtube", "chatgpt", "openai",
        "claude", "github", "notion", "连续包月", "自动续费", "vip", "svip", "大会员",
        "视频会员", "黑胶会员", "超级会员", "会员续费", "会员费",
        "腾讯视频", "爱奇艺", "哔哩哔哩大会员", "b站大会员", "百度网盘", "网易云音乐",
        "qq音乐", "知乎盐选", "京东plus", "88vip", "夸克网盘", "wps", "adobe", "cursor"
    ]),
    ("餐饮", [
        "美团外卖", "饿了么", "瑞幸", "星巴克", "霸王茶姬", "喜茶", "奈雪", "蜜雪冰城",
        "库迪", "manner", "麦当劳", "肯德基", "汉堡王", "必胜客", "萨莉亚", "海底捞",
        "烤肉", "火锅", "拉面", "面馆", "粉面", "麻辣烫", "烧烤", "奶茶", "咖啡",
        "早餐", "午餐", "晚餐", "夜宵", "食堂", "餐厅", "饭店", "小吃", "面包", "烘焙",
        "便利店", "罗森", "全家", "7-11", "711", "盒马", "叮咚买菜", "朴朴", "菜市场",
        "水果", "零食", "餐饮", "美食", "外卖", "饮品", "饮茶"
    ]),
    ("交通", [
        "滴滴", "高德打车", "曹操出行", "t3出行", "花小猪", "uber", "地铁", "公交",
        "铁路", "12306", "火车", "高铁", "航空", "机票", "加油", "中石化", "中石油",
        "停车", "etc", "充电桩", "特来电", "共享单车", "哈啰", "青桔", "美团单车", "打车", "交通"
    ]),
    ("居住", [
        "房租", "租金", "物业", "水费", "电费", "燃气", "宽带", "中国移动", "中国联通",
        "中国电信", "话费", "房贷", "自如", "贝壳", "链家", "暖气", "家政", "维修", "居住"
    ]),
    ("医疗", [
        "医院", "药房", "药店", "诊所", "体检", "牙科", "口腔", "眼科", "医保", "挂号",
        "美团买药", "叮当快药", "益丰", "老百姓大药房", "医疗", "健康"
    ]),
    ("学习", [
        "书店", "当当", "得到", "极客时间", "coursera", "udemy", "慕课", "多邻国",
        "考试", "报名费", "培训", "课程", "图书", "文具", "打印", "复印", "学习", "教育"
    ]),
    ("娱乐", [
        "电影", "猫眼", "淘票票", "steam", "任天堂", "switch", "playstation", "游戏",
        "王者荣耀", "原神", "演唱会", "大麦", "门票", "旅游", "酒店", "民宿", "携程",
        "飞猪", "去哪儿", "剧本杀", "密室", "ktv", "健身", "瑜伽", "羽毛球", "游泳",
        "台球", "酒吧", "livehouse", "娱乐", "运动", "休闲"
    ]),
    ("社交", [
        "红包", "转账", "礼物", "请客", "聚餐", "份子钱", "礼金", "鲜花", "社交", "人情"
    ]),
    ("购物", [
        "淘宝", "天猫", "京东", "拼多多", "抖音电商", "得物", "小红书", "亚马逊",
        "优衣库", "zara", "nike", "adidas", "无印良品", "宜家", "名创优品", "屈臣氏",
        "丝芙兰", "超市", "沃尔玛", "山姆", "开市客", "costco", "数码", "苹果",
        "小米", "日用", "服饰", "鞋包", "护肤", "美妆", "购物", "百货"
    ]),
]

INCOME_KEYWORDS = [
    ("工资", ["工资", "薪资", "发薪", "薪酬", "salary", "payroll"]),
    ("生活费", ["生活费", "奖学金", "csc", "补助", "生活补助"]),
    ("奖金", ["奖金", "年终奖", "绩效", "提成", "分红", "补贴", "津贴"]),
    ("副业", ["兼职", "副业", "稿费", "外包", "咨询", "freelance", "打赏"]),
    ("理财", ["理财", "利息", "基金", "股票", "收益", "股息", "余额宝", "零钱通"]),
    ("退款", ["退款", "返现", "报销", "退货", "退税"]),
    ("红包", ["红包", "收红包", "收款"]),
]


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
        return merged
    except Exception:
        return dict(DEFAULT_CONFIG)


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


def make_tx_id(date_str, time_str, tx_type, amount, merchant, account):
    raw = f"{date_str}|{time_str}|{tx_type}|{amount:.2f}|{merchant.strip()}|{account.strip()}"
    return "tx_" + hashlib.sha1(raw.encode("utf-8")).hexdigest()[:12]


def clean_amount(val):
    if val is None:
        return 0.0
    s = str(val).strip()
    s = re.sub(r"[¥￥$€£,\s]", "", s)
    if not s:
        return 0.0
    try:
        return float(s)
    except ValueError:
        m = re.search(r"-?\d+(?:\.\d+)?", s)
        return float(m.group(0)) if m else 0.0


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
    # Handle numeric Excel serial date (e.g. 46020.53125)
    if re.match(r"^\d{5}(?:\.\d+)?$", s):
        d, t = excel_serial_to_datetime(s)
        if d:
            return d, t
    s = s.replace("/", "-").replace("年", "-").replace("月", "-").replace("日", "")
    s = re.sub(r"\s+", " ", s).strip()
    # Try common formats
    patterns = [
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d",
        "%Y%m%d %H:%M:%S",
        "%Y%m%d",
    ]
    for fmt in patterns:
        try:
            dt = datetime.datetime.strptime(s, fmt)
            time_str = dt.strftime("%H:%M") if "%H" in fmt else "12:00"
            return dt.strftime("%Y-%m-%d"), time_str
        except ValueError:
            continue
    # Regex fallback
    m_date = re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
    m_time = re.search(r"(\d{1,2}):(\d{2})", s)
    if m_date:
        d = f"{int(m_date.group(1)):04d}-{int(m_date.group(2)):02d}-{int(m_date.group(3)):02d}"
        t = f"{int(m_time.group(1)):02d}:{int(m_time.group(2)):02d}" if m_time else "12:00"
        return d, t
    return "", "12:00"


def classify_transaction(tx_type, merchant, note, raw_cat, config):
    blob = f"{merchant} {note} {raw_cat}".lower()

    # Check user custom rules first
    for rule in config.get("customRules", []):
        kw = str(rule.get("keyword", "")).lower().strip()
        if kw and kw in blob:
            return rule.get("category", "其他")

    if tx_type == "income":
        for cat, keywords in INCOME_KEYWORDS:
            if any(k in blob for k in keywords):
                return cat
        return raw_cat if raw_cat and raw_cat not in ("/", "-", "其他", "收入") else "其他收入"

    # Expense classification
    # First check explicit known clean categories from mobile accounting apps (e.g. QianJi / Shark)
    known_clean = {
        "餐饮", "三餐", "美食", "饮食", "零食", "交通", "出行", "购物", "服饰", "衣服", "日用", "日用品",
        "居住", "住房", "话费网费", "娱乐", "休闲", "运动", "订阅", "会员", "医疗", "健康",
        "学习", "教育", "社交", "人情", "发红包", "请客送礼", "旅行", "旅游", "数码", "电器数码", "美容"
    }
    cat_map = {
        "三餐": "餐饮", "美食": "餐饮", "饮食": "餐饮", "零食": "餐饮",
        "出行": "交通",
        "服饰": "购物", "衣服": "购物", "日用": "购物", "日用品": "购物", "数码": "购物", "电器数码": "购物", "美容": "购物",
        "住房": "居住", "话费网费": "居住",
        "休闲": "娱乐", "运动": "娱乐",
        "旅游": "旅行",
        "会员": "订阅", "健康": "医疗", "教育": "学习",
        "人情": "社交", "发红包": "社交", "请客送礼": "社交",
    }
    # Still prioritize subscription detection even if raw_cat is generic
    for k in CATEGORY_RULES[0][1]:
        if k in blob:
            return "订阅"

    if raw_cat and raw_cat.strip() in known_clean:
        rc = raw_cat.strip()
        return cat_map.get(rc, rc)

    for cat, keywords in CATEGORY_RULES:
        if any(k in blob for k in keywords):
            return cat

    if raw_cat and raw_cat.strip() not in ("", "/", "-", "其它", "其他", "商户消费", "扫二维码付款", "消费", "支出"):
        return raw_cat.strip()[:8]
    return "其他"


def auto_tags(date_str, time_str, tx_type, amount, category, merchant, note):
    tags = []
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
    if amount >= 500:
        tags.append("大额")
    elif amount <= 45 and category in ("餐饮", "娱乐", "购物"):
        blob = f"{merchant} {note}".lower()
        if any(k in blob for k in ["咖啡", "奶茶", "瑞幸", "星巴克", "喜茶", "茶姬", "零食", "便利店", "外卖", "饮料"]):
            tags.append("拿铁因子")
    if category == "订阅":
        tags.append("固定订阅")
    return tags


def decode_csv_bytes(raw_bytes):
    for enc in ("utf-8-sig", "utf-8", "gb18030", "gbk"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def detect_header_and_rows(text):
    lines = text.splitlines()
    header_keywords = [
        "交易时间", "日期", "时间", "date", "金额", "amount", "收/支", "收支", "类型", "type", "分类", "category"
    ]
    header_idx = 0
    for idx, line in enumerate(lines[:40]):
        low = line.lower()
        hits = sum(1 for kw in header_keywords if kw in low)
        if hits >= 2 and ("," in line or "\t" in line):
            header_idx = idx
            break

    trimmed = "\n".join(lines[header_idx:])
    sample = "\n".join(lines[header_idx:header_idx + 5])
    delimiter = "\t" if sample.count("\t") > sample.count(",") else ","
    reader = csv.DictReader(io.StringIO(trimmed), delimiter=delimiter)
    return list(reader)


def pick_field(row, candidates):
    # Exact match first, then stripped/lowercase match; skip empty or "/" placeholders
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
    """Zero-dependency .xlsx reader using Python stdlib zipfile + ElementTree."""
    path = Path(xlsx_path)
    head = path.read_bytes()[:4]
    if head == b"\xd0\xcf\x11\xe0":
        raise ValueError("该文件为加密文档或旧版 .xls 二进制格式，请先另存为无密码 .xlsx 或 .csv")

    with zipfile.ZipFile(path, "r") as zf:
        names = set(zf.namelist())

        # Shared strings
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

        # Styles -> date style indices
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

        # Resolve first worksheet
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
                    parts = [sub.text or "" for sub in cell.iter() if _local_tag(sub.tag) == "t"]
                    val = "".join(parts)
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

    # Detect header row in matrix (skip WeChat/Alipay preamble lines)
    header_keywords = [
        "交易时间", "日期", "时间", "date", "金额", "amount", "收/支", "收支", "类型", "type", "分类", "category"
    ]
    header_idx = 0
    for idx, r in enumerate(matrix[:45]):
        joined = " ".join(r).lower()
        hits = sum(1 for kw in header_keywords if kw in joined)
        if hits >= 2 and len([c for c in r if c]) >= 3:
            header_idx = idx
            break

    if header_idx >= len(matrix):
        return []
    headers = [h.strip() for h in matrix[header_idx]]
    dict_rows = []
    for r in matrix[header_idx + 1:]:
        d = {}
        for i, h in enumerate(headers):
            if h:
                d[h] = r[i].strip() if i < len(r) else ""
        if any(d.values()):
            dict_rows.append(d)
    return dict_rows


def _clean_placeholder(val):
    s = (val or "").strip()
    return "" if s in ("/", "-", "--", "无", "null", "None") else s


def parse_csv_file(csv_path, config, source_label=None):
    path = Path(csv_path)
    if path.suffix.lower() == ".xlsx":
        rows = read_xlsx_rows(path)
    else:
        raw_bytes = path.read_bytes()
        text = decode_csv_bytes(raw_bytes)
        rows = detect_header_and_rows(text)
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
        raw_status = pick_field(row, ["当前状态", "交易状态", "状态", "status"])
        raw_feeling = pick_field(row, ["感受", "情绪", "feeling", "mood"])
        raw_tags = pick_field(row, ["标签", "tags"])

        # Skip cancelled/closed/internal-transfer rows
        if raw_status and any(x in raw_status for x in ["交易关闭", "已退款", "退款成功", "已撤销", "失败"]):
            skipped += 1
            continue
        if raw_type and any(x in raw_type for x in ["不计收支", "中性交易", "转账", "理财转入", "提现", "还款"]):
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

        # Determine income vs expense (treat explicit QianJi 类型='退款' as income/退款)
        rt = raw_type.lower()
        is_refund = "退款" in rt
        if is_refund or any(k in rt for k in ["收入", "收", "income", "credit", "+"]):
            tx_type = "income"
        elif any(k in rt for k in ["支出", "支", "expense", "debit", "-"]):
            tx_type = "expense"
        else:
            tx_type = "income" if amt_val > 0 and "收入" in f"{raw_cat}{raw_note}" else ("expense" if amt_val < 0 else "expense")

        orig_amount = round(abs(amt_val), 2)
        orig_currency = raw_currency if raw_currency in fx_rates else "CNY"
        rate = float(fx_rates.get(orig_currency, 1.0))
        amount = round(orig_amount * rate, 2)

        c_merchant = _clean_placeholder(raw_merchant)
        c_note = _clean_placeholder(raw_note)
        c_cat = _clean_placeholder(raw_cat)
        c_acc = _clean_placeholder(raw_account)
        merchant = c_merchant or c_note or c_cat or "未命名商户"
        note = c_note if c_note != merchant else ""
        if is_refund and c_cat and not note:
            note = f"{c_cat}退款"
        account = c_acc or "默认账户"
        if "微信" in source.lower() and account == "默认账户":
            account = "微信"
        elif "支付宝" in source.lower() or "alipay" in source.lower():
            if account == "默认账户":
                account = "支付宝"

        category = "退款" if is_refund else classify_transaction(tx_type, merchant, note, c_cat, config)
        subcat = raw_subcat or (c_cat if c_cat and c_cat != category and c_cat not in ("其它", "其他", "商户消费") else "")
        tags = auto_tags(date_str, time_str, tx_type, amount, category, merchant, note)
        if orig_currency != "CNY":
            tags.append(orig_currency)
        if "平账" in f"{merchant} {note}":
            tags.append("平账")
        if any(k in f"{merchant} {note}" for k in ["两人", "四人", "三人", "AA", "代垫"]):
            tags.append("多人分摊")
        if raw_tags:
            for tg in re.split(r"[,，|/\s]+", raw_tags):
                if tg.strip() and tg.strip() not in tags:
                    tags.append(tg.strip())

        tx_id = raw_id if raw_id and raw_id.startswith("qj") else make_tx_id(date_str, time_str, tx_type, amount, merchant, account)

        parsed.append({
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
            "note": note,
            "tags": tags,
            "feeling": raw_feeling or "",
            "source": source,
        })

    return parsed, skipped


def build_bundle(output_path=BUNDLE_PATH, transactions=None, reviews=None, config=None, is_demo=False):
    if transactions is None:
        transactions = load_ledger()
    if reviews is None:
        reviews = load_reviews()
    if config is None:
        config = load_config()

    payload = {
        "version": "1.0.0",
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

    amount = round(abs(float(args.amount)), 2)
    category = args.category or classify_transaction(args.type, args.merchant, args.note, "", config)
    tags = [t.strip() for t in args.tags.split(",") if t.strip()] if args.tags else auto_tags(
        date_str, time_str, args.type, amount, category, args.merchant, args.note
    )
    tx_id = make_tx_id(date_str, time_str, args.type, amount, args.merchant, args.account)
    rec = {
        "id": tx_id,
        "date": date_str,
        "time": time_str,
        "type": args.type,
        "amount": amount,
        "category": category,
        "subcategory": args.subcategory or "",
        "merchant": args.merchant,
        "account": args.account,
        "note": args.note or "",
        "tags": tags,
        "feeling": args.feeling or "",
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
            actions.append({
                "id": a.get("id", f"{args.period}_a{idx+1}"),
                "text": a.get("text", ""),
                "done": bool(a.get("done", False)),
            })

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


def cmd_summary(args):
    records = load_ledger()
    config = load_config()
    if args.month:
        records = [r for r in records if r.get("date", "").startswith(args.month)]

    income = sum(r["amount"] for r in records if r["type"] == "income")
    expense = sum(r["amount"] for r in records if r["type"] == "expense")
    by_cat = defaultdict(float)
    by_merchant = defaultdict(float)
    late_night = 0.0
    latte_count = 0
    latte_total = 0.0

    for r in records:
        if r["type"] == "expense":
            by_cat[r["category"]] += r["amount"]
            by_merchant[r["merchant"]] += r["amount"]
            if "深夜消费" in r.get("tags", []):
                late_night += r["amount"]
            if "拿铁因子" in r.get("tags", []):
                latte_count += 1
                latte_total += r["amount"]

    hourly = max(float(config.get("hourlyWage", 85)), 1.0)
    out = {
        "period": args.month or "ALL",
        "count": len(records),
        "income": round(income, 2),
        "expense": round(expense, 2),
        "net": round(income - expense, 2),
        "savingsRatePct": round(((income - expense) / income * 100), 1) if income > 0 else 0.0,
        "workHoursSpent": round(expense / hourly, 1),
        "lateNightExpense": round(late_night, 2),
        "latteFactor": {"count": latte_count, "total": round(latte_total, 2)},
        "topCategories": sorted(
            [{"category": k, "amount": round(v, 2)} for k, v in by_cat.items()],
            key=lambda x: x["amount"], reverse=True
        )[:8],
        "topMerchants": sorted(
            [{"merchant": k, "amount": round(v, 2)} for k, v in by_merchant.items()],
            key=lambda x: x["amount"], reverse=True
        )[:8],
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))


def cmd_build(_args):
    n = build_bundle()
    print(json.dumps({"status": "ok", "records": n, "bundle": str(BUNDLE_PATH)}, ensure_ascii=False))


def cmd_check_privacy(_args):
    """Ensure no personal data or raw CSV is tracked or staged in Git."""
    try:
        tracked = subprocess.check_output(
            ["git", "ls-files"], cwd=ROOT_DIR, text=True
        ).splitlines()
    except Exception as e:
        print(json.dumps({"status": "not_a_git_repo", "detail": str(e)}, ensure_ascii=False))
        return

    risky = []
    for f in tracked:
        if f.startswith("data/") and f != "data/.gitkeep":
            risky.append(f)
        if f.endswith((".csv", ".xlsx", ".xls", ".jsonl")) and f != "examples/sample_mobile_export.csv":
            risky.append(f)

    if risky:
        print(json.dumps({"status": "WARNING_PRIVACY_LEAK", "tracked_private_files": risky}, ensure_ascii=False, indent=2))
        sys.exit(2)
    else:
        print(json.dumps({"status": "SAFE", "message": "Zero private ledger files tracked by Git."}, ensure_ascii=False, indent=2))


def cmd_serve(args):
    """Run an optional zero-dependency local server with live /api/data read/write sync."""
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
                    "version": "2.0.0",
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
                        CONFIG_PATH.write_text(
                            json.dumps(data["config"], ensure_ascii=False, indent=2),
                            encoding="utf-8",
                        )
                    if isinstance(data.get("transactions"), list):
                        save_ledger(data["transactions"])
                    if isinstance(data.get("reviews"), list):
                        save_reviews(data["reviews"])
                    build_bundle()
                    resp = json.dumps({"status": "ok"}).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(resp)))
                    self.end_headers()
                    self.wfile.write(resp)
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
        print("All edits in browser auto-save directly to data/ (Ctrl+C to stop).")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


def main():
    parser = argparse.ArgumentParser(description="PulseLedger zero-dependency local accounting CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_imp = sub.add_parser("import", help="Import mobile accounting CSV into data/ledger.jsonl")
    p_imp.add_argument("csv_file", help="Path to CSV export file")
    p_imp.add_argument("--source", default=None, help="Optional source tag")
    p_imp.set_defaults(func=cmd_import)

    p_add = sub.add_parser("add", help="Add a single normalized transaction")
    p_add.add_argument("--date", required=True, help="YYYY-MM-DD")
    p_add.add_argument("--time", default="12:00", help="HH:MM")
    p_add.add_argument("--type", choices=["expense", "income"], default="expense")
    p_add.add_argument("--amount", required=True, type=float)
    p_add.add_argument("--category", default="")
    p_add.add_argument("--subcategory", default="")
    p_add.add_argument("--merchant", required=True)
    p_add.add_argument("--account", default="微信")
    p_add.add_argument("--note", default="")
    p_add.add_argument("--tags", default="")
    p_add.add_argument("--feeling", default="")
    p_add.set_defaults(func=cmd_add)

    p_rev = sub.add_parser("review-add", help="Write an AI or personal periodic review to data/reviews.json")
    p_rev.add_argument("--period", required=True, help="e.g. 2026-12")
    p_rev.add_argument("--title", required=True)
    p_rev.add_argument("--summary", required=True)
    p_rev.add_argument("--score", type=int, default=80)
    p_rev.add_argument("--author", default="AI 复盘教练")
    p_rev.add_argument("--highlights", default="[]", help="JSON array of strings")
    p_rev.add_argument("--warnings", default="[]", help="JSON array of strings")
    p_rev.add_argument("--actions", default="[]", help="JSON array of strings or {text,done}")
    p_rev.add_argument("--user-note", default="")
    p_rev.set_defaults(func=cmd_review_add)

    p_sum = sub.add_parser("summary", help="Print structured JSON summary for AI review")
    p_sum.add_argument("--month", default=None, help="Filter YYYY-MM")
    p_sum.set_defaults(func=cmd_summary)

    p_bld = sub.add_parser("build", help="Compile data/ into data/bundle.js for local HTML")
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
