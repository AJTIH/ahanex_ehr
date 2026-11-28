"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DownloadCloud } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifyWarning } from "@/lib/notify";
import { toast } from "sonner";
import { requestBisFetchAction } from "@/features/bis/actions/bis-fetch-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const today = () => new Date().toISOString().slice(0, 10);

// Queues a fetch — it does NOT read Oracle itself; the worker picks the request up within seconds.
// `datasets` is the list of enabled datasets; `dataset` (optional) pre-selects one (per-row button).
export function FetchNowDialog({ datasets, dataset, label = "Fetch now", size = "sm", variant = "default" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [datasetCode, setDatasetCode] = useState(dataset?.code ?? "ALL");
  const [mode, setMode] = useState("since_last_success");
  const [fromDate, setFromDate] = useState(today());
  const [toDate, setToDate] = useState(today());
  const [error, setError] = useState(null);

  const snapshotOnly = datasetCode !== "ALL" && datasets.find((d) => d.code === datasetCode)?.mode === "snapshot";

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(requestBisFetchAction({ datasetCode, mode, fromDate, toDate }));
        if (result.queued.length) {
          toast.success("Fetch queued", { description: `${result.queued.join(", ")} will start in a few seconds.` });
        }
        if (result.skipped.length) {
          notifyWarning("Already waiting or running", `${result.skipped.join(", ")} — not queued again.`);
        }
        setOpen(false);
        router.refresh();
      } catch (err) {
        setError(err.message);
        notifyError("Fetch not queued", err.message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size={size} variant={variant}>
          <DownloadCloud />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Fetch data from Oracle</DialogTitle>
            <DialogDescription>Reads from the hospital EHR (read-only) and loads the analytics database.</DialogDescription>
          </DialogHeader>

          <Field className="gap-1.5">
            <FieldLabel htmlFor="bis-dataset">Dataset</FieldLabel>
            <Select value={datasetCode} onValueChange={setDatasetCode}>
              <SelectTrigger id="bis-dataset" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All enabled datasets</SelectItem>
                {datasets.map((d) => (
                  <SelectItem key={d.code} value={d.code}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {snapshotOnly ? (
            <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              This dataset is a snapshot — every fetch replaces it as a whole, so no dates are needed.
            </p>
          ) : (
            <FieldSet className="gap-2">
              <FieldLegend variant="label">What to fetch</FieldLegend>
              <RadioGroup value={mode} onValueChange={setMode}>
                <Field orientation="horizontal">
                  <RadioGroupItem value="since_last_success" id="bis-mode-since" />
                  <FieldLabel htmlFor="bis-mode-since" className="font-normal">
                    Everything since the last successful fetch
                  </FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem value="range" id="bis-mode-range" />
                  <FieldLabel htmlFor="bis-mode-range" className="font-normal">
                    A date range
                  </FieldLabel>
                </Field>
              </RadioGroup>
              {mode === "range" && (
                <div className="grid grid-cols-2 gap-3 pl-6">
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="bis-from">From</FieldLabel>
                    <Input id="bis-from" type="date" value={fromDate} max={today()} onChange={(e) => setFromDate(e.target.value)} />
                  </Field>
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="bis-to">To (inclusive)</FieldLabel>
                    <Input id="bis-to" type="date" value={toDate} max={today()} onChange={(e) => setToDate(e.target.value)} />
                  </Field>
                </div>
              )}
            </FieldSet>
          )}

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "Queuing…" : "Queue fetch"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
