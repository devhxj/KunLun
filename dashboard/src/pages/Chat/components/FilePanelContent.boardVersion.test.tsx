import { useState, type ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Blob } from "node:buffer";
import { BOARD_SOURCE_MAX_BYTES } from "@/api/modules/amoebaVersions";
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

const prefix = "amoeba.versions.submit.";

function Panel({
  agentId = "expert",
  filePath = "drafts/board.tsx",
  onBoardVersionCreated,
  onDesignDraftCreated,
}: Pick<
  React.ComponentProps<typeof FilePanelContent>,
  "onBoardVersionCreated" | "onDesignDraftCreated"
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
        onBoardVersionCreated={onBoardVersionCreated}
        onDesignDraftCreated={onDesignDraftCreated}
      />
    </>
  );
}

async function openSubmit() {
  fireEvent.click(
    await screen.findByRole("button", { name: prefix + "action" }),
  );
  fireEvent.change(screen.getByLabelText(prefix + "name"), {
    target: { value: " New version " },
  });
  return screen.getByRole("button", { name: prefix + "button" });
}

beforeEach(() => {
  mocks.request.mockReset();
  mocks.requestBlob.mockReset();
  mocks.user.role = "admin";
  mocks.user.permissions = ["amoeba"];
  mocks.request.mockResolvedValue({ content: "Displayed text" });
});

describe("FilePanelContent board version submission", () => {
  it("allows a granted editor to submit the exact byte limit snapshot and keep the file open", async () => {
    mocks.user.role = "user";
    mocks.user.permissions = ["amoeba_edit"];
    const snapshot =
      "\uFEFF" +
      "中".repeat(Math.floor((BOARD_SOURCE_MAX_BYTES - 3) / 3)) +
      "aa";
    const file = new Blob([snapshot]);
    expect(file.size).toBe(2_097_152);
    mocks.requestBlob.mockResolvedValue(file);
    const created = { id: "draft-1" };
    mocks.request
      .mockResolvedValueOnce({ content: "Displayed text" })
      .mockResolvedValueOnce(created);
    const onBoardVersionCreated = vi.fn();
    render(<Panel onBoardVersionCreated={onBoardVersionCreated} />);

    const submit = await openSubmit();
    fireEvent.change(screen.getByLabelText(prefix + "note"), {
      target: { value: " Adjust navigation " },
    });
    await waitFor(() => expect(submit).toBeEnabled());
    mocks.requestBlob.mockResolvedValue(new Blob(["The file changed on disk"]));
    fireEvent.click(submit);

    await waitFor(() =>
      expect(onBoardVersionCreated).toHaveBeenCalledWith(created),
    );
    expect(mocks.requestBlob).toHaveBeenCalledExactlyOnceWith(
      "/agents/expert/workspace/download?from_workspace=true&path=drafts%2Fboard.tsx",
      { signal: expect.any(AbortSignal) },
    );
    expect(mocks.request.mock.calls.slice(1)).toEqual([
      [
        "/amoeba/board-versions",
        {
          method: "POST",
          body: JSON.stringify({
            name: "New version",
            note: "Adjust navigation",
            source: snapshot,
            sdk_version: 1,
          }),
        },
      ],
    ]);
    expect(screen.getByText("Displayed text")).toBeInTheDocument();
  });

  it.each([
    {
      label: "one byte over the limit",
      error: "tooLarge",
      file: new Blob([
        "中".repeat(Math.floor(BOARD_SOURCE_MAX_BYTES / 3)) + "aaa",
      ]),
    },
    {
      label: "malformed UTF-8",
      error: "invalidUtf8",
      file: new Blob([new Uint8Array([0xc3, 0x28])]),
    },
    {
      label: "whitespace-only source",
      error: "empty",
      file: new Blob([" \n"]),
    },
  ])(
    "blocks a file with $label before creating a version",
    async ({ error, file }) => {
      mocks.requestBlob.mockResolvedValue(file);
      render(<Panel />);

      const submit = await openSubmit();
      expect(await screen.findByText(prefix + error)).toBeInTheDocument();
      expect(submit).toBeDisabled();
      expect(mocks.request).toHaveBeenCalledTimes(1);
    },
  );

  it("requires saving edits before offering the version action", async () => {
    render(<Panel />);
    await screen.findByRole("button", { name: prefix + "action" });
    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Source editor" }), {
      target: { value: "Saved source" },
    });
    expect(
      screen.queryByRole("button", { name: prefix + "action" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(
      await screen.findByRole("button", { name: prefix + "action" }),
    ).toBeEnabled();
    expect(mocks.request).toHaveBeenLastCalledWith(
      "/agents/expert/workspace/file?path=drafts%2Fboard.tsx",
      { method: "PUT", body: JSON.stringify({ content: "Saved source" }) },
    );
  });

  it("links to the created version source from the ordinary chat file panel", async () => {
    mocks.requestBlob.mockResolvedValue(new Blob(["export default Board"]));
    mocks.request
      .mockResolvedValueOnce({ content: "Displayed text" })
      .mockResolvedValueOnce({ id: "draft-1" });
    render(<Panel />);

    const submit = await openSubmit();
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    expect(
      await screen.findByRole("link", { name: prefix + "open" }),
    ).toHaveAttribute("href", "/amoeba?version=draft-1");
  });

  it("hides the TSX action for board viewers and preserves their HTML sharing action", async () => {
    mocks.user.role = "user";
    const { rerender } = render(<Panel />);
    await screen.findByText("Displayed text");
    expect(
      screen.queryByRole("button", { name: prefix + "action" }),
    ).toBeNull();

    rerender(<Panel filePath="drafts/board.html" />);
    expect(
      await screen.findByRole("button", { name: "amoeba.sharedBoards.submit" }),
    ).toBeEnabled();
    expect(mocks.requestBlob).not.toHaveBeenCalled();
  });

  it("submits a design expert file through the bound agent and opens the returned target", async () => {
    mocks.user.role = "user";
    const agentId = "amdesign-5-finance";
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
