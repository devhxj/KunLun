import { expect, it } from "vitest";
import type { TabConfig } from "../../../api/modules/amoebaDesign";
import { rebaseDesignDraft } from "./draftRebase";

const base: TabConfig = {
  schemaVersion: 1,
  template: "custom",
  heading: "Revenue",
  blocks: [],
  metrics: [],
  chapters: [
    {
      id: "main",
      title: "Overview",
      components: [
        {
          id: "kpi",
          title: "Revenue",
          kind: "kpis",
          width: "full",
          metrics: ["rev"],
        },
        {
          id: "chart",
          title: "Trend",
          kind: "trend",
          width: "full",
          metrics: ["rev"],
        },
      ],
    },
    { id: "detail", title: "Details", components: [] },
  ],
};

it("keeps registered items in menu order when another editor deletes a chapter", () => {
  const local = { ...base, topNavChapterIds: ["detail", "main"] };
  const published = { ...base, chapters: base.chapters!.slice(0, 1) };
  const result = rebaseDesignDraft(base, local, published);
  expect(result.conflicts).toEqual([]);
  expect((result.config as TabConfig).topNavChapterIds).toEqual(["main"]);
});

it("retains an independent move, additions and published content under stable IDs", () => {
  const local = structuredClone(base);
  const published = structuredClone(base);
  local.chapters![1].components.push(local.chapters![0].components.pop()!);
  local.chapters![1].components.push({
    id: "new-local",
    kind: "notice",
    title: "MCP gap",
    text: "No categories",
    width: "full",
  });
  published.chapters![0].components[1].title = "Daily revenue";
  published.chapters![0].components.push({
    id: "new-published",
    kind: "table",
    title: "Actuals",
    width: "half",
    metrics: ["rev"],
  });
  const result = rebaseDesignDraft(base, local, published);
  expect(result.conflicts).toEqual([]);
  expect(
    (result.config as TabConfig).chapters?.map(({ components }) =>
      components.map(({ id, title }) => [id, title]),
    ),
  ).toEqual([
    [
      ["kpi", "Revenue"],
      ["new-published", "Actuals"],
    ],
    [
      ["chart", "Daily revenue"],
      ["new-local", "MCP gap"],
    ],
  ]);
});

it("allows a specific field choice while preserving unrelated published changes", () => {
  const local = structuredClone(base);
  const published = structuredClone(base);
  local.chapters![0].components[0].title = "Draft revenue";
  published.chapters![0].components[0].title = "Published revenue";
  published.chapters![0].components[1].width = "half";
  const unresolved = rebaseDesignDraft(base, local, published);
  expect(unresolved.conflicts).toEqual([
    {
      path: "components.kpi.title",
      base: "Revenue",
      local: "Draft revenue",
      published: "Published revenue",
    },
  ]);
  const result = rebaseDesignDraft(base, local, published, {
    "components.kpi.title": "local",
  });
  expect(result.conflicts).toEqual([]);
  expect((result.config as TabConfig).chapters?.[0].components).toEqual([
    { ...base.chapters![0].components[0], title: "Draft revenue" },
    { ...base.chapters![0].components[1], width: "half" },
  ]);
});

it("treats legacy metric, block, and section arrays as whole-field choices", () => {
  const base: TabConfig = {
    template: "custom",
    heading: "Revenue",
    metrics: ["rev"],
    blocks: ["kpis"],
    sections: [],
  };
  const local: TabConfig = {
    ...base,
    metrics: ["gas"],
    blocks: ["trend"],
    sections: [{ title: "Gas", kind: "trend", metrics: ["gas"] }],
  };
  const published: TabConfig = {
    ...base,
    heading: "Business",
    metrics: ["die"],
    blocks: ["details"],
    sections: [{ title: "Diesel", kind: "table", metrics: ["die"] }],
  };
  expect(
    rebaseDesignDraft(base, local, published).conflicts.map(({ path }) => path),
  ).toEqual(["metrics", "blocks", "sections"]);
  expect(
    rebaseDesignDraft(base, local, published, {
      metrics: "local",
      blocks: "published",
      sections: "local",
    }),
  ).toEqual({
    config: { ...local, heading: "Business", blocks: ["details"] },
    conflicts: [],
  });
});

