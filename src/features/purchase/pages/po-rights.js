import { holdsAnywhere } from "@/lib/auth";

// What the user may do to purchase orders, for the buttons only (every service call checks the right again).
export const poRights = (actor) => ({
  canAdd: holdsAnywhere(actor, "PUR.PO.ADD"),
  canEdit: holdsAnywhere(actor, "PUR.PO.EDIT"),
  // The supplier / store choices come from formOptions, which ADD or EDIT may call.
  canOptions: holdsAnywhere(actor, "PUR.PO.ADD") || holdsAnywhere(actor, "PUR.PO.EDIT"),
  canIssue: holdsAnywhere(actor, "PUR.PO.ADD"),
  canCancel: holdsAnywhere(actor, "PUR.PO.CANCEL.ADD"),
  canClose: holdsAnywhere(actor, "PUR.PO.CLOSE.ADD"),
  canPrint: holdsAnywhere(actor, "PUR.PO.PRINT"),
});
