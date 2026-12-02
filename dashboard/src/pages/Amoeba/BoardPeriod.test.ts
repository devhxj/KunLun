import { expect, it } from "vitest";
import {
  formatBoardPeriod,
  resolveBoardPeriod,
  yesterdayInZone,
} from "./BoardPeriod";

it("uses the reporting timezone across midnight and the spring clock change", () => {
  const instant = new Date("2026-03-09T03:30:00Z");
  expect(yesterdayInZone("America/New_York", instant)).toBe("2026-03-07");
  expect(yesterdayInZone("Asia/Shanghai", instant)).toBe("2026-03-08");
});

it("shows inclusive day, leap month, completed year and current year boundaries", () => {
  const period = (dim: "d" | "m" | "y", anchor: string) =>
    resolveBoardPeriod({ dim, anchor }, "2026-12-01");
  expect(period("d", "2026-12-02")).toMatchObject({
    start: "2026-12-02",
    asof: "2026-12-02",
  });
  expect(period("d", "2026-12-01")).toMatchObject({
    start: "2026-12-01",
    asof: "2026-12-01",
  });
  expect(period("m", "2024-02-12")).toMatchObject({
    start: "2024-02-01",
    asof: "2024-02-29",
  });
  expect(period("m", "2026-12-01")).toMatchObject({
    start: "2026-12-01",
    asof: "2026-12-01",
  });
  expect(period("y", "2025-05-10")).toMatchObject({
    start: "2025-01-01",
    asof: "2025-12-31",
  });
  expect(period("y", "2026-02-15")).toMatchObject({
    start: "2026-01-01",
    asof: "2026-12-01",
  });
});

it.each([
  ["2026-12-01", "2026-12-01", "2026年12月1日"],
  ["2026-11-10", "2026-11-20", "2026年11月10日 – 20日"],
  ["2026-11-28", "2026-12-03", "2026年11月28日 – 12月3日"],
  ["2026-12-28", "2027-01-03", "2026年12月28日 – 2027年1月3日"],
])(
  "displays the inclusive dates %s through %s without repeating shared calendar parts",
  (start, end, label) => {
    expect(formatBoardPeriod(start, end, "zh-CN")).toBe(label);
  },
);

it("uses the English date order and shares a common month and year", () => {
  expect(
    formatBoardPeriod("2026-11-10", "2026-11-20", "en").replace(/\s+/g, " "),
  ).toBe("Nov 10 – 20, 2026");
});
