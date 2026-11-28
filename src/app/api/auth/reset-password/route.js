import { withApi, ok } from "@/lib/api/handler";
import { passwordService } from "@/features/auth/services/passwordService";

export const POST = withApi(async (request) => {
  const body = await request.json().catch(() => ({}));
  await passwordService.resetPassword(body);
  return ok({ reset: true });
});
