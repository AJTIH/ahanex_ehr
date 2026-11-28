// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("@/features/leave-balance/actions/leave-by-category-actions", () => ({ getLeaveCategoryMatrixAction: vi.fn(), saveLeaveCategoryMatrixAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { getLeaveCategoryMatrixAction, saveLeaveCategoryMatrixAction } = await import("@/features/leave-balance/actions/leave-by-category-actions");
const { notifySaved, notifyError } = await import("@/lib/notify");
const { LeaveByCategoryTable, ALLOWED_NOTE } = await import("@/features/leave-balance/components/leave-by-category-table");

const T = { CL: "2026-11-22T10:00:00.000Z", LOP: "2026-11-22T10:01:00.000Z", ML: "2026-11-22T10:02:00.000Z", CO: "2026-11-22T10:03:00.000Z" };
const rule = (patch) => ({ employmentCategoryId: 3, daysPerYear: 0, creditMode: "NONE", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: false, excludesEsi: false, note: null, ...patch });
const categories = [
  { id: 3, name: "Permanent", stage: "PERMANENT" },
  { id: 4, name: "Contract", stage: "CONTRACT" },
];
const matrix = () => ({
  category: categories[0],
  rows: [
    { leaveTypeId: 7, code: "CL", name: "Casual", isActive: true, updatedAt: T.CL, entitlement: rule({ daysPerYear: 12, creditMode: "MONTHLY", lapsesAtYearEnd: true }) },
    { leaveTypeId: 8, code: "LOP", name: "Loss of pay", isActive: true, updatedAt: T.LOP, entitlement: rule({ note: "Unpaid" }) },
    { leaveTypeId: 9, code: "ML", name: "Maternity", isActive: true, updatedAt: T.ML, entitlement: rule({ daysPerYear: 180, creditMode: "PER_OCCASION" }) },
    { leaveTypeId: 10, code: "CO", name: "Compensatory off", isActive: true, updatedAt: T.CO, entitlement: null },
  ],
});
const EMPTY = { daysPerYear: 0, creditMode: "NONE", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: false, excludesEsi: false, note: "" };
const STALE = "The entitlements were changed by someone else. Reload and try again.";

const switchOf = (code) => screen.getByRole("switch", { name: `Allowed for ${code}` });
const days = (code) => screen.getByLabelText(`Days per year for ${code}`);
const saveButton = () => screen.queryByRole("button", { name: /^Save/ });
const HELPER = "Allowed, no monthly credit";

