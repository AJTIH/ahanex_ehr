import { beforeEach, describe, expect, it } from "vitest";
import { TOKEN_TTL_SECONDS, consumeDownloadToken, issueDownloadToken } from "@/lib/storage/download-token";

const env = { FILE_TOKEN_SECRET: "x".repeat(40) };
const who = { userId: 7, sessionId: 99 };
const NOW = 1_700_000_000_000;
let counter = 0;

// A unique user per test keeps the in-memory "used" set from leaking between tests.
beforeEach(() => {
  counter += 1;
});
const issue = (extra = {}) =>
  issueDownloadToken({ fileId: 5, userId: 7, sessionId: 99, ...extra }, { now: NOW, env });
const consume = (token, who2 = who, now = NOW + 1000, e = env) => consumeDownloadToken(token, who2, { now, env: e });

describe("download tokens", () => {
  it("returns the file id for the right user and session", () => {
    expect(consume(issue())).toEqual({ fileId: 5, mode: "download" });
    expect(consume(issue({ mode: "view" }))).toEqual({ fileId: 5, mode: "view" });
  });

  it("is one-time: the second use is refused", () => {
    const token = issue();
    consume(token);
    expect(() => consume(token)).toThrow(/not valid or has expired/);
  });

  it("expires after the TTL", () => {
    expect(TOKEN_TTL_SECONDS).toBe(60);
    expect(() => consume(issue(), who, NOW + 61_000)).toThrow(/expired/);
  });

  it("is refused for another user or another session", () => {
    expect(() => consume(issue(), { userId: 8, sessionId: 99 })).toThrow(/not valid/);
    expect(() => consume(issue(), { userId: 7, sessionId: 100 })).toThrow(/not valid/);
  });

  it("is refused when the body or signature is altered", () => {
    const [body, signature] = issue().split("~");
    const forged = Buffer.from(JSON.stringify({ f: 999, u: 7, s: 99, m: "download", e: NOW + 60_000, j: "x" })).toString("base64url");
    expect(() => consume(`${forged}~${signature}`)).toThrow(/not valid/);
    expect(() => consume(`${body}~${signature.slice(0, -2)}AA`)).toThrow(/not valid/);
    expect(() => consume(`${body}~`)).toThrow(/not valid/);
  });

  it("is refused when signed with a different secret", () => {
    const token = issueDownloadToken({ fileId: 5, userId: 7, sessionId: 99 }, { now: NOW, env: { FILE_TOKEN_SECRET: "y".repeat(40) } });
    expect(() => consume(token)).toThrow(/not valid/);
  });

  it.each(["", null, undefined, "garbage", "a~b~c", "not-base64~@@@", "body.sig"])("rejects malformed input %j", (token) => {
    expect(() => consume(token)).toThrow(/not valid/);
  });

  it("refuses to run without a strong secret", () => {
    expect(() => issueDownloadToken({ fileId: 1, userId: 1, sessionId: 1 }, { env: {} })).toThrow(/FILE_TOKEN_SECRET/);
    expect(() => issueDownloadToken({ fileId: 1, userId: 1, sessionId: 1 }, { env: { FILE_TOKEN_SECRET: "short" } })).toThrow(/32/);
    void counter;
  });
});
