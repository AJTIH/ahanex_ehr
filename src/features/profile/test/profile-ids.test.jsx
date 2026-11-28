// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/profile/actions/profile-actions", () => ({ savePersonalAction: vi.fn(), saveContactAction: vi.fn(), saveLanguagesAction: vi.fn(), saveVerificationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { SectionPersonal } = await import("@/features/profile/components/section-personal");
const { SectionContact } = await import("@/features/profile/components/section-contact");
const { SectionLanguages } = await import("@/features/profile/components/section-languages");
const { SectionVerification } = await import("@/features/profile/components/section-verification");

const masters = {
  bloodGroups: [{ id: 1, name: "A+", parentId: null }],
  religions: [{ id: 2, name: "Hindu", parentId: null }],
  nationalities: [{ id: 3, name: "Indian", parentId: null }],
  states: [{ id: 4, name: "Kerala", parentId: 3 }],
  districts: [{ id: 5, name: "Kollam", parentId: 4 }],
  localities: [{ id: 6, name: "Edanad", parentId: 5 }],
};
const personal = { dateOfBirth: null, gender: null, maritalStatus: null, spouseOrGuardian: null, bloodGroupId: null, religionId: null, nationalityId: null, noticePeriodDays: null, remarks: null, updatedAt: null };
const contact = { mobileNo: null, email: null, phone: null, permanent: null, present: null, updatedAt: null };
const verification = { required: false, status: null, remarks: null, secondLevelRequired: false, secondLevelStatus: null, secondLevelRemarks: null, updatedAt: null };

beforeEach(() => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

const openDialog = (name) => fireEvent.click(screen.getByRole("button", { name }));
const closeDialog = () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
const idsOnPage = () => [...document.body.querySelectorAll("[id]")].map((element) => element.id);
const page = (
  <>
    <SectionPersonal personId={7} data={personal} masters={masters} />
    <SectionContact personId={7} data={contact} masters={masters} />
    <SectionLanguages personId={7} data={{ languages: [{ code: "OTHER", otherName: "French", canRead: true, canWrite: false, canSpeak: false }], updatedAt: null }} />
    <SectionVerification personId={7} data={verification} />
  </>
);
const EDITORS = ["Edit personal details", "Edit contact and address", "Edit languages", "Edit verification"];

// The four sections sit on one page; their fields live in dialogs opened one at a time. A control id used twice (inside one dialog,
// or by two sections) would point a label at the wrong field, so the ids of the page and of every dialog are checked together.
describe("profile sections on one page", () => {
  it("never share a DOM id, and every label points to an existing control", () => {
    render(page);
    const pageIds = idsOnPage();
    const all = [...pageIds];
    let labels = 0;
    for (const editor of EDITORS) {
      openDialog(editor);
      const dialog = screen.getByRole("dialog");
      const dialogIds = idsOnPage().filter((id) => !pageIds.includes(id));
      all.push(...dialogIds);
      // inside this one open dialog (and the page behind it) an id appears once
      const onPageNow = idsOnPage();
      expect(onPageNow.filter((id, index) => onPageNow.indexOf(id) !== index)).toEqual([]);
      for (const label of dialog.querySelectorAll("label[for]")) {
        labels += 1;
        expect(document.body.querySelector(`[id="${label.getAttribute("for")}"]`), `label ${label.textContent}`).not.toBeNull();
      }
      closeDialog();
    }
    expect(all.length).toBeGreaterThan(20);
    expect(labels).toBeGreaterThan(15);
    const fieldIds = all.filter((id) => !id.startsWith("radix-"));
    expect(fieldIds.filter((id, index) => fieldIds.indexOf(id) !== index)).toEqual([]);
  });

  it("each remarks label is tied to the textarea of its own section", () => {
    render(page);
    openDialog("Edit personal details");
    const personalDialog = screen.getByRole("dialog");
    expect(personalDialog.querySelector("textarea").id).toBe("personal-remarks");
    expect(personalDialog.querySelector("label[for=personal-remarks]").textContent).toBe("Remarks");
    expect(personalDialog.querySelector("form").id).toBe("personal-form");
    closeDialog();

    openDialog("Edit verification");
    const verificationDialog = screen.getByRole("dialog");
    expect(verificationDialog.querySelector("label[for=verification-remarks]").textContent).toBe("Verification remarks");
    expect(verificationDialog.querySelector("#verification-remarks").closest("form").id).toBe("verification-form");
  });
});
