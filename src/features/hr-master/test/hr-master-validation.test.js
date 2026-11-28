import { describe, expect, it } from "vitest";
import { createHrMasterSchema, updateHrMasterSchema } from "@/features/hr-master/validations/hr-master-validation";
import { HR_MASTERS, HR_MASTER_GROUPS, childMastersOf, getHrMaster, hrMasterPath } from "@/features/hr-master/constants/hr-masters";

const messageOf = (result, field) => result.error.issues.find((issue) => issue.path[0] === field)?.message;

describe("createHrMasterSchema", () => {
  it("trims the name and drops fields it does not know", () => {
    const parsed = createHrMasterSchema.parse({ name: "  Edanad  ", parentId: 4, extra: " 691001 ", isActive: false, id: 9, table: "users" });
    expect(parsed).toEqual({ name: "Edanad", parentId: 4, extra: "691001" });
  });

  it("collapses runs of spaces inside the name", () => {
    expect(createHrMasterSchema.parse({ name: "Kannan   Kara" }).name).toBe("Kannan Kara");
    expect(createHrMasterSchema.parse({ name: "A 	 B" }).name).toBe("A B");
  });

  it("requires a name of 1 to 150 characters", () => {
    const blank = createHrMasterSchema.safeParse({ name: "   " });
    expect(blank.success).toBe(false);
    expect(messageOf(blank, "name")).toBe("Enter a name.");
    expect(createHrMasterSchema.safeParse({}).success).toBe(false);
    expect(createHrMasterSchema.safeParse({ name: "x".repeat(150) }).success).toBe(true);
    expect(createHrMasterSchema.safeParse({ name: "x".repeat(151) }).success).toBe(false);
  });

  it("accepts Malayalam and accented text", () => {
    expect(createHrMasterSchema.safeParse({ name: "കൊല്ലം" }).success).toBe(true);
    expect(createHrMasterSchema.safeParse({ name: "Pondichéry" }).success).toBe(true);
  });

  it("takes the parent as a positive whole number, or none", () => {
    for (const parentId of [null, undefined, 1, 99]) expect(createHrMasterSchema.safeParse({ name: "X", parentId }).success, String(parentId)).toBe(true);
    for (const parentId of ["5", 0, -1, 1.5]) expect(createHrMasterSchema.safeParse({ name: "X", parentId }).success, String(parentId)).toBe(false);
  });
});

describe("updateHrMasterSchema", () => {
  it("needs the active flag as a real boolean", () => {
    expect(updateHrMasterSchema.safeParse({ name: "X" }).success).toBe(false);
    expect(updateHrMasterSchema.safeParse({ name: "X", isActive: "true" }).success).toBe(false);
    expect(updateHrMasterSchema.parse({ name: "X", isActive: false }).isActive).toBe(false);
  });
});

describe("HR_MASTERS", () => {
  it("has the 18 lists, each with fixed identifier-safe table and column names", () => {
    expect(Object.keys(HR_MASTERS)).toHaveLength(18);
    for (const master of Object.values(HR_MASTERS)) {
      expect(master.key).toMatch(/^[a-z-]+$/);
      expect(master.table).toMatch(/^[a-z_]+$/);
      expect(master.permission).toMatch(/^HR\.[A-Z_]+$/);
      expect(HR_MASTER_GROUPS.map((group) => group.key)).toContain(master.group);
      expect(master.info.whatIsIt && master.info.whatItsFor && master.info.example).toBeTruthy();
      if (master.parent) {
        expect(HR_MASTERS[master.parent.key], master.key).toBeDefined();
        expect(master.parent.column).toMatch(/^[a-z_]+$/);
      }
    }
  });

  it("knows the parents: nationalities > states > districts > localities, education levels > courses", () => {
    expect(HR_MASTERS.states.parent.key).toBe("nationalities");
    expect(HR_MASTERS.districts.parent.key).toBe("states");
    expect(HR_MASTERS.localities.parent.key).toBe("districts");
    expect(HR_MASTERS.courses.parent.key).toBe("education-levels");
    expect(childMastersOf(HR_MASTERS.states).map((m) => m.key)).toEqual(["districts"]);
    expect(childMastersOf(HR_MASTERS.salutations)).toEqual([]);
  });

  it("checks the PIN code: 6 digits, not starting with 0", () => {
    const { pattern } = HR_MASTERS.localities.extra;
    for (const ok of ["682001", "100000", "999999"]) expect(pattern.test(ok), ok).toBe(true);
    for (const bad of ["012345", "12345", "1234567", "12A456", "", " 682001"]) expect(pattern.test(bad), JSON.stringify(bad)).toBe(false);
  });

  it("returns null for an unknown key, including inherited object names", () => {
    expect(getHrMaster("nope")).toBeNull();
    expect(getHrMaster("constructor")).toBeNull();
    expect(getHrMaster("__proto__")).toBeNull();
    expect(getHrMaster("religions")).toBe(HR_MASTERS.religions);
    expect(hrMasterPath(HR_MASTERS["blood-groups"])).toBe("/settings/hrm/masters/blood-groups");
  });
});
