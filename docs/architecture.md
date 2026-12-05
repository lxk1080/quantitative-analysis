# 系统架构

## 1. 架构概览

项目以单机本地部署为目标。浏览器只与 Next.js 通信；Next.js 负责页面、HTTP API、任务创建和结果读取；Python Worker 负责耗时的数据与计算工作；两端通过同一个 SQLite 数据库协作。

```text
浏览器
  │
  ▼
Next.js App Router
  ├─ 页面：主页、股票浏览、个股页
  ├─ 组件：条件编辑、条件选择、结果、本地 K 线、弹窗
  ├─ Route Handlers：状态、任务、筛选、股票、收藏
  └─ SQLite 读取 / 创建任务
          │
          ▼
Python Quant Worker
  ├─ 行情 Provider 与同步
  ├─ 前复权重建与指标计算
  ├─ 自定义条件与预设策略执行
  └─ 写入任务状态和筛选结果
          │
          ▼
SQLite
```

## 2. 技术边界

| 层       | 技术                           | 职责                               |
| -------- | ------------------------------ | ---------------------------------- |
| Web      | Next.js 15、React、TypeScript  | 页面渲染、交互、Route Handlers     |
| 数据访问 | better-sqlite3、Drizzle schema | SQLite 读取、迁移定义              |
| 计算     | Python 3.12 Quant Worker       | 同步、复权、指标、筛选任务         |
| 数据库   | SQLite                         | 证券、日线、指标、任务、筛选结果   |
| 图表     | 原生 SVG                       | 本地 K 线、均线、DKX、成交量及交互 |
| 外部跳转 | 同花顺个股页                   | 仅新标签页跳转，不嵌入 iframe      |

前端不得在浏览器内计算指标或执行全市场筛选；Python 不承担页面渲染。这样可避免规则公式在两端分叉。

## 3. 目录结构

```text
src/
  app/
    api/                         Route Handlers
    components/
      custom-editor.tsx          自定义条件编辑弹窗
      rule-selector.tsx          预设/收藏条件选择器
      screening-results.tsx      结果表、条件字段、图表标记数据
      stock-chart-window.tsx      通用本地 K 线窗口和 SVG 图表
      trading-calendar-status.tsx 首页日历状态和更新入口
      status-widgets.tsx         指标卡和任务进度
      dialogs.tsx                命名、确认、Toast 弹窗
    lib/
      types.ts                   前端 DTO 类型
      custom-conditions.ts       条件默认值、摘要与定义编译
    stocks/                      股票浏览与个股详情页
    page.tsx                     首页状态与流程编排
  db/                            SQLite client 与 Drizzle schema
  server/                        Worker 启动、收藏与预设服务
    trading-calendar.ts          读取本地交易日历并启动刷新
    screening-condition-fields.ts 筛选条件字段定义及结果映射
quant_worker/
  providers/                     Tushare、AKShare 等 Provider
  strategy_rules/                预设与自定义条件执行逻辑；旧收藏 JSON 留作备份
  services.py                    同步、复权、指标相关服务
  worker.py                      任务领取与执行
  trading_calendar.py            拉取并裁剪新浪交易日历
drizzle/                         SQL migration
scripts/dev.mjs                  本地开发服务器启动脚本
```

## 4. 数据与任务流

### 4.1 同步

1. 用户点击「同步历史与今日数据」，页面调用 `POST /api/jobs/daily-sync`。
2. API 在 `sync_jobs` 中创建或复用日线同步任务。
3. API 按需启动一次 `python -m quant_worker.cli worker`。
4. Worker 通过 AKShare 刷新 SQLite 的 `securities` 表。股票名单按腾讯 → 东方财富 → 新浪的顺序取第一个可用来源。
5. Worker 以刷新后的本地活跃名单（含 ST）为范围，通过 Tushare 按日期获取待同步日线，重建前复权数据和指标，并保留每只股票最近 90 条有效日线。
6. 页面轮询 `GET /api/jobs/:id` 显示进度。

