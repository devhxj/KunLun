interface DepartmentNode {
  department_id: number;
  parent_id: number | null;
  name: string;
}

interface DepartmentTreeEntry extends DepartmentNode {
  title: string;
  key: number;
  children: DepartmentTreeEntry[];
}

export function buildDepartmentTree(
  departments: DepartmentNode[],
  filter: string,
) {
  const byId = new Map(departments.map((node) => [node.department_id, node]));
  const byParent = new Map<number | null, DepartmentNode[]>();
  for (const node of departments) {
    const list = byParent.get(node.parent_id) ?? [];
    list.push(node);
    byParent.set(node.parent_id, list);
  }
  const wanted = filter.trim().toLowerCase();
  const keep = new Set<number>();
  if (wanted) {
    for (const node of departments) {
      if (node.name.toLowerCase().includes(wanted)) {
        keep.add(node.department_id);
        let cursor = node.parent_id;
        while (cursor !== null && !keep.has(cursor)) {
          keep.add(cursor);
          cursor = byId.get(cursor)?.parent_id ?? null;
        }
      }
    }
  }
  const convert = (parent: number | null): DepartmentTreeEntry[] =>
    (byParent.get(parent) ?? [])
      .filter((node) => !wanted || keep.has(node.department_id))
      .map((node) => ({
        ...node,
        key: node.department_id,
        title: node.name,
        children: convert(node.department_id),
      }));
  const tree = convert(null);
  return { tree, rootKeys: tree.map((node) => node.key) };
}
