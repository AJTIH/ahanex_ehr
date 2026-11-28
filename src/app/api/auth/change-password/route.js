import { withApi, ok } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { passwordService } from "@/features/auth/services/passwordService";

export const POST = withApi(async (request) => {
  const user = await requireUserOrThrow({ allowMustChange: true });
  const body = await request.json().catch(() => ({}));
  await passwordService.changePassword(user, body);
  return ok({ changed: true });
});
