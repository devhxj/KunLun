import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OctopAgent } from "../../context/AgentContext";
import ExpertsPage from "./index";

const mocks = vi.hoisted(() => ({
  ensure: vi.fn(),
  refresh: vi.fn(),
  published: vi.fn(),
  role: "admin",
}));

const maintainedExpert = {
  id: 9,
  agent_id: "board-maintainer",
  name: "Board maintenance expert",
  state: "stopped",
  config: {},
} as OctopAgent;

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, i18n: { language: "en" } }) };
});
vi.mock("../../api/modules/amoebaVersions", () => ({
  amoebaVersionsApi: { ensureMaintenanceExpert: mocks.ensure },
}));
vi.mock("../../api/modules/publishedExperts", () => ({
  publishedExpertsApi: { list: mocks.published },
}));
vi.mock("../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ id: 2, role: mocks.role }),
}));
vi.mock("../../context/AgentContext", () => ({
  useAgent: () => {
    const [agents, setAgents] = useState<OctopAgent[]>([]);
    const [refresh] = useState(() => async (options: unknown) => {
      await mocks.refresh(options);
      setAgents([maintainedExpert]);
    });
    return { agents, refresh };
  },
}));
vi.mock("../../layouts/PageShell", () => ({
  default: {
    FillTabs: ({ children }: { children: React.ReactNode }) => children,
  },
}));
vi.mock("./components/AgentCard", () => ({
  AgentCard: ({ agent }: { agent: OctopAgent }) => (
    <article>{agent.name}</article>
  ),
}));
vi.mock("./components/ExpertMarketTab", () => ({
  default: () => <p>Market listings</p>,
}));
vi.mock("./components/EditAgentDrawer", () => ({ default: () => null }));
vi.mock("./components/CreateFromExpertDrawer", () => ({ default: () => null }));
vi.mock("./components/ManagedDrawer", () => ({ default: () => null }));
vi.mock("./components/TeamDrawer", () => ({ default: () => null }));

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => undefined,
  });
  mocks.ensure
    .mockReset()
    .mockResolvedValue({ agent_id: maintainedExpert.agent_id });
  mocks.refresh.mockReset().mockResolvedValue(undefined);
  mocks.published.mockReset().mockResolvedValue([]);
  mocks.role = "admin";
});

async function openExperts(path = "/experts") {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <ExpertsPage />
      </MemoryRouter>,
    );
  });
}

it("provisions a stopped maintenance expert on the administrator's default My Experts tab", async () => {
  let finishProvisioning!: (result: { agent_id: string }) => void;
  mocks.ensure.mockReturnValue(
    new Promise((resolve) => {
      finishProvisioning = resolve;
    }),
  );

  await openExperts();

  expect(
    screen.getByRole("tab", { name: "experts.myExperts" }),
  ).toHaveAttribute("aria-selected", "true");
  expect(mocks.ensure).toHaveBeenCalledExactlyOnceWith(false);
  expect(mocks.refresh).not.toHaveBeenCalled();
  await act(async () =>
    finishProvisioning({ agent_id: maintainedExpert.agent_id }),
  );
  expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith({
    silent: true,
    force: true,
  });
  expect(screen.getByRole("article")).toHaveTextContent(maintainedExpert.name);
});

it("does not provision a maintenance expert for regular users on My Experts", async () => {
  mocks.role = "user";
  await openExperts();

  expect(
    screen.getByRole("tab", { name: "experts.myExperts" }),
  ).toHaveAttribute("aria-selected", "true");
  expect(mocks.ensure).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it.each([
  ["teams", "experts.myTeams"],
  ["market", "experts.expertMarket"],
])(
  "only provisions the administrator's expert after changing from %s to My Experts",
  async (tab, label) => {
    await openExperts("/experts?tab=" + tab);

    expect(screen.getByRole("tab", { name: label })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "experts.myExperts" }));
    expect(await screen.findByRole("article")).toHaveTextContent(
      maintainedExpert.name,
    );
    expect(mocks.ensure).toHaveBeenCalledExactlyOnceWith(false);
    expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith({
      silent: true,
      force: true,
    });
  },
);
vi.mock("../../components/PdfDocumentPreview", () => ({
  default: () => null,
  PdfViewerSkeleton: () => null,
}));
