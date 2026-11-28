import { describe, expect, it } from "vitest";
import { PAGE_SIZE, pageInfo, pageWindow, parsePage } from "@/lib/pagination";

describe("parsePage", () => {
  it("reads a whole number >= 1", () => {
    expect(parsePage("3")).toBe(3);
    expect(parsePage(7)).toBe(7);
    expect(parsePage(["4", "9"])).toBe(4);
  });

  it("falls back to page 1 for anything else - a bad ?page= never errors", () => {
    for (const bad of [undefined, null, "", "0", "-2", "abc", NaN, {}]) expect(parsePage(bad), String(bad)).toBe(1);
  });

  it("reads the leading whole number of text like '1.5x' (page 1)", () => {
    expect(parsePage("1.5x")).toBe(1);
  });

  it("caps an absurd page number", () => {
    expect(parsePage("99999999")).toBe(10_000);
  });
});

describe("pageWindow", () => {
  it("gives LIMIT and OFFSET as plain integers (safe to put in SQL text)", () => {
    expect(pageWindow(1)).toEqual({ limit: PAGE_SIZE, offset: 0 });
    expect(pageWindow(3)).toEqual({ limit: PAGE_SIZE, offset: PAGE_SIZE * 2 });
    for (const value of Object.values(pageWindow("2"))) expect(Number.isInteger(value)).toBe(true);
  });

  it("never allows a page size outside 1..200", () => {
    expect(pageWindow(1, 5000).limit).toBe(200);
    expect(pageWindow(1, 0).limit).toBe(PAGE_SIZE);
    expect(pageWindow(1, "x").limit).toBe(PAGE_SIZE);
  });
});

describe("pageInfo", () => {
  it("describes the middle page", () => {
    expect(pageInfo({ page: 2, pageSize: 50, total: 230 })).toEqual({ page: 2, pages: 5, from: 51, to: 100, total: 230, hasPrevious: true, hasNext: true });
  });

  it("describes the first, the last and an empty list", () => {
    expect(pageInfo({ page: 1, pageSize: 50, total: 230 })).toMatchObject({ from: 1, to: 50, hasPrevious: false, hasNext: true });
    expect(pageInfo({ page: 5, pageSize: 50, total: 230 })).toMatchObject({ from: 201, to: 230, hasPrevious: true, hasNext: false });
    expect(pageInfo({ page: 1, pageSize: 50, total: 0 })).toEqual({ page: 1, pages: 1, from: 0, to: 0, total: 0, hasPrevious: false, hasNext: false });
  });

  it("pulls a page past the end back to the last one", () => {
    expect(pageInfo({ page: 99, pageSize: 50, total: 120 })).toMatchObject({ page: 3, from: 101, to: 120, hasNext: false });
  });
});
