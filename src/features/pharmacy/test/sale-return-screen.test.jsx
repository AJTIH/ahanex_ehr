// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled } from "../../../../test-support/dom.js";

// Under the full suite many workers share the machine: give waits more than the default 1 s and a test more than 5 s.
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 5000 });

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn(), back: vi.fn() }) }));
vi.mock("@/features/pharmacy/actions/pharmacy-actions", () => ({ savePharmacySaleReturnAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifyWithAction: vi.fn() }));

const { savePharmacySaleReturnAction } = await import("@/features/pharmacy/actions/pharmacy-actions");
const { notifyError, notifyWithAction } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { SaleReturnScreen } = await import("@/features/pharmacy/components/sale-return-screen");
const { returnLineFigures, returnTotals } = await import("@/features/pharmacy/rules/sale-return-rules");
const { formatRupees } = await import("@/features/consultation-fee/rules/format-rupees");

const NONE_BEFORE = { quantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00" };

const sale = (id, saleNo, extra = {}) => ({ id, saleNo, saleDate: "2026-12-01", partyName: "Asha Rao", uhid: "UH0001", totalAmount: "269.50", fullyReturned: false, ...extra });
const SALES = [sale(5, "PS0000005"), sale(6, "PS0000006", { partyName: "Counter customer", uhid: null, totalAmount: "50.00" }), sale(7, "PS0000007", { fullyReturned: true })];
const OPTIONS = { today: "2026-12-13", sales: SALES, pickerDays: 365, canRefund: true };

// Line 1, taxed: 10 sold, taxable 100.00, CGST 6.00, SGST 6.00 (12%).
const TAXED = {
  saleLineId: 11, lineNo: 1, itemId: 4, itemCode: "PARA500", itemName: "Paracetamol 500", batchId: 21, batchNo: "B1", expiryDate: "2030-01-31",
  sold: 10, returned: 0, returnable: 10, rate: "11.20", gstRate: "12.00", netAmount: "100.00", taxableAmount: "100.00", cgstAmount: "6.00", sgstAmount: "6.00", returnedBefore: NONE_BEFORE,
};
// Line 2, discounted: 4 sold at 50.00 (200.00) less a 50.00 discount, so taxable 150.00, 5% GST: CGST 3.75, SGST 3.75 (the discount is inside the taxable amount).
const DISCOUNTED = {
  saleLineId: 12, lineNo: 2, itemId: 5, itemCode: "IBU400", itemName: "Ibuprofen 400", batchId: 22, batchNo: "B2", expiryDate: "2030-01-31",
  sold: 4, returned: 0, returnable: 4, rate: "50.00", gstRate: "5.00", netAmount: "150.00", taxableAmount: "150.00", cgstAmount: "3.75", sgstAmount: "3.75", returnedBefore: NONE_BEFORE,
};
const asSaleLine = (l) => ({ quantity: l.sold, taxableAmount: l.taxableAmount, cgstAmount: l.cgstAmount, sgstAmount: l.sgstAmount });
const figuresOf = (l, quantity) => returnLineFigures({ saleLine: asSaleLine(l), returnedBefore: l.returnedBefore, quantity });

const SALE_HEAD = { id: 5, saleNo: "PS0000005", saleDate: "2026-12-01", partyName: "Asha Rao", uhid: "UH0001", totalAmount: "269.50", paidAmount: "269.50", refundedAmount: "0.00", status: "ACTIVE" };
const SALE = { sale: SALE_HEAD, lines: [TAXED, DISCOUNTED], money: { paid: "269.50", refunded: "0.00", returnsCredited: "0.00", refundDue: "0.00" } };
// A sale nothing was paid on: nothing is owed back, so there is no refund section.
const UNPAID = { ...SALE, sale: { ...SALE_HEAD, paidAmount: "0.00" }, money: { ...SALE.money, paid: "0.00" } };

function setOnline(value) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}

