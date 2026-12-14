"use client";

import { paths } from "../constants/pharmacy-constants";
import { addSalePaymentsAction, cancelSaleAction, refundSaleAction } from "../actions/pharmacy-actions";

// What the shared row buttons (Pay, Cancel, Refund) and the list of today's documents need to know about a pharmacy sale
// (see features/billing/components/bill-ops.js for the procedure bill's).
export const pharmacyOps = {
  noun: "sale",
  hasTax: true, // the list shows a GST column
  title: "Today's sales",
  numberOf: (row) => row.saleNo,
  hrefOf: (row) => paths.saleView(row.id),
  returnHref: (row) => `${paths.newReturn}?sale=${row.id}`, // "Return items" on a standing sale (needs PHARM.RETURN.ADD)
  addPayments: addSalePaymentsAction,
  cancel: cancelSaleAction,
  refund: refundSaleAction,
};
