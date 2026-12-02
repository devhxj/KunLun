import * as React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BOARD_SOURCE_MAX_BYTES } from "../../../api/modules/amoebaVersions";
import { loadBoardModule } from "./loader";

describe("loadBoardModule", () => {
  it("renders TSX with the host React and all supported imports", async () => {
    const source = `
      import React, { useState } from "react";
      import { jsx } from "react/jsx-runtime";
      import { Segmented } from "antd";
      import { LineChart } from "recharts";
      import { ChartLine } from "lucide-react";
      import classNames from "classnames";
      import { formatDelta } from "@kunlun/board";
      if (!(jsx && Segmented && LineChart && ChartLine)) throw new Error("Missing exports");
      export default React.memo(function Board() {
        const [count] = useState<number>(17);
        return <p className={classNames("board", {ready: true})}>Board {count} {formatDelta(1)}</p>;
      });
    `;
    const { default: Board } = await loadBoardModule(source, 1, "valid");

    render(<Board />);
    expect(screen.getByText("Board 17 +1.00%")).toHaveClass("board", "ready");
    const { default: readReact } = await loadBoardModule(
      'export default () => require("react");',
      1,
      "react-identity",
    );
    expect((readReact as () => unknown)()).toBe(React);
  });

  it("reuses the initialized component for the same SDK version and digest", async () => {
    const source = "export default () => <p>Cached</p>;";
    const first = await loadBoardModule(source, 1, "cached");

    await expect(loadBoardModule(source, 1, "cached")).resolves.toBe(first);
    await expect(loadBoardModule(source, 2, "cached")).rejects.toThrow(
      "Unsupported board SDK version: 2",
    );
  });

  it.each([
    ["export default function Board( {", /Unexpected token/],
    ["export const Board = () => null;", /must default-export/],
    ["export default <p />;", /must default-export/],
    [
      'import "constructor"; export default () => null;',
      /not allowed: constructor/,
    ],
    [
      'throw new Error("initialization failed"); export default () => null;',
      /initialization failed/,
    ],
  ])("rejects invalid board source %s", async (source, error) => {
    await expect(loadBoardModule(source, 1, source)).rejects.toThrow(error);
  });

  it.each([BOARD_SOURCE_MAX_BYTES - 1, BOARD_SOURCE_MAX_BYTES])(
    "compiles %i bytes of TSX with embedded board data",
    async (size) => {
      const rows = Array.from({ length: 20_000 }, (_, index) => ({
        id: index,
        name: `经营单位 ${index}`,
        target: 120,
        actual: index % 120,
      }));
      const entry = `
        import { useMemo } from "react";
        const rows = ${JSON.stringify(rows)};
        export default function Board() {
          const total = useMemo(() => rows.reduce((sum, row) => sum + row.actual, 0), []);
          return <p>单位 {rows.length} · 实际 {total}</p>;
        }
      `;
      const entryBytes = new TextEncoder().encode(entry).byteLength;
      const source = `${entry}/*${"x".repeat(size - entryBytes - 4)}*/`;
      expect(new TextEncoder().encode(source).byteLength).toBe(size);

      const { default: Board } = await loadBoardModule(source, 1, String(size));
      render(<Board />);
      const total = rows.reduce((sum, row) => sum + row.actual, 0);
      expect(
        screen.getByText(`单位 20000 · 实际 ${total}`),
      ).toBeInTheDocument();
    },
  );
});
