import { AuthShell } from "@/features/auth/components/auth-shell";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";

export const metadata = { title: "Forgot password — Ahanex" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell title="Forgot password" description="Enter your email and we will send you a reset link">
      <ForgotPasswordForm />
    </AuthShell>
  );
}
