import type {
  BusinessReportMetric,
  BusinessReportSection,
} from "./businessReportTypes";

type ChargingMetric = Omit<BusinessReportMetric, "sample"> & {
  samples: [branch: number, area: number, station?: number];
};

const sampleLevels: NonNullable<BusinessReportMetric["levels"]>[] = [
  ["province", "branch"],
  ["area"],
  ["station"],
];

// V13 examples for Nov 1–26, 2026: Xianning branch, Xian'an area, Guihua Road station.
// The province uses the Xianning branch as a reference example.
const chargingVolume: ChargingMetric = {
  label: ["当期累计充电量", "Period charging energy"],
  unit: "kWh",
  key: "kwh",
  samples: [200176.2, 63371.9, 43730.6],
};

const serviceRevenue: ChargingMetric = {
  label: ["当期累计充电服务费", "Period charging service revenue"],
  unit: "元",
  unitEn: "CNY",
  key: "chgrev",
  samples: [66738, 20937, 14043],
};

const serviceFeePerKwh: ChargingMetric = {
  label: ["度电服务费", "Service fee per kWh"],
  unit: "元/kWh",
  unitEn: "CNY/kWh",
  key: "chgfee",
  samples: [0.333, 0.33, 0.321],
  note: ["充电服务费 ÷ 充电量", "Charging service revenue ÷ charging energy"],
};

const dailyVolumePerGun: ChargingMetric = {
  label: ["日均单枪充电量", "Daily energy per charging gun"],
  unit: "kWh/枪·日",
  unitEn: "kWh/gun/day",
  samples: [137.5, 135.4, 140.2],
  note: [
    "充电量 ÷（运营天数 × 枪数），运营天数剔除无销量天数",
    "Charging energy ÷ (operating days × guns), excluding days with no sales",
  ],
};

const chargingGrossProfit: ChargingMetric = {
  label: ["充电毛利", "Charging gross profit"],
  unit: "元",
  unitEn: "CNY",
  samples: [36391, 12084, 8082],
  note: [
    "按财务看板口径，他营站按分成后计入",
    "Uses the finance dashboard definition and accounts for revenue sharing at partner-operated stations",
  ],
};

const chargingGunCount: ChargingMetric = {
  label: ["在运充电枪数", "Active charging guns"],
  unit: "把",
  unitEn: "guns",
  key: "chgguns",
  samples: [56, 18, 12],
  note: [
    "取自加管3.0充电设备出入网查询，枪数环比以上月出网记录为准",
    "From the charging equipment register. Month-over-month changes use the previous month's removal records",
  ],
};

const sections: Array<
  Omit<BusinessReportSection, "metrics"> & { metrics: ChargingMetric[] }
