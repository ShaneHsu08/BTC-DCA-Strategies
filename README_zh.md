# 定投策略模拟器

[English](README.md)

<div align="center"><h1><a href=https://dca.btc.sv>在线演示</a></h1></div>

一个基于React的Web应用程序，用于比较不同的定投(DCA)策略。支持对多种资产（包括比特币和各种ETF）进行最多八种策略的模拟和比较。

## 关于定投

### 为何定投？
- 看好BTC的长期价值，但希望避免一次性投入带来的择时风险，分散买入时点，降低整体风险。
- 看好BTC的长期价值，但由于资金有限、希望逐步建仓。
- 虽然看不懂 BTC 的短期走势，但认为其长期有持有价值，希望通过定投分散波动风险，以相对平均的低价持有一些 BTC。
- 有‘强制储蓄、长期攒币’的需求，希望通过定投将每月零散资金（如工资结余）转化为 BTC，既避免资金闲置或随意消费，又能长期积累资产。
总之，定投一种资产的前提是你看好这种资产的长期价值。

### 三种策略
1. 标准定投策略：固定金额定期投资，比如每周固定投入500美元。
- 优点：最为简单，多数交易所直接支持，只要在固定时间转入资金执行买入即可。
- 缺点：不管现在价格是高是低都投一样的钱，成本会高一些。
2. 动态定投策略：在标准定投基础上加上一点择时操作，最常见的是使用 RSI 指标（例如 RSI>70 时视为‘市场超买、多数人买入’，此时少买；RSI<30 时视为‘市场超卖、多数人卖出’，此时多买）
- 优点：价格较低时增加投入可能降低平均成本，实际成本和回撤取决于行情与资金约束。
- 缺点：每次定投需根据指标（如 RSI）计算具体投入金额，操作步骤比标准定投多，部分交易所可能不直接支持，需手动计算或借助工具。
3. 价值平均策略（VA）：定期增加固定的持币价值，例如每周目标持币价值固定增加 500 美元，若本周币价猛涨，现有持币价值已超过按预设路径递增的本期目标，就少买甚至卖掉超出目标的‘超额’部分。
- 优点：可以看作是一种被动的高抛低吸策略，遇到长期震荡市，能更快摊低持币成本。计算也比较简单。
- 缺点：遇到市场暴跌时需要补充大量资金，可能缺乏预算难以执行；遇到市场暴涨时需要卖出大量持币，不利于“囤币党”。我们可以对此作些改进，限制每次投入/卖出的最大金额。

### 何时停止
- 法币本位：比如总投入达到10万美元就停止。
- BTC本位：比如持币数量达到1BTC就停止。
- 策略性止盈：用价值平均策略时，如果市场持续上涨，持仓收益已达到预设目标（或持币成本远低于当前市场价），那就可以考虑止盈离场，开启下一轮定投。
- 遇到紧急资金需求（如医疗、房贷等短期必须支出的费用）时，应暂停或停止定投 —— 定投的前提是‘用闲钱投资’，优先保障日常生活流动性，避免因资金挪用影响生活或被迫亏损离场。
- 若对 BTC 长期价值的核心判断发生改变（如出现根本性监管风险、底层技术被颠覆等），导致‘长期持有’的逻辑失效，应立即停止定投，避免持续亏损。

定投最大的敌人不是市场，而是半途而废的自己。关键是选一个你能长期执行、无压力的策略，然后像吃饭睡觉一样坚持下去。

## 关于本程序
- 使用来自Yahoo Finance的真实历史价格数据（2015年至今），通过自定义后端API提供服务。
- 支持灵活的定投频率：每日、每周或每月。请选择最适合您生活方式和现金流的定投计划。
- 可设置手续费、价差、滑点、换汇成本和成交限制。
- 结果仅供参考。

## 功能特性

### 支持的资产（共21种）
- **加密货币**: 比特币 (BTC), 以太坊 (ETH), BNB, Solana (SOL), XRP, 莱特币 (LTC)
- **全球股票**:
  - Vanguard FTSE All-World UCITS ETF (VWRA)
  - iShares Core MSCI World UCITS ETF (IWDA)
  - Vanguard Total World Stock ETF (VT)
  - iShares Core S&P 500 UCITS ETF (CSPX)
  - Vanguard Total Stock Market ETF (VTI)
  - iShares STOXX Europe 600 UCITS ETF (EXSA)
  - Vanguard FTSE Emerging Markets ETF (VWO)
- **固定收益（债券）**:
  - Vanguard Total Bond Market ETF (BND)
  - iShares J.P. Morgan USD EM Bond ETF (EMB)
- **大宗商品**:
  - SPDR Gold Shares (GLD)
  - Invesco DB Commodity Index Tracking Fund (DBC)
- **房地产（REITs）**: Vanguard Real Estate ETF (VNQ)
- **主题与行业**:
  - Invesco QQQ Trust (QQQ)
  - iShares Global Clean Energy ETF (ICLN)
  - Vanguard FTSE All-World High Dividend Yield ETF (VHYL)

### 核心功能
- **标准定投 (Standard DCA)**: 固定金额的定期投资策略
- **动态定投 (Dynamic DCA)**: 基于RSI指标的智能定投策略
- **价值平均法 (Value Averaging)**: 带限制的价值平均策略

