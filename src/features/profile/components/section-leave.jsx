import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SectionHeading } from "./section-heading";

// The profile's Leave section: the leave balances of this employee (own profile, or HR with HR.LEAVE.VIEW in scope), read only.
// `data` is leaveBalanceReadService.getForEmployee(...); a viewer without access gets null from the page, so nothing is rendered.
// A section id "leave" is the anchor of the "Leave" quick link.
//
// One table: a row per leave type with credited, used, balance and a used-of-credited bar. A leave type that is only allowed (no yearly
// quota) has a row with an Allowed badge and its note, and no number. The figures are the decimal text the ledger returned and are shown as
// they came; the bar width is the only derived value and is display only.

// How much of the credited days is used, 0-100, for the bar only.
function usedPercent(card) {
  const credited = Number(card.credited);
  const used = Number(card.used);
  if (!Number.isFinite(credited) || !Number.isFinite(used) || credited <= 0) return 0;
  return Math.min(100, Math.max(0, (used / credited) * 100));
}

function TypeCell({ card }) {
  return (
    <TableCell className="min-w-40 px-4 whitespace-normal">
      <div className="flex items-center gap-2">
        <span className="font-medium">{card.name}</span>
        <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">{card.code}</span>
      </div>
      {!card.quota && card.note && <p className="mt-0.5 text-xs text-muted-foreground">{card.note}</p>}
    </TableCell>
  );
}

function QuotaRow({ card }) {
  const negative = String(card.balance).startsWith("-");
  return (
    <TableRow data-testid={`leave-card-${card.code}`}>
      <TypeCell card={card} />
      <TableCell className="text-right tabular-nums">{card.credited}</TableCell>
      <TableCell className="text-right tabular-nums">{card.used}</TableCell>
      <TableCell className="text-right">
        <span className={`font-semibold tabular-nums ${negative ? "text-destructive" : ""}`}>{card.balance}</span>
        <span className="ml-1 text-xs text-muted-foreground">{negative ? "days over" : "days left"}</span>
      </TableCell>
      <TableCell className="hidden w-40 md:table-cell">
        <Progress
          value={usedPercent(card)}
          aria-label={`${card.name}: ${card.used} of ${card.credited} days used`}
          className={negative ? "h-1.5 [&>[data-slot=progress-indicator]]:bg-destructive" : "h-1.5"}
        />
      </TableCell>
    </TableRow>
  );
}

function AllowedRow({ card }) {
  return (
    <TableRow data-testid={`leave-card-${card.code}`}>
      <TypeCell card={card} />
      <TableCell colSpan={4} className="text-right">
        <Badge variant="secondary">Allowed</Badge>
      </TableCell>
    </TableRow>
  );
}

export function SectionLeave({ data }) {
  if (!data) return null;
  // Leave types with a yearly quota first, then those that are only allowed.
  const rows = [...data.cards.filter((card) => card.quota), ...data.cards.filter((card) => !card.quota)];
  return (
    <section id="leave" aria-labelledby="leave-title" className="scroll-mt-24 lg:scroll-mt-[calc(var(--profile-header-h,0px)+1rem)]">
      <Card className="rounded-2xl shadow-sm [--card-spacing:--spacing(6)]">
        <CardHeader className="border-b border-border/60">
          <SectionHeading id="leave" title="Leave" description="Leave balances for the current leave year." />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No leave is set up for this category yet.</p>
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="px-4">Leave type</TableHead>
                      <TableHead className="text-right">Credited</TableHead>
                      <TableHead className="text-right">Used</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                      <TableHead className="hidden md:table-cell"><span className="sr-only">Used share</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((card) => (card.quota ? <QuotaRow key={card.leaveTypeId} card={card} /> : <AllowedRow key={card.leaveTypeId} card={card} />))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                A balance is what is credited minus what is used. An allowed leave has no yearly quota, so it shows no balance.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
