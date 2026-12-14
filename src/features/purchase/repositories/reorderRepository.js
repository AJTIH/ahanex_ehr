import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only: the reorder list. Read-only; it writes nothing. Bounded (rule 16).
const LIMIT = 500;

// The active items of the campus whose reorder level is set, with what the store holds and what is already on order for it:
//   on_hand      = sum of department_stock.qty_on_hand of the store (batches of the item)
//   open_ordered = sum of (ordered - received) over the store's purchase orders in DRAFT, ISSUED or PARTLY_RECEIVED
// Only items still short are returned: reorder_level > on_hand + open_ordered. The service works the suggested quantity out.
export async function listBelowLevel(campusId, departmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT i.id, i.code, i.name, i.unit, i.reorder_level, i.reorder_quantity, i.hsn_code, i.default_gst_rate,
            i.preferred_supplier_id, s.name AS supplier_name,
            COALESCE((SELECT SUM(ds.qty_on_hand)
                        FROM department_stock ds JOIN stock_batches b ON b.id = ds.batch_id
                       WHERE ds.department_id = ? AND ds.campus_id = i.campus_id AND b.item_id = i.id), 0) AS on_hand,
            COALESCE((SELECT SUM(l.ordered_quantity - l.received_quantity)
                        FROM purchase_order_lines l JOIN purchase_orders p ON p.id = l.po_id
                       WHERE p.campus_id = i.campus_id AND p.department_id = ? AND l.item_id = i.id
                         AND p.status IN ('DRAFT', 'ISSUED', 'PARTLY_RECEIVED')), 0) AS open_ordered
       FROM items i
       LEFT JOIN suppliers s ON s.id = i.preferred_supplier_id
      WHERE i.campus_id = ? AND i.is_active = 1 AND i.reorder_level > 0
     HAVING i.reorder_level > on_hand + open_ordered
      ORDER BY i.name
      LIMIT ${LIMIT}`,
    [departmentId, departmentId, campusId],
  );
  return rows.map((r) => ({
    itemId: Number(r.id),
    code: r.code,
    name: r.name,
    unit: r.unit,
    reorderLevel: Number(r.reorder_level),
    reorderQuantity: Number(r.reorder_quantity ?? 0),
    hsnCode: r.hsn_code ?? null,
    defaultGstRate: r.default_gst_rate == null ? null : String(r.default_gst_rate),
    preferredSupplierId: r.preferred_supplier_id == null ? null : Number(r.preferred_supplier_id),
    preferredSupplierName: r.supplier_name ?? null,
    onHand: Number(r.on_hand),
    openOrdered: Number(r.open_ordered),
  }));
}
