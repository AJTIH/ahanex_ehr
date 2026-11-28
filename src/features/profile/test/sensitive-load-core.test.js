import { describe, expect, it } from "vitest";
import { assertEncryptionReady, loadSensitive, summariseStats } from "../../../../scripts/hr-import/sensitive-load-core.mjs";
import { planSensitive } from "../import/sensitive-plan";

const REAL_LOOKING_KEY = Buffer.alloc(32, 13).toString("base64"); // a test key, not the published dev key
const DEV_KEY = Buffer.alloc(32, 11).toString("base64");

describe("assertEncryptionReady", () => {
  it("refuses a missing key, a malformed key and the published development key, and never repeats the key", () => {
    expect(() => assertEncryptionReady({})).toThrow(/not set/);
    expect(() => assertEncryptionReady({ PROFILE_ENCRYPTION_KEY: "not-base64!!" })).toThrow(/not a valid key/);
    expect(() => assertEncryptionReady({ PROFILE_ENCRYPTION_KEY: Buffer.alloc(16, 1).toString("base64") })).toThrow(/not a valid key/);
    let message = "";
    try {
      assertEncryptionReady({ PROFILE_ENCRYPTION_KEY: DEV_KEY, NODE_ENV: "test" });
    } catch (error) {
      message = error.message;
    }
    expect(message).toMatch(/development key/);
    expect(message).not.toContain(DEV_KEY);
  });

  it("accepts a valid non-development key", () => {
    expect(() => assertEncryptionReady({ PROFILE_ENCRYPTION_KEY: REAL_LOOKING_KEY, NODE_ENV: "test" })).not.toThrow();
  });
});

describe("loadSensitive", () => {
  it("refuses to start without a real key before it touches the database", async () => {
    const saved = process.env.PROFILE_ENCRYPTION_KEY;
    process.env.PROFILE_ENCRYPTION_KEY = DEV_KEY;
    const conn = { query: () => { throw new Error("database touched"); } };
    try {
      await expect(loadSensitive(conn, [], { campusId: 1 })).rejects.toThrow(/development key/);
    } finally {
      if (saved === undefined) delete process.env.PROFILE_ENCRYPTION_KEY;
      else process.env.PROFILE_ENCRYPTION_KEY = saved;
    }
  });
});

describe("summariseStats", () => {
  it("adds counts per field and kind and per bad-length bucket, holding no value", () => {
    const entries = [
      planSensitive(1, { em_pan_no: "AAAAA0000A", em_bank: 0, em_account_no: "12", em_ifsc: "" }, []),
      planSensitive(2, { em_pan_no: "NA", em_bank: 0, em_account_no: "", em_ifsc: "" }, []),
    ];
    const stats = summariseStats(entries);
    expect(stats.pan).toMatchObject({ valid: 1, "placeholder:na": 1 });
    expect(stats.accountNo).toMatchObject({ bad: 1, "bad_length:<6": 1, empty: 1 });
    expect(JSON.stringify(stats)).not.toMatch(/AAAAA0000A/);
  });
});
