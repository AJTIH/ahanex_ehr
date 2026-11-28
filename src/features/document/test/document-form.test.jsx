// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/document/actions/document-actions", () => ({
  createDocumentAction: vi.fn(),
  updateDocumentAction: vi.fn(),
  searchDocumentEmployeesAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
// The uploader has its own test (document-files-uploader.test.jsx). Here it is a stand-in the test drives by hand:
// it reports ready file ids and "still uploading" exactly as the real one does, without any request.
vi.mock("@/features/document/components/document-files-uploader", () => ({
  DocumentFilesUploader: ({ onChange, onBusy, invalid }) => (
    <div data-testid="uploader" data-invalid={String(Boolean(invalid))}>
      <button type="button" onClick={() => onChange([101, 102])}>fake: two files ready</button>
      <button type="button" onClick={() => onChange([])}>fake: no files</button>
      <button type="button" onClick={() => onBusy(true)}>fake: uploading</button>
      <button type="button" onClick={() => onBusy(false)}>fake: uploads done</button>
    </div>
  ),
}));

const { createDocumentAction, updateDocumentAction, searchDocumentEmployeesAction } = await import("@/features/document/actions/document-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { DocumentForm } = await import("@/features/document/components/document-form");

// Short lists on purpose: a list of six or more becomes a type-to-filter field (components/ui/select.jsx).
const OPTIONS = {
  entities: [{ id: 2, code: "QMT", name: "Quilon Medical Trust" }, { id: 3, code: "RMT", name: "Royal Medical Trust" }],
  streams: [{ id: 3, name: "Hospital related", needsInstitution: false }, { id: 4, name: "Academic", needsInstitution: true }],
  groups: [{ id: 5, name: "Renewal documents", needsValidity: true }, { id: 6, name: "Permanent documents", needsValidity: false }],
  categories: [
    { id: 10, parentId: null, levelNo: 1, categoryNo: 3, name: "Land & Property" },
    { id: 11, parentId: null, levelNo: 1, categoryNo: 15, name: "Vehicles" },
    { id: 20, parentId: 10, levelNo: 2, categoryNo: null, name: "Title deeds" },
    { id: 21, parentId: 10, levelNo: 2, categoryNo: null, name: "Land documents" }, // has a nested category
    { id: 30, parentId: 21, levelNo: 3, categoryNo: null, name: "Land name / property address" },
    { id: 22, parentId: 11, levelNo: 2, categoryNo: null, name: "RC" },
  ],
  organizations: [{ id: 8, name: "Dental College" }, { id: 9, name: "Nursing College" }],
  buildings: [{ id: 6, name: "Administration Block" }, { id: 5, name: "Main Hospital Block" }],
  floors: [{ id: 7, buildingId: 6, name: "Ground Floor" }, { id: 4, buildingId: 5, name: "First Floor" }],
  rooms: [{ id: 70, floorId: 7, name: "Board Room" }, { id: 71, floorId: 7, name: "Accounts Office" }, { id: 40, floorId: 4, name: "Ward A" }],
};
const NOW = { date: "2026-11-19", time: "11:30" };
const ASHA = { id: 41, employeeNo: "EMP0007", name: "Asha Nair", department: "Human Resources" };
const BINU = { id: 42, employeeNo: "EMP0008", name: "Binu Das", department: "Finance & Accounts" };
const CHITRA = { id: 43, employeeNo: "EMP0009", name: "Chitra Menon", department: null };

// What documentService.get returns: a Renewal draft filed under a nested category, with an owner, a renewer and a room.
const existing = {
  id: 9, campus_id: 1, document_no: "DOC-2026-000007", title: "Fire NOC", description: "Kept in the red folder", status: "DRAFT", is_secure: 0,
  current_version_no: 1, legal_entity_id: 2, stream_id: 3, organization_id: null, group_id: 5, category_id: 30, master_id: 10, sub_id: 21,
  document_date: "2026-03-10", document_time: "09:30", valid_from: "2026-01-01", valid_to: "2026-12-31", is_archived: 0,
  custodians: { OWNER: { ...ASHA, active: true }, EXECUTION_CUSTODIAN: { ...CHITRA, active: true } },
  room: { id: 70, name: "Board Room", floorId: 7, floor: "Ground Floor", buildingId: 6, building: "Administration Block" },
  versions: [],
};
const savedUnchanged = {
  legalEntityId: 2, streamId: 3, organizationId: null, categoryId: 30, groupId: 5, title: "Fire NOC", description: "Kept in the red folder",
  documentDate: "2026-03-10", documentTime: "09:30", validFrom: "2026-01-01", validTo: "2026-12-31", isSecure: false,
  ownerEmployeeId: 41, safeEmployeeId: null, executionEmployeeId: 43, roomId: 70,
};

const LONG = 30_000; // tests that walk the whole form open many lists and wait for the picker's pause

// Radix keeps `pointer-events: none` on the body for a moment after a list closes; the check would only slow the tests.
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const select = (name) => screen.getByRole("combobox", { name });
const hasSelect = (name) => screen.queryByRole("combobox", { name }) !== null;
const field = (label) => screen.getByLabelText(label);
const radio = (name) => screen.getByRole("radio", { name });
const save = (name = "Save as draft") => screen.getByRole("button", { name });
async function pick(user, name, option) {
  await user.click(select(name));
  await user.click(await screen.findByRole("option", { name: option }));
}
const setValue = (label, value) => fireEvent.change(field(label), { target: { value } });
// Types the start of a name into a custodian field, waits for the search and takes the match.
async function choosePerson(user, label, person) {
  await user.type(field(label), person.name.slice(0, 3));
  await user.click(await screen.findByRole("button", { name: new RegExp(`^${person.name}`) }));
}
// The "Needed before you can save" list as { label: "Done" | "Missing" }.
function checklist() {
  const list = screen.getByText("Needed before you can save").parentElement.querySelector("ul");
  return Object.fromEntries([...list.querySelectorAll("li")].map((item) => [item.textContent, item.querySelector("svg").getAttribute("aria-label")]));
}
const create = () => render(<DocumentForm options={OPTIONS} now={NOW} />);
const edit = (patch = {}) => render(<DocumentForm document={{ ...existing, ...patch }} options={OPTIONS} now={{ date: existing.document_date, time: existing.document_time }} />);

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  searchDocumentEmployeesAction.mockResolvedValue([ASHA, BINU, CHITRA]);
});

