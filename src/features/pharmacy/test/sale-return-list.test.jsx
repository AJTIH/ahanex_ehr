// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

const { SaleReturnList } = await import("@/features/pharmacy/components/sale-return-list");

const ROW = { id: 70, returnNo: "CN0000070", returnDate: "2026-12-10", saleId: 5, saleNo: "PS0000005", partyName: "Asha Rao", uhid: "UH0001", totalAmount: "34.00", refundedAmount: "33.60", createdByName: "Admin" };
const DATA = { rows: [ROW], total: 1, page: 1, pageSize: 25, from: "2026-11-13", to: "2026-12-13" };

describe("SaleReturnList", () => {
  it("shows a range error above the list and keeps the default dates in the inputs", () => {
    render(<SaleReturnList data={DATA} current={{}} rights={{ canAdd: true, canPrint: true }} error="Choose a range of at most 366 days." />);
    expect(screen.getByRole("alert").textContent).toContain("Choose a range of at most 366 days.");
    expect(screen.getByLabelText("From").value).toBe("2026-11-13");
  });

  it("shows the dates in force in the From and To inputs (the default last 30 days)", () => {
    render(<SaleReturnList data={DATA} current={{}} rights={{ canAdd: true, canPrint: true }} />);
    expect(screen.getByLabelText("From").value).toBe("2026-11-13");
    expect(screen.getByLabelText("To").value).toBe("2026-12-13");
  });

  it("links the credit note and the sale, and gates New and Print by the rights", () => {
    const { unmount } = render(<SaleReturnList data={DATA} current={{}} rights={{ canAdd: true, canPrint: true }} />);
    expect(screen.getByRole("link", { name: "CN0000070" }).getAttribute("href")).toBe("/pharmacy/returns/70");
    expect(screen.getByRole("link", { name: "PS0000005" }).getAttribute("href")).toBe("/pharmacy/sales/5");
    expect(screen.getByRole("link", { name: "Return medicine" }).getAttribute("href")).toBe("/pharmacy/returns/new");
    expect(screen.getByRole("link", { name: "Print CN0000070" }).getAttribute("href")).toBe("/pharmacy/returns/70/print");
    unmount();
    render(<SaleReturnList data={DATA} current={{}} rights={{ canAdd: false, canPrint: false }} />);
    expect(screen.queryByRole("link", { name: "Return medicine" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Print CN0000070" })).toBeNull();
    expect(screen.getByRole("link", { name: "View CN0000070" })).toBeTruthy();
  });

  it("Show puts the search and both dates in the query string", () => {
    render(<SaleReturnList data={DATA} current={{ q: "asha" }} rights={{ canAdd: true, canPrint: true }} />);
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(push).toHaveBeenCalledWith("/pharmacy/returns?q=asha&from=2026-12-01&to=2026-12-13");
  });

  it("says so when there are no returns", () => {
    render(<SaleReturnList data={{ ...DATA, rows: [], total: 0 }} current={{}} rights={{ canAdd: true, canPrint: true }} />);
    expect(screen.getByText(/No sale returns for these filters/)).toBeTruthy();
  });
});
