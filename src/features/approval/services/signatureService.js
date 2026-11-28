import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { SENSITIVITY } from "@/features/file/constants/file-constants";
import { fileService } from "@/features/file/services/fileService";
import * as lookup from "@/features/approval/repositories/approverLookupRepository";
import * as repo from "@/features/approval/repositories/signatureRepository";
import { idSchema } from "@/features/approval/validation/request-validation";

// The scanned signature of each approver. The image is a file of the shared file engine (purpose APPROVAL_SIGNATURE: virus-scanned,
// encrypted, opened only through a one-time link after the engine re-checks APPROVAL_SIGNATURE.VIEW). Replacing a signature adds a new row
// and switches the old one off; nothing is deleted. Campus-wide data: the right must be held for the whole campus.

const PURPOSE = "APPROVAL_SIGNATURE";

async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "approval_signatures", ...entry }, conn);
}

export const signatureService = {
  // A bounded page of people with whether they have a signature (search by name or username).
  async list(actor, { page = 1, pageSize = 25, search = "" } = {}) {
    await requireCampusWide(actor, "APPROVAL_SIGNATURE.VIEW");
    const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 25, 1), 100);
    const current = Math.max(Math.trunc(Number(page)) || 1, 1);
    const term = String(search ?? "").trim().slice(0, 100);
    const [rows, total] = await Promise.all([
      repo.listPeople(actor.activeCampusId, { search: term, limit: size, offset: (current - 1) * size }),
      repo.countPeople(actor.activeCampusId, { search: term }),
    ]);
    return { total, page: current, pageSize: size, items: rows.map((r) => ({ userId: Number(r.id), name: r.display_name, username: r.username, hasSignature: r.signature_id != null, signedAt: r.signed_at ?? null })) };
  },

  // The uploaded image becomes the person's current signature; the previous one stays, switched off (one transaction).
  async set(actor, userId, { fileId }) {
    await requireCampusWide(actor, "APPROVAL_SIGNATURE.EDIT");
    const uid = idSchema.parse(userId);
    const fid = idSchema.parse(fileId);
    if (!(await lookup.activeUserAtCampus(uid, actor.activeCampusId))) throw errors.notFound("The person was not found.");
    try {
      return await withTransaction(async (conn) => {
        await fileService.claim(actor, conn, [fid], { fromPurpose: PURPOSE, purpose: PURPOSE, sensitivity: SENSITIVITY.NORMAL, source: { module: "approval", id: uid } });
        await repo.deactivateActive(actor.activeCampusId, uid, conn);
        const id = await repo.insert({ campusId: actor.activeCampusId, userId: uid, fileId: fid, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Approval signature set for user ${uid}`, newValues: { userId: uid } });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This person's signature was changed by someone else. Reload and try again.");
      throw error;
    }
  },

  // A one-time link to view the person's current signature (the file engine re-checks the right and writes its own audit row).
  async requestAccess(actor, userId) {
    await requireCampusWide(actor, "APPROVAL_SIGNATURE.VIEW");
    const active = await repo.getActive(actor.activeCampusId, idSchema.parse(userId));
    if (!active) throw errors.notFound("There is no signature.");
    const access = await fileService.requestAccess(actor, Number(active.stored_file_id), { mode: "view" });
    return { url: `/api/files/download/${access.token}`, mime: access.mime };
  },
};
