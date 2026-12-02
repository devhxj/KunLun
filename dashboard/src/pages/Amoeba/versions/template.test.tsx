import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { amoebaApi } from "../../../api/modules/amoeba";
import { loadBoardModule } from "./loader";

it("renders the shipped template and queries the selected department and period", async () => {
  vi.spyOn(amoebaApi, "tree").mockResolvedValue({
    departments: [{ department_id: 31, name: "Station A", parent_id: null }],
    restricted: true,
  });
  const overview = vi
    .spyOn(amoebaApi, "overview")
    .mockImplementation(async ({ dim }) => ({
      asof: dim === "m" ? "2026-11-30" : "2026-12-01",
      dim,
      period_days: 1,
      groups: [],
      metrics: {},
    }));
  try {
    const source = await readFile(
      resolve("../docs/amoeba-board-template.tsx"),
      "utf8",
    );
    const { default: Board } = await loadBoardModule(
      source,
      1,
      "shipped-template",
    );
    render(<Board />);
    expect(await screen.findByText("2026-12-01")).toBeInTheDocument();
    await screen.findByRole("option", { name: "Station A" });

    const [dept, dim] = screen.getAllByRole("combobox");
    fireEvent.change(dept, { target: { value: "31" } });
    await waitFor(() =>
      expect(overview).toHaveBeenLastCalledWith({
        dept: 31,
        dim: "d",
        includeComparison: false,
      }),
    );
    fireEvent.change(dim, { target: { value: "m" } });
    expect(await screen.findByText("2026-11-30")).toBeInTheDocument();
    expect(overview).toHaveBeenLastCalledWith({
      dept: 31,
      dim: "m",
      includeComparison: false,
    });
  } finally {
    vi.restoreAllMocks();
  }
});
