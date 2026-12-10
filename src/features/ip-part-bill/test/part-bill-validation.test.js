import { describe, expect, it } from "vitest";
import { upToSchema } from "../validations/part-bill-validation.js";

describe("part bill address-bar values", () => {
  it("reads the up-to date as text, the first one when repeated, and never throws on a bad value", () => {
    expect(upToSchema.parse({ upTo: " 2026-12-04 " }).upTo).toBe("2026-12-04");
    expect(upToSchema.parse({ upTo: ["2026-12-04", "2026-12-05"] }).upTo).toBe("2026-12-04");
    expect(upToSchema.parse({}).upTo).toBeUndefined();
    expect(upToSchema.parse({ upTo: 5 }).upTo).toBeUndefined();
    expect(upToSchema.parse({ upTo: "x".repeat(40) }).upTo).toBeUndefined();
  });
});
