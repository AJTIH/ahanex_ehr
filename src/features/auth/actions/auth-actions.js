"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser, requireUserOrThrow } from "@/lib/auth";
import { toErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { safeRedirectPath } from "@/lib/security/safe-redirect";
import { assertSameOrigin } from "@/lib/security/same-origin-guard";
import { authService } from "@/features/auth/services/authService";
import { passwordService } from "@/features/auth/services/passwordService";
import { mfaService } from "@/features/auth/services/mfaService";
import { otpService } from "@/features/auth/services/otpService";

// Server Actions are thin controllers: parse the form, call exactly one service, map errors.
// Expected failures are returned as { error, fieldErrors } (Next hides thrown messages in
// production); unexpected ones are logged in full and shown as a generic message.

// Deliberately not runAction(): these flows run before (or without) a full session, so there is no actor to
// require up front; each service authenticates itself (MFA actions call requireUserOrThrow with MFA_SESSION).
async function run(fn) {
  try {
    await assertSameOrigin();
    await fn();
    return null;
  } catch (error) {
    const { body } = toErrorResponse(error, (err) => logger.error("Auth action failed", { error: err }));
    return { error: body.message, fieldErrors: body.errors ?? null };
  }
}

export async function loginAction(_prev, formData) {
  let outcome = null;
  const failure = await run(async () => {
    outcome = await authService.login({
      username: formData.get("username"),
      password: formData.get("password"),
      remember: formData.get("remember") === "on",
    });
  });
  if (failure) return { ...failure, username: String(formData.get("username") ?? "") };
  const next = safeRedirectPath(formData.get("next"));
  // Second factor first (it also guards the password-change page), then a forced password change.
  if (outcome.mfaPending) redirect(`/mfa?next=${encodeURIComponent(next)}`);
  redirect(outcome.mustChangePassword ? "/change-password" : next);
}

// Both MFA actions run for a half-signed-in session (and one that must still change its password).
const MFA_SESSION = { allowMfaPending: true, allowMustChange: true };

export async function confirmMfaEnrolmentAction(_prev, formData) {
  let recoveryCodes = null;
  const failure = await run(async () => {
    const user = await requireUserOrThrow(MFA_SESSION);
    ({ recoveryCodes } = await mfaService.confirmEnrolment(user, { code: formData.get("code") }));
  });
  return failure ?? { success: true, recoveryCodes };
}

export async function verifyMfaAction(_prev, formData) {
  const failure = await run(async () => {
    const user = await requireUserOrThrow(MFA_SESSION);
    await mfaService.verifyLogin(user, { code: formData.get("code") });
  });
  if (failure) return failure;
  redirect(safeRedirectPath(formData.get("next")));
}

// SMS code: "send" returns where it went (masked) and when another may be requested; "verify" finishes the sign-in.
export async function sendOtpAction() {
  let sent = null;
  const failure = await run(async () => {
    const user = await requireUserOrThrow(MFA_SESSION);
    sent = await otpService.send(user);
  });
  return failure ?? { success: true, ...sent };
}

export async function verifyOtpAction(_prev, formData) {
  const failure = await run(async () => {
    const user = await requireUserOrThrow(MFA_SESSION);
    await otpService.verify(user, { code: formData.get("code") });
  });
  if (failure) return failure;
  redirect(safeRedirectPath(formData.get("next")));
}

export async function logoutAction() {
  await assertSameOrigin();
  const user = await getCurrentUser();
  await authService.logout(user);
  redirect("/login");
}

export async function forgotPasswordAction(_prev, formData) {
  const failure = await run(() => passwordService.requestReset({ email: formData.get("email") }));
  // Generic success: identical whether or not the account exists.
  return failure ?? { success: true };
}

export async function resetPasswordAction(_prev, formData) {
  const failure = await run(() =>
    passwordService.resetPassword({
      token: formData.get("token"),
      password: formData.get("password"),
      confirmPassword: formData.get("confirmPassword"),
    }),
  );
  if (failure) return failure;
  redirect("/login?reset=1");
}

export async function revokeSessionAction(formData) {
  await run(async () => {
    const user = await requireUserOrThrow();
    await authService.revokeSession(user, formData.get("sessionId"));
  });
  revalidatePath("/account/sessions");
}

export async function changePasswordAction(_prev, formData) {
  const failure = await run(async () => {
    const user = await requireUserOrThrow({ allowMustChange: true });
    await passwordService.changePassword(user, {
      currentPassword: formData.get("currentPassword"),
      newPassword: formData.get("newPassword"),
      confirmPassword: formData.get("confirmPassword"),
    });
  });
  if (failure) return failure;
  redirect("/modules");
}
