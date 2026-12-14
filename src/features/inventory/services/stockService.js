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

// The one owner of stock_batches, department_stock, stock_ledger and stock_adjustments (CLAUDE.md rule 2). Every stock location is a store
// (a department with is_store = 1) and a store's quantity of a batch (department_stock) changes only here, always together with a stock_ledger
// row that names the store and carries the store's balance after the movement, in the same transaction. The store's row is locked
// (getStockForUpdate) before it is read for a change, and a quantity never goes below zero. The purchase receipt, pharmacy and IP medicine
// services call receiveBatch / lockBatches / sell / restore / issueToAdmission / returnFromAdmission, and the purchase return and stock transfer
// services lockStoreBatches / returnToSupplier / transferOut / transferIn, inside their own transaction.
// Nothing is edited or deleted: a correction is a new movement.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

const batchNotFound = () => new AppError("Batch not found.", { code: "BATCH_NOT_FOUND", status: 404 });
const sameDate = (a, b) => (a ?? null) === (b ?? null);
const optionalId = (v) => (Number(v) > 0 ? Number(v) : null);

// Locks a store's row of a batch and sets its new quantity, with the ledger row. `quantity` is signed; the caller has already refused a
// quantity that would take the store below zero (checked again here, so no path can write a negative balance). Returns the new balance.
async function changeStock(conn, actor, { departmentId, batch, quantity, movementType, sourceType, sourceId, reason, current }) {
  const campusId = actor.activeCampusId;
  const onHand = current ?? (await stockRepository.getStockForUpdate({ campusId, departmentId, batchId: batch.id }, conn));
  const balance = onHand + quantity;
  if (balance < 0) throw errors.validation(`${batch.itemName}, batch ${batch.batchNo}: only ${onHand} ${batch.unit} is available.`);
  await stockRepository.setStockQuantity({ campusId, departmentId, batchId: batch.id, quantity: balance }, conn);
  await stockRepository.insertLedger(
    { campusId, departmentId, itemId: batch.itemId, batchId: batch.id, movementType, quantity, balanceAfter: balance, sourceType, sourceId, reason, createdBy: actor.id },
    conn,
  );
  return balance;
}

// A batch of this campus by id, locked (or "not found").
async function lockedBatch(conn, actor, batchId) {
  const batch = await stockRepository.getBatchForUpdate(batchId, conn);
  if (!batch || batch.campusId !== Number(actor.activeCampusId)) throw batchNotFound();
  return batch;
}