> = [
  {
    id: "overview",
    title: ["经营综述", "Operating overview"],
    metrics: [
      chargingVolume,
      serviceRevenue,
      serviceFeePerKwh,
      dailyVolumePerGun,
      chargingGrossProfit,
      chargingGunCount,
      {
        label: [
          "下级单位最高充电量贡献率",
          "Largest child unit share of charging energy",
        ],
        unit: "%",
        samples: [31.7, 69],
        levels: ["branch", "area"],
      },
    ],
  },
  {
    id: "assets",
    title: ["设备与站数", "Equipment and station counts"],
    metrics: [
      {
        label: ["充电站数", "Active charging stations"],
        unit: "座",
        unitEn: "stations",
        samples: [8, 2, 1],
        note: [
          "当日在运口径，含综合能源站",
          "Counts stations active on the reporting day, including integrated energy stations",
        ],
      },
      {
        label: ["自营充电站数", "Self-operated charging stations"],
        unit: "座",
        unitEn: "stations",
        samples: [6, 2, 1],
      },
      {
        label: ["他营充电站数", "Partner-operated charging stations"],
        unit: "座",
        unitEn: "stations",
        samples: [2, 0, 0],
      },
      chargingGunCount,
      {
        label: ["快充枪数", "Fast-charging guns"],
        unit: "把",
        unitEn: "guns",
        samples: [44, 12, 8],
      },
      {
        label: ["慢充枪数", "Slow-charging guns"],
        unit: "把",
        unitEn: "guns",
        samples: [12, 6, 4],
      },
      {
        label: ["快充枪占比", "Fast-charging gun share"],
        unit: "%",
        samples: [78.6, 66.7, 66.7],
      },
      {
        label: ["自营枪数", "Self-operated charging guns"],
        unit: "把",
        unitEn: "guns",
        samples: [42, 18, 12],
      },
      {
        label: ["自营快充枪数", "Self-operated fast-charging guns"],
        unit: "把",
        unitEn: "guns",
        samples: [34, 12, 8],
      },
      {
        label: ["自营慢充枪数", "Self-operated slow-charging guns"],
        unit: "把",
        unitEn: "guns",
        samples: [8, 6, 4],
      },
      {
        label: ["他营快充枪数", "Partner-operated fast-charging guns"],
        unit: "把",
        unitEn: "guns",
        samples: [10, 0, 0],
      },
      {
        label: ["他营慢充枪数", "Partner-operated slow-charging guns"],
        unit: "把",
        unitEn: "guns",
        samples: [4, 0, 0],
      },
    ],
  },
  {
    id: "charging-volume",
    title: ["充电量分析", "Charging volume analysis"],
    metrics: [
      chargingVolume,
      {
        label: ["当日充电量", "Reporting-day charging energy"],
        unit: "kWh",
        key: "kwh",
        field: "day",
        samples: [7039.8, 2330.1, 1648.9],
      },
      {
        label: ["日均充电量", "Average daily charging energy"],
        unit: "kWh/日",
        unitEn: "kWh/day",
        samples: [7699.1, 2437.4, 1681.9],
      },
      {
        label: ["充电量同比", "Charging energy YoY"],
        unit: "%",
        samples: [1.6, -0.1, 3.3],
      },
      {
        label: ["充电量月预算", "Monthly charging energy budget"],
        unit: "kWh",
        key: "kwh",
        field: "monthBudget",
        samples: [201188, 67174, 46354],
      },
      {
        label: [
          "充电量月预算完成率",
          "Monthly charging energy budget attainment",
        ],
        unit: "%",
        key: "kwh",
        field: "monthAttainment",
        samples: [99.5, 94.3, 94.3],
      },
      {
        label: [
          "充电量超欠进度",
          "Charging energy ahead of or behind schedule",
        ],
        unit: "kWh",
        samples: [25813.3, 5154.4, 3557.1],
        note: [
          "当期累计充电量减去按日期进度分摊的月预算",
          "Period charging energy less the prorated monthly budget",
        ],
      },
      {
        label: [
          "剩余日均需完成充电量",
          "Daily charging energy required over remaining days",
        ],
        unit: "kWh/日",
        unitEn: "kWh/day",
        samples: [253, 950.5, 655.8],
      },
      dailyVolumePerGun,
      {
        label: ["运营天数", "Operating days"],
        unit: "天",
        unitEn: "days",
        samples: [26, 26, 26],
        note: ["剔除无销量天数", "Excludes days with no sales"],
      },
    ],
  },
  {
    id: "service-fees",
    title: ["服务费分析", "Service fee analysis"],
    metrics: [
      serviceRevenue,
      {
        label: ["当日充电服务费", "Reporting-day charging service revenue"],
        unit: "元",
        unitEn: "CNY",
        key: "chgrev",
        field: "day",
        samples: [2355, 781, 538],
      },
      {
        label: ["日均充电服务费", "Average daily charging service revenue"],
        unit: "元/日",
        unitEn: "CNY/day",
        samples: [2566.8, 805.3, 540.1],
      },
      {
        label: ["充电服务费同比", "Charging service revenue YoY"],
        unit: "%",
        samples: [1.9, -0.3, 3.3],
      },
      {
        label: ["服务费月预算", "Monthly service revenue budget"],
        unit: "元",
        unitEn: "CNY",
        key: "chgrev",
        field: "monthBudget",
        samples: [67398, 22503, 14833],
      },
      {
        label: [
          "服务费月预算完成率",
          "Monthly service revenue budget attainment",
        ],
        unit: "%",
        key: "chgrev",
        field: "monthAttainment",
        samples: [99, 93, 94.7],
      },
      {
        label: [
          "服务费超欠进度",
          "Service revenue ahead of or behind schedule",
        ],
        unit: "元",
        unitEn: "CNY",
        samples: [8326.4, 1434.4, 1187.7],
        note: [
          "当期累计服务费减去按日期进度分摊的月预算",
          "Period service revenue less the prorated monthly budget",
        ],
      },
      serviceFeePerKwh,
      {
        label: ["当日度电服务费", "Reporting-day service fee per kWh"],
        unit: "元/kWh",
        unitEn: "CNY/kWh",
        key: "chgfee",
        field: "day",
        samples: [0.335, 0.335, 0.326],
      },
      chargingGrossProfit,
    ],
  },
  {
    id: "discount-profit",
    title: ["折扣与毛利", "Discounts and gross profit"],
    metrics: [
      {
        label: ["充电支付折扣", "Charging payment discounts"],
        unit: "元",
        unitEn: "CNY",
        samples: [3492, 1085, 722],
      },
      {
        label: ["充电油惠折扣", "Fuel-linked charging discounts"],
        unit: "元",
        unitEn: "CNY",
        samples: [1683, 558, 373],
      },
      {
        label: ["充电折扣合计", "Total charging discounts"],
        unit: "元",
        unitEn: "CNY",
        samples: [5175, 1643, 1095],
        note: [
          "充电支付折扣与油惠折扣合计",
          "Payment and fuel-linked discounts combined",
        ],
      },
      {
        label: ["度电折扣", "Charging discounts per kWh"],
        unit: "元/kWh",
        unitEn: "CNY/kWh",
        samples: [0.026, 0.026, 0.025],
      },
      {
        label: ["折扣占服务费比例", "Discounts as a share of service revenue"],
        unit: "%",
        samples: [7.8, 7.8, 7.8],
      },
      {
        label: ["净服务费", "Net service revenue"],
        unit: "元",
        unitEn: "CNY",
        samples: [61563, 19294, 12948],
        note: [
          "充电服务费减去折扣合计",
          "Charging service revenue less total charging discounts",
        ],
      },
      chargingGrossProfit,
      {
        label: ["充电毛利率", "Charging gross margin"],
        unit: "%",
        samples: [54.5, 57.7, 57.6],
        note: [
          "充电毛利 ÷ 充电服务费",
          "Charging gross profit ÷ charging service revenue",
        ],
      },
    ],
  },
];

export const energyBusinessReport: BusinessReportSection[] = sections.map(
  (section) => ({
    ...section,
    metrics: section.metrics.flatMap(({ samples, levels, ...metric }) =>
      samples.flatMap((sample, index) => {
        const applicable = sampleLevels[index].filter(
          (level) => !levels || levels.includes(level),
        );
        return sample !== undefined && applicable.length
          ? [{ ...metric, sample, levels: applicable }]
          : [];
      }),
    ),
  }),
);
