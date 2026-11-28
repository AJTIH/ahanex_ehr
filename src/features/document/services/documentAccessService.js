import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { PAGE_SIZE, parsePage } from "@/lib/pagination";
import { SENSITIVE_ADMIN_ROLES } from "@/constants/permission-catalogue";
import { auditService } from "@/services/auditService";
import * as accessRepository from "@/features/document/repositories/documentAccessRepository";
import { grantSchema, rightsSchema } from "@/features/document/validations/document-access-validation";

// What each user may do with document files: view, print, download, send by e-mail, send by WhatsApp.
// Everything is OFF unless an administrator switches it on. Super Administrator / Administrator hold view, print,
// download and e-mail implicitly (so they cannot lock themselves out); the WhatsApp right is always an explicit switch
// that only those two roles may change. The file engine calls assertFileRight() on every open — the server decides,
// the switches on the page only describe it.

const RIGHT_COLUMN = { view: "can_view", print: "can_print", download: "can_download", sendEmail: "can_send_email", sendWhatsapp: "can_send_whatsapp" };
const RIGHT_LABEL = { view: "view", print: "print", download: "download", sendEmail: "send by e-mail", sendWhatsapp: "send by WhatsApp" };
const IMPLICIT_FOR_ADMINS = ["view", "print", "download", "sendEmail"];

const isAdminRole = (actor) => (actor.campusWideRoleCodes ?? []).some((code) => SENSITIVE_ADMIN_ROLES.includes(String(code).toUpperCase()));

const toRights = (row) => ({
  canView: Boolean(Number(row?.can_view ?? 0)),
  canPrint: Boolean(Number(row?.can_print ?? 0)),
  canDownload: Boolean(Number(row?.can_download ?? 0)),
  canSendEmail: Boolean(Number(row?.can_send_email ?? 0)),
  canSendWhatsapp: Boolean(Number(row?.can_send_whatsapp ?? 0)),
});

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record(
    { actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "document_user_rights", eventType: "DOC_RIGHTS_UPDATED", ...entry },
    conn,
  );
}

