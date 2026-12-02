import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { amoebaApi, type AmoebaSharedBoard } from "../../api/modules/amoeba";
import * as apiRequest from "../../api/request";
import MyStaticBoardsPage from "./index";

vi.mock("../../context/AgentContext", () => ({
  useAgent: () => ({ activeAgent: null }),
}));
vi.mock("../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

afterEach(() => {
  for (const method of [
    apiRequest.request,
    amoebaApi.sharedBoards,
    amoebaApi.boardGroups,
    amoebaApi.shareBoard,
    amoebaApi.renameBoard,
    amoebaApi.replaceBoard,
  ]) {
    if (vi.isMockFunction(method)) method.mockRestore();
  }
});

const boardFile = {
  id: "board",
  filename: "report.html",
  created_at: 0,
  can_withdraw: true,
  visibility: "owner",
  group_ids: [],
  role_ids: [],
  department_ids: [],
} satisfies Omit<AmoebaSharedBoard, "name">;

it("defaults to the uploaded filename and saves a custom name on create and rename", async () => {
  const board = { ...boardFile, name: "Operations" };
  const { filename } = board;
  vi.spyOn(amoebaApi, "sharedBoards").mockResolvedValue([]);
  vi.spyOn(amoebaApi, "boardGroups").mockResolvedValue([]);
  const share = vi.spyOn(amoebaApi, "shareBoard").mockResolvedValue(board);
  const rename = vi
    .spyOn(amoebaApi, "renameBoard")
    .mockResolvedValue({ ...board, name: "Retail" });
  render(<MyStaticBoardsPage />);

  await screen.findByText("amoeba.sharedBoards.mineEmptyTitle");
  fireEvent.click(
    await screen.findByRole("button", { name: "amoeba.sharedBoards.create" }),
  );
  const create = within(await screen.findByRole("dialog"));
  const file = new File(["<html></html>"], filename, { type: "text/html" });
  fireEvent.change(create.getByLabelText("amoeba.sharedBoards.file"), {
    target: { files: [file] },
  });
  const createName = create.getByLabelText("amoeba.sharedBoards.name");
  expect(createName).toHaveValue(filename);
  fireEvent.change(createName, { target: { value: "  Operations  " } });
  fireEvent.click(create.getByRole("button", { name: "common.save" }));
  expect(
    await screen.findByRole("button", { name: "Operations" }),
  ).toBeVisible();
  expect(share).toHaveBeenCalledExactlyOnceWith(
    file,
    filename,
    {
      visibility: "owner",
      group_ids: [],
      role_ids: [],
      department_ids: [],
    },
    "Operations",
  );

  fireEvent.click(screen.getByRole("button", { name: "common.rename" }));
  const edit = within(
    await screen.findByRole("dialog", { name: "common.rename" }),
  );
  const editName = edit.getByLabelText("amoeba.sharedBoards.name");
  expect(editName).toHaveValue("Operations");
  fireEvent.change(editName, { target: { value: "Retail" } });
  fireEvent.click(edit.getByRole("button", { name: "common.save" }));
  expect(await screen.findByRole("button", { name: "Retail" })).toBeVisible();
  expect(rename).toHaveBeenCalledExactlyOnceWith(board.id, "Retail");
});

it("opens rename with the filename when the server omits the display name", async () => {
  vi.spyOn(apiRequest, "request").mockResolvedValue([boardFile]);
  render(<MyStaticBoardsPage />);

  expect(
    await screen.findByRole("button", { name: boardFile.filename }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "common.rename" }));

  const rename = within(
    await screen.findByRole("dialog", { name: "common.rename" }),
  );
  expect(rename.getByLabelText("amoeba.sharedBoards.name")).toHaveValue(
    boardFile.filename,
  );
});

it("uses the HTML drop zone for replacement and saves the selected file", async () => {
  const board = { ...boardFile, name: "Retail" };
  vi.spyOn(amoebaApi, "sharedBoards").mockResolvedValue([board]);
  const replace = vi.spyOn(amoebaApi, "replaceBoard").mockResolvedValue(board);
  render(<MyStaticBoardsPage />);

  fireEvent.click(
    await screen.findByRole("button", { name: "amoeba.sharedBoards.replace" }),
  );
  const dialog = within(
    await screen.findByRole("dialog", { name: "amoeba.sharedBoards.replace" }),
  );
  await waitFor(() =>
    expect(dialog.getByText("amoeba.sharedBoards.chooseFile")).toBeVisible(),
  );
  const save = dialog.getByRole("button", { name: "common.save" });
  fireEvent.change(dialog.getByLabelText("amoeba.sharedBoards.file"), {
    target: { files: [new File(["plain text"], "report.txt")] },
  });
  expect(
    await dialog.findByText("amoeba.sharedBoards.invalidFileType"),
  ).toBeVisible();
  expect(save).toBeDisabled();

  const replacement = new File(["<html></html>"], "new-report.htm");
  fireEvent.change(dialog.getByLabelText("amoeba.sharedBoards.file"), {
    target: { files: [replacement] },
  });
  expect(await dialog.findByText(replacement.name)).toBeVisible();
  fireEvent.click(save);
  expect(await screen.findByText("amoeba.sharedBoards.replaced")).toBeVisible();
  expect(replace).toHaveBeenCalledExactlyOnceWith(board.id, replacement);
});
