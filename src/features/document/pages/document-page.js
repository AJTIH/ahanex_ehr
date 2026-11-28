import Link from "next/link";
import { forbidden } from "next/navigation";
import { Lock, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { documentService } from "@/features/document/services/documentService";
import { CategoryCode, StatusBadge, ValidityBadge } from "../components/document-badges";
import { DocumentFilters } from "../components/document-filters";

export const metadata = { title: "Documents — Ahanex" };

// The quick views above the list. One tone map for the figures (ui-standard: font colour carries meaning).
const VIEWS = [
  { view: "ALL", label: "All documents", count: "total", tone: "text-foreground" },
  { view: "EXPIRING", label: "Expiring in 30 days", count: "expiring", tone: "text-chart-3" },
  { view: "EXPIRED", label: "Expired", count: "expired", tone: "text-chart-5" },
  { view: "DRAFT", label: "Drafts", count: "drafts", tone: "text-chart-1" },
];

function hrefFor(params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  const text = query.toString();
  return text ? `/doc/documents?${text}` : "/doc/documents";
}

// Who to ask about a document: the person who renews it when it expires, otherwise its owner.
function responsible(document) {
  const renewer = document.valid_to != null ? document.custodians.EXECUTION_CUSTODIAN : null;
  if (renewer) return { person: renewer, role: "renews it" };
  if (document.custodians.OWNER) return { person: document.custodians.OWNER, role: "owner" };
  return null;
}

export default async function DocumentPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "DOC.DOCUMENT.ACCESS"); // the menu itself
  const params = await searchParams;
  let result;
  let options;
  try {
    // View right checked in the service; the list is paged and filtered in SQL.
    [result, options] = await Promise.all([documentService.list(actor, params ?? {}), documentService.formOptions(actor)]);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { filters, counts } = result;
  const canAdd = holdsAnywhere(actor, "DOC.DOCUMENT.ADD");
  const kept = { q: filters.q, entityId: filters.entityId, masterId: filters.masterId, groupId: filters.groupId };
  const keep = { ...kept, view: filters.view === "ALL" ? "" : filters.view };
  const masters = options.categories.filter((c) => c.levelNo === 1).map((c) => ({ id: c.id, name: `${String(c.categoryNo).padStart(2, "0")} ${c.name}` }));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/doc" label="Back to Doc" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Documents</h1>
            <p className="text-sm text-muted-foreground">Every filed document. Start from a quick view, then narrow it down.</p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href="/doc/documents/new">
              <Plus />
              <span className="max-sm:sr-only">Upload document</span>
            </Link>
          </Button>
        )}
      </header>

      <nav aria-label="Quick views" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {VIEWS.map(({ view, label, count, tone }) => {
          const current = filters.view === view;
          return (
            <Link
              key={view}
              href={hrefFor({ ...kept, view: view === "ALL" ? "" : view })}
              aria-current={current ? "page" : undefined}
              className={cn("flex flex-col gap-1 rounded-lg border bg-card p-4 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring", current && "border-primary bg-primary/5")}
            >
              <span className="text-sm text-muted-foreground">{label}</span>
              <span className={cn("text-2xl font-bold tabular-nums", counts[count] === 0 ? "text-muted-foreground" : tone)}>{counts[count]}</span>
            </Link>
          );
        })}
      </nav>

      <DocumentFilters key={JSON.stringify(keep)} filters={filters} entities={options.entities} masters={masters} groups={options.groups} />

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{filters.view === "ARCHIVED" ? "Showing archived documents." : "Archived documents are not shown."}</span>
        <Link href={hrefFor({ ...kept, view: filters.view === "ARCHIVED" ? "" : "ARCHIVED" })} className="font-medium text-primary hover:underline">
          {filters.view === "ARCHIVED" ? "Back to current documents" : "Show archived"}
        </Link>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Document</TableHead>
              <TableHead className="max-md:hidden">Filed under</TableHead>
              <TableHead className="max-lg:hidden">Responsible</TableHead>
              <TableHead>Validity</TableHead>
              <TableHead className="max-sm:hidden">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                  {counts.total === 0 && filters.view === "ALL" && !kept.q && !kept.entityId && !kept.masterId && !kept.groupId
                    ? "No documents yet — upload one to get started."
                    : "No documents match this view and these filters."}
                </TableCell>
              </TableRow>
            ) : (
              result.items.map((d) => {
                const who = responsible(d);
                return (
                  <TableRow key={d.id}>
                    <TableCell>
                      <div className="flex min-w-0 flex-col">
                        {d.locked ? (
                          <span className="flex items-center gap-1.5 font-medium">
                            <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Secure document: you cannot open it" />
                            {d.title}
                          </span>
                        ) : (
                          <Link href={`/doc/documents/${d.id}`} className="flex items-center gap-1.5 font-medium hover:underline">
                            {Boolean(Number(d.is_secure)) && <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Secure document" />}
                            {d.title}
                          </Link>
                        )}
                        <span className="font-mono text-xs text-muted-foreground">
                          {d.document_no} · v{d.current_version_no}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="max-md:hidden">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex items-center gap-2">
                          <CategoryCode document={d} />
                          <span className="truncate">{d.master_name}</span>
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {[d.sub_name, d.nested_name].filter(Boolean).join(" › ")} · {d.group_name}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="max-lg:hidden">
                      {who ? (
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate">{who.person.name}</span>
                          <span className="text-xs text-muted-foreground">{who.role}</span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <ValidityBadge document={d} />
                    </TableCell>
                    <TableCell className="max-sm:hidden">
                      <StatusBadge document={d} />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <Pager basePath="/doc/documents" params={keep} page={result.page} pageSize={result.pageSize} total={result.total} noun="documents" />
    </div>
  );
}
