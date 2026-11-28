// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

// The PDF drawing itself is tested in pdf-canvas-viewer.test.jsx; here it is a stand-in that shows what it was given.
vi.mock("@/features/file/components/pdf-canvas-viewer", () => ({
  PdfCanvasViewer: ({ blob, allowDownload }) => <div data-testid="pdf-viewer" data-type={blob.type} data-download={String(allowDownload)} />,
}));
const { FileViewerDialog } = await import("@/features/file/components/file-viewer-dialog");

let made;
beforeEach(() => {
  made = [];
  URL.createObjectURL = vi.fn((blob) => (made.push(blob), `blob:http://localhost/${made.length}`));
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

const open = (props) => render(<FileViewerDialog open onOpenChange={() => {}} name="policy.pdf" viewerName="System Administrator" {...props} />);

describe("FileViewerDialog", () => {
  it("is a large modal", () => {
    open({ blob: new Blob(["%PDF"]), mime: "application/pdf" });
    const dialog = screen.getByTestId("file-viewer");
    expect(dialog.className).toMatch(/h-\[92dvh\]/);
    expect(dialog.className).toMatch(/w-\[95vw\]/);
    expect(dialog.className).toMatch(/sm:max-w-\[95vw\]/); // overrides the dialog's small default width
  });

  it("shows a PDF through the canvas viewer — never a browser frame", () => {
    open({ blob: new Blob(["%PDF"], { type: "application/octet-stream" }), mime: "application/pdf" });
    expect(screen.getByTestId("pdf-viewer").getAttribute("data-type")).toBe("application/pdf"); // verified type forced on
    expect(document.querySelector("iframe, embed, object")).toBeNull();
  });

  it("offers Download inside a PDF only when allowed and not view-only", () => {
    const { unmount } = open({ blob: new Blob(["%PDF"]), mime: "application/pdf", allowDownload: true, viewOnly: false });
    expect(screen.getByTestId("pdf-viewer").getAttribute("data-download")).toBe("true");
    unmount();
    open({ blob: new Blob(["%PDF"]), mime: "application/pdf", allowDownload: true, viewOnly: true });
    expect(screen.getByTestId("pdf-viewer").getAttribute("data-download")).toBe("false");
  });

  it("says saving and printing are disabled for view-only files", () => {
    open({ blob: new Blob(["%PDF"]), mime: "application/pdf", viewOnly: true });
    expect(screen.getByText(/saving and printing are disabled/)).toBeTruthy();
  });

  it("shows an image that cannot be dragged, behind a click-blocking layer", () => {
    open({ blob: new Blob(["x"]), mime: "image/png", name: "scan.png" });
    const image = document.querySelector("img");
    expect(image.getAttribute("draggable")).toBe("false");
    expect(made[0].type).toBe("image/png"); // typed from the server's record, never the response
    expect(image.className).toMatch(/select-none/);
  });

  it("blocks right-click inside the viewer", () => {
    open({ blob: new Blob(["x"]), mime: "image/png", name: "scan.png" });
    expect(fireEvent.contextMenu(document.querySelector("img"))).toBe(false);
  });

  it("covers the content with a repeating user + time watermark", () => {
    open({ blob: new Blob(["x"]), mime: "image/png" });
    expect(screen.getAllByText(/System Administrator ·/).length).toBeGreaterThan(20);
  });

  it("says so for a type it cannot draw", () => {
    open({ blob: new Blob(["x"]), mime: "application/vnd.ms-excel" });
    expect(screen.getByText("This file type cannot be previewed here.")).toBeTruthy();
  });

  it("releases the image when the viewer goes away", () => {
    const { unmount } = open({ blob: new Blob(["x"]), mime: "image/png" });
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/1");
  });
});

describe("FileViewerDialog watermark lines (document files)", () => {
  const LINES = ["View 0b9c1c2e-1111-4222-8333-444455556666", "Meera Nair · Administrator", "19 Nov 2026, 10:00:00 IST", "IP 10.4.4.4 · Internal network", "Chrome on Windows · host1"];

  it("repeats every server line across the page, including the view UUID", () => {
    open({ blob: new Blob(["%PDF"]), mime: "application/pdf", watermarkLines: LINES });
    for (const line of LINES) expect(screen.getAllByText(line).length).toBeGreaterThan(1);
  });

  it("keeps the old short stamp when the server sends no lines (other modules' files)", () => {
    open({ blob: new Blob(["%PDF"]), mime: "application/pdf" });
    expect(screen.queryByText(/^View /)).toBeNull();
    expect(screen.getAllByText(/System Administrator ·/).length).toBeGreaterThan(1);
  });

  it("the watermark cannot be clicked, selected or dragged", () => {
    open({ blob: new Blob(["%PDF"]), mime: "application/pdf", watermarkLines: LINES });
    const layer = screen.getAllByText(LINES[0])[0].closest("[aria-hidden]");
    expect(layer.className).toMatch(/pointer-events-none/);
  });
});

