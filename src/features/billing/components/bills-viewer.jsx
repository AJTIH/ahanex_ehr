"use client";

import { useCallback, useState, useTransition } from "react";
import { Eye, Search } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { searchBillsAction } from "../actions/bill-actions";
import { billOps } from "./bill-ops";
import { TodaysBills } from "./todays-bills";

const ANY = "all";
const OPS = { ...billOps, title: "Saved bills" };

// The saved procedure bills: a date range (default today), a search text (bill number, UHID, name, mobile) and a status, 20 a page.
// Open a bill to print it; Pay takes the balance; Cancel is the delete (a bill is a money record: it is cancelled with a reason and a
// credit note, never erased); Edit (pencil, a bill with no payment on it) loads it back into the billing screen, where saving cancels it and issues a new bill; Refund returns the money of a cancelled bill.
//   today: yyyy-mm-dd of the clinic day    rights: { canPay, canCancel, canRefund }
export function BillsViewer({ today, rights, onEdit, search = searchBillsAction, ops = OPS, label = "View bills", title = "Saved bills", buttonClassName, buttonSize }) {
  const [open, setOpen] = useState(false);
  const [filters, setFilters] = useState({ from: today, to: today, q: "", status: ANY });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  const load = useCallback(
    (f, p) => {
      setError(null);
      startTransition(async () => {
        try {
          setResult(await unwrapAction(search({ from: f.from, to: f.to, q: f.q, status: f.status === ANY ? null : f.status, page: p })));
        } catch (e) {
          setError(e?.message ?? "The search failed. Try again.");
        }
      });
    },
    [search],
  );

  function openViewer() {
    setOpen(true);
    load(filters, page);
  }
  function goTo(p) {
    setPage(p);
    load(filters, p);
  }

  const set = (key) => (value) => setFilters((f) => ({ ...f, [key]: value }));
  function submit(event) {
    event.preventDefault();
    goTo(1);
  }
  const pages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;

  return (
    <>
      <Button type="button" variant="outline" size={buttonSize} className={buttonClassName} onClick={openViewer}>
        <Eye /> {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <form onSubmit={submit} className="flex flex-wrap items-end gap-x-3 gap-y-3" role="search">
            <Field className="w-36 gap-1">
              <FieldLabel htmlFor="billsFrom" className="text-[11px]">From</FieldLabel>
              <Input id="billsFrom" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set("from")(e.target.value)} />
            </Field>
            <Field className="w-36 gap-1">
              <FieldLabel htmlFor="billsTo" className="text-[11px]">To</FieldLabel>
              <Input id="billsTo" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set("to")(e.target.value)} />
            </Field>
            <Field className="w-64 gap-1">
              <FieldLabel htmlFor="billsQ" className="text-[11px]">Search</FieldLabel>
              <Input id="billsQ" value={filters.q} placeholder="Bill no, UHID, name or mobile" maxLength={60} autoComplete="off" onChange={(e) => set("q")(e.target.value)} />
            </Field>
            <Field className="w-32 gap-1">
              <FieldLabel htmlFor="billsStatus" className="text-[11px]">Status</FieldLabel>
              <Select value={filters.status} onValueChange={set("status")}>
                <SelectTrigger id="billsStatus" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>All</SelectItem>
                  <SelectItem value="ACTIVE">Active</SelectItem>
                  <SelectItem value="CANCELLED">Cancelled</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Button type="submit" disabled={pending || !filters.from || !filters.to}>
              <Search /> {pending ? "Searching..." : "Search"}
            </Button>
          </form>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {result && (
            <>
              <TodaysBills bills={result.rows} rights={rights} ops={ops} showDate onChanged={() => load(filters, page)} onEdit={onEdit ? (bill) => { setOpen(false); onEdit(bill); } : undefined} />
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                <span>{result.total} {result.total === 1 ? "bill" : "bills"} found · page {page} of {pages}</span>
                <span className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={pending || page <= 1} onClick={() => goTo(page - 1)}>Previous</Button>
                  <Button type="button" variant="outline" size="sm" disabled={pending || page >= pages} onClick={() => goTo(page + 1)}>Next</Button>
                </span>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
