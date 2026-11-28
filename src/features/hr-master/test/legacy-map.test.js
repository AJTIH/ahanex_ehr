import { describe, expect, it } from "vitest";
import { LEGACY_MAP, LOAD_ORDER, SPECIALIZATION_CANDIDATES } from "@/features/hr-master/import/legacy-map";

const KEYS = [
  "salutations", "blood-groups", "religions", "nationalities", "states", "districts", "localities", "education-levels", "qualifications",
  "courses", "specializations", "boards", "universities", "registration-councils", "banks", "grades", "doctor-types", "staff-groups",
];
const SAFE = /^[a-z][a-z0-9_]*$/;

describe("LEGACY_MAP", () => {
  it("has exactly the 18 masters", () => {
    expect(Object.keys(LEGACY_MAP).sort()).toEqual([...KEYS].sort());
    expect([...LOAD_ORDER].sort()).toEqual([...KEYS].sort());
  });

  it("uses only identifier-safe table and column names", () => {
    for (const [key, map] of Object.entries(LEGACY_MAP)) {
      for (const value of [map.table, map.idCol, map.nameCol, map.parentCol, map.extraCol].filter(Boolean)) expect(SAFE.test(value), `${key}: ${value}`).toBe(true);
      for (const { table, column } of map.usage) expect(SAFE.test(table) && SAFE.test(column), `${key}: ${table}.${column}`).toBe(true);
    }
    for (const candidate of SPECIALIZATION_CANDIDATES) for (const value of Object.values(candidate)) expect(SAFE.test(value)).toBe(true);
  });

  it("points every parentKey at another master that is loaded earlier", () => {
    for (const [key, map] of Object.entries(LEGACY_MAP)) {
      if (!map.parentKey) continue;
      expect(LEGACY_MAP[map.parentKey], key).toBeDefined();
      expect(map.parentCol, key).toBeTruthy();
      expect(LOAD_ORDER.indexOf(map.parentKey), key).toBeLessThan(LOAD_ORDER.indexOf(key));
    }
  });
});
