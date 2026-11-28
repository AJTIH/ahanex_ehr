import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Pager } from "@/components/common/pager";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { reviewService } from "@/features/review/services/reviewService";
import { ReviewFilters } from "../components/review-filters";

export const metadata = { title: "Access review — Ahanex" };

const TIME = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

const STATUS = {
  ACTIVE: { label: "Active", className: "border-transparent bg-chart-2/15 text-chart-2" },
  LOCKED: { label: "Locked", className: "border-transparent bg-chart-4/15 text-chart-4" },
  DISABLED: { label: "Disabled", className: "border-transparent bg-muted text-muted-foreground" },
};

function scopeText(row) {
  switch (row.scopeType) {
    case "ORGANIZATION":
      return `Organization: ${row.scopeName ?? "unknown"}`;
    case "DEPARTMENT":
      return `Department: ${row.scopeName ?? "unknown"}`;
    case "SELF":
      return "Own records";
    case "CAMPUS":
      return "Whole campus";
    default:
      return null;
  }
}

function Stat({ label, value, hint, attention = false }) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className={`text-2xl font-semibold tabular-nums ${attention && value > 0 ? "text-chart-4" : ""}`}>{value}</span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </CardContent>
    </Card>
  );
}

export default async function ReviewPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "REVIEW.ACCESS"); // the menu itself
  await requirePagePermission(actor, "REVIEW.VIEW");
  const params = await searchParams;
  const result = await reviewService.list(actor, { role: params?.role, status: params?.status, q: params?.q, page: params?.page });
  const { summary } = result;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Access review</h1>
          <p className="text-sm text-muted-foreground">Who holds which role, where, and with which sign-in options. Read-only: change access from Users.</p>
        </div>
      </header>

      <section aria-label="Summary" className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Users" value={summary.users} hint={`${summary.active} active`} />
        <Stat label="Super Administrators" value={summary.superAdmins} hint="whole campus" />
        <Stat label="No role" value={summary.noRole} hint="can sign in, can do nothing" attention />
        <Stat label="Never signed in" value={summary.neverSignedIn} attention />
        <Stat label="Locked" value={summary.locked} attention />
        <Stat label="Disabled" value={summary.disabled} />
        <Stat label="SMS code on" value={summary.otpOn} />
        <Stat label="Sensitive access" value={summary.sensitiveOn} hint="second key on" attention />
      </section>

      <ReviewFilters key={JSON.stringify(result.filters)} filters={result.filters} roleOptions={result.roleOptions} />

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Applies to</TableHead>
              <TableHead className="max-lg:hidden">Sign-in options</TableHead>
              <TableHead className="max-xl:hidden">Last sign-in</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                  No users match these filters.
                </TableCell>
              </TableRow>
            ) : (
              result.items.map((row, index) => {
                const firstOfUser = index === 0 || result.items[index - 1].userId !== row.userId;
                const status = STATUS[row.status] ?? STATUS.ACTIVE;
                return (
                  <TableRow key={`${row.userId}-${row.assignmentId ?? "none"}`} className={firstOfUser ? "" : "border-t-0"}>
                    <TableCell>
                      {firstOfUser && (
                        <span className="flex min-w-0 flex-col leading-tight">
                          <span className="truncate font-medium">{row.displayName}</span>
                          <span className="truncate font-mono text-xs text-muted-foreground">{row.username}</span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {firstOfUser && (
                        <Badge variant="outline" className={status.className}>
                          {row.isLocked && row.status === "ACTIVE" ? "Locked (temporary)" : status.label}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {row.roleName ? (
                        <span className="flex items-center gap-1.5">
                          {row.roleName}
                          {row.roleActive === false && <Badge variant="outline" className="font-normal">Inactive role</Badge>}
                        </span>
                      ) : (
                        <span className="text-chart-4">No role</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{scopeText(row) ?? "—"}</TableCell>
                    <TableCell className="max-lg:hidden">
                      {firstOfUser && (
                        <span className="flex flex-wrap gap-1">
                          {row.mfaOff && <Badge variant="destructive" className="font-normal">Two-factor off</Badge>}
                          {row.requiresMfa && !row.mfaOff && <Badge variant="secondary" className="font-normal">Two-factor</Badge>}
                          {row.otpOn && <Badge variant="secondary" className="font-normal">SMS code</Badge>}
                          {row.sensitiveOn && <Badge variant="secondary" className="font-normal">Sensitive data</Badge>}
                          {!row.mfaOff && !row.requiresMfa && !row.otpOn && !row.sensitiveOn && <span className="text-muted-foreground">—</span>}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground max-xl:hidden">
                      {firstOfUser && (row.lastLoginAt ? TIME.format(new Date(row.lastLoginAt)) : "Never")}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <Pager basePath="/settings/access-review" params={result.filters} page={result.page} pageSize={result.pageSize} total={result.total} noun="rows" />
    </div>
  );
}
