# 详细设计

## 1. 前端模块

### 1.1 页面编排

`src/app/page.tsx` 只管理首页状态和流程：

- 读取状态与可用策略；
- 创建同步/筛选任务并轮询进度；
- 管理当前应用条件、编辑草稿、选择器和编辑弹窗状态；
- 调用模块化组件展示页面。

页面不保存 K 线绘图和自定义条件表单细节，这些实现位于 `src/app/components/`。

### 1.2 组件职责

| 文件                               | 职责                                          |
| ---------------------------------- | --------------------------------------------- |
| `components/custom-editor.tsx`     | 自定义条件草稿、收藏命名、确认与 Toast        |
| `components/rule-selector.tsx`     | 预设和收藏选择、编辑入口、删除确认            |
| `components/screening-results.tsx` | 结果表、同花顺跳转、条件字段与图表标记传递 |
| `components/stock-chart-window.tsx` | 通用本地 K 线窗口、SVG 图表与日期标记 |
| `components/trading-calendar-status.tsx` | 首页日历状态、自动刷新和手动更新 |
| `components/status-widgets.tsx`    | 数据指标卡、任务进度条                        |
| `components/dialogs.tsx`           | 通用命名、确认和状态提示弹窗                  |
| `lib/custom-conditions.ts`         | 默认条件、条件定义编译和说明摘要              |
| `lib/types.ts`                     | 页面/API DTO 类型                             |

### 1.3 条件编辑交互

条件选择器与编辑器是两层弹窗：

1. 选择器中的“编辑”仅复制收藏配置到草稿并打开编辑器，不改变 `selected`。
2. 编辑器保存后更新收藏文件并关闭，选择器仍在底层，因此用户回到筛选条件列表。
3. 只有在选择器中点击条件主区域时，才应用该条件。
4. 若被编辑的收藏正是当前已选条件，保存后仅同步该已选条件的最新配置和摘要。

## 2. 自定义条件定义

前端与收藏服务都将 UI 配置编译为受控 JSON：

```json
{
  "version": 1,
  "operator": "all",
  "conditions": [
    { "type": "exclude_st" },
    { "type": "limit_up_days_ago", "days_ago": 3 },
    { "type": "volume_ratio_days_ago", "days_ago": 0, "minimum": 3 }
  ]
}
```

`operator` 当前固定为 `all`，即所有启用条件必须同时满足。页面不接受用户输入 JavaScript、SQL 或任意表达式。

### 2.1 量比

`volume_ratio_days_ago` 参数：

- `days_ago`：0 表示当日，正整数表示此前交易日；
- `minimum`：量比下限，默认 3。

盘中当日量比：

```text
当前累计成交量 / 已过交易分钟数
-------------------------------- = 量比
此前 5 个交易日平均每分钟成交量
```

盘后或历史日量比：

```text
目标交易日成交量
---------------- = 量比
此前 5 个交易日平均成交量
```

### 2.2 涨停

涨停判断使用原始价格：

```text
涨停价 = round_to_cent(昨收 × (1 + 涨停比例))
是否涨停 = 原始收盘价（按分） >= 涨停价（按分）
```

比例由股票代码所属板块确定：主板 10%，创业板/科创板 20%，北交所 30%。以“分”进行整数比较，避免二进制浮点误差。

### 2.2 高位震荡

`high_consolidation` 有六个可调参数。

| 参数 | 默认值 | 含义 |
| --- | --- | --- |
| `bars` | 12 | 检查最新多少根有效 K 线 |
| `min_gain` | 25 | 拉升涨幅下限，单位为百分数 |
| `max_gain` | 60 | 拉升涨幅上限，单位为百分数 |
| `min_sideways_bars` | 3 | 横盘段最少 K 线根数 |
| `max_up` | 5 | 横盘向上偏离上限，单位为百分数 |
| `max_down` | 10 | 横盘向下偏离上限，单位为百分数 |

