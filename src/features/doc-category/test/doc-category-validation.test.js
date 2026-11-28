import { describe, expect, it } from "vitest";
import {
  createDocCategorySchema,
  docCategoryFormSchema,
  moveDocCategorySchema,
  updateDocCategorySchema,
} from "@/features/doc-category/validations/doc-category-validation";

const messageOf = (result, field) => result.error.issues.find((issue) => issue.path[0] === field)?.message;

describe("createDocCategorySchema", () => {
  it("takes no parent (a master category) or a parent id, and trims the name", () => {
    expect(createDocCategorySchema.parse({ parentId: null, name: " Vehicles " })).toEqual({ parentId: null, name: "Vehicles" });
    expect(createDocCategorySchema.parse({ parentId: 7, name: "RC" })).toEqual({ parentId: 7, name: "RC" });
  });

  it("takes no level, number or sort order from the client (the server works them out)", () => {
    const parsed = createDocCategorySchema.parse({ parentId: 7, name: "RC", levelNo: 1, categoryNo: 99, sortOrder: 1, isActive: false, campusId: 2 });
    expect(parsed).toEqual({ parentId: 7, name: "RC" });
  });

  it("refuses a parent id that is missing, text, zero, negative or a fraction", () => {
    for (const parentId of [undefined, "7", "", 0, -1, 1.5, Number.NaN, true]) {
      expect(createDocCategorySchema.safeParse({ parentId, name: "X" }).success, String(parentId)).toBe(false);
    }
  });

  it("requires a name of at most 150 characters", () => {
    const blank = createDocCategorySchema.safeParse({ parentId: null, name: "   " });
    expect(blank.success).toBe(false);
    expect(messageOf(blank, "name")).toBe("Enter a name.");
    expect(createDocCategorySchema.safeParse({ parentId: null }).success).toBe(false);
    expect(createDocCategorySchema.safeParse({ parentId: null, name: "x".repeat(150) }).success).toBe(true);
    expect(createDocCategorySchema.safeParse({ parentId: null, name: "x".repeat(151) }).success).toBe(false);
  });
});

describe("updateDocCategorySchema", () => {
  it("needs the name and the active flag, and nothing else gets through", () => {
    expect(updateDocCategorySchema.safeParse({ name: "X" }).success).toBe(false);
    expect(updateDocCategorySchema.safeParse({ isActive: true }).success).toBe(false);
    expect(updateDocCategorySchema.safeParse({ name: "X", isActive: "true" }).success).toBe(false);
    expect(updateDocCategorySchema.safeParse({ name: " ", isActive: true }).success).toBe(false);
    expect(updateDocCategorySchema.parse({ name: " X ", isActive: false, parentId: 3, levelNo: 1, categoryNo: 5 })).toEqual({ name: "X", isActive: false });
  });
});

describe("moveDocCategorySchema", () => {
  it("takes up or down only", () => {
    expect(moveDocCategorySchema.parse({ direction: "up" })).toEqual({ direction: "up" });
    expect(moveDocCategorySchema.parse({ direction: "down", to: 5 })).toEqual({ direction: "down" });
    for (const direction of ["UP", "left", "", " up", 1, null, undefined]) {
      expect(moveDocCategorySchema.safeParse({ direction }).success, String(direction)).toBe(false);
    }
  });
});

describe("docCategoryFormSchema (the dialog)", () => {
  it("has the same name rule and needs the active flag", () => {
    expect(docCategoryFormSchema.parse({ name: " Title deeds ", isActive: true })).toEqual({ name: "Title deeds", isActive: true });
    const blank = docCategoryFormSchema.safeParse({ name: "", isActive: true });
    expect(blank.success).toBe(false);
    expect(messageOf(blank, "name")).toBe("Enter a name.");
    expect(docCategoryFormSchema.safeParse({ name: "x".repeat(151), isActive: true }).success).toBe(false);
    expect(docCategoryFormSchema.safeParse({ name: "X" }).success).toBe(false);
  });
});
