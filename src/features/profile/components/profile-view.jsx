import { Badge } from "@/components/ui/badge";

// What a profile card shows while nobody is editing it: label above value, a dash for what is not recorded.

export const EMPTY = "—";

// 'YYYY-MM-DD' as "12 Apr 1988"; anything else is shown as it is.
export const dayLabel = (day) => (/^\d{4}-\d{2}-\d{2}$/.test(String(day ?? "")) ? new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : day || null);

// The name of a master row by id (a value deactivated since is marked); null when nothing is chosen.
export function nameOf(list, id) {
  if (id === null || id === undefined) return null;
  const row = (list ?? []).find((item) => Number(item.id) === Number(id));
  if (!row) return null;
  return row.inactive ? `${row.name} (inactive)` : row.name;
}

// One line of a card, written like a document: "Gender : Male" (the label in a fixed column on the left, the value beside it).
export function ViewItem({ label, children, wide = false }) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div className={wide ? "flex min-w-0 items-baseline gap-2 text-sm @2xl:col-span-2" : "flex min-w-0 items-baseline gap-2 text-sm"}>
      <dt className="w-44 shrink-0 text-muted-foreground after:ml-1 after:content-[':']">{label}</dt>
      <dd className={empty ? "min-w-0 text-muted-foreground" : "min-w-0 font-medium break-words whitespace-pre-line"}>{empty ? EMPTY : children}</dd>
    </div>
  );
}

export function ViewGrid({ children }) {
  return (
    <div className="@container">
      <dl className="grid gap-x-10 gap-y-2.5 @2xl:grid-cols-2">{children}</dl>
    </div>
  );
}

// lines: [{ text, tone: "strong" | "text" | "muted" }] (a falsy text is left out). Nothing at all -> "Nothing recorded yet."
export function ProfileLines({ lines }) {
  const shown = lines.filter((line) => line && line.text);
  if (shown.length === 0) return <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>;
  const TONE = { strong: "text-sm font-semibold", text: "text-sm break-words whitespace-pre-line", muted: "text-sm text-muted-foreground" };
  return (
    <div className="flex flex-col gap-1.5">
      {shown.map((line, index) => (
        <p key={index} className={TONE[line.tone ?? "text"]}>
          {line.text}
        </p>
      ))}
    </div>
  );
}

export function YesNo({ value }) {
  return <Badge variant={value ? "default" : "secondary"}>{value ? "Yes" : "No"}</Badge>;
}
