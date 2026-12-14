// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 5000 });

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }) }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifySaved: vi.fn(), notifyWithAction: vi.fn() }));
vi.mock("@/features/pharmacy/actions/pharmacy-actions", async (importOriginal) => ({ ...(await importOriginal()), createSaleAction: vi.fn(), getSaleForEditAction: vi.fn(), searchSalesAction: vi.fn() }));
vi.mock("@/features/billing/actions/bill-actions", async (importOriginal) => ({ ...(await importOriginal()), patientAddressForBillAction: vi.fn().mockResolvedValue(null) }));
vi.mock("@/features/billing/components/patient-lookup", () => ({ PatientLookup: () => null }));
vi.mock("@/features/billing/components/bills-viewer", () => ({ BillsViewer: () => null }));

const { PharmacyScreen } = await import("@/features/pharmacy/components/pharmacy-screen");

// Two batches of Paracetamol (the earlier expiry has 4, the later 20), Ibuprofen has no stock at all.
const ITEMS = [
  {
    id: 4, code: "PARA500", name: "Paracetamol 500", unit: "TAB",
    batches: [
      { id: 21, batchNo: "LATE", expiryDate: "2030-01-31", qtyOnHand: 20, mrp: "2.00", gstRate: "12", nearExpiry: false },
      { id: 22, batchNo: "EARLY", expiryDate: "2028-06-30", qtyOnHand: 4, mrp: "2.00", gstRate: "12", nearExpiry: false },
    ],
  },
  { id: 5, code: "IBU400", name: "Ibuprofen 400", unit: "TAB", batches: [] },
];
const PENDING = [
  {
    consultationId: 3, patientId: 9, visitId: 2, uhid: "UH1", patientName: "Asha", visitDate: "2026-12-10", doctorName: "Dr. Rao", visitNo: "OP1",
    lines: [
      { prescriptionId: 31, itemId: 4, medicineName: "Paracetamol 500", remaining: 6, quantity: 6 },
      { prescriptionId: 32, itemId: 5, medicineName: "Ibuprofen 400", remaining: 10, quantity: 10 },
      { prescriptionId: 33, itemId: null, medicineName: "Herbal tonic", remaining: null, quantity: null },
    ],
  },
];
const OPTIONS = { today: "2026-12-14", items: ITEMS, canDiscount: false, canTakePayments: true, pending: PENDING, canPrint: false };

beforeEach(() => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("PharmacyScreen: opening a pending prescription", () => {
  it("has no Prescriptions card", () => {
    render(<PharmacyScreen options={OPTIONS} />);
    expect(screen.queryByText("Prescriptions")).toBeNull();
  });

  it("puts every prescribed medicine on the sale, earliest expiry first, and marks the ones without stock in red", async () => {
    const user = userEvent.setup();
    render(<PharmacyScreen options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: /Pending requests/ }));
    await user.click(await screen.findByRole("button", { name: /Open/ }));

    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row");
    // Paracetamol 6 = 4 from the earlier-expiring batch + 2 from the later one
    const early = rows.find((r) => within(r).queryByText("EARLY"));
    const late = rows.find((r) => within(r).queryByText("LATE"));
    expect(within(early).getAllByRole("cell")[4].textContent).toBe("4");
    expect(within(late).getAllByRole("cell")[4].textContent).toBe("2");
    // no stock / not in the stock list: listed in red with quantity 0, not as sale lines
    const shortRows = rows.filter((r) => r.hasAttribute("data-shortage"));
    expect(shortRows).toHaveLength(2);
    expect(within(shortRows[0]).getByText("Ibuprofen 400")).toBeTruthy();
    expect(within(shortRows[0]).getByText("Out of stock")).toBeTruthy();
    expect(within(shortRows[1]).getByText("Not in the stock list")).toBeTruthy();
    expect(within(shortRows[0]).getAllByRole("cell")[3].textContent).toBe("0");
  });
});

describe("PharmacyScreen: the Add medicine batch table", () => {
  it("lists the batches of the chosen medicine with batch, qty, expiry and MRP in separate columns, and a batch row can be chosen", async () => {
    const user = userEvent.setup();
    render(<PharmacyScreen options={{ ...OPTIONS, pending: [] }} />);
    await user.click(screen.getByLabelText("Medicine"));
    await user.click(await screen.findByText("Paracetamol 500 (PARA500)"));
    const group = screen.getByRole("radiogroup", { name: "Batch" });
    expect(within(group).getByRole("columnheader", { name: "Batch" })).toBeTruthy();
    expect(within(group).getByRole("columnheader", { name: "Qty" })).toBeTruthy();
    expect(within(group).getByRole("columnheader", { name: "Expiry" })).toBeTruthy();
    expect(within(group).getByRole("columnheader", { name: "MRP" })).toBeTruthy();
    const early = within(group).getAllByRole("radio").find((r) => within(r).queryByText("EARLY"));
    expect(within(early).getAllByRole("cell").map((c) => c.textContent.trim())).toEqual(["EARLY", "4", "2028-06-30", "₹2.00"]);
    expect(within(group).getAllByRole("radio")[0].getAttribute("aria-checked")).toBe("true"); // Automatic
    await user.click(early);
    expect(early.getAttribute("aria-checked")).toBe("true");
  });
});

describe("PharmacyScreen: the amount card and the counter customer", () => {
  it("shows gross amount, CGST, SGST, total GST and then the net amount", async () => {
    const user = userEvent.setup();
    render(<PharmacyScreen options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: /Pending requests/ }));
    await user.click(await screen.findByRole("button", { name: /Open/ }));
    const card = screen.getByText("Amount and discount").closest("[data-slot=card]");
    const labels = within(card).getAllByRole("term").map((t) => t.textContent);
    expect(labels).toEqual(["Gross amount", "CGST", "SGST", "Total GST", "Net amount"]);
    // 6 tablets at 2.00 = 12.00, 12% GST = 1.44 (0.72 + 0.72), net 13.44
    const values = within(card).getAllByRole("definition").map((d) => d.textContent);
    expect(values).toEqual(["₹12.00", "+₹0.72", "+₹0.72", "+₹1.44", "₹13.44"]);
  });

  it("a counter sale asks for the customer's name, age, sex and mobile number, with the name and the mobile number required", async () => {
    const user = userEvent.setup();
    render(<PharmacyScreen options={{ ...OPTIONS, pending: [] }} />);
    await user.click(screen.getByRole("tab", { name: "Counter sale" }));
    expect(screen.getByLabelText("Customer name")).toBeTruthy();
    expect(screen.getByLabelText("Age (years)")).toBeTruthy();
    expect(screen.getByLabelText("Sex")).toBeTruthy();
    expect(screen.getByLabelText("Mobile number")).toBeTruthy();
    expect(screen.getByText("Customer name").className).toContain("after:content-");
    expect(screen.getByText("Mobile number").className).toContain("after:content-");
    expect(screen.getByText("Age (years)").className).not.toContain("after:content-");
  });
});
