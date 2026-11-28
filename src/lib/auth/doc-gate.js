import { AppError } from "@/lib/errors";

// The Document module needs a fresh one-time code on top of the sign-in. The session carries the answer
// (getCurrentUser() reads it with the database clock), so this check is a pure function the services call first.
export function requireDocUnlocked(actor) {
  if (actor?.docUnlocked) return;
  throw new AppError("Enter your one-time code to open Documents.", { code: "DOC_LOCKED", status: 403 });
}
