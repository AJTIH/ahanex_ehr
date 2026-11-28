import { describe, expect, it } from "vitest";
import { createEmploymentCategorySchema, updateEmploymentCategorySchema } from "@/features/employment-category/validations/employment-category-validation";
import { STAGES, STAGE_LABELS } from "@/features/employment-category/constants/stages";

const contract = { name: "Contract", stage: "CONTRACT", termMonths: 12, maxTotalMonths: null, hasProbation: true, isPfEsiEligible: true };
const messageOf = (result, field) => result.error.issues.find((issue) => issue.path[0] === field)?.message;

describe("createEmploymentCategorySchema", () => {
  it("accepts the five policy categories", () => {
    const rows = [
      { ...contract, name: "Apprentice - NATS", stage: "NATS", hasProbation: false, isPfEsiEligible: false },
      { ...contract, name: "Trainee", stage: "TRAINEE", hasProbation: false, isPfEsiEligible: false },
      contract,
      { ...contract, name: "Permanent", stage: "PERMANENT", termMonths: null },
      { ...contract, name: "Post-retirement contract", stage: "POST_RETIREMENT", termMonths: 6, maxTotalMonths: 36, hasProbation: false },
    ];
    for (const row of rows) expect(createEmploymentCategorySchema.safeParse(row).success, row.name).toBe(true);
  });

  it("trims and collapses the name; requires 1 to 150 characters", () => {
    expect(createEmploymentCategorySchema.parse({ ...contract, name: "  Fixed   term " }).name).toBe("Fixed term");
    expect(messageOf(createEmploymentCategorySchema.safeParse({ ...contract, name: "  " }), "name")).toBe("Enter a name.");
    expect(createEmploymentCategorySchema.safeParse({ ...contract, name: "x".repeat(151) }).success).toBe(false);
  });

  it("refuses a stage that is not in the fixed list", () => {
    expect(createEmploymentCategorySchema.safeParse({ ...contract, stage: "CASUAL" }).success).toBe(false);
    expect(createEmploymentCategorySchema.safeParse({ ...contract, stage: undefined }).success).toBe(false);
  });

  it("needs a term for every stage but Permanent, and none for Permanent", () => {
    expect(messageOf(createEmploymentCategorySchema.safeParse({ ...contract, termMonths: null }), "termMonths")).toBe("Enter the length of one term in months.");
    expect(messageOf(createEmploymentCategorySchema.safeParse({ ...contract, stage: "PERMANENT", termMonths: 12 }), "termMonths")).toBe("A permanent category has no term length.");
  });

  it("takes a term of 1 to 60 whole months", () => {
    for (const termMonths of [0, 61, 1.5, -3]) expect(createEmploymentCategorySchema.safeParse({ ...contract, termMonths }).success, String(termMonths)).toBe(false);
    for (const termMonths of [1, 6, 12, 60]) expect(createEmploymentCategorySchema.safeParse({ ...contract, termMonths }).success, String(termMonths)).toBe(true);
  });

  it("allows a total limit only for Post-retirement, and not below one term", () => {
    expect(messageOf(createEmploymentCategorySchema.safeParse({ ...contract, maxTotalMonths: 36 }), "maxTotalMonths")).toBe("Only a post-retirement category has a total limit.");
    const post = { ...contract, stage: "POST_RETIREMENT", termMonths: 6 };
    expect(messageOf(createEmploymentCategorySchema.safeParse({ ...post, maxTotalMonths: 3 }), "maxTotalMonths")).toBe("The total limit cannot be less than one term.");
    expect(createEmploymentCategorySchema.safeParse({ ...post, maxTotalMonths: 6 }).success).toBe(true);
  });

  it("needs a total limit for a post-retirement category, so it can never be unlimited", () => {
    const post = { ...contract, stage: "POST_RETIREMENT", termMonths: 6 };
    expect(messageOf(createEmploymentCategorySchema.safeParse({ ...post, maxTotalMonths: null }), "maxTotalMonths")).toBe("Enter the total limit in months (the policy allows 36).");
  });

  it("needs real booleans and drops unknown fields", () => {
    expect(createEmploymentCategorySchema.safeParse({ ...contract, hasProbation: "yes" }).success).toBe(false);
    expect(createEmploymentCategorySchema.parse({ ...contract, id: 9, table: "users" })).not.toHaveProperty("id");
  });
});

describe("updateEmploymentCategorySchema", () => {
  it("also needs the active flag and applies the same rules", () => {
    expect(updateEmploymentCategorySchema.safeParse(contract).success).toBe(false);
    expect(updateEmploymentCategorySchema.safeParse({ ...contract, isActive: false }).success).toBe(true);
    expect(updateEmploymentCategorySchema.safeParse({ ...contract, isActive: true, stage: "PERMANENT", termMonths: 12 }).success).toBe(false);
  });
});

describe("STAGES", () => {
  it("has the five fixed stages, each with a label", () => {
    expect(STAGES).toEqual(["NATS", "TRAINEE", "CONTRACT", "PERMANENT", "POST_RETIREMENT"]);
    for (const stage of STAGES) expect(STAGE_LABELS[stage]).toBeTruthy();
  });
});
