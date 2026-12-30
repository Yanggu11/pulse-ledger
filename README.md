# 脉账 PulseLedger

> **极致轻量 · 100% 本地离线 · 零上传 · 专为 AI 协同记账与消费复盘打造的个人财务分析看板**

[![License: MIT](https://img.shields.io/badge/License-MIT-teal.svg)](LICENSE)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-brightgreen.svg)
![Privacy First](https://img.shields.io/badge/Network_Calls-None_(CSP_Locked)-blue.svg)

---

## ✨ 为什么做 PulseLedger？（与手机记账 App 的区别）

手机记账 App 已经有基础的柱状图和分类饼图，但它们通常：**① 数据锁在云端**、**② 缺少真正能改变消费习惯的深度洞察**、**③ 无法直接与你的 AI 助手联动复盘**。

**脉账 PulseLedger** 全仓库不到 200 KB，**零 `node_modules`、零 `pip install`、零后端服务器**，双击本地 `index.html` 即可离线运行，并内置多项“手机 App 没有”的独特功能：

### 🎁 核心与惊喜功能
1. **📊 扎实基础看板**：月度收支与净结余叠加图（支持点击下钻月份）、分类环形图 + 预算进度条、每日消费脉冲 + 7 日滑动均线、月末花销速度仪（Burn-Rate Forecast & 剩余天数安全日限额）。
2. **⏳ 生命工时账单 (Work-Hours Cost)**：输入月薪与工时，把每一笔消费、每一个分类自动换算成 **“你为此工作了多少小时/工作日”**。
3. **🌊 资金流向桑基图 (Money Flow Sankey)**：纯手写交互式 SVG 桑基图，一图看穿「收入来源 → 资金池 → 各大支出分类 & 净结余」。
4. **🔥 消费生物钟 (星期 × 时段 2D 热力矩阵)**：揪出你的“周五报复性消费”、“深夜 23 点情绪外卖”和“下午茶摸鱼高峰”。
5. **📅 GitHub 风格消费热力日历 & 零消费自律日连击**：把「一天不花钱」游戏化，统计零消费日占比与最长连击纪录。
6. **🕵️ 隐形刺客雷达（自动续费 + 拿铁因子）**：
   - 自动跨月扫描重复扣款（iCloud / 视频会员 / AI 订阅等），暴露**年度固定支出黑洞**与下次预计扣款日；
   - 揪出 ≤ ¥50 的高频小额“拿铁因子”，计算 **5 年 4% 复利机会成本**。
7. **🎭 消费情绪与后悔度 ROI 雷达**：在明细表中一键给消费打标（`🌟超值` / `✅刚需` / `😐一般` / `💸后悔`），量化“花钱幸福率”和“后悔重灾区”。
8. **🧭 建议与复盘闭环**：
   - **财务健康五维雷达图**（储蓄力 / 预算纪律 / 自律度 / 订阅可控 / 平稳度）；
   - **本地即时诊断引擎**（亮点 + 警报 + 可量化省钱处方）；
   - **AI 深度复盘档案 & 可勾选行动清单**（支持 AI 直接写入 `data/reviews.json`，追踪下月执行率！）。

---

## 🔒 隐私、Apple HIG 视觉与灵活本地存储

- **Apple Human Interface Guidelines 设计体系**：
  - 清晰区分 **控制层**（半透明磨砂侧边栏与顶部工具栏）、**辅助层**（次级分组面板、筛选条、原生 `<dialog>` 交易检查器）与 **内容层**（高清晰数据卡片与 SVG 图表）。
  - 全面使用 Apple 系统字体（SF Pro / PingFang SC / SF Mono）与零依赖 **SF Symbols 风格矢量图标**（无 Emoji 杂音）。
  - 原生支持 **跟随系统 / 浅色 / 深色** 模式，并在设置与 OS 媒体查询层面双重支持 **降低透明度 (`prefers-reduced-transparency`)** 与 **增强对比度 (`prefers-contrast: more`)**。
- **放宽且无缝的本地存储体验**（依然零外部上传、零云端依赖）：
  - **浏览器 IndexedDB 自动持久化**：打开即用，拖入 CSV、编辑/删除明细、添加储蓄目标、勾选复盘清单都会自动写入本机大容量 IndexedDB，刷新不丢失。
  - **可选本地服务实时同步**：运行 `python3 scripts/ledger_cli.py serve` 启动 `127.0.0.1:8765`，网页中的所有改动会直接实时写回项目 `data/` 目录。
  - **多格式备份与互通**：支持一键完整 JSON 备份/恢复、标准 CSV 导出、`data/bundle.js` 与 `data/ledger.jsonl` 导出。
- **Git 隐私防火墙**：`.gitignore` 默认严格屏蔽 `data/*` 与所有 `.csv/.xlsx` 文件；内置 `python3 scripts/ledger_cli.py check-privacy` 在 `git push` 前一键体检。

---

## 🗂️ 轻量化“AI 可写本地数据库”架构

无需安装 MySQL/PostgreSQL，也不把账单塞进难维护的纯 `.txt`：

```text
pulse-ledger/
├── index.html                  # 双击即开的本地可视化看板（零服务器）
├── assets/
│   ├── style.css               # 现代极简浅色/深色双主题样式
│   ├── charts.js               # 零依赖交互式 SVG 图表引擎（含桑基图/热力图/雷达图）
│   └── app.js                  # 本地分析引擎 + 浏览器端 CSV 解析导入器
├── scripts/
│   └── ledger_cli.py           # 仅用 Python 3 标准库的 CSV 导入与数据库编译工具
├── examples/
│   ├── sample_mobile_export.csv # 脱敏示例手机账单
│   └── sample_demo.js          # 开源演示数据（新克隆用户开箱可见效果）
├── data/                       # 🔒 100% gitignored！你的私人数据只在这里
│   ├── ledger.jsonl            # 轻量化结构化账本（每行1条JSON，追加友好、自动去重）
│   ├── reviews.json            # AI & 个人周期复盘档案 + 行动清单
│   ├── config.json             # 预算、时薪与自定义分类规则
│   └── bundle.js               # 由 CLI 编译的本地静态数据包，供 index.html 零跨域读取
└── AI_WORKFLOW.md              # AI 助手自动记账与写复盘的协作指南
```

---

## 🚀 快速开始

### 方式一：AI 自动导入 + 深度复盘（最省心！）
1. 从手机记账 App / 微信 / 支付宝导出 `.csv` 账单。
2. 直接把 CSV 文件交给你的 AI 助手（或本地终端运行）：
   ```bash
   python3 scripts/ledger_cli.py import ~/Downloads/我的账单.csv
   ```
3. 查看结构化月度摘要，并让 AI 写入本月复盘：
   ```bash
   python3 scripts/ledger_cli.py summary --month 2026-12
   ```
4. **双击打开 `index.html`**，所有图表与 AI 复盘即刻呈现！

### 方式二：纯网页拖放导入（不敲一行命令）
1. 直接双击打开 `index.html`。
2. 切换到「📒 账本明细与同步」，把手机导出的 CSV **直接拖进网页**（自动兼容 UTF-8 / GB18030 编码防乱码，自动去重分类）。
3. 点击「导出 `data/bundle.js`」覆盖保存到项目 `data/` 目录即可永久离线保存。

### 推送到 GitHub 前的安全检查
```bash
python3 scripts/ledger_cli.py check-privacy
```

---

## 📄 开源协议

本项目基于 [MIT License](LICENSE) 开源，欢迎 Fork 与二次定制。
