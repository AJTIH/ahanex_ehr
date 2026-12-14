import { holdsAnywhere } from "@/lib/auth";
import { REFUND_ADD_RIGHT, RETURN_RIGHTS } from "../constants/pharmacy-constants";

// What the user may do with sale returns (credit notes), for the buttons only (every service call checks the right again). Giving the money
// back at the same time (canRefund) is the separate PHARM.REFUND.ADD right.
export const pharmacyReturnRights = (actor) => ({
  canAdd: holdsAnywhere(actor, RETURN_RIGHTS.ADD),
  canView: holdsAnywhere(actor, RETURN_RIGHTS.VIEW),
  canPrint: holdsAnywhere(actor, RETURN_RIGHTS.PRINT),
  canRefund: holdsAnywhere(actor, REFUND_ADD_RIGHT),
});