describe("DocumentForm — create", () => {
  it("starts with the campus date and time, an empty classification and the files step", () => {
    create();
    expect(field("Document date").value).toBe("2026-11-19");
    expect(field("Document time").value).toBe("11:30");
    expect(field("Title").value).toBe("");
    expect(isChecked(screen.getByRole("checkbox", { name: "Secure document" }))).toBe(false);
    expect(screen.getByText("No category chosen yet.")).toBeTruthy();
    expect(screen.getByText("Choose the owner, stream and group.")).toBeTruthy();
    expect(screen.getByText("Issued when you save")).toBeTruthy();
    expect(screen.getByTestId("uploader")).toBeTruthy();
    expect(screen.getByText("The files")).toBeTruthy();
    expect(isDisabled(save())).toBe(false);
    for (const name of OPTIONS.groups.map((g) => g.name)) expect(isChecked(radio(new RegExp(name)))).toBe(false);
  });

  it("the summary lists everything that is still missing", () => {
    create();
    expect(checklist()).toEqual({
      "Trust or company, stream and group": "Missing",
      Category: "Missing",
      "Title and document date": "Missing",
      "Document owner": "Missing",
      "At least one file": "Missing",
    });
  });

  it("shows shadcn FieldError messages and does not submit an empty form", async () => {
    const user = setup();
    create();
    await user.click(save());
    expect(slotOf(await screen.findByText("Choose the trust or company."))).toBe("field-error");
    expect(slotOf(screen.getByText("Choose a stream."))).toBe("field-error");
    expect(slotOf(screen.getByText("Choose a category."))).toBe("field-error");
    expect(slotOf(screen.getByText("Choose a group."))).toBe("field-error");
    expect(slotOf(screen.getByText("Enter a title."))).toBe("field-error");
    expect(slotOf(screen.getByText("Choose the document owner."))).toBe("field-error");
    expect(slotOf(screen.getByText("Add at least one file."))).toBe("field-error");
    expect(screen.getByTestId("uploader").getAttribute("data-invalid")).toBe("true");
    expect(createDocumentAction).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  describe("institution", () => {
    it("is asked for only when the chosen stream needs it", async () => {
      const user = setup();
      create();
      expect(hasSelect("Institution")).toBe(false);
      await pick(user, "Stream", "Hospital related");
      expect(hasSelect("Institution")).toBe(false);
      await pick(user, "Stream", "Academic");
      expect(hasSelect("Institution")).toBe(true);
      expect(screen.getByText("Asked because this stream belongs to one institution.")).toBeTruthy();
      await pick(user, "Stream", "Hospital related");
      expect(hasSelect("Institution")).toBe(false);
    }, LONG);

    it("counts as missing in the summary until it is chosen, and is forgotten when the stream changes", async () => {
      const user = setup();
      create();
      await pick(user, "Trust or company", "QMT · Quilon Medical Trust");
      await pick(user, "Stream", "Academic");
      await user.click(radio(/Permanent documents/));
      expect(checklist()["Trust or company, stream and group"]).toBe("Missing");
      await pick(user, "Institution", "Dental College");
      expect(checklist()["Trust or company, stream and group"]).toBe("Done");

      // Another stream that does not need it, then back: the earlier choice is gone.
      await pick(user, "Stream", "Hospital related");
      expect(checklist()["Trust or company, stream and group"]).toBe("Done");
      await pick(user, "Stream", "Academic");
      expect(checklist()["Trust or company, stream and group"]).toBe("Missing");
    }, LONG);
  });

  describe("category", () => {
    it("the sub category waits for a master category; master categories carry the owner's code", async () => {
      const user = setup();
      create();
      expect(isDisabled(select("Choose a master category first"))).toBe(true);
      expect(hasSelect("Nested category")).toBe(false);

      await pick(user, "Trust or company", "QMT · Quilon Medical Trust");
      await user.click(select("Master category"));
      expect(await screen.findByRole("option", { name: "QMT-03 Land & Property" })).toBeTruthy();
      expect(screen.getByRole("option", { name: "QMT-15 Vehicles" })).toBeTruthy();
      expect(screen.queryByRole("option", { name: /Title deeds/ })).toBeNull(); // only level 1 here
      await user.click(screen.getByRole("option", { name: "QMT-03 Land & Property" }));

      expect(isDisabled(select("Sub category"))).toBe(false);
      await user.click(select("Sub category"));
      expect(await screen.findByRole("option", { name: "Title deeds" })).toBeTruthy();
      expect(screen.getByRole("option", { name: "Land documents" })).toBeTruthy();
      expect(screen.queryByRole("option", { name: "RC" })).toBeNull(); // belongs to Vehicles
    }, LONG);

    it("a sub category without nested categories is the category: no third list appears", async () => {
      const user = setup();
      create();
      await pick(user, "Trust or company", "QMT · Quilon Medical Trust");
      await pick(user, "Master category", "QMT-03 Land & Property");
      expect(checklist().Category).toBe("Missing"); // a master category alone is not enough
      await pick(user, "Sub category", "Title deeds");
      expect(hasSelect("Nested category")).toBe(false);
      expect(checklist().Category).toBe("Done");
      expect(screen.getByText("QMT-03")).toBeTruthy();
      expect(screen.getByText("Land & Property › Title deeds")).toBeTruthy();
      expect(screen.queryByText("No category chosen yet.")).toBeNull();
    }, LONG);

    it("a sub category with nested categories shows the third list, and the category is missing until one is chosen", async () => {
      const user = setup();
      create();
      await pick(user, "Master category", "-03 Land & Property"); // no owner chosen yet: the code has no prefix
      await pick(user, "Sub category", "Land documents");
      expect(hasSelect("Nested category")).toBe(true);
      expect(checklist().Category).toBe("Missing");
      await pick(user, "Nested category", "Land name / property address");
      expect(checklist().Category).toBe("Done");
      expect(screen.getByText("Land & Property › Land documents › Land name / property address")).toBeTruthy();

      // Back to a sub category without nested ones: the third list goes away and the sub category is the category.
      await pick(user, "Sub category", "Title deeds");
      expect(hasSelect("Nested category")).toBe(false);
      expect(checklist().Category).toBe("Done");
    }, LONG);

    it("choosing another master category clears the sub category and the category", async () => {
      const user = setup();
      create();
      await pick(user, "Master category", "-03 Land & Property");
      await pick(user, "Sub category", "Land documents");
      await pick(user, "Nested category", "Land name / property address");
      await pick(user, "Master category", "-15 Vehicles");
      expect(checklist().Category).toBe("Missing");
      expect(hasSelect("Nested category")).toBe(false);
      await user.click(select("Sub category"));
      expect(await screen.findByRole("option", { name: "RC" })).toBeTruthy();
      expect(screen.queryByRole("option", { name: "Title deeds" })).toBeNull();
    }, LONG);
  });

  describe("group, validity dates and the execution custodian", () => {
    it("validity dates are shown only for a group that needs validity", async () => {
      const user = setup();
      create();
      expect(screen.queryByLabelText("Valid from")).toBeNull();
      expect(screen.queryByLabelText("Valid to")).toBeNull();
      await user.click(radio(/Permanent documents/));
      expect(screen.queryByLabelText("Valid from")).toBeNull();
      await user.click(radio(/Renewal documents/));
      expect(isChecked(radio(/Renewal documents/))).toBe(true);
      expect(field("Valid from").type).toBe("date");
      expect(field("Valid to").type).toBe("date");
      await user.click(radio(/Permanent documents/));
      expect(screen.queryByLabelText("Valid from")).toBeNull();
      expect(screen.queryByLabelText("Valid to")).toBeNull();
    });

    it("each group says what it asks for", () => {
      create();
      expect(radio(/Renewal documents/).closest("label").textContent).toContain("Needs validity dates and someone to renew it");
      expect(radio(/Permanent documents/).closest("label").textContent).toContain("No validity dates");
    });

    it("the execution custodian is required, and listed in the summary, only for a group that needs validity", async () => {
      const user = setup();
      create();
      const label = () => screen.getByText("Execution custodian", { selector: "label" });
      expect(label().className).not.toContain("after:content-");
      expect(screen.getByText("Who renews it. Optional for this group.")).toBeTruthy();
      expect(checklist()).not.toHaveProperty("Execution custodian");
      // The owner is always required.
      expect(screen.getByText("Document owner", { selector: "label" }).className).toContain("after:content-");
      expect(screen.getByText("Safe custodian", { selector: "label" }).className).not.toContain("after:content-");

      await user.click(radio(/Renewal documents/));
      expect(label().className).toContain("after:content-");
      expect(screen.getByText("Who renews it when it expires.")).toBeTruthy();
      expect(checklist()["Execution custodian"]).toBe("Missing");

      await choosePerson(user, "Execution custodian", BINU);
      expect(checklist()["Execution custodian"]).toBe("Done");

      await user.click(radio(/Permanent documents/));
      expect(label().className).not.toContain("after:content-");
      expect(checklist()).not.toHaveProperty("Execution custodian");
    }, LONG);

    it("with a validity group the summary asks for the dates too, and ticks the line only when both are in", async () => {
      const user = setup();
      create();
      await user.type(field("Title"), "Fire NOC");
      expect(checklist()["Title and document date"]).toBe("Done");
      await user.click(radio(/Renewal documents/));
      expect(checklist()).not.toHaveProperty("Title and document date");
      expect(checklist()["Title, document date and validity dates"]).toBe("Missing");
      setValue("Valid from", "2026-01-01");
      expect(checklist()["Title, document date and validity dates"]).toBe("Missing");
      setValue("Valid to", "2026-12-31");
      expect(checklist()["Title, document date and validity dates"]).toBe("Done");
      // A title of spaces, or no document time, is missing again.
      await user.clear(field("Title"));
      await user.type(field("Title"), "   ");
      expect(checklist()["Title, document date and validity dates"]).toBe("Missing");
    });
  });

  describe("custodians", () => {
    it("the owner is found by typing, shown with number and department, and can be cleared", async () => {
      const user = setup();
      create();
      await choosePerson(user, "Document owner", ASHA);
      expect(searchDocumentEmployeesAction).toHaveBeenCalledWith("Ash");
      expect(screen.getByText("Asha Nair")).toBeTruthy();
      expect(screen.getByText("EMP0007 · Human Resources")).toBeTruthy();
      expect(checklist()["Document owner"]).toBe("Done");

      await user.click(screen.getByRole("button", { name: "Clear Asha Nair" }));
      expect(checklist()["Document owner"]).toBe("Missing");
      expect(field("Document owner").value).toBe("");
    }, LONG);
  });

  describe("files", () => {
    it("the summary ticks the files once the uploader reports some, and unticks while one is still uploading", async () => {
      const user = setup();
      create();
      await user.click(screen.getByRole("button", { name: "fake: two files ready" }));
      expect(checklist()["At least one file"]).toBe("Done");
      await user.click(screen.getByRole("button", { name: "fake: uploading" }));
      expect(checklist()["At least one file"]).toBe("Missing");
      await user.click(screen.getByRole("button", { name: "fake: uploads done" }));
      expect(checklist()["At least one file"]).toBe("Done");
      await user.click(screen.getByRole("button", { name: "fake: no files" }));
      expect(checklist()["At least one file"]).toBe("Missing");
    });

    it("Save is held while a file is still uploading, and says so", async () => {
      const user = setup();
      create();
      await user.click(screen.getByRole("button", { name: "fake: uploading" }));
      const button = save("Waiting for the files...");
      expect(isDisabled(button)).toBe(true);
      expect(screen.queryByRole("button", { name: "Save as draft" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "fake: uploads done" }));
      expect(isDisabled(save())).toBe(false);
    });
  });

  it("saves a permanent document: no validity dates, no execution custodian; toasts with the new number and opens the document", async () => {
    createDocumentAction.mockResolvedValue({ id: 9, documentNo: "DOC-2026-000007" });
    const user = setup();
    create();
    await pick(user, "Trust or company", "QMT · Quilon Medical Trust");
    await pick(user, "Stream", "Hospital related");
    await pick(user, "Master category", "QMT-03 Land & Property");
    await pick(user, "Sub category", "Title deeds");
    await user.click(radio(/Permanent documents/));
    await user.type(field("Title"), "  Trust deed  ");
    await choosePerson(user, "Document owner", ASHA);
    await user.click(screen.getByRole("button", { name: "fake: two files ready" }));
    expect(new Set(Object.values(checklist()))).toEqual(new Set(["Done"]));
    expect(screen.getByText("Quilon Medical Trust · Hospital related · Permanent documents")).toBeTruthy();

    await user.click(save());
    await waitFor(() => expect(push).toHaveBeenCalledWith("/doc/documents/9"));
    expect(createDocumentAction).toHaveBeenCalledTimes(1);
    expect(createDocumentAction).toHaveBeenCalledWith({
      legalEntityId: 2, streamId: 3, organizationId: null, categoryId: 20, groupId: 6, title: "Trust deed", description: null,
      documentDate: "2026-11-19", documentTime: "11:30", validFrom: null, validTo: null, isSecure: false,
      ownerEmployeeId: 41, safeEmployeeId: null, executionEmployeeId: null, roomId: null, fileIds: [101, 102],
    });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "document", name: "DOC-2026-000007 Trust deed", isEdit: false });
    expect(updateDocumentAction).not.toHaveBeenCalled();
    expect(notifyError).not.toHaveBeenCalled();
  }, LONG);

  it("saves a secure renewal document with everything filled in: institution, nested category, dates, three custodians and the room", async () => {
    createDocumentAction.mockResolvedValue({ id: 12, documentNo: "DOC-2026-000010" });
    const user = setup();
    create();
    await pick(user, "Trust or company", "RMT · Royal Medical Trust");
    await pick(user, "Stream", "Academic");
    await pick(user, "Institution", "Nursing College");
    await pick(user, "Master category", "RMT-03 Land & Property");
    await pick(user, "Sub category", "Land documents");
    await pick(user, "Nested category", "Land name / property address");
    await user.click(radio(/Renewal documents/));
    await user.type(field("Title"), "Affiliation order");
    await user.type(field("Description"), "Original with the principal");
    setValue("Document date", "2026-03-10");
    setValue("Document time", "09:30");
    setValue("Valid from", "2026-01-01");
    setValue("Valid to", "2026-12-31");
    await user.click(screen.getByRole("checkbox", { name: "Secure document" }));
    await choosePerson(user, "Document owner", ASHA);
    await choosePerson(user, "Safe custodian", BINU);
    await choosePerson(user, "Execution custodian", CHITRA);
    expect(isDisabled(select("Floor"))).toBe(true);
    expect(isDisabled(select("Room"))).toBe(true);
    await pick(user, "Building", "Administration Block");
    await pick(user, "Floor", "Ground Floor");
    await pick(user, "Room", "Board Room");
    await user.click(screen.getByRole("button", { name: "fake: two files ready" }));
    expect(new Set(Object.values(checklist()))).toEqual(new Set(["Done"]));

    await user.click(save());
    await waitFor(() => expect(push).toHaveBeenCalledWith("/doc/documents/12"));
    expect(createDocumentAction).toHaveBeenCalledWith({
      legalEntityId: 3, streamId: 4, organizationId: 9, categoryId: 30, groupId: 5, title: "Affiliation order", description: "Original with the principal",
      documentDate: "2026-03-10", documentTime: "09:30", validFrom: "2026-01-01", validTo: "2026-12-31", isSecure: true,
      ownerEmployeeId: 41, safeEmployeeId: 42, executionEmployeeId: 43, roomId: 70, fileIds: [101, 102],
    });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "document", name: "DOC-2026-000010 Affiliation order", isEdit: false });
  }, 60_000);

  it("the floor list follows the building and the room list the floor; Clear location empties all three", async () => {
    const user = setup();
    create();
    expect(screen.queryByRole("button", { name: "Clear location" })).toBeNull();
    await pick(user, "Building", "Administration Block");
    await user.click(select("Floor"));
    expect(await screen.findByRole("option", { name: "Ground Floor" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "First Floor" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Ground Floor" }));
    await user.click(select("Room"));
    expect(await screen.findByRole("option", { name: "Board Room" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Accounts Office" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Ward A" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Board Room" }));

    await user.click(screen.getByRole("button", { name: "Clear location" }));
    expect(isDisabled(select("Floor"))).toBe(true);
    expect(isDisabled(select("Room"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Clear location" })).toBeNull();
  }, LONG);

  it("disables saving while offline and says why", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    create();
    expect(isDisabled(save())).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
  });

  it("Cancel goes back without saving", async () => {
    const user = setup();
    create();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(createDocumentAction).not.toHaveBeenCalled();
  });
});

describe("DocumentForm — edit", () => {
  it("shows the document: its number, details, custodians and location, with nothing missing", () => {
    edit();
    expect(screen.getByText("DOC-2026-000007")).toBeTruthy();
    expect(screen.queryByText("Issued when you save")).toBeNull();
    expect(field("Title").value).toBe("Fire NOC");
    expect(field("Description").value).toBe("Kept in the red folder");
    expect(field("Document date").value).toBe("2026-03-10");
    expect(field("Document time").value).toBe("09:30");
    expect(field("Valid from").value).toBe("2026-01-01");
    expect(field("Valid to").value).toBe("2026-12-31");
    expect(isChecked(radio(/Renewal documents/))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: "Secure document" }))).toBe(false);
    expect(screen.getByRole("button", { name: "Clear Asha Nair" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear Chitra Menon" })).toBeTruthy();
    expect(hasSelect("Nested category")).toBe(true);
    expect(screen.getByText("QMT-03")).toBeTruthy();
    expect(screen.getByText("Land & Property › Land documents › Land name / property address")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear location" })).toBeTruthy();
    expect(checklist()).toEqual({
      "Trust or company, stream and group": "Done",
      Category: "Done",
      "Title, document date and validity dates": "Done",
      "Document owner": "Done",
      "Execution custodian": "Done",
    });
  });

  it("has no files step: files change only through a new version", () => {
    edit();
    expect(screen.queryByTestId("uploader")).toBeNull();
    expect(screen.queryByText("The files")).toBeNull();
    expect(checklist()).not.toHaveProperty("At least one file");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save as draft" })).toBeNull();
  });

  it("a secure document opens with the box ticked, and a custodian who has left is marked", () => {
    edit({ is_secure: "1", custodians: { OWNER: { ...ASHA, active: false } } });
    expect(isChecked(screen.getByRole("checkbox", { name: "Secure document" }))).toBe(true);
    expect(screen.getByText("EMP0007 · Human Resources · has left")).toBeTruthy();
    expect(checklist()["Execution custodian"]).toBe("Missing");
  });

  it("saves the details without any file ids, toasts and returns to the document", async () => {
    updateDocumentAction.mockResolvedValue({ ok: true });
    const user = setup();
    edit();
    await user.clear(field("Title"));
    await user.type(field("Title"), "Fire NOC 2027");
    await user.click(save("Save changes"));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/doc/documents/9"));
    expect(updateDocumentAction).toHaveBeenCalledTimes(1);
    expect(updateDocumentAction).toHaveBeenCalledWith(9, { ...savedUnchanged, title: "Fire NOC 2027" });
    expect(updateDocumentAction.mock.calls[0][1]).not.toHaveProperty("fileIds");
    expect(notifySaved).toHaveBeenCalledWith({ entity: "document", name: "Fire NOC 2027", isEdit: true });
    expect(createDocumentAction).not.toHaveBeenCalled();
  });

  it("refuses a valid-to date before the valid-from date in the browser, and a blank title", async () => {
    const user = setup();
    edit();
    setValue("Valid from", "2026-06-01");
    setValue("Valid to", "2026-05-31");
    await user.click(save("Save changes"));
    expect(slotOf(await screen.findByText("This cannot be before the valid-from date."))).toBe("field-error");
    expect(updateDocumentAction).not.toHaveBeenCalled();

    setValue("Valid to", "2026-06-01"); // the same day is allowed
    await user.clear(field("Title"));
    await user.click(save("Save changes"));
    expect(slotOf(await screen.findByText("Enter a title."))).toBe("field-error");
    expect(updateDocumentAction).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("changing to a group without validity drops the validity dates from what is saved", async () => {
    updateDocumentAction.mockResolvedValue({ ok: true });
    const user = setup();
    edit();
    await user.click(radio(/Permanent documents/));
    expect(screen.queryByLabelText("Valid from")).toBeNull();
    await user.click(save("Save changes"));
    await waitFor(() => expect(updateDocumentAction).toHaveBeenCalled());
    expect(updateDocumentAction).toHaveBeenCalledWith(9, { ...savedUnchanged, groupId: 6, validFrom: null, validTo: null });
  });

  it("Clear location saves the document without a room", async () => {
    updateDocumentAction.mockResolvedValue({ ok: true });
    const user = setup();
    edit();
    await user.click(screen.getByRole("button", { name: "Clear location" }));
    await user.click(save("Save changes"));
    await waitFor(() => expect(updateDocumentAction).toHaveBeenCalled());
    expect(updateDocumentAction).toHaveBeenCalledWith(9, { ...savedUnchanged, roomId: null });
  });

  it("a custodian can be replaced, and making the document secure is sent as a boolean", async () => {
    updateDocumentAction.mockResolvedValue({ ok: true });
    const user = setup();
    edit();
    await user.click(screen.getByRole("button", { name: "Clear Asha Nair" }));
    await choosePerson(user, "Document owner", BINU);
    await choosePerson(user, "Safe custodian", ASHA);
    await user.click(screen.getByRole("checkbox", { name: "Secure document" }));
    await user.click(save("Save changes"));
    await waitFor(() => expect(updateDocumentAction).toHaveBeenCalled());
    expect(updateDocumentAction).toHaveBeenCalledWith(9, { ...savedUnchanged, ownerEmployeeId: 42, safeEmployeeId: 41, isSecure: true });
  }, LONG);

  it("clearing the owner is refused with a FieldError; choosing one again clears the message", async () => {
    const user = setup();
    edit();
    await user.click(screen.getByRole("button", { name: "Clear Asha Nair" }));
    expect(checklist()["Document owner"]).toBe("Missing");
    await user.click(save("Save changes"));
    expect(slotOf(await screen.findByText("Choose the document owner."))).toBe("field-error");
    expect(updateDocumentAction).not.toHaveBeenCalled();

    await choosePerson(user, "Document owner", BINU);
    await waitFor(() => expect(screen.queryByText("Choose the document owner.")).toBeNull());
  }, LONG);

  it("shows the server's message inline and in a toast when the action refuses, and stays on the form", async () => {
    const message = "This group needs both validity dates.";
    updateDocumentAction.mockResolvedValue(actionError(errors.validation(message)));
    const user = setup();
    edit();
    await user.click(save("Save changes"));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save the document", message);
    expect(notifySaved).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    // The user can correct it and try again.
    await waitFor(() => expect(isDisabled(screen.getByRole("button", { name: "Save changes" }))).toBe(false));
  });

  it("the earlier server message is cleared on the next attempt", async () => {
    updateDocumentAction.mockResolvedValueOnce(actionError(errors.conflict("Only a draft can be changed."))).mockResolvedValueOnce({ ok: true });
    const user = setup();
    edit();
    await user.click(save("Save changes"));
    expect(await screen.findByText("Only a draft can be changed.")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/doc/documents/9"));
    expect(screen.queryByText("Only a draft can be changed.")).toBeNull();
  });

  it("while the save is on its way the button is disabled and reads Saving..., so it cannot be sent twice", async () => {
    let finish;
    updateDocumentAction.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = setup();
    edit();
    await user.click(save("Save changes"));
    const busy = await screen.findByRole("button", { name: "Saving..." });
    expect(isDisabled(busy)).toBe(true);
    expect(screen.getByText("Saving. Please wait...")).toBeTruthy();
    expect(updateDocumentAction).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/doc/documents/9"));
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    edit();
    expect(isDisabled(save("Save changes"))).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
  });
});
