// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/employment-category/actions/employment-category-actions", () => ({ createEmploymentCategoryAction: vi.fn(), updateEmploymentCategoryAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createEmploymentCategoryAction, updateEmploymentCategoryAction } = await import("@/features/employment-category/actions/employment-category-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { EmploymentCategoryForm } = await import("@/features/employment-category/components/employment-category-form");

const contract = { id: 3, campus_id: 1, name: "Contract", stage: "CONTRACT", term_months: 12, max_total_months: null, has_probation: 1, is_pf_esi_eligible: 1, is_active: 1 };
const permanent = { ...contract, id: 4, name: "Permanent", stage: "PERMANENT", term_months: null };
const post = { ...contract, id: 5, name: "Post-retirement contract", stage: "POST_RETIREMENT", term_months: 6, max_total_months: 36, has_probation: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("EmploymentCategoryForm", () => {
  it("shows shadcn FieldError messages and does not submit an empty form", async () => {
    const user = userEvent.setup();
    render(<EmploymentCategoryForm />);
    await user.click(screen.getByRole("button", { name: "Create employment category" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(createEmploymentCategoryAction).not.toHaveBeenCalled();
  });

  it("shows the term length for a contract, none for Permanent, and the total limit only for Post-retirement", () => {
    const { unmount } = render(<EmploymentCategoryForm record={contract} />);
    expect(screen.getByLabelText("Length of one term (months)").value).toBe("12");
    expect(screen.queryByLabelText("Total limit (months)")).toBeNull();
    unmount();
    const second = render(<EmploymentCategoryForm record={permanent} />);
    expect(screen.queryByLabelText("Length of one term (months)")).toBeNull();
    second.unmount();
    render(<EmploymentCategoryForm record={post} />);
    expect(screen.getByLabelText("Total limit (months)").value).toBe("36");
  });

  it("saves a Permanent category even though a term length was typed earlier (hidden field is ignored)", async () => {
    updateEmploymentCategoryAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<EmploymentCategoryForm record={{ ...permanent, term_months: 12 }} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateEmploymentCategoryAction).toHaveBeenCalledWith(4, expect.objectContaining({ stage: "PERMANENT", termMonths: null, maxTotalMonths: null })));
  });

  it("edits: Active is checked; deactivating sends isActive false and tells the user", async () => {
    updateEmploymentCategoryAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<EmploymentCategoryForm record={contract} />);
    const active = screen.getByRole("checkbox", { name: "Active" });
    expect(isChecked(active)).toBe(true);
    await user.click(active);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateEmploymentCategoryAction).toHaveBeenCalledWith(3, expect.objectContaining({ isActive: false, termMonths: 12 })));
    expect(notifySaved).toHaveBeenCalledWith(expect.objectContaining({ entity: "employment category", isEdit: true }));
    expect(push).toHaveBeenCalledWith("/settings/hrm/categories");
  });

  it("shows the server message and stays on the form when the save is refused", async () => {
    updateEmploymentCategoryAction.mockResolvedValue(actionError(errors.conflict("Employees are still in this category. Move them first.")));
    const user = userEvent.setup();
    render(<EmploymentCategoryForm record={contract} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Employees are still in this category");
    expect(push).not.toHaveBeenCalled();
  });

  it("is read only without the Edit right", () => {
    render(<EmploymentCategoryForm record={contract} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
