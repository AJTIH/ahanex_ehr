import "server-only";
import { getRequestContext } from "@/lib/auth/request-context";
import { resolveScope, scopeAllows } from "@/lib/auth/scope";
import { auditSensitiveRead, requireSensitive } from "@/lib/auth/sensitive";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { decryptValue, encryptValue, hashValue, last4, maskValue } from "@/lib/profile/profile-crypto";
import { auditService } from "@/services/auditService";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import * as sensitiveRepository from "@/features/profile/repositories/sensitiveRepository";
import { requireProfileAccess } from "@/features/profile/services/profileAccess";
import { enforceRevealLimit } from "@/features/profile/services/revealGuard";
import { personIdSchema } from "@/features/profile/validations/profile-validation";
import { STATUTORY_REVEAL_FIELDS, saveStatutorySchema } from "@/features/profile/validations/sensitive-validation";

// The Statutory section (PAN, Aadhaar, passport, licence, PF, UAN, ESI, NPS, LWF). Two keys, always (plan "Global Constraints"):
// HR.PROFILE.VIEW / EDIT for the person (requireProfileAccess) AND HR.SENSITIVE.VIEW for the person's current-term organization /
// department together with the user's own sensitive-access switch. Without both, get() answers { restricted: true } without
// reading person_statutory at all, and reveal() / save() are refused. Values leave the server only through reveal(); audit rows
// carry field NAMES and masked last-four characters, never a value, a ciphertext or a hash.

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
export const SENSITIVE = "HR.SENSITIVE.VIEW";
const STALE = "This section was changed by someone else. Reload and try again.";
export const DUPLICATE = "This number is already recorded for another person.";

// ---- shared by statutoryService and bankService ----

const termRecord = (term) => (term ? { organizationId: term.organization_id, departmentId: term.department_id } : null);

// Ruling R3: the read path decides "restricted" WITHOUT auditing (requireSensitive writes a PERMISSION_DENIED row each time,
// which a page view of an administrator without the switch would repeat on every visit). Same rule as requireSensitive + R5:
// the switch AND the right for the person's current term (a person with no term: only a campus-wide right).
export function holdsSensitiveFor(actor, term) {
  if (!actor?.sensitiveAccess) return false;
  const scope = resolveScope(actor, SENSITIVE);
  if (scope.all) return true;
  const record = termRecord(term);
  return Boolean(record && scopeAllows(scope, record, actor));
}

// A refusal or failure that must stay on record even though the transaction around it rolls back: written with recordSafe on its own
// connection (never `conn`). Field NAMES only - never a value, a hash or a ciphertext.
export async function auditRefusal(actor, entry) {
  const { ip } = await getRequestContext();
  await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId ?? null, ipAddress: ip, ...entry });
}

// The write / reveal path: requireSensitive (audited denial when a key is missing), then the same per-person scope check, whose denial
// is audited too (the same PERMISSION_DENIED event requireSensitive writes). `entity` names the section's table and the person.
export async function requireSensitiveFor(actor, term, entity) {
  const scope = await requireSensitive(actor, SENSITIVE);
  if (scope.all) return;
  const record = termRecord(term);
  if (record && scopeAllows(scope, record, actor)) return;
  await auditRefusal(actor, {
    eventType: "PERMISSION_DENIED",
    entityType: entity.entityType,
    entityId: Number(entity.entityId),
    summary: `Denied ${SENSITIVE} (the person is outside the user's scope)`,
  });
  throw errors.forbidden();
}

// A Reveal that could not return a value (nothing stored, or the stored value would not decrypt). Names the field kind only.
export async function auditRevealFailure(actor, entityType, personId, fieldName, reason) {
  await auditRefusal(actor, { eventType: "SENSITIVE_READ_FAILED", entityType, entityId: Number(personId), summary: `Reveal failed (${fieldName}: ${reason})` });
}

export async function sensitiveAudit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A deadlock or lock timeout means another save of the same person got there first: the same answer as a stale token.
export async function inSensitiveTransaction(callback) {
  try {
    return await withTransaction(callback);
  } catch (error) {
    if (error?.code === "ER_LOCK_DEADLOCK" || error?.code === "ER_LOCK_WAIT_TIMEOUT") throw errors.conflict(STALE);
    throw error;
  }
}

export async function sectionToken(personId, section, expectedUpdatedAt, conn) {
  const token = (await profileRepository.getSectionToken(personId, section, conn)) ?? null;
  if ((expectedUpdatedAt ?? null) !== token) throw errors.conflict(STALE);
  return token;
}

