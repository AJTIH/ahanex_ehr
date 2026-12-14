import { redirect } from "next/navigation";
import { paths } from "@/features/purchase/constants/purchase-constants";

// Receiving stock moved to the Purchase module; the old Clinic URL (bookmarks, links) lands on the new page.
export const metadata = { title: "Goods receipts — Ahanex" };

export default function LegacyReceiptsPage() {
  redirect(paths.receipts);
}
