import { beforeAll, describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  otpauthUri,
  totpCode,
  verifyTotp,
} from "@/lib/auth/totp";

beforeAll(() => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");
});

// RFC 6238 appendix B, SHA-1 secret "12345678901234567890", last 6 digits of the 8-digit values.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("totpCode", () => {
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ])("matches the RFC 6238 vector at %i s", (seconds, expected) => {
    expect(totpCode(RFC_SECRET, seconds * 1000)).toBe(expected);
  });
});

describe("verifyTotp", () => {
  const at = 1234567890 * 1000;

  it("returns the matched time step, tolerating one step of clock drift", () => {
    const step = Math.floor(at / 30000);
    expect(verifyTotp(RFC_SECRET, "005924", at)).toBe(step);
    expect(verifyTotp(RFC_SECRET, "005924", at + 30000)).toBe(step);
    expect(verifyTotp(RFC_SECRET, "005924", at + 90000)).toBeNull();
  });

  it("rejects anything that is not six digits", () => {
    expect(verifyTotp(RFC_SECRET, "12345", at)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", at)).toBeNull();
    expect(verifyTotp(RFC_SECRET, null, at)).toBeNull();
  });
});

describe("base32", () => {
  it("round-trips", () => {
    const bytes = Buffer.from([1, 2, 3, 250, 251, 252, 0, 9]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
  });

  it("refuses characters outside the alphabet", () => {
    expect(() => base32Decode("not-base32!")).toThrow();
  });
});

describe("otpauthUri", () => {
  it("builds the provisioning link authenticator apps expect", () => {
    const uri = otpauthUri({ secret: "ABC", account: "a@b.org", issuer: "CHAMS" });
    expect(uri).toBe("otpauth://totp/CHAMS:a%40b.org?secret=ABC&issuer=CHAMS&algorithm=SHA1&digits=6&period=30");
  });
});

describe("secret encryption", () => {
  it("round-trips and never stores the plain secret", () => {
    const blob = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(blob.toString("utf8")).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret(blob)).toBe("JBSWY3DPEHPK3PXP");
  });

  it("detects tampering", () => {
    const blob = encryptSecret("JBSWY3DPEHPK3PXP");
    blob[blob.length - 1] ^= 1;
    expect(() => decryptSecret(blob)).toThrow();
  });

  it("refuses to run without a valid key", () => {
    const saved = process.env.MFA_ENCRYPTION_KEY;
    process.env.MFA_ENCRYPTION_KEY = "";
    expect(() => encryptSecret("x")).toThrow(/MFA_ENCRYPTION_KEY/);
    process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(8).toString("base64");
    expect(() => encryptSecret("x")).toThrow(/32 bytes/);
    process.env.MFA_ENCRYPTION_KEY = saved;
  });
});

describe("recovery codes", () => {
  it("makes eight distinct xxxxx-xxxxx codes whose hashes are what gets stored", () => {
    const { plain, hashes } = generateRecoveryCodes();
    expect(plain).toHaveLength(8);
    expect(new Set(plain).size).toBe(8);
    expect(plain.every((code) => /^[a-z2-7]{5}-[a-z2-7]{5}$/.test(code))).toBe(true);
    expect(hashes).toEqual(plain.map(hashRecoveryCode));
    expect(hashes.every((hash) => /^[0-9a-f]{64}$/.test(hash))).toBe(true);
  });

  it("hashes case- and dash-insensitively", () => {
    expect(hashRecoveryCode("ABCDE-23456")).toBe(hashRecoveryCode("abcde23456"));
  });
});
