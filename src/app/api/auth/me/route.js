import { withApi, ok } from "@/lib/api/handler";
import { getCurrentUser } from "@/lib/auth";
import { errors } from "@/lib/errors";

export const GET = withApi(async () => {
  const user = await getCurrentUser();
  if (!user) throw errors.unauthenticated();
  return ok({
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    mustChangePassword: user.mustChangePassword,
    mfaPending: user.mfaPending,
    campuses: user.campuses,
    activeCampusId: user.activeCampusId,
  });
});
