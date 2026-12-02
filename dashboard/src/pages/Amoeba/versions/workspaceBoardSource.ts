import { BOARD_SOURCE_MAX_BYTES } from "@/api/modules/amoebaVersions";
import { requestBlob } from "@/api/request";
import {
  canonicalizeDockFilePath,
  isHostAbsolutePath,
  normalizeDockFilePath,
} from "../../Chat/utils/dockFilePath";

export function workspaceBoardSourcePath(agentId: string, path: string) {
  const normalized = normalizeDockFilePath(path);
  if (!agentId || !/\.tsx$/i.test(normalized)) return null;

  const absolute = isHostAbsolutePath(normalized);
  const owner = normalized.match(/(?:^|\/)\.octop\/agents\/([^/]+)\//i);
  if (absolute && owner && owner[1].toLowerCase() !== agentId.toLowerCase()) {
    return null;
  }

  const relative = absolute
    ? canonicalizeDockFilePath(normalized, agentId)
    : normalized.replace(/^\/(inbound|outbound)\//, "$1/");
  if (isHostAbsolutePath(relative) || relative.split("/").includes("..")) {
    return null;
  }
  return relative;
}

export async function readWorkspaceBoardSource(
  agentId: string,
  relativePath: string,
  signal: AbortSignal,
) {
  const blob = await requestBlob(
    `/agents/${encodeURIComponent(
      agentId,
    )}/workspace/download?from_workspace=true&path=${encodeURIComponent(
      relativePath,
    )}`,
    { signal },
  );
  if (blob.size > BOARD_SOURCE_MAX_BYTES) {
    return { error: "tooLarge" } as const;
  }

  const bytes = await blob.arrayBuffer();
  try {
    // Preserve an optional BOM so the snapshot hashes the original UTF-8 bytes.
    const source = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    return source.trim()
      ? ({ source } as const)
      : ({ error: "empty" } as const);
  } catch {
    return { error: "invalidUtf8" } as const;
  }
}
