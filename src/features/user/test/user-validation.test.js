import { describe, expect, it } from "vitest";
import { assignRoleSchema, createEmployeeUserSchema, createUserSchema, updateUserSchema } from "@/features/user/validations/user-validation";

describe("allowSensitive", () => {
  it("is off by default when creating, and left out (unchanged) when updating", () => {
    expect(createUserSchema.parse({ username: "nurse.anu", displayName: "Anu", email: "", temporaryPassword: "Welcome2026" }).allowSensitive).toBe(false);
    expect(updateUserSchema.parse({ displayName: "Anu", email: "" }).allowSensitive).toBeUndefined();
  });

  it("takes true or false and nothing else", () => {
    expect(updateUserSchema.parse({ displayName: "Anu", email: "", allowSensitive: true }).allowSensitive).toBe(true);
    expect(updateUserSchema.safeParse({ displayName: "Anu", email: "", allowSensitive: "yes" }).success).toBe(false);
  });
});

describe("assignRoleSchema — scopes", () => {
  const base = { roleId: 3, campusId: 1 };

  it("defaults to the whole campus with no scope id", () => {
    expect(assignRoleSchema.parse(base)).toEqual({ roleId: 3, campusId: 1, scopeType: "CAMPUS", scopeId: null });
  });

  it("takes an organization or department with its id", () => {
    expect(assignRoleSchema.parse({ ...base, scopeType: "ORGANIZATION", scopeId: "2" })).toMatchObject({ scopeType: "ORGANIZATION", scopeId: 2 });
    expect(assignRoleSchema.parse({ ...base, scopeType: "DEPARTMENT", scopeId: 7 })).toMatchObject({ scopeType: "DEPARTMENT", scopeId: 7 });
  });

  it("an organization or department without its id is refused, with a message for the field", () => {
    const result = assignRoleSchema.safeParse({ ...base, scopeType: "ORGANIZATION" });
    expect(result.success).toBe(false);
    expect(result.error.issues[0]).toMatchObject({ path: ["scopeId"], message: "Choose the organization." });
    expect(assignRoleSchema.safeParse({ ...base, scopeType: "DEPARTMENT" }).error.issues[0].message).toBe("Choose the department.");
  });

  it("own records and the whole campus must not carry an id", () => {
    expect(assignRoleSchema.safeParse({ ...base, scopeType: "SELF", scopeId: 2 }).success).toBe(false);
    expect(assignRoleSchema.safeParse({ ...base, scopeType: "CAMPUS", scopeId: 2 }).success).toBe(false);
    expect(assignRoleSchema.parse({ ...base, scopeType: "SELF" })).toMatchObject({ scopeType: "SELF", scopeId: null });
  });

  it("refuses an unknown scope type", () => {
    expect(assignRoleSchema.safeParse({ ...base, scopeType: "GLOBAL" }).success).toBe(false);
  });
});

const base = { username: "nurse.anu", displayName: "Anu Thomas", email: "", temporaryPassword: "Welcome2026" };

describe("createUserSchema — mobile and OTP", () => {
  it("defaults to no mobile number and OTP off", () => {
    const parsed = createUserSchema.parse(base);
    expect(parsed.mobile).toBeUndefined();
    expect(parsed.allowOtp).toBe(false);
  });

  it("stores the 10 digits whatever way the number was typed", () => {
    expect(createUserSchema.parse({ ...base, mobile: "+91 98765-43210" }).mobile).toBe("9876543210");
    expect(createUserSchema.parse({ ...base, mobile: "09876543210" }).mobile).toBe("9876543210");
  });

  it("treats an empty number as none", () => {
    expect(createUserSchema.parse({ ...base, mobile: "" }).mobile).toBeNull();
  });

  it("refuses a number that is not a valid Indian mobile", () => {
    const result = createUserSchema.safeParse({ ...base, mobile: "12345" });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].message).toBe("Enter a valid 10-digit mobile number.");
  });

  it("accepts the allowOtp switch", () => {
    expect(createUserSchema.parse({ ...base, mobile: "9876543210", allowOtp: true }).allowOtp).toBe(true);
  });
});

