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
vi.mock("@/features/purchase/actions/purchase-actions", () => ({ receiveGoodsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifyWithAction: vi.fn() }));

const { receiveGoodsAction } = await import("@/features/purchase/actions/purchase-actions");
const { notifyError, notifyWithAction } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { GrnScreen } = await import("@/features/purchase/components/grn-screen");
const { documentTotals, lineFigures } = await import("@/features/purchase/rules/purchase-rules");
const { formatRupees } = await import("@/features/consultation-fee/rules/format-rupees");

const OPTIONS = {
  today: "2026-12-13",
  clinicStateCode: "32",
  suppliers: [
    { id: 1, code: "SUP1", name: "Alpha Pharma", gstin: "32AAAAA0000A1Z5", stateCode: "32" },
    { id: 3, code: "SUP3", name: "Gamma Traders", gstin: null, stateCode: null },
  ],
  stores: [
    { id: 7, name: "Main store", isDefault: true },
    { id: 8, name: "Side store", isDefault: false },
  ],
  items: [{ id: 4, code: "PARA500", name: "Paracetamol 500", unit: "TAB", hsnCode: "30049099", trackExpiry: true, defaultGstRate: "12.00", preferredSupplierId: 1, lastCost: "9.50" }],
  gstRates: ["0.00", "5.00", "12.00", "18.00"],
  openOrders: [{ id: 5, poNo: "PO0000005", poDate: "2026-12-01", status: "PARTLY_RECEIVED", supplierId: 1, supplierName: "Alpha Pharma", departmentId: 7, departmentName: "Main store", outstanding: 6 }],
};

const ORDER = {
  po: { id: 5, poNo: "PO0000005", supplierId: 1, supplierName: "Alpha Pharma", supplierCode: "SUP1", supplierGstin: "32AAAAA0000A1Z5", supplierStateCode: "32", departmentId: 7, departmentName: "Main store", status: "PARTLY_RECEIVED" },
  lines: [{ id: 11, itemId: 4, itemCode: "PARA500", itemName: "Paracetamol 500", unit: "TAB", hsnCode: "30049099", orderedQuantity: 10, receivedQuantity: 4, outstanding: 6, unitCost: "10.00", discountPercent: "0.00", gstRate: "12.00" }],
};

function setOnline(value) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}

const field = (label) => screen.getByLabelText(label);
const type = (label, value) => fireEvent.change(field(label), { target: { value } });
const receive = () => screen.getByRole("button", { name: "Receive stock" });

// Fills the supplier invoice and the first row's batch, expiry and MRP so the receipt can be received.
function fillValid() {
  type("Supplier invoice no.", "INV-1");
  type("Batch number, line 1", "b1");
  type("Expiry date, line 1", "2030-01-31");
  type("MRP, line 1", "15");
}

beforeEach(() => {
  setOnline(true);
  vi.clearAllMocks();
});

