import "server-only";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import { requireProfileAccess } from "@/features/profile/services/profileAccess";
import { LIST_ROW_LIMIT, ROW_CONFLICT_MESSAGE } from "@/features/profile/lib/profile-constants";
import { personIdSchema } from "@/features/profile/validations/profile-validation";
import { rowIdSchema, rowRefSchema } from "@/features/profile/validations/list-validation";

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";

const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A deadlock or lock timeout means another save of the same person got there first: the same answer as a stale row.
async function inTransaction(callback) {
  try {
    return await withTransaction(callback);
  } catch (error) {
    if (error?.code === "ER_LOCK_DEADLOCK" || error?.code === "ER_LOCK_WAIT_TIMEOUT") throw errors.conflict(ROW_CONFLICT_MESSAGE);
    throw error;
  }
}

// One owner service for ONE repeating-row table: list / add / update / deactivate / reactivate with the rules every list shares.
//   repository      a listRepository.createRowRepository(...)
//   entityType      the audit entity (the table); entityId is the ROW id
//   noun            "relative" ... used in the plain messages
//   addSchema / updateSchema   zod; updateSchema also carries expectedUpdatedAt (the row's own token)
//   fieldKeys       the edited fields; a change is recorded by NAME only (rows here are personal data: never a value in the audit)
//   duplicateMessage   what a unique-key clash says (it must name no personal data); omit when the table has no unique key
//   prepare({ actor, conn, data, stored })   master checks and derived values; returns { extra } (columns written with the row)
export function createListService({ repository, entityType, noun, addSchema, updateSchema, fieldKeys, duplicateMessage, prepare }) {
  const notFound = () => errors.notFound("This entry was not found.");
  const tooMany = () => errors.validation(`A person can have at most ${LIST_ROW_LIMIT} ${noun} entries. Remove one first.`);

  async function writeAudit(actor, conn, { eventType, summary, personId, id, changed }) {
    await audit(actor, conn, { eventType, entityType, entityId: Number(id), summary, oldValues: null, newValues: { personId: Number(personId), changed } });
  }

  async function lockedRow(personId, id, conn) {
    const row = await repository.getForUpdate(personId, id, conn);
    if (!row) throw notFound(); // a row of another person is simply not found
    return row;
  }

  const prepared = async (args) => (prepare ? await prepare(args) : {}).extra ?? {};

  return {
    // VIEW in scope. Active rows, plus removed ones when asked. Bounded.
    async list(actor, rawPersonId, { includeInactive = false } = {}) {
      const personId = personIdSchema.parse(rawPersonId);
      return withTransaction(async (conn) => {
        await requireProfileAccess(actor, personId, VIEW, conn);
        return repository.list(personId, { includeInactive }, conn);
      });
    },

    async add(actor, rawPersonId, input) {
      const personId = personIdSchema.parse(rawPersonId);
      const data = addSchema.parse(input);
      return inTransaction(async (conn) => {
        await requireProfileAccess(actor, personId, EDIT, conn);
        await profileRepository.lockPerson(personId, conn); // serialises this person's writes, so the bound below cannot be raced
        if ((await repository.countActive(personId, conn)) >= LIST_ROW_LIMIT) throw tooMany();
        const extra = await prepared({ actor, conn, data, stored: null });
        let inserted;
        try {
          inserted = await repository.insert(personId, data, actor.id, conn, extra);
        } catch (error) {
          if (duplicateMessage && isDuplicateEntryError(error)) throw errors.conflict(duplicateMessage);
          throw error;
        }
        await writeAudit(actor, conn, { eventType: "CREATE", summary: `Profile: ${noun} added`, personId, id: inserted.id, changed: [...fieldKeys] });
        return inserted;
      });
    },

    async update(actor, rawPersonId, rawId, input) {
      const personId = personIdSchema.parse(rawPersonId);
      const id = rowIdSchema.parse(rawId);
      const data = updateSchema.parse(input);
      return inTransaction(async (conn) => {
        await requireProfileAccess(actor, personId, EDIT, conn);
        await profileRepository.lockPerson(personId, conn);
        const row = await lockedRow(personId, id, conn);
        if (row.updatedAt !== data.expectedUpdatedAt) throw errors.conflict(ROW_CONFLICT_MESSAGE);
        if (!row.isActive) throw errors.validation("This entry was removed. Bring it back before changing it.");

        const changed = fieldKeys.filter((key) => !sameValue(row[key], data[key]));
        const extra = await prepared({ actor, conn, data, stored: row });
        if (!changed.length) return { id, updatedAt: row.updatedAt };

        let updatedAt;
        try {
          updatedAt = await repository.update(personId, id, data, data.expectedUpdatedAt, actor.id, conn, extra);
        } catch (error) {
          if (duplicateMessage && isDuplicateEntryError(error)) throw errors.conflict(duplicateMessage);
          throw error;
        }
        await writeAudit(actor, conn, { eventType: "UPDATE", summary: `Profile: ${noun} changed`, personId, id, changed });
        return { id, updatedAt };
      });
    },

    // Removing = is_active 0. Nothing is deleted; the audit row says which entry was removed.
    async deactivate(actor, rawPersonId, rawId, input) {
      const personId = personIdSchema.parse(rawPersonId);
      const id = rowIdSchema.parse(rawId);
      const { expectedUpdatedAt } = rowRefSchema.parse(input);
      return inTransaction(async (conn) => {
        await requireProfileAccess(actor, personId, EDIT, conn);
        await profileRepository.lockPerson(personId, conn);
        const row = await lockedRow(personId, id, conn);
        if (row.updatedAt !== expectedUpdatedAt) throw errors.conflict(ROW_CONFLICT_MESSAGE);
        if (!row.isActive) return { id, updatedAt: row.updatedAt };
        const updatedAt = await repository.setActive(personId, id, false, expectedUpdatedAt, actor.id, conn);
        await writeAudit(actor, conn, { eventType: "UPDATE", summary: `Profile: ${noun} removed`, personId, id, changed: ["isActive"] });
        return { id, updatedAt };
      });
    },

    async reactivate(actor, rawPersonId, rawId, input) {
      const personId = personIdSchema.parse(rawPersonId);
      const id = rowIdSchema.parse(rawId);
      const { expectedUpdatedAt } = rowRefSchema.parse(input);
      return inTransaction(async (conn) => {
        await requireProfileAccess(actor, personId, EDIT, conn);
        await profileRepository.lockPerson(personId, conn);
        const row = await lockedRow(personId, id, conn);
        if (row.updatedAt !== expectedUpdatedAt) throw errors.conflict(ROW_CONFLICT_MESSAGE);
        if (row.isActive) return { id, updatedAt: row.updatedAt };
        if ((await repository.countActive(personId, conn)) >= LIST_ROW_LIMIT) throw tooMany();
        const updatedAt = await repository.setActive(personId, id, true, expectedUpdatedAt, actor.id, conn);
        await writeAudit(actor, conn, { eventType: "UPDATE", summary: `Profile: ${noun} restored`, personId, id, changed: ["isActive"] });
        return { id, updatedAt };
      });
    },
  };
}