### 技术特性
- 📊 实时数据可视化（投资组合价值、BTC累计量、成本基础等）
- 🌍 多语言支持（中文、英文、日文）
- 📱 响应式设计，支持移动端
- ⚡ 基于Vite的快速开发环境
- 🎨 现代化UI设计（Tailwind CSS + ShadCN/UI）

## 技术栈

### 前端
- **框架**: React 19 + TypeScript
- **构建工具**: Vite
- **UI框架**: Tailwind CSS + ShadCN/UI
- **图表库**: Recharts
- **国际化**: 自定义i18n解决方案

### 后端
- **数据采集器**: Python 3 + yfinance + pandas
- **API服务器**: Rust + axum + rusqlite
- **数据库**: SQLite

## 项目结构

```
BTCStrategies/
├── backend/             # 后端服务
│   ├── collector/       # Python数据采集器
│   │   ├── collector.py # 从Yahoo Finance获取数据
│   │   ├── requirements.txt
│   │   └── data.db      # SQLite数据库
│   └── api-server/      # Rust API服务器
│       ├── Cargo.toml
│       └── src/main.rs  # HTTP服务器
├── components/          # React组件
│   ├── ui/             # 基础UI组件
│   ├── Header.tsx      # 页面头部
│   ├── InputForm.tsx   # 参数输入表单
│   ├── ResultsDashboard.tsx # 结果展示面板
│   └── ...
├── contexts/           # React上下文
├── data/              # 静态数据
│   └── assetRegistry.ts # 资产定义
├── i18n/              # 国际化
│   ├── locales/       # 语言文件
│   └── LanguageProvider.tsx
├── services/          # 业务逻辑
│   ├── apiService.ts  # API客户端
│   └── simulationService.ts # 策略模拟服务
├── types.ts          # TypeScript类型定义
└── utils.ts          # 工具函数
```

## 快速开始

### 环境要求
- Node.js 18+
- Python 3.10+
- Rust 2024 Edition（用于API服务器）

### 安装和运行

1. **设置Python数据采集器**:
   ```bash
   cd backend/collector
   python3 -m venv venv
   source venv/bin/activate  # Windows系统: venv\Scripts\activate
   pip install -r requirements.txt
   python collector.py --full  # 获取历史数据
   ```

2. **启动Rust API服务器**:
   ```bash
   cd backend/api-server
   cargo run --release
   # 服务器运行在 http://localhost:3001
   ```

3. **安装前端依赖**:
   ```bash
   npm install
   ```

4. **启动前端开发服务器**:
   ```bash
   npm run dev
   ```

5. **访问应用**:
   打开浏览器访问 `http://localhost:3000`

### 构建生产版本

```bash
npm run build
```

## 使用指南

### 1. 设置参数
- **投资预算**: 设置每期基础投资金额
- **投资频率**: 选择每日、每周或每月
- **时间范围**: 选择模拟的开始和结束日期
- **动态定投参数**: 配置RSI阈值和对应的投资金额
- **价值平均法参数**: 设置目标增长和买卖限制

### 2. 运行模拟
点击"运行模拟"按钮，系统将基于历史数据计算所选策略的表现。

### 3. 分析结果
- 查看关键指标对比（ROI、BTC累计量、最大回撤等）
- 分析投资组合价值变化趋势
- 比较不同策略的资本效率

## 策略说明

### 标准定投 (Standard DCA)
- 按固定频率（每日/每周/每月）投资相同金额
- 简单易执行，心理压力小
- 适合长期投资者

### 动态定投 (Dynamic DCA)
- 基于RSI指标调整投资金额
- RSI < 自定义阈值: 增加投资（市场超卖）
- RSI > 自定义阈值: 减少投资（市场超买）
- 平衡风险与收益

### 价值平均法 (Value Averaging)
- 目标：投资组合价值每期增长固定金额
- 低于目标时买入，高于目标时卖出
- 设置买卖限制避免极端操作

## 数据说明

[V3.1 portfolio strategy research and tests](README.md#v31-portfolio-strategy-research)

- 使用从Yahoo Finance获取的真实历史价格数据（2015年至今）
- 数据存储在SQLite数据库中，通过Rust API提供服务
- 包含支持资产的RSI技术指标计算
- 每日运行 `python collector.py` 以更新最新价格

## 开发说明

### 添加新策略
1. 在 `types.ts` 中定义新的策略类型
2. 在 `simulationService.ts` 中实现策略逻辑
3. 在 `InputForm.tsx` 中添加参数输入
4. 在 `ResultsDashboard.tsx` 中展示结果

### 国际化
- 在 `i18n/locales/` 中添加新语言文件
- 在 `LanguageProvider.tsx` 中注册新语言
- 使用 `useLanguage` hook 获取翻译文本

## 部署

### 构建
```bash
npm run build
```

### 预览
```bash
npm run preview
```

## 贡献

欢迎提交Issue和Pull Request来改进这个项目。

## 免责声明

本工具仅用于教育和研究目的，不构成投资建议。投资有风险，请谨慎决策。

## 许可证

MIT License
