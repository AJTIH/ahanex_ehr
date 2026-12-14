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
vi.mock("@/features/purchase/actions/purchase-actions", () => ({ saveStockTransferAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifyWithAction: vi.fn() }));

const { saveStockTransferAction } = await import("@/features/purchase/actions/purchase-actions");
const { notifyError, notifyWithAction } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { TransferScreen } = await import("@/features/purchase/components/transfer-screen");

const STORES = [
  { id: 7, code: "MAIN", name: "Main store", organizationName: "Pharmacy" },
  { id: 8, code: "WARD", name: "Ward store", organizationName: "Pharmacy" },
  { id: 9, code: "OT", name: "OT store", organizationName: "Pharmacy" },
];
const BATCHES = [
  { batchId: 21, itemId: 4, itemCode: "PARA500", itemName: "Paracetamol 500", unit: "TAB", batchNo: "B1", expiryDate: "2030-01-31", mrp: "2.00", qtyOnHand: 12 },
  { batchId: 22, itemId: 5, itemCode: "IBU400", itemName: "Ibuprofen 400", unit: "TAB", batchNo: "B2", expiryDate: "2029-06-30", mrp: "3.00", qtyOnHand: 3 },
];
const NO_STORE = { today: "2026-12-13", stores: STORES, batches: [] };
const WITH_STORE = { today: "2026-12-13", stores: STORES, batches: BATCHES };

function setOnline(value) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}

const field = (label) => screen.getByLabelText(label);
const type = (label, value) => fireEvent.change(field(label), { target: { value } });
const save = () => screen.getByRole("button", { name: "Save transfer" });

// Adds a batch through the inline "Add stock" card: item, batch, quantity (default 1), Add to transfer.
const ITEM_LABEL = { PARA500: "Paracetamol 500 (PARA500)", IBU400: "Ibuprofen 400 (IBU400)" };
async function addBatch(user, itemName, batchNo, quantity = "1") {
  const item = BATCHES.find((b) => b.itemName === itemName);
  const batch = BATCHES.find((b) => b.itemName === itemName && b.batchNo === batchNo);
  await user.click(field("Item"));
  await user.click(await screen.findByText(ITEM_LABEL[item.itemCode]));
  if (isDisabled(field("Quantity"))) {
    await user.click(field("Batch"));
    await user.click(await screen.findByText(new RegExp(`^${batch.batchNo} · exp`)));
  }
  fireEvent.change(field("Quantity"), { target: { value: quantity } });
  await user.click(screen.getByRole("button", { name: /Add to transfer/ }));
}

async function chooseTo(user, label) {
  await user.click(field("To store"));
  await user.click(screen.getByText(label));
}

beforeEach(() => {
  setOnline(true);
  vi.clearAllMocks();
});

describe("TransferScreen: the source store", () => {
  it("choosing the source store opens the desk for it, which loads that store's batches", async () => {
    const user = userEvent.setup();
    render(<TransferScreen options={NO_STORE} />);
    expect(isDisabled(field("Item"))).toBe(true);
    await user.click(field("From store"));
    await user.click(screen.getByText("Ward store (WARD)"));
    expect(push).toHaveBeenCalledWith("/purchase/transfers/new?from=8");
  });

  it("the destination list leaves out the source store", async () => {
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    await user.click(field("To store"));
    expect(screen.getByText("Ward store (WARD)")).toBeTruthy();
    expect(screen.getByText("OT store (OT)")).toBeTruthy();
    expect(screen.queryByText("Main store (MAIN)")).toBeNull();
  });

  it("the Add stock card offers the items, then that item's batches with expiry and on hand", async () => {
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    await user.click(field("Item"));
    expect(screen.getByText("Paracetamol 500 (PARA500)")).toBeTruthy();
    expect(screen.getByText("Ibuprofen 400 (IBU400)")).toBeTruthy();
    await user.click(screen.getByText("Ibuprofen 400 (IBU400)"));
    // its only batch is chosen for the user and shown with expiry and on hand
    expect(screen.getByText(/expires 2029-06-30/)).toBeTruthy();
    expect(screen.getByText(/on hand 3 TAB/)).toBeTruthy();
  });

  it("shows the added medicine, batch and quantity under the cards", async () => {
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    await addBatch(user, "Paracetamol 500", "B1", "5");
    const table = screen.getByRole("table");
    expect(within(table).getByText("Paracetamol 500")).toBeTruthy();
    expect(within(table).getByText("B1")).toBeTruthy();
    expect(field("Quantity, line 1").value).toBe("5");
  });

  it("warns that a very long batch list may be cut off", () => {
    render(<TransferScreen options={{ ...WITH_STORE, batches: BATCHES, truncated: true }} fromDepartmentId={7} />);
    expect(screen.getByText(/may be cut off/)).toBeTruthy();
  });

  it("does not warn when the service did not cut the list, however long it is", () => {
    const many = Array.from({ length: 900 }, (_, i) => ({ ...BATCHES[0], batchId: 1000 + i, batchNo: `X${i}` }));
    render(<TransferScreen options={{ ...WITH_STORE, batches: many, truncated: false }} fromDepartmentId={7} />);
    expect(screen.queryByText(/may be cut off/)).toBeNull();
  });
});

