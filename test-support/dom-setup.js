// Shared setup for component tests that run in jsdom (files starting with "// @vitest-environment jsdom").
// Node-only tests skip the browser part.
import { afterEach, vi } from "vitest";

// Shared components (DataTable) call useRouter(); outside the Next.js app router it throws. A test that needs to assert on
// navigation declares its own vi.mock("next/navigation"), which takes precedence over this one.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

if (typeof window !== "undefined") {
  const { cleanup } = await import("@testing-library/react");
  afterEach(() => cleanup());

  // Radix UI (Select, Checkbox, DropdownMenu, AlertDialog) expects browser APIs jsdom does not implement.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= vi.fn();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  window.matchMedia ??= (query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  });
}
