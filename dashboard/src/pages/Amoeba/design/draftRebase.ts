import type {
  DesignConfig,
  TabConfig,
} from "../../../api/modules/amoebaDesign";
import type {
  TabContentChapter,
  TabContentComponent,
} from "../versions/tabContentTypes";

type Choice = "local" | "published";
type Fields = Record<string, unknown>;

export interface DraftRebaseConflict {
  path: string;
  base: unknown;
  local: unknown;
  published: unknown;
}

type Merge = (
  path: string,
  base: unknown,
  local: unknown,
  published: unknown,
) => unknown;

function equal(first: unknown, second: unknown): boolean {
  if (first === second) return true;
  if (Array.isArray(first) || Array.isArray(second))
    return (
      Array.isArray(first) &&
      Array.isArray(second) &&
      first.length === second.length &&
      first.every((value, index) => equal(value, second[index]))
    );
  if (
    !first ||
    !second ||
    typeof first !== "object" ||
    typeof second !== "object"
  )
    return false;
  const keys = Object.keys(first);
  return (
    keys.length === Object.keys(second).length &&
    keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(second, key) &&
        equal((first as Fields)[key], (second as Fields)[key]),
    )
  );
}

function mergeFields<T extends object>(
  merge: Merge,
  path: string,
  base: T,
  local: T,
  published: T,
): T {
  const fields = new Set([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(published),
  ]);
  return Object.fromEntries(
    [...fields].flatMap((key) => {
      const value = merge(
        path ? `${path}.${key}` : key,
        (base as Fields)[key],
        (local as Fields)[key],
        (published as Fields)[key],
      );
      return value === undefined ? [] : [[key, value]];
    }),
  ) as T;
}

function chapters(
  config: TabConfig,
  baseSections: TabConfig["sections"] = config.sections,
  reservedIds = new Set<string>(),
  side = "base",
): TabContentChapter[] {
  if (config.chapters) return config.chapters;
  const sameSections = equal(config.sections, baseSections);
  const components: TabContentComponent[] = config.sections?.length
    ? config.sections.map((section, index, sections) => {
        const matches = (baseSections ?? []).flatMap((candidate, oldIndex) =>
          equal(section, candidate) ? [oldIndex] : [],
        );
        const unique =
          matches.length === 1 &&
          sections.filter((candidate) => equal(section, candidate)).length ===
            1;
        // Positional IDs belong to the unchanged base only. A legacy
        // insertion can shift every position without changing identity.
        let id = sameSections
          ? `section-${index + 1}`
          : unique
          ? `section-${matches[0] + 1}`
          : `rebase-${side}-section-${index + 1}`;
        if (!sameSections && !unique) {
          while (reservedIds.has(id)) id += "-x";
          reservedIds.add(id);
        }
        return { ...section, id, width: section.width ?? "full" };
      })
    : config.blocks.map((block) => ({
        id: `legacy-${block}`,
        title: "",
        kind: "legacy",
        width: "full",
        legacyBlock: block,
      }));
  return [{ id: "main", title: config.heading, components }];
}

function index<T extends { id: string }>(nodes: T[]): Map<string, T> {
  return new Map(nodes.map((node) => [node.id, node]));
}

function ids(...groups: string[][]): string[] {
  return [...new Set(groups.flat())];
}

function relation(order: string[], first: string, second: string) {
  const a = order.indexOf(first);
  const b = order.indexOf(second);
  return a < 0 || b < 0 ? undefined : a < b;
}

function moved(base: string[], side: string[], node: string): boolean {
  return base.some(
    (other) =>
      other !== node &&
      side.includes(other) &&
      relation(base, node, other) !== relation(side, node, other),
  );
}

