"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Lock, Save } from "lucide-react";
import { saveOpeningBalancesAction } from "@/features/leave-balance/actions/leave-opening-actions";
import { OpeningImportDialog } from "@/features/leave-balance/components/opening-import-dialog";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// The opening-balance grid: one row per employee, one days box per leave type the employee's category allows. What is typed stays in the browser until
// Save, which sends every filled box (also from other pages of the same choice) to the server; the server checks each one again. A recorded balance is
// locked (correct it with an adjustment). `sheet` is leaveOpeningBulkService.listSheet(); `params` keeps the URL choice for the page links.
export function OpeningBalancesGrid({ sheet, chosen, templateHref, params }) {
  const router = useRouter();
  const pathname = usePathname();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState({});
  const [asOn, setAsOn] = useState(sheet.asOn);
  const [note, setNote] = useState(sheet.note);
  const [result, setResult] = useState(null);

  const unsaved = useMemo(() => Object.values(values).filter((v) => String(v).trim() !== "").length, [values]);
  const dateError = !ISO.test(asOn) ? "Enter a valid date." : asOn >= sheet.accrualStartDate ? `The date must be before ${sheet.accrualStartDate}.` : null;
  const noteError = note.trim().length < 3 ? "Enter the reason (at least 3 characters)." : null;

  useEffect(() => {
    if (unsaved === 0) return undefined;
    const warn = (event) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const setCell = (key, value) => setValues((current) => ({ ...current, [key]: value }));

  function save() {
    const byEmployment = new Map();
    for (const [key, value] of Object.entries(values)) {
      if (String(value).trim() === "") continue;
      const [employmentId, leaveTypeId] = key.split(":").map(Number);
      if (!byEmployment.has(employmentId)) byEmployment.set(employmentId, []);
      byEmployment.get(employmentId).push({ leaveTypeId, days: String(value).trim() });
    }
    const rows = [...byEmployment].map(([employmentId, entries]) => ({ employmentId, entries }));
    setResult(null);
    startTransition(async () => {
      try {
        const saved = await unwrapAction(saveOpeningBalancesAction({ asOn, note: note.trim(), rows }));
        setResult(saved);
        // Keep what could not be saved (so it can be fixed); clear the rest.
        const keepEmployments = new Set(saved.failures.map((f) => f.employmentId).filter((id) => id != null));
        setValues((current) => Object.fromEntries(Object.entries(current).filter(([key]) => keepEmployments.has(Number(key.split(":")[0])))));
        if (saved.saved > 0) notifySaved({ entity: "opening balances" });
        router.refresh();
      } catch (error) {
        notifyError("Couldn't save the opening balances", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  function pageHref(page) {
    const query = new URLSearchParams();
    if (params.organizationId) query.set("organizationId", String(params.organizationId));
    if (params.departmentId) query.set("departmentId", String(params.departmentId));
    if (params.children) query.set("children", params.children);
    if (params.q) query.set("q", params.q);
    if (page > 1) query.set("page", String(page));
    const text = query.toString();
    return text ? `${pathname}?${text}` : pathname;
  }
  const pages = Math.max(1, Math.ceil(sheet.total / sheet.pageSize));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field className="w-48 gap-1" data-invalid={Boolean(dateError)}>
          <FieldLabel htmlFor="opening-as-on" className={`text-xs ${REQUIRED}`}>Date of the balance</FieldLabel>
          <Input id="opening-as-on" type="date" value={asOn} onChange={(e) => setAsOn(e.target.value)} aria-invalid={Boolean(dateError)} />
          {dateError ? <FieldError>{dateError}</FieldError> : <FieldDescription>Before {sheet.accrualStartDate}.</FieldDescription>}
        </Field>
        <Field className="min-w-72 flex-1 gap-1" data-invalid={Boolean(noteError)}>
          <FieldLabel htmlFor="opening-note" className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
          <Input id="opening-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-invalid={Boolean(noteError)} />
          {noteError && <FieldError>{noteError}</FieldError>}
        </Field>
        <OpeningImportDialog templateHref={templateHref} note={note.trim()} />
        <Button type="button" onClick={save} disabled={pending || !online || unsaved === 0 || Boolean(dateError) || Boolean(noteError)}>
          <Save />
          {pending ? "Saving…" : "Save"}
        </Button>
        <span className="pb-2 text-sm text-muted-foreground" aria-live="polite">{unsaved} unsaved</span>
      </div>

      {result && (
        <Alert variant={result.failed > 0 ? "destructive" : "default"}>
          <AlertTitle>
            {result.saved} saved, {result.skipped} already recorded, {result.failed} not saved
          </AlertTitle>
          {result.failures.length > 0 && (
            <AlertDescription>
              <ul className="mt-1 list-disc pl-5">
                {result.failures.slice(0, 20).map((f, i) => (
                  <li key={`${f.empNo}-${i}`}>{f.empNo ? `Emp No ${f.empNo}: ` : ""}{f.message}</li>
                ))}
              </ul>
            </AlertDescription>
          )}
        </Alert>
      )}

      {!chosen ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Choose a department (or an organization) to list its employees.</p>
      ) : sheet.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No employee to show for this choice.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 bg-background">Emp No</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Department</TableHead>
                {sheet.columns.map((c) => (
                  <TableHead key={c.leaveTypeId} title={c.name}>{c.code}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sheet.rows.map((row) => (
                <TableRow key={row.employmentId}>
                  <TableCell className="sticky left-0 bg-background font-medium tabular-nums">{row.empNo}</TableCell>
                  <TableCell>{row.fullName}</TableCell>
                  <TableCell>{row.categoryName}</TableCell>
                  <TableCell>{row.departmentName}</TableCell>
                  {sheet.columns.map((c) => {
                    const cell = row.cells[c.leaveTypeId];
                    const key = `${row.employmentId}:${c.leaveTypeId}`;
                    if (!cell?.allowed) return <TableCell key={c.leaveTypeId} className="text-muted-foreground">-</TableCell>;
                    if (cell.existing != null) {
                      return (
                        <TableCell key={c.leaveTypeId}>
                          <span className="inline-flex items-center gap-1 tabular-nums" title="Recorded. Correct it with an adjustment.">
                            <Lock aria-hidden="true" className="size-3 text-muted-foreground" />
                            {cell.existing}
                            <span className="sr-only">Recorded</span>
                          </span>
                        </TableCell>
                      );
                    }
                    return (
                      <TableCell key={c.leaveTypeId}>
                        <Input
                          className="h-8 w-20"
                          inputMode="decimal"
                          autoComplete="off"
                          maxLength={5}
                          value={values[key] ?? ""}
                          aria-label={`${row.fullName}, ${c.code} days`}
                          onChange={(e) => setCell(key, e.target.value)}
                        />
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {chosen && sheet.total > 0 && (
        <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{sheet.total} employee{sheet.total === 1 ? "" : "s"} · page {sheet.page} of {pages}</span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" disabled={sheet.page <= 1} onClick={() => router.push(pageHref(sheet.page - 1))}><ChevronLeft />Previous</Button>
            <Button type="button" variant="outline" size="sm" disabled={sheet.page >= pages} onClick={() => router.push(pageHref(sheet.page + 1))}>Next<ChevronRight /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
