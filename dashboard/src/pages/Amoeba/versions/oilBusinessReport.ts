import type {
  BusinessReportMetric,
  BusinessReportSection,
} from "./businessReportTypes";

const gasolineSales: BusinessReportMetric = {
  label: ["汽油销量", "Gasoline sales"],
  unit: "吨",
  key: "gas",
  sample: 5855.2671247,
};

const dieselSales: BusinessReportMetric = {
  label: ["柴油销量", "Diesel sales"],
  unit: "吨",
  key: "die",
  sample: 8350.9814677,
};

const lngSales: BusinessReportMetric = {
  label: ["LNG销量", "LNG sales"],
  unit: "吨",
  key: "lng",
  sample: 1006.0311735,
};

const fuelCustomers: BusinessReportMetric = {
  label: ["油品顾客数", "Fuel customer count"],
  unit: "人",
  key: "oilcust",
  sample: 380000,
  note: [
    "客流日报口径，示例值为模拟数据",
    "Daily customer traffic report metric with a simulated example",
  ],
};

// Use November 2026 Yichang branch figures and Wujiagang Maoyuan station grade figures.
// Business account, order band and fill-up figures use the 29 November snapshot.
const nozzleSales: BusinessReportMetric = {
  label: ["当期累计纯枪", "Period nozzle sales"],
  unit: "吨",
  sample: 15212.3,
  note: [
    "汽油、柴油、LNG 和 CNG 合计",
    "Gasoline, diesel, LNG and CNG combined",
  ],
};

const nozzleSalesYoy: BusinessReportMetric = {
  label: ["纯枪同比", "Nozzle sales YoY"],
  unit: "%",
  sample: 9.3,
};

const nozzleBudgetAttainment: BusinessReportMetric = {
  label: ["纯枪月预算完成率", "Monthly nozzle sales budget attainment"],
  unit: "%",
  sample: 98,
  note: [
    "纯枪累计销量除以汽油、柴油和 LNG 月预算合计",
    "Nozzle sales divided by the combined monthly gasoline, diesel and LNG budgets",
  ],
};

const nozzleLifts: BusinessReportMetric = {
  label: ["累计提枪次数", "Period nozzle lifts"],
  unit: "次",
  key: "guntimes",
  sample: 387113,
};

const discountPerTonne: BusinessReportMetric = {
  label: ["吨油折扣", "Discount per tonne"],
  unit: "元/吨",
  sample: 196.9,
  note: [
    "折扣金额除以纯枪销量",
    "Discount amount divided by nozzle sales volume",
  ],
};

const fuelDiscountAmount: BusinessReportMetric = {
  label: ["折扣金额", "Fuel discount amount"],
  unit: "万元",
  sample: 299.51,
};