function mergeOrder(
  conflict: Merge,
  path: string,
  base: string[],
  local: string[],
  published: string[],
  merged: string[],
): string[] {
  const preferred = ids(published, local, base, merged).filter((id) =>
    merged.includes(id),
  );
  const edges = new Map(preferred.map((id) => [id, new Set<string>()]));
  let contested = false;
  for (const [position, first] of preferred.entries()) {
    for (const second of preferred.slice(position + 1)) {
      const before = relation(base, first, second);
      const draft = relation(local, first, second);
      const release = relation(published, first, second);
      if (
        before === undefined &&
        draft !== undefined &&
        release !== undefined &&
        draft !== release
      ) {
        contested = true;
        continue;
      }
      const after =
        draft === undefined || draft === before ? release ?? draft : draft;
      if (after !== undefined) {
        edges.get(after ? second : first)?.add(after ? first : second);
      }
    }
  }
  const sorted: string[] = [];
  while (!contested && sorted.length < preferred.length) {
    const next = preferred.find(
      (id) => !sorted.includes(id) && edges.get(id)?.size === 0,
    );
    if (!next) break;
    sorted.push(next);
    for (const predecessors of edges.values()) predecessors.delete(next);
  }
  if (sorted.length === preferred.length) return sorted;
  const resolved = conflict(path, base, local, published) as string[];
  const chosen = resolved.filter((id) => merged.includes(id));
  for (const [position, id] of preferred.entries()) {
    if (chosen.includes(id)) continue;
    const previous = preferred
      .slice(0, position)
      .reverse()
      .find((candidate) => chosen.includes(candidate));
    const next = preferred
      .slice(position + 1)
      .find((candidate) => chosen.includes(candidate));
    const index = previous
      ? chosen.indexOf(previous) + 1
      : next
      ? chosen.indexOf(next)
      : chosen.length;
    chosen.splice(index, 0, id);
  }
  return chosen;
}

function mergeNode<T extends object>(
  merge: Merge,
  conflict: Merge,
  path: string,
  base: T | undefined,
  local: T | undefined,
  published: T | undefined,
  localMoved: boolean,
  publishedMoved: boolean,
): T | undefined {
  if (!base || !local || !published) {
    if (base && ((!local && publishedMoved) || (!published && localMoved)))
      return conflict(path, base, local, published) as T | undefined;
    return merge(path, base, local, published) as T | undefined;
  }
  return mergeFields(merge, path, base, local, published);
}

function mergeChapters(
  merge: Merge,
  conflict: Merge,
  base: TabContentChapter[],
  local: TabContentChapter[],
  published: TabContentChapter[],
): TabContentChapter[] {
  const oldChapters = index(base);
  const localChapters = index(local);
  const newChapters = index(published);
  const oldOrder = [...oldChapters.keys()];
  const localOrder = [...localChapters.keys()];
  const newOrder = [...newChapters.keys()];
  const result = new Map<string, TabContentChapter>();
  const removed = new Set<string>();
  for (const id of ids(oldOrder, localOrder, newOrder)) {
    const before = oldChapters.get(id);
    const draft = localChapters.get(id);
    const release = newChapters.get(id);
    const path = `chapters.${id}`;
    if (before && draft && release) {
      const title = merge(
        `${path}.title`,
        before.title,
        draft.title,
        release.title,
      );
      result.set(id, { id, title: title as string, components: [] });
      continue;
    }
    const chapter = mergeNode(
      merge,
      conflict,
      path,
      before,
      draft,
      release,
      moved(oldOrder, localOrder, id),
      moved(oldOrder, newOrder, id),
    );
    if (chapter) result.set(id, { ...chapter, components: [] });
    else removed.add(id);
  }

  function componentIndex(group: TabContentChapter[]) {
    return new Map(
      group.flatMap(({ id: chapterId, components }) =>
        components.map(
          (component) => [component.id, { component, chapterId }] as const,
        ),
      ),
    );
  }
  const oldNodes = componentIndex(base);
  const localNodes = componentIndex(local);
  const newNodes = componentIndex(published);
  const siblings = (
    group: Map<string, TabContentChapter>,
    chapterId?: string,
  ) =>
    (chapterId ? group.get(chapterId)?.components ?? [] : []).map(
      (node) => node.id,
    );
  for (const id of ids(
    [...oldNodes.keys()],
    [...localNodes.keys()],
    [...newNodes.keys()],
  )) {
    const before = oldNodes.get(id);
    let draft = localNodes.get(id);
    let release = newNodes.get(id);
    const path = `components.${id}`;
    // A chosen chapter deletion also removes all of its children. Components
    // moved into a surviving chapter are still eligible for a node merge.
    if (
      [before, draft, release].every(
        (node) => !node || removed.has(node.chapterId),
      )
    )
      continue;
    // The choice to keep a chapter resolves the other side's implicit
    // deletion of its children too. Explicit changes to a surviving
    // chapter's children still merge separately.
    if (before && result.has(before.chapterId)) {
      if (
        !draft &&
        release?.chapterId === before.chapterId &&
        !localChapters.has(before.chapterId)
      )
        draft = before;
      if (
        !release &&
        draft?.chapterId === before.chapterId &&
        !newChapters.has(before.chapterId)
      )
        release = before;
    }
    let node;
    if (before && draft && release) {
      node = {
        chapterId: merge(
          `${path}.chapterId`,
          before.chapterId,
          draft.chapterId,
          release.chapterId,
        ) as string,
        component: mergeFields(
          merge,
          path,
          before.component,
          draft.component,
          release.component,
        ),
      };
    } else {
      const oldSiblings = siblings(oldChapters, before?.chapterId);
      node = mergeNode(
        merge,
        conflict,
        path,
        before,
        draft,
        release,
        moved(oldSiblings, siblings(localChapters, draft?.chapterId), id),
        moved(oldSiblings, siblings(newChapters, release?.chapterId), id),
      );
    }
    if (node && !result.has(node.chapterId)) {
      const localPlace =
        draft && result.has(draft.chapterId) ? draft : undefined;
      const newPlace =
        release && result.has(release.chapterId) ? release : undefined;
      node = conflict(
        `${path}.parent`,
        before,
        localPlace,
        newPlace,
      ) as typeof node;
    }
    if (node) result.get(node.chapterId)?.components.push(node.component);
  }
  const order = mergeOrder(
    conflict,
    "chapters.order",
    oldOrder,
    localOrder,
    newOrder,
    [...result.keys()],
  );
  return order.map((id) => {
    const chapter = result.get(id)!;
    const nodes = index(chapter.components);
    const order = mergeOrder(
      conflict,
      `chapters.${id}.components.order`,
      siblings(oldChapters, id),
      siblings(localChapters, id),
      siblings(newChapters, id),
      [...nodes.keys()],
    );
    return { ...chapter, components: order.map((node) => nodes.get(node)!) };
  });
}

