import { describe, expect, it } from "vitest";
import {
  CUSTODIAN_TYPES,
  DOCUMENT_VIEWS,
  MAX_FILES_PER_VERSION,
  addVersionSchema,
  createDocumentSchema,
  documentFilterSchema,
  updateDocumentSchema,
} from "@/features/document/validations/document-validation";

// What the form sends: ids and optional fields as text, blank where nothing was chosen.
const validUpdate = {
  legalEntityId: "2", streamId: "3", organizationId: "", categoryId: "20", groupId: "5", title: " Fire NOC ", description: "",
  documentDate: "2026-03-10", documentTime: "09:30", validFrom: "", validTo: "", isSecure: false,
  ownerEmployeeId: "41", safeEmployeeId: "", executionEmployeeId: "", roomId: "",
};
const validCreate = { ...validUpdate, fileIds: [101, 102] };
const validVersion = { versionDate: "", changeNote: " Renewed ", fileIds: [201] };

const messagesAt = (result, field) => result.error.issues.filter((issue) => issue.path[0] === field).map((issue) => issue.message);
const refusedAt = (schema, input, field) => {
  const result = schema.safeParse(input);
  expect(result.success, `${field}: ${JSON.stringify(input[field])}`).toBe(false);
  return messagesAt(result, field);
};

describe("constants", () => {
  it("a version holds at most 10 files; three custodian types; five views", () => {
    expect(MAX_FILES_PER_VERSION).toBe(10);
    expect(CUSTODIAN_TYPES).toEqual(["OWNER", "SAFE_CUSTODIAN", "EXECUTION_CUSTODIAN"]);
    expect(DOCUMENT_VIEWS).toEqual(["ALL", "EXPIRING", "EXPIRED", "DRAFT", "ARCHIVED"]);
  });
});

