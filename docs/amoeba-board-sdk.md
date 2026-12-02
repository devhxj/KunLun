# 阿米巴三级看板 SDK 1

看板版本是一个 UTF-8 编码的 `.tsx` 文件（最多 2 MiB），默认导出一个无需宿主传入参数的 React 组件。可选的命名导出 `meta` 只供阅读源码时参考，版本名和变更说明来自看板编辑者提交的版本记录。宿主在浏览器编译 TSX，通过 `@kunlun/board` 提供 SDK。

## 从模板开始

将 `amoeba-board-template.tsx` 复制到可写工作区，保留默认导出。编辑器会自动附上当前显示版本供只读参考。新版本起点通过对话确定，直接指定历史版本或全新创建，专家在独立路径编写草稿。技能目录中的 `amoeba-board-v1.tsx` 是内置看板入口，可用于参考现有指标、交互和布局。将其中使用的相对模块和样式改写成 SDK 读取和文件内的展示逻辑。

运行时可导入 `@kunlun/board`、`react`、`react/jsx-runtime`、`antd`、`recharts`、`lucide-react`、`classnames`。源码的所有运行时逻辑放在同一个文件中。类型检查可以在具备宿主对应版本依赖的 TypeScript 环境中进行，把 `amoeba-board-sdk.d.ts` 放在与草稿相同的目录。

```sh
npx tsc --noEmit --strict --jsx react-jsx --lib ES2022,DOM --moduleResolution bundler --module esnext amoeba-board-sdk.d.ts amoeba-board-template.tsx
```

宿主容器提供 `--board-paper`、`--board-ink`、`--board-brand` 等调色变量。用内联样式、antd 组件或带作用域的 `<style>`。自定义类名用本版独有的前缀，并将选择器限制在组件根元素内，避免影响页面工具栏和专家对话。

## 读取数据

`BoardScope` 含 `dim`（`"d"`、`"m"`、`"y"` 或 `"range"`）和可选的 `dept`、`asof`。使用 `BoardPeriodPicker` 和 `useBoardPeriod()` 共享报表时区的昨天或所选周期。自定义区间必须同时传入 `rangeStart` 和 `asof`，两端均计入统计。逐级下钻时传入上级概览的 `asof`（YYYY-MM-DD），排名、走势和明细使用同一截止日。传部门 ID 查询具体部门，传 `null` 或省略时采用当前查看者的默认范围。部门权限由服务端按当前查看者处理。

取数 hook 统一返回 `{ data, loading, error, reload }`。`data` 为本次请求的响应或 `null`，`error` 为 `Error | null`，`reload()` 重试当前参数。参数改变时重新取数。界面可分别处理加载中、失败、空结果与缺失指标；指标的金额以元计，百分数已经乘以 100。

| Hook | 参数 | `data` |
| --- | --- | --- |
| `useBoardTree()` | 无 | `{ departments, restricted }`。部门节点含 `department_id`、`parent_id`、`name`。 |
| `useBusinessHierarchy()` | 无 | 可见的省公司、分公司、片区和站，带 `level` 和最近可见业务上级的 `parent_id`。 |
| `useBoardOverview(options)` | `BoardScope`，可传 `includeComparison: true` 请求经营单位对比 | `{ asof, dim, period_days, groups, metrics, comparison? }`。用 `metric_key` 从 `metrics` 取卡片，周期数值在 `card.dims[dim]`。 |
| `useMetricDetail(key, options)` | 指标键、`BoardScope` | `{ metric, trend, ranking }`，含指标卡、日期趋势、部门排名。 |
| `useBoardSummary(options)` | `BoardScope` | `{ lead, items }`。每条解读包含 `level`、`title`、`evidence`、`action`、`source`。 |
| `useBoardLeaves(options)` | `BoardScope` 加 `metric` 指标键 | `{ rows }`。每行含部门 ID、名称、数值、变化、份额。 |
| `useSharedBoards()` | 无 | 可见的静态看板数组，选中一条可用 `<SharedBoardView board={board} />` 在当前页显示，也可交给 `<SharedBoardList boards={data} />`。 |
| `useBoardLocale()` | 无 | 直接返回 `"zh" \| "en"`，可用于选择 `name_zh` 或 `name_en`。 |

### 展示组件

V2 使用 `QuickRead`、`ReportMetricGroup`、`MetricDrawer`、`UnitComparison`、`SummarySection` 复用内置看板的快读、业务卡片、指标详情、对比表和经营解读。指标卡的 `budgets.m`、`budgets.y` 和 `previous_year` 分别来自月预算、年预算与去年同期实绩。 `useEmployeeRanking(dept, period)` 查询指定月份的员工绩效前五，可选 MCP 工具未配置时返回空值。

四级看板请求 `useBoardOverview({ dept, dim, includeUnitValues: true })`。同一份经营实绩同时生成总览和 `unit_values[department_id][metric_key]`，用于比较辖内单位。比率按各单位汇总后的分子分母计算。无实绩的值省略，实测零保留。

- `formatMetricValue(value, format, unit, locale?)`、`formatDelta(deltaPct)`、`formatBudgetPct(budgetPct)` 用内置看板的数值格式。
- `MetricIcon` 根据指标键和分类选图标，`SectionIcon` 根据分类选图标。用 `toneOf(metricKey)` 与 `toneStyle(tone)` 获取指标色和对应样式。
- `SegmentedBar` 渲染构成比例，`MeterList` 渲染排行，`BudgetRing` 渲染预算达成，`TrendExplorer` 渲染卡片中的趋势序列。
- `PumpjackLoader` 显示加载动画，`SharedBoardList` 显示共享静态看板并提供预览。

完整字段和组件参数见同目录的 `amoeba-board-sdk.d.ts`。

## 部署专家和提交版本

每位看板编辑者通过应用获得自己的「三级看板维护」专家实例，与该专家的编辑对话和草稿保存在各自的工作区。专家使用 Octop 原生运行时，启动时将 SDK 技能、声明、模板及 V1 入口同步到工作区的 `.octop/_builtin_skills/amoeba-board-sdk/`。旧布局在工作区根目录下使用 `_builtin_skills/amoeba-board-sdk/`。Python wheel 自带这些材料。需要探索实时指标时，在专家设置中为该实例配置所需的数据工具。

在 `/amoeba` 打开「编辑看板」，直接告诉专家从哪一版开始或全新创建，专家在单独的草稿文件中工作。使用「提交 V3 草稿」或文件面板的「提交为看板版本」保存不可变快照。提交后先审阅完整源码，再显式运行草稿预览。需要改动时用新草稿另建版本。确认后可设为默认；恢复内置版可访问 `/amoeba?version=builtin`。

看板编辑者的预览与已发布版本均在应用同源内执行，具有当前查看者的站点权限。源码应只包含查询与展示逻辑。每次运行预览前审阅源码，避免将连接凭据、登录令牌或真实部门数据写进会分发给看板查看者的源码。
