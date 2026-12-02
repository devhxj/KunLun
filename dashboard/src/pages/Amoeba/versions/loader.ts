import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as antd from "antd";
import classNames from "classnames";
import * as icons from "lucide-react";
import * as charts from "recharts";
import { transform } from "sucrase";
import { BOARD_SDK_VERSION } from "./constants";
import * as sdk from "./sdk";

interface BoardModule {
  default: React.ComponentType;
}

const modules = new Map<string, unknown>([
  ["react", React],
  ["react/jsx-runtime", jsxRuntime],
  ["antd", antd],
  ["recharts", charts],
  ["lucide-react", icons],
  ["classnames", classNames],
  ["@kunlun/board", sdk],
]);

const loadedModules = new Map<string, BoardModule>();
const componentTypes = new Set([
  Symbol.for("react.memo"),
  Symbol.for("react.forward_ref"),
  Symbol.for("react.lazy"),
]);

function isBoardComponent(value: unknown): value is React.ComponentType {
  return (
    typeof value === "function" ||
    (typeof value === "object" &&
      value !== null &&
      "$$typeof" in value &&
      typeof value.$$typeof === "symbol" &&
      componentTypes.has(value.$$typeof))
  );
}

function requireBoardModule(name: string): unknown {
  if (!modules.has(name)) {
    throw new Error(`Board module is not allowed: ${name}`);
  }
  return modules.get(name);
}

export async function loadBoardModule(
  source: string,
  sdkVersion: number,
  sourceSha256: string,
): Promise<BoardModule> {
  if (sdkVersion !== BOARD_SDK_VERSION) {
    throw new Error(`Unsupported board SDK version: ${sdkVersion}`);
  }

  const key = `${sdkVersion}:${sourceSha256}`;
  const cached = loadedModules.get(key);
  if (cached) return cached;

  const { code } = transform(source, {
    transforms: ["typescript", "jsx", "imports"],
    jsxRuntime: "automatic",
    production: true,
    filePath: "board.tsx",
  });
  const module: { exports: { default?: unknown } } = { exports: {} };
  const execute = new Function("exports", "require", "module", code);
  execute(module.exports, requireBoardModule, module);
  const component = module.exports?.default;

  if (!isBoardComponent(component)) {
    throw new Error("Board module must default-export a React component.");
  }

  const board = { default: component };
  loadedModules.set(key, board);
  return board;
}