describe("GrnScreen against a purchase order", () => {
  it("fills the lines with what is still to receive and caps the quantity at it", () => {
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} />);
    expect(screen.getByText("Paracetamol 500")).toBeTruthy();
    expect(screen.getByText(/Ordered 10 · received 4 · still to receive 6/)).toBeTruthy();
    expect(field("Quantity, line 1").value).toBe("6");

    type("Quantity, line 1", "9");
    expect(field("Quantity, line 1").value).toBe("6");
    type("Quantity, line 1", "3");
    expect(field("Quantity, line 1").value).toBe("3");
  });

  it("shows the supplier and the store of the order, and they cannot be changed", () => {
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} />);
    expect(isDisabled(field("Receiving store"))).toBe(true);
    expect(isDisabled(field("Supplier"))).toBe(true);
    expect(screen.getByText("Main store")).toBeTruthy();
    expect(screen.queryByText("Add item")).toBeNull();
  });

  it("free quantity does not change the line total", () => {
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} />);
    const expected = documentTotals([lineFigures({ quantity: 6, unitCost: "10.00", discountPercent: "0.00", gstRate: "12.00", supply: "INTRA" })]);
    const summary = within(screen.getByLabelText("Order totals"));
    expect(summary.getByText(formatRupees(expected.totalAmount))).toBeTruthy();

    type("Free quantity, line 1", "5");
    expect(summary.getByText(formatRupees(expected.totalAmount))).toBeTruthy();
    // free stock is also not counted against the order: the quantity cap is unchanged
    expect(field("Quantity, line 1").value).toBe("6");
  });

  it("a missing batch number shows a field error and does not submit", async () => {
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} />);
    type("Supplier invoice no.", "INV-1");
    type("Expiry date, line 1", "2030-01-31");
    type("MRP, line 1", "15");
    await user.click(receive());
    expect(await screen.findByText("Line 1: Enter the batch number.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(receiveGoodsAction).not.toHaveBeenCalled();
  });

  it("a missing expiry date of an item that expires shows a field error and does not submit", async () => {
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} />);
    type("Supplier invoice no.", "INV-1");
    type("Batch number, line 1", "b1");
    type("MRP, line 1", "15");
    await user.click(receive());
    expect(await screen.findByText("Line 1: Enter the expiry date.")).toBeTruthy();
    expect(receiveGoodsAction).not.toHaveBeenCalled();
  });

  it("refuses the same item and batch twice, even across two rows of one order line", async () => {
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} />);
    type("Quantity, line 1", "3");
    await user.click(screen.getByRole("button", { name: "Add another batch of Paracetamol 500" }));
    type("Batch number, line 1", "b1");
    type("Batch number, line 2", "B1");
    expect(screen.getByText(/The same item and batch is on the receipt twice: Paracetamol 500 batch B1/)).toBeTruthy();
  });

  it("sends the receipt with a request id, confirms first and opens the receipt", async () => {
    receiveGoodsAction.mockResolvedValue({ id: 60, receiptNo: "GR0000060", totalAmount: "67.00", poStatus: "PARTLY_RECEIVED" });
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} canPrint />);
    fillValid();
    type("Free quantity, line 1", "2");
    await user.click(receive());
    const dialog = await screen.findByRole("alertdialog");
    expect(receiveGoodsAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Receive stock" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/receipts/60"));
    expect(receiveGoodsAction).toHaveBeenCalledWith(
      expect.objectContaining({
        receiptType: "PO",
        poId: 5,
        supplierId: 1,
        departmentId: 7,
        supplierInvoiceNo: "INV-1",
        lines: [{ itemId: 4, poLineId: 11, batchNo: "b1", expiryDate: "2030-01-31", mrp: "15.00", quantity: 6, freeQuantity: 2, unitCost: "10.00", discountPercent: "0.00", gstRate: "12.00" }],
        requestId: expect.any(String),
      }),
    );
    expect(notifyWithAction).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("GR0000060"), actionLabel: "Print" }));
  });

  it("after a successful receipt the confirm dialog closes and Receive stock stays disabled", async () => {
    receiveGoodsAction.mockResolvedValue({ id: 61, receiptNo: "GR0000061", totalAmount: "67.00", poStatus: "PARTLY_RECEIVED" });
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} canPrint />);
    fillValid();
    await user.click(receive());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Receive stock" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/receipts/61"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Receive stock" }); // the saving overlay can still be up under load
    expect(isDisabled(receive())).toBe(true);
  });

  it("shows a server refusal and a retry reuses the same request id", async () => {
    receiveGoodsAction.mockResolvedValueOnce(actionError(errors.validation("Paracetamol 500: only 2 TAB still to receive on the purchase order (6 entered).")));
    receiveGoodsAction.mockResolvedValueOnce({ id: 61, receiptNo: "GR0000061", totalAmount: "67.00", poStatus: "CLOSED" });
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} />);
    fillValid();
    await user.click(receive());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Receive stock" }));

    expect(await screen.findByText(/only 2 TAB still to receive/)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't receive the stock", expect.stringContaining("only 2 TAB"));
    expect(push).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Receive stock" }); // the saving overlay can still be up under load
    await user.click(receive());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Receive stock" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/receipts/61"));
    const [first, second] = receiveGoodsAction.mock.calls.map((c) => c[0].requestId);
    expect(second).toBe(first);
  });
});

describe("GrnScreen direct receipt", () => {
  it("offers the pending orders as links that open the desk against the order", async () => {
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: /Pending purchase orders/ }));
    const use = await screen.findByRole("link", { name: "Use PO0000005" });
    expect(use.getAttribute("href")).toBe("/purchase/receipts/new?po=5");
  });

  it("adds an item as a row with its rate and GST rate filled in, and needs the supplier and invoice first", async () => {
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} />);
    await user.click(field("Item"));
    await user.click(screen.getByText("Paracetamol 500 (PARA500)"));
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(field("Rate, line 1").value).toBe("9.50");
    expect(isDisabled(receive())).toBe(true);
    expect(screen.getByText("Choose the supplier.")).toBeTruthy();
  });

  it("shows a banner and blocks receiving when the state cannot be worked out", async () => {
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} />);
    await user.click(field("Supplier"));
    await user.click(screen.getByText(/Gamma Traders/));
    await user.click(field("Item"));
    await user.click(screen.getByText("Paracetamol 500 (PARA500)"));
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getAllByText(/state cannot be worked out/).length).toBeGreaterThan(0);
    expect(isDisabled(receive())).toBe(true);
  });

  it("disables Receive stock offline", async () => {
    setOnline(false);
    const user = userEvent.setup();
    render(<GrnScreen options={OPTIONS} initialOrder={ORDER} />);
    fillValid();
    expect(isDisabled(receive())).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
    await user.click(receive());
    expect(receiveGoodsAction).not.toHaveBeenCalled();
  });
});
