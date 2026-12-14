// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn(), back: vi.fn() }) }));
vi.mock("@/features/purchase/actions/purchase-actions", () => ({ createReorderPurchaseOrdersAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifyWithAction: vi.fn() }));

const { createReorderPurchaseOrdersAction } = await import("@/features/purchase/actions/purchase-actions");
const { ReorderScreen, REORDER_LIST_CAP } = await import("@/features/purchase/components/reorder-screen");

const OPTIONS = {
  suppliers: [
    { id: 1, code: "SUP1", name: "Alpha Pharma" },
    { id: 2, code: "SUP2", name: "Beta Distributors" },
  ],
  stores: [{ id: 7, name: "Main store", isDefault: true }],
};

const row = (extra) => ({ itemId: 10, code: "I10", name: "Item ten", unit: "TAB", onHand: 2, openOrdered: 3, reorderLevel: 20, shortfall: 15, suggestedQuantity: 24, preferredSupplier: { id: 1, name: "Alpha Pharma" }, lastCost: "9.50", defaultGstRate: "12.00", hsnCode: null, ...extra });
const DATA = {
  store: { id: 7, name: "Main store" },
  rows: [
    row({ itemId: 10, name: "Item ten", code: "I10" }),
    row({ itemId: 11, name: "Item eleven", code: "I11", preferredSupplier: { id: 1, name: "Alpha Pharma" } }),
    row({ itemId: 12, name: "Item twelve", code: "I12", preferredSupplier: null }),
  ],
};

const create = () => screen.getByRole("button", { name: "Create purchase orders" });

beforeEach(() => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  vi.clearAllMocks();
});

describe("ReorderScreen", () => {
  it("shows the shortfall maths of a row and the editable suggested quantity", () => {
    render(<ReorderScreen options={OPTIONS} data={DATA} />);
    const r = within(screen.getByText("Item ten").closest("tr"));
    expect(r.getByText("20")).toBeTruthy(); // level
    expect(r.getByText("2")).toBeTruthy(); // on hand
    expect(r.getByText("3")).toBeTruthy(); // on order
    expect(r.getByText("15")).toBeTruthy(); // short
    expect(screen.getByLabelText("Order quantity of Item ten").value).toBe("24");
  });

  it("a ticked row without a supplier cannot be created until one is chosen", async () => {
    const user = userEvent.setup();
    render(<ReorderScreen options={OPTIONS} data={DATA} />);
    expect(isDisabled(create())).toBe(true); // nothing chosen
    await user.click(screen.getByRole("checkbox", { name: "Choose Item twelve" }));
    expect(isChecked(screen.getByRole("checkbox", { name: "Choose Item twelve" }))).toBe(true);
    expect(isDisabled(create())).toBe(true);
    expect(screen.getByText(/Item twelve: Choose a supplier\./)).toBeTruthy();

    await user.click(screen.getByLabelText("Supplier of Item twelve"));
    await user.click(screen.getByText(/Beta Distributors/));
    expect(isDisabled(create())).toBe(false);
  });

  it("blocks a row that cannot be priced (never bought, so no rate)", async () => {
    const user = userEvent.setup();
    render(<ReorderScreen options={OPTIONS} data={{ ...DATA, rows: [row({ itemId: 13, name: "New item", lastCost: null })] }} />);
    await user.click(screen.getByRole("checkbox", { name: "Choose New item" }));
    expect(screen.getByText(/has not been bought before/)).toBeTruthy();
    expect(isDisabled(create())).toBe(true);
  });

  it("sends exactly one group per supplier (rows of one supplier are merged) and lists the created drafts", async () => {
    createReorderPurchaseOrdersAction.mockResolvedValue({ orders: [{ id: 90, poNo: "PO0000090", supplierName: "Alpha Pharma", lineCount: 2 }] });
    const user = userEvent.setup();
    render(<ReorderScreen options={OPTIONS} data={DATA} />);
    await user.click(screen.getByRole("checkbox", { name: "Choose Item ten" }));
    await user.click(screen.getByRole("checkbox", { name: "Choose Item eleven" }));
    fireEvent.change(screen.getByLabelText("Order quantity of Item eleven"), { target: { value: "5" } });
    await user.click(create());

    await waitFor(() => expect(createReorderPurchaseOrdersAction).toHaveBeenCalledTimes(1));
    const sent = createReorderPurchaseOrdersAction.mock.calls[0][0];
    expect(sent.departmentId).toBe(7);
    expect(sent.groups).toEqual([{ supplierId: 1, lines: [{ itemId: 10, quantity: 24 }, { itemId: 11, quantity: 5 }] }]);
    expect(sent.requestId).toEqual(expect.any(String));

    const list = await screen.findByLabelText("Created purchase orders");
    expect(within(list).getByRole("link", { name: "PO0000090" }).getAttribute("href")).toBe("/purchase/orders/90");
    // the ordered rows are taken off the list
    expect(screen.queryByText("Item ten")).toBeNull();
  });

  it("warns when the list was cut at the repository's cap", () => {
    const many = Array.from({ length: REORDER_LIST_CAP }, (_, i) => row({ itemId: 1000 + i, name: `Bulk ${i}`, code: `B${i}` }));
    render(<ReorderScreen options={OPTIONS} data={{ ...DATA, rows: many }} />);
    expect(screen.getByText(/shows the first 500 items/)).toBeTruthy();
  });

  it("shows nothing to do when no item is below its level", () => {
    render(<ReorderScreen options={OPTIONS} data={{ ...DATA, rows: [] }} />);
    expect(screen.getByText("Nothing is below its reorder level in this store.")).toBeTruthy();
  });

  it("a row that appears after the data changes (a refresh) reads its defaults instead of failing", () => {
    const { rerender } = render(<ReorderScreen options={OPTIONS} data={DATA} />);
    rerender(<ReorderScreen options={OPTIONS} data={{ ...DATA, rows: [...DATA.rows, row({ itemId: 14, name: "Item new", code: "I14" })] }} />);
    expect(screen.getByLabelText("Order quantity of Item new").value).toBe("24");
    expect(isChecked(screen.getByRole("checkbox", { name: "Choose Item new" }))).toBe(false);
  });

  it("does not default to a preferred supplier that is no longer in use: the row shows no supplier and is blocked", async () => {
    const user = userEvent.setup();
    const inactive = row({ itemId: 15, name: "Item gone", preferredSupplier: { id: 99, name: "Retired Supplier" } });
    render(<ReorderScreen options={OPTIONS} data={{ ...DATA, rows: [inactive] }} />);
    expect(screen.getByText("No supplier yet")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Choose Item gone" }));
    expect(screen.getByText(/Item gone: Choose a supplier\./)).toBeTruthy();
    expect(isDisabled(create())).toBe(true);
  });
});
