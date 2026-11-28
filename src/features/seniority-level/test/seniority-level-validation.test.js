import { describe, expect, it } from "vitest";
import { createSeniorityLevelSchema, updateSeniorityLevelSchema } from "@/features/seniority-level/validations/seniority-level-validation";

const messageOf = (result, field) => result.error.issues.find((issue) => issue.path[0] === field)?.message;

describe("createSeniorityLevelSchema", () => {
  it("accepts a name and a rank", () => {
    expect(createSeniorityLevelSchema.parse({ name: "Assistant Manager", levelRank: 40 })).toEqual({ name: "Assistant Manager", levelRank: 40 });
  });

  it("trims and collapses the name; requires 1 to 100 characters", () => {
    expect(createSeniorityLevelSchema.parse({ name: "  Senior   staff ", levelRank: 20 }).name).toBe("Senior staff");
    expect(messageOf(createSeniorityLevelSchema.safeParse({ name: "   ", levelRank: 20 }), "name")).toBe("Enter a name.");
    expect(createSeniorityLevelSchema.safeParse({ name: "x".repeat(100), levelRank: 20 }).success).toBe(true);
    expect(createSeniorityLevelSchema.safeParse({ name: "x".repeat(101), levelRank: 20 }).success).toBe(false);
  });

  it("takes a whole rank from 1 to 1000 and refuses 0, negatives, fractions, 1001 and a missing rank", () => {
    for (const levelRank of [1, 10, 45, 1000]) expect(createSeniorityLevelSchema.safeParse({ name: "L", levelRank }).success, String(levelRank)).toBe(true);
    for (const levelRank of [0, -5, 1.5, 1001, 65_536, Number.NaN]) expect(createSeniorityLevelSchema.safeParse({ name: "L", levelRank }).success, String(levelRank)).toBe(false);
    expect(messageOf(createSeniorityLevelSchema.safeParse({ name: "L" }), "levelRank")).toBe("Enter the rank.");
    // A fraction gets the schema's own message (in the browser the number input's built-in step check stops it earlier).
    expect(messageOf(createSeniorityLevelSchema.safeParse({ name: "L", levelRank: 1.5 }), "levelRank")).toBe("Enter a whole number.");
    expect(messageOf(createSeniorityLevelSchema.safeParse({ name: "L", levelRank: "40" }), "levelRank")).toBe("Enter the rank.");
  });

  it("drops unknown fields (a campus id cannot be smuggled in)", () => {
    expect(createSeniorityLevelSchema.parse({ name: "L", levelRank: 5, campusId: 9, isActive: false })).toEqual({ name: "L", levelRank: 5 });
  });
});

describe("updateSeniorityLevelSchema", () => {
  it("also needs the active flag and applies the same rules", () => {
    expect(updateSeniorityLevelSchema.safeParse({ name: "L", levelRank: 5 }).success).toBe(false);
    expect(updateSeniorityLevelSchema.safeParse({ name: "L", levelRank: 5, isActive: false }).success).toBe(true);
    expect(updateSeniorityLevelSchema.safeParse({ name: "L", levelRank: 0, isActive: true }).success).toBe(false);
  });
});
