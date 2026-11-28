// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { isDisabled } from "../../../../test-support/dom.js";

// pdf.js is replaced by a small fake: a document of N pages, each able to "render" onto a canvas.
let renders;
let docOptions;
let behaviour;
const fakePage = () => ({
  getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
  render: vi.fn(({ canvas, viewport }) => {
    renders.push({ width: canvas.width, viewport });
    return { promise: Promise.resolve(), cancel: vi.fn() };
  }),
});
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: (options) => {
    docOptions = options;
    return {
      promise: behaviour.fail
        ? Promise.reject(Object.assign(new Error("bad"), { name: behaviour.fail }))
        : Promise.resolve({ numPages: behaviour.pages, getPage: async () => fakePage() }),
      destroy: vi.fn(),
    };
  },
}));
const { PdfCanvasViewer } = await import("@/features/file/components/pdf-canvas-viewer");

// jsdom has no layout or IntersectionObserver: give the reading area a width and treat every page as near.
beforeEach(() => {
  renders = [];
  behaviour = { pages: 3 };
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 832 });
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe(node) {
      this.callback([{ isIntersecting: true, intersectionRatio: node.dataset.pdfPage === "1" ? 1 : 0.1 }]);
    }
    disconnect() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
});

const pdfBlob = () => {
  const blob = new Blob([new Uint8Array([37, 80, 68, 70])], { type: "application/pdf" });
  blob.arrayBuffer ??= async () => new Uint8Array([37, 80, 68, 70]).buffer;
  return blob;
};

const show = async (props = {}) => {
  const view = render(<PdfCanvasViewer blob={pdfBlob()} {...props} />);
  await waitFor(() => expect(screen.queryByText("Opening the document…")).toBeNull());
  return view;
};

describe("PdfCanvasViewer", () => {
  it("draws every page on a canvas (no browser PDF frame, no text layer)", async () => {
    await show();
    expect(document.querySelectorAll("canvas")).toHaveLength(3);
    expect(document.querySelector("iframe, embed, object")).toBeNull();
    await waitFor(() => expect(renders.length).toBeGreaterThanOrEqual(3));
  });

  it("hands pdf.js the bytes as an in-memory array, never a URL", async () => {
    await show();
    expect(docOptions.data).toBeInstanceOf(Uint8Array);
    expect(docOptions.url).toBeUndefined();
    expect(docOptions.isEvalSupported).toBe(false);
  });

  it("has no Download, Print, Save or Open control unless download is allowed", async () => {
    await show({ allowDownload: false });
    const labels = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(labels.join("|")).not.toMatch(/download|print|save|open in/i);
  });

  it("shows a Download button only when the caller allows it, and it calls back", async () => {
    const onDownload = vi.fn();
    await show({ allowDownload: true, onDownload });
    fireEvent.click(screen.getByRole("button", { name: /Download/ }));
    expect(onDownload).toHaveBeenCalledOnce();
  });

  it("shows the page count and moves between pages", async () => {
    await show();
    expect(screen.getByText("Page 1 of 3")).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: "Previous page" }))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(isDisabled(screen.getByRole("button", { name: "Next page" }))).toBe(true);
  });

  it("follows the scroll position for the current page, ignoring pages merely pre-loaded below the window", async () => {
    await show();
    const area = document.querySelector("[data-pdf-scroll]");
    const pages = [...document.querySelectorAll("[data-pdf-page]")];
    // Reading area at top 100, 600px tall -> the line is at 300. Page tops: 120, 700, 1280 (only page 1 has passed the line).
    area.getBoundingClientRect = () => ({ top: 100 });
    Object.defineProperty(area, "clientHeight", { configurable: true, get: () => 600 });
    const tops = [120, 700, 1280];
    pages.forEach((node, i) => (node.getBoundingClientRect = () => ({ top: tops[i] })));
    fireEvent.scroll(area);
    expect(screen.getByText("Page 1 of 3")).toBeTruthy();

    pages.forEach((node, i) => (node.getBoundingClientRect = () => ({ top: tops[i] - 600 }))); // scrolled down 600px
    fireEvent.scroll(area);
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
  });

  it("zooms within limits and returns to fit", async () => {
    await show();
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    fireEvent.click(zoomIn);
    expect(screen.getByRole("button", { name: "Fit to width" }).textContent).toBe("125%");
    for (let i = 0; i < 10; i += 1) fireEvent.click(zoomIn);
    expect(screen.getByRole("button", { name: "Fit to width" }).textContent).toBe("300%");
    expect(isDisabled(zoomIn)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Fit to width" }));
    expect(screen.getByRole("button", { name: "Fit to width" }).textContent).toBe("100%");
    const zoomOut = screen.getByRole("button", { name: "Zoom out" });
    for (let i = 0; i < 10; i += 1) fireEvent.click(zoomOut);
    expect(isDisabled(zoomOut)).toBe(true);
  });

  it("re-renders the pages when the zoom changes", async () => {
    await show();
    await waitFor(() => expect(renders.length).toBeGreaterThanOrEqual(3));
    const before = renders.length;
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(renders.length).toBeGreaterThan(before));
  });

  it("shows a readable message for a damaged PDF", async () => {
    behaviour = { fail: "InvalidPDFException" };
    await show();
    expect(screen.getByRole("alert").textContent).toMatch(/could not be opened/);
  });

  it("says a password-protected PDF cannot be previewed", async () => {
    behaviour = { fail: "PasswordException" };
    await show();
    expect(screen.getByRole("alert").textContent).toMatch(/password-protected/);
  });

  it("shows the loading state first", async () => {
    render(<PdfCanvasViewer blob={pdfBlob()} />);
    expect(screen.getByText("Opening the document…")).toBeTruthy();
    await act(async () => {});
  });
});
