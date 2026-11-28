import { Info } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { MyLeaveBalanceCard } from "@/features/leave-balance/components/my-leave-balance-card";
import { leaveBalanceReadService } from "@/features/leave-balance/services/leaveBalanceReadService";
import { RoleDashboard } from "../components/role-dashboard";

export const metadata = { title: "Campus Management — Ahanex" };

export default async function DashboardPage() {
  const actor = await requireUser(); // redirects to login / MFA / change-password, so it stays outside the try below
  // The real "My leave balance" card sits above the static design preview. It must never break the dashboard: any failure shows no card.
  let leave = null;
  try {
    leave = await leaveBalanceReadService.getMyBalances(actor);
  } catch (error) {
    logger.error("Dashboard: leave balance not loaded", { error });
  }

  return (
    <div className="flex flex-col gap-4">
      <MyLeaveBalanceCard balances={leave} />

      <p className="flex items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        <Info className="size-4 shrink-0" />
        Design preview — figures below are static sample data for each role, not real operational numbers. The role switcher is for review only.
      </p>

      <RoleDashboard />
    </div>
  );
}
