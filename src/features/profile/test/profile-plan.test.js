import { describe, expect, it } from "vitest";
import { assertSelectOnly } from "@/features/hr-master/import/sql-guard";
import { ALL_PROFILE_QUERIES } from "../import/profile-queries";
import { buildProfileWrites, mergePlansForPerson, planLanguages, planProfile } from "../import/profile-plan";

const TODAY = "2026-11-22";
const SALUTATIONS = new Map([[2, "M"], [3, "F"], [4, "C"]]);
const row = (patch = {}) => ({
  em_id: 10, em_salutation: 3, em_gender: 2, dob: "1990-04-12", em_phone: "0484 123456", hrm_religion: 1, blood_slno: 2, update_date: "2026-01-01 10:00:00",
  addressPermnt1: "House 1", addressPermnt2: "Road 2", hrm_pin1: "682555", em_region: 5,
  addressPresent1: "House 1", addressPresent2: "Road 2", hrm_pin2: "682555", hrm_region2: 5, ...patch,
});
const codes = (plan) => plan.issues.map((i) => i.code);

describe("the legacy queries", () => {
  it("are SELECT-only", () => {
    for (const sql of ALL_PROFILE_QUERIES) expect(() => assertSelectOnly(sql)).not.toThrow();
  });
});

describe("planProfile", () => {
  it("maps gender 1 to MALE and 2 to FEMALE, anything else to empty plus an issue", () => {
    expect(planProfile(row({ em_gender: 1, em_salutation: 2 }), SALUTATIONS, TODAY).profile.gender).toBe("MALE");
    expect(planProfile(row({ em_gender: 2 }), SALUTATIONS, TODAY).profile.gender).toBe("FEMALE");
    const odd = planProfile(row({ em_gender: 3 }), SALUTATIONS, TODAY);
    expect(odd.profile.gender).toBeNull();
    expect(codes(odd)).toContain("unknown_gender");
  });

  it("a salutation that contradicts the code is flagged, and the code still wins", () => {
    const plan = planProfile(row({ em_gender: 1, em_salutation: 3 }), SALUTATIONS, TODAY);
    expect(plan.profile.gender).toBe("MALE");
    expect(codes(plan)).toContain("gender_salutation_mismatch");
    expect(codes(planProfile(row({ em_salutation: 4 }), SALUTATIONS, TODAY))).not.toContain("gender_salutation_mismatch");
  });

  it("refuses a date of birth before 1900, in the future, or missing", () => {
    for (const dob of ["1899-12-31", "2027-01-01", null]) {
      const plan = planProfile(row({ dob }), SALUTATIONS, TODAY);
      expect(plan.profile.dateOfBirth).toBeNull();
      expect(codes(plan)).toContain("bad_dob");
    }
    expect(planProfile(row(), SALUTATIONS, TODAY).profile.dateOfBirth).toBe("1990-04-12");
  });

  it("keeps a phone of up to 20 characters and drops a longer one", () => {
    expect(planProfile(row({ em_phone: "  0484   123456 " }), SALUTATIONS, TODAY).profile.phone).toBe("0484 123456");
    expect(planProfile(row({ em_phone: "" }), SALUTATIONS, TODAY).profile.phone).toBeNull();
    const long = planProfile(row({ em_phone: "1".repeat(21) }), SALUTATIONS, TODAY);
    expect(long.profile.phone).toBeNull();
    expect(codes(long)).toContain("bad_phone");
  });

  it("stores a malformed PIN as empty with an issue and keeps the address", () => {
    for (const pin of ["68255", "6825551"]) {
      const plan = planProfile(row({ hrm_pin1: pin }), SALUTATIONS, TODAY);
      expect(plan.addresses.find((a) => a.kind === "PERMANENT")).toMatchObject({ pincode: null, line1: "House 1" });
      expect(codes(plan)).toContain("bad_pin_PERMANENT");
    }
    expect(planProfile(row(), SALUTATIONS, TODAY).addresses[0].pincode).toBe("682555");
  });

  it("omits only the address whose first line is empty", () => {
    const plan = planProfile(row({ addressPermnt1: "   " }), SALUTATIONS, TODAY);
    expect(plan.addresses.map((a) => a.kind)).toEqual(["PRESENT"]);
    expect(codes(plan)).toContain("empty_address_PERMANENT");
  });

  it("identical permanent and present addresses give two entries; a zero locality is null", () => {
    expect(planProfile(row(), SALUTATIONS, TODAY).addresses).toHaveLength(2);
    expect(planProfile(row({ em_region: 0 }), SALUTATIONS, TODAY).addresses[0].localityLegacyId).toBeNull();
  });
});

