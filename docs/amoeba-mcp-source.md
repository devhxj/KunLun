# 阿米巴数据 MCP

三级看板在请求概览、指标明细、站点对比或经营分析时，通过 Streamable HTTP MCP 查询 `hub_ai`。看板用当前用户可见部门的 `site_code` 取数，按现有组织树汇总。MCP 返回站点日实绩，Octop 在请求内计算派生项。

## 启动与连接

为本机进程设置 `AMOEBA_POSTGRES_DSN` 和 `AMOEBA_MCP_TOKEN`。前者使用基于 PostgreSQL 的连接字符串，例如 `host=db.example.com port=5432 dbname=hub_ai user=amoeba_reader`，密码可通过 `PGPASSFILE` 或进程环境提供。后者是独立的 MCP Bearer 令牌。

```powershell
uv run python scripts/amoeba_pg_server.py
```

默认监听 `http://127.0.0.1:8765/mcp`。管理员在 **连接器 → 自定义连接器 → 看板管理 → MCP 数据源** 设置地址和令牌，测试连接后保存。查看其他组织时，以 Octop 的部门权限及站点编码为准。

## 工具

| 工具 | 用途 |
| --- | --- |
| `amoeba_meta` | 查询数据源和已接入实绩的最早、最晚营业日 |
| `amoeba_units` | 按站名、城市或编码搜索站点，也支持无参数列出全部 |
| `amoeba_metrics_catalog` | 查询已接入的指标键、单位、定义和汇总方式 |
| `amoeba_metrics_data` | 按站点、营业日返回日实绩 |
| `amoeba_metric_totals` | 按站点和日期区间汇总，并返回有实绩的站点数和营业日数 |
| `amoeba_board_data` | 看板批量直查接口，一次返回日实绩、最新营业日和可用预算 |
| `amoeba_board_data_json` | 可选的批量接口，以单个 JSON 文本返回与 `amoeba_board_data` 相同的数据。看板优先使用它，减少大结果集的重复编码和校验。 |
| `amoeba_budgets` | 查询月度或年度预算，当前返回空结果 |
| `amoeba_employees` | 可选。按 `unit_keys` 与 `period`（YYYY-MM）返回月绩效实绩。每条 `rows` 记录含 `unit_key`、`employee_id`、`name`、`period` 和以元计的 `amount`，每个员工、站点和月份一条。看板汇总授权范围内的实绩取前五，点击可进入贡献金额最大的可见站。当前随包 hub_ai 数据源没有员工薪酬表。 |

AI 查询经营数据时，可以先查目录和数据日期，再用站点搜索获取编码。比较多站点或多日用 `amoeba_metric_totals`，查看日明细用 `amoeba_metrics_data`。这两个工具接受相同的参数。

数据分析专家可在自定义连接器中配置同一 MCP 地址及 Bearer 令牌。生成个人静态看板时，把查询范围、营业日期、单位和空缺状态写进自包含的 HTML 文件，再通过「我的看板」上传。HTML 内只保存本次查询结果，令牌仅由连接器保管。MCP 服务以令牌授权，使用专家的连接器应由有权访问该数据的账户配置。

```json
{
  "unit_keys": ["从 amoeba_units 取得的站点编码"],
  "metric_keys": ["gas", "die"],
  "date_from": "2026-10-28",
  "date_to": "2026-11-02"
}
```

日期使用 `YYYY-MM-DD`，包含起止两天。实绩粒度为 `unit_key + date + metric_key`。`unsupported_metric_keys` 表示源库当前未映射的指标，`no_data_metric_keys` 表示这次查询范围内没有记录的已接入指标。有记录的实测零以数值 `0` 返回。查询结果中的单位来自同一份指标目录。

## 已接入口径

| 指标键 | 单位 | hub_ai 字段 |
| --- | --- | --- |
| `gas`、`die` | 吨 | `s3_oil_sales_daily_gun_out.sale_qty_ton`，按汽油和柴油分类 |
| `lng` | 吨 | `s3_gas_sales_daily.sales_qty`，只取 LNG 的千克记录，除以 1,000 |
| `oilcust`、`noncust` | 人 | `s3_customer_count_by_period.oil_customers`、`nonoil_customers` |
| `rev`、`nonoilgp` | 元 | `s3_nonoil_inventory_sum.income`、`gross_profit` |
| `invcost` | 元 | `s3_nonoil_inventory_sum.end_inv_amt`，区间内取各站最新快照后相加 |

完整表结构可向业务数据维护方查阅 `hub_ai` 数据字典。流量类指标按站点和日期累加。比率在 Octop 汇总完分子和分母后计算。利润、折扣、充电、CNG、预算等当前缺少取数条件，相关卡片留空。
