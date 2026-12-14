import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { toPaise } from "@/features/ip-bill/rules/bill-account-rules";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import * as ipDischargeEntryRepository from "@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository";
import { paymentSchema } from "@/features/ip-bill/validations/ip-bill-validation";
import { z } from "zod";

// Pending credit collection: the discharge bills of insurance / corporate patients that were left unpaid. The payment comes later and is a payment against the
// account (the IP billing service writes it, numbered and audited); when nothing is owed any more the credit is collected.

export const CREDIT_PAGE_SIZE = 25;
const collectSchema = z.object({ payment: paymentSchema });

export const ipCreditCollectionService = {
  async list(actor, { q, page, kind } = {}) {
    await requirePermission(actor, "IP.CREDITCOLL.VIEW");
    const p = Math.max(1, Number(page) || 1);
    const text = String(q ?? "").trim().slice(0, 100) || null;
    const which = ["cash", "credit"].includes(kind) ? kind : "all";
    const { rows, total } = await ipDischargeEntryRepository.listCollectable(actor.activeCampusId, { q: text, kind: which }, { limit: CREDIT_PAGE_SIZE, offset: (p - 1) * CREDIT_PAGE_SIZE });
    const withBalance = await Promise.all(rows.map(async (r) => ({ ...r, balance: (await ipBillService.accountSummary(r.admissionId)).balance })));
    const owed = withBalance.reduce((t, r) => t + Math.max(toPaise(r.balance), 0), 0);
    return { rows: withBalance, total, page: p, pageSize: CREDIT_PAGE_SIZE, q: text, kind: which, owedOnPage: `${Math.floor(owed / 100)}.${String(owed % 100).padStart(2, "0")}`, canCollect: hasPermission(actor, "IP.CREDITCOLL.ADD") };
  },

  // One payment against a credit discharge bill. A payment cannot be more than what is owed (the account refuses it).
  async collect(actor, admissionId, input) {
    await requirePermission(actor, "IP.CREDITCOLL.ADD");
    const data = collectSchema.parse(input);
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
      const entry = await ipDischargeEntryRepository.getLive(admission.id, conn, { forUpdate: true });
      if (!entry || (entry.creditStatus !== "PENDING" && entry.receiptStatus !== "PENDING")) throw errors.validation("There is nothing to collect for this patient.");
      const state = { conn, ...(await ipBillService.accountInTransaction(actor, conn, admission.id)) };
      const receipt = await ipBillService.receivePaymentIn(actor, state, data.payment);
      const { account } = await ipBillService.accountInTransaction(actor, conn, admission.id);
      const cleared = toPaise(account.balance) <= 0;
      if (cleared && entry.creditStatus === "PENDING") await ipDischargeEntryRepository.setCreditCollected(entry.id, conn);
      if (cleared && entry.receiptStatus === "PENDING") await ipDischargeEntryRepository.setReceiptDone(entry.id, conn);
      return { receiptEntryId: receipt.id, documentNo: receipt.documentNo, balance: account.balance, cleared };
    });
  },
};
