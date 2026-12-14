"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, HandCoins, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths as advancePaths } from "@/features/ip-advance/constants/ip-advance-constants";
import { paths } from "../constants/part-bill-constants";

const dmy = (iso) => iso.split("-").reverse().join("/");
const paise = (v) => Math.round(Number(v) * 100);

// The money block (used on the printed sheet): what is charged, what has been received up to the date and what is still payable (or the credit).
export function MoneyBlock({ account }) {
  const row = (label, value, strong = false) => (
    <div className={`flex items-baseline justify-between gap-6 ${strong ? "border-t pt-2 text-base font-semibold" : "text-sm"}`}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
  return (
    <div className="ml-auto flex w-full max-w-sm flex-col gap-1.5">
      {row("Net charges", formatRupees(account.netCharges))}
      {Number(account.accountDiscount) > 0 && row("Account discount", `- ${formatRupees(account.accountDiscount)}`)}
      {row("Advance received", formatRupees(account.advance))}
      {Number(account.payments) > 0 && row("Payments received", formatRupees(account.payments))}
      {Number(account.depositAdjusted) > 0 && row("Deposit adjusted", formatRupees(account.depositAdjusted))}
      {Number(account.advanceRefunded) > 0 && row("Advance refunded", `- ${formatRupees(account.advanceRefunded)}`)}
      {Number(account.credit) > 0 ? row("Credit with the patient", formatRupees(account.credit), true) : row("Patient payable", formatRupees(account.payable), true)}
    </div>
  );
}

// One figure of the account, the colour saying what it means (green = in hand, amber = still owed).
function Tile({ label, value, hint, tone = "text-foreground" }) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className={`font-heading text-2xl font-bold tabular-nums ${tone}`}>{formatRupees(value)}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </CardContent>
    </Card>
  );
}