export const stockService = {
  // Called by the goods receipt service inside its transaction. Adds the quantity plus the free quantity (free goods are stock too, on the same
  // batch, though not billed) to the store's stock of the item's batch (creating the batch when new) and writes one ledger row. A batch number
  // that already exists must carry the same expiry date, cost, MRP and GST rate, or the stock would be valued wrongly.
  async receiveBatch(conn, actor, { item, line, receiptId, departmentId }) {
    // The caller resolves the store (storeMapService.resolveDepartment); never guess one here.
    if (!(Number(departmentId) > 0)) throw errors.validation("Choose the store the goods go into.");
    const stockIn = Number(line.quantity) + Number(line.freeQuantity ?? 0);
    if (!Number.isInteger(stockIn) || stockIn <= 0) throw errors.validation(`${item.name}: enter a quantity of at least 1.`);
    const campusId = actor.activeCampusId;
    const existing = await stockRepository.getBatchByNoForUpdate(campusId, item.id, line.batchNo, conn);
    let batchId;
    if (existing) {
      if (!sameDate(existing.expiryDate, line.expiryDate) || toPaise(existing.unitCost) !== toPaise(line.unitCost) || toPaise(existing.mrp) !== toPaise(line.mrp) || toPaise(existing.gstRate) !== toPaise(line.gstRate ?? "0")) {
        throw errors.validation(`Batch ${line.batchNo} of ${item.name} already exists with a different expiry date, cost, MRP or GST rate. Use a new batch number.`);
      }
      batchId = existing.id;
    } else {
      batchId = await stockRepository.insertBatch({ campusId, itemId: item.id, batchNo: line.batchNo, expiryDate: line.expiryDate, unitCost: line.unitCost, mrp: line.mrp, gstRate: line.gstRate ?? "0.00" }, conn);
    }
    const balance = await changeStock(conn, actor, {
      departmentId,
      batch: { id: batchId, itemId: item.id, itemName: item.name, batchNo: line.batchNo, unit: item.unit },
      quantity: stockIn,
      movementType: "RECEIPT",
      sourceType: "PURCHASE_RECEIPT",
      sourceId: receiptId,
      reason: null,
    });
    return { batchId, balance };
  },

  // For the pharmacy and IP medicine services, inside their transaction, BEFORE they price or allocate: locks the batches in id order (so two
  // sales never wait on each other in a circle), then locks the store's row of each, and returns them in a Map by id, each with the store
  // (departmentId) and that store's quantity (qtyOnHand, 0 when the store holds none). A batch that does not exist here is "not found".
  async lockBatches(conn, actor, batchIds, departmentId) {
    const found = new Map();
    for (const id of [...new Set(batchIds)].sort((a, b) => a - b)) {
      const batch = await lockedBatch(conn, actor, id);
      const qtyOnHand = await stockRepository.getStockForUpdate({ campusId: actor.activeCampusId, departmentId, batchId: batch.id }, conn);
      found.set(batch.id, { ...batch, departmentId, qtyOnHand });
    }
    return found;
  },

  // Takes `quantity` out of the store's stock of a batch that lockBatches() returned (batch.departmentId), for a pharmacy sale, with its
  // ledger row. An expired batch cannot be sold and the store's quantity cannot go below zero.
  async sell(conn, actor, { batch, quantity, saleId, saleNo }) {
    if (expiryState(batch.expiryDate, todayInClinic()) === "EXPIRED") throw errors.validation(`Batch ${batch.batchNo} of ${batch.itemName} has expired and cannot be sold.`);
    return changeStock(conn, actor, { departmentId: batch.departmentId, batch, quantity: -quantity, movementType: "SALE", sourceType: "PHARMACY_SALE", sourceId: saleId, reason: `Sale ${saleNo}` });
  },

  // Puts the quantity of a cancelled pharmacy sale back into the store it came from, with its ledger row. Optional `reason`, `sourceType` and
  // `sourceId` let another document use it: a pharmacy sale return passes sourceType PHARMACY_SALE_RETURN, sourceId = the return id and reason
  // "Sale return <return_no>", with departmentId = the sale's store. Without them the row is the cancel/edit row (PHARMACY_SALE, sale id, "Sale
  // <no> cancelled"). Lock order: this locks the batch row itself; a caller restoring several batches in one document must first lock them with
  // lockBatches / lockStoreBatches (batch id ascending, then the store row, department id ascending) and call restore in that same ascending order.
  async restore(conn, actor, { batchId, departmentId, quantity, saleId, saleNo, reason, sourceType, sourceId }) {
    const batch = await lockedBatch(conn, actor, batchId);
    return changeStock(conn, actor, {
      departmentId,
      batch,
      quantity,
      movementType: "SALE_RETURN",
      sourceType: sourceType ?? "PHARMACY_SALE",
      sourceId: sourceId ?? saleId,
      reason: reason ?? `Sale ${saleNo} cancelled`,
    });
  },

  // Takes `quantity` out of the store's stock of a batch that lockBatches() returned, for medicine issued to an admitted patient, with its ledger row.
  async issueToAdmission(conn, actor, { batch, quantity, issueId, ipNo }) {
    if (expiryState(batch.expiryDate, todayInClinic()) === "EXPIRED") throw errors.validation(`Batch ${batch.batchNo} of ${batch.itemName} has expired and cannot be issued.`);
    return changeStock(conn, actor, { departmentId: batch.departmentId, batch, quantity: -quantity, movementType: "IP_ISSUE", sourceType: "IP_MEDICINE", sourceId: issueId, reason: `Issued to ${ipNo}` });
  },

  // Puts unused medicine returned from an admitted patient back into the store it was issued from, with its ledger row.
  async returnFromAdmission(conn, actor, { batchId, departmentId, quantity, issueId, ipNo }) {
    const batch = await lockedBatch(conn, actor, batchId);
    return changeStock(conn, actor, { departmentId, batch, quantity, movementType: "IP_RETURN", sourceType: "IP_MEDICINE", sourceId: issueId, reason: `Returned from ${ipNo}` });
  },

  // For the purchase return and stock transfer services, inside their transaction, BEFORE they check quantities: locks the batches in id order
  // and, right after each batch, its rows in the stores named (department id order) - the same order lockBatches uses (batch, then its store
  // rows), so a return, a transfer A->B, a transfer B->A and a sale never wait on each other in a circle. Pairs are { batchId, departmentId };
  // repeats are locked once. Returns a Map keyed `${batchId}:${departmentId}` of the batch with departmentId and that store's quantity
  // (qtyOnHand, 0 when the store holds none). A batch that is not of this campus is "not found".
  async lockStoreBatches(conn, actor, pairs) {
    const byBatch = new Map();
    for (const p of pairs) {
      const batchId = Number(p.batchId);
      const departmentId = Number(p.departmentId);
      if (!byBatch.has(batchId)) byBatch.set(batchId, new Set());
      byBatch.get(batchId).add(departmentId);
    }
    const found = new Map();
    for (const batchId of [...byBatch.keys()].sort((a, b) => a - b)) {
      const batch = await lockedBatch(conn, actor, batchId);
      for (const departmentId of [...byBatch.get(batchId)].sort((a, b) => a - b)) {
        const qtyOnHand = await stockRepository.getStockForUpdate({ campusId: actor.activeCampusId, departmentId, batchId: batch.id }, conn);
        found.set(`${batch.id}:${departmentId}`, { ...batch, departmentId, qtyOnHand });
      }
    }
    return found;
  },

  // Sends `quantity` of a batch back to the supplier from the store it was received into (a purchase return / debit note), with its ledger row.
  // An expired batch CAN be returned (that is the usual reason); the store's quantity cannot go below zero.
  async returnToSupplier(conn, actor, { batch, departmentId, quantity, returnId, returnNo }) {
    return changeStock(conn, actor, { departmentId, batch, quantity: -quantity, movementType: "PURCHASE_RETURN", sourceType: "PURCHASE_RETURN", sourceId: returnId, reason: `Return ${returnNo}` });
  },

  // Takes `quantity` of a batch out of the source store of a stock transfer, with its ledger row. An expired batch cannot be moved (it is
  // written off instead) and the store's quantity cannot go below zero. Always followed by transferIn() in the same transaction.
  async transferOut(conn, actor, { batch, departmentId, quantity, transferId, transferNo }) {
    if (expiryState(batch.expiryDate, todayInClinic()) === "EXPIRED") {
      throw errors.validation(`Batch ${batch.batchNo} of ${batch.itemName} has expired and cannot be transferred. Write it off with "Adjust down".`);
    }
    return changeStock(conn, actor, { departmentId, batch, quantity: -quantity, movementType: "TRANSFER_OUT", sourceType: "STOCK_TRANSFER", sourceId: transferId, reason: `Transfer ${transferNo}` });
  },

  // Puts the quantity of a stock transfer into the destination store, with its ledger row.
  async transferIn(conn, actor, { batchId, departmentId, quantity, transferId, transferNo }) {
    const batch = await lockedBatch(conn, actor, batchId);
    return changeStock(conn, actor, { departmentId, batch, quantity, movementType: "TRANSFER_IN", sourceType: "STOCK_TRANSFER", sourceId: transferId, reason: `Transfer ${transferNo}` });
  },

  // Items with their totals (across every store, or the one store asked for), low-stock flag and nearest expiry, plus the stock rows (one per
  // store and batch), each marked OK / NEAR / EXPIRED / NONE. The reorder level is campus-wide, so isLow is always measured on every store's
  // stock; a view of one store lists only the items that store holds, with that store's totals and rows.
  async overview(actor, { departmentId = null } = {}) {
    await requirePermission(actor, "INV.STOCK.VIEW");
    const today = todayInClinic();
    const storeId = optionalId(departmentId);
    const [items, allRows] = await Promise.all([masterRepository.listItems(actor.activeCampusId), stockRepository.listStockedBatches(actor.activeCampusId, { departmentId: null })]);
    const batches = storeId ? allRows.filter((b) => b.departmentId === storeId) : allRows;
    const rows = batches.map((b) => ({ ...b, expiryState: expiryState(b.expiryDate, today), value: fromPaise(b.qtyOnHand * toPaise(b.unitCost)) }));
    // All stores: an item with no stock still shows (so a low-stock item that ran out is not hidden); an inactive item shows only while it has
    // stock. One store: only the items with stock in that store.
    const summary = summarizeItems(items, batches, { lowFrom: allRows }).filter((i) => (storeId ? i.totalQty > 0 : i.isActive || i.totalQty > 0));
    return { today, items: summary, batches: rows };
  },

  // The ledger of a date range (the last 30 days when none is given), newest first, for one item and/or one store, or all.
  async ledger(actor, input = {}) {
    await requirePermission(actor, "INV.STOCK.VIEW");
    const filter = ledgerFilterSchema.parse(input);
    const to = filter.to ?? todayInClinic();
    const from = filter.from ?? addDays(to, -30);
    if (from > to) throw errors.validation("The start date is after the end date.");
    const itemId = filter.itemId ?? null;
    const departmentId = filter.departmentId ?? null;
    const rows = await stockRepository.listLedger(actor.activeCampusId, { itemId, departmentId, from, to });
    return { rows, from, to, itemId, departmentId };
  },

  // The item list for the ledger filter.
  async ledgerItemOptions(actor) {
    await requirePermission(actor, "INV.STOCK.VIEW");
    const items = await masterRepository.listItems(actor.activeCampusId);
    return items.map((i) => ({ id: i.id, code: i.code, name: i.name }));
  },

  // The active stores of the campus, for the store filter of the Stock and Ledger pages.
  async storeOptions(actor) {
    await requirePermission(actor, "INV.STOCK.VIEW");
    const stores = await stockRepository.listStockableDepartments(actor.activeCampusId);
    return stores.map((d) => ({ id: d.id, code: d.code, name: d.name }));
  },

  // Does a department hold any stock? (the department service asks before it switches Store off or deactivates one)
  async departmentHoldsStock(departmentId) {
    return stockRepository.departmentHoldsStock(departmentId);
  },

  // The stock each store holds, batch by batch, for the Department stock page (one store when `departmentId` is given).
  async departmentStock(actor, { departmentId = null } = {}) {
    await requirePermission(actor, "INV.DEPTSTOCK.VIEW");
    const today = todayInClinic();
    const [departments, rows] = await Promise.all([
      stockRepository.listStockableDepartments(actor.activeCampusId),
      stockRepository.listStockedBatches(actor.activeCampusId, { departmentId: optionalId(departmentId) }),
    ]);
    const batches = rows.map((b) => ({ ...b, expiryState: expiryState(b.expiryDate, today), value: fromPaise(b.qtyOnHand * toPaise(b.unitCost)) }));
    return { today, departments, batches };
  },

  // The stores an issue can go to (for the Move dialog of the stock page).
  async issueTargets(actor) {
    await requirePermission(actor, "INV.ISSUE.ADD");
    return stockRepository.listStockableDepartments(actor.activeCampusId);
  },

  // Issue for use, adjust up, adjust down, in one store (`fromDepartmentId`). An issue with `departmentId` is a transfer to that store: OUT of
  // the source (ISSUE) and IN to the destination (TRANSFER_IN), both in stock_ledger with the same adjustment as source. Each kind has its own
  // right (authorization), a reason is required, and the quantity taken out may not pass what the source store holds. An expired batch cannot
  // be issued (it can be written off with "Adjust down").
  async move(actor, input) {
    const data = moveStockSchema.parse(input);
    const kind = MOVE_KINDS[data.kind];
    await requirePermission(actor, kind.right);
    const campusId = actor.activeCampusId;
    return withTransaction(async (conn) => {
      const batch = await lockedBatch(conn, actor, data.batchId);
      const source = await stockRepository.getStockableDepartment(campusId, data.fromDepartmentId, conn);
      if (!source) throw errors.validation("Choose a store of this campus.");
      // Only an issue can go to another store, and only to an active store of this campus that is not the source.
      let target = null;
      if (data.departmentId !== null) {
        if (data.kind !== "ISSUE") throw errors.validation("Only an issue can go to a department.");
        if (data.departmentId === source.id) throw errors.validation("Choose a different store to issue to.");
        target = await stockRepository.getStockableDepartment(campusId, data.departmentId, conn);
        if (!target) throw errors.validation("Choose a store of this campus to issue to.");
      }
      if (data.kind === "ISSUE" && expiryState(batch.expiryDate, todayInClinic()) === "EXPIRED") {
        throw errors.validation(`Batch ${batch.batchNo} of ${batch.itemName} has expired and cannot be issued. Write it off with "Adjust down".`);
      }

      // Lock the store rows in department id order (a transfer the other way locks them in the same order).
      const held = new Map();
      for (const id of [source.id, target?.id].filter(Boolean).sort((a, b) => a - b)) {
        held.set(id, await stockRepository.getStockForUpdate({ campusId, departmentId: id, batchId: batch.id }, conn));
      }
      const sourceQty = held.get(source.id);
      if (kind.sign < 0 && data.quantity > sourceQty) throw errors.validation(`Only ${sourceQty} ${batch.unit} of this batch is in ${source.name}.`);

      const adjustmentId = await stockRepository.insertAdjustment({ campusId, itemId: batch.itemId, batchId: batch.id, kind: data.kind, quantity: data.quantity, reason: data.reason, createdBy: actor.id }, conn);
      const balance = await changeStock(conn, actor, {
        departmentId: source.id,
        batch,
        quantity: kind.sign * data.quantity,
        movementType: data.kind === "ISSUE" ? "ISSUE" : data.kind === "INCREASE" ? "ADJUST_IN" : "ADJUST_OUT",
        sourceType: "ADJUSTMENT",
        sourceId: adjustmentId,
        reason: data.reason,
        current: sourceQty,
      });
      let targetBalance = null;
      if (target) {
        targetBalance = await changeStock(conn, actor, {
          departmentId: target.id,
          batch,
          quantity: data.quantity,
          movementType: "TRANSFER_IN",
          sourceType: "ADJUSTMENT",
          sourceId: adjustmentId,
          reason: data.reason,
          current: held.get(target.id),
        });
      }
      await audit(actor, conn, {
        eventType: `STOCK_${data.kind}`,
        entityType: "stock_adjustments",
        entityId: adjustmentId,
        summary: `${kind.label}: ${data.quantity} ${batch.unit} of ${batch.itemCode} batch ${batch.batchNo} in store ${source.code}${target ? ` to store ${target.code}` : ""}`,
        newValues: {
          itemId: batch.itemId,
          batchId: batch.id,
          kind: data.kind,
          quantity: data.quantity,
          fromDepartmentId: source.id,
          balanceAfter: balance,
          reason: data.reason,
          departmentId: target?.id ?? null,
          departmentBalanceAfter: targetBalance,
        },
      });
      return { adjustmentId, balance };
    });
  },
};
