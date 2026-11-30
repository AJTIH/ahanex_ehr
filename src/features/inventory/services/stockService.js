import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { MOVE_KINDS } from "@/features/inventory/constants/inventory-constants";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import * as stockRepository from "@/features/inventory/repositories/stockRepository";
import { addDays, expiryState, fromPaise, summarizeItems, toPaise } from "@/features/inventory/rules/stock-rules";
import { ledgerFilterSchema, moveStockSchema } from "@/features/inventory/validations/inventory-validation";

// The one owner of stock_batches, stock_ledger and stock_adjustments (CLAUDE.md rule 2). A batch's quantity changes only here, and always
// together with a ledger row in the same transaction. The purchase receipt service calls receiveBatch() inside its own transaction.
// Nothing is edited or deleted: a correction is a new movement.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

const batchNotFound = () => new AppError("Batch not found.", { code: "BATCH_NOT_FOUND", status: 404 });
const sameDate = (a, b) => (a ?? null) === (b ?? null);

export const stockService = {
  // Called by the purchase receipt service inside its transaction. Adds the quantity to the item's batch (creating it when new) and writes
  // the ledger row. A batch number that already exists must carry the same expiry date, cost and MRP, or the stock would be valued wrongly.
  async receiveBatch(conn, actor, { item, line, receiptId }) {
    const campusId = actor.activeCampusId;
    const existing = await stockRepository.getBatchByNoForUpdate(campusId, item.id, line.batchNo, conn);
    let batchId;
    let balance;
    if (existing) {
      if (!sameDate(existing.expiryDate, line.expiryDate) || toPaise(existing.unitCost) !== toPaise(line.unitCost) || toPaise(existing.mrp) !== toPaise(line.mrp)) {
        throw errors.validation(`Batch ${line.batchNo} of ${item.name} already exists with a different expiry date, cost or MRP. Use a new batch number.`);
      }
      batchId = existing.id;
      balance = existing.qtyOnHand + line.quantity;
      await stockRepository.setBatchQuantity(batchId, balance, conn);
    } else {
      balance = line.quantity;
      batchId = await stockRepository.insertBatch({ campusId, itemId: item.id, batchNo: line.batchNo, expiryDate: line.expiryDate, unitCost: line.unitCost, mrp: line.mrp, qtyOnHand: balance }, conn);
    }
    await stockRepository.insertLedger(
      { campusId, itemId: item.id, batchId, movementType: "RECEIPT", quantity: line.quantity, balanceAfter: balance, sourceType: "PURCHASE_RECEIPT", sourceId: receiptId, reason: null, createdBy: actor.id },
      conn,
    );
    return { batchId, balance };
  },

  // For the pharmacy service, inside its transaction, BEFORE it prices the sale: locks the batches in id order (so two sales never wait on each
  // other in a circle) and returns them, as they are now, in a Map by id. A batch that does not exist here is "not found".
  async lockBatches(conn, actor, batchIds) {
    const found = new Map();
    for (const id of [...new Set(batchIds)].sort((a, b) => a - b)) {
      const batch = await stockRepository.getBatchForUpdate(id, conn);
      if (!batch || batch.campusId !== Number(actor.activeCampusId)) throw batchNotFound();
      found.set(batch.id, batch);
    }
    return found;
  },

  // Takes `quantity` out of a batch that lockBatches() returned, for a pharmacy sale, with its ledger row. An expired batch cannot be sold and
  // a batch cannot go below zero.
  async sell(conn, actor, { batch, quantity, saleId, saleNo }) {
    if (expiryState(batch.expiryDate, todayInClinic()) === "EXPIRED") throw errors.validation(`Batch ${batch.batchNo} of ${batch.itemName} has expired and cannot be sold.`);
    if (quantity > batch.qtyOnHand) throw errors.validation(`${batch.itemName}, batch ${batch.batchNo}: only ${batch.qtyOnHand} ${batch.unit} is available.`);
    const balance = batch.qtyOnHand - quantity;
    await stockRepository.setBatchQuantity(batch.id, balance, conn);
    await stockRepository.insertLedger(
      { campusId: actor.activeCampusId, itemId: batch.itemId, batchId: batch.id, movementType: "SALE", quantity: -quantity, balanceAfter: balance, sourceType: "PHARMACY_SALE", sourceId: saleId, reason: `Sale ${saleNo}`, createdBy: actor.id },
      conn,
    );
    return balance;
  },

  // Puts the quantity of a cancelled pharmacy sale back into the batch it came from, with its ledger row.
  async restore(conn, actor, { batchId, quantity, saleId, saleNo }) {
    const batch = await stockRepository.getBatchForUpdate(batchId, conn);
    if (!batch || batch.campusId !== Number(actor.activeCampusId)) throw batchNotFound();
    const balance = batch.qtyOnHand + quantity;
    await stockRepository.setBatchQuantity(batch.id, balance, conn);
    await stockRepository.insertLedger(
      { campusId: actor.activeCampusId, itemId: batch.itemId, batchId: batch.id, movementType: "SALE_RETURN", quantity, balanceAfter: balance, sourceType: "PHARMACY_SALE", sourceId: saleId, reason: `Sale ${saleNo} cancelled`, createdBy: actor.id },
      conn,
    );
    return balance;
  },

  // Items with their totals, low-stock flag and nearest expiry, plus the batches with stock, each marked OK / NEAR / EXPIRED / NONE.
  async overview(actor) {
    await requirePermission(actor, "INV.STOCK.VIEW");
    const today = todayInClinic();
    const [items, batches] = await Promise.all([masterRepository.listItems(actor.activeCampusId), stockRepository.listStockedBatches(actor.activeCampusId)]);
    const rows = batches.map((b) => ({ ...b, expiryState: expiryState(b.expiryDate, today), value: fromPaise(b.qtyOnHand * toPaise(b.unitCost)) }));
    // An item with no stock still shows (so a low-stock item that ran out is not hidden); an inactive item shows only while it has stock.
    const summary = summarizeItems(items, batches).filter((i) => i.isActive || i.totalQty > 0);
    return { today, items: summary, batches: rows };
  },

  // The ledger of a date range (the last 30 days when none is given), newest first, for one item or all.
  async ledger(actor, input = {}) {
    await requirePermission(actor, "INV.STOCK.VIEW");
    const filter = ledgerFilterSchema.parse(input);
    const to = filter.to ?? todayInClinic();
    const from = filter.from ?? addDays(to, -30);
    if (from > to) throw errors.validation("The start date is after the end date.");
    const rows = await stockRepository.listLedger(actor.activeCampusId, { itemId: filter.itemId ?? null, from, to });
    return { rows, from, to, itemId: filter.itemId ?? null };
  },

  // The item list for the ledger filter.
  async ledgerItemOptions(actor) {
    await requirePermission(actor, "INV.STOCK.VIEW");
    const items = await masterRepository.listItems(actor.activeCampusId);
    return items.map((i) => ({ id: i.id, code: i.code, name: i.name }));
  },

  // Issue for use, adjust up, adjust down. Each kind has its own right (authorization), a reason is required, and the quantity taken out
  // may not pass what the batch holds. An expired batch cannot be issued (it can be written off with "Adjust down").
  async move(actor, input) {
    const data = moveStockSchema.parse(input);
    const kind = MOVE_KINDS[data.kind];
    await requirePermission(actor, kind.right);
    return withTransaction(async (conn) => {
      const batch = await stockRepository.getBatchForUpdate(data.batchId, conn);
      if (!batch || batch.campusId !== Number(actor.activeCampusId)) throw batchNotFound();
      if (data.kind === "ISSUE" && expiryState(batch.expiryDate, todayInClinic()) === "EXPIRED") {
        throw errors.validation(`Batch ${batch.batchNo} of ${batch.itemName} has expired and cannot be issued. Write it off with "Adjust down".`);
      }
      if (kind.sign < 0 && data.quantity > batch.qtyOnHand) throw errors.validation(`Only ${batch.qtyOnHand} ${batch.unit} is in this batch.`);
      const balance = batch.qtyOnHand + kind.sign * data.quantity;

      const adjustmentId = await stockRepository.insertAdjustment({ campusId: actor.activeCampusId, itemId: batch.itemId, batchId: batch.id, kind: data.kind, quantity: data.quantity, reason: data.reason, createdBy: actor.id }, conn);
      await stockRepository.setBatchQuantity(batch.id, balance, conn);
      await stockRepository.insertLedger(
        {
          campusId: actor.activeCampusId,
          itemId: batch.itemId,
          batchId: batch.id,
          movementType: data.kind === "ISSUE" ? "ISSUE" : data.kind === "INCREASE" ? "ADJUST_IN" : "ADJUST_OUT",
          quantity: kind.sign * data.quantity,
          balanceAfter: balance,
          sourceType: "ADJUSTMENT",
          sourceId: adjustmentId,
          reason: data.reason,
          createdBy: actor.id,
        },
        conn,
      );
      await audit(actor, conn, {
        eventType: `STOCK_${data.kind}`,
        entityType: "stock_adjustments",
        entityId: adjustmentId,
        summary: `${kind.label}: ${data.quantity} ${batch.unit} of ${batch.itemCode} batch ${batch.batchNo}`,
        newValues: { itemId: batch.itemId, batchId: batch.id, kind: data.kind, quantity: data.quantity, balanceAfter: balance, reason: data.reason },
      });
      return { adjustmentId, balance };
    });
  },
};
