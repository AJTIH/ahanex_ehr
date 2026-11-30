import { Badge } from "@/components/ui/badge";

export function StatusBadge({ active }) {
  return active ? (
    <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      Active
    </Badge>
  ) : (
    <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      Inactive
    </Badge>
  );
}
