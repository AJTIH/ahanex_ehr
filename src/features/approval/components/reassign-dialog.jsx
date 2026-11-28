"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { assignHeldStageAction } from "@/features/approval/actions/reassign-actions";

function NameApproversDialog({ item, people }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState([]);
  const [next, setNext] = useState("");
  const [error, setError] = useState(null);
  const options = people.filter((p) => !chosen.includes(String(p.id))).map((p) => ({ value: String(p.id), label: p.name }));
  const nameOf = (id) => people.find((p) => String(p.id) === id)?.name ?? id;

  function save() {
    if (chosen.length === 0) return setError("Choose at least one person.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(assignHeldStageAction(item.stageId, chosen.map(Number)));
        toast.success("Approvers named. The stage is open.");
        setOpen(false);
        router.refresh();
      } catch (failure) {
        const message = failure?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't name the approvers", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">Name the approver</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <SavingOverlay show={pending} />
        <DialogHeader>
          <DialogTitle>Name the approvers of “{item.stageName}”</DialogTitle>
          <DialogDescription>{item.kindLabel} · request {item.requestNo} · {item.subjectSummary}. {item.heldReason}</DialogDescription>
        </DialogHeader>
        <Field className="gap-1" data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="reassign-person" className="text-xs">Add a person</FieldLabel>
          <SearchableSelect id="reassign-person" value={next} onValueChange={(v) => { setChosen((c) => [...c, v]); setNext(""); }} options={options} placeholder="Choose a person" />
          <FieldError className="text-xs" errors={error ? [{ message: error }] : []} />
        </Field>
        {chosen.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {chosen.map((id) => (
              <li key={id}>
                <Badge variant="outline" className="gap-1">
                  {nameOf(id)}
                  <button type="button" className="ml-1 text-muted-foreground hover:text-foreground" aria-label={`Remove ${nameOf(id)}`} onClick={() => setChosen((c) => c.filter((x) => x !== id))}>×</button>
                </Badge>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="button" disabled={pending || !online} onClick={save}>Open the stage</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Stages held because nobody could be found (reassignService.listHeld()).
export function ReassignTable({ result, canEdit }) {
  if (result.items.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Nothing is waiting for an approver.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Request</TableHead>
          <TableHead>Stage</TableHead>
          <TableHead className="max-md:hidden">Why it is held</TableHead>
          <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {result.items.map((item) => (
          <TableRow key={item.stageId}>
            <TableCell>
              <span className="font-medium">{item.kindLabel} · {item.requestNo}</span>
              <span className="block text-xs text-muted-foreground">{item.subjectSummary}</span>
            </TableCell>
            <TableCell className="text-sm">{item.stageNo}. {item.stageName}</TableCell>
            <TableCell className="text-sm text-muted-foreground max-md:hidden">{item.heldReason}</TableCell>
            <TableCell className="text-right">{canEdit && <NameApproversDialog item={item} people={result.people} />}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
