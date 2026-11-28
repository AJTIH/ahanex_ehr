import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { auditService } from "@/services/auditService";
import * as appSettingsRepository from "@/features/auth/repositories/appSettingsRepository";
import { DOC_UNLOCK_RANGE, docUnlockSchema } from "@/features/auth/validations/security-validation";

// Application-wide security options (table app_settings). Read without an actor by the document gate (the user has
// already authenticated); changed only through the save methods below. Two-factor at sign-in is a per-user switch
// (users.mfa_disabled, set on the user forms), not a setting here.
const KEY_UNLOCK = "doc.unlock_minutes";
const CACHE_MS = 5000;

// Shared across Next.js bundles, like the file settings cache (one application process on-premises).
const shared = (globalThis.__chamsAppSettings ??= { cache: new Map() });

async function read(key) {
  const hit = shared.cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await appSettingsRepository.getSetting(key);
  shared.cache.set(key, { at: Date.now(), value });
  return value;
}

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record(
    { actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "app_settings", eventType: "SETTINGS_UPDATED", ...entry },
    conn,
  );
}

export const appSettingsService = {
  invalidateCache() {
    shared.cache.clear();
  },

  async getDocUnlockMinutes() {
    const parsed = docUnlockSchema.safeParse({ minutes: await read(KEY_UNLOCK) });
    return parsed.success ? parsed.data.minutes : DOC_UNLOCK_RANGE.fallback;
  },

  async get(actor) {
    await requirePermission(actor, "SECURITY.ACCESS");
    return { docUnlockMinutes: await this.getDocUnlockMinutes() };
  },

  async saveDocUnlockMinutes(actor, input) {
    const { minutes } = docUnlockSchema.parse(input);
    await requirePermission(actor, "SECURITY.MANAGE");
    const old = await this.getDocUnlockMinutes();
    if (old === minutes) return { changed: false };
    await withTransaction(async (conn) => {
      await appSettingsRepository.upsertSetting({ key: KEY_UNLOCK, value: minutes, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        summary: `Document unlock time changed from ${old} to ${minutes} minutes`,
        oldValues: { docUnlockMinutes: old },
        newValues: { docUnlockMinutes: minutes },
      });
    });
    this.invalidateCache();
    return { changed: true };
  },
};
