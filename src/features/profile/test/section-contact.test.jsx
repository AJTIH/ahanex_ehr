// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/profile/actions/profile-actions", () => ({ savePersonalAction: vi.fn(), saveContactAction: vi.fn(), saveLanguagesAction: vi.fn(), saveVerificationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { saveContactAction } = await import("@/features/profile/actions/profile-actions");
const { SectionContact } = await import("@/features/profile/components/section-contact");

const EMPTY = { mobileNo: null, email: null, phone: null, permanent: null, present: null, updatedAt: null };
// Short lists on purpose: a list of six or more becomes a type-to-filter field (components/ui/select.jsx).
const MASTERS = {
  states: [{ id: 1, name: "Kerala", parentId: 1 }, { id: 2, name: "Tamil Nadu", parentId: 1 }],
  districts: [{ id: 10, name: "Kollam", parentId: 1 }, { id: 11, name: "Ernakulam", parentId: 1 }, { id: 20, name: "Chennai", parentId: 2 }],
  localities: [{ id: 100, name: "Edanad", parentId: 10 }, { id: 101, name: "Aluva", parentId: 11 }],
};

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
// The card only shows the saved values; the fields live in a dialog behind the pencil.
const openEditor = () => {
  const pencil = screen.queryByRole("button", { name: "Edit contact and address" });
  if (pencil) fireEvent.click(pencil);
};
const renderSection = (data = EMPTY, props = {}) => {
  const view = render(<SectionContact personId={7} data={data} masters={MASTERS} {...props} />);
  openEditor();
  return view;
};
const group = (name) => within(screen.getByRole("group", { name }));
const permanent = () => group("Permanent address");
const present = () => group("Present address");
async function pick(user, scope, label, option) {
  await user.click(scope.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}
const optionNames = async () => (await screen.findAllByRole("option")).map((option) => option.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("SectionContact", () => {
  it("'Same as permanent' copies the permanent address into the present one and disables it", async () => {
    const user = setup();
    renderSection();
    await user.type(permanent().getByLabelText("Address line 1"), "12 MG Road");
    await user.type(permanent().getByLabelText("PIN code"), "691001");
    expect(isDisabled(present().getByLabelText("Address line 1"))).toBe(false);

    await user.click(screen.getByRole("checkbox", { name: "Same as permanent" }));
    expect(isChecked(screen.getByRole("checkbox", { name: "Same as permanent" }))).toBe(true);
    await waitFor(() => expect(present().getByLabelText("Address line 1").value).toBe("12 MG Road"));
    expect(present().getByLabelText("PIN code").value).toBe("691001");
    expect(isDisabled(present().getByLabelText("Address line 1"))).toBe(true);
    expect(isDisabled(present().getByLabelText("PIN code"))).toBe(true);
    expect(isDisabled(present().getByRole("combobox", { name: "State" }))).toBe(true);

    await user.click(screen.getByRole("checkbox", { name: "Same as permanent" }));
    expect(isDisabled(present().getByLabelText("Address line 1"))).toBe(false);
  });

  it("while ticked, a later change to the permanent address follows into the present one, and the save says so", async () => {
    saveContactAction.mockResolvedValue({ updatedAt: "2026-05-01T10:00:00.000Z" });
    const user = setup();
    renderSection();
    await user.type(permanent().getByLabelText("Address line 1"), "12 MG");
    await user.click(screen.getByRole("checkbox", { name: "Same as permanent" }));
    await user.type(permanent().getByLabelText("Address line 1"), " Road");
    await waitFor(() => expect(present().getByLabelText("Address line 1").value).toBe("12 MG Road"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saveContactAction).toHaveBeenCalledWith(
        7,
        expect.objectContaining({
          sameAsPermanent: true,
          expectedUpdatedAt: null,
          permanent: expect.objectContaining({ line1: "12 MG Road" }),
          present: expect.objectContaining({ line1: "12 MG Road" }),
        }),
      ),
    );
  });

  it("starts ticked when the stored present address is the permanent one", () => {
    const address = { line1: "5 Temple Rd", line2: null, pincode: "691001", stateId: 1, districtId: 10, localityId: 100 };
    renderSection({ ...EMPTY, permanent: address, present: { ...address } });
    expect(isChecked(screen.getByRole("checkbox", { name: "Same as permanent" }))).toBe(true);
    expect(present().getByLabelText("Address line 1").value).toBe("5 Temple Rd");
  });

  it("the card shows the saved values, and 'Same as the permanent address' for a copied present address", () => {
    const address = { line1: "5 Temple Rd", line2: null, pincode: "691001", stateId: 1, districtId: 10, localityId: 100 };
    render(<SectionContact personId={7} data={{ ...EMPTY, mobileNo: "9876543210", email: "a@b.in", permanent: address, present: { ...address } }} masters={MASTERS} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("9876543210 · a@b.in")).toBeTruthy();
    expect(screen.getByText("Permanent address: 5 Temple Rd, Edanad, Kollam, Kerala, 691001")).toBeTruthy();
    expect(screen.getByText("Present address: same as the permanent address")).toBeTruthy();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });

  it("Cancel closes the dialog without saving and puts the form back to the saved values", async () => {
    const user = setup();
    renderSection({ ...EMPTY, mobileNo: "9876543210" });
    await user.clear(screen.getByLabelText("Mobile number"));
    await user.type(screen.getByLabelText("Mobile number"), "1111111111");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(saveContactAction).not.toHaveBeenCalled();
    openEditor();
    expect(screen.getByLabelText("Mobile number").value).toBe("9876543210");
  });

  it("refuses a bad PIN code with the schema message and does not submit", async () => {
    const user = setup();
    renderSection();
    await user.type(permanent().getByLabelText("Address line 1"), "12 MG Road");
    await user.type(permanent().getByLabelText("PIN code"), "12");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(slotOf(await screen.findByText("Enter a 6-digit PIN code."))).toBe("field-error");
    expect(saveContactAction).not.toHaveBeenCalled();
  });

  it("an address with only a PIN code asks for line 1", async () => {
    const user = setup();
    renderSection();
    await user.type(permanent().getByLabelText("PIN code"), "691001");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(slotOf(await screen.findByText("Enter address line 1."))).toBe("field-error");
    expect(saveContactAction).not.toHaveBeenCalled();
  });

  it("a blank form saves with every field null (nothing to change)", async () => {
    saveContactAction.mockResolvedValue({ updatedAt: null });
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saveContactAction).toHaveBeenCalledWith(7, expect.objectContaining({ mobileNo: null, email: null, phone: null, permanent: null, present: null, sameAsPermanent: false })),
    );
  });

  it("district and locality wait for a state, and each list shows only the children of the parent chosen", async () => {
    const user = setup();
    renderSection();
    expect(isDisabled(permanent().getByRole("combobox", { name: "District" }))).toBe(true);
    expect(isDisabled(permanent().getByRole("combobox", { name: "Locality" }))).toBe(true);

    await pick(user, permanent(), "State", "Kerala");
    await user.click(permanent().getByRole("combobox", { name: "District" }));
    expect(await optionNames()).toEqual(expect.arrayContaining(["Kollam", "Ernakulam"]));
    expect(await optionNames()).not.toContain("Chennai");
    await user.click(await screen.findByRole("option", { name: "Kollam" }));

    await user.click(permanent().getByRole("combobox", { name: "Locality" }));
    expect(await optionNames()).toContain("Edanad");
    expect(await optionNames()).not.toContain("Aluva");
    await user.click(await screen.findByRole("option", { name: "Edanad" }));
    expect(permanent().getByRole("combobox", { name: "Locality" }).textContent).toContain("Edanad");
  });

  it("changing the state clears the district and the locality", async () => {
    const user = setup();
    renderSection();
    await pick(user, permanent(), "State", "Kerala");
    await pick(user, permanent(), "District", "Kollam");
    await pick(user, permanent(), "Locality", "Edanad");

    await pick(user, permanent(), "State", "Tamil Nadu");
    expect(permanent().getByRole("combobox", { name: "District" }).textContent).not.toContain("Kollam");
    expect(isDisabled(permanent().getByRole("combobox", { name: "Locality" }))).toBe(true);
    await user.click(permanent().getByRole("combobox", { name: "District" }));
    expect(await optionNames()).toContain("Chennai");
    expect(await optionNames()).not.toContain("Kollam");
  });

  it("is fully read only without the Edit right: the values only, no Edit button, no field, no Save", () => {
    renderSection({ ...EMPTY, mobileNo: "9876543210" }, { readOnly: true });
    expect(screen.queryByRole("button", { name: "Edit contact and address" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("9876543210")).toBeTruthy();
  });
});
