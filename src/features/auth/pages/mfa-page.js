import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { qrDataUrl } from "@/lib/auth/qr";
import { safeRedirectPath } from "@/lib/security/safe-redirect";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { LogoutButton } from "@/features/auth/components/logout-button";
import { MfaEnrolForm } from "@/features/auth/components/mfa-enrol-form";
import { MfaOtpForm } from "@/features/auth/components/mfa-otp-form";
import { MfaVerifyForm } from "@/features/auth/components/mfa-verify-form";
import { mfaService } from "@/features/auth/services/mfaService";
import { otpService } from "@/features/auth/services/otpService";

export const metadata = { title: "Two-factor authentication — Ahanex", robots: { index: false } };

export default async function MfaPage({ searchParams }) {
  // This is where half-signed-in sessions are sent, so it opts out of the MFA redirect.
  const user = await requireUser({ allowMfaPending: true, allowMustChange: true });
  const { next, method } = await searchParams;
  const destination = safeRedirectPath(typeof next === "string" ? next : undefined);
  if (!user.mfaPending) redirect(destination);

  // SMS code: the only second factor for a user without an authenticator, or a choice for one who has both.
  const useSms = user.mfaState === "OTP" || (method === "sms" && user.otpAllowed);
  const otp = useSms ? await otpService.describe(user) : null;
  const enrolment = !useSms && user.mfaState === "ENROL" ? await mfaService.beginEnrolment(user) : null;
  const query = (extra) => `/mfa?${new URLSearchParams({ next: destination, ...extra })}`;

  return (
    <AuthShell
      title="Two-factor authentication"
      description={
        useSms
          ? "Enter the 6-digit code we send to your registered mobile number."
          : enrolment
            ? "Your role requires a second step at sign-in. Set up an authenticator app."
            : "Enter the 6-digit code from your authenticator app, or a recovery code."
      }
    >
      {useSms ? (
        <MfaOtpForm
          next={destination}
          canSend={otp.canSend}
          maskedMobile={otp.maskedMobile}
          resendInSeconds={otp.resendInSeconds}
          backHref={user.mfaState === "VERIFY" ? query({}) : undefined}
        />
      ) : enrolment ? (
        <MfaEnrolForm secret={enrolment.secret} uri={enrolment.uri} qr={await qrDataUrl(enrolment.uri)} next={destination} />
      ) : (
        <MfaVerifyForm next={destination} smsHref={user.otpAllowed ? query({ method: "sms" }) : undefined} />
      )}
      <div className="mt-4">
        <LogoutButton />
      </div>
    </AuthShell>
  );
}
