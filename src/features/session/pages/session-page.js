import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Pager } from "@/components/common/pager";
import { SearchFilter } from "@/components/common/search-filter";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { sessionAdminService } from "@/features/session/services/sessionAdminService";
import { EndSessionButton } from "../components/end-session-button";

export const metadata = { title: "Active sessions — Ahanex" };

// Fixed locale and the campus timezone, so server and browser print the same text.
const TIME = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export default async function SessionPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "SESSION.ACCESS"); // the menu itself
  await requirePagePermission(actor, "SESSION.VIEW");
  const params = await searchParams;
  const result = await sessionAdminService.list(actor, { q: params?.q, page: params?.page });
  const canRevoke = hasPermission(actor, "SESSION.REVOKE");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Active sessions</h1>
          <p className="text-sm text-muted-foreground">
            {result.total} {result.total === 1 ? "session" : "sessions"} signed in right now · end one to sign that device out.
          </p>
        </div>
      </header>

      <SearchFilter initial={result.q} placeholder="Search by user name or code..." label="Search sessions" />

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead className="max-md:hidden">Device</TableHead>
              <TableHead className="max-sm:hidden">IP address</TableHead>
              <TableHead>Last active</TableHead>
              <TableHead className="max-lg:hidden">Signed in</TableHead>
              {canRevoke && <TableHead className="w-24" />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={canRevoke ? 6 : 5} className="h-24 text-center text-muted-foreground">
                  {result.q ? "No session matches that search." : "No active sessions."}
                </TableCell>
              </TableRow>
            ) : (
              result.items.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <div className="flex min-w-0 flex-col leading-tight">
                      <span className="truncate font-medium">
                        {s.displayName}
                        {s.isCurrent && <Badge variant="secondary" className="ml-2 font-normal">This session</Badge>}
                      </span>
                      <span className="truncate font-mono text-xs text-muted-foreground">{s.username}</span>
                    </div>
                  </TableCell>
                  <TableCell className="max-w-64 truncate text-muted-foreground max-md:hidden" title={s.userAgent ?? undefined}>
                    {s.userAgent || "Unknown device"}
                  </TableCell>
                  <TableCell className="font-mono text-xs max-sm:hidden">{s.ipAddress ?? "unknown"}</TableCell>
                  <TableCell className="whitespace-nowrap">{TIME.format(new Date(s.lastSeenAt))}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground max-lg:hidden">{TIME.format(new Date(s.createdAt))}</TableCell>
                  {canRevoke && (
                    <TableCell className="text-right">{!s.isCurrent && <EndSessionButton sessionId={s.id} username={s.username} />}</TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Pager basePath="/settings/sessions" params={{ q: result.q }} page={result.page} pageSize={result.pageSize} total={result.total} noun="sessions" />
    </div>
  );
}
