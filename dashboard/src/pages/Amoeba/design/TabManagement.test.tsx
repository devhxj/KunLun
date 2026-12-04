import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  amoebaDesignApi,
  type DesignCatalog,
} from "@/api/modules/amoebaDesign";
import TabManagement from "./TabManagement";

vi.mock("@/api/modules/amoebaDesign", () => ({
  amoebaDesignApi: {
    catalog: vi.fn(),
    createTab: vi.fn(),
    updateTab: vi.fn(),
    reorder: vi.fn(),
    setGrants: vi.fn(),
    expert: vi.fn(),
  },
}));

const translate = (key: string) => key;
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: "en" }, t: translate }),
}));

const onChange = vi.fn();
const onDesign = vi.fn();
let catalog: DesignCatalog;
const getComputedStyle = window.getComputedStyle.bind(window);

function openManager() {
  return render(
    <TabManagement
      open
      onClose={vi.fn()}
      onChange={onChange}
      onDesign={onDesign}
    />,
  );
}

async function selectOption(field: string, value: string) {
  fireEvent.mouseDown(await screen.findByRole("combobox", { name: field }));
  fireEvent.click(
    await screen.findByText(value, {
      selector: ".ant-select-item-option-content",
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  // Ant Design's drawer measures scrollbar pseudo-elements, which jsdom omits.
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) =>
    getComputedStyle(element),
  );
  catalog = {
    tabs: [
      {
        id: "overview",
        name: "Overview",
        enabled: true,
        can_view: true,
        view_scope: "all",
        view_grants: { role_ids: [], user_ids: [], department_ids: [] },
        can_edit: true,
        active_version_id: "v1",
        config: null,
        grants: { role_ids: ["analyst"], user_ids: [24], department_ids: [] },
      },
      {
        id: "finance",
        name: "Finance",
        enabled: false,
        can_view: false,
        view_scope: "all",
        view_grants: { role_ids: [], user_ids: [], department_ids: [] },
        can_edit: false,
        active_version_id: "v2",
        config: null,
        grants: { role_ids: [], user_ids: [], department_ids: [] },
      },
    ],
    roles: [
      { id: "analyst", name: "Analyst" },
      { id: "reviewer", name: "Reviewer" },
    ],
    users: [
      {
        id: 24,
        name: "Jamie",
        role_id: "analyst",
        can_view: true,
        department_ids: [41],
      },
      {
        id: 25,
        name: "Dana",
        role_id: "analyst",
        can_view: false,
        department_ids: [],
      },
    ],
    departments: [{ id: 41, name: "North", parent_id: null }],
  };
  vi.mocked(amoebaDesignApi.catalog).mockImplementation(async () =>
    structuredClone(catalog),
  );
  vi.mocked(amoebaDesignApi.setGrants).mockImplementation(
    async (id, grants, _, access) => {
      const tab = catalog.tabs.find((row) => row.id === id);
      if (!tab) throw new Error("Missing tab");
      if (access === "view") tab.view_grants = grants;
      else tab.grants = grants;
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TabManagement", () => {
  it("finds the newly created disabled tab and opens design only on demand", async () => {
    vi.mocked(amoebaDesignApi.createTab).mockImplementation(async (name) => {
      catalog.tabs.push({
        id: "supply",
        name,
        enabled: false,
        can_view: true,
        view_scope: "all",
        view_grants: { role_ids: [], user_ids: [], department_ids: [] },
        can_edit: true,
        active_version_id: null,
        config: null,
        grants: { role_ids: [], user_ids: [], department_ids: [] },
      });
      return { id: "supply" };
    });
    openManager();
    fireEvent.change(
      await screen.findByRole("textbox", { name: "New tab name" }),
      { target: { value: " Supply " } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(
      await screen.findByRole("button", { name: "Supply Disabled" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("switch", { name: "Show in business navigation" }),
    ).toBeDisabled();
    expect(amoebaDesignApi.createTab).toHaveBeenCalledWith("Supply");
    const chips = within(
      screen.getByRole("region", { name: "Business tabs" }),
    ).getAllByRole("listitem");
    expect(
      chips.map(
        (chip) =>
          within(chip).getByRole("button").getAttribute("aria-label") ??
          within(chip).getByRole("button").textContent,
      ),
    ).toEqual([
      expect.stringMatching(/^Overview\s*Enabled$/),
      expect.stringMatching(/^Finance\s*Disabled$/),
      expect.stringMatching(/^Supply\s*Disabled$/),
    ]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onDesign).not.toHaveBeenCalled();
    expect(amoebaDesignApi.expert).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit tab design" }));
    expect(onDesign).toHaveBeenCalledWith("supply");
  });

  it("renames, reorders, enables, and disables a published tab", async () => {
    vi.mocked(amoebaDesignApi.updateTab).mockImplementation(
      async (id, patch) => {
        const row = catalog.tabs.find((tab) => tab.id === id);
        if (!row) throw new Error("Missing tab");
        Object.assign(row, patch);
      },
    );
    vi.mocked(amoebaDesignApi.reorder).mockImplementation(
      async ([first, second]) => {
        const byId = Object.fromEntries(
          catalog.tabs.map((row) => [row.id, row]),
        );
        catalog.tabs = [byId[first], byId[second]];
      },
    );
    openManager();
    fireEvent.click(
      await screen.findByRole("button", { name: "Finance Disabled" }),
    );
    expect(
      screen.queryByRole("button", { name: "Edit tab design" }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Tab name" }), {
      target: { value: "Accounts" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await screen.findByRole("button", { name: "Accounts Disabled" });
    expect(amoebaDesignApi.updateTab).toHaveBeenCalledWith("finance", {
      name: "Accounts",
    });

    fireEvent.keyDown(
      screen.getByRole("button", { name: "Accounts Disabled" }),
      { key: "ArrowLeft", altKey: true },
    );
    await waitFor(() => {
      const tabs = within(
        screen.getByRole("region", { name: "Business tabs" }),
      ).getAllByRole("listitem");
      expect(tabs[0]).toHaveTextContent("Accounts");
    });
    expect(amoebaDesignApi.reorder).toHaveBeenCalledWith(
      ["finance", "overview"],
      ["overview", "finance"],
    );

    fireEvent.click(
      screen.getByRole("switch", { name: "Show in business navigation" }),
    );
    expect(
      await screen.findByRole("button", { name: "Accounts Enabled" }),
    ).toBeInTheDocument();
    expect(amoebaDesignApi.updateTab).toHaveBeenLastCalledWith("finance", {
      enabled: true,
    });
    fireEvent.click(
      screen.getByRole("switch", { name: "Show in business navigation" }),
    );
    expect(
      await screen.findByRole("button", { name: "Accounts Disabled" }),
    ).toBeInTheDocument();
    expect(amoebaDesignApi.updateTab).toHaveBeenLastCalledWith("finance", {
      enabled: false,
    });
  });

  it("reports the remaining role after direct revocation and removes access when that role is revoked", async () => {
    openManager();
    fireEvent.click(
      await screen.findByRole("button", { name: "Revoke · Jamie" }),
    );
    expect(await screen.findByText("Role · Analyst")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByText("Direct account grant"),
      ).not.toBeInTheDocument(),
    );
    expect(amoebaDesignApi.setGrants).toHaveBeenLastCalledWith(
      "overview",
      { role_ids: ["analyst"], user_ids: [], department_ids: [] },
      { role_ids: ["analyst"], user_ids: [24], department_ids: [] },
      "edit",
    );

    fireEvent.click(screen.getByRole("button", { name: "Revoke · Analyst" }));
    expect(
      await screen.findByText("No effective editing access."),
    ).toBeInTheDocument();
    expect(amoebaDesignApi.setGrants).toHaveBeenLastCalledWith(
      "overview",
      { role_ids: [], user_ids: [], department_ids: [] },
      { role_ids: ["analyst"], user_ids: [], department_ids: [] },
      "edit",
    );
  });

  it("adds a role or direct account grant without removing other grants", async () => {
    openManager();
    fireEvent.click(
      await screen.findByRole("button", { name: "Finance Disabled" }),
    );
    await selectOption("Roles", "Reviewer");
    fireEvent.click(screen.getByRole("button", { name: "Grant · Roles" }));
    expect(
      await screen.findByRole("button", { name: "Revoke · Reviewer" }),
    ).toBeInTheDocument();
    await selectOption("Accounts", "Jamie");
    fireEvent.click(screen.getByRole("button", { name: "Grant · Accounts" }));
    expect(await screen.findByText("Direct account grant")).toBeInTheDocument();
    expect(amoebaDesignApi.setGrants).toHaveBeenLastCalledWith(
      "finance",
      { role_ids: ["reviewer"], user_ids: [24], department_ids: [] },
      { role_ids: ["reviewer"], user_ids: [], department_ids: [] },
      "edit",
    );
  });

  it("shows that a configured role grant requires board viewing access", async () => {
    openManager();
    await selectOption("Check account access", "Dana");
    expect(
      screen.getByText(
        "This account needs board viewing access to edit the tab.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Role · Analyst")).not.toBeInTheDocument();
  });

  it("restricts viewing to selected principals and keeps department grants separate from editing", async () => {
    vi.mocked(amoebaDesignApi.updateTab).mockImplementation(
      async (id, patch) => {
        const tab = catalog.tabs.find((row) => row.id === id);
        if (!tab) throw new Error("Missing tab");
        Object.assign(tab, patch);
      },
    );
    openManager();
    fireEvent.click(
      await screen.findByRole("button", { name: "Finance Disabled" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Viewing access" }));
    expect(
      screen.queryByRole("combobox", { name: "Departments" }),
    ).not.toBeInTheDocument();
    await selectOption(
      "Who can view this tab",
      "Assigned accounts, roles, or departments",
    );
    await waitFor(() => expect(catalog.tabs[1].view_scope).toBe("selected"));
    await selectOption("Departments", "North");
    fireEvent.click(
      screen.getByRole("button", { name: "Grant · Departments" }),
    );
    expect(
      await screen.findByRole("button", { name: "Revoke · North" }),
    ).toBeInTheDocument();
    expect(amoebaDesignApi.updateTab).toHaveBeenCalledWith("finance", {
      view_scope: "selected",
    });
    expect(amoebaDesignApi.setGrants).toHaveBeenCalledWith(
      "finance",
      { role_ids: [], user_ids: [], department_ids: [41] },
      { role_ids: [], user_ids: [], department_ids: [] },
      "view",
    );
    fireEvent.click(screen.getByRole("radio", { name: "Editing access" }));
    expect(
      screen.queryByRole("button", { name: "Revoke · North" }),
    ).not.toBeInTheDocument();
  });

  it("reloads after an order conflict and saves a subsequent drag in catalog order", async () => {
    vi.mocked(amoebaDesignApi.reorder)
      .mockImplementationOnce(async () => {
        catalog.tabs[0].name = "Updated overview";
        throw new Error("Request failed: 409 Conflict");
      })
      .mockImplementationOnce(async ([first, second]) => {
        const byId = Object.fromEntries(
          catalog.tabs.map((row) => [row.id, row]),
        );
        catalog.tabs = [byId[first], byId[second]];
      });
    openManager();
    fireEvent.click(
      await screen.findByRole("button", { name: "Finance Disabled" }),
    );
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Finance Disabled" }),
      { key: "ArrowUp", altKey: true },
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Review the refreshed settings",
    );
    expect(
      await screen.findByRole("button", { name: "Updated overview Enabled" }),
    ).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    const source = screen.getByRole("button", { name: "Finance Disabled" });
    const destination = screen.getByRole("button", {
      name: "Updated overview Enabled",
    });
    const dataTransfer = {
      setData: vi.fn(),
      getData: vi.fn(() => "finance"),
      effectAllowed: "",
    };
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(destination, { dataTransfer });
    fireEvent.drop(destination, { dataTransfer });
    await waitFor(() =>
      expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Finance"),
    );
    expect(amoebaDesignApi.reorder).toHaveBeenLastCalledWith(
      ["finance", "overview"],
      ["overview", "finance"],
    );
    expect(amoebaDesignApi.updateTab).not.toHaveBeenCalled();
    expect(amoebaDesignApi.setGrants).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