describe("updateUserSchema — mobile and OTP", () => {
  const profile = { displayName: "Anu", email: "" };

  it("leaves both out when not sent, so an older caller cannot switch OTP off by accident", () => {
    const parsed = updateUserSchema.parse(profile);
    expect(parsed.mobile).toBeUndefined();
    expect(parsed.allowOtp).toBeUndefined();
  });

  it("an empty number clears it; a valid one is tidied", () => {
    expect(updateUserSchema.parse({ ...profile, mobile: "" }).mobile).toBeNull();
    expect(updateUserSchema.parse({ ...profile, mobile: "98765 43210" }).mobile).toBe("9876543210");
  });

  it("refuses an invalid number", () => {
    expect(updateUserSchema.safeParse({ ...profile, mobile: "abc" }).success).toBe(false);
  });
});

describe("gender", () => {
  const profile = { displayName: "Anu", email: "" };

  it("is left out (unchanged) when not sent, and \"\" clears it", () => {
    expect(updateUserSchema.parse(profile).gender).toBeUndefined();
    expect(updateUserSchema.parse({ ...profile, gender: "" }).gender).toBeNull();
  });

  it("takes MALE or FEMALE and nothing else", () => {
    expect(updateUserSchema.parse({ ...profile, gender: "FEMALE" }).gender).toBe("FEMALE");
    expect(updateUserSchema.safeParse({ ...profile, gender: "OTHER" }).success).toBe(false);
  });
});

describe("disableMfa", () => {
  it("is off by default when creating, and left out (unchanged) when updating", () => {
    expect(createUserSchema.parse({ username: "lab.tech", displayName: "Lab", email: "", temporaryPassword: "Welcome2026" }).disableMfa).toBe(false);
    expect(updateUserSchema.parse({ displayName: "Lab", email: "" }).disableMfa).toBeUndefined();
  });

  it("takes true or false and nothing else", () => {
    expect(createUserSchema.parse({ username: "lab.tech", displayName: "Lab", email: "", temporaryPassword: "Welcome2026", disableMfa: true }).disableMfa).toBe(true);
    expect(updateUserSchema.parse({ displayName: "Lab", email: "", disableMfa: false }).disableMfa).toBe(false);
    expect(updateUserSchema.safeParse({ displayName: "Lab", email: "", disableMfa: "yes" }).success).toBe(false);
  });
});

describe("createEmployeeUserSchema - the role chosen with the login", () => {
  it("needs only a username; no role means whole campus is the default but nothing is assigned", () => {
    const parsed = createEmployeeUserSchema.parse({ username: "anu.t", email: "" });
    expect(parsed).toMatchObject({ username: "anu.t", scopeType: "CAMPUS" });
    expect(parsed.roleId ?? null).toBeNull();
  });

  it("takes a role id (also as text from a form) and one of the four scopes", () => {
    expect(createEmployeeUserSchema.parse({ username: "anu.t", email: "", roleId: "7", scopeType: "DEPARTMENT" })).toMatchObject({ roleId: 7, scopeType: "DEPARTMENT" });
    for (const scopeType of ["CAMPUS", "ORGANIZATION", "DEPARTMENT", "SELF"]) expect(createEmployeeUserSchema.parse({ username: "anu.t", email: "", roleId: 7, scopeType }).scopeType).toBe(scopeType);
    expect(createEmployeeUserSchema.parse({ username: "anu.t", email: "", roleId: null }).roleId).toBeNull();
  });

  it("refuses an unknown scope and a role id that is not a positive whole number; it never takes a target id from the browser", () => {
    expect(() => createEmployeeUserSchema.parse({ username: "anu.t", email: "", roleId: 7, scopeType: "EVERYWHERE" })).toThrow();
    expect(() => createEmployeeUserSchema.parse({ username: "anu.t", email: "", roleId: 0 })).toThrow();
    expect(() => createEmployeeUserSchema.parse({ username: "anu.t", email: "", roleId: "abc" })).toThrow();
    expect(createEmployeeUserSchema.parse({ username: "anu.t", email: "", roleId: 7, scopeType: "ORGANIZATION", scopeId: 99 })).not.toHaveProperty("scopeId");
  });
});

