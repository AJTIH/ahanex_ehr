// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/file/components/pdf-canvas-viewer", () => ({
  PdfCanvasViewer: ({ blob, allowDownload, onDownload }) => (
    <div data-testid="receipt-pdf" data-type={blob.type}>
      {allowDownload && <button type="button" onClick={onDownload}>Save PDF</button>}
    </div>
  ),
}));

const printPdfBlob = vi.fn();
vi.mock("@/features/visit/lib/print-pdf-blob", () => ({ printPdfBlob: (...args) => printPdfBlob(...args) }));

const { VisitReceiptDialog } = await import("@/features/visit/components/visit-receipt-dialog");

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["%PDF-1.4"]) }));
  URL.createObjectURL = vi.fn(() => "blob:receipt");
  URL.revokeObjectURL = vi.fn();
});

describe("VisitReceiptDialog", () => {
  it("stays closed without a visit and fetches nothing", () => {
    render(<VisitReceiptDialog visitId={null} onClose={vi.fn()} />);
    expect(screen.queryByTestId("visit-receipt")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fetches the receipt of the visit and shows it as a PDF", async () => {
    render(<VisitReceiptDialog visitId={21} visitNo="OP0000001" onClose={vi.fn()} />);
    expect(screen.getByText("Receipt OP0000001")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Preparing/);
    const pdf = await screen.findByTestId("receipt-pdf");
    expect(pdf.getAttribute("data-type")).toBe("application/pdf");
    expect(fetch).toHaveBeenCalledWith("/api/visits/21/receipt", { credentials: "same-origin" });
  });

  it("Close calls onClose", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<VisitReceiptDialog visitId={21} onClose={onClose} />);
    await screen.findByTestId("receipt-pdf");
    await user.click(screen.getAllByRole("button", { name: "Close" }).find((b) => b.getAttribute("data-slot") !== "dialog-close"));
    expect(onClose).toHaveBeenCalled();
  });

  it("Download saves the PDF as receipt-<visit no>.pdf", async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      expect(this.download).toBe("receipt-OP0000001.pdf");
    });
    render(<VisitReceiptDialog visitId={21} visitNo="OP0000001" onClose={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: "Save PDF" }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).toHaveBeenCalled();
    click.mockRestore();
  });

  it("Print prints the PDF from the page (no new tab), and is disabled until the PDF has loaded", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue({});
    printPdfBlob.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<VisitReceiptDialog visitId={21} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Print" }).disabled).toBe(true);
    await screen.findByTestId("receipt-pdf");
    await waitFor(() => expect(screen.getByRole("button", { name: "Print" }).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "Print" }));
    await waitFor(() => expect(printPdfBlob).toHaveBeenCalledTimes(1));
    expect(printPdfBlob.mock.calls[0][0].type).toBe("application/pdf");
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("points to Download when printing fails", async () => {
    printPdfBlob.mockRejectedValue(new Error("no canvas"));
    const user = userEvent.setup();
    render(<VisitReceiptDialog visitId={21} onClose={vi.fn()} />);
    await screen.findByTestId("receipt-pdf");
    await waitFor(() => expect(screen.getByRole("button", { name: "Print" }).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "Print" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Use Download/);
  });

  it("says so when the receipt cannot be fetched", async () => {
    fetch.mockResolvedValue({ ok: false });
    render(<VisitReceiptDialog visitId={21} onClose={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be opened/);
    expect(screen.queryByTestId("receipt-pdf")).toBeNull();
  });
});
