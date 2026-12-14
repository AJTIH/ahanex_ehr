// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { CommercialDocument } = await import("@/components/common/commercial-document");

const doc = (totals = {}, extra = {}) => ({
  campusName: "Clinic",
  title: "Pharmacy sale (counter)",
  number: "PS1",
  date: "2026-12-10",
  backHref: "/pharmacy/sales",
  backLabel: "Back",
  party: [],
  lines: [{ name: "Para", quantity: 10, rate: "10.00", amount: "100.00", discount: "0.00", net: "100.00" }],
  totals: { gross: "100.00", lineDiscount: "0.00", billDiscount: "0.00", cgst: "0.00", sgst: "0.00", total: "100.00", paid: "100.00", balance: "0.00", refundDue: "0.00", ...totals },
  payments: [],
  refunds: [],
  cancelled: null,
  ...extra,
});

describe("CommercialDocument: returns and refunds on a standing sale", () => {
  it("shows Returned (credit notes), Paid, Refunded and the balance, and lists the refunds given", () => {
    render(<CommercialDocument doc={doc({ returned: "40.00", refunded: "30.00", refundDue: "10.00" }, { refunds: [{ at: "2026-12-11T05:00:00.000Z", mode: "CASH", reference: null, amount: "30.00" }] })} />);
    expect(screen.getByText("Returned (credit notes)")).toBeTruthy();
    expect(screen.getByText("−₹40.00")).toBeTruthy();
    expect(screen.getByText("Refunded")).toBeTruthy();
    expect(screen.getByText(/Refunded ₹30\.00 on .* by Cash/)).toBeTruthy();
    expect(screen.getByText("Still due: ₹10.00")).toBeTruthy();
  });

  it("a sale (or a procedure bill) without returns shows neither row, as before", () => {
    render(<CommercialDocument doc={doc({ returned: "0.00", refunded: "0.00" })} />);
    expect(screen.queryByText("Returned (credit notes)")).toBeNull();
    expect(screen.queryByText("Refunded")).toBeNull();
    expect(screen.queryByText("Refunds given")).toBeNull();
  });
});
