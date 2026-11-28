import "server-only";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { PAGE_SIZE, pageWindow, parsePage } from "@/lib/pagination";
import * as sessionAdminRepository from "@/features/session/repositories/sessionAdminRepository";
import * as sessionRepository from "@/features/auth/repositories/sessionRepository";
import { auditService } from "@/services/auditService";

const querySchema = z.object({
  q: z.string().trim().max(100).optional().default(""),
  page: z.any().optional().transform(parsePage),
});

const sessionIdSchema = z.coerce.number().int().positive();

// Everyone's live sessions (Settings & Master -> Active sessions). Reading needs SESSION.VIEW, ending one SESSION.REVOKE;
// both are campus-wide administration rights (a scoped assignment never counts). A user's own sessions stay on
// /account/sessions.
export const sessionAdminService = {
  async list(actor, input = {}) {
    await requirePermission(actor, "SESSION.VIEW");
    const { q, page } = querySchema.parse(input);
    const { limit, offset } = pageWindow(page, PAGE_SIZE);
    const [rows, total] = await Promise.all([
      sessionAdminRepository.listLive({ search: q, limit, offset }),
      sessionAdminRepository.countLive({ search: q }),
    ]);
    return {
      q,
      page,
      pageSize: PAGE_SIZE,
      total,
      items: rows.map((row) => ({
        id: Number(row.id),
        userId: Number(row.user_id),
        username: row.username,
        displayName: row.display_name,
        ipAddress: row.ip_address,
        userAgent: row.user_agent,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        isCurrent: Number(row.id) === actor.sessionId,
      })),
    };
  },

  async revoke(actor, sessionIdInput) {
    await requirePermission(actor, "SESSION.REVOKE");
    const sessionId = sessionIdSchema.parse(sessionIdInput);
    if (sessionId === actor.sessionId) {
      throw errors.validation("This is your own session. Use Sign out to end it.");
    }
    const session = await sessionAdminRepository.getLive(sessionId);
    if (!session) throw new AppError("That session is not active any more.", { code: "NOT_FOUND", status: 404 });

    const { ip } = await getRequestContext();
    await withTransaction(async (conn) => {
      await sessionRepository.revokeById(sessionId, "ADMIN", conn);
      await auditService.record(
        {
          actorUserId: actor.id,
          campusId: actor.activeCampusId,
          eventType: "SESSION_REVOKED",
          entityType: "user_sessions",
          entityId: sessionId,
          summary: `Session of ${session.username} ended by an administrator`,
          ipAddress: ip,
        },
        conn,
      );
    });
  },
};