export const oilBusinessReport: BusinessReportSection[] = [
  {
    id: "overview",
    title: ["经营综述", "Operating overview"],
    metrics: [
      gasolineSales,
      dieselSales,
      lngSales,
      fuelCustomers,
      nozzleSales,
      { label: ["当日纯枪", "Daily nozzle sales"], unit: "吨", sample: 262.6 },
      nozzleSalesYoy,
      nozzleBudgetAttainment,
      nozzleLifts,
      discountPerTonne,
    ],
  },
  {
    id: "sales",
    title: ["销售分析", "Sales analysis"],
    metrics: [
      gasolineSales,
      dieselSales,
      lngSales,
      {
        label: ["加气量", "Natural gas sales"],
        unit: "吨",
        sample: 1006,
        key: "ng",
        note: ["LNG 和 CNG 合计", "LNG and CNG combined"],
      },
      {
        label: ["日均纯枪", "Average daily nozzle sales"],
        unit: "吨",
        sample: 507.1,
      },
      { label: ["汽油同比", "Gasoline sales YoY"], unit: "%", sample: -3.6 },
      { label: ["柴油同比", "Diesel sales YoY"], unit: "%", sample: 6.4 },
      { label: ["汽油占比", "Gasoline share"], unit: "%", sample: 38.5 },
      { label: ["柴油占比", "Diesel share"], unit: "%", sample: 54.9 },
      { label: ["加气量占比", "Natural gas share"], unit: "%", sample: 6.6 },
      {
        label: ["92#汽油销量", "92-grade gasoline sales"],
        unit: "L",
        sample: 273565,
        levels: ["station"],
      },
      {
        label: ["95#汽油销量", "95-grade gasoline sales"],
        unit: "L",
        sample: 130584,
        levels: ["station"],
      },
      {
        label: ["98#汽油销量", "98-grade gasoline sales"],
        unit: "L",
        sample: 10263,
        levels: ["station"],
      },
      {
        label: ["0#柴油销量", "0-grade diesel sales"],
        unit: "L",
        sample: 78246,
        levels: ["station"],
      },
      {
        label: ["下级单位销量贡献率", "Child unit share of sales"],
        unit: "%",
        sample: 35.1,
        levels: ["province", "branch", "area"],
      },
    ],
  },
  {
    id: "budget",
    title: ["预算分析", "Budget analysis"],
    metrics: [
      {
        label: ["月度纯枪预算", "Monthly nozzle sales budget"],
        unit: "吨",
        sample: 15520.8,
        note: [
          "汽油、柴油和 LNG 月预算合计",
          "Combined monthly gasoline, diesel and LNG budgets",
        ],
      },
      {
        label: ["汽油月预算", "Monthly gasoline budget"],
        unit: "吨",
        key: "gas",
        field: "monthBudget",
        sample: 5887.2,
      },
      {
        label: ["柴油月预算", "Monthly diesel budget"],
        unit: "吨",
        key: "die",
        field: "monthBudget",
        sample: 7323.6,
      },
      {
        label: ["LNG月预算", "Monthly LNG budget"],
        unit: "吨",
        key: "lng",
        field: "monthBudget",
        sample: 2310,
      },
      nozzleBudgetAttainment,
      {
        label: ["汽油预算完成率", "Gasoline budget attainment"],
        unit: "%",
        key: "gas",
        field: "monthAttainment",
        sample: 99.5,
      },
      {
        label: ["柴油预算完成率", "Diesel budget attainment"],
        unit: "%",
        key: "die",
        field: "monthAttainment",
        sample: 114,
      },
      {
        label: ["LNG预算完成率", "LNG budget attainment"],
        unit: "%",
        key: "lng",
        field: "monthAttainment",
        sample: 43.6,
      },
      { label: ["时序进度", "Elapsed budget period"], unit: "%", sample: 100 },
      {
        label: ["超欠进度", "Volume ahead of or behind schedule"],
        unit: "吨",
        sample: -308.5,
        note: [
          "累计纯枪销量减去按时序分摊的月预算",
          "Nozzle sales to date less the prorated monthly budget",
        ],
      },
      { label: ["预算缺口", "Budget shortfall"], unit: "吨", sample: 308.5 },
      {
        label: ["剩余日均需完成", "Daily sales required over remaining days"],
        unit: "吨",
        sample: 571.1,
        note: [
          "11 月 29 日快照，剩余 1 天",
          "29 November snapshot with one day remaining",
        ],
      },
    ],
  },
  {
    id: "discount",
    title: ["折扣分析", "Discount analysis"],
    metrics: [
      fuelDiscountAmount,
      {
        label: ["当日折扣投放", "Daily fuel discounts"],
        unit: "万元",
        sample: 6.07,
      },
      {
        label: ["当日折扣环比", "Day-over-day discount change"],
        unit: "%",
        sample: -65.6,
      },
      discountPerTonne,
      {
        label: ["汽油吨折", "Gasoline discount per tonne"],
        unit: "元/吨",
        sample: 459.6,
      },
      {
        label: ["柴油吨折", "Diesel discount per tonne"],
        unit: "元/吨",
        sample: 36.4,
      },
      {
        label: ["单品级折扣", "Product-level discounts"],
        unit: "万元",
        sample: 54.21,
      },
      {
        label: ["权益级折扣", "Member benefit discounts"],
        unit: "万元",
        sample: 110.97,
      },
      {
        label: ["支付级折扣", "Payment-level discounts"],
        unit: "万元",
        sample: 134.34,
      },
      {
        label: ["92#汽油吨折", "92-grade gasoline discount per tonne"],
        unit: "元/吨",
        sample: 517,
        levels: ["station"],
      },
      {
        label: ["95#汽油吨折", "95-grade gasoline discount per tonne"],
        unit: "元/吨",
        sample: 549.9,
        levels: ["station"],
      },
      {
        label: ["98#汽油吨折", "98-grade gasoline discount per tonne"],
        unit: "元/吨",
        sample: 2128.3,
        levels: ["station"],
      },
      {
        label: ["0#柴油吨折", "0-grade diesel discount per tonne"],
        unit: "元/吨",
        sample: 39.7,
        levels: ["station"],
      },
    ],
  },
  {
    id: "customers",
    title: ["客户分析", "Customer analysis"],
    metrics: [
      fuelCustomers,
      {
        label: ["汽油单位客户数", "Gasoline business customers"],
        unit: "家",
        sample: 15,
        note: [
          "单日榜单中的单位会员",
          "Business accounts in the single-day ranking",
        ],
      },
      {
        label: ["柴油单位客户数", "Diesel business customers"],
        unit: "家",
        sample: 15,
        note: [
          "单日榜单中的单位会员",
          "Business accounts in the single-day ranking",
        ],
      },
      {
        label: [
          "汽油前十大单位客户实收",
          "Receipts from top 10 gasoline business customers",
        ],
        unit: "元",
        sample: 15293.9,
        note: [
          "单日快照，按实收金额排名",
          "Single-day snapshot, ranked by net receipts",
        ],
      },
      {
        label: [
          "柴油前十大单位客户实收",
          "Receipts from top 10 diesel business customers",
        ],
        unit: "元",
        sample: 946979.99,
        note: [
          "单日快照，按实收金额排名",
          "Single-day snapshot, ranked by net receipts",
        ],
      },
      {
        label: [
          "单位客户最大单日加油量",
          "Largest daily volume by a business customer",
        ],
        unit: "L",
        sample: 46534.1,
        note: ["单位会员单日快照", "Single-day business member snapshot"],
      },
      {
        label: ["微信支付实收", "WeChat Pay receipts"],
        unit: "元",
        sample: 32724437.6,
      },
      {
        label: ["昆仑e享卡实收", "Kunlun e-card receipts"],
        unit: "元",
        sample: 55497461.36,
      },
      {
        label: ["加油卡实收", "Fuel card receipts"],
        unit: "元",
        sample: 48286534.83,
      },
      {
        label: ["客单价200–300元订单数", "Orders in the CNY 200–300 band"],
        unit: "笔",
        sample: 5805,
        note: [
          "单日快照，按应收金额分档",
          "Single-day snapshot, banded by amount due",
        ],
      },
    ],
  },
  {
    id: "operations",
    title: ["运营分析", "Operations analysis"],
    metrics: [
      {
        label: ["当日提枪次数", "Daily nozzle lifts"],
        unit: "次",
        key: "guntimes",
        field: "day",
        sample: 12721,
      },
      {
        label: ["当日提枪环比差额", "Day-over-day change in nozzle lifts"],
        unit: "次",
        sample: -2602,
      },
      nozzleLifts,
      {
        label: ["汽油累计提枪", "Period gasoline nozzle lifts"],
        unit: "次",
        sample: 321631,
      },
      {
        label: ["柴油累计提枪", "Period diesel nozzle lifts"],
        unit: "次",
        sample: 65482,
      },
      {
        label: ["累计提枪同比", "Period nozzle lifts YoY"],
        unit: "%",
        sample: 5.1,
      },
      {
        label: ["笔均加注升数", "Average litres per fill"],
        unit: "L",
        sample: 46.6,
      },
      {
        label: ["汽油加满笔数", "Gasoline fill-up orders"],
        unit: "笔",
        sample: 13121,
        note: [
          "单日快照，按应收金额分为四档",
          "Single-day snapshot, four bands by amount due",
        ],
      },
      {
        label: ["汽油平均加注升数", "Average gasoline fill-up volume"],
        unit: "L",
        sample: 27,
        note: ["单日加满快照", "Single-day fill-up snapshot"],
      },
      {
        label: ["柴油加满笔数", "Diesel fill-up orders"],
        unit: "笔",
        sample: 2220,
        note: [
          "单日快照，按应收金额分为五档",
          "Single-day snapshot, five bands by amount due",
        ],
      },
      {
        label: ["柴油平均加注升数", "Average diesel fill-up volume"],
        unit: "L",
        sample: 165.1,
        note: ["单日加满快照", "Single-day fill-up snapshot"],
      },
    ],
  },
  {
    id: "benchmark",
    title: ["对标分析", "Benchmarking"],
    metrics: [
      nozzleSales,
      gasolineSales,
      dieselSales,
      nozzleSalesYoy,
      {
        label: ["吨油实收", "Net receipts per tonne"],
        unit: "元/吨",
        sample: 9794,
      },
      fuelDiscountAmount,
      {
        ...discountPerTonne,
        note: [
          "吨油折扣越低，评价越优",
          "Lower discount per tonne ranks higher",
        ],
      },
      nozzleLifts,
      {
        label: ["升均", "Average litres per nozzle lift"],
        unit: "L",
        sample: 52.3,
        note: ["含天然气升数", "Includes natural gas litres"],
      },
      nozzleBudgetAttainment,
    ],
  },
];