const field = (label) => screen.getByLabelText(label);
const type = (label, value) => fireEvent.change(field(label), { target: { value } });
const save = () => screen.getByRole("button", { name: "Save return" });
const confirmSave = async (user) => user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save return" }));

beforeEach(() => {
  setOnline(true);
  vi.clearAllMocks();
});

describe("SaleReturnScreen: choosing a sale", () => {
  it("lists the recent sales as links that open the desk against the sale; a fully returned sale is disabled; the desk's own sale says 'In use'", async () => {
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    await user.click(screen.getByRole("button", { name: /Recent sales/ }));
    expect((await screen.findByRole("link", { name: "Use PS0000006" })).getAttribute("href")).toBe("/pharmacy/returns/new?sale=6");
    const full = screen.getByRole("button", { name: "PS0000007 fully returned" });
    expect(isDisabled(full)).toBe(true);
    expect(full.textContent).toBe("Fully returned");
    expect(screen.queryByRole("link", { name: "Use PS0000007" })).toBeNull();
    const current = screen.getByRole("button", { name: "PS0000005 in use" }); // a disabled button, not a link
    expect(isDisabled(current)).toBe(true);
    expect(screen.queryByRole("link", { name: "Use PS0000005" })).toBeNull();
    expect(screen.getByText(/Sales of the last 12 months/)).toBeTruthy();
  });

  it("shows a sale that cannot be returned disabled with the reason visible, and it is not a link", async () => {
    const reason = "Sold before GST with a whole-sale discount: it cannot be returned here.";
    const user = userEvent.setup();
    render(<SaleReturnScreen options={{ ...OPTIONS, sales: [...SALES, sale(8, "PS0000008", { notReturnableReason: reason })] }} />);
    await user.click(screen.getByRole("button", { name: /Recent sales/ }));
    const blocked = await screen.findByRole("button", { name: "PS0000008 not returnable" });
    expect(isDisabled(blocked)).toBe(true);
    expect(screen.getByText(reason)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Use PS0000008" })).toBeNull();
    expect(screen.getByRole("link", { name: "Use PS0000006" })).toBeTruthy();
  });

  it("shows the server's refusal to open a sale as an alert", () => {
    render(<SaleReturnScreen options={OPTIONS} loadError="This sale cannot be returned." />);
    expect(screen.getByRole("alert").textContent).toBe("This sale cannot be returned.");
    expect(isDisabled(save())).toBe(true);
  });

  it("filters by sale number, patient or UHID", async () => {
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: /Recent sales/ }));
    await user.type(await screen.findByLabelText("UHID or name"), "counter");
    expect(screen.getByRole("link", { name: "Use PS0000006" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Use PS0000005" })).toBeNull();
    await user.clear(screen.getByLabelText("UHID or name"));
    await user.type(screen.getByLabelText("UHID or name"), "uh0001");
    expect(screen.getByRole("link", { name: "Use PS0000005" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Use PS0000006" })).toBeNull();
  });

  it("shows the sales as a table (sale no., date, UHID, patient, total) and filters by from / to date", async () => {
    const dated = [sale(5, "PS0000005", { saleDate: "2026-11-20" }), sale(6, "PS0000006", { saleDate: "2026-12-05", partyName: "Ravi", uhid: "UH0002" }), sale(7, "PS0000007", { saleDate: "2026-12-10", partyName: "Mini", uhid: "UH0003" })];
    const user = userEvent.setup();
    render(<SaleReturnScreen options={{ ...OPTIONS, sales: dated }} />);
    await user.click(screen.getByRole("button", { name: /Recent sales/ }));
    const dialog = await screen.findByRole("dialog");
    for (const name of ["Sale no.", "Sale date", "UHID", "Patient", "Total"]) expect(within(dialog).getByRole("columnheader", { name })).toBeTruthy();
    expect(within(dialog).getAllByRole("row")).toHaveLength(4); // header + 3 sales
    fireEvent.change(within(dialog).getByLabelText("From date"), { target: { value: "2026-12-01" } });
    expect(within(dialog).queryByText("PS0000005")).toBeNull();
    expect(within(dialog).getByText("PS0000006")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("To date"), { target: { value: "2026-12-07" } });
    expect(within(dialog).queryByText("PS0000007")).toBeNull();
    expect(within(dialog).getByText("PS0000006")).toBeTruthy();
    await user.type(within(dialog).getByLabelText("UHID or name"), "mini");
    expect(within(dialog).getByText(/match these filters/)).toBeTruthy();
  });

  it("has no explanatory subtitle, and the 'Leave a line blank' note sits on the title line", () => {
    render(<SaleReturnScreen options={OPTIONS} />);
    expect(screen.queryByText(/credit note is made/)).toBeNull();
    expect(screen.queryByText(/choose the sale the medicine was sold on/)).toBeNull();
    const note = screen.getByText("Leave a line blank to keep it.");
    expect(note.parentElement.textContent).toContain("Items to return");
  });

  it("says when the list is only a window of the latest 200 sales", async () => {
    const many = Array.from({ length: 200 }, (_, i) => sale(100 + i, `PS${String(100 + i).padStart(7, "0")}`));
    const user = userEvent.setup();
    render(<SaleReturnScreen options={{ ...OPTIONS, sales: many }} />);
    await user.click(screen.getByRole("button", { name: /Recent sales/ }));
    expect(await screen.findByText(/The latest 200 sales of the last 12 months/)).toBeTruthy();
  });

  it("shows the sale's patient and totals read-only and its lines with sold / returned / returnable", () => {
    render(<SaleReturnScreen options={OPTIONS} initialSale={{ ...SALE, lines: [{ ...TAXED, returned: 2, returnable: 8 }, DISCOUNTED] }} />);
    expect(screen.getByRole("heading", { name: "Return medicine against PS0000005" })).toBeTruthy();
    expect(screen.getByText("Asha Rao")).toBeTruthy();
    expect(screen.getByText("UH0001")).toBeTruthy();
    const first = within(screen.getByText("Paracetamol 500").closest("tr"));
    expect(first.getByText("10")).toBeTruthy();
    expect(first.getByText("2")).toBeTruthy();
    expect(first.getByText("8")).toBeTruthy();
  });

  it("with no sale chosen, Save is disabled and the lines table asks for a sale", () => {
    render(<SaleReturnScreen options={OPTIONS} />);
    expect(isDisabled(save())).toBe(true);
    expect(screen.getByText("Choose a sale to return medicine against.")).toBeTruthy();
  });

  it("a line returned in full cannot be typed into and says so", () => {
    render(<SaleReturnScreen options={OPTIONS} initialSale={{ ...SALE, lines: [{ ...TAXED, returned: 10, returnable: 0 }, DISCOUNTED] }} />);
    expect(isDisabled(field("Return quantity, line 1"))).toBe(true);
    expect(screen.getByText("Already returned in full.")).toBeTruthy();
  });
});

describe("SaleReturnScreen: quantities and live credit", () => {
  it("caps the quantity at what is returnable and keeps whole numbers only", () => {
    render(<SaleReturnScreen options={OPTIONS} initialSale={{ ...SALE, lines: [{ ...TAXED, returned: 6, returnable: 4 }, DISCOUNTED] }} />);
    type("Return quantity, line 1", "9");
    expect(field("Return quantity, line 1").value).toBe("4");
    type("Return quantity, line 1", "a3.");
    expect(field("Return quantity, line 1").value).toBe("3"); // letters and the dot are dropped
  });

  it("a taxed line: the row and the totals equal the rules (CGST and SGST only)", () => {
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    type("Return quantity, line 1", "3");
    const f = figuresOf(TAXED, 3);
    expect(f).toMatchObject({ taxableAmount: "30.00", cgstAmount: "1.80", sgstAmount: "1.80", lineTotal: "33.60" });
    const row = within(screen.getByText("Paracetamol 500").closest("tr"));
    expect(row.getByText(formatRupees(f.taxableAmount))).toBeTruthy();
    expect(row.getAllByText(formatRupees(f.cgstAmount)).length).toBe(2);
    expect(row.getByText(formatRupees(f.lineTotal))).toBeTruthy();
    const t = returnTotals([f]);
    const summary = within(screen.getByLabelText("Return totals"));
    expect(summary.getByText(formatRupees(t.taxableTotal))).toBeTruthy();
    expect(summary.getByText(formatRupees(t.totalAmount))).toBeTruthy(); // 34.00, rounded to the rupee
    expect(summary.getByText("CGST")).toBeTruthy();
    expect(summary.getByText("SGST")).toBeTruthy();
    expect(summary.queryByText("IGST")).toBeNull();
    expect(t.totalAmount).toBe("34.00");
  });

  it("a discounted line credits its discounted taxable value in proportion (odd paisa to SGST), and two lines add up like the rules", () => {
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    type("Return quantity, line 2", "1");
    const f2 = figuresOf(DISCOUNTED, 1);
    expect(f2.taxableAmount).toBe("37.50"); // 150.00 / 4, not the undiscounted 50.00
    const row = within(screen.getByText("Ibuprofen 400").closest("tr"));
    expect(row.getByText(formatRupees(f2.taxableAmount))).toBeTruthy();
    expect(row.getByText(formatRupees(f2.lineTotal))).toBeTruthy();
    type("Return quantity, line 1", "3");
    const t = returnTotals([figuresOf(TAXED, 3), f2]);
    const summary = within(screen.getByLabelText("Return totals"));
    expect(summary.getByText(formatRupees(t.taxableTotal))).toBeTruthy();
    expect(t.cgstTotal).toBe(t.sgstTotal);
    expect(summary.getAllByText(formatRupees(t.cgstTotal)).length).toBe(2); // CGST and SGST rows
    expect(summary.getByText(formatRupees(t.totalAmount))).toBeTruthy();
  });

  it("uses what earlier returns already credited (the closing return takes the line's own remainder)", () => {
    // 9 of 10 already returned with the floor-scaled credit: taxable 90.00, CGST 5.40, SGST 5.40. The last unit takes the rest: 10.00, 0.60, 0.60.
    const before = { quantity: 9, taxable: "90.00", cgst: "5.40", sgst: "5.40" };
    const line = { ...TAXED, returned: 9, returnable: 1, returnedBefore: before };
    render(<SaleReturnScreen options={OPTIONS} initialSale={{ ...SALE, lines: [line] }} />);
    type("Return quantity, line 1", "1");
    const f = figuresOf(line, 1);
    expect(f).toMatchObject({ taxableAmount: "10.00", cgstAmount: "0.60", sgstAmount: "0.60", lineTotal: "11.20" });
    expect(within(screen.getByText("Paracetamol 500").closest("tr")).getByText(formatRupees("11.20"))).toBeTruthy();
  });

  it("a rule that refuses (earlier returns that do not match the line) marks the row and blocks Save", () => {
    const line = { ...TAXED, returned: 1, returnable: 9, returnedBefore: { quantity: 1, taxable: "500.00", cgst: "0.00", sgst: "0.00" } };
    render(<SaleReturnScreen options={OPTIONS} initialSale={{ ...SALE, lines: [line] }} />);
    type("Return quantity, line 1", "2");
    type("Reason", "Wrong strength");
    expect(screen.getByRole("alert").textContent).toMatch(/Line 1:/);
    expect(field("Return quantity, line 1").getAttribute("aria-invalid")).toBe("true");
    expect(isDisabled(save())).toBe(true);
  });
});

describe("SaleReturnScreen: what blocks Save", () => {
  it("needs a quantity and a reason of at least 3 characters; a short reason shows its error", () => {
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    expect(isDisabled(save())).toBe(true);
    type("Reason", "Wrong strength");
    expect(isDisabled(save())).toBe(true); // reason but no quantity
    type("Return quantity, line 1", "2");
    expect(isDisabled(save())).toBe(false);
    type("Reason", "ab");
    expect(isDisabled(save())).toBe(true);
    expect(field("Reason").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getAllByText("Give the reason for the return.").length).toBeGreaterThan(0);
    type("Reason", "   ");
    expect(isDisabled(save())).toBe(true);
  });

  it("the return date cannot be in the future or before the sale date", () => {
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    type("Return quantity, line 1", "2");
    type("Reason", "Wrong strength");
    expect(isDisabled(save())).toBe(false);
    type("Return date", "2026-12-14");
    expect(isDisabled(save())).toBe(true);
    expect(screen.getAllByText("The return date cannot be in the future.").length).toBeGreaterThan(0);
    expect(field("Return date").getAttribute("aria-invalid")).toBe("true");
    type("Return date", "2026-11-30");
    expect(isDisabled(save())).toBe(true);
    expect(screen.getAllByText("The return date cannot be before the sale date.").length).toBeGreaterThan(0);
    type("Return date", "2026-12-01"); // the sale day itself is fine
    expect(isDisabled(save())).toBe(false);
  });

  it("disables Save offline", async () => {
    setOnline(false);
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    type("Return quantity, line 1", "2");
    type("Reason", "Wrong strength");
    expect(isDisabled(save())).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
    await user.click(save());
    expect(savePharmacySaleReturnAction).not.toHaveBeenCalled();
  });
});

describe("SaleReturnScreen: refund now", () => {
  it("is not offered without the refund right", () => {
    render(<SaleReturnScreen options={{ ...OPTIONS, canRefund: false }} initialSale={SALE} />);
    type("Return quantity, line 1", "3");
    expect(screen.queryByText("Money back")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Refund now" })).toBeNull();
  });

  it("is not offered when nothing is owed back (the sale was not paid) or nothing is chosen yet", () => {
    const { unmount } = render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    expect(screen.queryByRole("checkbox", { name: "Refund now" })).toBeNull(); // nothing chosen
    unmount();
    render(<SaleReturnScreen options={OPTIONS} initialSale={UNPAID} />);
    type("Return quantity, line 1", "3");
    expect(screen.queryByRole("checkbox", { name: "Refund now" })).toBeNull();
  });

  it("previews min(credit note value, what the sale owes) and sends mode and reference only (cash)", async () => {
    savePharmacySaleReturnAction.mockResolvedValue({ id: 70, returnNo: "CN0000070", totalAmount: "34.00", refund: { id: 1, amount: "33.60", mode: "CASH" } });
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} canPrint />);
    type("Return quantity, line 1", "3"); // exact credit 33.60, credit note value 34.00
    type("Reason", "Wrong strength");
    const box = screen.getByRole("checkbox", { name: "Refund now" });
    expect(isChecked(box)).toBe(false);
    await user.click(box);
    expect(isChecked(box)).toBe(true);
    expect(screen.getByText(/₹33\.60 goes back now/)).toBeTruthy(); // the exact credit, not the rounded 34.00
    await user.click(save());
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/₹33\.60 is refunded now by cash/);
    await user.click(within(dialog).getByRole("button", { name: "Save return" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/pharmacy/returns/70"));
    expect(savePharmacySaleReturnAction.mock.calls[0][0].refundNow).toEqual({ mode: "CASH", reference: null });
    expect(notifyWithAction).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("₹33.60 refunded") }));
  });

  it("UPI needs a transaction id before Save is allowed, then sends it", async () => {
    savePharmacySaleReturnAction.mockResolvedValue({ id: 71, returnNo: "CN0000071", totalAmount: "34.00", refund: { id: 2, amount: "33.60", mode: "UPI" } });
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    type("Return quantity, line 1", "3");
    type("Reason", "Wrong strength");
    await user.click(screen.getByRole("checkbox", { name: "Refund now" }));
    await user.click(screen.getByRole("combobox", { name: "Returned by" }));
    await user.click(await screen.findByRole("option", { name: "UPI" }));
    expect(isDisabled(save())).toBe(true);
    expect(screen.getByText("Enter the transaction or approval number for the refund.")).toBeTruthy();
    expect(field("UPI transaction id").getAttribute("aria-invalid")).toBe("true");
    type("UPI transaction id", " 4455667788 ");
    expect(isDisabled(save())).toBe(false);
    await user.click(save());
    await confirmSave(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/pharmacy/returns/71"));
    expect(savePharmacySaleReturnAction.mock.calls[0][0].refundNow).toEqual({ mode: "UPI", reference: "4455667788" });
  });

  it("a reference typed for UPI is not sent after switching back to cash", async () => {
    savePharmacySaleReturnAction.mockResolvedValue({ id: 72, returnNo: "CN0000072", totalAmount: "34.00", refund: { id: 3, amount: "33.60", mode: "CASH" } });
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    type("Return quantity, line 1", "3");
    type("Reason", "Wrong strength");
    await user.click(screen.getByRole("checkbox", { name: "Refund now" }));
    await user.click(screen.getByRole("combobox", { name: "Returned by" }));
    await user.click(await screen.findByRole("option", { name: "UPI" }));
    type("UPI transaction id", "4455667788");
    await user.click(screen.getByRole("combobox", { name: "Returned by" }));
    await user.click(await screen.findByRole("option", { name: "Cash" }));
    await user.click(save());
    await confirmSave(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/pharmacy/returns/72"));
    expect(savePharmacySaleReturnAction.mock.calls[0][0].refundNow).toEqual({ mode: "CASH", reference: null });
  });

  it("a SECOND return counts the credit of the first one when it works out what goes back now", async () => {
    // Hand-walked. Sale 269.50, paid 200.00, nothing refunded. An earlier return took 4 of the 10 units of line 1: exact credit 44.80 (taxable 40.00 + CGST 2.40 + SGST 2.40).
    // Before this return the sale owes back max(0, 200.00 - (269.50 - 44.80) - 0) = 0 (the 24.70 unpaid part absorbs it).
    // This return: 3 of the 6 left = taxable 30.00 + CGST 1.80 + SGST 1.80 = exact credit 33.60 (credit note value 34.00).
    // After it: credited 44.80 + 33.60 = 78.40, so the sale owes back 200.00 - (269.50 - 78.40) = 8.90, and refund now = min(34.00, 8.90) = 8.90.
    // (Without the first return's credit it would be 200.00 - (269.50 - 33.60) < 0: nothing, and no Refund now box.)
    const before = { quantity: 4, taxable: "40.00", cgst: "2.40", sgst: "2.40" };
    const second = { ...TAXED, sold: 10, returned: 4, returnable: 6, returnedBefore: before };
    expect(figuresOf(second, 3).lineTotal).toBe("33.60");
    const head = { ...SALE_HEAD, paidAmount: "200.00" };
    const secondReturn = { sale: head, lines: [second], money: { paid: "200.00", refunded: "0.00", returnsCredited: "44.80", refundDue: "0.00" } };
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={secondReturn} />);
    type("Return quantity, line 1", "3");
    const box = screen.getByRole("checkbox", { name: "Refund now" });
    await user.click(box);
    expect(screen.getByText(/₹8\.90 goes back now/)).toBeTruthy();
  });

  it("when part of the credit comes off an unpaid balance, only the paid part can go back", () => {
    // 100.00 paid of 269.50: the unpaid 169.50 absorbs the first 169.50 of credit, so a 33.60 return owes nothing back.
    const partPaid = { ...SALE, sale: { ...SALE_HEAD, paidAmount: "100.00" }, money: { ...SALE.money, paid: "100.00" } };
    render(<SaleReturnScreen options={OPTIONS} initialSale={partPaid} />);
    type("Return quantity, line 1", "3");
    expect(screen.queryByRole("checkbox", { name: "Refund now" })).toBeNull();
  });

  it("an unticked box sends refundNow null", async () => {
    savePharmacySaleReturnAction.mockResolvedValue({ id: 72, returnNo: "CN0000072", totalAmount: "34.00", refund: null });
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    type("Return quantity, line 1", "3");
    type("Reason", "Wrong strength");
    await user.click(screen.getByRole("checkbox", { name: "Refund now" }));
    await user.click(screen.getByRole("checkbox", { name: "Refund now" })); // on, then off again
    await user.click(save());
    await confirmSave(user);
    await waitFor(() => expect(savePharmacySaleReturnAction).toHaveBeenCalled());
    expect(savePharmacySaleReturnAction.mock.calls[0][0].refundNow).toBeNull();
  });
});

describe("SaleReturnScreen: saving", () => {
  it("confirms first, sends exactly the schema's payload (zero lines left out) and opens the return", async () => {
    savePharmacySaleReturnAction.mockResolvedValue({ id: 70, returnNo: "CN0000070", totalAmount: "34.00", refund: null });
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} canPrint />);
    type("Return quantity, line 1", "3");
    type("Return quantity, line 2", "0");
    type("Reason", "  Wrong strength ");
    await user.click(save());
    const dialog = await screen.findByRole("alertdialog");
    expect(savePharmacySaleReturnAction).not.toHaveBeenCalled();
    expect(dialog.textContent).toMatch(/credit note value ₹34\.00/);
    await user.click(within(dialog).getByRole("button", { name: "Save return" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/pharmacy/returns/70"));
    expect(savePharmacySaleReturnAction).toHaveBeenCalledWith({
      saleId: 5,
      returnDate: "2026-12-13",
      reason: "Wrong strength",
      lines: [{ saleLineId: 11, quantity: 3 }],
      refundNow: null,
      requestId: expect.any(String),
    });
    expect(notifyWithAction).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("CN0000070"), actionLabel: "Print" }));
  });

  it("after a successful save the confirm dialog closes and Save stays disabled", async () => {
    savePharmacySaleReturnAction.mockResolvedValue({ id: 73, returnNo: "CN0000073", totalAmount: "34.00", refund: null });
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} canPrint />);
    type("Return quantity, line 1", "3");
    type("Reason", "Wrong strength");
    await user.click(save());
    await confirmSave(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/pharmacy/returns/73"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Save return" }); // the saving overlay can still be up under load
    expect(isDisabled(save())).toBe(true);
    expect(savePharmacySaleReturnAction).toHaveBeenCalledTimes(1);
  });

  it("shows a server refusal and a retry reuses the same request id", async () => {
    savePharmacySaleReturnAction.mockResolvedValueOnce(actionError(errors.validation("Ibuprofen 400, batch B2: only 1 still to return (3 entered).")));
    savePharmacySaleReturnAction.mockResolvedValueOnce({ id: 74, returnNo: "CN0000074", totalAmount: "34.00", refund: null });
    const user = userEvent.setup();
    render(<SaleReturnScreen options={OPTIONS} initialSale={SALE} />);
    type("Return quantity, line 2", "3");
    type("Reason", "Expired");
    await user.click(save());
    await confirmSave(user);

    expect(await screen.findByText(/only 1 still to return/)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save the return", expect.stringContaining("only 1 still to return"));
    expect(push).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Save return" }); // the saving overlay can still be up under load
    await user.click(save());
    await confirmSave(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/pharmacy/returns/74"));
    const [first, second] = savePharmacySaleReturnAction.mock.calls.map((c) => c[0].requestId);
    expect(second).toBe(first);
  });
});
