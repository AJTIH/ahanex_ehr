import "server-only";
import { auditSensitiveRead } from "@/lib/auth/sensitive";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { decryptValue, encryptValue, last4 } from "@/lib/profile/profile-crypto";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import * as sensitiveRepository from "@/features/profile/repositories/sensitiveRepository";
import { requireProfileAccess } from "@/features/profile/services/profileAccess";
import { enforceRevealLimit } from "@/features/profile/services/revealGuard";
import { masterChecker } from "@/features/profile/services/masterChecker";
import {
  auditRevealFailure,
  holdsSensitiveFor,
  inSensitiveTransaction,
  masked,
  numberOf,
  requireSensitiveFor,
  sectionToken,
  sensitiveAudit,
} from "@/features/profile/services/statutoryService";
import { personIdSchema } from "@/features/profile/validations/profile-validation";
import { BANK_REVEAL_FIELDS, saveBankSchema } from "@/features/profile/validations/sensitive-validation";

// The Bank section: bank (banks master), branch, account number (encrypted, last four in clear), IFSC and salary type.
// The same two-key contract as statutoryService: without both keys get() is { restricted: true } and person_bank is not read
// (the branch, IFSC, salary type and bank are not encrypted but are still returned only with both keys); reveal() / save()
// are refused. A bank change needs no second approver (owner decision); it is audited.

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";

const idOrNull = (value) => (value === null || value === undefined ? null : Number(value));

// input key -> column, for the plain fields. The audit names them only (their values are not recorded).
const PLAIN = [
  { key: "bankId", column: "bank_id", read: (row) => idOrNull(row?.bank_id) },
  { key: "branch", column: "branch", read: (row) => row?.branch ?? null },
  { key: "ifsc", column: "ifsc", read: (row) => row?.ifsc ?? null },
  { key: "salaryType", column: "salary_type", read: (row) => row?.salary_type ?? null },
];

function fieldsOf(row) {
  return {
    bankId: idOrNull(row?.bank_id),
    branch: row?.branch ?? null,
    accountNo: numberOf(row?.account_no_last4 ?? null),
    ifsc: row?.ifsc ?? null,
    salaryType: row?.salary_type ?? null,
  };
}

export const bankService = {
  async get(actor, rawPersonId) {
    const personId = personIdSchema.parse(rawPersonId);
    return withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, VIEW, conn);
      if (!holdsSensitiveFor(actor, term)) return { restricted: true };
      const updatedAt = (await profileRepository.getSectionToken(personId, "BANK", conn)) ?? null;
      const row = await sensitiveRepository.getBank(personId, conn);
      await auditSensitiveRead(actor, { entityType: "person_bank", entityId: personId, fields: ["bank"] }, conn);
      return { restricted: false, updatedAt, fields: fieldsOf(row) };
    });
  },

  async reveal(actor, rawPersonId, field) {
    const personId = personIdSchema.parse(rawPersonId);
    if (typeof field !== "string" || !BANK_REVEAL_FIELDS.includes(field)) throw errors.validation("Choose a field to reveal.");
    return withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, VIEW, conn);
      await requireSensitiveFor(actor, term, { entityType: "person_bank", entityId: personId });
      await enforceRevealLimit(actor); // only an authorized attempt counts; a refusal happens before anything is read
      const stored = await sensitiveRepository.getBankAccountNo(personId, conn);
      if (!stored) {
        await auditRevealFailure(actor, "person_bank", personId, "bank:account_no", "nothing recorded");
        throw errors.notFound("Nothing is recorded for this field.");
      }
      let value;
      try {
        value = decryptValue(stored);
      } catch (error) {
        await auditRevealFailure(actor, "person_bank", personId, "bank:account_no", "could not be decrypted");
        throw error;
      }
      await auditSensitiveRead(actor, { entityType: "person_bank", entityId: personId, fields: ["bank:account_no"] }, conn);
      return { value };
    });
  },

  // Each field: undefined = keep, null (blank) = clear, a value = replace.
  async save(actor, rawPersonId, input) {
    const personId = personIdSchema.parse(rawPersonId);
    const data = saveBankSchema.parse(input);
    return inSensitiveTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, EDIT, conn);
      await requireSensitiveFor(actor, term, { entityType: "person_bank", entityId: personId });
      await profileRepository.lockPerson(personId, conn);
      const token = await sectionToken(personId, "BANK", data.expectedUpdatedAt, conn);
      const current = await sensitiveRepository.getBank(personId, conn);

      const columns = {};
      const changed = [];
      const oldMasked = {};
      const newMasked = {};

      // A bank deactivated since still saves unchanged; a different one must be active in the campus.
      await masterChecker(actor).check("banks", data.bankId, current?.bank_id, "Choose an active bank.");

      for (const field of PLAIN) {
        const next = data[field.key];
        if (next === undefined) continue;
        if (field.read(current) === next) continue;
        columns[field.column] = next;
        changed.push(field.key);
      }

      if (data.accountNo !== undefined) {
        const storedTail = current?.account_no_last4 ?? null;
        if (data.accountNo === null) {
          if (storedTail) {
            columns.account_no_enc = null;
            columns.account_no_last4 = null;
          }
        } else {
          // Only a non-blank value reaches the crypto.
          columns.account_no_enc = encryptValue(data.accountNo);
          columns.account_no_last4 = last4(data.accountNo);
        }
        if ("account_no_enc" in columns) {
          changed.push("accountNo");
          oldMasked.accountNo = masked(storedTail);
          newMasked.accountNo = data.accountNo === null ? null : masked(last4(data.accountNo));
        }
      }

      if (!changed.length) return { updatedAt: token };

      const updatedAt = await profileRepository.touchSection(personId, "BANK", token, conn, actor.id);
      await sensitiveRepository.upsertBank(personId, columns, actor.id, conn);
      await sensitiveAudit(actor, conn, {
        eventType: token === null ? "CREATE" : "UPDATE",
        entityType: "person_bank",
        entityId: Number(personId),
        summary: "Profile: bank details saved",
        oldValues: { masked: oldMasked },
        newValues: { changed, masked: newMasked },
      });
      return { updatedAt };
    });
  },
};
