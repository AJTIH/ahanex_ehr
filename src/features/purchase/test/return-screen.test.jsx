// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

// Under the full suite many workers share the machine: give waits more than the default 1 s and a test more than 5 s.
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 5000 });

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn(), back: vi.fn() }) }));
vi.mock("@/features/purchase/actions/purchase-actions", () => ({ savePurchaseReturnAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifyWithAction: vi.fn() }));

const { savePurchaseReturnAction } = await import("@/features/purchase/actions/purchase-actions");
const { notifyError, notifyWithAction } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { ReturnScreen } = await import("@/features/purchase/components/return-screen");
const { creditUnits, returnLineFigures, returnTotals } = await import("@/features/purchase/rules/return-rules");
const { formatRupees } = await import("@/features/consultation-fee/rules/format-rupees");

const NONE_BEFORE = { creditQuantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00", igst: "0.00" };

const RECEIPTS = [
  { id: 5, receiptNo: "GR0000005", receiptDate: "2026-12-01", supplierId: 1, supplierName: "Alpha Pharma", supplierCode: "SUP1", departmentName: "Main store", supplierInvoiceNo: "INV-5", invoiceDate: "2026-11-30", totalAmount: "112.00" },
  { id: 6, receiptNo: "GR0000006", receiptDate: "2026-12-02", supplierId: 2, supplierName: "Beta Ltd", supplierCode: "SUP2", departmentName: "Main store", supplierInvoiceNo: "INV-6", invoiceDate: "2026-12-02", totalAmount: "50.00" },
];
const OPTIONS = { today: "2026-12-13", receipts: RECEIPTS };

// Billed 10 (+2 free) at 10.00, 12% GST, same state: taxable 100.00, CGST 6.00, SGST 6.00.
const FREE_LINE = {
  receiptLineId: 11, lineNo: 1, itemId: 4, itemCode: "PARA500", itemName: "Paracetamol 500", unit: "TAB", hsnCode: "30049099", batchId: 21, batchNo: "B1", expiryDate: "2030-01-31",
  quantity: 10, freeQuantity: 2, received: 12, returned: 0, onHand: 12, returnable: 12, unitCost: "10.00", gstRate: "12.00",
  taxableAmount: "100.00", cgstAmount: "6.00", sgstAmount: "6.00", igstAmount: "0.00", lineTotal: "112.00", creditedBefore: NONE_BEFORE,
};
// Only 3 left in the store of 8 received.
const LOW_LINE = { ...FREE_LINE, receiptLineId: 12, lineNo: 2, itemId: 5, itemCode: "IBU400", itemName: "Ibuprofen 400", batchId: 22, batchNo: "B2", quantity: 8, freeQuantity: 0, received: 8, onHand: 3, returnable: 3, unitCost: "5.00", taxableAmount: "40.00", cgstAmount: "2.40", sgstAmount: "2.40", lineTotal: "44.80" };

const INTRA = {
  receipt: { id: 5, receiptNo: "GR0000005", receiptDate: "2026-12-01", supplierId: 1, supplierName: "Alpha Pharma", supplierCode: "SUP1", departmentId: 7, departmentName: "Main store", supplyType: "INTRA", supplierInvoiceNo: "INV-5", invoiceDate: "2026-11-30" },
  lines: [FREE_LINE, LOW_LINE],
};
const INTER = {
  receipt: { ...INTRA.receipt, id: 9, receiptNo: "GR0000009", supplyType: "INTER" },
  lines: [{ ...FREE_LINE, receiptLineId: 31, freeQuantity: 0, received: 10, returnable: 10, onHand: 10, cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "12.00" }],
};

function setOnline(value) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}

const field = (label) => screen.getByLabelText(label);
const type = (label, value) => fireEvent.change(field(label), { target: { value } });
const save = () => screen.getByRole("button", { name: "Save return" });
const figuresOf = (line, quantity) => returnLineFigures({ receiptLine: line, creditedBefore: line.creditedBefore, creditUnits: creditUnits({ billedQuantity: line.quantity, freeQuantity: line.freeQuantity, returnedBefore: line.returned, quantity }) });

beforeEach(() => {
  setOnline(true);
  vi.clearAllMocks();
});

