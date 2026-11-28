"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { confirmOpeningImportAction } from "@/features/leave-balance/actions/leave-opening-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const MAX_BYTES = 2 * 1024 * 1024;
const BATCH = 2000; // balances per confirm request: each batch stays far below the 1 MB Server Action body limit

// Download the Excel template of the chosen department(s) and import the filled file in two steps: the file is read on the server and a PREVIEW says what would
// be saved and which rows have a problem (nothing is saved yet); Confirm then saves the valid rows (the server checks every one again). The problem rows can be
// downloaded as a file to fix and upload again. `templateHref` is null until a department is chosen; `note` is the reason typed on the grid.
export function OpeningImportDialog({ templateHref, note }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next) {
    setOpen(next);
    if (!next) {
      setFile(null);
      setFileError(null);
      setPreview(null);
      setResult(null);
    }
  }

  function choose(event) {
    const chosen = event.target.files?.[0] ?? null;
    setPreview(null);
    setResult(null);
    if (!chosen) return setFile(null);
    if (!/\.xlsx$/i.test(chosen.name)) {
      setFile(null);
      return setFileError("Choose an Excel file (.xlsx).");
    }
    if (chosen.size > MAX_BYTES) {
      setFile(null);
      return setFileError("The file is larger than 2 MB.");
    }
    setFileError(null);
    setFile(chosen);
  }

  async function upload() {
    if (!file) return;
    setUploading(true);
    setPreview(null);
    setResult(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/leave/opening/preview", { method: "POST", body });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) throw new Error(json?.message ?? "The file could not be read.");
      setPreview(json.data);
    } catch (error) {
      notifyError("Couldn't read the file", error?.message ?? "Try again.");
    } finally {
      setUploading(false);
    }
  }

  function confirm() {
    startTransition(async () => {
      try {
        const total = { saved: 0, skipped: 0, failed: 0, failures: [] };
        for (let i = 0; i < preview.valid.length; i += BATCH) {
          const rows = preview.valid.slice(i, i + BATCH).map(({ employmentId, leaveTypeId, days }) => ({ employmentId, leaveTypeId, days }));
          const part = await unwrapAction(confirmOpeningImportAction({ asOn: preview.asOn, note: note || "Opening balance from old system", rows }));
          total.saved += part.saved;
          total.skipped += part.skipped;
          total.failed += part.failed;
          total.failures.push(...part.failures);
        }
        const saved = total;
        setResult(saved);
        if (saved.saved > 0) notifySaved({ entity: "opening balances" });
        router.refresh();
      } catch (error) {
        notifyError("Couldn't save the opening balances", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  async function downloadProblems() {
    try {
      const response = await fetch("/api/leave/opening/errors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ problems: preview.problems }) });
      if (!response.ok) throw new Error("The problem file could not be made.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "opening-balances-problems.xlsx";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      notifyError("Couldn't download the problem file", error?.message ?? "Try again.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline"><FileSpreadsheet />Excel</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Opening balances from Excel</DialogTitle>
          <DialogDescription>Download the template for the chosen department, fill in the days, then upload it. You see what would be saved before anything is.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {templateHref ? (
            <Button asChild variant="outline" className="w-fit"><a href={templateHref} download><Download />Download template</a></Button>
          ) : (
            <div className="flex flex-col gap-1">
              <Button type="button" variant="outline" className="w-fit" disabled><Download />Download template</Button>
              <p className="text-xs text-muted-foreground">Choose a department first.</p>
            </div>
          )}

          <Field className="gap-1" data-invalid={Boolean(fileError)}>
            <FieldLabel htmlFor="opening-file" className="text-xs">Filled file (.xlsx, up to 2 MB)</FieldLabel>
            <div className="flex items-center gap-2">
              <Input id="opening-file" type="file" accept=".xlsx" onChange={choose} aria-invalid={Boolean(fileError)} />
              <Button type="button" onClick={upload} disabled={!file || uploading || !online}><Upload />{uploading ? "Reading…" : "Check file"}</Button>
            </div>
            {fileError ? <p role="alert" className="text-xs text-destructive">{fileError}</p> : <FieldDescription>Nothing is saved until you press Confirm.</FieldDescription>}
          </Field>

          {preview && !result && (
            <div className="flex flex-col gap-3">
              <Alert>
                <AlertTitle>
                  {preview.counts.valid} balances for {preview.counts.employees} employees will be saved · {preview.counts.skipped} already recorded · {preview.counts.problems} problems
                </AlertTitle>
                <AlertDescription>Date of the balance: {preview.asOn}.</AlertDescription>
              </Alert>

              {preview.problems.length > 0 && (
                <div className="max-h-56 overflow-auto rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Row</TableHead>
                        <TableHead>Emp No</TableHead>
                        <TableHead>Leave type</TableHead>
                        <TableHead>Problem</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.problems.slice(0, 200).map((p, i) => (
                        <TableRow key={`${p.rowNo}-${i}`}>
                          <TableCell className="tabular-nums">{p.rowNo}</TableCell>
                          <TableCell className="tabular-nums">{p.empNo}</TableCell>
                          <TableCell>{p.leaveTypeCode}</TableCell>
                          <TableCell>{p.message}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {preview.valid.some((v) => v.warning) && <p className="text-xs text-muted-foreground">Some balances are above the maximum of their leave type; they are saved with a warning.</p>}
            </div>
          )}

          {result && (
            <Alert variant={result.failed > 0 ? "destructive" : "default"}>
              <AlertTitle>{result.saved} saved, {result.skipped} already recorded, {result.failed} not saved</AlertTitle>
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
        </div>

        <DialogFooter>
          {preview && preview.problems.length > 0 && !result && <Button type="button" variant="outline" onClick={downloadProblems}><Download />Download problem file</Button>}
          {preview && !result && <Button type="button" onClick={confirm} disabled={pending || !online || preview.valid.length === 0}>{pending ? "Saving…" : `Confirm (${preview.valid.length})`}</Button>}
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
