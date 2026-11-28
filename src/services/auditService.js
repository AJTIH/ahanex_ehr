import "server-only";
import { insertAuditEvent } from "@/repositories/auditRepository";
import { logger } from "@/lib/logger";

const FORBIDDEN_KEYS = /pass(word)?|token|secret|hash|authorization|cookie/i;

function strip(values) {
  if (!values) return null;
  return Object.fromEntries(Object.entries(values).filter(([key]) => !FORBIDDEN_KEYS.test(key)));
}

export const auditService = {
  // Pass `conn` to write inside the caller's transaction (CLAUDE.md rule 11). Omit it for events that
  // must survive a rollback (failed logins, rate limits, permission denials).
  async record(entry, conn) {
    await insertAuditEvent(
      { ...entry, oldValues: strip(entry.oldValues), newValues: strip(entry.newValues) },
      conn,
    );
  },

  // For events outside any business transaction: an audit write failure must not break the request.
  async recordSafe(entry) {
    try {
      await this.record(entry);
    } catch (error) {
      logger.error("Audit write failed", { error, eventType: entry.eventType });
    }
  },
};