describe("ReturnScreen: choosing a receipt", () => {
  it("chooses a receipt in place (no pop-up) and opens the desk against it, and filters the receipts by supplier", async () => {
    const user = userEvent.setup();
    render(<ReturnScreen options={OPTIONS} />);
    await user.click(field("Goods receipt"));
    expect(await screen.findByText(/^GR0000005 ·/)).toBeTruthy();
    expect(screen.getByText(/^GR0000006 ·/)).toBeTruthy();
    await user.click(screen.getByText(/^GR0000006 ·/));
    expect(push).toHaveBeenCalledWith("/purchase/returns/new?receipt=6");

    await user.click(field("Supplier"));
    await user.click(screen.getByText("Beta Ltd (SUP2)"));
    await user.click(field("Goods receipt"));
    expect(screen.queryByText(/^GR0000005 ·/)).toBeNull();
    expect(screen.getByText(/^GR0000006 ·/)).toBeTruthy();
  });

  it("shows the receipt's supplier, store and invoice read-only and its lines with received / returned / on hand / returnable", () => {
    render(<ReturnScreen options={OPTIONS} initialReceipt={{ ...INTRA, lines: [{ ...FREE_LINE, returned: 2, onHand: 9, returnable: 9 }, LOW_LINE] }} />);
    expect(screen.getByRole("heading", { name: "Return goods against GR0000005" })).toBeTruthy();
    expect(screen.getByText("Alpha Pharma (SUP1)")).toBeTruthy();
    expect(screen.getByText("INV-5")).toBeTruthy();
    const first = within(screen.getByText("Paracetamol 500").closest("tr"));
    // received 12, returned 2, on hand 9, returnable 9
    expect(first.getByText("12")).toBeTruthy();
    expect(first.getByText("2")).toBeTruthy();
    expect(first.getAllByText("9").length).toBe(2);
    expect(screen.getByText(/Free 2: units up to the free quantity come back at no credit/)).toBeTruthy();
  });
});

describe("ReturnScreen: quantities and live credit", () => {
  it("caps the quantity at what is returnable (the store holds less than was received)", () => {
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} />);
    type("Return quantity, line 2", "8");
    expect(field("Return quantity, line 2").value).toBe("3");
    type("Return quantity, line 1", "99");
    expect(field("Return quantity, line 1").value).toBe("12");
    type("Return quantity, line 1", "4");
    expect(field("Return quantity, line 1").value).toBe("4");
  });

  it("a free-quantity line credits only the units past the free ones, and the totals equal the rules", () => {
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} />);
    type("Return quantity, line 1", "5"); // 2 free come back first: 3 units earn credit
    const f = figuresOf(FREE_LINE, 5);
    expect(f.taxableAmount).toBe("30.00");
    const row = within(screen.getByText("Paracetamol 500").closest("tr"));
    expect(row.getByText(formatRupees(f.taxableAmount))).toBeTruthy();
    expect(row.getAllByText(formatRupees(f.cgstAmount)).length).toBe(2); // CGST and SGST are equal halves
    expect(row.getByText(formatRupees(f.lineTotal))).toBeTruthy();
    const t = returnTotals([f]);
    const summary = within(screen.getByLabelText("Return totals"));
    expect(summary.getByText(formatRupees(t.taxableTotal))).toBeTruthy();
    expect(summary.getByText(formatRupees(t.totalAmount))).toBeTruthy();
    expect(summary.getByText("CGST")).toBeTruthy();
    expect(summary.queryByText("IGST")).toBeNull();
  });

  it("only the free units back means no credit", () => {
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} />);
    type("Return quantity, line 1", "2");
    const summary = within(screen.getByLabelText("Return totals"));
    expect(summary.getAllByText(formatRupees("0")).length).toBeGreaterThan(0);
    expect(isDisabled(screen.getByRole("button", { name: "Save return" }))).toBe(true); // no reason yet
  });

  it("an IGST receipt shows the IGST split and totals", () => {
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTER} />);
    type("Return quantity, line 1", "4");
    const f = figuresOf(INTER.lines[0], 4);
    const t = returnTotals([f]);
    expect(f.cgstAmount).toBe("0.00");
    expect(Number(f.igstAmount)).toBeGreaterThan(0);
    const summary = within(screen.getByLabelText("Return totals"));
    expect(summary.getByText("IGST")).toBeTruthy();
    expect(summary.queryByText("CGST")).toBeNull();
    expect(summary.getByText(formatRupees(t.igstTotal))).toBeTruthy();
    expect(summary.getByText(formatRupees(t.totalAmount))).toBeTruthy();
  });

  it("works with a line that has no creditedBefore (treated as nothing credited yet)", () => {
    const bare = { ...FREE_LINE };
    delete bare.creditedBefore;
    render(<ReturnScreen options={OPTIONS} initialReceipt={{ ...INTRA, lines: [bare] }} />);
    type("Return quantity, line 1", "5");
    const f = figuresOf(FREE_LINE, 5);
    expect(within(screen.getByLabelText("Return totals")).getByText(formatRupees(returnTotals([f]).totalAmount))).toBeTruthy();
  });
});

