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
import { ApiResponseError } from "@/api/responseError";

vi.mock("@/api/modules/amoebaDesign", () => ({
  amoebaDesignApi: {
    catalog: vi.fn(),
    createTab: vi.fn(),
    deleteTab: vi.fn(),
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

async function tabDialog(label = "New tab") {
  const title = await screen.findByText(label);
  return within(title.closest<HTMLElement>('[role="dialog"]')!);
}

async function selectOption(field: string, value: string) {
  fireEvent.mouseDown(await screen.findByRole("combobox", { name: field }));
  fireEvent.click(
    await screen.findByText(value, {
      selector: ".ant-select-item-option-content",
    }),
  );
}

async function toggleGrant(
  title: string,
  name: string,
  action = "common.confirm",
) {
  fireEvent.click(await screen.findByRole("button", { name: title }));
  const confirm = await screen.findByRole("button", { name: "common.confirm" });
  const dialog = within(confirm.closest<HTMLElement>('[role="dialog"]')!);
  expect(dialog.getByText(title)).toBeInTheDocument();
  if (title === "amoeba.sharedBoards.chooseDepartments") {
    const node = dialog.getByText(name).closest(".ant-tree-treenode")!;
    fireEvent.click(node.querySelector(".ant-tree-checkbox")!);
  } else {
    fireEvent.click(dialog.getByRole("checkbox", { name }));
  }
  fireEvent.click(dialog.getByRole("button", { name: action }));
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
        can_delete: false,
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
        can_delete: false,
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
    vi.mocked(amoebaDesignApi.createTab).mockImplementation(
      async (name, icon) => {
        catalog.tabs.push({
          id: "supply",
          can_delete: true,
          name,
          icon,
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
      },
    );
    openManager();
    const addTab = await screen.findByRole("button", { name: "Add tab" });
    expect(addTab).toHaveAttribute("draggable", "false");
    expect(screen.queryByRole("textbox", { name: "New tab name" })).toBeNull();
    fireEvent.click(addTab);
    const firstDialog = await tabDialog();
    expect(
      within(screen.getByRole("region", { name: "Business tabs" })).queryByRole(
        "textbox",
      ),
    ).toBeNull();
    expect(firstDialog.getByRole("button", { name: "Create" })).toBeDisabled();
    fireEvent.click(firstDialog.getByRole("button", { name: "common.cancel" }));
    await waitFor(() => expect(screen.queryByText("New tab")).toBeNull());
    expect(addTab).toHaveFocus();
    expect(amoebaDesignApi.createTab).not.toHaveBeenCalled();
    fireEvent.click(addTab);
    const modal = await tabDialog();
    fireEvent.change(modal.getByRole("textbox", { name: "New tab name" }), {
      target: { value: " Supply " },
    });
    fireEvent.click(modal.getByRole("button", { name: "Choose icon" }));
    fireEvent.click(await modal.findByRole("option", { name: "📦" }));
    expect(
      modal.getByRole("button", { name: "Choose icon" }),
    ).toHaveTextContent("📦");
    fireEvent.click(modal.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.queryByText("New tab")).toBeNull());

    expect(
      await screen.findByRole("button", { name: "Supply Disabled" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("switch", { name: "Show in business navigation" }),
    ).toBeDisabled();
    expect(amoebaDesignApi.createTab).toHaveBeenCalledWith("Supply", "📦");
    expect(
      screen.getByRole("button", { name: "Supply Disabled" }),
    ).toHaveTextContent("📦");
    const chips = within(
      screen.getByRole("region", { name: "Business tabs" }),
    ).getAllByRole("listitem");
    expect(
      chips.map((chip) =>
        within(chip).getAllByRole("button")[0].getAttribute("aria-label"),
      ),
    ).toEqual([
      expect.stringMatching(/^Overview\s*Enabled$/),
      expect.stringMatching(/^Finance\s*Disabled$/),
      expect.stringMatching(/^Supply\s*Disabled$/),
      "Add tab",
    ]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onDesign).not.toHaveBeenCalled();
    expect(amoebaDesignApi.expert).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit tab design" }));
    expect(onDesign).toHaveBeenCalledWith("supply");
  });

  it("removes an empty tab from its chip after confirmation and selects its neighbour", async () => {
    catalog.tabs.push({
      ...catalog.tabs[1],
      id: "stock",
      name: "Stock",
      active_version_id: null,
      can_delete: true,
    });
    vi.mocked(amoebaDesignApi.deleteTab).mockImplementation(async (id) => {
      catalog.tabs = catalog.tabs.filter((row) => row.id !== id);
    });
    openManager();
    const tab = await screen.findByRole("button", { name: "Stock Disabled" });
    fireEvent.click(tab);
    const chip = within(tab.closest("li")!);
    const remove = chip.getByRole("button", { name: "Delete tab “Stock”" });
    expect(chip.queryByText("Disabled")).not.toBeInTheDocument();
    expect(chip.getAllByRole("button").at(-1)).toBe(remove);
    expect(screen.getAllByRole("button", { name: /Delete tab/ })).toHaveLength(
      1,
    );
    fireEvent.click(remove);
    fireEvent.click(
      await screen.findByRole("button", { name: "common.cancel" }),
    );
    expect(amoebaDesignApi.deleteTab).not.toHaveBeenCalled();
    expect(tab).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(remove);
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete", exact: true }),
    );
    await waitFor(() => expect(tab).not.toBeInTheDocument());
    expect(amoebaDesignApi.deleteTab).toHaveBeenCalledWith("stock");
    expect(
      screen.getByRole("button", { name: "Finance Disabled" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("refreshes the chip if a draft is created before deletion is confirmed", async () => {
    const target = catalog.tabs[1];
    target.active_version_id = null;
    target.can_delete = true;
    vi.mocked(amoebaDesignApi.deleteTab).mockImplementation(async () => {
      target.can_delete = false;
      throw new ApiResponseError(
        409,
        { code: "AMOEBA_DESIGN_TAB_IN_USE", message: "This tab has a draft." },
        null,
      );
    });
    openManager();
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete tab “Finance”" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete", exact: true }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Delete tab “Finance”" }),
      ).toBeNull(),
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Finance Disabled" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Overview Enabled" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps the name and icon in the dialog when creation fails", async () => {
    vi.mocked(amoebaDesignApi.createTab).mockRejectedValue(
      new Error("Save failed"),
    );
    openManager();
    fireEvent.click(await screen.findByRole("button", { name: "Add tab" }));
    const modal = await tabDialog();
    const name = modal.getByRole("textbox", { name: "New tab name" });
    fireEvent.change(name, { target: { value: "Stock" } });
    const picker = modal.getByRole("button", { name: "Choose icon" });
    fireEvent.click(picker);
    fireEvent.click(await modal.findByRole("option", { name: "🏪" }));
    fireEvent.click(modal.getByRole("button", { name: "Create" }));
    expect(await modal.findByRole("alert")).toHaveTextContent("Save failed");
    expect(name).toHaveValue("Stock");
    expect(picker).toHaveTextContent("🏪");
    expect(modal.getByRole("button", { name: "Create" })).toBeEnabled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("edits the name and icon, reorders, enables, and disables a published tab", async () => {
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
    fireEvent.click(screen.getByRole("button", { name: "Edit tab “Finance”" }));
    const modal = await tabDialog("Edit tab");
    expect(modal.getByRole("textbox", { name: "Tab name" })).toHaveValue(
      "Finance",
    );
    expect(modal.getByRole("button", { name: "Save" })).toBeDisabled();
    const picker = modal.getByRole("button", { name: "Choose icon" });
    expect(picker).toHaveTextContent("🧾");
    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole("option", { name: "📈" }));
    fireEvent.change(modal.getByRole("textbox", { name: "Tab name" }), {
      target: { value: "Accounts" },
    });
    fireEvent.click(modal.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByRole("button", { name: "Accounts Disabled" }),
    ).toHaveTextContent("📈");
    expect(amoebaDesignApi.updateTab).toHaveBeenCalledWith("finance", {
      name: "Accounts",
      icon: "📈",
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
    await toggleGrant("Choose accounts", "Jamie");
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

    await toggleGrant("amoeba.sharedBoards.chooseRoles", "Analyst");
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
    await toggleGrant(
      "amoeba.sharedBoards.chooseRoles",
      "Reviewer",
      "common.cancel",
    );
    expect(amoebaDesignApi.setGrants).not.toHaveBeenCalled();
    await toggleGrant("amoeba.sharedBoards.chooseRoles", "Reviewer");
    expect(await screen.findByTitle("Reviewer")).toBeInTheDocument();
    await toggleGrant("Choose accounts", "Jamie");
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
      screen.queryByRole("button", {
        name: "amoeba.sharedBoards.chooseDepartments",
      }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("radio", {
        name: "Assigned accounts, roles, or departments",
      }),
    );
    await waitFor(() => expect(catalog.tabs[1].view_scope).toBe("selected"));
    await toggleGrant("amoeba.sharedBoards.chooseDepartments", "North");
    expect(await screen.findByTitle("North")).toBeInTheDocument();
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
    expect(screen.queryByTitle("North")).not.toBeInTheDocument();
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
