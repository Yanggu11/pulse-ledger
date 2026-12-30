# 🤖 AI 自动记账与复盘协作协议 (AI Workflow Guide)

本仓库采用 **本地文件即数据库**（`data/ledger.jsonl` + `data/reviews.json` + `data/config.json`），专为与 AI 助手（Antigravity / Claude / Cursor / Codex 等）无缝协作而设计。

## 1. 收到用户的手机账单 XLSX / CSV 时，AI 的标准执行步骤

1. **导入并自动去重/分类**（原生支持 `.xlsx` 和 `.csv`，零第三方依赖）：
   ```bash
   python3 scripts/ledger_cli.py import /path/to/user_export.xlsx
   # 或 .csv
   python3 scripts/ledger_cli.py import /path/to/user_export.csv
   ```
2. **查看结构化统计摘要**（无需读取全部原始行）：
   ```bash
   python3 scripts/ledger_cli.py summary --month 2026-12
   ```
3. **检查异常分类或模糊商户**：
   如果摘要或最近导入的 `data/ledger.jsonl` 中有被归为 `其他` 的重要消费，AI 可以直接修正 `data/ledger.jsonl` 中对应行的 `category`、`subcategory`、`tags` 或 `note`，并重新编译：
   ```bash
   python3 scripts/ledger_cli.py build
   ```
4. **写入本月深度复盘报告**（亮点 + 警报 + 下月可执行行动清单）：
   ```bash
   python3 scripts/ledger_cli.py review-add \
     --period 2026-12 \
     --title "12月消费复盘：咖啡拿铁因子偏高，储蓄率创新高" \
     --score 82 \
     --summary "本月总收入与结余表现稳健，但工作日高频小额饮品与深夜外卖占比偏高。" \
     --highlights '["储蓄率达到 46%，超出目标","零消费自律日达到 9 天"]' \
     --warnings '["22:00 后深夜消费共 6 笔，存在情绪性消费倾向","发现 4 项连续包月订阅，年化支出 ¥1,176"]' \
     --actions '["下月每周设置 2 天无外卖日","取消长期未使用的视频平台自动续费","将单笔超过 ¥300 的非刚需购物加入 24 小时冷静期"]'
   ```
5. **用户只需双击打开本地 `index.html`**（或刷新浏览器），所有最新图表、工时换算、热力图、订阅雷达与 AI 复盘即刻生效！

## 2. 数据字段规范 (`data/ledger.jsonl`)

每行一条严格 JSON：
```json
{"id":"tx_a1b2c3d4e5f6","date":"2026-12-15","time":"23:18","type":"expense","amount":46.5,"category":"餐饮","subcategory":"夜宵","merchant":"美团外卖-烧烤","account":"微信","note":"加班夜宵","tags":["深夜消费"],"feeling":"冲动","source":"wechat.csv"}
```

## 3. 开源隐私底线

推送代码到 GitHub 前，始终运行：
```bash
python3 scripts/ledger_cli.py check-privacy
```
确保输出 `"status": "SAFE"`。
