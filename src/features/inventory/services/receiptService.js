import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import * as stockRepository from "@/features/inventory/repositories/stockRepository";
import { addDays, lineAmount, sumAmounts } from "@/features/inventory/rules/stock-rules";
import { receiveStockSchema } from "@/features/inventory/validations/inventory-validation";
import { stockService } from "@/features/inventory/services/stockService";

// The one owner of purchase_receipts and their lines. Order inside the write: permission -> validate -> business rules -> one transaction
// (receipt number + receipt + lines + stock and ledger through stockService + audit). A receipt is never edited or deleted.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "purchase_receipts", ...entry }, conn);
}

export const receiptService = {
  // What the receipt screen needs: the suppliers and items in use, and today's date.
  async formOptions(actor) {
    await requirePermission(actor, "INV.RECEIPT.ADD");
    const [suppliers, items] = await Promise.all([
      masterRepository.listSuppliers(actor.activeCampusId, { activeOnly: true }),
      masterRepository.listItems(actor.activeCampusId, { activeOnly: true }),
    ]);
    return {
      today: todayInClinic(),
      suppliers: suppliers.map((s) => ({ id: s.id, code: s.code, name: s.name })),
      items: items.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit, trackExpiry: i.trackExpiry })),
    };
  },

  // Receipts of the last 30 days, newest first.
  async listRecent(actor) {
    await requirePermission(actor, "INV.RECEIPT.VIEW");
    const to = todayInClinic();
    return stockRepository.listReceipts(actor.activeCampusId, { from: addDays(to, -30), to });
  },

  async receive(actor, input) {
    await requirePermission(actor, "INV.RECEIPT.ADD");
    const data = receiveStockSchema.parse(input);
    const today = todayInClinic();
    if (data.invoiceDate > today) throw errors.validation("The invoice date cannot be in the future.");

    const supplier = await masterRepository.getSupplier(data.supplierId);
    if (!supplier || supplier.campusId !== Number(actor.activeCampusId)) throw errors.validation("Choose a supplier that exists.");
    if (!supplier.isActive) throw errors.validation("Choose a supplier that is in use.");

    try {
      return await withTransaction(async (conn) => {
        // Items are read inside the transaction; each must be in use, and an item that tracks expiry needs a date that has not passed.
        const items = new Map();
        for (const line of data.lines) {
          if (items.has(line.itemId)) continue;
          const item = await masterRepository.getItem(line.itemId, conn);
          if (!item || item.campusId !== Number(actor.activeCampusId)) throw errors.validation("An item on the receipt was not found.");
          if (!item.isActive) throw errors.validation(`${item.name} is no longer in use. Remove it from the receipt.`);
          items.set(item.id, item);
        }
        const lines = data.lines.map((line, index) => {
          const item = items.get(line.itemId);
          if (item.trackExpiry && !line.expiryDate) throw errors.validation(`${item.name}: enter the expiry date.`);
          if (line.expiryDate && line.expiryDate <= today) throw errors.validation(`${item.name}: batch ${line.batchNo} has expired or expires today. It cannot be received.`);
          return { ...line, lineNo: index + 1, item, amount: lineAmount(line.unitCost, line.quantity), expiryDate: item.trackExpiry ? line.expiryDate : (line.expiryDate ?? null) };
        });
        const totalAmount = sumAmounts(lines.map((l) => l.amount));

        const { formatted: receiptNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "GOODS_RECEIPT" });
        const receiptId = await stockRepository.insertReceipt(
          { campusId: actor.activeCampusId, receiptNo, supplierId: supplier.id, supplierInvoiceNo: data.supplierInvoiceNo, invoiceDate: data.invoiceDate, receiptDate: today, totalAmount, notes: data.notes, createdBy: actor.id },
          conn,
        );
        for (const l of lines) {
          const { batchId } = await stockService.receiveBatch(conn, actor, { item: l.item, line: l, receiptId });
          await stockRepository.insertReceiptLine(
            { receiptId, lineNo: l.lineNo, itemId: l.item.id, batchId, quantity: l.quantity, unitCost: l.unitCost, mrp: l.mrp, expiryDate: l.expiryDate, lineAmount: l.amount },
            conn,
          );
        }
        await audit(actor, conn, {
          eventType: "STOCK_RECEIVED",
          entityId: receiptId,
          summary: `Stock received: ${receiptNo} from ${supplier.code}, invoice ${data.supplierInvoiceNo}`,
          newValues: { receiptNo, supplierId: supplier.id, supplierInvoiceNo: data.supplierInvoiceNo, lineCount: lines.length, totalAmount },
        });
        return { id: receiptId, receiptNo, totalAmount, lineCount: lines.length };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        throw errors.conflict("This supplier invoice has already been received, or a number was just used. Check the receipts list.");
      }
      throw error;
    }
  },
};