1. 取最近 `x = bars` 根有效 K 线。只读取前复权开盘价和收盘价。盘中临时 K 线进入筛选时，以快照最新价作为这根 K 线的收盘价。有效 K 线不足或缺少有效价格时，返回「不可用」。
2. 从左往右尝试第 1 根到第 `x - min_sideways_bars` 根作为分界点。分界点及之前属于拉升段，之后到最新一根属于横盘段。
3. 拉升涨幅为 `(拉升段最高收盘价 − 拉升段最低开盘价) ÷ 拉升段最低开盘价 × 100%`。最低开盘价并列取最后一次，最高收盘价并列取第一次。若最低开盘价出现在最高收盘价右边，或涨幅低于下限，继续尝试下一个分界点。若涨幅超过上限，直接判定未命中，因为扩大拉升段后，最低开盘价只会持平或下降，最高收盘价只会持平或上升。
4. 以拉升段最高收盘价为基准，横盘段每个开盘价和收盘价都须落在 `[基准价 × (1 − max_down / 100), 基准价 × (1 + max_up / 100)]` 内。横盘期间可以创新高，仍按同一个分界点计算。涨幅上下限与横盘价格上下界均包含等于。
5. 首个同时满足条件的分界点即为命中，其日期写入 `values.split_date`。候选点全部试完仍未命中时，返回「不符合」。

实现先逆序预计算每个横盘后缀的开盘价和收盘价极值，再正序维护拉升段极值。每只股票耗时和额外空间均为 `O(x)`。

## 3. 本地 K 线

### 3.1 数据接口

`GET /api/stocks/:code?days=N` 返回最多 90 条有效日线及相关指标。数据按日期倒序读取，前端反转后按时间正序绘制。

返回数据包括：

- 前复权 OHLC、成交量；
- MA5、MA10、MA60、DKX；
- 原始收盘价、昨收价，用于涨停配色。

### 3.2 SVG 绘制

图表使用固定逻辑画布 `740 × 520` 与 `preserveAspectRatio="xMidYMid meet"`。绘制区域分为：

- 顶部图例；
- K 线与均线主图区；
- 底部成交量区。

配色：

| 情况     | K 线实体     | 影线 | 成交量 |
| -------- | ------------ | ---- | ------ |
| 普通上涨 | 白底红色空心 | 红色 | 红色   |
| 涨停     | 白底紫色空心 | 紫色 | 紫色   |
| 下跌     | 绿色实心     | 绿色 | 绿色   |

MA5 为橙色、MA10 为紫色、MA60 为蓝色、DKX 为黑色实线。每条均线从第一个非空指标值开始，以 SVG `M` 起笔，避免 MA60 因前导空值缺失。

### 3.3 缩放与拖动

组件保存 `{ start, count }` 作为横轴视口：

- 原始数据最多 90 根；
- 滚轮向上将 `count` 乘以 0.8，向下乘以 1.25，范围最少 15 根、最多全部数据；
- 缩放后视口右端锚定最新 K 线；
- SVG 使用非 passive 原生 `wheel` 监听并调用 `preventDefault`，避免滚轮带动主页；
- 指针按下后使用 pointer capture，将水平位移换算为交易日位移；
- SVG 设置 `user-select: none`，避免拖动时选中图例文字。

### 3.4 通用 K 线标记

`StockChartWindow` 接收可选的 `markers` 数组。每项包含 `date`（`YYYY-MM-DD`）和 `label`，也可传入 `backgroundColor` 和 `textColor`。默认使用原有深色背景及白色文字。

组件根据日期在当前可见 K 线中定位。标签位于上影线上方，文字水平和垂直居中，细竖线与背景同色。悬停显示 `label · date`。缩放、拖动时重新按当前视窗定位，日期移出可见范围时隐藏。筛选结果页切换股票时传入该股票的标记。

## 4. 任务与 API

