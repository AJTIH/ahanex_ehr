import { Badge } from "@/components/ui/badge";

// One colour per run state, from the theme's chart tokens so it works in light and dark mode.
const STATUS = {
  QUEUED: { label: "Waiting", className: "bg-muted text-muted-foreground" },
  RUNNING: { label: "Running", className: "bg-chart-1/15 text-chart-1" },
  SUCCESS: { label: "Success", className: "bg-chart-2/15 text-chart-2" },
  FAILED: { label: "Failed", className: "bg-destructive/10 text-destructive" },
  CANCELLED: { label: "Cancelled", className: "bg-muted text-muted-foreground" },
};

export function RunStatusBadge({ status }) {
  const view = STATUS[status];
  if (!view) return <span className="text-muted-foreground">—</span>;
  return <Badge variant="outline" className={`border-transparent ${view.className}`}>{view.label}</Badge>;
}
