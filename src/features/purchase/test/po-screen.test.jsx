// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn(), back: vi.fn() }) }));
vi.mock("@/features/purchase/actions/purchase-actions", () => ({ savePurchaseOrderAction: vi.fn(), updatePurchaseOrderAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { savePurchaseOrderAction } = await import("@/features/purchase/actions/purchase-actions");
const { notifyError } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { PoScreen } = await import("@/features/purchase/components/po-screen");
const { documentTotals, lineFigures } = await import("@/features/purchase/rules/purchase-rules");
const { formatRupees } = await import("@/features/consultation-fee/rules/format-rupees");

const OPTIONS = {
  today: "2026-12-13",
  clinicStateCode: "32",
  suppliers: [
    { id: 1, code: "SUP1", name: "Alpha Pharma", gstin: "32AAAAA0000A1Z5", stateCode: "32" },
    { id: 2, code: "SUP2", name: "Beta Distributors", gstin: "33BBBBB0000B1Z5", stateCode: "33" },
    { id: 3, code: "SUP3", name: "Gamma Traders", gstin: null, stateCode: null },
  ],
  stores: [{ id: 7, name: "Main store", isDefault: true }],
  items: [{ id: 4, code: "PARA500", name: "Paracetamol 500", unit: "TAB", hsnCode: "30049099", defaultGstRate: "12.00", preferredSupplierId: 1, lastCost: "9.50" }],
  gstRates: ["0.00", "5.00", "12.00", "18.00"],
};

function setOnline(value) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}

async function pickSupplier(user, name) {
  await user.click(screen.getByLabelText("Supplier"));
  await user.click(screen.getByText(new RegExp(name)));
}

async function addParacetamol(user, quantity = "10") {
  await user.click(screen.getByLabelText("Item"));
  await user.click(screen.getByText("Paracetamol 500 (PARA500)"));
  const qty = screen.getByLabelText("Qty");
  await user.clear(qty);
  await user.type(qty, quantity);
  await user.click(screen.getByRole("button", { name: "Add" }));
}

const saveDraft = () => screen.getByRole("button", { name: "Save draft" });

beforeEach(() => {
  setOnline(true);
  vi.clearAllMocks();
});

describe("PoScreen", () => {
  it("adds an item and the live totals equal documentTotals of lineFigures (the server's functions)", async () => {
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" />);
    await pickSupplier(user, "Alpha");
    await addParacetamol(user, "10");

    expect(screen.getByText("Paracetamol 500")).toBeTruthy();
    const expected = documentTotals([lineFigures({ quantity: 10, unitCost: "9.50", discountPercent: "0.00", gstRate: "12.00", supply: "INTRA" })]);
    const summary = within(screen.getByLabelText("Order totals"));
    expect(summary.getByText(formatRupees(expected.totalAmount))).toBeTruthy();
    expect(summary.getByText("CGST")).toBeTruthy();
    expect(summary.queryByText("IGST")).toBeNull();
  });

  it("swaps CGST/SGST for IGST when the supplier is in another state", async () => {
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" />);
    await pickSupplier(user, "Alpha");
    await addParacetamol(user);
    expect(screen.getByRole("columnheader", { name: "CGST" })).toBeTruthy();

    await pickSupplier(user, "Beta");
    expect(screen.getByRole("columnheader", { name: "IGST" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "CGST" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "SGST" })).toBeNull();
  });

  it("direct mode offers only 'Issue purchase order'", () => {
    render(<PoScreen options={OPTIONS} mode="DIRECT" />);
    expect(screen.getByRole("button", { name: "Issue purchase order" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save and issue" })).toBeNull();
  });

  it("disables Save offline", async () => {
    setOnline(false);
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" />);
    await pickSupplier(user, "Alpha");
    await addParacetamol(user);
    expect(isDisabled(saveDraft())).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
  });

  it("disables Save while a save is pending and shows the saving overlay", async () => {
    savePurchaseOrderAction.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" />);
    await pickSupplier(user, "Alpha");
    await addParacetamol(user);
    await user.click(saveDraft());
    await waitFor(() => expect(screen.getByText(/Please wait/)).toBeTruthy());
    expect(isDisabled(screen.getByRole("button", { name: "Saving..." }))).toBe(true);
  });

  it("shows a banner and disables Save when the state cannot be worked out", async () => {
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" />);
    await pickSupplier(user, "Gamma");
    await addParacetamol(user);
    expect(screen.getAllByText(/state cannot be worked out/).length).toBeGreaterThan(0);
    expect(isDisabled(saveDraft())).toBe(true);
  });

  it("shows a server refusal inline and as a toast, and does not leave the screen", async () => {
    savePurchaseOrderAction.mockResolvedValue(actionError(errors.validation("Set the clinic state and the supplier's state first.")));
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" />);
    await pickSupplier(user, "Alpha");
    await addParacetamol(user);
    await user.click(saveDraft());

    expect(await screen.findByText("Set the clinic state and the supplier's state first.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save the purchase order", "Set the clinic state and the supplier's state first.");
    expect(push).not.toHaveBeenCalled();
  });

  it("sends the line with the item's default GST rate and a request id, then opens the order", async () => {
    savePurchaseOrderAction.mockResolvedValue({ id: 9, poNo: "PO-1", status: "DRAFT" });
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" />);
    await pickSupplier(user, "Alpha");
    await addParacetamol(user, "3");
    await user.click(saveDraft());

    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/orders/9"));
    expect(savePurchaseOrderAction).toHaveBeenCalledWith(
      expect.objectContaining({ poType: "REGULAR", intent: "DRAFT", supplierId: 1, departmentId: 7, lines: [{ itemId: 4, quantity: 3, unitCost: "9.50", discountPercent: "0.00", gstRate: "12.00" }], requestId: expect.any(String) }),
    );
  });

  it("disables Save again after the last line is removed", async () => {
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" />);
    await pickSupplier(user, "Alpha");
    await addParacetamol(user);
    expect(isDisabled(saveDraft())).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove Paracetamol 500" }));
    expect(isDisabled(saveDraft())).toBe(true);
  });

  it("hides Issue when the user may not issue (canIssue is false)", async () => {
    const user = userEvent.setup();
    render(<PoScreen options={OPTIONS} mode="REGULAR" canIssue={false} />);
    await pickSupplier(user, "Alpha");
    await addParacetamol(user);
    expect(screen.queryByRole("button", { name: "Save and issue" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeTruthy();
  });
});