正式日线的补齐由 Worker 按自然日向前检查，排除周六和周日，并根据 `history_sync_dates` 找出尚未查询的日期。周一至周五的节假日也可能请求 Tushare，这一步不读取交易日历。

盘中快照单独通过 AKShare 获取，来源顺序为新浪 → 东方财富 → 腾讯，保存到 `caches` 的 JSON 文件。

首页通过 `/api/trading-calendar` 查询日历状态并触发按需更新。Next.js 调用 Python 从新浪拉取日历，两端共享 `caches/trading-calendar.json`。Worker 用日历确认当天是否开市，这是判定筛选模式的一步。打开 K 线窗口时，也会检查当天是否开市，再决定是否读取当天快照来合成临时 K 线。

筛选前由 Worker 结合交易日历、北京时间和当天正式日线的同步状态判定盘中或盘后。休市、日历尚未确认开市、交易日 09:15 前为盘后。交易日 09:15 起至 16:00 前为盘中，16:00 起先尝试同步 Tushare 当天日线，入库后为盘后，尚未入库则仍为盘中。盘中模式采用当天快照和历史日线，盘后模式采用正式日线。规则层接收按日期排序的有效 K 线序列，「今日收阴／阳／平」使用序列最后一根。

### 4.2 筛选

1. 页面将预设 ID 或自定义 JSON 定义提交到 `POST /api/screening-runs`。
2. API 校验请求；收藏条件由服务端按用户名从 SQLite 读取并编译。
3. Worker 执行条件，写入筛选运行记录和结果。
4. 页面读取 `GET /api/screening-runs/:id` 并显示命中项。

Worker 在条件结果中保留计算明细，例如高位震荡命中时的 `split_date`。Next.js 根据该次运行的条件定义组装结果列和各股票的字段值。结果页负责把配置了图表标记的字段转换为日期、标签及可选样式。通用 K 线组件只按日期绘制标记，股票浏览和历史自选也可复用这一组件。

Worker 将“条件不满足”和“数据不可用”分别写为 `not_matched`、`unavailable`。盘中若没有该股票的有效快照报价或无法构建前复权价格，或者历史数据/指标不足以计算规则，结果为 `unavailable`。结果页汇总不可用数量，命中列表与 EBK 导出只使用 `matched`。

### 4.3 自定义收藏

收藏保存在 SQLite 的 `user_custom_collections` 表，`config_json` 保留完整配置。旧 `custom-*.json` 文件首次访问时迁入用户名 `zerol`，原文件保留作备份；Worker 只接收编译后的条件定义。每日自选使用 `daily_watchlists` 和 `daily_watchlist_stocks` 表，按用户名与日期隔离。

## 5. 主要持久化对象

| 对象                                   | 用途                   |
| -------------------------------------- | ---------------------- |
| `securities`                           | 证券主数据和可筛选状态 |
| `daily_raw_bars`                       | 原始日线锚点数据       |
| `daily_bars`                           | 前复权日线             |
| `daily_indicators`                     | MA、DKX、MADKX10       |
| `realtime_quotes`                      | 旧版实时行情表，当前盘中快照存为本地 JSON |
| `sync_jobs`                            | 同步与筛选的异步任务   |
| `screening_rules`                      | 内置规则元数据         |
| `screening_runs` / `screening_results` | 筛选运行与结果         |
| `user_custom_collections`              | 按用户名保存自定义条件 |
| `daily_watchlists` / `daily_watchlist_stocks` | 每日自选记录 |
| `sync_audit_logs`                      | 同步审计日志           |

## 6. Worker 运行模式

- **按需模式**：同步或筛选 API 会拉起一个单次 Worker，处理一个队列任务后退出；适合本地交互。
- **常驻模式**：`npm run worker` 对应 `python -m quant_worker.cli worker --loop`，持续轮询任务表；适合长时间运行。

两种模式共享同一 SQLite 数据库，部署时不应同时以多个无协调实例争抢同一任务队列。
