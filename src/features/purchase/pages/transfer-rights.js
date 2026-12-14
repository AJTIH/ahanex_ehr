import { holdsAnywhere } from "@/lib/auth";

// What the user may do with stock transfers, for the buttons only (every service call checks the right again).
export const transferRights = (actor) => ({
  canAdd: holdsAnywhere(actor, "PUR.TRANSFER.ADD"),
  canView: holdsAnywhere(actor, "PUR.TRANSFER.VIEW"),
  canPrint: holdsAnywhere(actor, "PUR.TRANSFER.PRINT"),
});
