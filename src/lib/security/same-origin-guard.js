import "server-only";
import { headers } from "next/headers";
import { assertSameOrigin as check } from "@/lib/api/same-origin";

// First step of every Server Action: refuse a cross-site request. Defence in depth - Next.js also
// compares Origin to Host for Server Actions.
export async function assertSameOrigin() {
  check({ headers: await headers() });
}
