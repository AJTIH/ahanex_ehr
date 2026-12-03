import { describe, expect, it } from "vitest";
import { CHART_SECTIONS, SECTION_ORDER, snake } from "../constants/chart-sections.js";
import { closeSchema, entrySchemas } from "../validations/chart-validation.js";

describe("the section list", () => {
  it("has a schema, a table and a right for every section, and lists only fields it has", () => {
    for (const key of SECTION_ORDER) {
      const s = CHART_SECTIONS[key];
      expect(entrySchemas[key], key).toBeTruthy();
      expect(s.table, key).toMatch(/^ip_[a-z_]+$/);
      expect(s.right, key).toMatch(/^IP\.[A-Z]+\.ADD$/);
      const names = [...s.fields.map((f) => f.name), ...(s.derived ?? []).map((d) => d.name)];
      for (const c of s.list) expect(names, `${key}.${c}`).toContain(c);
    }
  });
  it("turns a field name into its column", () => {
    expect(snake("temperatureC")).toBe("temperature_c");
    expect(snake("rbsMgDl")).toBe("rbs_mg_dl");
    expect(snake("needsAssistance")).toBe("needs_assistance");
  });
});

describe("vitals", () => {
  const parse = (v) => entrySchemas.vitals.safeParse({ recordedDate: "", recordedTime: "", ...v });
  it("needs at least one value, and each inside its range", () => {
    expect(parse({}).success).toBe(false);
    expect(parse({ pulse: "88" }).success).toBe(true);
    expect(parse({ temperatureC: "37.2" }).data.temperatureC).toBe(37.2);
    expect(parse({ pulse: "400" }).success).toBe(false);
    expect(parse({ temperatureC: "37.25" }).success).toBe(false);
    expect(parse({ painScore: "11" }).success).toBe(false);
  });
  it("takes the date and the time together, or neither", () => {
    expect(entrySchemas.vitals.safeParse({ pulse: "80", recordedDate: "2026-12-05", recordedTime: "" }).success).toBe(false);
    expect(entrySchemas.vitals.safeParse({ pulse: "80", recordedDate: "2026-12-05", recordedTime: "08:30" }).success).toBe(true);
  });
});

describe("other sections", () => {
  it("intake and output: the kind must fit the direction", () => {
    const base = { amountMl: "250", recordedDate: "", recordedTime: "" };
    expect(entrySchemas.intakeOutput.safeParse({ ...base, direction: "IN", kind: "ORAL" }).success).toBe(true);
    expect(entrySchemas.intakeOutput.safeParse({ ...base, direction: "IN", kind: "URINE" }).success).toBe(false);
    expect(entrySchemas.intakeOutput.safeParse({ ...base, direction: "OUT", kind: "IV" }).success).toBe(false);
    expect(entrySchemas.intakeOutput.safeParse({ ...base, direction: "OUT", kind: "OTHER" }).success).toBe(true);
    expect(entrySchemas.intakeOutput.safeParse({ ...base, amountMl: "0", direction: "IN", kind: "ORAL" }).success).toBe(false);
  });
  it("a round needs findings; a nursing note needs the shift and the note", () => {
    expect(entrySchemas.doctorRounds.safeParse({ findings: " ", plan: "", recordedDate: "", recordedTime: "" }).success).toBe(false);
    expect(entrySchemas.doctorRounds.parse({ findings: "Improving", plan: "", recordedDate: "", recordedTime: "" }).plan).toBeNull();
    expect(entrySchemas.nursingNotes.safeParse({ shift: "DAWN", note: "x", recordedDate: "", recordedTime: "" }).success).toBe(false);
  });
  it("a diet order needs the diet and the start date; a care plan item a problem and an intervention", () => {
    expect(entrySchemas.diet.safeParse({ dietType: "DIABETIC", startDate: "2026-12-05", instructions: "" }).success).toBe(true);
    expect(entrySchemas.diet.safeParse({ dietType: "DIABETIC", startDate: "", instructions: "" }).success).toBe(false);
    expect(entrySchemas.carePlan.safeParse({ problem: "Pain", goal: "", intervention: "" }).success).toBe(false);
  });
  it("fall risk takes the four ticks (default none)", () => {
    expect(entrySchemas.fallRisk.parse({ recordedDate: "", recordedTime: "" })).toMatchObject({ fallHistory: false, dizziness: false });
  });
  it("closing takes an optional note", () => {
    expect(closeSchema.parse({ note: "  " }).note).toBeNull();
    expect(closeSchema.parse({ note: " Diet changed " }).note).toBe("Diet changed");
  });
});
