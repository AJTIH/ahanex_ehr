import { describe, expect, it } from "vitest";
import { createDocMasterSchema, updateDocMasterSchema } from "@/features/doc-master/validations/doc-master-validation";
import { DOC_MASTERS, docMasterPath, getDocMaster } from "@/features/doc-master/constants/doc-masters";

const CODE_MESSAGE = "Enter 2 to 10 letters or digits, without spaces.";
const messageOf = (result, field) => result.error.issues.find((issue) => issue.path[0] === field)?.message;

describe("createDocMasterSchema", () => {
  it("trims and upper-cases the code, trims the name and drops fields it does not know", () => {
    const parsed = createDocMasterSchema.parse({ code: "  qmt ", name: " Quilon Medical Trust ", flag: false, isActive: false, id: 9, table: "users" });
    expect(parsed).toEqual({ code: "QMT", name: "Quilon Medical Trust", flag: false });
  });

  it("takes 2 to 10 letters or digits", () => {
    for (const code of ["AB", "A1", "12", "ABCDEFGHIJ", "occasional"]) expect(createDocMasterSchema.safeParse({ code, name: "X", flag: false }).success, code).toBe(true);
  });

  it("rejects a code with spaces, 1 character, 11 characters, a blank or punctuation, with a readable message", () => {
    for (const code of ["A B", "A", "ABCDEFGHIJK", "", "   ", "QM-T", "QM_T", "QMT.", "ക്യു"]) {
      const result = createDocMasterSchema.safeParse({ code, name: "X", flag: false });
      expect(result.success, JSON.stringify(code)).toBe(false);
      expect(messageOf(result, "code")).toBe(CODE_MESSAGE);
    }
  });

  it("requires a name of at most 150 characters", () => {
    const blank = createDocMasterSchema.safeParse({ code: "AB", name: "   ", flag: false });
    expect(blank.success).toBe(false);
    expect(messageOf(blank, "name")).toBe("Enter a name.");
    expect(createDocMasterSchema.safeParse({ code: "AB", flag: false }).success).toBe(false);
    expect(createDocMasterSchema.safeParse({ code: "AB", name: "x".repeat(150), flag: false }).success).toBe(true);
    expect(createDocMasterSchema.safeParse({ code: "AB", name: "x".repeat(151), flag: false }).success).toBe(false);
  });

  it("needs the flag as a real boolean", () => {
    expect(createDocMasterSchema.safeParse({ code: "AB", name: "X" }).success).toBe(false);
    expect(createDocMasterSchema.safeParse({ code: "AB", name: "X", flag: "true" }).success).toBe(false);
    expect(createDocMasterSchema.safeParse({ code: "AB", name: "X", flag: 1 }).success).toBe(false);
    expect(createDocMasterSchema.parse({ code: "AB", name: "X", flag: true }).flag).toBe(true);
  });
});

describe("updateDocMasterSchema", () => {
  it("needs the active flag", () => {
    expect(updateDocMasterSchema.safeParse({ code: "AB", name: "X", flag: false }).success).toBe(false);
    expect(updateDocMasterSchema.safeParse({ code: "AB", name: "X", flag: false, isActive: "false" }).success).toBe(false);
    expect(updateDocMasterSchema.parse({ code: " ab ", name: " X ", flag: true, isActive: false, campusId: 2 })).toEqual({ code: "AB", name: "X", flag: true, isActive: false });
  });

  it("applies the same code and name rules as create", () => {
    expect(updateDocMasterSchema.safeParse({ code: "A B", name: "X", flag: false, isActive: true }).success).toBe(false);
    expect(updateDocMasterSchema.safeParse({ code: "A", name: "X", flag: false, isActive: true }).success).toBe(false);
    expect(updateDocMasterSchema.safeParse({ code: "ABCDEFGHIJK", name: "X", flag: false, isActive: true }).success).toBe(false);
    expect(updateDocMasterSchema.safeParse({ code: "AB", name: " ", flag: false, isActive: true }).success).toBe(false);
  });
});

describe("DOC_MASTERS (the one place that tells the three lists apart)", () => {
  it("has the three lists, each with its own table and permission prefix", () => {
    expect(Object.keys(DOC_MASTERS)).toEqual(["legal-entities", "streams", "groups"]);
    expect(Object.values(DOC_MASTERS).map((m) => [m.key, m.table, m.permission])).toEqual([
      ["legal-entities", "legal_entities", "DOC.ENTITY"],
      ["streams", "document_streams", "DOC.STREAM"],
      ["groups", "document_groups", "DOC.GROUP"],
    ]);
  });

  it("gives the switch column to streams and groups only", () => {
    expect(DOC_MASTERS["legal-entities"].flag).toBeNull();
    expect(DOC_MASTERS.streams.flag.column).toBe("is_institution_required");
    expect(DOC_MASTERS.groups.flag.column).toBe("is_validity_required");
  });

  it("table and column names are plain identifiers, because they are put into SQL", () => {
    for (const m of Object.values(DOC_MASTERS)) {
      expect(m.table, m.key).toMatch(/^[a-z_]+$/);
      if (m.flag) expect(m.flag.column, m.key).toMatch(/^[a-z_]+$/);
    }
  });

  it("getDocMaster knows only its own keys, never an inherited property", () => {
    expect(getDocMaster("streams")).toBe(DOC_MASTERS.streams);
    for (const key of ["nonsense", "", undefined, null, "constructor", "toString", "__proto__", "hasOwnProperty", "document_streams"]) {
      expect(getDocMaster(key), String(key)).toBeNull();
    }
  });

  it("builds the list URL from the key", () => {
    expect(docMasterPath(DOC_MASTERS["legal-entities"])).toBe("/settings/doc/legal-entities");
    expect(docMasterPath(DOC_MASTERS.groups)).toBe("/settings/doc/groups");
  });
});
