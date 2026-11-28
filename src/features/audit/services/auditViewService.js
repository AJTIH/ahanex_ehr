import "server-only";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/authorization";
import { AppError } from "@/lib/errors";
import { PAGE_SIZE, pageWindow } from "@/lib/pagination";
import * as auditRepository from "@/repositories/auditRepository";
import { auditQuerySchema, resolveWindow } from "@/features/audit/validations/audit-validation";

const idSchema = z.coerce.number().int().positive();

// Reading the audit trail (Settings & Master -> Audit trail). Needs AUDIT.VIEW - a campus-wide administration right.
// Rows never hold passwords, hashes or tokens (auditService strips them), and sensitive values are never written to
// them, so what is shown is what is stored. Always a bounded date window, always paginated.
export const auditViewService = {
  async list(actor, input = {}, now = new Date()) {
    await requirePermission(actor, "AUDIT.VIEW");
    const query = auditQuerySchema.parse(input);
    const window = resolveWindow(query, now);
    const filters = { start: window.start, end: window.end, eventType: query.eventType, entityType: query.entityType, actor: query.actor, q: query.q };
    const paging = pageWindow(query.page, PAGE_SIZE);

    const [rows, total, types] = await Promise.all([
      auditRepository.searchEvents(filters, paging),
      auditRepository.countEvents(filters),
      auditRepository.distinctTypes(window),
    ]);

    return {
      filters: { from: window.from, to: window.to, eventType: query.eventType ?? "", entityType: query.entityType ?? "", actor: query.actor, q: query.q },
      clamped: window.clamped,
      page: query.page,
      pageSize: PAGE_SIZE,
      total,
      eventTypes: types.eventTypes,
      entityTypes: types.entityTypes,
      items: rows.map((row) => ({
        id: Number(row.id),
        time: row.event_time,
        eventType: row.event_type,
        entityType: row.entity_type,
        entityId: row.entity_id == null ? null : Number(row.entity_id),
        summary: row.summary,
        ipAddress: row.ip_address,
        actorId: row.actor_user_id == null ? null : Number(row.actor_user_id),
        actorName: row.actor_name ?? null,
        actorUsername: row.actor_username ?? null,
        hasValues: Boolean(Number(row.has_values)),
      })),
    };
  },

  // The before / after values of one event (loaded when the details are opened, not for every row of the list).
  async detail(actor, idInput) {
    await requirePermission(actor, "AUDIT.VIEW");
    const id = idSchema.parse(idInput);
    const row = await auditRepository.getEventValues(id);
    if (!row) throw new AppError("Audit entry not found.", { code: "NOT_FOUND", status: 404 });
    const parse = (value) => (typeof value === "string" ? JSON.parse(value) : value ?? null);
    return { id: Number(row.id), eventType: row.event_type, summary: row.summary, oldValues: parse(row.old_values), newValues: parse(row.new_values) };
  },
};
