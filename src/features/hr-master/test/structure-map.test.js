import { describe, expect, it } from "vitest";
import { buildStructureLoad, parseOrgMap, planStructure, unmappedBranches } from "@/features/hr-master/import/structure-map";

const CODES = ["TMH", "TDC", "TMEDC", "QSS", "TPC", "TNC", "TAHS", "TAHC"];
const ORG = new Map([["TMCH", "TMH"], ["TDCH", "TDC"], ["TNC", "TNC"], ["TMC", "TMEDC"], ["TSSH", "QSS"]]);
const row = (branch, deptId, deptName, sectId, sectName, desgId, desgName, count = 1) => ({ branch, deptId, deptName, sectId, sectName, desgId, desgName, count });

describe("parseOrgMap", () => {
  it("accepts a complete map", () => {
    const { byBranch, problems } = parseOrgMap([{ branch: "TMCH", organization_code: "TMH" }, { branch: "TMC", organization_code: "TMEDC" }], CODES);
    expect(problems).toEqual([]);
    expect(byBranch.get("TMC")).toBe("TMEDC");
  });

  it("reports an unknown code and an empty one, and skips a blank branch", () => {
    const { byBranch, problems } = parseOrgMap([{ branch: "TMC", organization_code: "NOPE" }, { branch: "TSSH", organization_code: "" }, { branch: "", organization_code: "TMH" }], CODES);
    expect(problems).toHaveLength(2);
    expect(byBranch.size).toBe(0);
  });

  it("lists branches that employees use but the map lacks", () => {
    expect(unmappedBranches(["TMCH", "TMC", "TMC", "XYZ"], new Map([["TMCH", "TMH"]]))).toEqual(["TMC", "XYZ"]);
  });
});

describe("planStructure", () => {
  it("makes one department per organization, even for one legacy department used in two branches", () => {
    const plan = planStructure([row("TMCH", 2, "NURSING", 20, "ICU", 7, "STAFF NURSE", 30), row("TNC", 2, "NURSING", 20, "ICU", 7, "STAFF NURSE", 5)], ORG);
    expect(plan.departments.map((d) => d.key)).toEqual(["TMH|nursing", "TNC|nursing"]);
    expect(plan.sections.map((s) => s.key)).toEqual(["TMH|nursing|icu", "TNC|nursing|icu"]);
    expect(plan.designations.map((g) => g.key)).toEqual(["TMH|staffnurse", "TNC|staffnurse"]);
    expect(plan.departments[0]).toMatchObject({ name: "Nursing", usedBy: 30, legacyIds: ["2"] });
  });

  it("merges legacy rows whose normalized name is the same inside one organization", () => {
    const plan = planStructure([row("TMCH", 5, "OPD", 1, "Lab", 9, "TECHNICIAN"), row("TMCH", 6, "O.P.D ", 2, "LAB ", 10, "Technician")], ORG);
    expect(plan.departments).toHaveLength(1);
    expect(plan.departments[0].legacyIds).toEqual(["5", "6"]);
    expect(plan.sections[0].legacyIds).toEqual(["1", "2"]);
    expect(plan.designations[0].legacyIds).toEqual(["9", "10"]);
  });

  it("makes a section a child of its department and skips a missing section", () => {
    const plan = planStructure([row("TMCH", 1, "HR", null, "", 3, "Manager")], ORG);
    expect(plan.sections).toEqual([]);
    expect(plan.departments).toHaveLength(1);
    const withSection = planStructure([row("TMCH", 1, "HR", 8, "Payroll", 3, "Manager")], ORG);
    expect(withSection.sections[0].deptKey).toBe("TMH|hr");
  });

  it("counts people of an unmapped branch instead of planning them", () => {
    const plan = planStructure([row("XYZ", 1, "HR", 8, "Payroll", 3, "Manager", 4)], ORG);
    expect(plan.unmapped).toBe(4);
    expect(plan.departments).toEqual([]);
  });

  it("proper-cases names and keeps Malayalam", () => {
    const plan = planStructure([row("TMCH", 1, "ആരോഗ്യ വിഭാഗം", null, "", 3, "SENIOR  MANAGER")], ORG);
    expect(plan.departments[0].name).toBe("ആരോഗ്യ വിഭാഗം");
    expect(plan.designations[0].name).toBe("Senior Manager");
  });
});