describe("ReturnScreen: saving", () => {
  it("Save is disabled until there is a quantity and a reason of at least 3 characters", () => {
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} />);
    expect(isDisabled(save())).toBe(true);
    type("Reason", "Damaged");
    expect(isDisabled(save())).toBe(true); // reason but no quantity
    type("Return quantity, line 1", "5");
    expect(isDisabled(save())).toBe(false);
    type("Reason", "ab");
    expect(isDisabled(save())).toBe(true);
    type("Reason", "   ");
    expect(isDisabled(save())).toBe(true);
  });

  it("Save is disabled when no receipt is chosen", () => {
    render(<ReturnScreen options={OPTIONS} />);
    expect(isDisabled(save())).toBe(true);
  });

  it("confirms first, sends the exact payload (zero lines left out) and opens the return", async () => {
    savePurchaseReturnAction.mockResolvedValue({ id: 70, returnNo: "DN0000070", totalAmount: "34.00" });
    const user = userEvent.setup();
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} canPrint />);
    type("Return quantity, line 1", "5");
    type("Return quantity, line 2", "0");
    type("Reason", "  Damaged in transit ");
    type("Supplier credit note no.", "CN-9");
    await user.click(save());
    const dialog = await screen.findByRole("alertdialog");
    expect(savePurchaseReturnAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Save return" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/returns/70"));
    expect(savePurchaseReturnAction).toHaveBeenCalledWith({
      receiptId: 5,
      returnDate: "2026-12-13",
      supplierCreditNoteNo: "CN-9",
      reason: "Damaged in transit",
      lines: [{ receiptLineId: 11, quantity: 5 }],
      requestId: expect.any(String),
    });
    expect(notifyWithAction).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("DN0000070"), actionLabel: "Print" }));
  });

  it("after a successful save the confirm dialog closes and Save stays disabled", async () => {
    savePurchaseReturnAction.mockResolvedValue({ id: 73, returnNo: "DN0000073", totalAmount: "34.00" });
    const user = userEvent.setup();
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} canPrint />);
    type("Return quantity, line 1", "5");
    type("Reason", "Damaged in transit");
    await user.click(save());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save return" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/returns/73"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Save return" }); // the saving overlay can still be up under load
    expect(isDisabled(save())).toBe(true);
  });

  it("sends a blank credit note number as null", async () => {
    savePurchaseReturnAction.mockResolvedValue({ id: 71, returnNo: "DN0000071", totalAmount: "34.00" });
    const user = userEvent.setup();
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} />);
    type("Return quantity, line 2", "2");
    type("Reason", "Wrong item");
    await user.click(save());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save return" }));
    await waitFor(() => expect(savePurchaseReturnAction).toHaveBeenCalled());
    expect(savePurchaseReturnAction.mock.calls[0][0]).toMatchObject({ supplierCreditNoteNo: null, lines: [{ receiptLineId: 12, quantity: 2 }] });
  });

  it("shows a server refusal and a retry reuses the same request id", async () => {
    savePurchaseReturnAction.mockResolvedValueOnce(actionError(errors.validation("Ibuprofen 400, batch B2: only 1 TAB still to return (3 entered).")));
    savePurchaseReturnAction.mockResolvedValueOnce({ id: 72, returnNo: "DN0000072", totalAmount: "34.00" });
    const user = userEvent.setup();
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} />);
    type("Return quantity, line 2", "3");
    type("Reason", "Expired");
    await user.click(save());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save return" }));

    expect(await screen.findByText(/only 1 TAB still to return/)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save the return", expect.stringContaining("only 1 TAB"));
    expect(push).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Save return" }); // the saving overlay can still be up under load
    await user.click(save());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save return" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/returns/72"));
    const [first, second] = savePurchaseReturnAction.mock.calls.map((c) => c[0].requestId);
    expect(second).toBe(first);
  });

  it("disables Save offline", async () => {
    setOnline(false);
    const user = userEvent.setup();
    render(<ReturnScreen options={OPTIONS} initialReceipt={INTRA} />);
    type("Return quantity, line 1", "5");
    type("Reason", "Damaged");
    expect(isDisabled(save())).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
    await user.click(save());
    expect(savePurchaseReturnAction).not.toHaveBeenCalled();
  });
});