筛选结果有 `matched`、`not_matched`、`unavailable` 三种状态。`unavailable` 的直接原因是本次筛选缺少有效的盘中报价/前复权价格，或缺少规则所需的历史日线和指标。可能的外部成因包括停牌、行情源漏报或异常。Worker 在 `screening_results.detail_json` 中记录原因或条件消息，结果页当前只展示命中股票及不可用总数，EBK 也只导出命中股票。

### 4.1 API

| 方法         | 路径                             | 说明                   |
| ------------ | -------------------------------- | ---------------------- |
| `GET`        | `/api/status`                    | 数据状态与概览         |
| `GET/POST`   | `/api/trading-calendar`          | 读取日历状态、更新缓存 |
| `POST`       | `/api/jobs/daily-sync`           | 创建或复用日线同步任务 |
| `POST`       | `/api/jobs/realtime-sync`        | 创建实时行情同步任务   |
| `GET`        | `/api/jobs/:id`                  | 读取任务状态和进度     |
| `GET`        | `/api/screening-rules`           | 读取预设和收藏策略     |
| `POST`       | `/api/screening-runs`            | 创建筛选任务           |
| `GET`        | `/api/screening-runs/:id`        | 获取筛选结果           |
| `GET`        | `/api/screening-runs/:id/export` | 导出 EBK               |
| `GET/POST`   | `/api/custom-rules`              | 创建、列出收藏条件     |
| `PUT/DELETE` | `/api/custom-rules/:id`          | 更新、删除收藏条件     |
| `GET/POST`   | `/api/watchlists`                | 日期列表、添加自选股票 |
| `GET/DELETE` | `/api/watchlists/:date`          | 当日明细、删除整日记录 |
| `DELETE`    | `/api/watchlists/:date/:code`    | 删除单只自选股票       |
| `GET`        | `/api/stocks`                    | 股票搜索与分页         |
| `GET`        | `/api/stocks/:code`              | 个股日线和指标         |

### 4.2 按需 Worker

`daily-sync` 和 `screening-runs` 的 API 在写入任务后调用 `launchWorkerOnce()`。该函数启动：

```text
python -m quant_worker.cli worker
```

不带 `--loop` 的 Worker 仅处理一个待执行任务后退出。`npm run worker` 则启动带 `--loop` 的常驻模式。页面使用 800ms 轮询获取任务进度。

### 4.3 条件字段

`src/server/screening-condition-fields.ts` 按条件类型定义字段 `key`、显示名称 `label`、可选的 `chartMarker` 以及 `chartMarkerStyle`。结果接口根据本次任务保存的条件定义确定列，通过 `conditionFields` 返回列定义。缺少本次任务定义时，从已有的命中明细推断。每只股票的字段值从 `screening_results.detail_json` 的对应条件中读取，字符串值通过 `conditionValues` 返回。

启用高位震荡时，`split_date` 以「分界点」为列名。启用了 `chartMarker` 且有日期值时，结果页将日期和标签传给 K 线组件，同时展开可选样式。当前分界点背景使用金黄色 `#F2C94C`，文字使用深色 `#14213d`。其他字段可以只在表格显示，例如数值转成字符串后作为一列返回。

## 5. 数据一致性

### 股票名单与日线

- 手动日线同步先调用 AKShare 刷新名单，按腾讯 `stock_zh_a_spot_tx()`、东方财富 `stock_zh_a_spot_em()`、新浪 `stock_zh_a_spot()` 的顺序选择可用来源。
- 名单使用接口返回的代码和简称，以代码为键写入或更新 `securities`。交易所根据代码推断，ST 状态根据简称识别。刷新按代码新增或更新，未返回的已有证券记录会保留。
- Tushare 通过 `daily(trade_date=…)` 按日期请求日线。手动同步将返回结果按本地活跃名单过滤后入库，含 ST。原始日线、前复权日线和指标按股票代码与交易日期存储。
- 已标记同步的日期不会因名单刷新而重新拉取。接口未提供某只股票的当日日线时，该股在该日无新增日线或指标记录。
- 首页按活跃且非 ST 的证券记录计数。自定义筛选通过「去除 ST」控制筛选范围。

