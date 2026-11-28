import { describe, expect, it } from "vitest";
import { FALLBACK_REASON, entryText, groupEntries, groupSkips, reasonText } from "@/features/leave-balance/constants/credit-reasons";
import { SKIP_REASONS } from "@/features/leave-balance/constants/leave-balance-constants";

describe("reasonText", () => {
  it("gives a plain sentence for every reason the preview can return", () => {
    expect(reasonText("CATEGORY_NOT_ALLOWED")).toBe("This category does not get this leave");
    expect(reasonText("NOT_A_CREDIT_MODE")).toBe("Allowed, no monthly credit");
    expect(reasonText("BELOW_MIN_SERVICE")).toBe("Not enough service yet");
    expect(reasonText("AT_MAX_BALANCE")).toBe("At the maximum balance");
    expect(reasonText("DOCTORS_ONLY")).toBe("Not credited yet (doctors only)");
    expect(reasonText("INACTIVE_TYPE")).toBe("This leave type is inactive");
    expect(reasonText("NOT_ELIGIBLE")).toBe("Not eligible for this leave type");
    expect(reasonText("LEDGER_OUT_OF_STEP")).toBe("The leave already posted does not match this employee's terms. Ask an administrator to review it.");
  });

  it("every reason planPosting can return has its own sentence (none falls back to 'Not credited')", () => {
    // GENDER and ESI_EXCLUDED are reported by the service as NOT_ELIGIBLE; ALREADY_CREDITED is only counted.
    const shown = SKIP_REASONS.filter((code) => !["GENDER", "ESI_EXCLUDED", "ALREADY_CREDITED"].includes(code));
    for (const code of shown) expect(reasonText(code)).not.toBe(FALLBACK_REASON);
  });

  it("names the policy's crediting start date, or says 'before the crediting start date' without one", () => {
    expect(reasonText("BEFORE_ACCRUAL_START", "1 Jan 2027")).toBe("Crediting starts on 1 Jan 2027");
    expect(reasonText("BEFORE_ACCRUAL_START")).toBe("Before the crediting start date");
  });

  it("falls back to the neutral 'Not credited' for an unknown code, and never reveals the hidden reasons", () => {
    expect(reasonText("SOMETHING_NEW")).toBe(FALLBACK_REASON);
    expect(FALLBACK_REASON).toBe("Not credited");
    // The service never returns these two (it reports NOT_ELIGIBLE instead); if one ever slipped through it must not get its own wording.
    expect(reasonText("ESI_EXCLUDED")).toBe(FALLBACK_REASON);
    expect(reasonText("GENDER")).toBe(FALLBACK_REASON);
    expect(reasonText("toString")).toBe(FALLBACK_REASON);
  });
});

describe("entryText", () => {
  it("writes a credit as 'CL +1.0 on 20 Jan 2027'", () => {
    expect(entryText({ code: "CL", days: "1.0", entryKind: "CREDIT" }, "20 Jan 2027")).toBe("CL +1.0 on 20 Jan 2027");
  });

  it("writes a lapse with its minus sign and a carry-forward with a plus", () => {
    expect(entryText({ code: "EL", days: "-12.0", entryKind: "LAPSE" }, "5 Jan 2027")).toBe("EL lapses -12.0 on 5 Jan 2027");
    expect(entryText({ code: "EL", days: "3.0", entryKind: "CARRY_FORWARD" }, "5 Jan 2027")).toBe("EL carried forward +3.0 on 5 Jan 2027");
  });

  it("copes with a leave type that has no code", () => {
    expect(entryText({ code: null, days: "1.0", entryKind: "CREDIT" }, "20 Jan 2027")).toBe("Leave +1.0 on 20 Jan 2027");
  });
});

describe("groupEntries", () => {
  const fmt = (day) => `d${day.slice(-2)}`;
  const row = (day, patch = {}) => ({ leaveTypeId: 7, code: "CL", days: "1.0", entryKind: "CREDIT", effectiveOn: `2027-01-${day}`, ...patch });

  it("leaves a single row as the plain entry text", () => {
    expect(groupEntries([row("20")], fmt)).toEqual([{ key: "7|CREDIT", label: "CL", quantity: "+1.0", detail: "on d20", tone: "credit", text: "CL +1.0 on d20" }]);
  });

  it("joins the rows of one leave type and kind: total days, how many, first and last day", () => {
    expect(groupEntries([row("20"), row("05"), row("12", { days: "0.5" })], fmt)).toEqual([
      { key: "7|CREDIT", label: "CL", quantity: "+2.5", detail: "· 3 entries, d05 – d20", tone: "credit", text: "CL +2.5 · 3 entries, d05 – d20" },
    ]);
  });

  it("hands the screen the parts of the line: name, quantity, detail and the kind's tone", () => {
    expect(groupEntries([row("20")], fmt)[0]).toMatchObject({ label: "CL", quantity: "+1.0", detail: "on d20", tone: "credit" });
    expect(groupEntries([row("01", { days: "-12.0", entryKind: "LAPSE" })], fmt)[0]).toMatchObject({ label: "CL lapses", quantity: "-12.0", tone: "lapse" });
    expect(groupEntries([row("01", { days: "3.0", entryKind: "CARRY_FORWARD" })], fmt)[0]).toMatchObject({ label: "CL carried forward", quantity: "+3.0", tone: "carry" });
  });

  it("adds the days as exact decimals, not floats", () => {
    expect(groupEntries([row("01", { days: "0.1" }), row("02", { days: "0.2" })], fmt)[0].text).toBe("CL +0.3 · 2 entries, d01 – d02");
  });

  it("names one day once, and keeps a minus sign for lapses", () => {
    expect(groupEntries([row("01", { days: "-6.0", entryKind: "LAPSE" }), row("01", { days: "-6.0", entryKind: "LAPSE" })], fmt)[0].text).toBe("CL lapses -12.0 · 2 entries, d01");
  });

  it("keeps leave types and kinds apart, in the order they first appear", () => {
    const groups = groupEntries([row("01"), row("01", { leaveTypeId: 8, code: "SL" }), row("02", { entryKind: "LAPSE", days: "-1.0" })], fmt);
    expect(groups.map((g) => g.key)).toEqual(["7|CREDIT", "8|CREDIT", "7|LAPSE"]);
  });
});

describe("groupSkips", () => {
  it("makes one line per reason and lists every leave type that shares it", () => {
    const lines = groupSkips([
      { code: "CL", reason: "BELOW_MIN_SERVICE" },
      { code: "SL", reason: "BELOW_MIN_SERVICE" },
      { code: "ML", reason: "AT_MAX_BALANCE" },
    ]);
    expect(lines.map((l) => l.text)).toEqual(["CL, SL: Not enough service yet", "ML: At the maximum balance"]);
  });

  it("writes a reason with no leave type code without a prefix, and passes the crediting start date through", () => {
    expect(groupSkips([{ code: null, reason: "NOT_ELIGIBLE" }])[0].text).toBe("Not eligible for this leave type");
    expect(groupSkips([{ code: "CL", reason: "BEFORE_ACCRUAL_START" }], "1 Jan 2027")[0].text).toBe("CL: Crediting starts on 1 Jan 2027");
  });
});