export const masked = (tail) => (tail ? maskValue(tail) : null);
export const numberOf = (tail) => ({ present: Boolean(tail), last4: tail || null });

// ---- the Statutory fields ----

// input key -> stored columns. `kind` is the profile-crypto hash kind (PAN and Aadhaar only). `reveal` is the Reveal field name.
const NUMBERS = [
  { key: "pan", reveal: "pan", enc: "pan_enc", last4: "pan_last4", hash: "pan_hash", kind: "pan" },
  { key: "aadhaar", reveal: "aadhaar", enc: "aadhaar_enc", last4: "aadhaar_last4", hash: "aadhaar_hash", kind: "aadhaar" },
  { key: "passport", reveal: "passport", enc: "passport_enc", last4: "passport_last4" },
  { key: "licence", reveal: "licence", enc: "licence_enc", last4: "licence_last4" },
  { key: "pfNo", reveal: "pf_no", enc: "pf_no_enc", last4: "pf_no_last4" },
  { key: "uan", reveal: "uan", enc: "uan_enc", last4: "uan_last4" },
  { key: "esiNo", reveal: "esi_no", enc: "esi_no_enc", last4: "esi_no_last4" },
  { key: "npsNo", reveal: "nps_no", enc: "nps_no_enc", last4: "nps_no_last4" },
  { key: "lwfNo", reveal: "lwf_no", enc: "lwf_no_enc", last4: "lwf_no_last4" },
];
const STATUSES = [
  { key: "pfStatus", column: "pf_status" },
  { key: "esiStatus", column: "esi_status" },
  { key: "npsStatus", column: "nps_status" },
  { key: "lwfStatus", column: "lwf_status" },
];
const flagOf = (value) => Boolean(Number(value ?? 0));

// A refused duplicate PAN / Aadhaar stays on record (outside the rolled-back transaction): the field kind(s) only, never the number.
async function auditDuplicate(actor, personId, kinds) {
  await auditRefusal(actor, {
    eventType: "PERMISSION_DENIED",
    entityType: "person_statutory",
    entityId: Number(personId),
    summary: `Refused duplicate statutory number (${kinds.join(", ")})`,
    newValues: { refused: kinds },
  });
}

// Which hash the UNIQUE index refused: read from the KEY NAME in the MySQL message (never its value), else every hash this save writes.
function duplicateKinds(error, columns) {
  const text = String(error?.sqlMessage ?? error?.message ?? "");
  const named = ["pan", "aadhaar"].filter((kind) => text.includes(`uk_person_statutory_${kind}_hash`));
  if (named.length) return named;
  return ["pan", "aadhaar"].filter((kind) => columns[`${kind}_hash`]);
}

function fieldsOf(row) {
  const tail = (column) => row?.[column] ?? null;
  return {
    pan: numberOf(tail("pan_last4")),
    aadhaar: numberOf(tail("aadhaar_last4")),
    passport: numberOf(tail("passport_last4")),
    licence: numberOf(tail("licence_last4")),
    pf: { status: flagOf(row?.pf_status), ...numberOf(tail("pf_no_last4")) },
    uan: numberOf(tail("uan_last4")),
    esi: { status: flagOf(row?.esi_status), ...numberOf(tail("esi_no_last4")) },
    nps: { status: flagOf(row?.nps_status), ...numberOf(tail("nps_no_last4")) },
    lwf: { status: flagOf(row?.lwf_status), ...numberOf(tail("lwf_no_last4")) },
  };
}

