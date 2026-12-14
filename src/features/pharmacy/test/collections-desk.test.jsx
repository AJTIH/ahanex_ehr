// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 5000 });

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }) }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifySaved: vi.fn(), notifyWithAction: vi.fn() }));
vi.mock("@/features/pharmacy/actions/pharmacy-actions", async (importOriginal) => ({ ...(await importOriginal()), searchPharmacyCollectionsAction: vi.fn() }));

const { searchPharmacyCollectionsAction } = await import("@/features/pharmacy/actions/pharmacy-actions");
const { CollectionsDesk } = await import("@/features/pharmacy/components/collections-desk");

const row = (id, extra = {}) => ({
  id, saleNo: `PS000000${id}`, billDate: "2026-12-10", uhid: "UH0001", partyName: "Asha Rao", status: "ACTIVE", totalAmount: "100.00", paidAmount: "100.00",
  returnsCredited: "0.00", balance: "0.00", refundDue: "0.00", creditNoteNo: null, ...extra,
});
const RESULT = {
  total: 2, pageSize: 20, page: 1, toCollect: "30.00", toPayOut: "20.00",
  rows: [row(1, { paidAmount: "70.00", balance: "30.00" }), row(2, { returnsCredited: "20.00", refundDue: "20.00", creditNoteNo: "CN0000002" })],
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  searchPharmacyCollectionsAction.mockResolvedValue(RESULT);
});

describe("CollectionsDesk", () => {
  it("loads the sales with money to move and shows the totals to collect and to pay out", async () => {
    render(<CollectionsDesk from="2026-11-14" to="2026-12-14" rights={{ canPay: true, canRefund: true }} />);
    expect(await screen.findByText("PS0000001")).toBeTruthy();
    expect(searchPharmacyCollectionsAction).toHaveBeenCalledWith({ from: "2026-11-14", to: "2026-12-14", q: "", kind: "ALL", page: 1 });
    expect(screen.getByText("₹30.00", { selector: "div" })).toBeTruthy();
    expect(screen.getByText("₹20.00", { selector: "div" })).toBeTruthy();
    const second = within(screen.getByText("PS0000002").closest("tr"));
    expect(second.getByText("CN0000002")).toBeTruthy();
  });

  it("offers Collect on a sale with a balance and Pay out on a sale with money owed to the patient", async () => {
    render(<CollectionsDesk from="2026-11-14" to="2026-12-14" rights={{ canPay: true, canRefund: true }} />);
    const first = within((await screen.findByText("PS0000001")).closest("tr"));
    const second = within(screen.getByText("PS0000002").closest("tr"));
    expect(first.getByRole("button", { name: /Take payment for sale PS0000001/ }).textContent).toContain("Collect");
    expect(first.queryByRole("button", { name: /Refund for sale/ })).toBeNull();
    expect(second.getByRole("button", { name: /Refund for sale PS0000002/ }).textContent).toContain("Pay out");
    expect(second.queryByRole("button", { name: /Take payment/ })).toBeNull();
  });

  it("hides the buttons the user has no right for", async () => {
    render(<CollectionsDesk from="2026-11-14" to="2026-12-14" rights={{ canPay: false, canRefund: false }} />);
    await screen.findByText("PS0000001");
    expect(screen.queryByRole("button", { name: /Take payment/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Refund for sale/ })).toBeNull();
  });

  it("searches again with the chosen kind, dates and text", async () => {
    const user = userEvent.setup();
    render(<CollectionsDesk from="2026-11-14" to="2026-12-14" rights={{ canPay: true, canRefund: true }} />);
    await screen.findByText("PS0000001");
    await user.click(screen.getByRole("tab", { name: "To pay out" }));
    await waitFor(() => expect(searchPharmacyCollectionsAction).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "PAYOUT", page: 1 })));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "asha" } });
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-12-01" } });
    await user.click(screen.getByRole("button", { name: /^Search/ }));
    await waitFor(() => expect(searchPharmacyCollectionsAction).toHaveBeenLastCalledWith({ from: "2026-12-01", to: "2026-12-14", q: "asha", kind: "PAYOUT", page: 1 }));
  });

  it("says when nothing is waiting", async () => {
    searchPharmacyCollectionsAction.mockResolvedValue({ ...RESULT, total: 0, rows: [], toCollect: "0.00", toPayOut: "0.00" });
    render(<CollectionsDesk from="2026-11-14" to="2026-12-14" rights={{ canPay: true, canRefund: true }} />);
    expect(await screen.findByText(/Nothing to collect or pay out/)).toBeTruthy();
  });
});
