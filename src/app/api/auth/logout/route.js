import { withApi, ok } from "@/lib/api/handler";
import { getCurrentUser } from "@/lib/auth";
import { authService } from "@/features/auth/services/authService";

export const POST = withApi(async () => {
  await authService.logout(await getCurrentUser());
  return ok({ loggedOut: true });
});
