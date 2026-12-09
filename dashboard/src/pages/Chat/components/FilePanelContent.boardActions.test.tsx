import { useState, type ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FilePanelContent from "./FilePanelContent";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  requestBlob: vi.fn(),
  user: { role: "admin", permissions: ["amoeba"] },
}));

vi.mock("@/api/request", () => mocks);
vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => mocks.user,
}));
vi.mock("../../Agent/Workspace/components/FileViewer", () => ({
  default: ({
    editMode,
    onChange,
    value,
  }: {
    editMode: boolean;
    onChange: (value: string) => void;
    value: string;
  }) =>
    editMode ? (
      <textarea
        aria-label="Source editor"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    ) : (
      <pre>{value}</pre>
    ),
}));

function Panel({
  agentId = "expert",
  filePath = "drafts/board.tsx",
  onDesignDraftCreated,
}: Pick<
  React.ComponentProps<typeof FilePanelContent>,
  "onDesignDraftCreated"
> & {
  agentId?: string;
  filePath?: string;
}) {
  const [actions, setActions] = useState<ReactNode>(null);
  return (
    <>
      <div>{actions}</div>
      <FilePanelContent
        agentId={agentId}
        filePath={filePath}
        onActionsChange={setActions}
        onDesignDraftCreated={onDesignDraftCreated}
      />
    </>
  );
}

beforeEach(() => {
  mocks.request.mockReset();
  mocks.requestBlob.mockReset();
  mocks.user.role = "admin";
  mocks.user.permissions = ["amoeba"];
  mocks.request.mockResolvedValue({ content: "Displayed text" });
});

describe("FilePanelContent board actions", () => {
  it("offers HTML sharing while leaving TSX files as workspace files", async () => {
    const { rerender } = render(<Panel />);
    await screen.findByText("Displayed text");
    expect(
      screen.queryByRole("button", {
        name: /amoeba\.versions|amoeba\.designExpert|amoeba\.sharedBoards/,
      }),
    ).toBeNull();

    rerender(<Panel filePath="drafts/board.html" />);
    expect(
      await screen.findByRole("button", { name: "amoeba.sharedBoards.submit" }),
    ).toBeEnabled();
    expect(mocks.requestBlob).not.toHaveBeenCalled();
  });

  it("submits a design expert file through the bound agent and opens the returned target", async () => {
    mocks.user.role = "user";
    const agentId = "amdesign-5-tabs";
    const path = "design-drafts/thr_finance/draft.json";
    mocks.request
      .mockResolvedValueOnce({ content: "Displayed JSON" })
      .mockResolvedValueOnce({ id: "design-1", target: "finance" });
    render(<Panel agentId={agentId} filePath={path} />);

    await screen.findByText("Displayed JSON");
    fireEvent.click(
      screen.getByRole("button", { name: "amoeba.designExpert.submit" }),
    );
    expect(
      await screen.findByRole("link", { name: "amoeba.designExpert.open" }),
    ).toHaveAttribute("href", "/amoeba?design=finance&draft=design-1");
    expect(mocks.request).toHaveBeenLastCalledWith(
      "/amoeba/design/expert-drafts",
      {
        method: "POST",
        body: JSON.stringify({ agent_id: agentId, path }),
      },
    );
  });
});