export const statutoryService = {
  async get(actor, rawPersonId) {
    const personId = personIdSchema.parse(rawPersonId);
    return withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, VIEW, conn);
      if (!holdsSensitiveFor(actor, term)) return { restricted: true };
      const updatedAt = (await profileRepository.getSectionToken(personId, "STATUTORY", conn)) ?? null;
      const row = await sensitiveRepository.getStatutory(personId, conn);
      await auditSensitiveRead(actor, { entityType: "person_statutory", entityId: personId, fields: ["statutory"] }, conn);
      return { restricted: false, updatedAt, fields: fieldsOf(row) };
    });
  },

  // One stored value in clear, for this response only. Each call writes its own audit row naming the field kind.
  async reveal(actor, rawPersonId, field) {
    const personId = personIdSchema.parse(rawPersonId);
    if (typeof field !== "string" || !STATUTORY_REVEAL_FIELDS.includes(field)) throw errors.validation("Choose a field to reveal.");
    const number = NUMBERS.find((entry) => entry.reveal === field);
    return withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, VIEW, conn);
      await requireSensitiveFor(actor, term, { entityType: "person_statutory", entityId: personId });
      await enforceRevealLimit(actor); // only an authorized attempt counts; a refusal happens before anything is read
      const stored = await sensitiveRepository.getStatutoryField(personId, number.enc, conn);
      if (!stored) {
        await auditRevealFailure(actor, "person_statutory", personId, `statutory:${field}`, "nothing recorded");
        throw errors.notFound("Nothing is recorded for this field.");
      }
      // A failed decrypt throws the generic PROFILE_CRYPTO error before the read audit row: nothing is returned, the transaction rolls
      // back; the failure itself is recorded outside the transaction.
      let value;
      try {
        value = decryptValue(stored);
      } catch (error) {
        await auditRevealFailure(actor, "person_statutory", personId, `statutory:${field}`, "could not be decrypted");
        throw error;
      }
      await auditSensitiveRead(actor, { entityType: "person_statutory", entityId: personId, fields: [`statutory:${field}`] }, conn);
      return { value };
    });
  },

  // Each number: undefined = keep, null (blank) = clear, a string = replace. Status flags: undefined = keep.
  async save(actor, rawPersonId, input) {
    const personId = personIdSchema.parse(rawPersonId);
    const data = saveStatutorySchema.parse(input);
    return inSensitiveTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, EDIT, conn);
      await requireSensitiveFor(actor, term, { entityType: "person_statutory", entityId: personId });
      await profileRepository.lockPerson(personId, conn);
      const token = await sectionToken(personId, "STATUTORY", data.expectedUpdatedAt, conn);
      const current = await sensitiveRepository.getStatutory(personId, conn);

      const columns = {};
      const changed = [];
      const oldMasked = {};
      const newMasked = {};
      const oldStatus = {};
      const newStatus = {};

      for (const number of NUMBERS) {
        const next = data[number.key];
        if (next === undefined) continue; // keep
        const storedTail = current?.[number.last4] ?? null;
        if (next === null) {
          if (!storedTail) continue; // nothing stored, nothing to clear
          columns[number.enc] = null;
          columns[number.last4] = null;
          if (number.hash) columns[number.hash] = null;
        } else {
          // Only a non-blank value reaches the crypto (a blank would encrypt "" and every blank would hash the same).
          if (number.hash) {
            const hash = hashValue(next, undefined, number.kind);
            if (await sensitiveRepository.findStatutoryHashOwner(number.kind, hash, personId, conn)) {
              await auditDuplicate(actor, personId, [number.kind]);
              throw errors.conflict(DUPLICATE);
            }
            columns[number.hash] = hash;
          }
          columns[number.enc] = encryptValue(next);
          columns[number.last4] = last4(next);
        }
        changed.push(number.key);
        oldMasked[number.key] = masked(storedTail);
        newMasked[number.key] = next === null ? null : masked(last4(next));
      }

      for (const status of STATUSES) {
        const next = data[status.key];
        if (next === undefined) continue;
        const stored = flagOf(current?.[status.column]);
        if (stored === next) continue;
        columns[status.column] = next ? 1 : 0;
        changed.push(status.key);
        oldStatus[status.key] = stored;
        newStatus[status.key] = next;
      }

      if (!changed.length) return { updatedAt: token };

      const updatedAt = await profileRepository.touchSection(personId, "STATUTORY", token, conn, actor.id);
      try {
        // INSERT vs UPDATE follows whether THIS person's row exists (read above, under the person lock), never the section token.
        // Never an upsert: ON DUPLICATE KEY UPDATE would turn a hash collision into an update of the OTHER person's row.
        if (!current) {
          await sensitiveRepository.insertStatutory(personId, columns, actor.id, conn);
        } else if ((await sensitiveRepository.updateStatutory(personId, columns, actor.id, conn)) !== 1) {
          throw errors.conflict(STALE);
        }
      } catch (error) {
        // A concurrent save of the same number on another person won the UNIQUE index.
        if (isDuplicateEntryError(error)) {
          await auditDuplicate(actor, personId, duplicateKinds(error, columns));
          throw errors.conflict(DUPLICATE);
        }
        throw error;
      }
      await sensitiveAudit(actor, conn, {
        eventType: token === null ? "CREATE" : "UPDATE",
        entityType: "person_statutory",
        entityId: Number(personId),
        summary: "Profile: statutory details saved",
        oldValues: { masked: oldMasked, status: oldStatus },
        newValues: { changed, masked: newMasked, status: newStatus },
      });
      return { updatedAt };
    });
  },
};
