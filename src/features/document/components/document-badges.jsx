import { Badge } from "@/components/ui/badge";

// Colours carry meaning (ui-standard): amber = due soon, red = expired, green = fine, grey = nothing to watch.
const TONE = {
  ok: "border-transparent bg-chart-2/15 text-chart-2",
  soon: "border-transparent bg-chart-3/15 text-chart-3",
  expired: "border-transparent bg-chart-5/15 text-chart-5",
  quiet: "border-transparent bg-muted text-muted-foreground",
};

const days = (n) => `${n} day${n === 1 ? "" : "s"}`;

// How a document's validity reads today. `days_left` comes from the database (valid_to minus today at the campus).
export function validityOf(document) {
  if (document.valid_to == null) return { tone: "quiet", label: "No expiry" };
  const left = Number(document.days_left);
  if (left < 0) return { tone: "expired", label: `Expired ${days(-left)} ago` };
  if (left === 0) return { tone: "soon", label: "Expires today" };
  if (left <= 30) return { tone: "soon", label: `Expires in ${days(left)}` };
  return { tone: "ok", label: `Valid for ${days(left)}` };
}

export function ValidityBadge({ document }) {
  const validity = validityOf(document);
  if (validity.tone === "quiet") return <span className="text-sm text-muted-foreground">{validity.label}</span>;
  return (
    <Badge variant="outline" className={TONE[validity.tone]}>
      {validity.label}
    </Badge>
  );
}

const STATUS_LABEL = { DRAFT: "Draft", IN_REVIEW: "In review", APPROVED: "Approved", REJECTED: "Rejected" };
const STATUS_TONE = { DRAFT: TONE.quiet, IN_REVIEW: TONE.soon, APPROVED: TONE.ok, REJECTED: TONE.expired };

export function StatusBadge({ document }) {
  if (Number(document.is_archived)) {
    return (
      <Badge variant="outline" className={TONE.quiet}>
        Archived
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className={STATUS_TONE[document.status] ?? TONE.quiet}>
      {STATUS_LABEL[document.status] ?? document.status}
    </Badge>
  );
}

// "QMT" + 15 -> "QMT-15", shown as a small code chip.
export function CategoryCode({ document }) {
  const number = document.master_no == null ? "" : `-${String(document.master_no).padStart(2, "0")}`;
  return <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-xs text-primary">{`${document.entity_code}${number}`}</span>;
}

export const categoryPath = (document) => [document.master_name, document.sub_name, document.nested_name].filter(Boolean).join(" › ");
