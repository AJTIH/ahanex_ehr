// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptValue, encryptValue, hashValue, last4, maskValue, normalise } from "../profile-crypto";

const env = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString("base64") };

function expectSafeError(fn, secret) {
  let caught;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeDefined();
  expect(caught.code).toBe("PROFILE_CRYPTO");
  expect(caught.message).toBe("Profile encryption is not available.");
  if (secret) expect(caught.message).not.toContain(secret);
}

function flip(part) {
  const buf = Buffer.from(part, "base64");
  buf[0] ^= 0xff;
  return buf.toString("base64");
}

describe("profile-crypto", () => {
  it.each([
    ["pan", "ABCDE1234F"],
    ["aadhaar", "1234 5678 9012"],
    ["bank account", "000123456789012"],
    ["ifsc", "SBIN0001234"],
    ["unicode", "नमस्ते-ünï"],
  ])("round-trips %s", (_kind, value) => {
    const stored = encryptValue(value, env);
    expect(stored.startsWith("v1:")).toBe(true);
    expect(stored).not.toContain(value);
    expect(decryptValue(stored, env)).toBe(value);
  });

  it("produces different ciphertexts for the same value and both decrypt", () => {
    const a = encryptValue("ABCDE1234F", env);
    const b = encryptValue("ABCDE1234F", env);
    expect(a).not.toBe(b);
    expect(decryptValue(a, env)).toBe("ABCDE1234F");
    expect(decryptValue(b, env)).toBe("ABCDE1234F");
  });

  it("hashes the normalised value deterministically", () => {
    expect(hashValue("abcde1234f", env)).toBe(hashValue(" ABCDE-1234-F ", env));
    expect(hashValue("abcde1234f", env)).not.toBe(hashValue("ABCDE1234G", env));
    expect(hashValue("abcde1234f", env)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("derives a hash key that differs from the encryption key", () => {
    const other = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 12).toString("base64") };
    expect(hashValue("ABCDE1234F", env)).not.toBe(hashValue("ABCDE1234F", other));
    // domain separation: the hash is not a plain HMAC under the raw encryption key
    expect(hashValue("ABCDE1234F", env)).not.toBe(createHmac("sha256", Buffer.alloc(32, 11)).update("ABCDE1234F").digest("hex"));
  });

  it("rejects a flipped byte in the cipher", () => {
    const [v, iv, tag, cipher] = encryptValue("SECRET-VALUE-1", env).split(":");
    expectSafeError(() => decryptValue([v, iv, tag, flip(cipher)].join(":"), env), "SECRET-VALUE-1");
  });

  it("rejects a flipped byte in the tag", () => {
    const [v, iv, tag, cipher] = encryptValue("SECRET-VALUE-1", env).split(":");
    expectSafeError(() => decryptValue([v, iv, flip(tag), cipher].join(":"), env), "SECRET-VALUE-1");
  });

  it("rejects an unknown version prefix", () => {
    const stored = encryptValue("SECRET-VALUE-1", env).replace(/^v1:/, "v9:");
    expectSafeError(() => decryptValue(stored, env), "SECRET-VALUE-1");
  });

  it("rejects the wrong part count and wrong IV length", () => {
    expectSafeError(() => decryptValue("v1:abc", env));
    expectSafeError(() => decryptValue("", env));
    const [v, , tag, cipher] = encryptValue("x", env).split(":");
    expectSafeError(() => decryptValue([v, Buffer.alloc(8).toString("base64"), tag, cipher].join(":"), env));
  });

  it("rejects a value sealed with a different key", () => {
    const other = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 12).toString("base64") };
    expectSafeError(() => decryptValue(encryptValue("SECRET-VALUE-1", other), env), "SECRET-VALUE-1");
  });

  it("fails closed on a missing key", () => {
    expectSafeError(() => encryptValue("SECRET-VALUE-1", {}), "SECRET-VALUE-1");
    expectSafeError(() => decryptValue(encryptValue("x", env), {}));
    expectSafeError(() => hashValue("SECRET-VALUE-1", {}), "SECRET-VALUE-1");
  });

  it("fails closed on a 31-byte key", () => {
    const bad = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(31, 11).toString("base64") };
    expectSafeError(() => encryptValue("SECRET-VALUE-1", bad), "SECRET-VALUE-1");
    expectSafeError(() => hashValue("SECRET-VALUE-1", bad), "SECRET-VALUE-1");
  });

  it("fails closed on a non-base64 key", () => {
    const bad = { PROFILE_ENCRYPTION_KEY: "not base64 !!! not base64 !!! not base64 !!!" };
    expectSafeError(() => encryptValue("SECRET-VALUE-1", bad), "SECRET-VALUE-1");
    const withJunk = { PROFILE_ENCRYPTION_KEY: `${env.PROFILE_ENCRYPTION_KEY.slice(0, 10)}**${env.PROFILE_ENCRYPTION_KEY.slice(10)}` };
    expectSafeError(() => encryptValue("SECRET-VALUE-1", withJunk));
  });

  it("everything except an automated test run REFUSES the public development key of .env.example (32 bytes of 0x0b), with the same safe error", () => {
    for (const NODE_ENV of ["production", "development", "staging"]) {
      const published = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString("base64"), NODE_ENV };
      expect(published.PROFILE_ENCRYPTION_KEY).toBe("CwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCws=");
      expectSafeError(() => encryptValue("SECRET-VALUE-1", published), "SECRET-VALUE-1");
      expectSafeError(() => decryptValue(encryptValue("SECRET-VALUE-1", env), published), "SECRET-VALUE-1");
      expectSafeError(() => hashValue("SECRET-VALUE-1", published, "pan"), "SECRET-VALUE-1");
    }
  });

  it("the public development key works only when NODE_ENV is test", () => {
    const dev = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString("base64"), NODE_ENV: "test" };
    expect(decryptValue(encryptValue("SECRET-VALUE-1", dev), dev)).toBe("SECRET-VALUE-1");
    expect(hashValue("ABCDE1234F", dev, "pan")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("any other valid key works under production (the e2e / integration test key, 32 bytes of 0x0d)", () => {
    const prod = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 13).toString("base64"), NODE_ENV: "production" };
    expect(decryptValue(encryptValue("SECRET-VALUE-1", prod), prod)).toBe("SECRET-VALUE-1");
    expect(hashValue("ABCDE1234F", prod, "pan")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("normalises by kind", () => {
    expect(normalise("pan", " abcde-1234 f ")).toBe("ABCDE1234F");
    expect(normalise("aadhaar", "1234 5678-9012")).toBe("123456789012");
    expect(normalise("passport", "a 123-456")).toBe("A123456");
    expect(normalise("other", " ab-c ")).toBe("AB-C");
  });

  it("returns the last four characters and masks them", () => {
    expect(last4("1234 5678 9012")).toBe("9012");
    expect(last4("ABCDE1234F")).toBe("234F");
    expect(last4("123")).toBe("");
    expect(last4("1234567")).toBe(""); // under 8 characters: no tail, it would be most of the value
    expect(last4("12345678")).toBe("5678");
    expect(last4("")).toBe("");
    expect(last4(null)).toBe("");
    expect(last4(undefined)).toBe("");
    expect(maskValue("1234")).toBe("••••1234");
    expect(maskValue("12", 2)).toBe("••12");
    expect(maskValue("1234", 0)).toBe("1234");
    expect(maskValue("")).toBe("");
  });
});
