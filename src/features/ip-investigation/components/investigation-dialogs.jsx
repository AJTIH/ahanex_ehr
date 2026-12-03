"use client";

import { useMemo, useState } from "react";
import { unwrapAction } from "@/lib/action-result";
import { notifySaved } from "@/lib/notify";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Shell, useSubmit } from "@/features/ip-medicine/components/medicine-dialogs";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { collectInvestigationAction, enterResultAction, orderInvestigationsAction, reviewInvestigationAction } from "../actions/ip-investigation-actions";
import { FLAGS, PRIORITIES } from "../constants/investigation-constants";

// Orders one or more tests. The tests are the investigation items of the Procedure master.
export function OrderDialog({ admission, tests, onClose }) {
  const [picked, setPicked] = useState([]);
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState("ROUTINE");
  const [notes, setNotes] = useState("");
  const { error, setError, pending, submit } = useSubmit(onClose);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? tests.filter((t) => `${t.code} ${t.name} ${t.groupName}`.toLowerCase().includes(q)) : tests;
  }, [tests, search]);
  const toggle = (id, on) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)));
  return (
    <Shell
      title="Order investigations"
      description={`${admission.ipNo}. Each test is ordered on its own and charged when the sample is taken or the test is done.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel={picked.length > 1 ? `Order ${picked.length} tests` : "Order"}
      onSubmit={(e) => {
        e.preventDefault();
        if (picked.length === 0) return setError("Choose at least one test.");
        submit(async () => {
          await unwrapAction(orderInvestigationsAction({ admissionId: admission.id, procedureIds: picked, priority, clinicalNotes: notes }));
          notifySaved({ entity: "investigation order", name: admission.ipNo, isEdit: false });
        }, "Couldn't order");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="invSearch" className="text-xs">Find a test</FieldLabel>
        <Input id="invSearch" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, code or group" autoFocus />
      </Field>
      <div className="flex max-h-56 flex-col gap-1 overflow-y-auto rounded-md border p-2">
        {tests.length === 0 && <p className="p-2 text-sm text-muted-foreground">No test is set up. Tick “Investigation group” on a group in Clinic → Masters and add its procedures.</p>}
        {shown.map((t) => (
          <label key={t.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted">
            <Checkbox checked={picked.includes(t.id)} onCheckedChange={(c) => toggle(t.id, c === true)} />
            <span className="flex-1">
              {t.name} <span className="text-xs text-muted-foreground">{t.groupName}</span>
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">{formatRupees(t.rate)}</span>
          </label>
        ))}
      </div>
      <Field className="gap-1">
        <FieldLabel className="text-xs">Priority</FieldLabel>
        <Select value={priority} onValueChange={setPriority}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {PRIORITIES.map((p) => (
              <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="invNotes" className="text-xs">Clinical notes (optional)</FieldLabel>
        <Textarea id="invNotes" rows={2} maxLength={250} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </Shell>
  );
}

export function CollectDialog({ order, onClose }) {
  const [note, setNote] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title={`${order.procedureName}: sample collected / test done`}
      description={`${order.ipNo} · ${order.patientName ?? ""}. From now the test is charged to the admission.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Confirm"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          await unwrapAction(collectInvestigationAction(order.id, { sampleNote: note }));
          notifySaved({ entity: "sample", name: order.procedureName, isEdit: false });
        }, "Couldn't save");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="invSample" className="text-xs">Sample or remark (optional)</FieldLabel>
        <Input id="invSample" maxLength={150} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. venous blood, left arm" />
      </Field>
    </Shell>
  );
}

export function ResultDialog({ order, onClose }) {
  const [text, setText] = useState(order.resultText ?? "");
  const [flag, setFlag] = useState(order.resultFlag ?? "NORMAL");
  const { error, setError, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title={`${order.procedureName}: result`}
      description={`${order.ipNo} · ${order.patientName ?? ""}. It can be changed until the report is approved.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Save result"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return setError("Enter the result.");
        submit(async () => {
          await unwrapAction(enterResultAction(order.id, { resultText: text, flag }));
          notifySaved({ entity: "result", name: order.procedureName, isEdit: Boolean(order.resultText) });
        }, "Couldn't save the result");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="invResult" className="text-xs">Result / findings</FieldLabel>
        <Textarea id="invResult" rows={6} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      </Field>
      <Field className="gap-1">
        <FieldLabel className="text-xs">Interpretation</FieldLabel>
        <Select value={flag} onValueChange={setFlag}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {FLAGS.map((f) => (
              <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </Shell>
  );
}

export function ReviewDialog({ order, onClose }) {
  const [note, setNote] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title={`${order.procedureName}: doctor's review`}
      description={`${order.ipNo} · ${order.patientName ?? ""}. Confirms that the doctor has seen the approved report.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Mark reviewed"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          await unwrapAction(reviewInvestigationAction(order.id, { note }));
          notifySaved({ entity: "review", name: order.procedureName, isEdit: false });
        }, "Couldn't save the review");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="invReview" className="text-xs">Note (optional)</FieldLabel>
        <Input id="invReview" maxLength={250} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Shell>
  );
}
