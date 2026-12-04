import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  amoebaDesignApi,
  type DesignHistory,
  type DesignVersion,
} from "@/api/modules/amoebaDesign";
import DesignHistoryDialog from "./DesignHistoryDialog";

vi.mock("@/api/modules/amoebaDesign", () => ({
  amoebaDesignApi: { history: vi.fn() },
}));
vi.mock("../../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key.split(".").at(-1) }),
}));

const getComputedStyle = window.getComputedStyle.bind(window);
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) =>
    getComputedStyle(element),
  );
});
afterEach(() => vi.restoreAllMocks());

function version(
  target: string,
  name: string,
  published: boolean,
): DesignVersion {
  return {
    target,
    id: name,
    name,
    published,
    config: { title: name, accent: "#c8102e", density: "compact" },
    base_version_id: null,
    created_at: 1700000000,
    created_by: 1,
  };
}

describe("DesignHistoryDialog", () => {
  it("labels drafts and published versions, with rollback only for an older version of the current frame", async () => {
    const draft = version("frame", "Frame draft", false);
    const active = version("frame", "Published frame", true);
    const previous = version("frame", "Old frame", true);
    const history = {
      active_id: active.id,
      versions: [draft, active, previous],
    };
    vi.mocked(amoebaDesignApi.history).mockResolvedValue(history);
    const onSelect = vi.fn();
    render(
      <DesignHistoryDialog
        open
        target="frame"
        name="Frame"
        busy={false}
        conflict={false}
        onClose={vi.fn()}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "continueDraft" }),
    );
    expect(onSelect).toHaveBeenLastCalledWith(draft, history, false);
    expect(screen.getAllByRole("button", { name: "viewVersion" })).toHaveLength(
      2,
    );
    expect(screen.getAllByRole("button", { name: "rollback" })).toHaveLength(1);
    fireEvent.click(
      within(screen.getByText("Old frame").closest("li")!).getByRole("button", {
        name: "rollback",
      }),
    );
    expect(onSelect).toHaveBeenLastCalledWith(previous, history, true);
  });

  it("switches to an authorized tab, ignores a late response and reloads the current board on reopen", async () => {
    let resolveFinance!: (result: DesignHistory) => void;
    const oldFinanceRequest = new Promise<DesignHistory>((resolve) => {
      resolveFinance = resolve;
    });
    const finance = version("finance", "Finance draft", false);
    const oil = version("oil", "Oil draft", false);
    const previousOil = version("oil", "Old oil", true);
    const oilHistory = {
      active_id: null,
      versions: [oil, previousOil, finance],
    };
    vi.mocked(amoebaDesignApi.history)
      .mockReturnValueOnce(oldFinanceRequest)
      .mockResolvedValueOnce(oilHistory)
      .mockResolvedValueOnce({ active_id: null, versions: [finance] });
    const props = {
      target: "finance",
      name: "Finance",
      tabs: [
        { id: "finance", name: "Finance" },
        { id: "oil", name: "Oil" },
      ],
      busy: false,
      conflict: false,
      onClose: vi.fn(),
      onSelect: vi.fn(),
    };
    const { rerender } = render(<DesignHistoryDialog {...props} open />);
    expect(amoebaDesignApi.history).toHaveBeenLastCalledWith("finance");
    fireEvent.mouseDown(
      screen.getByRole("combobox", { name: "chooseDraftTab" }),
    );
    fireEvent.click(
      await screen.findByText("Oil", {
        selector: ".ant-select-item-option-content",
      }),
    );
    await screen.findByText("Oil draft");
    expect(amoebaDesignApi.history).toHaveBeenLastCalledWith("oil");
    await act(async () =>
      resolveFinance({ active_id: null, versions: [finance] }),
    );
    expect(screen.queryByText("Finance draft")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "rollback" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "viewVersion" }));
    expect(props.onSelect).toHaveBeenLastCalledWith(
      previousOil,
      oilHistory,
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "continueDraft" }));
    expect(props.onSelect).toHaveBeenLastCalledWith(oil, oilHistory, false);

    rerender(<DesignHistoryDialog {...props} open={false} />);
    rerender(<DesignHistoryDialog {...props} open />);
    expect(await screen.findByText("Finance draft")).toBeInTheDocument();
    expect(screen.queryByText("Oil draft")).not.toBeInTheDocument();
    expect(amoebaDesignApi.history.mock.calls).toEqual([
      ["finance"],
      ["oil"],
      ["finance"],
    ]);
  });
});