export const documentAccessService = {
  // The actor's own effective rights (no permission check: it only reports what the actor already is).
  async effectiveRights(actor) {
    const own = toRights(await accessRepository.findRights(actor.id));
    if (!isAdminRole(actor)) return own;
    return { ...own, canView: true, canPrint: true, canDownload: true, canSendEmail: true };
  },

  // Throws FORBIDDEN unless the actor holds the right ("view" | "print" | "download" | "sendEmail" | "sendWhatsapp").
  async assertFileRight(actor, right) {
    if (!RIGHT_COLUMN[right]) throw new Error(`Unknown document right "${right}".`);
    if (isAdminRole(actor) && IMPLICIT_FOR_ADMINS.includes(right)) return;
    const row = await accessRepository.findRights(actor.id);
    if (!Number(row?.[RIGHT_COLUMN[right]] ?? 0)) {
      throw errors.forbidden(`You have not been given the right to ${RIGHT_LABEL[right]} documents. Ask an administrator.`);
    }
  },

  async listUsers(actor, query = {}) {
    await requirePermission(actor, "DOC.RIGHTS.ACCESS");
    const q = String(query.q ?? "").trim().slice(0, 60);
    const page = parsePage(query.page);
    const [rows, total] = await Promise.all([
      accessRepository.listUsersWithRights({ campusId: actor.activeCampusId, q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
      accessRepository.countUsersWithRights({ campusId: actor.activeCampusId, q }),
    ]);
    return {
      items: rows.map((row) => ({ id: Number(row.id), username: row.username, displayName: row.display_name, ...toRights(row) })),
      total,
      page,
      pageSize: PAGE_SIZE,
      q,
    };
  },

  async saveRights(actor, userId, input) {
    const rights = rightsSchema.parse(input);
    await requirePermission(actor, "DOC.RIGHTS.MANAGE");
    const id = Number(userId);
    if (!Number.isInteger(id) || id <= 0) throw errors.notFound("User not found.");
    if (!(await accessRepository.userInCampus({ userId: id, campusId: actor.activeCampusId }))) throw errors.notFound("User not found.");

    const before = toRights(await accessRepository.findRights(id));
    // WhatsApp sending is the special right: only Super Administrator / Administrator may switch it, either way.
    if (before.canSendWhatsapp !== rights.canSendWhatsapp && !isAdminRole(actor)) {
      throw errors.forbidden("Only a Super Administrator or Administrator can allow or stop WhatsApp sending.");
    }
    const changed = Object.keys(rights).filter((key) => rights[key] !== before[key]);
    if (changed.length === 0) return { changed: [] };

    await withTransaction(async (conn) => {
      await accessRepository.upsertRights({ userId: id, rights, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        entityId: id,
        summary: `Document rights changed for user ${id}: ${changed.map((key) => `${key} ${rights[key] ? "on" : "off"}`).join(", ")}`,
        oldValues: Object.fromEntries(changed.map((key) => [key, before[key]])),
        newValues: Object.fromEntries(changed.map((key) => [key, rights[key]])),
      });
    });
    return { changed };
  },

  // ---- one-time and time-limited access to secure documents ----

  async grant(actor, input) {
    const data = grantSchema.parse(input);
    await requirePermission(actor, "DOC.RIGHTS.MANAGE");
    const document = await accessRepository.findDocument(data.documentId);
    if (!document || Number(document.campus_id) !== Number(actor.activeCampusId)) throw errors.notFound("Document not found.");
    if (!Number(document.is_secure)) throw errors.validation("Only a secure document needs a grant. This one is not marked secure.");
    const user = await accessRepository.findUserByUsername({ username: data.username, campusId: actor.activeCampusId });
    if (!user) throw errors.validation("No active user with that username in this campus.");

    const expiresAt = data.mode === "UNTIL" ? new Date(data.expiresAt) : null;
    const id = await withTransaction(async (conn) => {
      const grantId = await accessRepository.insertGrant({ documentId: data.documentId, userId: Number(user.id), mode: data.mode, expiresAt, grantedBy: actor.id }, conn);
      await audit(actor, conn, {
        entityType: "document_access_grants",
        eventType: "DOC_GRANT_CREATED",
        entityId: grantId,
        summary: `${data.mode === "ONCE" ? "One-time" : "Time-limited"} access to secure document ${document.document_no} granted to ${user.username}`,
        newValues: { documentId: data.documentId, userId: Number(user.id), mode: data.mode, expiresAt: expiresAt?.toISOString() ?? null },
      });
      return grantId;
    });
    return { id };
  },

  async revoke(actor, grantId) {
    await requirePermission(actor, "DOC.RIGHTS.MANAGE");
    const grant = await accessRepository.findGrant(Number(grantId));
    if (!grant) throw errors.notFound("Grant not found.");
    const document = await accessRepository.findDocument(Number(grant.document_id));
    if (!document || Number(document.campus_id) !== Number(actor.activeCampusId)) throw errors.notFound("Grant not found.");
    await withTransaction(async (conn) => {
      if (!(await accessRepository.revokeGrant(grant.id, conn))) throw errors.conflict("This access was already revoked.");
      await audit(actor, conn, {
        entityType: "document_access_grants",
        eventType: "DOC_GRANT_REVOKED",
        entityId: Number(grant.id),
        summary: `Access to secure document ${document.document_no} revoked for user ${grant.user_id}`,
      });
    });
    return { ok: true };
  },

  async listGrants(actor, documentId) {
    await requirePermission(actor, "DOC.RIGHTS.ACCESS");
    const document = await accessRepository.findDocument(Number(documentId));
    if (!document || Number(document.campus_id) !== Number(actor.activeCampusId)) throw errors.notFound("Document not found.");
    const rows = await accessRepository.listGrants(Number(documentId));
    return rows.map((r) => ({
      id: Number(r.id), username: r.username, displayName: r.display_name, mode: r.mode,
      expiresAt: r.expires_at, usedAt: r.used_at, revokedAt: r.revoked_at, live: Boolean(Number(r.is_live)),
    }));
  },

  // Called by the file engine inside the transaction that opens a secure document's file. Administrators need no grant;
  // everyone else needs a live one, and a ONCE grant is used up by this very open.
  async consumeGrantForFile(actor, fileId, conn) {
    if (isAdminRole(actor)) return;
    const documentId = await accessRepository.findDocumentIdOfFile(Number(fileId), conn);
    const ok = documentId != null && (await accessRepository.consumeGrant({ documentId, userId: actor.id }, conn));
    if (!ok) throw errors.forbidden("You need one-time or time-limited access to open this secure document. Ask an administrator.");
  },
};
