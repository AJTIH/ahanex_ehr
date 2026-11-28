import { Badge } from "@/components/ui/badge";
import { FLAG_LABELS, STATUS_LABELS } from "@/features/leave-application/constants/leave-application-constants";

const STATUS_CLASS = {
  PENDING: "border-transparent bg-primary/15 text-primary",
  APPROVED: "border-transparent bg-chart-2/15 text-chart-2",
  REJECTED: "border-transparent bg-destructive/15 text-destructive",
  RETURNED: "border-transparent bg-destructive/15 text-destructive",
  WITHDRAWN: "border-transparent bg-muted text-muted-foreground",
  CANCELLED: "border-transparent bg-muted text-muted-foreground",
};

export function LeaveStatusBadge({ status }) {
  return <Badge variant="outline" className={STATUS_CLASS[status] ?? ""}>{STATUS_LABELS[status] ?? status}</Badge>;
}

export function LeaveFlagBadges({ flags }) {
  if (!flags?.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((flag) => (
        <Badge key={flag} variant="secondary" className="text-[11px]">{FLAG_LABELS[flag] ?? flag}</Badge>
      ))}
    </span>
  );
}

export const dateRange = (from, to) => (from === to ? from : `${from} to ${to}`);
