import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, asStockBusy, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import { addDays, expiryState } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import * as stockRepository from "@/features/inventory/repositories/stockRepository";
import * as purchaseOrderRepository from "@/features/purchase/repositories/purchaseOrderRepository";
import * as stockTransferRepository from "@/features/purchase/repositories/stockTransferRepository";
import { canTransfer } from "@/features/purchase/rules/transfer-rules";
import { PAGE_SIZE, STORE_BATCH_LIMIT } from "@/features/purchase/constants/purchase-constants";
import { saveTransferSchema, transferFilterSchema } from "@/features/purchase/validations/purchase-validation";

// The one owner of stock_transfers and their lines: stock moved between two stores of the campus, in one step (OUT of the source and IN to the
// destination, in one transaction), never edited or deleted (a mistake is corrected with a transfer the other way). No GST.
//
// Order inside the write: permission -> parse -> one transaction:
//   (1) the request key (plain read: a replay returns the transfer already made, nothing is written)
//   (2) the date (not in the future), source != destination, BOTH stores are active stores of this campus - all BEFORE any lock, because
//       locking a store's row of a batch creates a department_stock row, and a department that is not a store would be a foreign key error
//   (3) no batch twice in the payload
//   (4) the batches and BOTH stores' rows of each, locked in one global order (stockService.lockStoreBatches: batch id, then department id),
//       so a transfer A->B and one B->A never wait on each other in a circle; a batch that is not of this campus is "Batch not found"
//   (5) per line: the quantity against the source's on-hand, then canTransfer (expired, whole quantity)
//   (6) the STOCK_TRANSFER number  (7) header + lines  (8) per line, batch id ascending: transferOut then transferIn (with the ledger rows)
//   (9) audit.

const DUPLICATE = "This transfer was just saved by someone else, or a number was just used. Check the transfers list.";

const notFound = () => new AppError("Stock transfer not found.", { code: "STOCK_TRANSFER_NOT_FOUND", status: 404 });
const positiveId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "stock_transfers", ...entry }, conn);
}

// What a repeated request key gets back: the transfer it already made (nothing is written again).
const replayOf = (t) => ({ id: t.id, transferNo: t.transferNo, lineCount: t.lineCount, replay: true });

async function saveIn(conn, actor, data, today) {
  const campusId = Number(actor.activeCampusId);

  // (1) A repeated request key: the transfer already made.
  const existing = await stockTransferRepository.findTransferByRequestId(campusId, data.requestId, conn);
  if (existing) return replayOf(existing);

  // (2) Date, the two stores. The date rule (not in the future) is an assumption: open-questions.md.
  if (data.transferDate > today) throw errors.validation("The transfer date cannot be in the future.");
  if (data.fromDepartmentId === data.toDepartmentId) throw errors.validation("Choose a different store to send to.");
  const from = await stockRepository.getStockableDepartment(campusId, data.fromDepartmentId, conn);
  if (!from) throw errors.validation("Choose an active store of this campus to send from.");
  const to = await stockRepository.getStockableDepartment(campusId, data.toDepartmentId, conn);
  if (!to) throw errors.validation("Choose an active store of this campus to send to.");

  // (3) One line per batch: the screen adds the quantities together.
  const seen = new Set();
  for (const line of data.lines) {
    if (seen.has(line.batchId)) throw errors.validation("A batch is on the transfer twice. Add the quantities together.");
    seen.add(line.batchId);
  }

  // (4) Both stores' rows of every batch, locked in one global order. An unknown batch (or one of another campus) is "Batch not found".
  const locked = await stockService.lockStoreBatches(
    conn,
    actor,
    data.lines.flatMap((l) => [
      { batchId: l.batchId, departmentId: from.id },
      { batchId: l.batchId, departmentId: to.id },
    ]),
  );

  // (5) The quantities and the batches' expiry, against what the source holds now.
  const lines = data.lines.map((line, index) => {
    const batch = locked.get(`${line.batchId}:${from.id}`);
    const onHand = batch.qtyOnHand;
    if (line.quantity > onHand) {
      throw errors.validation(`${batch.itemName}, batch ${batch.batchNo}: only ${onHand} ${batch.unit} in ${from.name} (${line.quantity} entered).`);
    }
    const reason = canTransfer({ onHand, quantity: line.quantity, expired: expiryState(batch.expiryDate, today) === "EXPIRED", sameStore: from.id === to.id });
    if (reason) throw errors.validation(`${batch.itemName}, batch ${batch.batchNo}: ${reason}`);
    return { lineNo: index + 1, batch, quantity: line.quantity };
  });

  // (6) The transfer number.
  const { formatted: transferNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "STOCK_TRANSFER" });

  // (7) Header and lines (in the form's order).
  const transferId = await stockTransferRepository.insertTransfer(
    {
      campusId: actor.activeCampusId,
      transferNo,
      fromDepartmentId: from.id,
      toDepartmentId: to.id,
      transferDate: data.transferDate,
      reason: data.reason ?? null,
      requestId: data.requestId,
      createdBy: actor.id,
    },
    conn,
  );
  for (const l of lines) {
    await stockTransferRepository.insertTransferLine({ transferId, lineNo: l.lineNo, itemId: l.batch.itemId, batchId: l.batch.id, quantity: l.quantity }, conn);
  }

  // (8) Stock: per line, batch id ascending (the order the batches were locked in), OUT of the source and then IN to the destination.
  for (const l of [...lines].sort((a, b) => a.batch.id - b.batch.id)) {
    await stockService.transferOut(conn, actor, { batch: l.batch, departmentId: from.id, quantity: l.quantity, transferId, transferNo });
    await stockService.transferIn(conn, actor, { batchId: l.batch.id, departmentId: to.id, quantity: l.quantity, transferId, transferNo });
  }

  // (9) Audit: ids, stores and the line count only.
  await audit(actor, conn, {
    eventType: "STOCK_TRANSFERRED",
    entityId: transferId,
    summary: `Stock transferred: ${transferNo} from ${from.code} to ${to.code}`,
    newValues: { transferNo, fromDepartmentId: from.id, toDepartmentId: to.id, transferDate: data.transferDate, lineCount: lines.length },
  });
  return { id: transferId, transferNo, lineCount: lines.length };
}