function Line({ label, value, muted = true }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className={muted ? "text-muted-foreground" : ""}>{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

// The part bill of one admission up to a date: three figures on top, the categories (each with its share, each opens to its lines) beside a statement
// with Print and Take advance.   data: ipPartBillService.forPatient() with found and no refusal
export function PartBillView({ data }) {
  const { patient, upTo, partBill, rights } = data;
  const { account, totals, categories } = partBill;
  const [open, setOpen] = useState(() => new Set());
  const toggle = (name) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const netTotal = paise(totals.net);
  const owes = Number(account.credit) <= 0;

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile label="Charges so far" value={account.netCharges} hint={`Up to ${dmy(upTo)}, less discount`} />
        <Tile label="Received" value={account.received} hint="Advance and payments, less refunds" tone="text-chart-2" />
        <Tile
          label={owes ? "Patient payable" : "Credit with the patient"}
          value={owes ? account.payable : account.credit}
          hint={owes ? "Ask for the next advance" : "More has been received than charged"}
          tone={owes ? (Number(account.payable) > 0 ? "text-chart-3" : "text-foreground") : "text-chart-2"}
        />
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <Card size="sm">
          <CardHeader className="flex flex-wrap items-center gap-3 border-b">
            <CardTitle>Charges by category</CardTitle>
            <Badge variant="secondary" className="tabular-nums">{categories.length}</Badge>
            <p className="ml-auto flex items-baseline gap-2">
              <span className="text-xs text-muted-foreground">Net total</span>
              <span className="text-lg font-semibold text-primary tabular-nums">{formatRupees(totals.net)}</span>
            </p>
          </CardHeader>
          <CardContent>
            {categories.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">Nothing is charged up to this date.</p>
            ) : (
              <ul className="flex flex-col divide-y">
                {categories.map((c) => {
                  const isOpen = open.has(c.category);
                  const share = netTotal > 0 ? Math.round((paise(c.net) / netTotal) * 100) : 0;
                  return (
                    <li key={c.category} className="py-2.5 first:pt-0 last:pb-0">
                      <Button type="button" variant="ghost" className="h-auto w-full flex-col items-stretch gap-1.5 px-2 py-1.5 text-left font-normal" aria-expanded={isOpen} onClick={() => toggle(c.category)}>
                        <span className="flex items-center gap-2">
                          {isOpen ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                          <span className="font-medium">{c.category}</span>
                          <span className="text-xs text-muted-foreground">{c.lines.length}{c.lines.length >= 1000 ? "+" : ""} {c.lines.length === 1 ? "line" : "lines"}</span>
                          <span className="ml-auto flex items-baseline gap-3">
                            {Number(c.discount) > 0 && <span className="text-xs text-chart-3 max-md:hidden">discount {formatRupees(c.discount)}</span>}
                            <span className="font-semibold tabular-nums">{formatRupees(c.net)}</span>
                          </span>
                        </span>
                        <span className="flex items-center gap-2 pl-6">
                          <Progress value={share} aria-label={`${c.category} is ${share}% of the charges`} className="h-1.5" />
                          <span className="w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{share}%</span>
                        </span>
                      </Button>
                      {isOpen && (
                        <ul className="mt-1 ml-8 flex flex-col divide-y rounded-md bg-muted/40 text-xs">
                          {c.lines.map((l, i) => (
                            <li key={`${c.category}-${i}`} className="flex items-baseline gap-3 px-3 py-1.5">
                              <span className="w-20 shrink-0 text-muted-foreground tabular-nums">{dmy(l.date)}</span>
                              <span className="min-w-0 flex-1">{l.description}</span>
                              <span className="tabular-nums">{formatRupees(l.amount)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <aside className="flex flex-col gap-3 xl:sticky xl:top-0">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Statement up to {dmy(upTo)}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <dl className="flex flex-col gap-1.5">
                <Line label="Gross charges" value={formatRupees(totals.gross)} />
                {Number(totals.discount) > 0 && <Line label="Line discount" value={`- ${formatRupees(totals.discount)}`} />}
                {Number(account.accountDiscount) > 0 && <Line label="Account discount" value={`- ${formatRupees(account.accountDiscount)}`} />}
                <Line label="Net charges" value={formatRupees(account.netCharges)} muted={false} />
              </dl>
              <Separator />
              <dl className="flex flex-col gap-1.5">
                <Line label="Advance received" value={formatRupees(account.advance)} />
                {Number(account.payments) > 0 && <Line label="Payments received" value={formatRupees(account.payments)} />}
                {Number(account.depositAdjusted) > 0 && <Line label="Deposit adjusted" value={formatRupees(account.depositAdjusted)} />}
                {Number(account.advanceRefunded) > 0 && <Line label="Advance refunded" value={`- ${formatRupees(account.advanceRefunded)}`} />}
              </dl>
              <Separator />
              <p className="flex items-baseline justify-between gap-2" aria-live="polite">
                <span className="text-sm font-medium">{owes ? "Patient payable" : "Credit with the patient"}</span>
                <span className={`font-heading text-3xl font-bold tabular-nums ${owes ? (Number(account.payable) > 0 ? "text-chart-3" : "") : "text-chart-2"}`}>{formatRupees(owes ? account.payable : account.credit)}</span>
              </p>
              {(rights.advance || rights.print) && (
                <div className="flex flex-col gap-2">
                  {rights.advance && (
                    <Button asChild size="lg">
                      <Link href={advancePaths.patient(patient.ipNo)}>
                        <HandCoins /> Take advance
                      </Link>
                    </Button>
                  )}
                  {rights.print && (
                    <Button asChild variant="outline">
                      <Link href={paths.print(patient.admissionId, upTo)}>
                        <Printer /> Print part bill
                      </Link>
                    </Button>
                  )}
                </div>
              )}
              <p className="text-xs text-muted-foreground">A statement of the charges so far, not a numbered bill. Money is received at the advance desk.</p>
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}
