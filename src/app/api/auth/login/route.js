import { withApi, ok } from "@/lib/api/handler";
import { authService } from "@/features/auth/services/authService";

export const POST = withApi(async (request) => {
  const body = await request.json().catch(() => ({}));
  const result = await authService.login(body);
  return ok(result);
});
