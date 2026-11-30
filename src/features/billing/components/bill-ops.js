import { addBillPaymentsAction, cancelBillAction, refundBillAction } from "../actions/bill-actions";

// What the shared row buttons (Pay, Cancel, Refund) and the list of today's documents need to know about one kind of document.
// The procedure bill is this one; the pharmacy sale has its own (features/pharmacy).
export const billOps = {
  noun: "bill",
  title: "Today's bills",
  numberOf: (row) => row.billNo,
  hrefOf: (row) => `/clinic/billing/${row.id}`,
  addPayments: addBillPaymentsAction,
  cancel: cancelBillAction,
  refund: refundBillAction,
};
