import { holdsAnywhere } from "@/lib/auth";

// What the user may do with goods receipts, for the buttons only (every service call checks the right again).
export const grnRights = (actor) => ({
  canAdd: holdsAnywhere(actor, "PUR.GRN.ADD"),
  canView: holdsAnywhere(actor, "PUR.GRN.VIEW"),
  canPrint: holdsAnywhere(actor, "PUR.GRN.PRINT"),
});
