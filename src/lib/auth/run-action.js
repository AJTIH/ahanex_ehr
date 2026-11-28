import "server-only";
import { requireUserOrThrow } from "@/lib/auth/authorization";
import { actionError } from "@/lib/action-result";
import { assertSameOrigin } from "@/lib/security/same-origin-guard";

// Wraps a Server Action body: authenticates, runs `fn(actor)`, and converts expected failures
// (AppError/ZodError) into the { __actionError } result that unwrapAction() rethrows on the client.
// Unexpected errors still throw (and are logged by Next) — they never leak SQL text.
export async function runAction(fn) {
  try {
    await assertSameOrigin();
    const actor = await requireUserOrThrow();
    return await fn(actor);
  } catch (error) {
    return actionError(error);
  }
}
