import type { BoardFrameAction } from "../../versions/BoardV3";

const channel = "octop-amoeba-board";
export const protocolVersion = 1;

export interface FrameIdentity {
  tabId: string | null;
  versionId: string;
  revision: number;
}

export interface FrameEnvelope {
  channel: typeof channel;
  protocol: typeof protocolVersion;
  token: string;
  type: string;
}

export function envelope<T extends string, D extends object>(
  token: string,
  type: T,
  fields: D,
) {
  return { ...fields, channel, protocol: protocolVersion, token, type };
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validEnvelope(
  value: unknown,
  token: string,
): value is FrameEnvelope & Record<string, unknown> {
  return (
    record(value) &&
    value.channel === channel &&
    value.protocol === protocolVersion &&
    value.token === token &&
    typeof value.type === "string"
  );
}

export function validSequence(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === "number" && value > 0;
}

export function validIdentity(value: unknown): value is FrameIdentity {
  return (
    record(value) &&
    (typeof value.tabId === "string" || value.tabId === null) &&
    typeof value.versionId === "string" &&
    typeof value.revision === "number" &&
    Number.isSafeInteger(value.revision) &&
    value.revision >= 0
  );
}

export function sameIdentity(
  left: FrameIdentity,
  right: FrameIdentity,
): boolean {
  return (
    left.tabId === right.tabId &&
    left.versionId === right.versionId &&
    left.revision === right.revision
  );
}

export function createToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}

export function frameLocation(
  url: URL,
): { token: string; parentOrigin: string } | null {
  const params = new URLSearchParams(url.hash.slice(1));
  const token = params.get("instance");
  const parentOrigin = params.get("parent");
  return token && /^[a-f0-9]{32}$/.test(token) && parentOrigin === url.origin
    ? { token, parentOrigin }
    : null;
}

export function isBoardFrameAction(value: unknown): value is BoardFrameAction {
  if (!record(value)) return false;
  switch (value.type) {
    case "metric":
    case "detail":
      return typeof value.key === "string";
    case "navigateMetric":
      return typeof value.key === "string" && typeof value.topic === "string";
    case "trail":
      return (
        Array.isArray(value.keys) &&
        value.keys.length <= 50 &&
        value.keys.every((key) => typeof key === "string")
      );
    case "unit":
      return typeof value.id === "number" && Number.isSafeInteger(value.id);
    case "retryEmployee":
      return true;
    case "chapter":
      return (
        typeof value.id === "string" &&
        /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value.id)
      );
    case "filter":
      if (typeof value.id !== "string") return false;
      if (value.dimension === "date") {
        return (
          value.value === null ||
          (typeof value.value === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(value.value))
        );
      }
      return (
        (value.dimension === "site" || value.dimension === "department") &&
        (value.value === null ||
          (typeof value.value === "number" &&
            Number.isSafeInteger(value.value)))
      );
    default:
      return false;
  }
}
