// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/pay-head/actions/pay-head-actions", () => ({ createPayHeadAction: vi.fn(), updatePayHeadAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createPayHeadAction, updatePayHeadAction } = await import("@/features/pay-head/actions/pay-head-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { PayHeadForm } = await import("@/features/pay-head/components/pay-head-form");

const earnTypes = [{ id: 2, name: "Earnings", kind: "EARNING" }, { id: 3, name: "Deductions", kind: "DEDUCTION" }];
const hra = {
  id: 40, campus_id: 1, earn_type_id: 2, earn_type_name: "Earnings", kind: "EARNING", name: "HRA", nature: "FIXED",
  is_code_wage: 0, in_pf_wages: 0, in_esi_wages: 1, in_pt_base: 0, in_lwf_base: 0, in_tds_taxable: 1, in_bonus_base: 0, in_gratuity_base: 0, is_active: 1,
};
const hostel = { ...hra, id: 41, earn_type_id: 3, earn_type_name: "Deductions", kind: "DEDUCTION", name: "Hostel fee", in_esi_wages: 0, in_tds_taxable: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("PayHeadForm", () => {
  it("shows shadcn FieldError messages and does not submit an empty form", async () => {
    const user = userEvent.setup();
    render(<PayHeadForm earnTypes={earnTypes} />);
    await user.click(screen.getByRole("button", { name: "Create pay head" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(createPayHeadAction).not.toHaveBeenCalled();
  });

  it("starts an edit with the head's own treatment ticked", () => {
    render(<PayHeadForm record={hra} earnTypes={earnTypes} />);
    expect(isChecked(screen.getByRole("checkbox", { name: "ESI wages" }))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: "Taxable for TDS" }))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: "Provident Fund wages" }))).toBe(false);
  });

  it("disables the eight treatment checkboxes for a head under a Deduction earn type", () => {
    render(<PayHeadForm record={hostel} earnTypes={earnTypes} />);
    for (const name of ["Counts as wages (Code on Wages)", "Provident Fund wages", "ESI wages", "Profession Tax base", "Labour Welfare Fund base", "Taxable for TDS", "Statutory bonus base", "Gratuity base"]) {
      const box = screen.getByRole("checkbox", { name });
      expect(isDisabled(box), name).toBe(true);
      expect(isChecked(box), name).toBe(false);
    }
  });

  it("clears and disables the treatment when a Deduction earn type is chosen, and sends no flags", async () => {
    updatePayHeadAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<PayHeadForm record={hra} earnTypes={earnTypes} />);
    await user.click(screen.getByLabelText("Earn type"));
    await user.click(await screen.findByRole("option", { name: "Deductions" }));
    expect(isDisabled(screen.getByRole("checkbox", { name: "ESI wages" }))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: "ESI wages" }))).toBe(false);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updatePayHeadAction).toHaveBeenCalledWith(40, expect.objectContaining({ earnTypeId: 3, inEsiWages: false, inTdsTaxable: false, isActive: true })));
  });

  it("shows the server message and stays on the form when the save is refused", async () => {
    updatePayHeadAction.mockResolvedValue(actionError(errors.conflict("This pay head has pay lines, so it cannot move to an earn type of the other kind.")));
    const user = userEvent.setup();
    render(<PayHeadForm record={hra} earnTypes={earnTypes} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("other kind");
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving and says a connection is needed while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<PayHeadForm record={hra} earnTypes={earnTypes} />);
    expect(isDisabled(screen.getByRole("button", { name: "Save changes" }))).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("requires a connection");
  });
});
