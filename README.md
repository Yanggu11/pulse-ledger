# 脉账 PulseLedger

> **本地优先 · 极致轻量 · Apple HIG 体验 · 支持 MCP AI 协作的个人记账与消费复盘看板**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-brightgreen.svg)
![Apple HIG](https://img.shields.io/badge/Design-Apple_HIG-black.svg)
![MCP Ready](https://img.shields.io/badge/AI-MCP_Server-purple.svg)

🌐 **在线演示（纯前端内置示例数据，零后端）**：开启 GitHub Pages 后可直接访问 `https://yanggu11.github.io/pulse-ledger/`

---

## ✨ 核心特性（v2.1）

### 1. 数据正确性优先（P0 地基）
- **退款精准冲减原分类**：退款记录（`type: "refund"`）自动冲减原支出分类，**绝不虚增收入**（买 ¥300 退 ¥300 → 该分类净支出为 ¥0）。
- **完整账户体系与互转**：保留 `转账 / 还款 / 提现`（`type: "transfer"`），自动追踪每个账户余额，**转账不影响收支统计**；支持在设置中配置各账户期初余额。
- **多币种记账与可编辑汇率**：支持 `CNY / EUR / CHF / GBP / USD / HKD / JPY`，顶部一键切换 `CNY ¥ / EUR €` 显示币种，预算、时薪、图表单位全站同步，且可在设置中自定义汇率。
- **单一规则真相源**：所有分类关键词、汇率默认值与拿铁因子阈值（统一 **`≤ ¥50`**）均由 [rules/categories.json](rules/categories.json) 统一管理，前后端与文档完全一致。

### 2. Apple HIG 体验与日常顺手（P1 核心体验）
- **三层视觉架构**：控制层（磨砂侧边栏/工具栏）· 辅助层（分组面板、原生 `<dialog>` 交易检查器）· 内容层（高清晰数据卡片），全面采用系统字体与零依赖 **SF Symbols 矢量图标**。
- **完整无障碍支持**：支持 **跟随系统 / 浅色 / 深色**、**降低透明度（Reduce Transparency）**、**增强对比度（Increase Contrast）** 与 **减少动态效果**。
- **10 秒极速记账**：顶部「记一笔」（快捷键 `N`）自动记住上次分类、账户与币种；输入历史商户自动预填；金额回车直存。
- **5 秒可撤销 Toast**：删除或修改账单无需二次确认弹窗，立即生效并提供 5 秒一键撤销。
- **周期账单 & 月度收尾提醒**：房租/工资/订阅可设为每月周期模板，到期前 3 天提醒并一键入账；自动提醒当月待分类或大额待补备注账单。

### 3. 手机 App 没有的深度洞察
- **🌊 资金流向桑基图** · **🔥 消费生物钟 2D 热力矩阵** · **⏳ 生命工时账单** · **📅 GitHub 风格消费热力日历 & 零消费连击**
- **🕵️ 隐形订阅雷达** · **☕ 拿铁因子侦探（≤ ¥50，含 5 年 4% 复利机会成本）** · **🎛️ 「如果省下来」互动财务沙盘** · **🏆 储蓄目标进度环**

### 4. AI 深度协作与 MCP 工具化
- **内置零依赖 MCP Server**（[scripts/mcp_server.py](scripts/mcp_server.py)）：将 `pulse_summary`、`pulse_import`、`pulse_add_transaction`、`pulse_review_add`、`pulse_verify_actions`、`pulse_learn_rule`、`pulse_check_privacy` 封装为标准 JSON-RPC 2.0 MCP 工具，AI 助手可直接调用。
- **行动项自动核验**：复盘中的量化挑战（如餐饮支出上限、拿铁笔数上限、零消费天数、无外卖天数）自动对接真实账本计算达标状态。
- **分类规则沉淀**：在网页检查器修改分类（或通过 AI 调用 `learn-rule`）时自动沉淀规则，下次导入同类账单直接套用。

---

## 🗂️ 模块化架构

```text
pulse-ledger/
├── index.html                   # 双击即开的本地可视化看板（零服务器）
├── rules/
│   └── categories.json          # 前后端共享的分类规则、汇率与拿铁阈值（¥50）
├── assets/
│   ├── rules.js                 # 浏览器端共享规则镜像
│   ├── icons.js                 # 零依赖 SF Symbols 矢量图标库
│   ├── storage.js               # IndexedDB 大容量持久库 + 本地服务同步 + JSON/CSV 备份
│   ├── xlsx.js                  # 零依赖原生 .xlsx（Excel）浏览器解析器
│   ├── importer.js              # 统一 .xlsx/.csv 解析、多币种折算与历史商户智能预填
│   ├── analytics.js             # 纯函数财务分析引擎（退款冲减、账户余额、行动核验）
│   ├── charts.js                # 零依赖交互式 SVG 图表引擎
│   ├── app.js                   # 轻量 UI 控制器（极速记账、5秒撤销、检查器）
│   └── style.css                # Apple HIG 三层样式 + 深浅色/降低透明度/增强对比度
├── scripts/
│   ├── ledger_cli.py            # 仅用 Python 3 标准库的 CLI & 本地实时同步服务
│   └── mcp_server.py            # 零依赖标准 MCP Server（stdio JSON-RPC 2.0）
├── tests/
│   ├── test_ledger.py           # Python P0/P1/MCP 自动化单元测试
│   └── test_frontend.mjs        # Node.js 前端分析与导入单元测试
├── examples/                    # 脱敏演示数据（克隆或 GitHub Pages 开箱可见）
└── data/                        # 🔒 100% gitignored！你的私人账本只存在这里
```

---

## 🚀 快速开始

### 方式一：纯网页直接使用（支持 `.xlsx` 与 `.csv`）
1. 双击打开 `index.html`（内置 3 个月演示数据）。
2. 点击横幅中的「开始记我自己的账」或直接拖入钱迹 / 微信 / 支付宝导出的 `.xlsx` / `.csv` 账单，所有数据自动存入本机 **IndexedDB**。

### 方式二：命令行 & 本地实时同步
```bash
# 导入手机导出的 .xlsx 或 .csv（自动去重、多币种折算、保留退款冲减与转账）
python3 scripts/ledger_cli.py import ~/Downloads/你的账单.xlsx

# 启动可选本地实时同步服务（网页修改直写 data/ 目录）
python3 scripts/ledger_cli.py serve --port 8765

# 推送到 GitHub 前一键隐私体检
python3 scripts/ledger_cli.py check-privacy
```

### 方式三：接入 AI 助手 MCP Server
在支持 MCP 的客户端（Antigravity / Claude Desktop / Cursor 等）中配置：
```json
{
  "mcpServers": {
    "pulse-ledger": {
      "command": "python3",
      "args": ["/绝对路径/pulse-ledger/scripts/mcp_server.py"]
    }
  }
}
```

### 运行自动化测试
```bash
python3 -m unittest discover -s tests -v
node tests/test_frontend.mjs
```

---

## 📄 开源协议

基于 [MIT License](LICENSE) 开源，欢迎 Fork 与 Star。
