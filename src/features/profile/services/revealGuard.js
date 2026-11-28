import "server-only";
import { getRequestContext } from "@/lib/auth/request-context";
import { enforceRateLimit } from "@/lib/auth/rate-limit";

// Every "Reveal" of a sensitive profile value (statutory numbers, bank account) counts against one per-user limit (PROFILE_REVEAL in lib/auth/config.js),
// whoever the person is: a compromised session holding both keys cannot read the whole campus in a loop. Throws RATE_LIMITED (429) past the limit.
export async function enforceRevealLimit(actor) {
  const { ip } = await getRequestContext();
  await enforceRateLimit("PROFILE_REVEAL", String(actor.id), { ip });
}