describe("TransferScreen: lines", () => {
  it("caps the quantity at what the source store holds", async () => {
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    await addBatch(user, "Ibuprofen 400", "B2");
    type("Quantity, line 1", "8");
    expect(field("Quantity, line 1").value).toBe("3");
    type("Quantity, line 1", "2");
    expect(field("Quantity, line 1").value).toBe("2");
  });

  it("adding the same batch twice merges into one line (never above on hand)", async () => {
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    await addBatch(user, "Ibuprofen 400", "B2");
    await addBatch(user, "Ibuprofen 400", "B2");
    expect(screen.queryByLabelText("Quantity, line 2")).toBeNull();
    expect(field("Quantity, line 1").value).toBe("2");
    await addBatch(user, "Ibuprofen 400", "B2");
    expect(field("Quantity, line 1").value).toBe("3");
    // all of it is on the transfer: nothing more can be added
    await user.click(field("Item"));
    await user.click(await screen.findByText("Ibuprofen 400 (IBU400)"));
    expect(screen.getByText(/you can add up to 0/)).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: /Add to transfer/ }))).toBe(true);
  });

  it("removes a line", async () => {
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    await addBatch(user, "Paracetamol 500", "B1");
    await user.click(screen.getByRole("button", { name: "Remove line 1" }));
    expect(screen.queryByLabelText("Quantity, line 1")).toBeNull();
  });
});

describe("TransferScreen: saving", () => {
  it("Save is disabled until a destination, a line with a quantity are there", async () => {
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    expect(isDisabled(save())).toBe(true);
    expect(isDisabled(save())).toBe(true); // no destination, no line
    await chooseTo(user, "Ward store (WARD)");
    expect(isDisabled(save())).toBe(true); // no line
    await addBatch(user, "Paracetamol 500", "B1");
    expect(isDisabled(save())).toBe(false);
    type("Quantity, line 1", "");
    expect(isDisabled(save())).toBe(true);
    type("Quantity, line 1", "0");
    expect(isDisabled(save())).toBe(true);
    type("Quantity, line 1", "4");
    expect(isDisabled(save())).toBe(false);
  });

  it("the reason is optional: Save is enabled without one and the payload carries null", async () => {
    saveStockTransferAction.mockResolvedValue({ id: 42, transferNo: "ST0000042", lineCount: 1 });
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    expect(screen.getByText("Reason (optional)")).toBeTruthy();
    await chooseTo(user, "Ward store (WARD)");
    await addBatch(user, "Paracetamol 500", "B1");
    type("Reason (optional)", "   ");
    expect(isDisabled(save())).toBe(false);
    await user.click(save());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save transfer" }));
    await waitFor(() => expect(saveStockTransferAction).toHaveBeenCalled());
    expect(saveStockTransferAction.mock.calls[0][0].reason).toBeNull();
  });

  it("Save is disabled when no source store is chosen", () => {
    render(<TransferScreen options={NO_STORE} />);
    expect(isDisabled(save())).toBe(true);
  });

  it("confirms first, sends the exact payload and opens the transfer; Save stays off afterwards", async () => {
    saveStockTransferAction.mockResolvedValue({ id: 40, transferNo: "ST0000040", lineCount: 2 });
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} canPrint />);
    await chooseTo(user, "Ward store (WARD)");
    await addBatch(user, "Paracetamol 500", "B1");
    await addBatch(user, "Ibuprofen 400", "B2");
    type("Quantity, line 1", "5");
    type("Reason (optional)", "  Ward restock ");
    await user.click(save());
    const dialog = await screen.findByRole("alertdialog");
    expect(saveStockTransferAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Save transfer" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/transfers/40"));
    expect(saveStockTransferAction).toHaveBeenCalledWith({
      fromDepartmentId: 7,
      toDepartmentId: 8,
      transferDate: "2026-12-13",
      reason: "Ward restock",
      lines: [
        { batchId: 21, quantity: 5 },
        { batchId: 22, quantity: 1 },
      ],
      requestId: expect.any(String),
    });
    expect(notifyWithAction).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("ST0000040"), actionLabel: "Print" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Save transfer" }); // the saving overlay can still be up under load
    expect(isDisabled(save())).toBe(true);
  });

  it("shows a server refusal and a retry reuses the same request id", async () => {
    saveStockTransferAction.mockResolvedValueOnce(actionError(errors.validation("Ibuprofen 400, batch B2: only 1 TAB in Main store (3 entered).")));
    saveStockTransferAction.mockResolvedValueOnce({ id: 41, transferNo: "ST0000041", lineCount: 1 });
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    await chooseTo(user, "OT store (OT)");
    await addBatch(user, "Ibuprofen 400", "B2");
    type("Reason (optional)", "Restock");
    await user.click(save());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save transfer" }));

    expect(await screen.findByText(/only 1 TAB in Main store/)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save the transfer", expect.stringContaining("only 1 TAB"));
    expect(push).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Save transfer" }); // the saving overlay can still be up under load
    await user.click(save());
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save transfer" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/purchase/transfers/41"));
    const [first, second] = saveStockTransferAction.mock.calls.map((c) => c[0].requestId);
    expect(second).toBe(first);
  });

  it("disables Save offline", async () => {
    setOnline(false);
    const user = userEvent.setup();
    render(<TransferScreen options={WITH_STORE} fromDepartmentId={7} />);
    await chooseTo(user, "Ward store (WARD)");
    await addBatch(user, "Paracetamol 500", "B1");
    type("Reason (optional)", "Restock");
    expect(isDisabled(save())).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
    await user.click(save());
    expect(saveStockTransferAction).not.toHaveBeenCalled();
  });
});