/** Recalculate with a choice for each returned path before saving the result. */
export function rebaseDesignDraft(
  base: DesignConfig,
  local: DesignConfig,
  published: DesignConfig,
  choices: Record<string, Choice> = {},
): { config: DesignConfig; conflicts: DraftRebaseConflict[] } {
  const conflicts: DraftRebaseConflict[] = [];
  const conflict: Merge = (path, base, local, published) => {
    const choice = choices[path];
    if (!choice) conflicts.push({ path, base, local, published });
    return choice === "local" ? local : published;
  };
  const merge: Merge = (path, base, local, published) => {
    if (equal(local, base) || equal(local, published)) return published;
    if (equal(published, base)) return local;
    return conflict(path, base, local, published);
  };
  if ("template" in base && "template" in local && "template" in published) {
    const { chapters: oldLayout, ...oldFields } = base;
    const { chapters: localLayout, ...localFields } = local;
    const { chapters: newLayout, ...newFields } = published;
    const config = mergeFields(merge, "", oldFields, localFields, newFields);
    if (oldLayout || localLayout || newLayout) {
      config.schemaVersion = 1;
      const reservedIds = new Set(
        [oldLayout, localLayout, newLayout].flatMap((layout) =>
          (layout ?? []).flatMap(({ id, components }) => [
            id,
            ...components.flatMap((node) => [node.id, node.binding?.id ?? ""]),
          ]),
        ),
      );
      const layout = mergeChapters(
        merge,
        conflict,
        chapters(base),
        chapters(local, base.sections ?? [], reservedIds, "local"),
        chapters(published, base.sections ?? [], reservedIds, "published"),
      );
      if (config.topNavChapterIds) {
        const available = new Set(
          layout.filter((item) => item.title.trim()).map((item) => item.id),
        );
        config.topNavChapterIds = config.topNavChapterIds.filter((id) =>
          available.has(id),
        );
      }
      return { config: { ...config, chapters: layout }, conflicts };
    }
    return { config, conflicts };
  }
  if ("title" in base && "title" in local && "title" in published)
    return {
      config: mergeFields(merge, "", base, local, published),
      conflicts,
    };
  return {
    config: conflict("config", base, local, published) as DesignConfig,
    conflicts,
  };
}
