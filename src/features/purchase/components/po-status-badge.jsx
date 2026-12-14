import { Badge } from "@/components/ui/badge";
import { PO_STATUSES } from "../constants/purchase-constants";

// The tones of purchase-constants mapped to theme classes (full literal names so Tailwind finds them; no hard-coded colours).
const TONE = {
  ok: "bg-chart-2/15 text-chart-2",
  warn: "bg-chart-3/15 text-chart-3",
  danger: "bg-destructive/10 text-destructive",
  muted: "bg-muted text-muted-foreground",
};

export function PoStatusBadge({ status }) {
  const info = PO_STATUSES[status];
  return (
    <Badge variant="outline" className={`border-transparent ${TONE[info?.tone] ?? TONE.muted}`}>
      {info?.label ?? status}
    </Badge>
  );
}
