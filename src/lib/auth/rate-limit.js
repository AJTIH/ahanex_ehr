import "server-only";
import { rateLimits } from "@/lib/auth/config";
import { sha256 } from "@/lib/auth/tokens";
import { errors } from "@/lib/errors";
import { UNKNOWN_IP } from "@/lib/security/client-ip";
import * as rateLimitRepository from "@/features/auth/repositories/rateLimitRepository";
import { auditService } from "@/services/auditService";

// Counts an attempt for (scope, identifier) and throws RATE_LIMITED (429) past the limit.
// Identifiers are hashed before storage; the limit applies whether or not the account exists, so
// it cannot be used to probe for accounts.
export async function enforceRateLimit(scope, identifier, { ip } = {}) {
  // Without a trusted proxy the client IP is unknown and every visitor would share one bucket, so
  // per-IP limits are skipped; the per-user and per-email limits still apply.
  if (scope.endsWith("_IP") && (identifier === UNKNOWN_IP || identifier == null)) return;
  const rule = rateLimits[scope];
  const keyHash = sha256(`${scope}:${String(identifier).toLowerCase()}`);
  const { hits, retryAfter } = await rateLimitRepository.hit(scope, keyHash, rule.windowSeconds);
  if (hits > rule.max) {
    await auditService.recordSafe({
      eventType: "RATE_LIMITED",
      entityType: "rate_limit",
      summary: `Rate limit exceeded (${scope})`,
      ipAddress: ip,
    });
    throw errors.rateLimited(retryAfter);
  }
}

export function clearRateLimit(scope, identifier) {
  return rateLimitRepository.reset(scope, sha256(`${scope}:${String(identifier).toLowerCase()}`));
}
