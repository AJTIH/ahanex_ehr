import { beforeAll, describe, expect, it } from "vitest";
import { hash as argon2Hash } from "@node-rs/argon2";
import { applyPepper, hashPassword, passwordNeedsRehash, validatePasswordPolicy, verifyPassword } from "@/lib/auth/password";

beforeAll(() => {
  process.env.PASSWORD_PEPPER = "unit-test-pepper-0123456789abcdef";
});

describe("validatePasswordPolicy", () => {
  it("accepts an unremarkable strong password", () => {
    expect(validatePasswordPolicy("Violet-Harbour-4821", { username: "jdoe", email: "j@x.org" })).toEqual({ ok: true });
  });

  it("rejects passwords containing the username or email name", () => {
    expect(validatePasswordPolicy("Xx-jdoe-Pass99", { username: "jdoe" }).ok).toBe(false);
    expect(validatePasswordPolicy("Xx-jane.doe-99", { email: "jane.doe@x.org" }).ok).toBe(false);
  });

  it("ignores very short usernames (they would match everything)", () => {
    expect(validatePasswordPolicy("Violet-Harbour-4821", { username: "jo" }).ok).toBe(true);
  });

  it.each(["Password123456", "qwerty99!", "Medicity2026"])("rejects the common password %s", (value) => {
    expect(validatePasswordPolicy(value).ok).toBe(false);
  });

  it("rejects NUL bytes and over-long input", () => {
    expect(validatePasswordPolicy("abc\u0000defghijk").ok).toBe(false);
    expect(validatePasswordPolicy("a".repeat(129)).ok).toBe(false);
  });
});

describe("hashing", () => {
  it("round-trips, and a fresh hash needs no re-hash", async () => {
    const stored = await hashPassword("Violet-Harbour-4821");
    expect(stored.startsWith("pp1$$argon2id$")).toBe(true);
    expect(await verifyPassword(stored, "Violet-Harbour-4821")).toBe(true);
    expect(await verifyPassword(stored, "wrong")).toBe(false);
    expect(passwordNeedsRehash(stored)).toBe(false);
  });

  it("flags weaker parameters and unknown formats for re-hash", () => {
    expect(passwordNeedsRehash("pp1$$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA")).toBe(true);
    expect(passwordNeedsRehash("scrypt$x")).toBe(true);
    expect(passwordNeedsRehash(null)).toBe(true);
  });

  it("treats a malformed stored hash as a wrong password", async () => {
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
    expect(await verifyPassword("pp1$garbage", "x")).toBe(false);
  });
});

describe("pepper", () => {
  const withPepper = async (value, fn) => {
    const saved = process.env.PASSWORD_PEPPER;
    if (value === undefined) delete process.env.PASSWORD_PEPPER;
    else process.env.PASSWORD_PEPPER = value;
    try {
      return await fn();
    } finally {
      process.env.PASSWORD_PEPPER = saved;
    }
  };

  it("a hash cannot be verified with a different pepper (a database-only leak is not enough)", async () => {
    const stored = await hashPassword("Violet-Harbour-4821");
    expect(await withPepper("another-server-secret-0123456789", () => verifyPassword(stored, "Violet-Harbour-4821"))).toBe(false);
  });

  it("the same password normalises to the same hash input (NFKC)", () => {
    expect(applyPepper("é")).toBe(applyPepper("é"));
  });

  it("refuses to hash without a pepper, and says why when verifying a peppered hash", async () => {
    const stored = await hashPassword("Violet-Harbour-4821");
    await withPepper(undefined, async () => {
      await expect(hashPassword("Violet-Harbour-4821")).rejects.toThrow(/PASSWORD_PEPPER/);
      await expect(verifyPassword(stored, "Violet-Harbour-4821")).rejects.toThrow(/PASSWORD_PEPPER/);
    });
  });

  it("still accepts a legacy plain Argon2id hash and asks for it to be upgraded", async () => {
    const legacy = await argon2Hash("Violet-Harbour-4821", { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });
    expect(await verifyPassword(legacy, "Violet-Harbour-4821")).toBe(true);
    expect(await verifyPassword(legacy, "wrong")).toBe(false);
    expect(passwordNeedsRehash(legacy)).toBe(true);
    // legacy hashes verify without the pepper being involved at all
    await withPepper(undefined, async () => expect(await verifyPassword(legacy, "Violet-Harbour-4821")).toBe(true));
  });
});
