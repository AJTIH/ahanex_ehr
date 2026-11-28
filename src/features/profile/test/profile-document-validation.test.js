import { describe, expect, it } from "vitest";
import { accessSchema, addDocumentSchema, documentIdSchema, setPhotoSchema } from "@/features/profile/validations/document-validation";
import { DOCUMENT_KINDS, MAX_DOCUMENTS, PURPOSE_OF_KIND } from "@/features/profile/lib/profile-constants";

const issue = (result) => result.error.issues.map((item) => `${item.path.join(".")}: ${item.message}`);
const doc = (patch = {}) => ({ kind: "CERTIFICATE", title: "", note: "", fileId: "12", ...patch });

describe("addDocumentSchema", () => {
  it("accepts the minimum (a kind and an uploaded file); blank title and note become null; the file id is a number", () => {
    expect(addDocumentSchema.parse(doc())).toEqual({ kind: "CERTIFICATE", title: null, note: null, fileId: 12 });
  });

  it.each(DOCUMENT_KINDS)("accepts the kind %s", (kind) => {
    expect(addDocumentSchema.safeParse(doc({ kind })).success).toBe(true);
  });

  it.each(["PHOTO", "", undefined, null, "certificate"])("refuses the kind %j", (kind) => {
    expect(issue(addDocumentSchema.safeParse(doc({ kind })))).toContain("kind: Choose what kind of document this is.");
  });

  it.each(["", "abc", "0", 0, -4, 2.5, null, undefined, "5abc"])("refuses the file id %j", (fileId) => {
    expect(addDocumentSchema.safeParse(doc({ fileId })).success).toBe(false);
  });

  it("limits the title to 150 and the note to 300 characters", () => {
    expect(addDocumentSchema.safeParse(doc({ title: "t".repeat(150), note: "n".repeat(300) })).success).toBe(true);
    expect(addDocumentSchema.safeParse(doc({ title: "t".repeat(151) })).success).toBe(false);
    expect(issue(addDocumentSchema.safeParse(doc({ note: "n".repeat(301) })))).toContain("note: The note can have at most 300 characters.");
  });

  it("drops an unknown key (nothing can set the photo flag or the person from the client)", () => {
    const parsed = addDocumentSchema.parse({ ...doc(), isPhoto: true, personId: 9, fileName: "x.pdf" });
    expect(parsed).not.toHaveProperty("isPhoto");
    expect(parsed).not.toHaveProperty("personId");
    expect(parsed).not.toHaveProperty("fileName");
  });
});

describe("other schemas", () => {
  it("setPhotoSchema needs a file id", () => {
    expect(setPhotoSchema.parse({ fileId: 7 })).toEqual({ fileId: 7 });
    expect(setPhotoSchema.safeParse({}).success).toBe(false);
  });

  it("documentIdSchema refuses anything but a positive whole number", () => {
    expect(documentIdSchema.parse("8")).toBe(8);
    for (const bad of ["5abc", "0", -1, 2.5, "", null, undefined]) expect(documentIdSchema.safeParse(bad).success).toBe(false);
  });

  it("accessSchema is view by default; only view and download are allowed", () => {
    expect(accessSchema.parse(undefined)).toEqual({ mode: "view" });
    expect(accessSchema.parse({})).toEqual({ mode: "view" });
    expect(accessSchema.parse({ mode: "download" })).toEqual({ mode: "download" });
    expect(accessSchema.safeParse({ mode: "delete" }).success).toBe(false);
  });
});

describe("constants", () => {
  it("an ID proof uses the sensitive purpose, every other kind the ordinary one", () => {
    expect(PURPOSE_OF_KIND("ID_PROOF")).toBe("PROFILE_ID_DOCUMENT");
    for (const kind of DOCUMENT_KINDS.filter((k) => k !== "ID_PROOF")) expect(PURPOSE_OF_KIND(kind)).toBe("PROFILE_DOCUMENT");
  });
  it("the bound is 50 documents", () => {
    expect(MAX_DOCUMENTS).toBe(50);
  });
});