describe("planLanguages", () => {
  it("returns only languages with a flag set", () => {
    expect(planLanguages({ hindi_speak: 1 })).toEqual([{ language: "HINDI", canRead: false, canWrite: false, canSpeak: true }]);
    expect(planLanguages({ malayalam_read: 0, hindi_speak: 0 })).toEqual([]);
  });
});

const plan = (emId, updatedAt, patch = {}) => ({
  emId, updatedAt,
  profile: { dateOfBirth: "1990-04-12", gender: "FEMALE", religionLegacyId: 1, bloodLegacyId: 2, phone: "0484 1", ...patch.profile },
  addresses: patch.addresses ?? [{ kind: "PERMANENT", line1: "A", line2: null, pincode: "682555", localityLegacyId: 5 }],
  languages: patch.languages ?? [], issues: patch.issues ?? [],
});

describe("mergePlansForPerson", () => {
  it("the newer plan wins and a differing field is listed with em_ids only", () => {
    const merged = mergePlansForPerson([plan(1, "2020-01-01 00:00:00"), plan(2, "2025-01-01 00:00:00", { profile: { dateOfBirth: "1991-01-01" } })]);
    expect(merged.profile.dateOfBirth).toBe("1991-01-01");
    expect(merged.conflicts).toContainEqual({ field: "dateOfBirth", emIds: [2, 1] });
  });

  it("an empty field of the winner is filled from the older plan without a conflict", () => {
    const merged = mergePlansForPerson([plan(1, "2020-01-01 00:00:00"), plan(2, "2025-01-01 00:00:00", { profile: { phone: null } })]);
    expect(merged.profile.phone).toBe("0484 1");
    expect(merged.conflicts.map((c) => c.field)).not.toContain("phone");
  });

  it("equal update times: the higher em_id wins", () => {
    const merged = mergePlansForPerson([plan(1, "2025-01-01 00:00:00"), plan(2, "2025-01-01 00:00:00", { profile: { gender: "MALE" } })]);
    expect(merged.profile.gender).toBe("MALE");
  });

  it("languages are OR-merged per language", () => {
    const merged = mergePlansForPerson([
      plan(1, "2020-01-01 00:00:00", { languages: [{ language: "HINDI", canRead: true, canWrite: false, canSpeak: false }] }),
      plan(2, "2025-01-01 00:00:00", { languages: [{ language: "HINDI", canRead: false, canWrite: false, canSpeak: true }, { language: "TAMIL", canRead: true, canWrite: true, canSpeak: true }] }),
    ]);
    expect(merged.languages).toContainEqual({ language: "HINDI", canRead: true, canWrite: false, canSpeak: true });
    expect(merged.languages).toHaveLength(2);
  });
});

describe("buildProfileWrites", () => {
  const maps = { religionIdByLegacy: new Map([[1, 11]]), bloodIdByLegacy: new Map([[2, 22]]), localityByLegacy: new Map([[5, { id: 55, districtId: 7, stateId: 3 }]]) };

  it("replaces legacy ids with CHAMS ids and takes district and state from the locality", () => {
    const out = buildProfileWrites(mergePlansForPerson([plan(1, "2020-01-01 00:00:00", { languages: [{ language: "HINDI", canRead: true, canWrite: false, canSpeak: false }] })]), maps);
    expect(out.profile).toMatchObject({ religion_id: 11, blood_group_id: 22, gender: "FEMALE", date_of_birth: "1990-04-12" });
    expect(out.addresses[0]).toMatchObject({ kind: "PERMANENT", locality_id: 55, district_id: 7, state_id: 3 });
    expect(out.languages).toEqual([{ language_code: "HINDI", can_read: 1, can_write: 0, can_speak: 0 }]);
  });

  it("an unknown locality, religion or blood group becomes null with an issue", () => {
    const none = { religionIdByLegacy: new Map(), bloodIdByLegacy: new Map(), localityByLegacy: new Map() };
    const out = buildProfileWrites(mergePlansForPerson([plan(1, "2020-01-01 00:00:00")]), none);
    expect(out.addresses[0]).toMatchObject({ locality_id: null, district_id: null, state_id: null });
    expect(out.profile).toMatchObject({ religion_id: null, blood_group_id: null });
    expect(out.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["unmapped_locality_PERMANENT", "unmapped_religion", "unmapped_blood_group"]));
  });
});
