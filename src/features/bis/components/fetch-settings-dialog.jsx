"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Settings2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { saveBisFetchSettingsAction } from "@/features/bis/actions/bis-fetch-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

// Edits the nightly schedule. Times are hospital time (IST). Needs BIS.FETCH.MANAGE — the button is only
// rendered for users who have it, and the service re-checks the permission.
export function FetchSettingsDialog({ schedule }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [nightlyEnabled, setNightlyEnabled] = useState(schedule.enabled);
  const [nightlyTime, setNightlyTime] = useState(schedule.time);
  const [recheckDays, setRecheckDays] = useState(String(schedule.recheckDays));
  const [error, setError] = useState(null);

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(saveBisFetchSettingsAction({ nightlyEnabled, nightlyTime, recheckDays }));
        notifySaved({ entity: "fetch schedule", isEdit: true });
        setOpen(false);
        router.refresh();
      } catch (err) {
        setError(err.message);
        notifyError("Schedule not saved", err.message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          <Settings2 />
          Edit schedule
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Nightly fetch</DialogTitle>
            <DialogDescription>Runs once after midnight for the previous day. Times are hospital time (IST).</DialogDescription>
          </DialogHeader>

          <Field orientation="horizontal">
            <Checkbox id="bis-nightly" checked={nightlyEnabled} onCheckedChange={(checked) => setNightlyEnabled(checked === true)} />
            <FieldLabel htmlFor="bis-nightly">Fetch automatically every night</FieldLabel>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field className="gap-1.5" data-disabled={!nightlyEnabled}>
              <FieldLabel htmlFor="bis-time">Start at</FieldLabel>
              <Input id="bis-time" type="time" value={nightlyTime} onChange={(e) => setNightlyTime(e.target.value)} disabled={!nightlyEnabled} />
            </Field>
            <Field className="gap-1.5" data-disabled={!nightlyEnabled}>
              <FieldLabel htmlFor="bis-recheck">Re-check earlier days</FieldLabel>
              <Input
                id="bis-recheck"
                type="number"
                min={0}
                max={14}
                value={recheckDays}
                onChange={(e) => setRecheckDays(e.target.value)}
                disabled={!nightlyEnabled}
              />
            </Field>
          </div>
          <FieldDescription className="text-xs">
            The re-check re-reads the days before yesterday so late corrections and backdated postings are picked up. Re-reading never duplicates data.
          </FieldDescription>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save schedule"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
