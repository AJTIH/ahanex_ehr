import { describe, expect, it } from "vitest";
import { buildSheetModel, toneOfCode } from "../rules/sheet-model";

const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
const row = (date, statusCode, extra = {}) => ({ date, statusCode, status: "X", leave: null, codeLabel: null, ...extra });

describe("buildSheetModel", () => {
  it("has 30 day columns for November 2026 and 1 Nov is a Sunday", () => {
    const model = buildSheetModel({ month: "2026-11", days, people: [] }, { scopeText: "All" });
    expect(model.dayColumns).toHaveLength(30);
    expect(model.dayColumns[0]).toEqual({ date: "2026-11-01", day: 1, weekday: "Sun" });
    expect(model.monthLabel).toBe("November 2026");
  });

  it("lists only the codes used in the legend, with their words", () => {
    const people = [{ empNo: "4516", fullName: "A", departmentName: "D", month: { rows: [row("2026-11-01", "WOFF"), row("2026-11-02", "P")] } }];
    const model = buildSheetModel({ month: "2026-11", days, people });
    expect(model.legend).toEqual([{ code: "P", label: "Present" }, { code: "WOFF", label: "Weekly off" }]);
    expect(model.rows[0].cells[0]).toMatchObject({ code: "WOFF", tone: "off" });
    expect(model.rows[0].totals.OFF).toBe(1);
  });

  it("a person outside employment all month gets blank cells and no totals", () => {
    const model = buildSheetModel({ month: "2026-11", days, people: [{ empNo: "1", fullName: "B", departmentName: null, month: null }] });
    expect(model.rows[0].cells.every((c) => c.code === "")).toBe(true);
    expect(model.rows[0].totals).toBeNull();
  });

  it("tones", () => {
    expect(toneOfCode("A")).toBe("danger");
    expect(["LC", "HD", "EGHD", "HP"].map((c) => toneOfCode(c))).toEqual(["warn", "warn", "warn", "warn"]);
    expect(["WOFF", "NOFF", "COFF", "H"].map((c) => toneOfCode(c))).toEqual(["off", "off", "off", "off"]);
    expect(toneOfCode("CL", true)).toBe("leave");
    expect(toneOfCode("P")).toBe("none");
  });
});
