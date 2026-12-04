/**
 * Vitest jsdom setup.
 *
 * Antd's components rely on a few browser APIs jsdom doesn't ship:
 *   - ``window.matchMedia`` (used by Grid responsive breakpoints)
 *   - ``ResizeObserver`` (used by Card/Drawer/Modal portals)
 *   - ``IntersectionObserver`` (used by virtual lists)
 *
 * Recharts also wants ``ResizeObserver`` for the ``ResponsiveContainer``;
 * it'll log a console error otherwise even though our snapshot tests
 * don't actually render the chart at a real size.
 */

import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// pdfjs-dist (via react-pdf) runs ``new DOMMatrix()`` when its module loads,
// and jsdom has no DOMMatrix. Tests never render a PDF page (jsdom has no
// canvas either), so an empty stand-in is enough to let modules that import
// the PDF preview load.
if (typeof globalThis.DOMMatrix === "undefined") {
  globalThis.DOMMatrix =
    class DOMMatrix {} as unknown as typeof globalThis.DOMMatrix;
}

// Auto-mock react-i18next so components' ``t(key, fallback)`` calls
// resolve synchronously to ``fallback`` without needing the real
// i18n module (which would async-fetch tool labels and add 1-2s of
// console noise per test file).
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();

  type TOptions = Record<string, unknown> & { defaultValue?: string };

  // Interpolate ``{{name}}`` placeholders like real i18next so tests can
  // assert user-visible copy such as "已捕获 42 条对话记忆".
  const interpolate = (template: string, options?: TOptions): string => {
    if (!options) return template;
    return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
      name in options ? String(options[name]) : match,
    );
  };

  const t = (key: string, fallback?: string | TOptions, options?: TOptions) => {
    if (typeof fallback === "string") return interpolate(fallback, options);
    if (fallback) return interpolate(fallback.defaultValue ?? key, fallback);
    return key;
  };
  const i18n = {
    language: "zh",
    changeLanguage: () => Promise.resolve(),
    exists: () => false,
  };

  return {
    ...actual,
    useTranslation: () => ({ t, i18n }),
    Trans: ({ children }: { children?: React.ReactNode }) => children,
  };
});

afterEach(() => {
  cleanup();
});

if (typeof window !== "undefined") {
  // Node 22+ exposes an experimental global ``localStorage`` that is
  // ``undefined`` unless the process is started with ``--localstorage-file``.
  // Because ``window === globalThis`` under jsdom, that undefined global
  // shadows jsdom's own Storage, so ``window.localStorage`` reads undefined
  // and any component or test that touches it throws. Install a small
  // in-memory Storage when the real one is missing.
  if (!window.localStorage || !window.sessionStorage) {
    class MemoryStorage implements Storage {
      private store = new Map<string, string>();
      get length() {
        return this.store.size;
      }
      clear() {
        this.store.clear();
      }
      getItem(key: string) {
        return this.store.has(key) ? this.store.get(key)! : null;
      }
      key(index: number) {
        return [...this.store.keys()][index] ?? null;
      }
      removeItem(key: string) {
        this.store.delete(key);
      }
      setItem(key: string, value: string) {
        this.store.set(key, String(value));
      }
    }
    for (const name of ["localStorage", "sessionStorage"] as const) {
      if (!window[name]) {
        Object.defineProperty(window, name, {
          configurable: true,
          writable: true,
          value: new MemoryStorage(),
        });
      }
    }
  }

  // matchMedia
  if (!window.matchMedia) {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  // ResizeObserver
  class _ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  if (!window.ResizeObserver) {
    (
      window as unknown as { ResizeObserver: typeof _ResizeObserver }
    ).ResizeObserver = _ResizeObserver;
  }

  // IntersectionObserver
  class _IntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
    root = null;
    rootMargin = "";
    thresholds = [];
  }
  if (!window.IntersectionObserver) {
    (
      window as unknown as {
        IntersectionObserver: typeof _IntersectionObserver;
      }
    ).IntersectionObserver = _IntersectionObserver;
  }

  // jsdom doesn't implement ``getComputedStyle().transition`` properly,
  // so antd's wave / motion can throw — silence that one noisy console
  // warning without hiding real errors.
  const _origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const first = args[0];
    if (
      typeof first === "string" &&
      (first.includes(
        "Not implemented: HTMLFormElement.prototype.requestSubmit",
      ) ||
        first.includes("React does not recognize the") ||
        first.includes("antd: ") ||
        first.includes("[antd:"))
    ) {
      return;
    }
    _origError(...args);
  };
}