function setup(props = {}) {
  render(<LeaveByCategoryTable categories={categories} matrix={matrix()} canManage {...props} />);
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("LeaveByCategoryTable", () => {
  it("shows the category and one row per leave type with an Allowed switch, on where the category has a rule", () => {
    setup();
    expect(screen.getByRole("combobox", { name: "Employment category" }).textContent).toContain("Permanent");
    for (const code of ["CL", "LOP", "ML", "CO"]) expect(switchOf(code)).toBeTruthy();
    expect(isChecked(switchOf("CL"))).toBe(true);
    expect(isChecked(switchOf("LOP"))).toBe(true);
    expect(isChecked(switchOf("ML"))).toBe(true);
    expect(isChecked(switchOf("CO"))).toBe(false);
    expect(days("CL").value).toBe("12");
    expect(days("ML").value).toBe("180");
    expect(screen.getByLabelText("Note for LOP").value).toBe("Unpaid");
  });

  it("enables the rule fields only while Allowed is on", async () => {
    const user = setup();
    const fields = (code) => [
      days(code),
      screen.getByLabelText(`Credit for ${code}`),
      screen.getByLabelText(`Minimum service months for ${code}`),
      screen.getByLabelText(`Maximum balance for ${code}`),
      screen.getByLabelText(`Lapses at year end for ${code}`),
      screen.getByLabelText(`Excludes ESI for ${code}`),
      screen.getByLabelText(`Note for ${code}`),
    ];
    expect(fields("CL").some(isDisabled)).toBe(false);
    expect(fields("CO").every(isDisabled)).toBe(true);
    await user.click(switchOf("CO"));
    expect(fields("CO").some(isDisabled)).toBe(false);
    await user.click(switchOf("CL"));
    expect(fields("CL").every(isDisabled)).toBe(true);
    await user.click(switchOf("CL"));
    expect(fields("CL").some(isDisabled)).toBe(false);
    expect(days("CL").value).toBe("12");
  });

  it("says 'Allowed, no monthly credit' under the credit of a NONE or PER_OCCASION rule, and not under a credited one or a type that is not allowed", async () => {
    const user = setup();
    expect(screen.getAllByText(HELPER)).toHaveLength(2); // LOP (NONE) and ML (PER_OCCASION)
    await user.click(switchOf("CO")); // allowed now, credit NONE
    expect(screen.getAllByText(HELPER)).toHaveLength(3);
    await user.click(switchOf("LOP"));
    expect(screen.getAllByText(HELPER)).toHaveLength(2);
  });

  it("saving with Allowed switched off sends an empty row (the entitlement save removes the rule), with that type's token", async () => {
    saveLeaveCategoryMatrixAction.mockResolvedValue({ saved: [{ leaveTypeId: 7, updatedAt: "2026-11-22T10:10:00.000Z" }], failed: [] });
    const user = setup();
    await user.click(switchOf("CL"));
    await user.click(saveButton());
    await waitFor(() => expect(saveLeaveCategoryMatrixAction).toHaveBeenCalledTimes(1));
    expect(saveLeaveCategoryMatrixAction).toHaveBeenCalledWith({ employmentCategoryId: 3, changes: [{ leaveTypeId: 7, expectedUpdatedAt: T.CL, row: EMPTY }] });
    await waitFor(() => expect(notifySaved).toHaveBeenCalled());
    await waitFor(() => expect(saveButton().disabled).toBe(true)); // nothing is changed any more
  });

  it("sends only the rows that changed, each with its own token", async () => {
    saveLeaveCategoryMatrixAction.mockResolvedValue({ saved: [{ leaveTypeId: 9, updatedAt: "n1" }, { leaveTypeId: 10, updatedAt: "n2" }], failed: [] });
    const user = setup();
    await user.clear(days("ML"));
    await user.type(days("ML"), "90");
    await user.click(switchOf("CO"));
    await user.clear(days("CO"));
    await user.type(days("CO"), "5");
    await user.click(saveButton());
    await waitFor(() => expect(saveLeaveCategoryMatrixAction).toHaveBeenCalledTimes(1));
    const [payload] = saveLeaveCategoryMatrixAction.mock.calls[0];
    expect(payload.employmentCategoryId).toBe(3);
    expect(payload.changes).toEqual([
      { leaveTypeId: 9, expectedUpdatedAt: T.ML, row: { ...EMPTY, daysPerYear: 90, creditMode: "PER_OCCASION" } },
      { leaveTypeId: 10, expectedUpdatedAt: T.CO, row: { ...EMPTY, daysPerYear: 5, note: ALLOWED_NOTE } }, // switching Allowed on pre-filled the note
    ]);
  });

  it("switching Allowed on for an empty row pre-fills the note, and saving sends credit NONE, 0 days and that note", async () => {
    saveLeaveCategoryMatrixAction.mockResolvedValue({ saved: [{ leaveTypeId: 10, updatedAt: "n" }], failed: [] });
    const user = setup();
    expect(ALLOWED_NOTE).toBe("Allowed - no monthly credit");
    expect(screen.getByLabelText("Note for CO").value).toBe("");
    await user.click(switchOf("CO"));
    expect(screen.getByLabelText("Note for CO").value).toBe(ALLOWED_NOTE);
    await user.click(saveButton());
    await waitFor(() => expect(saveLeaveCategoryMatrixAction).toHaveBeenCalledTimes(1));
    expect(saveLeaveCategoryMatrixAction).toHaveBeenCalledWith({
      employmentCategoryId: 3,
      changes: [{ leaveTypeId: 10, expectedUpdatedAt: T.CO, row: { ...EMPTY, creditMode: "NONE", daysPerYear: 0, note: ALLOWED_NOTE } }],
    });
  });

  it("does not overwrite a note the user already has when Allowed is switched on again", async () => {
    const user = setup();
    await user.click(switchOf("LOP")); // off: its note "Unpaid" stays in the box
    await user.click(switchOf("LOP")); // on again
    expect(screen.getByLabelText("Note for LOP").value).toBe("Unpaid");
  });

  it("does not send an allowed row whose note was cleared (nothing would be stored) and says to add a note", async () => {
    const user = setup();
    await user.click(switchOf("CO"));
    await user.clear(screen.getByLabelText("Note for CO"));
    await user.click(saveButton());
    expect(await screen.findByText(/CO: nothing is filled in.*Add a note.*to keep this leave type allowed/)).toBeTruthy();
    expect(saveLeaveCategoryMatrixAction).not.toHaveBeenCalled();
  });

  it("restores the pre-fill when Allowed is switched off and on again with the note box empty", async () => {
    const user = setup();
    await user.click(switchOf("CO"));
    await user.clear(screen.getByLabelText("Note for CO"));
    await user.click(switchOf("CO")); // off
    await user.click(switchOf("CO")); // on again, box is empty
    expect(screen.getByLabelText("Note for CO").value).toBe(ALLOWED_NOTE);
  });

  it("a stored row whose note is the pre-fill text loads as Allowed with that note", () => {
    const m = matrix();
    m.rows[3] = { ...m.rows[3], entitlement: rule({ note: ALLOWED_NOTE }) };
    setup({ matrix: m });
    expect(isChecked(switchOf("CO"))).toBe(true);
    expect(screen.getByLabelText("Note for CO").value).toBe(ALLOWED_NOTE);
    expect(saveButton().disabled).toBe(true);
  });

  it("switching a credited stored rule off and on again leaves its note empty and is no change (the pre-fill is not written onto it)", async () => {
    const user = setup();
    expect(screen.getByLabelText("Note for CL").value).toBe("");
    await user.click(switchOf("CL"));
    await user.click(switchOf("CL"));
    expect(screen.getByLabelText("Note for CL").value).toBe("");
    expect(days("CL").value).toBe("12");
    expect(saveButton().disabled).toBe(true);
  });

  it("switching a stored NONE rule that has the pre-fill note off and on restores that same note and is no change", async () => {
    const m = matrix();
    m.rows[3] = { ...m.rows[3], entitlement: rule({ note: ALLOWED_NOTE }) };
    const user = setup({ matrix: m });
    await user.click(switchOf("CO"));
    await user.click(switchOf("CO"));
    expect(screen.getByLabelText("Note for CO").value).toBe(ALLOWED_NOTE);
    expect(saveButton().disabled).toBe(true);
  });

  it("after a type is saved as not allowed, turning it on again shows blank values, not the ones that were removed", async () => {
    saveLeaveCategoryMatrixAction.mockResolvedValue({ saved: [{ leaveTypeId: 7, updatedAt: "2026-11-22T10:10:00.000Z" }], failed: [] });
    const user = setup();
    await user.click(switchOf("CL"));
    await user.click(saveButton());
    await waitFor(() => expect(notifySaved).toHaveBeenCalled());
    await waitFor(() => expect(saveButton().disabled).toBe(true));
    await user.click(switchOf("CL"));
    expect(days("CL").value).toBe("0");
    expect(screen.getByLabelText("Note for CL").value).toBe(ALLOWED_NOTE); // a row with nothing else gets the pre-fill
  });

  it("switching a row that was Allowed (with the pre-fill) back off before saving sends nothing", async () => {
    const user = setup();
    await user.click(switchOf("CO"));
    await user.click(switchOf("CO"));
    expect(saveButton().disabled).toBe(true);
  });

  it("does not send an out-of-range value and names the leave type", async () => {
    const user = setup();
    await user.clear(days("CL"));
    await user.type(days("CL"), "366.5");
    await user.click(saveButton());
    expect(await screen.findByText("CL: Enter at most 366 days.")).toBeTruthy();
    expect(saveLeaveCategoryMatrixAction).not.toHaveBeenCalled();
  });

  it("shows the stale-save message for the type and a Reload that reads the category again", async () => {
    saveLeaveCategoryMatrixAction.mockResolvedValue({ saved: [], failed: [{ leaveTypeId: 7, code: "CONFLICT", message: STALE }] });
    const fresh = matrix();
    fresh.rows[0] = { ...fresh.rows[0], updatedAt: "2026-11-22T10:20:00.000Z", entitlement: rule({ daysPerYear: 10, creditMode: "MONTHLY", lapsesAtYearEnd: true }) };
    getLeaveCategoryMatrixAction.mockResolvedValue(fresh);
    const user = setup();
    await user.clear(days("CL"));
    await user.type(days("CL"), "9");
    await user.click(saveButton());
    expect(await screen.findByText(`CL: ${STALE}`)).toBeTruthy();
    // The button stays disabled until the save transition ends: wait for it, then click.
    await waitFor(() => expect(screen.getByRole("button", { name: "Reload" }).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(getLeaveCategoryMatrixAction).toHaveBeenCalledWith(3));
    await waitFor(() => expect(days("CL").value).toBe("10"));
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    expect(screen.queryByText(`CL: ${STALE}`)).toBeNull();
    expect(saveButton().disabled).toBe(true);
  });

  it("lists the types that failed, keeps the ones that saved, and a second save sends only the failed one", async () => {
    saveLeaveCategoryMatrixAction.mockResolvedValueOnce({
      saved: [{ leaveTypeId: 9, updatedAt: "2026-11-22T10:30:00.000Z" }],
      failed: [{ leaveTypeId: 7, code: "VALIDATION_ERROR", message: "Use at most one decimal place." }],
    });
    const user = setup();
    await user.clear(days("CL"));
    await user.type(days("CL"), "9");
    await user.clear(days("ML"));
    await user.type(days("ML"), "90");
    await user.click(saveButton());
    expect(await screen.findByText("These leave types were not saved:")).toBeTruthy();
    expect(screen.getByText("CL: Use at most one decimal place.")).toBeTruthy();
    expect(screen.queryByText(/ML:/)).toBeNull();
    expect(notifyError).toHaveBeenCalled();
    expect(notifySaved).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull(); // not a stale refusal
    expect(days("CL").value).toBe("9"); // what the user typed is kept
    expect(days("ML").value).toBe("90");

    saveLeaveCategoryMatrixAction.mockResolvedValueOnce({ saved: [{ leaveTypeId: 7, updatedAt: "2026-11-22T10:31:00.000Z" }], failed: [] });
    await waitFor(() => expect(saveButton().disabled).toBe(false)); // the first save has settled
    await user.click(saveButton());
    await waitFor(() => expect(saveLeaveCategoryMatrixAction).toHaveBeenCalledTimes(2));
    const second = saveLeaveCategoryMatrixAction.mock.calls[1][0];
    expect(second.changes).toHaveLength(1);
    expect(second.changes[0]).toMatchObject({ leaveTypeId: 7, expectedUpdatedAt: T.CL, row: { daysPerYear: 9 } });
  });

  it("shows a refusal of the whole call (for example no permission) as the message", async () => {
    saveLeaveCategoryMatrixAction.mockResolvedValue({ __actionError: "You do not have permission to do this." });
    const user = setup();
    await user.click(switchOf("CL"));
    await user.click(saveButton());
    expect(await screen.findByText("You do not have permission to do this.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalled();
  });

  it("locks the category choice while there are unsaved changes, and Discard changes restores the rows", async () => {
    const user = setup();
    const category = screen.getByRole("combobox", { name: "Employment category" });
    expect(isDisabled(category)).toBe(false);
    await user.click(switchOf("CL"));
    expect(isDisabled(category)).toBe(true);
    expect(screen.getByText("Save or discard your changes before choosing another category.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(isChecked(switchOf("CL"))).toBe(true);
    expect(isDisabled(category)).toBe(false);
  });

  it("is read-only without the Edit right: nothing can be changed and there is no Save", () => {
    setup({ canManage: false });
    expect(saveButton()).toBeNull();
    for (const code of ["CL", "LOP", "ML", "CO"]) expect(isDisabled(switchOf(code))).toBe(true);
    expect(isDisabled(days("CL"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Credit for CL"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Note for LOP"))).toBe(true);
  });

  it("says so when there are no active leave types", () => {
    setup({ matrix: { category: categories[0], rows: [] } });
    expect(screen.getByText(/There are no active leave types/)).toBeTruthy();
  });
});
