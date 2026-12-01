import { beforeEach, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import DepartmentsPanel from "./DepartmentsPanel";

const { list, move, t } = vi.hoisted(() => ({
  list: vi.fn(),
  move: vi.fn(),
  t: (key: string) => key,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t }) }));
vi.mock("../../../api/modules/departments", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../api/modules/departments")
  >()),
  departmentsApi: { list, move },
}));
// Supply the same relative/gap drop events as rc-tree without browser geometry.
vi.mock("antd", async (importOriginal) => {
  const antd = await importOriginal<typeof import("antd")>();
  return {
    ...antd,
    Tree: ({ onDrop }: { onDrop: (event: unknown) => void }) => (
      <>
        {[
          ["sibling", 12, "0-0-1", true, 2],
          ["cross-gap", 21, "0-1-0", true, 1],
          ["cross-inside", 20, "0-1", false, 1],
        ].map(([name, key, pos, dropToGap, dropPosition]) => (
          <button
            key={String(name)}
            onClick={() =>
              onDrop({
                dragNode: { key: 11 },
                dragNodesKeys: [11],
                node: { key, pos },
                dropToGap,
                dropPosition,
              })
            }
          >
            {name}
          </button>
        ))}
      </>
    ),
  };
});
beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue(
    [
      [10, null],
      [20, null],
      [11, 10],
      [12, 10],
      [21, 20],
    ].map(([id, parent]) => ({
      department_id: id,
      parent_id: parent,
      name: String(id),
      data_level: null,
      is_jiaguan: false,
    })),
  );
  move.mockResolvedValue(undefined);
});
const drag = "adminUsers.departments.drag.";
async function start(name: string) {
  fireEvent.click(await screen.findByRole("button", { name }));
  return within(await screen.findByRole("dialog"));
}

it("saves a same-parent reorder only after one confirmation", async () => {
  render(<DepartmentsPanel />);
  const dialog = await start("sibling");
  expect(dialog.getByText(drag + "sortTitle")).toBeInTheDocument();
  expect(move).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: drag + "save" }));
  await waitFor(() =>
    expect(move).toHaveBeenCalledExactlyOnceWith(11, {
      source_parent_id: 10,
      parent_id: 10,
      target_id: 12,
      position: "after",
    }),
  );
});

it.each([
  ["cross-gap", 21, "after"],
  ["cross-inside", 20, "inside"],
])("requires both confirmations for %s", async (name, target, position) => {
  render(<DepartmentsPanel />);
  const dialog = await start(String(name));
  expect(dialog.queryByRole("button", { name: drag + "save" })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: drag + "continue" }));
  expect(dialog.getByText(drag + "finalTitle")).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: drag + "save" }), {
    detail: 2,
  });
  expect(move).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: drag + "save" }));
  await waitFor(() =>
    expect(move).toHaveBeenCalledExactlyOnceWith(11, {
      source_parent_id: 10,
      parent_id: 20,
      target_id: target,
      position,
    }),
  );
});

it.each(["sibling", "cross-first", "cross-final"])(
  "cancelling %s makes no write",
  async (step) => {
    render(<DepartmentsPanel />);
    const dialog = await start(step === "sibling" ? "sibling" : "cross-gap");
    if (step === "cross-final")
      fireEvent.click(dialog.getByRole("button", { name: drag + "continue" }));
    fireEvent.click(dialog.getByRole("button", { name: "common.cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(move).not.toHaveBeenCalled();
  },
);
