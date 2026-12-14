import { holdsAnywhere } from "@/lib/auth";

// What the user may do with purchase returns, for the buttons only (every service call checks the right again).
export const returnRights = (actor) => ({
  canAdd: holdsAnywhere(actor, "PUR.RETURN.ADD"),
  canView: holdsAnywhere(actor, "PUR.RETURN.VIEW"),
  canPrint: holdsAnywhere(actor, "PUR.RETURN.PRINT"),
});
