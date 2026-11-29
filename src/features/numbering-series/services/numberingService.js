import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { NUMBERING_SERIES, formatNumber, getSeries } from "@/features/numbering-series/constants/numbering-series";
import * as numberingRepository from "@/features/numbering-series/repositories/numberingRepository";
import { updatePrefixSchema } from "@/features/numbering-series/validations/numbering-validation";

const notFound = () => new AppError("Number series not found.", { code: "NUMBERING_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "numbering_prefixes", ...entry }, conn);
}

function describeSeries(series, prefix, lastNumber) {
  const used = prefix ?? series.defaultPrefix;
  return {
    documentType: series.documentType,
    title: series.title,
    description: series.description,
    live: series.live,
    prefix: used,
    isDefault: prefix == null,
    lastNumber,
    lastIssued: lastNumber > 0 ? formatNumber(series, used, lastNumber) : null,
    nextNumber: formatNumber(series, used, lastNumber + 1),
  };
}

export const numberingService = {
  // The series with their prefix, the last number issued and what the next one will look like.
  async list(actor) {
    await requirePermission(actor, "CLINIC.NUMBERING.VIEW");
    const [prefixes, lasts] = await Promise.all([numberingRepository.listPrefixes(actor.activeCampusId), numberingRepository.listLastNumbers(actor.activeCampusId)]);
    const prefixOf = new Map(prefixes.map((r) => [r.document_type, r.prefix]));
    const lastOf = new Map(lasts.map((r) => [r.document_type, Number(r.last_number)]));
    return Object.values(NUMBERING_SERIES).map((s) => describeSeries(s, prefixOf.get(s.documentType) ?? null, lastOf.get(s.documentType) ?? 0));
  },

  async get(actor, documentType) {
    const series = getSeries(documentType);
    if (!series) throw notFound();
    const all = await this.list(actor);
    return all.find((s) => s.documentType === documentType);
  },

  // Only numbers issued from now on use the new prefix; the counter keeps going and old numbers are not touched.
  async updatePrefix(actor, documentType, input) {
    await requirePermission(actor, "CLINIC.NUMBERING.EDIT");
    const series = getSeries(documentType);
    if (!series) throw notFound();
    const data = updatePrefixSchema.parse(input);
    const before = (await numberingRepository.getPrefix(actor.activeCampusId, documentType)) ?? series.defaultPrefix;
    if (before === data.prefix) return;
    await withTransaction(async (conn) => {
      await numberingRepository.upsertPrefix({ campusId: actor.activeCampusId, documentType, prefix: data.prefix, userId: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "NUMBERING_PREFIX_CHANGED",
        entityId: null,
        summary: `${series.title} prefix changed`,
        oldValues: { documentType, prefix: before },
        newValues: { documentType, prefix: data.prefix },
      });
    });
  },

  // For other services, inside their own transaction: the next number of a series with its current prefix, e.g. { number: 42, formatted: "UH0000042" }.
  // The counter is locked until the caller's transaction ends, so a rollback gives the number back.
  async issue(conn, { campusId, documentType }) {
    const series = getSeries(documentType);
    if (!series) throw new Error(`Unknown number series ${documentType}.`);
    const number = await sequenceService.nextNumber(conn, { campusId, documentType });
    const prefix = (await numberingRepository.getPrefix(campusId, documentType, conn)) ?? series.defaultPrefix;
    return { number, prefix, formatted: formatNumber(series, prefix, number) };
  },
};
