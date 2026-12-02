import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type AmoebaOverview, amoebaApi } from "../../../api/modules/amoeba";
import { useBoardOverview } from "./sdk";

function overview(dim: AmoebaOverview["dim"], asof: string): AmoebaOverview {
  return { asof, dim, period_days: 1, groups: [], metrics: {} };
}

describe("useBoardOverview", () => {
  it("queries new parameters, ignoring older results that resolve later", async () => {
    let resolveInitial!: (data: AmoebaOverview) => void;
    const first = new Promise<AmoebaOverview>((resolve) => {
      resolveInitial = resolve;
    });
    const newest = overview("m", "2026-12-01");
    const api = vi
      .spyOn(amoebaApi, "overview")
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(newest);
    const { result, rerender } = renderHook(useBoardOverview, {
      initialProps: { dept: 10, dim: "d", includeComparison: true },
    });
    expect(result.current).toMatchObject({
      data: null,
      loading: true,
      error: null,
    });
    expect(api).toHaveBeenNthCalledWith(1, {
      dept: 10,
      dim: "d",
      includeComparison: true,
    });

    rerender({ dept: 20, dim: "m" });
    expect(api).toHaveBeenNthCalledWith(2, {
      dept: 20,
      dim: "m",
      includeComparison: false,
    });
    await waitFor(() => expect(result.current.data).toBe(newest));
    await act(async () => resolveInitial(overview("d", "2026-11-30")));

    expect(result.current).toMatchObject({
      data: newest,
      loading: false,
      error: null,
    });
    expect(api).toHaveBeenCalledTimes(2);
    api.mockRestore();
  });

  it("exposes errors and reloads the same query on request", async () => {
    const unavailable = new Error("Metrics unavailable");
    const recovered = overview("y", "2026-12-01");
    const api = vi
      .spyOn(amoebaApi, "overview")
      .mockRejectedValueOnce(unavailable)
      .mockResolvedValueOnce(recovered);
    const { result } = renderHook(() =>
      useBoardOverview({ dept: null, dim: "y" }),
    );
    await waitFor(() => expect(result.current.error).toBe(unavailable));
    expect(result.current).toMatchObject({ loading: false, data: null });

    act(() => result.current.reload());
    expect(result.current).toMatchObject({
      loading: true,
      data: null,
      error: null,
    });
    await waitFor(() => expect(result.current.data).toBe(recovered));
    expect(result.current).toMatchObject({ loading: false, error: null });
    expect(api.mock.calls).toEqual([
      [{ dept: null, dim: "y", includeComparison: false }],
      [{ dept: null, dim: "y", includeComparison: false }],
    ]);
    api.mockRestore();
  });
});
