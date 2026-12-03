// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/visit/actions/visit-actions", () => ({ cancelVisitAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/features/file/components/pdf-canvas-viewer", () => ({ PdfCanvasViewer: () => <div data-testid="receipt-pdf" /> }));

const { VisitRowActions } = await import("@/features/visit/components/visit-row-actions");

const visit = { id: 21, visitNo: "OP0000001", patientId: 9, status: "BOOKED", refundable: "0.00", registrationFee: "100.00" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["%PDF-1.4"]) }));
});

describe("VisitRowActions reprint", () => {
  it("reprints the receipt of the visit in the modal, even without edit or cancel rights", async () => {
    const user = userEvent.setup();
    render(<VisitRowActions visit={visit} canEditPatient={false} canCancel={false} canRefund={false} />);
    expect(screen.queryByRole("link")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reprint the receipt of visit OP0000001" }));
    const modal = await screen.findByTestId("visit-receipt");
    expect(await within(modal).findByTestId("receipt-pdf")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/visits/21/receipt", { credentials: "same-origin" });
    await user.click(within(modal).getAllByRole("button", { name: "Close" }).find((b) => b.getAttribute("data-slot") !== "dialog-close"));
    expect(screen.queryByTestId("visit-receipt")).toBeNull();
  });

  it("is offered for a cancelled visit too", () => {
    render(<VisitRowActions visit={{ ...visit, status: "CANCELLED" }} canEditPatient canCancel canRefund />);
    expect(screen.getByRole("button", { name: "Reprint the receipt of visit OP0000001" })).toBeTruthy();
  });
});