describe("buildStructureLoad", () => {
  const IDS = new Map([["TMH", 1], ["TNC", 6]]);
  const planned = planStructure([row("TMCH", 2, "NURSING", 20, "ICU", 7, "STAFF NURSE"), row("TNC", 2, "NURSING", 20, "ICU", 7, "STAFF NURSE")], ORG);

  it("inserts everything into an empty organization", () => {
    const load = buildStructureLoad(planned, { departments: [], designations: [] }, IDS);
    expect(load.departmentInserts).toHaveLength(2);
    expect(load.sectionInserts).toHaveLength(2);
    expect(load.designationInserts).toHaveLength(2);
    expect(load.problems).toEqual([]);
  });

  it("reuses an existing department, section and designation by organization and normalized name, and inserts the rest", () => {
    const existing = {
      departments: [{ id: 50, organization_id: 1, parent_department_id: null, name: "Nursing" }, { id: 51, organization_id: 1, parent_department_id: 50, name: "I.C.U" }],
      designations: [{ id: 70, organization_id: 1, name: "Staff nurse" }],
    };
    const load = buildStructureLoad(planned, existing, IDS);
    expect(load.matched.get("TMH|nursing")).toBe(50);
    expect(load.matched.get("TMH|nursing|icu")).toBe(51);
    expect(load.matched.get("TMH|staffnurse")).toBe(70);
    expect(load.departmentInserts.map((d) => d.key)).toEqual(["TNC|nursing"]);
    expect(load.sectionInserts.map((s) => s.key)).toEqual(["TNC|nursing|icu"]);
  });

  it("does not match a department of another organization, nor a section under a different parent", () => {
    const existing = { departments: [{ id: 50, organization_id: 2, parent_department_id: null, name: "Nursing" }], designations: [] };
    const load = buildStructureLoad(planned, existing, IDS);
    expect(load.matched.size).toBe(0);
    expect(load.departmentInserts).toHaveLength(2);
  });

  it("is repeatable: everything matched means nothing to insert", () => {
    const existing = {
      departments: [
        { id: 50, organization_id: 1, parent_department_id: null, name: "Nursing" },
        { id: 51, organization_id: 1, parent_department_id: 50, name: "Icu" },
        { id: 60, organization_id: 6, parent_department_id: null, name: "Nursing" },
        { id: 61, organization_id: 6, parent_department_id: 60, name: "Icu" },
      ],
      designations: [{ id: 70, organization_id: 1, name: "Staff Nurse" }, { id: 71, organization_id: 6, name: "Staff Nurse" }],
    };
    const load = buildStructureLoad(planned, existing, IDS);
    expect([load.departmentInserts, load.sectionInserts, load.designationInserts].flat()).toEqual([]);
  });

  it("reports an unknown organization and a section whose department is not in the plan", () => {
    const load = buildStructureLoad({ departments: [{ orgCode: "ZZZ", key: "ZZZ|x", name: "X" }], sections: [{ orgCode: "TMH", deptKey: "TMH|gone", key: "TMH|gone|y", name: "Y" }], designations: [] }, { departments: [], designations: [] }, IDS);
    expect(load.problems).toHaveLength(2);
  });
});

describe("buildStructureLoad: a section named like its department is merged into it", () => {
  const planned = {
    departments: [{ key: "TMH|oncology", orgCode: "TMH", name: "Oncology" }],
    sections: [
      { key: "TMH|oncology|oncology", orgCode: "TMH", deptKey: "TMH|oncology", name: "ONCOLOGY" },
      { key: "TMH|oncology|ward", orgCode: "TMH", deptKey: "TMH|oncology", name: "Ward" },
    ],
    designations: [],
  };
  it("does not insert the same-name section, only the different one", () => {
    const load = buildStructureLoad(planned, { departments: [], designations: [] }, new Map([["TMH", 1]]));
    expect(load.mergedSections).toEqual([{ key: "TMH|oncology|oncology", deptKey: "TMH|oncology" }]);
    expect(load.sectionInserts.map((s) => s.name)).toEqual(["Ward"]);
  });
});
