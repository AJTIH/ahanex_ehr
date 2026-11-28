import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Pager } from "@/components/common/pager";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { auditViewService } from "@/features/audit/services/auditViewService";
import { MAX_RANGE_DAYS } from "@/features/audit/validations/audit-validation";
import { AuditDetailsButton } from "../components/audit-details-button";
import { AuditFilters } from "../components/audit-filters";

export const metadata = { title: "Audit trail — Ahanex" };

// Fixed locale and the campus timezone, so server and browser print the same text.
const TIME = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Kolkata" });

// Events worth a second look get a stronger badge; everything else is neutral.
const ALERT = /DENIED|FAILED|RATE_LIMITED|LOCK|REVOKED|RESET|SENSITIVE/;

export default async function AuditPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "AUDIT.ACCESS"); // the menu itself
  await requirePagePermission(actor, "AUDIT.VIEW");
  const params = await searchParams;
  const result = await auditViewService.list(actor, {
    from: params?.from,
    to: params?.to,
    eventType: params?.eventType,
    entityType: params?.entityType,
    actor: params?.actor,
    q: params?.q,
    page: params?.page,
  });
  const keep = {
    from: result.filters.from,
    to: result.filters.to,
    eventType: result.filters.eventType,
    entityType: result.filters.entityType,
    actor: result.filters.actor,
    q: result.filters.q,
  };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Audit trail</h1>
          <p className="text-sm text-muted-foreground">
            Who did what, newest first. Entries cannot be changed or deleted. {result.filters.from} to {result.filters.to}.
          </p>
        </div>
      </header>

      <AuditFilters key={JSON.stringify(keep)} filters={result.filters} eventTypes={result.eventTypes} entityTypes={result.entityTypes} />

      {result.clamped && (
        <p role="status" className="text-sm text-muted-foreground">
          A search covers at most {MAX_RANGE_DAYS} days, so it starts on {result.filters.from}.
        </p>
      )}

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Done by</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="max-lg:hidden">Record</TableHead>
              <TableHead className="max-xl:hidden">IP address</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                  No entries match these filters.
                </TableCell>
              </TableRow>
            ) : (
              result.items.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap text-xs">{TIME.format(new Date(e.time))}</TableCell>
                  <TableCell className="text-sm">
                    {e.actorName ? (
                      <span className="flex min-w-0 flex-col leading-tight">
                        <span className="truncate">{e.actorName}</span>
                        <span className="truncate font-mono text-xs text-muted-foreground">{e.actorUsername}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">System / not signed in</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={ALERT.test(e.eventType) ? "destructive" : "secondary"} className="font-mono text-[11px] font-normal">
                      {e.eventType}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-md whitespace-normal text-sm">{e.summary}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground max-lg:hidden">
                    {e.entityType}
                    {e.entityId != null && ` #${e.entityId}`}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground max-xl:hidden">{e.ipAddress ?? "—"}</TableCell>
                  <TableCell>{e.hasValues && <AuditDetailsButton id={e.id} />}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Pager basePath="/settings/audit" params={keep} page={result.page} pageSize={result.pageSize} total={result.total} noun="entries" />
    </div>
  );
}
