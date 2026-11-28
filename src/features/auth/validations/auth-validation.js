import { z } from "zod";

// Shared by Server Actions and app/api/auth routes. Validation only — no business rules.
export const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters.")
  .max(128, "Password must be at most 128 characters.")
  .regex(/[a-z]/, "Password must include a lowercase letter.")
  .regex(/[A-Z]/, "Password must include an uppercase letter.")
  .regex(/[0-9]/, "Password must include a number.");

export const loginSchema = z.object({
  username: z.string().trim().min(1, "Enter your user code.").max(190),
  password: z.string().min(1, "Enter your password.").max(256),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(190),
});

export const resetPasswordSchema = z
  .object({
    token: z.string().min(20).max(100),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(256),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

// The 6-digit code sent by SMS.
export const otpCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code."),
});

// A 6-digit authenticator code or a recovery code (xxxxx-xxxxx). Which one is decided by the service.
export const mfaCodeSchema = z.object({
  code: z.string().trim().min(6, "Enter your code.").max(12, "That code is too long."),
});
