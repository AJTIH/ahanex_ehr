import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

// Share of the credited days still left, 0-100, for the little bar only (display; the ledger's text stays the figure of record).
function leftShare(card) {
  const credited = Number(card.credited);
  const balance = Number(card.balance);
  if (!(credited > 0) || Number.isNaN(balance)) return null;
  return Math.max(0, Math.min(100, (balance / credited) * 100));
}

// The leave types a person is given, one tile each, from leaveBalanceReadService (`cards`). The figures are the decimal text the ledger
// returned; nothing is recomputed here. A type with a quota shows its balance ("3.5 days") and "credited X · used Y"; a type without
// one shows an "Allowed" badge and its note, and no number. Shared by the dashboard card and the profile Leave section.
export function LeaveBalanceTiles({ cards, emptyMessage = "No leave is set up for your category yet." }) {
  if (cards.length === 0) {
    return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{emptyMessage}</p>;
  }
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
      {cards.map((card) => {
        const negative = String(card.balance).startsWith("-");
        const share = card.quota ? leftShare(card) : null;
        return (
          <li key={card.leaveTypeId} className="flex min-w-0 flex-col gap-1.5 rounded-xl border bg-card p-3 shadow-xs" data-testid={`leave-card-${card.code}`}>
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-xs font-medium">{card.name}</p>
              <Badge variant="outline" className="h-4 shrink-0 px-1 font-mono text-[10px] text-muted-foreground">{card.code}</Badge>
            </div>
            {card.quota ? (
              <>
                <p className="flex items-baseline gap-1.5">
                  <span className={`font-heading text-2xl font-semibold leading-none tabular-nums ${negative ? "text-destructive" : ""}`}>{card.balance}</span>
                  <span className="text-sm text-muted-foreground">days</span>
                </p>
                {share !== null && (
                  <Progress
                    value={share}
                    aria-label={`${card.name} balance left`}
                    className={`h-1 ${negative ? "[&>[data-slot=progress-indicator]]:bg-destructive" : "[&>[data-slot=progress-indicator]]:bg-chart-2"}`}
                  />
                )}
                <p className="text-[11px] text-muted-foreground">credited {card.credited} · used {card.used}</p>
              </>
            ) : (
              <>
                <Badge variant="secondary" className="w-fit">Allowed</Badge>
                {card.note && <p className="text-xs text-muted-foreground">{card.note}</p>}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// The dashboard card. `balances` is leaveBalanceReadService.getMyBalances(...); nothing is rendered without one.
export function MyLeaveBalanceCard({ balances }) {
  if (!balances) return null;
  return (
    <Card className="rounded-2xl shadow-sm">
      <CardHeader>
        <CardTitle id="my-leave-balance-title" className="font-heading text-base font-semibold">My leave balance</CardTitle>
      </CardHeader>
      <CardContent>
        <LeaveBalanceTiles cards={balances.cards} />
      </CardContent>
    </Card>
  );
}