### 交易日历与盘中快照

- `GET /api/trading-calendar` 返回缓存中的最新日期和是否需要刷新。判断用北京时间今天，与缓存中晚于今天的日期逐个比较，今天本身不计入未来交易日，跨年按完整日期比较。
- 首页每次挂载查询一次状态，未来交易日数量不超过 5 个时自动发起一次 `POST /api/trading-calendar`。缓存缺失或无法读取时，未来交易日按 0 个计算。刷新失败或来源未公布更多日期时，手动更新或重新打开首页均可再试。
- 更新接口按需启动 `python -B -m quant_worker.cli refresh-trading-calendar`。Python 通过 AKShare 请求新浪交易日历，将日期去重排序后，保留今天以前最近 100 个交易日及所有大于等于今天的已公布日期，原子替换 `caches/trading-calendar.json` 中的 `tradeDates`。拉取失败时保留已有文件。
- 只有北京时间周一至周五且当天出现在日历中，筛选及实时同步才会启用盘中快照分支。休市或日历无法确认时，筛选用盘后模式，个股接口也跳过临时 K 线。正式日线仍走原来的 Tushare 日期选择和同步流程。
- 筛选任务启动后，`ensure_screening_data` 按北京时间决定模式。交易日 09:15 前以及休市日使用已有正式日线。交易日 09:15 起至 16:00 前走盘中模式。16:00 起运行筛选会先尝试同步当天 Tushare 日线。如果 `history_sync_dates` 已有当天且 `row_count > 0` 的记录，走盘后模式。当天尚未同步到正式日线时，继续用当天快照走盘中模式。
- 盘中使用历史日线和快照组成筛选序列。当天快照开盘价和最新价经前复权后，分别作为临时 K 线的开盘价和收盘价。已有同日正式日线时保留正式日线，防止同一天出现两根 K 线。盘中个股缺少可用前复权报价时，由数据层标记为「不可用」。
- 「今日收阴／阳／平」使用序列的偏移 `0`，即最新一根有效 K 线。收盘价低于、等于或高于同一根的开盘价，对应阴、平或阳。
- 默认复用策略在 15:00 前使用当天 10 分钟内的快照。15:00 起使用当天 15:00 及以后拉取的快照，复用时无需满足 10 分钟有效期。启用 `use_existing_realtime` 时可使用当天最新可用快照，取不到时再拉取。该选项仅在走盘中快照分支时生效。
- 开市日查看本地 K 线时，使用当天已有的最新可用快照，超过 10 分钟仍可展示。已有当天正式日线时跳过临时 K 线。筛选则按自己的缓存策略决定是否重新拉取快照。
- 结果页「数据截至」使用任务保存的 `data_as_of`，它取执行筛选时 `daily_bars` 中的最大交易日期。「盘中快照拉取时间」使用结果接口读取时当天最新的本地快照时间。同一天若另一任务在结果读取前生成了新快照，展示的时间可能晚于本次筛选实际使用的快照。

### 其他数据约定

- 正式日线、原始日线与指标均由 Python Worker 写入。
- 日线保留数为 `RETAINED_TRADING_DAYS = 90`。
- 前端只读 SQLite，不在浏览器中更新市场数据。
- 实时快照不写入正式日线；盘中筛选上下文将实时价格与历史数据组合。
- 自定义收藏与每日自选按用户名存入 SQLite；用户名保存在浏览器 localStorage 的 `__quant-analysis-username__` 中。
- 旧收藏 JSON 首次访问时迁给 `zerol`，保留原文件作为备份。

## 6. 启动与验证

```powershell
npm.cmd install
python -m pip install -r requirements.txt
npm.cmd run db:migrate
npm.cmd run dev
```

验证命令：

```powershell
python -m unittest discover -s quant_worker/tests -v
npm.cmd run test:web
npm.cmd run build
```

`npm run dev` 只启动 Next.js 开发服务；任务执行由 API 按需拉起 Worker。需要持续处理队列时，额外运行 `npm run worker`。
