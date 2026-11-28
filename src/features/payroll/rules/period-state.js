// The state of one organization's payroll month: none (open) -> LOCKED -> FINALISED. Open has no row, so it is `null`.
import { errors } from "@/lib/errors";

const MOVES = {
  START: { from: null, to: "LOCKED" },
  CANCEL: { from: "LOCKED", to: null },
  FINALISE: { from: "LOCKED", to: "FINALISED" },
};

export function nextStatus(current, event) {
  const move = MOVES[event];
  if (!move) throw errors.conflict("Unknown payroll event.");
  if ((current ?? null) !== move.from) throw errors.conflict("This payroll month cannot be changed that way in its present state.");
  return move.to;
}
