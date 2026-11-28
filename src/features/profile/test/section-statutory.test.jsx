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

const { saveStatutoryAction, revealStatutoryAction } = await import("@/features/profile/actions/sensitive-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { SectionStatutory } = await import("@/features/profile/components/section-statutory");

const CONFLICT = "This section was changed by someone else. Reload and try again.";
const DUPLICATE = "This number is already recorded for another person.";
const FIRST = "2026-05-01T10:00:00.000Z";
const SECOND = "2026-05-01T10:05:00.000Z";
const none = { present: false, last4: null };
const FIELDS = {
  pan: { present: true, last4: "234F" },
  aadhaar: none,
  passport: none,
  licence: none,
  pf: { status: true, present: false, last4: null },
  uan: none,
  esi: { status: false, ...none },
  nps: { status: false, ...none },
  lwf: { status: false, ...none },
};
const DATA = { restricted: false, updatedAt: FIRST, fields: FIELDS };

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
// The card only shows the masked numbers; the form lives in a dialog behind the pencil.
const openEditor = () => {
  const pencil = screen.queryByRole("button", { name: "Edit statutory details" });
  if (pencil) fireEvent.click(pencil);
};
const renderCard = (data = DATA, props = {}) => render(<SectionStatutory personId={7} data={data} {...props} />);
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

describe("SectionStatutory", () => {
  it("restricted: shows only the alert, no inputs, no buttons, no last four", () => {
    renderSection({ restricted: true });
    expect(screen.getByText("Restricted — ask an administrator for sensitive-data access")).toBeTruthy();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/••••|234F|Not recorded/);
  });

  it("unavailable (a missing key): shows the plain unavailable message and nothing else", () => {
    renderSection({ unavailable: true });
    expect(screen.getByText("Sensitive details are unavailable right now. Ask an administrator.")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("the card shows the stored number masked and whether each scheme applies; a field with no value says so", () => {
    renderCard();
    expect(screen.getByText("••••234F")).toBeTruthy();
    expect(screen.getAllByText("Not recorded").length).toBeGreaterThan(0);
    // PF applies, ESI / NPS / LWF do not
    expect(screen.getAllByText("Yes")).toHaveLength(1);
    expect(screen.getAllByText("No")).toHaveLength(3);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the dialog has the status switches as stored, an empty box for a number with no value and Replace / Clear for a stored one", () => {
    renderSection();
    expect(screen.getByRole("switch", { name: "PF applicable" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "ESI applicable" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByLabelText("Passport number")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
  });

  it("Cancel closes the dialog without saving and forgets what was typed", async () => {
    const user = setup();
    renderSection();
    await user.type(screen.getByLabelText("Passport number"), "a1234567");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(saveStatutoryAction).not.toHaveBeenCalled();
    openEditor();
    expect(screen.getByLabelText("Passport number").value).toBe("");
  });

  it("reveal shows the value through the action", async () => {
    revealStatutoryAction.mockResolvedValue({ value: "ABCDE1234F" });
    const user = setup();
    renderCard();
    await user.click(screen.getByRole("button", { name: "Reveal PAN" }));
    expect(await screen.findByText("ABCDE1234F")).toBeTruthy();
    expect(revealStatutoryAction).toHaveBeenCalledWith(7, "pan");
  });

  it("sends only the edited numbers, the four statuses and the token", async () => {
    saveStatutoryAction.mockResolvedValue({ updatedAt: SECOND });
    const user = setup();
    renderSection();
    await user.type(screen.getByLabelText("Passport number"), "a1234567");
    await save(user);
    await waitFor(() => expect(saveStatutoryAction).toHaveBeenCalledTimes(1));
    expect(saveStatutoryAction).toHaveBeenCalledWith(7, {
      passport: "a1234567",
      pfStatus: true,
      esiStatus: false,
      npsStatus: false,
      lwfStatus: false,
      expectedUpdatedAt: FIRST,
    });
  });

  it("a cleared number is sent as an empty string, an untouched stored one is not sent", async () => {
    saveStatutoryAction.mockResolvedValue({ updatedAt: SECOND });
    const user = setup();
    renderSection();
    // PAN is the only stored number: clearing it sends "", and the numbers nobody touched are not in the payload.
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await save(user);
    await waitFor(() => expect(saveStatutoryAction).toHaveBeenCalledTimes(1));
    const payload = saveStatutoryAction.mock.calls[0][1];
    expect(payload.pan).toBe("");
    expect("aadhaar" in payload).toBe(false);
  });

  it("a format error shows under the field and nothing is sent", async () => {
    const user = setup();
    renderSection();
    await user.type(screen.getByLabelText("UAN"), "123");
    await save(user);
    expect(await screen.findByText("Enter a valid UAN (12 digits).")).toBeTruthy();
    expect(saveStatutoryAction).not.toHaveBeenCalled();
  });

  it("shows the duplicate message from the server as it is", async () => {
    saveStatutoryAction.mockResolvedValue(actionError(errors.conflict(DUPLICATE)));
    const user = setup();
    renderSection({ ...DATA, fields: { ...FIELDS, pan: none } });
    await user.type(screen.getByLabelText("PAN"), "ABCDE1234F");
    await save(user);
    expect(await screen.findByText(DUPLICATE)).toBeTruthy();
    expect(screen.queryByText(CONFLICT)).toBeNull();
  });

  it("a stale section shows the conflict message with Reload", async () => {
    saveStatutoryAction.mockResolvedValue(actionError(errors.conflict(CONFLICT)));
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("switch", { name: "ESI applicable" }));
    await save(user);
    expect(await screen.findByText(CONFLICT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("is read only without Edit: no Edit button, no switch, no Save, Replace or Clear, but Reveal stays", () => {
    renderSection(DATA, { readOnly: true });
    expect(screen.queryByRole("button", { name: "Edit statutory details" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Reveal PAN" })).toBeTruthy();
  });
});
