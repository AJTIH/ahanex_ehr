"use client";

import { addSalePaymentsAction, cancelSaleAction, refundSaleAction } from "../actions/pharmacy-actions";

// What the shared row buttons (Pay, Cancel, Refund) and the list of today's documents need to know about a pharmacy sale
// (see features/billing/components/bill-ops.js for the procedure bill's).
export const pharmacyOps = {
  noun: "sale",
  title: "Today's sales",
  numberOf: (row) => row.saleNo,
  hrefOf: (row) => `/clinic/pharmacy/sales/${row.id}`,
  addPayments: addSalePaymentsAction,
  cancel: cancelSaleAction,
  refund: refundSaleAction,
};
