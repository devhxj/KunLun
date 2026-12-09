import { expect, it } from "vitest";
import { designExpertPath } from "./designExpertPath";

it.each([
  ["amoeba-frame-designer", "/amoeba?design=frame"],
  ["amoeba-tab-designer", "/amoeba?edit=tabs"],
  ["amoeba-board-maintainer", null],
  [null, null],
])("resolves the design entry for expert template %s", (template, path) => {
  expect(designExpertPath(template)).toBe(path);
});
