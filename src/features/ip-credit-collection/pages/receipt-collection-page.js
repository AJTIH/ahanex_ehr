import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pager } from "@/components/common/pager";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ipCreditCollectionService } from "@/features/ip-credit-collection/services/ipCreditCollectionService";
import { CreditTable } from "../components/credit-table";

export const metadata = { title: "IP receipt collection — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

// The discharge bills still to collect: cash receipts and credit (insurance / corporate) bills. A payment is taken here and its receipt printed.
export default async function ReceiptCollectionPage({ searchParams }) {
  const raw = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.CREDITCOLL.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.CREDITCOLL.VIEW")) forbidden();
  const data = await ipCreditCollectionService.list(actor, { q: first(raw.q), page: first(raw.page), kind: first(raw.kind) });
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">IP receipt collection</h1>
        <p className="text-sm text-muted-foreground">Collect the payment against a discharge bill, cash now or credit later, and print the receipt.</p>
      </header>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Bills to collect ({data.total}) · owed on this page {formatRupees(data.owedOnPage)}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-1">
            {[["all", "All"], ["cash", "Cash"], ["credit", "Credit"]].map(([key, label]) => (
              <Button key={key} asChild size="sm" variant={data.kind === key ? "default" : "outline"}>
                <Link href={key === "all" ? "/ip/receipt-collection" : `/ip/receipt-collection?kind=${key}`}>{label}</Link>
              </Button>
            ))}
          </div>
          <form role="search" className="flex max-w-sm items-center gap-2">
            {data.kind !== "all" && <input type="hidden" name="kind" value={data.kind} />}
            <Input name="q" defaultValue={data.q ?? ""} placeholder="Name, IP no or UHID" aria-label="Search" />
            <Button type="submit" variant="outline">Search</Button>
          </form>
          <CreditTable rows={data.rows} canCollect={data.canCollect} />
          <Pager basePath="/ip/receipt-collection" params={{ kind: data.kind === "all" ? undefined : data.kind, q: data.q }} page={data.page} pageSize={data.pageSize} total={data.total} noun="bills" />
        </CardContent>
      </Card>
    </div>
  );
}