it("reports conflicting edits and removal of the same component", () => {
  const local = structuredClone(base);
  const published = structuredClone(base);
  local.chapters![0].components.shift();
  published.chapters![0].components[0].title = "Edited";
  const result = rebaseDesignDraft(base, local, published);
  expect(result.conflicts.map(({ path }) => path)).toEqual(["components.kpi"]);
  const resolved = rebaseDesignDraft(base, local, published, {
    "components.kpi": "local",
  });
  expect(resolved.conflicts).toEqual([]);
  expect(
    (resolved.config as TabConfig).chapters?.[0].components.map(({ id }) => id),
  ).toEqual(["chart"]);
});

it("reports contradictory chapter ordering and keeps independent additions after resolving", () => {
  const original = structuredClone(base);
  original.chapters!.push({ id: "third", title: "Third", components: [] });
  const local = structuredClone(original);
  const published = structuredClone(original);
  local.chapters!.splice(0, 0, local.chapters!.splice(1, 1)[0]);
  published.chapters!.splice(1, 0, published.chapters!.pop()!);
  local.chapters!.push({ id: "notes", title: "Notes", components: [] });
  const result = rebaseDesignDraft(original, local, published);
  expect(result.conflicts.map(({ path }) => path)).toEqual(["chapters.order"]);
  const resolved = rebaseDesignDraft(original, local, published, {
    "chapters.order": "published",
  });
  expect(resolved.conflicts).toEqual([]);
  expect((resolved.config as TabConfig).chapters?.map(({ id }) => id)).toEqual([
    "main",
    "third",
    "detail",
    "notes",
  ]);
});
it("keeps the chosen chapter's unchanged children when resolving deletion against a rename", () => {
  const local = structuredClone(base);
  const published = structuredClone(base);
  local.chapters!.shift();
  published.chapters![0].title = "Published overview";
  const result = rebaseDesignDraft(base, local, published, {
    "chapters.main": "published",
  });
  expect(result.conflicts).toEqual([]);
  expect((result.config as TabConfig).chapters).toEqual(published.chapters);
});

it("keeps a component moved out of an independently deleted chapter", () => {
  const local = structuredClone(base);
  const published = structuredClone(base);
  local.chapters!.shift();
  published.chapters![1].components.push(
    published.chapters![0].components.pop()!,
  );
  const result = rebaseDesignDraft(base, local, published, {
    "chapters.main": "local",
    "components.chart": "published",
  });
  expect(result.conflicts).toEqual([]);
  expect((result.config as TabConfig).chapters).toEqual([
    published.chapters![1],
  ]);
});
it("merges a legacy insertion with a migrated edit without attaching it to the inserted section", () => {
  const original: TabConfig = {
    template: "custom",
    heading: "Metrics",
    metrics: [],
    blocks: [],
    sections: [{ title: "Revenue", kind: "kpis", metrics: ["rev"] }],
  };
  const local: TabConfig = {
    ...original,
    schemaVersion: 1,
    chapters: [
      {
        id: "main",
        title: "Metrics",
        components: [
          {
            id: "section-1",
            title: "Daily revenue",
            kind: "kpis",
            width: "full",
            metrics: ["rev"],
          },
        ],
      },
    ],
  };
  const published: TabConfig = {
    ...original,
    sections: [
      { title: "Stations", kind: "table", metrics: ["site"] },
      ...original.sections!,
    ],
  };
  const result = rebaseDesignDraft(original, local, published);
  expect(result.conflicts).toEqual([]);
  expect(
    (result.config as TabConfig).chapters?.[0].components.map(
      ({ title, metrics }) => [title, metrics],
    ),
  ).toEqual([
    ["Stations", ["site"]],
    ["Daily revenue", ["rev"]],
  ]);
});
