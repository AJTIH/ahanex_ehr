import { withApi, ok } from "@/lib/api/handler";
import { passwordService } from "@/features/auth/services/passwordService";

export const POST = withApi(async (request) => {
  const body = await request.json().catch(() => ({}));
  await passwordService.requestReset(body);
  // Same response whether or not the account exists.
  return ok({ message: "If an account exists for that email, a reset link has been sent." });
});
