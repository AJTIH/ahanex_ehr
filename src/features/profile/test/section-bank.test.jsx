// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/profile/actions/sensitive-actions", () => ({
  saveStatutoryAction: vi.fn(),
  saveBankAction: vi.fn(),
  revealStatutoryAction: vi.fn(),
  revealBankAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { saveBankAction, revealBankAction } = await import("@/features/profile/actions/sensitive-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { SectionBank } = await import("@/features/profile/components/section-bank");

const CONFLICT = "This section was changed by someone else. Reload and try again.";
const FIRST = "2026-05-01T10:00:00.000Z";
const SECOND = "2026-05-01T10:05:00.000Z";
const BANKS = [{ id: 1, name: "Federal Bank" }, { id: 2, name: "State Bank" }];
const FIELDS = { bankId: 1, branch: "Kollam", accountNo: { present: true, last4: "6789" }, ifsc: "FDRL0001234", salaryType: "Monthly" };
const DATA = { restricted: false, updatedAt: FIRST, fields: FIELDS };

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
// The card only shows the saved values (the account number masked); the form lives in a dialog behind the pencil.
const openEditor = () => {
  const pencil = screen.queryByRole("button", { name: "Edit bank details" });
  if (pencil) fireEvent.click(pencil);
};
const renderCard = (data = DATA, props = {}) => render(<SectionBank personId={7} data={data} banks={BANKS} {...props} />);
const renderSection = (data = DATA, props = {}) => {
  const view = renderCard(data, props);
  openEditor();
  return view;
};
const save = async (user) => user.click(await screen.findByRole("button", { name: "Save" }));

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("SectionBank", () => {
  it("restricted: shows only the alert, no inputs, no buttons, no last four", () => {
    renderSection({ restricted: true });
    expect(screen.getByText("Restricted — ask an administrator for sensitive-data access")).toBeTruthy();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/••••|6789|Kollam|Federal/);
  });

  it("unavailable (a missing key): shows the plain unavailable message and nothing else", () => {
    renderSection({ unavailable: true });
    expect(screen.getByText("Sensitive details are unavailable right now. Ask an administrator.")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("the card shows the stored values with the account number masked, and no fields", () => {
    renderCard();
    expect(screen.getByText("Federal Bank")).toBeTruthy();
    expect(screen.getByText("Kollam")).toBeTruthy();
    expect(screen.getByText("FDRL0001234")).toBeTruthy();
    expect(screen.getByText("Monthly")).toBeTruthy();
    expect(screen.getByText("••••6789")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d{10}/);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the dialog starts from the stored values", () => {
    renderSection();
    expect(screen.getByLabelText("Branch").value).toBe("Kollam");
    expect(screen.getByLabelText("IFSC").value).toBe("FDRL0001234");
    expect(screen.getByLabelText("Salary type").value).toBe("Monthly");
    expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
  });

  it("Cancel closes the dialog without saving and puts the plain fields back", async () => {
    const user = setup();
    renderSection();
    await user.clear(screen.getByLabelText("Branch"));
    await user.type(screen.getByLabelText("Branch"), "Kochi");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(saveBankAction).not.toHaveBeenCalled();
    openEditor();
    expect(screen.getByLabelText("Branch").value).toBe("Kollam");
  });

  it("reveal shows the account number through the action", async () => {
    revealBankAction.mockResolvedValue({ value: "123456789" });
    const user = setup();
    renderCard();
    await user.click(screen.getByRole("button", { name: "Reveal Account number" }));
    expect(await screen.findByText("123456789")).toBeTruthy();
    expect(revealBankAction).toHaveBeenCalledWith(7, "account_no");
  });

  it("an untouched account number is not sent; the plain fields are", async () => {
    saveBankAction.mockResolvedValue({ updatedAt: SECOND });
    const user = setup();
    renderSection();
    await user.clear(screen.getByLabelText("Branch"));
    await user.type(screen.getByLabelText("Branch"), "Kochi");
    await save(user);
    await waitFor(() => expect(saveBankAction).toHaveBeenCalledTimes(1));
    expect(saveBankAction).toHaveBeenCalledWith(7, { bankId: 1, branch: "Kochi", ifsc: "FDRL0001234", salaryType: "Monthly", expectedUpdatedAt: FIRST });
  });

  it("a replaced account number is sent, and the IFSC is upper-cased on blur", async () => {
    saveBankAction.mockResolvedValue({ updatedAt: SECOND });
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("button", { name: "Replace" }));
    await user.type(screen.getByLabelText("Account number"), "987654321");
    await user.clear(screen.getByLabelText("IFSC"));
    await user.type(screen.getByLabelText("IFSC"), "sbin0004321");
    await user.tab();
    await save(user);
    await waitFor(() => expect(saveBankAction).toHaveBeenCalledTimes(1));
    expect(saveBankAction.mock.calls[0][1]).toMatchObject({ accountNo: "987654321", ifsc: "SBIN0004321", expectedUpdatedAt: FIRST });
  });

  it("a cleared account number is sent as an empty string", async () => {
    saveBankAction.mockResolvedValue({ updatedAt: SECOND });
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await save(user);
    await waitFor(() => expect(saveBankAction).toHaveBeenCalledTimes(1));
    expect(saveBankAction.mock.calls[0][1].accountNo).toBe("");
  });

  it("a bad account number shows the format message and nothing is sent", async () => {
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("button", { name: "Replace" }));
    await user.type(screen.getByLabelText("Account number"), "12");
    await save(user);
    expect(await screen.findByText("Enter a valid account number (6 to 20 digits).")).toBeTruthy();
    expect(saveBankAction).not.toHaveBeenCalled();
  });

  it("a stale section shows the conflict message with Reload", async () => {
    saveBankAction.mockResolvedValue(actionError(errors.conflict(CONFLICT)));
    const user = setup();
    renderSection();
    await user.type(screen.getByLabelText("Branch"), " Main");
    await save(user);
    expect(await screen.findByText(CONFLICT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("is read only without Edit: no Edit button, no field, no Save, Replace or Clear, but Reveal stays", () => {
    renderSection(DATA, { readOnly: true });
    expect(screen.queryByRole("button", { name: "Edit bank details" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    expect(screen.getByText("Kollam")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reveal Account number" })).toBeTruthy();
  });
});