describe("createDocumentSchema", () => {
  it("trims the title, coerces the ids and turns blank optional fields into null", () => {
    expect(createDocumentSchema.parse(validCreate)).toEqual({
      legalEntityId: 2, streamId: 3, organizationId: null, categoryId: 20, groupId: 5, title: "Fire NOC", description: null,
      documentDate: "2026-03-10", documentTime: "09:30", validFrom: null, validTo: null, isSecure: false,
      ownerEmployeeId: 41, safeEmployeeId: null, executionEmployeeId: null, roomId: null, fileIds: [101, 102],
    });
  });

  it("missing optional fields become null too", () => {
    const { organizationId, description, validFrom, validTo, safeEmployeeId, executionEmployeeId, roomId, ...required } = validCreate;
    void [organizationId, description, validFrom, validTo, safeEmployeeId, executionEmployeeId, roomId];
    expect(createDocumentSchema.parse(required)).toMatchObject({
      organizationId: null, description: null, validFrom: null, validTo: null, safeEmployeeId: null, executionEmployeeId: null, roomId: null,
    });
  });

  it("keeps the optional fields that were filled in", () => {
    const parsed = createDocumentSchema.parse({
      ...validCreate, organizationId: "8", description: "  Kept in the red folder  ", validFrom: "2026-01-01", validTo: "2026-12-31",
      isSecure: true, safeEmployeeId: "42", executionEmployeeId: 43, roomId: "70",
    });
    expect(parsed).toMatchObject({
      organizationId: 8, description: "Kept in the red folder", validFrom: "2026-01-01", validTo: "2026-12-31", isSecure: true,
      safeEmployeeId: 42, executionEmployeeId: 43, roomId: 70,
    });
  });

  it("takes no number, status, version or campus from the client (the server issues them)", () => {
    const parsed = createDocumentSchema.parse({ ...validCreate, documentNo: "DOC-1999-000001", status: "APPROVED", currentVersionNo: 9, campusId: 2, archivedAt: "2026-01-01" });
    for (const key of ["documentNo", "status", "currentVersionNo", "campusId", "archivedAt"]) expect(parsed).not.toHaveProperty(key);
  });

  it.each([
    ["legalEntityId", "Choose the trust or company."],
    ["streamId", "Choose a stream."],
    ["categoryId", "Choose a category."],
    ["groupId", "Choose a group."],
    ["ownerEmployeeId", "Choose the document owner."],
  ])("%s is required, with its own message", (field, message) => {
    for (const value of ["", "0", "-3"]) {
      expect(refusedAt(createDocumentSchema, { ...validCreate, [field]: value }, field), `${field}=${value}`).toContain(message);
    }
    for (const value of ["abc", "1.5", "3 OR 1=1"]) expect(createDocumentSchema.safeParse({ ...validCreate, [field]: value }).success, value).toBe(false);
    const { [field]: omitted, ...rest } = validCreate;
    void omitted;
    expect(createDocumentSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ["organizationId", "Choose an institution."],
    ["safeEmployeeId", "Choose an employee."],
    ["executionEmployeeId", "Choose an employee."],
    ["roomId", "Choose a room."],
  ])("%s is optional, but a value must be a positive whole number", (field, message) => {
    expect(createDocumentSchema.parse({ ...validCreate, [field]: "" })[field]).toBeNull();
    expect(createDocumentSchema.parse({ ...validCreate, [field]: "12" })[field]).toBe(12);
    for (const value of ["0", "-3"]) {
      expect(refusedAt(createDocumentSchema, { ...validCreate, [field]: value }, field), `${field}=${value}`).toContain(message);
    }
    for (const value of ["abc", "1.5", "3 OR 1=1"]) expect(createDocumentSchema.safeParse({ ...validCreate, [field]: value }).success, value).toBe(false);
  });

  it("needs a title of at most 200 characters", () => {
    expect(refusedAt(createDocumentSchema, { ...validCreate, title: "   " }, "title")).toContain("Enter a title.");
    expect(refusedAt(createDocumentSchema, { ...validCreate, title: "" }, "title")).toContain("Enter a title.");
    expect(createDocumentSchema.safeParse({ ...validCreate, title: "x".repeat(200) }).success).toBe(true);
    expect(createDocumentSchema.safeParse({ ...validCreate, title: "x".repeat(201) }).success).toBe(false);
  });

  it("takes a description of at most 2000 characters", () => {
    expect(createDocumentSchema.safeParse({ ...validCreate, description: "x".repeat(2000) }).success).toBe(true);
    expect(refusedAt(createDocumentSchema, { ...validCreate, description: "x".repeat(2001) }, "description")).toHaveLength(1);
  });

  it("needs a document date that is a real calendar day", () => {
    expect(refusedAt(createDocumentSchema, { ...validCreate, documentDate: "" }, "documentDate")).toContain("Enter a date.");
    for (const documentDate of ["10-03-2026", "2026/03/10", "2026-3-10", "tomorrow", "2026-03-10T09:30"]) {
      expect(refusedAt(createDocumentSchema, { ...validCreate, documentDate }, "documentDate"), documentDate).toContain("Enter a date.");
    }
    for (const documentDate of ["2026-02-30", "2026-13-01", "2025-02-29", "2026-00-10"]) {
      expect(refusedAt(createDocumentSchema, { ...validCreate, documentDate }, "documentDate"), documentDate).toContain("Enter a real date.");
    }
    expect(createDocumentSchema.parse({ ...validCreate, documentDate: "2024-02-29" }).documentDate).toBe("2024-02-29"); // a leap day
  });

  it("needs a document time as HH:MM on the 24-hour clock", () => {
    for (const documentTime of ["00:00", "09:30", "19:05", "23:59"]) {
      expect(createDocumentSchema.parse({ ...validCreate, documentTime }).documentTime).toBe(documentTime);
    }
    for (const documentTime of ["", "24:00", "23:60", "9:30", "09:3", "0930", "09:30:00", "9.30 am", "ab:cd"]) {
      expect(refusedAt(createDocumentSchema, { ...validCreate, documentTime }, "documentTime"), documentTime).toContain("Enter a time.");
    }
  });

  it("validity dates are optional here (the service knows whether the group needs them) but must be real dates", () => {
    expect(createDocumentSchema.parse({ ...validCreate, validFrom: "2026-01-01", validTo: "" })).toMatchObject({ validFrom: "2026-01-01", validTo: null });
    expect(refusedAt(createDocumentSchema, { ...validCreate, validFrom: "01/01/2026" }, "validFrom")).toContain("Enter a date.");
    expect(refusedAt(createDocumentSchema, { ...validCreate, validTo: "2026-02-30" }, "validTo")).toContain("Enter a real date.");
  });

  it("valid-to cannot be before valid-from; the same day is allowed", () => {
    expect(refusedAt(createDocumentSchema, { ...validCreate, validFrom: "2026-06-01", validTo: "2026-05-31" }, "validTo")).toEqual(["This cannot be before the valid-from date."]);
    expect(createDocumentSchema.safeParse({ ...validCreate, validFrom: "2026-06-01", validTo: "2026-06-01" }).success).toBe(true);
    expect(createDocumentSchema.safeParse({ ...validCreate, validFrom: "2026-06-01", validTo: "2027-05-31" }).success).toBe(true);
  });

  it("isSecure must be a real boolean", () => {
    expect(createDocumentSchema.parse({ ...validCreate, isSecure: true }).isSecure).toBe(true);
    for (const isSecure of ["true", 1, null, undefined]) {
      expect(createDocumentSchema.safeParse({ ...validCreate, isSecure }).success, String(isSecure)).toBe(false);
    }
  });

  it("needs at least one file", () => {
    expect(refusedAt(createDocumentSchema, { ...validCreate, fileIds: [] }, "fileIds")).toContain("Add at least one file.");
    const { fileIds, ...withoutFiles } = validCreate;
    void fileIds;
    expect(createDocumentSchema.safeParse(withoutFiles).success).toBe(false);
  });

  it("takes at most 10 files", () => {
    const ten = Array.from({ length: 10 }, (_, i) => i + 1);
    expect(createDocumentSchema.parse({ ...validCreate, fileIds: ten }).fileIds).toEqual(ten);
    expect(refusedAt(createDocumentSchema, { ...validCreate, fileIds: [...ten, 11] }, "fileIds")).toContain("A version can have at most 10 files.");
  });

  it("file ids are positive whole numbers, never text", () => {
    for (const fileIds of [["101"], [0], [-1], [1.5], [null], "101", 101]) {
      expect(createDocumentSchema.safeParse({ ...validCreate, fileIds }).success, JSON.stringify(fileIds)).toBe(false);
    }
  });
});

describe("updateDocumentSchema", () => {
  it("has the same fields as create, without the files", () => {
    const parsed = updateDocumentSchema.parse({ ...validUpdate, fileIds: [101] });
    expect(parsed).not.toHaveProperty("fileIds");
    expect(parsed).toEqual({
      legalEntityId: 2, streamId: 3, organizationId: null, categoryId: 20, groupId: 5, title: "Fire NOC", description: null,
      documentDate: "2026-03-10", documentTime: "09:30", validFrom: null, validTo: null, isSecure: false,
      ownerEmployeeId: 41, safeEmployeeId: null, executionEmployeeId: null, roomId: null,
    });
  });

  it("needs no files", () => {
    expect(updateDocumentSchema.safeParse(validUpdate).success).toBe(true);
  });

  it("applies the same field rules", () => {
    expect(refusedAt(updateDocumentSchema, { ...validUpdate, title: "" }, "title")).toContain("Enter a title.");
    expect(refusedAt(updateDocumentSchema, { ...validUpdate, ownerEmployeeId: "" }, "ownerEmployeeId")).toContain("Choose the document owner.");
    expect(refusedAt(updateDocumentSchema, { ...validUpdate, documentTime: "24:00" }, "documentTime")).toContain("Enter a time.");
    expect(refusedAt(updateDocumentSchema, { ...validUpdate, validFrom: "2026-06-01", validTo: "2026-05-31" }, "validTo")).toEqual(["This cannot be before the valid-from date."]);
  });
});

describe("addVersionSchema", () => {
  it("trims the note and reads a blank version date as null (today, says the service)", () => {
    expect(addVersionSchema.parse(validVersion)).toEqual({ versionDate: null, changeNote: "Renewed", fileIds: [201] });
    expect(addVersionSchema.parse({ changeNote: "x", fileIds: [1] }).versionDate).toBeNull();
    expect(addVersionSchema.parse({ ...validVersion, versionDate: "2026-06-01" }).versionDate).toBe("2026-06-01");
  });

  it("needs a change note of at most 500 characters", () => {
    expect(refusedAt(addVersionSchema, { ...validVersion, changeNote: "" }, "changeNote")).toContain("Say what changed in this version.");
    expect(refusedAt(addVersionSchema, { ...validVersion, changeNote: "   " }, "changeNote")).toContain("Say what changed in this version.");
    expect(addVersionSchema.safeParse({ ...validVersion, changeNote: "x".repeat(500) }).success).toBe(true);
    expect(addVersionSchema.safeParse({ ...validVersion, changeNote: "x".repeat(501) }).success).toBe(false);
    expect(addVersionSchema.safeParse({ fileIds: [1] }).success).toBe(false);
  });

  it("the version date must be a real date when given", () => {
    expect(refusedAt(addVersionSchema, { ...validVersion, versionDate: "1 June" }, "versionDate")).toContain("Enter a date.");
    expect(refusedAt(addVersionSchema, { ...validVersion, versionDate: "2026-06-31" }, "versionDate")).toContain("Enter a real date.");
  });

  it("needs 1 to 10 files", () => {
    expect(refusedAt(addVersionSchema, { ...validVersion, fileIds: [] }, "fileIds")).toContain("Add at least one file.");
    const eleven = Array.from({ length: 11 }, (_, i) => i + 1);
    expect(refusedAt(addVersionSchema, { ...validVersion, fileIds: eleven }, "fileIds")).toContain("A version can have at most 10 files.");
    expect(addVersionSchema.safeParse({ ...validVersion, fileIds: eleven.slice(0, 10) }).success).toBe(true);
    expect(addVersionSchema.safeParse({ versionDate: "", changeNote: "x" }).success).toBe(false);
  });
});

describe("documentFilterSchema (read from the URL: a bad value is dropped, never an error)", () => {
  const EMPTY = { q: "", view: "ALL", entityId: null, masterId: null, groupId: null };

  it("an empty URL is the default: no search, view ALL, no filters", () => {
    expect(documentFilterSchema.parse({})).toEqual(EMPTY);
    expect(documentFilterSchema.parse({ q: undefined, view: undefined, entityId: undefined, masterId: undefined, groupId: undefined })).toEqual(EMPTY);
  });

  it("trims the search and cuts it to 60 characters", () => {
    expect(documentFilterSchema.parse({ q: "  DOC-2026  " }).q).toBe("DOC-2026");
    expect(documentFilterSchema.parse({ q: "x".repeat(200) }).q).toHaveLength(60);
  });

  it("a search that is not text (?q=a&q=b gives an array) is dropped", () => {
    for (const q of [["a", "b"], 5, null, { $gt: "" }]) expect(documentFilterSchema.parse({ q }).q).toBe("");
  });

  it("keeps each known view and turns anything else into ALL", () => {
    for (const view of DOCUMENT_VIEWS) expect(documentFilterSchema.parse({ view }).view).toBe(view);
    for (const view of ["archived", "DELETED", "", " DRAFT", ["DRAFT"], 3, null, "ALL; DROP TABLE documents"]) {
      expect(documentFilterSchema.parse({ view }).view, JSON.stringify(view)).toBe("ALL");
    }
  });

  it.each(["entityId", "masterId", "groupId"])("%s keeps digits as a number and drops everything else", (field) => {
    expect(documentFilterSchema.parse({ [field]: "12" })[field]).toBe(12);
    expect(documentFilterSchema.parse({ [field]: 7 })[field]).toBe(7);
    for (const value of ["", "abc", "-4", "1.5", "1 OR 1=1", " 3", "3 ", ["3", "4"], null, undefined, {}]) {
      expect(documentFilterSchema.parse({ [field]: value })[field], JSON.stringify(value)).toBeNull();
    }
  });

  it("takes nothing else from the URL", () => {
    expect(documentFilterSchema.parse({ view: "DRAFT", page: "3", status: "APPROVED", campusId: "2" })).toEqual({ ...EMPTY, view: "DRAFT" });
  });
});
