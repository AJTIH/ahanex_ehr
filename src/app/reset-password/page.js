import Link from "next/link";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";

export const metadata = { title: "Reset password — Ahanex" };

export default async function ResetPasswordPage({ searchParams }) {
  const { token } = await searchParams;

  if (typeof token !== "string" || token.length < 20) {
    return (
      <AuthShell title="Reset link invalid" description="This password reset link is missing or malformed.">
        <Link href="/forgot-password" className="text-sm text-primary hover:underline">
          Request a new link
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" description="Enter a new password for your account">
      <ResetPasswordForm token={token} />
    </AuthShell>
  );
}
