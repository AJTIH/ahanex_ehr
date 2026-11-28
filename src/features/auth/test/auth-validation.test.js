import { describe, expect, it } from "vitest";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  passwordSchema,
  resetPasswordSchema,
} from "@/features/auth/validations/auth-validation";

describe("passwordSchema", () => {
  it("accepts 10+ characters with lower, upper and a digit", () => {
    expect(passwordSchema.safeParse("Hospital2026").success).toBe(true);
  });

  it.each([
    ["Short1A", "at least 10"],
    ["alllowercase1", "uppercase"],
    ["ALLUPPERCASE1", "lowercase"],
    ["NoDigitsHereAtAll", "number"],
    ["A1" + "a".repeat(130), "at most 128"],
  ])("rejects %s (%s)", (value, message) => {
    const result = passwordSchema.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error.issues[0].message).toMatch(new RegExp(message));
  });
});

describe("loginSchema", () => {
  it("trims the user code", () => {
    expect(loginSchema.parse({ username: "  admin ", password: "x" }).username).toBe("admin");
  });

  it("requires both fields", () => {
    const result = loginSchema.safeParse({ username: " ", password: "" });
    expect(result.success).toBe(false);
    expect(result.error.issues.map((i) => i.path[0])).toEqual(["username", "password"]);
  });
});

describe("forgotPasswordSchema", () => {
  it("needs a valid email", () => {
    expect(forgotPasswordSchema.safeParse({ email: "not-an-email" }).success).toBe(false);
    expect(forgotPasswordSchema.safeParse({ email: " it@tmc.ac.in " }).success).toBe(true);
  });
});

describe("password confirmation", () => {
  it("reset fails when the passwords differ, on the confirm field", () => {
    const result = resetPasswordSchema.safeParse({
      token: "t".repeat(43),
      password: "Hospital2026",
      confirmPassword: "Hospital2027",
    });
    expect(result.success).toBe(false);
    expect(result.error.issues[0]).toMatchObject({ path: ["confirmPassword"], message: "Passwords do not match." });
  });

  it("change succeeds when they match", () => {
    expect(
      changePasswordSchema.safeParse({
        currentPassword: "old",
        newPassword: "Hospital2026",
        confirmPassword: "Hospital2026",
      }).success,
    ).toBe(true);
  });
});