export const stockTransferService = {
  // What the transfer screen needs: today, the campus's active stores, and - once a source store is chosen - what it holds (on hand above 0,
  // not expired) to pick from. A source that is not an active store of this campus is refused.
  async formOptions(actor, { fromDepartmentId } = {}) {
    await requirePermission(actor, "PUR.TRANSFER.ADD");
    const campusId = Number(actor.activeCampusId);
    const today = todayInClinic();
    const stores = await stockRepository.listStockableDepartments(campusId);
    let batches = [];
    let truncated = false;
    if (fromDepartmentId !== undefined && fromDepartmentId !== null && fromDepartmentId !== "") {
      const id = positiveId(fromDepartmentId);
      const source = id ? await stockRepository.getStockableDepartment(campusId, id) : null;
      if (!source) throw errors.validation("Choose an active store of this campus to send from.");
      const held = await stockTransferRepository.listStoreBatches(campusId, source.id);
      // The repository cuts its list at STORE_BATCH_LIMIT before the expired ones are filtered out here: a full raw list means some may be missing.
      truncated = held.length >= STORE_BATCH_LIMIT;
      batches = held.filter((b) => b.qtyOnHand > 0 && expiryState(b.expiryDate, today) !== "EXPIRED");
    }
    return { today, stores, batches, truncated };
  },

  // Move stock between two stores. A repeated request key returns the transfer already made.
  async save(actor, input) {
    await requirePermission(actor, "PUR.TRANSFER.ADD");
    const data = saveTransferSchema.parse(input);
    const today = todayInClinic();
    const campusId = Number(actor.activeCampusId);
    try {
      return await withTransaction((conn) => saveIn(conn, actor, data, today));
    } catch (error) {
      // A double submit that lost the race (it found the stock already moved and refused): the request key read again here, outside the
      // rolled-back transaction, sees the committed transfer and reports it as the replay it is.
      if (error instanceof AppError && (error.status === 400 || error.status === 409)) {
        const again = await stockTransferRepository.findTransferByRequestId(campusId, data.requestId);
        if (again) return replayOf(again);
        throw error;
      }
      if (isDuplicateEntryError(error)) {
        // Two clicks racing: the other one wrote first (the transaction above rolled back), so this one reports that transfer.
        const again = await stockTransferRepository.findTransferByRequestId(campusId, data.requestId);
        if (again) return replayOf(again);
        throw errors.conflict(DUPLICATE);
      }
      throw asStockBusy(error);
    }
  },

  // A page of transfers: a date range (default the last 30 days), optional store (either side) and transfer number.
  async listRecent(actor, filter = {}) {
    await requirePermission(actor, "PUR.TRANSFER.VIEW");
    const f = transferFilterSchema.parse(filter ?? {});
    const to = f.to ?? todayInClinic();
    const from = f.from ?? addDays(to, -30);
    if (from > to) throw errors.validation("The start date is after the end date.");
    const { rows, total } = await stockTransferRepository.listTransfers(actor.activeCampusId, {
      from,
      to,
      departmentId: f.departmentId,
      q: f.q,
      limit: PAGE_SIZE,
      offset: (f.page - 1) * PAGE_SIZE,
    });
    return { rows, total, page: f.page, pageSize: PAGE_SIZE, from, to };
  },

  async get(actor, id) {
    await requirePermission(actor, "PUR.TRANSFER.VIEW");
    const transferId = positiveId(id);
    if (!transferId) throw notFound();
    const transfer = await stockTransferRepository.getTransfer(transferId, Number(actor.activeCampusId));
    if (!transfer || transfer.campusId !== Number(actor.activeCampusId)) throw notFound();
    const lines = await stockTransferRepository.listTransferLines(transfer.id);
    return { transfer, lines };
  },

  // What the transfer note print shows: the transfer, both stores and the lines. The print is audited.
  async document(actor, id) {
    await requirePermission(actor, "PUR.TRANSFER.PRINT");
    const transferId = positiveId(id);
    if (!transferId) throw notFound();
    const transfer = await stockTransferRepository.getTransfer(transferId, Number(actor.activeCampusId));
    if (!transfer || transfer.campusId !== Number(actor.activeCampusId)) throw notFound();
    const [lines, campus] = await Promise.all([stockTransferRepository.listTransferLines(transfer.id), purchaseOrderRepository.getCampusTax(actor.activeCampusId)]);
    await withTransaction((conn) =>
      audit(actor, conn, {
        eventType: "STOCK_TRANSFER_PRINTED",
        entityId: transfer.id,
        summary: `Stock transfer ${transfer.transferNo} printed`,
        newValues: { transferNo: transfer.transferNo },
      }),
    );
    return {
      transfer,
      lines,
      clinic: { name: campus?.name ?? null },
      totals: { lineCount: lines.length, quantity: lines.reduce((t, l) => t + l.quantity, 0) },
    };
  },
};
