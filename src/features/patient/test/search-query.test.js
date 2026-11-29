import { describe, expect, it } from "vitest";
import { parseSearchText } from "../rules/search-query";

describe("parseSearchText", () => {
  it("treats nothing as a plain browse", () => {
    expect(parseSearchText("")).toEqual({ kind: "NONE" });
    expect(parseSearchText("   ")).toEqual({ kind: "NONE" });
    expect(parseSearchText(undefined)).toEqual({ kind: "NONE" });
  });

  it("recognises a UHID, in any case", () => {
    expect(parseSearchText("uh0000123")).toEqual({ kind: "UHID", uhid: "UH0000123" });
    expect(parseSearchText("TMC00042")).toEqual({ kind: "UHID", uhid: "TMC00042" });
  });

  it("recognises the start of a mobile number and drops +91 and a leading 0", () => {
    expect(parseSearchText("98470")).toEqual({ kind: "MOBILE", mobilePrefix: "98470" });
    expect(parseSearchText("+91 98470 12345")).toEqual({ kind: "MOBILE", mobilePrefix: "9847012345" });
    expect(parseSearchText("098470")).toEqual({ kind: "MOBILE", mobilePrefix: "98470" });
  });

  it("refuses too few digits", () => {
    expect(parseSearchText("98")).toMatchObject({ kind: "TOO_SHORT" });
  });

  it("searches names by word prefixes, at least 3 letters each", () => {
    expect(parseSearchText("Ajith Arj")).toEqual({ kind: "NAME", nameTokens: ["ajith", "arj"] });
    expect(parseSearchText("K. R. Nair")).toMatchObject({ kind: "TOO_SHORT" });
    expect(parseSearchText("aj")).toMatchObject({ kind: "TOO_SHORT" });
  });

  it("keeps boolean search operators out of the name words", () => {
    expect(parseSearchText('+ajith -"arjun" *')).toEqual({ kind: "NAME", nameTokens: ["ajith", "arjun"] });
  });

  it("uses at most five name words", () => {
    expect(parseSearchText("one two three four five six seven").nameTokens).toHaveLength(5);
  });
});
