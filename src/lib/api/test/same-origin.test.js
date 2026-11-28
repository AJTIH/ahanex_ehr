import { describe, expect, it } from "vitest";
import { assertSameOrigin } from "@/lib/api/same-origin";

const req = (headers) => new Request("http://localhost:3000/api/files/upload", { method: "POST", headers });

describe("assertSameOrigin", () => {
  it.each([
    ["no browser headers (scripts, tests)", {}],
    ["same-origin fetch", { "sec-fetch-site": "same-origin" }],
    ["user typed the address", { "sec-fetch-site": "none" }],
    ["matching Origin", { origin: "http://localhost:3000", host: "localhost:3000" }],
  ])("allows %s", (_label, headers) => {
    expect(() => assertSameOrigin(req(headers))).not.toThrow();
  });

  it.each([
    ["cross-site", { "sec-fetch-site": "cross-site" }],
    ["same-site sibling", { "sec-fetch-site": "same-site" }],
    ["another origin", { origin: "https://evil.example.com", host: "localhost:3000" }],
    ["a malformed Origin", { origin: "not a url", host: "localhost:3000" }],
  ])("refuses %s", (_label, headers) => {
    expect(() => assertSameOrigin(req(headers))).toThrow(/Cross-site/);
  });
});
