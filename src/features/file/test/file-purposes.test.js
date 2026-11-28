import { describe, expect, it } from "vitest";
import { FILE_PURPOSES, FILE_TYPES } from "@/features/file/constants/file-constants";

// The three purposes of the employee profile (Plan 4): exactly what the plan's Global Constraints say.
describe("profile file purposes", () => {
  it("PROFILE_PHOTO: images only, 5 MB, view right to open, edit right to upload, never deleted", () => {
    expect(FILE_PURPOSES.PROFILE_PHOTO).toMatchObject({ permission: "HR.PROFILE.VIEW", uploadPermission: "HR.PROFILE.EDIT", maxMb: 5, deletable: false, sourceModule: "PERSON" });
    expect(FILE_PURPOSES.PROFILE_PHOTO.extensions).toEqual(["png", "jpg", "jpeg", "webp"]);
    expect(FILE_PURPOSES.PROFILE_PHOTO.requiresSensitiveAccess).toBeUndefined();
  });

  it("PROFILE_DOCUMENT: pdf, images and docx, 25 MB, the document right to open and to upload", () => {
    expect(FILE_PURPOSES.PROFILE_DOCUMENT).toMatchObject({ permission: "HR.PROFILE.DOCUMENT", uploadPermission: "HR.PROFILE.DOCUMENT", maxMb: 25, deletable: false, sourceModule: "PERSON" });
    expect(FILE_PURPOSES.PROFILE_DOCUMENT.extensions).toEqual(["pdf", "png", "jpg", "jpeg", "webp", "docx"]);
    expect(FILE_PURPOSES.PROFILE_DOCUMENT.requiresSensitiveAccess).toBeUndefined();
  });

  it("PROFILE_ID_DOCUMENT: the sensitive-data right to open, the document right to upload, AND the user's own switch", () => {
    expect(FILE_PURPOSES.PROFILE_ID_DOCUMENT).toMatchObject({ permission: "HR.SENSITIVE.VIEW", uploadPermission: "HR.PROFILE.DOCUMENT", maxMb: 25, deletable: false, sourceModule: "PERSON", requiresSensitiveAccess: true, alsoRequires: "HR.PROFILE.DOCUMENT", forceViewOnly: true });
    expect(FILE_PURPOSES.PROFILE_ID_DOCUMENT.extensions).toEqual(["pdf", "png", "jpg", "jpeg", "webp"]); // view-only needs a previewable type
  });

  it("every extension of every profile purpose is a type the file engine can verify", () => {
    for (const name of ["PROFILE_PHOTO", "PROFILE_DOCUMENT", "PROFILE_ID_DOCUMENT"]) {
      for (const extension of FILE_PURPOSES[name].extensions) expect(FILE_TYPES[extension], `${name} .${extension}`).toBeTruthy();
    }
  });

  it("the purpose code fits the stored_files.purpose column (VARCHAR(40))", () => {
    for (const name of Object.keys(FILE_PURPOSES)) expect(name.length).toBeLessThanOrEqual(40);
  });

  it("no other purpose asks for the sensitive switch by accident", () => {
    const flagged = Object.entries(FILE_PURPOSES).filter(([, purpose]) => purpose.requiresSensitiveAccess).map(([name]) => name);
    expect(flagged).toEqual(["PROFILE_ID_DOCUMENT"]);
  });
});
