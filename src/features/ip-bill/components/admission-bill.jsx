"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Ban, FileText, Landmark, Percent, Printer, Plus, Undo2, Wallet } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ReasonDialog } from "@/features/ip-medicine/components/medicine-dialogs";
import { cancelEntryAction, generateInterimBillAction } from "../actions/ip-bill-actions";
import { AUTH_LABELS, ENTRY_TYPES, LEDGER_MODES, paths } from "../constants/ip-bill-constants";
import { AdjustDepositDialog, AuthDialog, DiscountDialog, ReceiveDialog, RefundDialog } from "./bill-dialogs";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

function Figure({ label, value, tone }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-lg font-semibold tabular-nums ${tone ?? ""}`}>{formatRupees(value)}</p>
    </div>
  );
}

// The running account of one admission: what is charged by category, the ledger, interim bills and insurance authorizations.
//   data: ipBillService.forAdmission()
export function AdmissionBill({ data }) {
  const { admission, categories, entries, account, bills, auths, rights } = data;
  const router = useRouter();
  const [dialog, setDialog] = useState(null);
  const [pending, startTransition] = useTransition();
  const owes = Number(account.balance) > 0;
  const credit = Number(account.balance) < 0;

  function makeInterim() {
    startTransition(async () => {
      try {
        const r = await unwrapAction(generateInterimBillAction(admission.id));
        notifySaved({ entity: "interim bill", name: r.billNo, isEdit: false });
        router.refresh();
      } catch (e) {
        notifyError("Couldn't make the interim bill", e?.message ?? "Try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Figure label="Charges (after item discounts)" value={account.charges} />
        <Figure label="Payable (after account discount)" value={account.netPayable} />
        <Figure label="Received" value={account.received} />
        <Figure label={credit ? "Credit with the patient" : "Outstanding"} value={credit ? account.refundable : account.balance} tone={owes ? "text-destructive" : credit ? "text-chart-2" : ""} />
      </div>
      {Number(account.depositHeld) > 0 && <p className="text-sm text-muted-foreground">Security deposit held: <span className="font-medium text-foreground">{formatRupees(account.depositHeld)}</span></p>}

      <div className="flex flex-wrap gap-2">
        {rights.add && (
          <>
            <Button type="button" onClick={() => setDialog({ kind: "receive", type: owes ? "PAYMENT" : "ADVANCE" })}><Wallet /> Receive money</Button>
            {Number(account.depositHeld) > 0 && owes && <Button type="button" variant="outline" onClick={() => setDialog({ kind: "adjust" })}>Adjust deposit</Button>}
            <Button type="button" variant="outline" disabled={pending || categories.length === 0} onClick={makeInterim}><FileText /> Interim bill</Button>
          </>
        )}
        {rights.refund && (Number(account.refundable) > 0 || Number(account.depositHeld) > 0) && (
          <Button type="button" variant="outline" onClick={() => setDialog({ kind: "refund" })}><Undo2 /> Refund</Button>
        )}
        {rights.discount && owes && (
          <Button type="button" variant="outline" onClick={() => setDialog({ kind: "discount" })}><Percent /> Discount</Button>
        )}
      </div>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Charges by category</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Discount</TableHead>
                <TableHead className="text-right">Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">Nothing is charged yet.</TableCell>
                </TableRow>
              )}
              {categories.map((c) => (
                <TableRow key={`${c.source}-${c.category}`}>
                  <TableCell className="font-medium">{c.category}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(c.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{Number(c.discount) > 0 ? formatRupees(c.discount) : "—"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatRupees(c.net)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            {categories.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={3}>Charges</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatRupees(account.charges)}</TableCell>
                </TableRow>
                {Number(account.accountDiscount) > 0 && (
                  <TableRow>
                    <TableCell colSpan={3}>Account discount</TableCell>
                    <TableCell className="text-right tabular-nums">- {formatRupees(account.accountDiscount)}</TableCell>
                  </TableRow>
                )}
                <TableRow>
                  <TableCell colSpan={3} className="font-medium">Payable</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatRupees(account.netPayable)}</TableCell>
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Ledger</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Entry</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">No money has moved yet.</TableCell>
                </TableRow>
              )}
              {entries.map((e) => {
                const t = ENTRY_TYPES[e.entryType];
                const cancelled = e.status === "CANCELLED";
                return (
                  <TableRow key={e.id} className={cancelled ? "text-muted-foreground line-through" : undefined}>
                    <TableCell className="text-xs whitespace-nowrap">{when(e.createdAt)}</TableCell>
                    <TableCell>
                      {t.label}
                      {e.documentNo && <span className="ml-1 text-xs text-muted-foreground">{e.documentNo}</span>}
                      {cancelled && <Badge variant="outline" className="ml-1 no-underline">Cancelled</Badge>}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {[e.mode ? `${LEDGER_MODES[e.mode]?.label ?? e.mode}${e.reference ? ` ${e.reference}` : ""}${e.bank ? ` · ${e.bank}` : ""}${e.cardLast4 ? ` ····${e.cardLast4}` : ""}` : null, e.reason, e.createdByName, cancelled ? e.cancelReason : null].filter(Boolean).join(" · ")}
                      </span>
                    </TableCell>
                    <TableCell className={`text-right tabular-nums ${t.kind === "out" ? "text-destructive" : ""}`}>
                      {t.kind === "out" ? "-" : ""}{formatRupees(e.amount)}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {rights.print && e.documentNo && !cancelled && (
                          <Button asChild variant="ghost" size="icon-sm" aria-label="Print" title="Print">
                            <Link href={paths.receipt(admission.id, e.id)}><Printer /></Link>
                          </Button>
                        )}
                        {rights.cancel && !cancelled && (
                          <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel entry" title="Cancel entry" onClick={() => setDialog({ kind: "cancel", entry: e })}>
                            <Ban />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Interim and final bills</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Bill</TableHead>
                <TableHead>Made</TableHead>
                <TableHead className="text-right">Payable</TableHead>
                <TableHead className="text-right">Outstanding then</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {bills.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">No interim bill yet.</TableCell>
                </TableRow>
              )}
              {bills.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="font-medium">{b.billNo}{b.billType === "FINAL" && <Badge variant="secondary" className="ml-1">Final</Badge>}</TableCell>
                  <TableCell className="text-xs">{when(b.generatedAt)} · {b.generatedByName}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(b.netPayable)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(b.balance)}</TableCell>
                  <TableCell>
                    {rights.print && (
                      <Button asChild variant="ghost" size="icon-sm" aria-label="Print" title="Print">
                        <Link href={paths.statement(admission.id, b.id)}><Printer /></Link>
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {(admission.insuranceType !== "CASH" || auths.length > 0) && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Insurance authorizations</CardTitle>
            {rights.add && (
              <CardAction>
                <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ kind: "auth", auth: null })}><Plus /> Add</Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Insurer · policy</TableHead>
                  <TableHead>Authorization</TableHead>
                  <TableHead className="text-right">Approved</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-16" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {auths.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">No authorization recorded.</TableCell>
                  </TableRow>
                )}
                {auths.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-medium">{a.insurer}<span className="block text-xs font-normal text-muted-foreground">{a.policyNo}</span></TableCell>
                    <TableCell>{a.authNo ?? "—"}{a.remarks && <span className="block text-xs text-muted-foreground">{a.remarks}</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{a.approvedAmount ? formatRupees(a.approvedAmount) : "—"}</TableCell>
                    <TableCell><Badge variant="secondary">{AUTH_LABELS[a.status]}</Badge></TableCell>
                    <TableCell>
                      {rights.add && (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setDialog({ kind: "auth", auth: a })}><Landmark /> Update</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {dialog?.kind === "receive" && <ReceiveDialog admission={admission} account={account} initialType={dialog.type} onClose={() => setDialog(null)} />}
      {dialog?.kind === "refund" && <RefundDialog admission={admission} account={account} onClose={() => setDialog(null)} />}
      {dialog?.kind === "adjust" && <AdjustDepositDialog admission={admission} account={account} onClose={() => setDialog(null)} />}
      {dialog?.kind === "discount" && <DiscountDialog admission={admission} account={account} onClose={() => setDialog(null)} />}
      {dialog?.kind === "auth" && <AuthDialog admission={admission} auth={dialog.auth} onClose={() => setDialog(null)} />}
      {dialog?.kind === "cancel" && (
        <ReasonDialog
          title="Cancel this entry?"
          description={`${ENTRY_TYPES[dialog.entry.entryType].label} of ${formatRupees(dialog.entry.amount)}. It stays on the ledger as cancelled.`}
          submitLabel="Cancel entry"
          destructive
          onSubmit={(reason) => unwrapAction(cancelEntryAction(admission.id, dialog.entry.id, { reason }))}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
