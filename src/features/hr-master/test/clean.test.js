import { describe, expect, it } from "vitest";
import { classifyIssues, dedupeKey, groupDuplicates, normalizeName, properCase, proposeName } from "@/features/hr-master/import/clean";

describe("normalizeName", () => {
  it("trims, collapses inner spaces and drops trailing punctuation", () => {
    expect(normalizeName("  EDANAD  ")).toBe("EDANAD");
    expect(normalizeName("KANNAN  KARA ")).toBe("KANNAN KARA");
    expect(normalizeName("MHA ")).toBe("MHA");
    expect(normalizeName("NA.")).toBe("NA");
    expect(normalizeName(null)).toBe("");
  });
});

describe("properCase", () => {
  it("keeps known abbreviations and lower-cases small words", () => {
    expect(properCase("BSC NURSING")).toBe("BSc Nursing");
    expect(properCase("MASTER OF COMPUTER APPLICATION")).toBe("Master of Computer Application");
    expect(properCase("KERALA NURSING COUNCIL")).toBe("Kerala Nursing Council");
  });

  it("reads an unknown short all-caps word as an abbreviation but not an ordinary word", () => {
    expect(properCase("BCA")).toBe("BCA");
    expect(properCase("LAW")).toBe("Law");
    expect(properCase("MVSC")).toBe("MVSC");
    expect(properCase("PHARM")).toBe("Pharm");
    expect(properCase("ADVERTISING/MASS COMMUNICATION")).toBe("Advertising/Mass Communication");
  });

  it("does not turn a mixed-case word into an abbreviation", () => {
    expect(properCase("Ms")).toBe("Ms");
    expect(properCase("Mrs")).toBe("Mrs");
  });

  it("keeps Malayalam text unchanged", () => {
    expect(properCase("കൊല്ലം")).toBe("കൊല്ലം");
  });
});

describe("dedupeKey", () => {
  it("ignores case, spaces and punctuation", () => {
    expect(dedupeKey("B.A")).toBe(dedupeKey("BA"));
    expect(dedupeKey("IB(INTERNATIONAL BACCALAUREATE)")).toBe(dedupeKey("IB (INTERNATIONAL BACCALAUREATE)"));
    expect(dedupeKey("EDANAD ")).toBe(dedupeKey("Edanad"));
  });

  it("matches the column collation: Latin accents are ignored", () => {
    expect(dedupeKey("Pondichéry")).toBe(dedupeKey("Pondichery"));
  });

  it("keeps the vowel signs of Malayalam, so different names never share a key", () => {
    expect(dedupeKey("കൊല്ലം")).not.toBe(dedupeKey("കോല്ലം"));
    expect(dedupeKey("കൊല്ലം")).not.toBe(dedupeKey("കല്ലം"));
    expect(dedupeKey("കൊല്ലം")).toBe(dedupeKey("കൊല്ലം "));
  });
});

describe("groupDuplicates", () => {
  it("groups the same name under the same parent only", () => {
    const rows = [
      { id: 1, name: "AGRICULTURE", parentId: 1 },
      { id: 2, name: "AGRICULTURE", parentId: 2 },
      { id: 3, name: "AGRICULTURE ", parentId: 1 },
      { id: 4, name: "ARCHITECTURE", parentId: 1 },
    ];
    const groups = groupDuplicates(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0].parentId).toBe(1);
    expect(groups[0].members.map((m) => m.id)).toEqual([1, 3]);
  });

  it("ignores rows whose name has no letters or digits", () => {
    expect(groupDuplicates([{ id: 1, name: "--" }, { id: 2, name: "  " }])).toEqual([]);
  });
});

describe("classifyIssues", () => {
  it("names what is untidy", () => {
    expect(classifyIssues("EDANAD ")).toEqual(expect.arrayContaining(["padded", "all_caps"]));
    expect(classifyIssues("A  B")).toContain("double_space");
    expect(classifyIssues("NA.")).toContain("trailing_punctuation");
    expect(classifyIssues("   ")).toEqual(["empty"]);
    expect(classifyIssues("Edanad")).toEqual([]);
  });
});

describe("proposeName", () => {
  it("fixes known spelling mistakes", () => {
    expect(proposeName("CONFORMATION")).toMatchObject({ proposed: "Confirmation", fixedBySpelling: true });
    expect(proposeName("PERMENENT DOC")).toMatchObject({ proposed: "Permanent Doc", fixedBySpelling: true });
  });

  it("only proper-cases a name that has no known mistake", () => {
    expect(proposeName("GOVINDA PURAM ")).toMatchObject({ proposed: "Govinda Puram", fixedBySpelling: false });
  });
});
