import { describe, expect, it } from "vitest";
import { allergenWords, allergyMatches, liveFromConsultation, liveFromForm } from "../rules/consultation-live";

describe("liveFromConsultation", () => {
  it("is empty before the consultation starts", () => {
    const l = liveFromConsultation(null);
    expect(l).toMatchObject({ vitalsCount: 0, rxCount: 0, requestCount: 0, hasAdmission: false, followUpDate: null });
    expect(l.diagnoses).toEqual([]);
  });

  it("counts the saved vitals, medicines and requests (investigations and procedures together)", () => {
    const l = liveFromConsultation({ bpSystolic: 120, bpDiastolic: 80, pulse: 72, diagnoses: ["Fever"], prescriptions: [{ medicineName: "Paracetamol" }], investigations: [{}, {}], procedures: [{}], admission: { priority: "ROUTINE" }, followUpDate: "2026-12-20" });
    expect(l).toMatchObject({ vitalsCount: 3, rxCount: 1, requestCount: 3, hasAdmission: true, followUpDate: "2026-12-20" });
    expect(l.vitals[0]).toEqual(["BP", "120/80"]);
  });
});

describe("liveFromForm", () => {
  it("reads the form's text values and names a stock medicine by its item", () => {
    const l = liveFromForm({ pulse: "70", diagnoses: [{ text: " Cough " }, { text: "" }], prescriptions: [{ itemId: "5", medicineName: "" }], investigations: [], procedures: [], admission: null, advice: "Rest" }, (id) => (id === "5" ? "Amoxicillin" : ""));
    expect(l.diagnoses).toEqual(["Cough"]);
    expect(l.rxNames).toEqual(["Amoxicillin"]);
    expect(l.vitalsCount).toBe(1);
    expect(l.hasAdvice).toBe(true);
  });
});

describe("medicine allergy hint", () => {
  it("takes the meaningful words of the allergy", () => {
    expect(allergenWords("Penicillin, sulfa drugs")).toEqual(["penicillin", "sulfa"]);
    expect(allergenWords(null)).toEqual([]);
  });

  it("flags a prescribed medicine whose name has an allergy word", () => {
    expect(allergyMatches(["Penicillin V 250", "Paracetamol"], ["penicillin"])).toEqual([{ medicine: "Penicillin V 250", word: "penicillin" }]);
    expect(allergyMatches(["Paracetamol"], ["penicillin"])).toEqual([]);
  });
});
