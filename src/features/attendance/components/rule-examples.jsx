"use client";

import { useMemo, useState } from "react";
import { Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DEFAULT_RULE_VALUES, RULE_BOUNDS, STATUS_LABEL, STATUS_TONE_CLASS } from "@/features/attendance/constants/attendance-rule-constants";
import { buildExamples, tryOwn } from "@/features/attendance/rules/rule-examples";

// A typed number that is not a whole number in range falls back to the policy default, so the panel keeps working while someone is typing.
const BOUNDS = {
  lateGraceDayMinutes: RULE_BOUNDS.graceDay,
  lateGraceMonthMinutes: RULE_BOUNDS.graceMonth,
  earlyToleranceMinutes: RULE_BOUNDS.earlyTolerance,
  regularizeWithinDays: RULE_BOUNDS.regularizeDays,
  doubleTapMinutes: RULE_BOUNDS.doubleTap,
  windowBeforeMinutes: RULE_BOUNDS.windowBefore,
  windowAfterMinutes: RULE_BOUNDS.windowAfter,
};
export function safeRules(values) {
  const rules = { ...DEFAULT_RULE_VALUES, latePenalty: values.latePenalty || DEFAULT_RULE_VALUES.latePenalty, earlyPenalty: values.earlyPenalty || DEFAULT_RULE_VALUES.earlyPenalty, missedPunchTreatment: values.missedPunchTreatment || DEFAULT_RULE_VALUES.missedPunchTreatment };
  for (const [field, [min, max]] of Object.entries(BOUNDS)) {
    const text = String(values[field] ?? "").trim();
    const number = Number(text);
    if (text !== "" && Number.isInteger(number) && number >= min && number <= max) rules[field] = number;
  }
  if (rules.lateGraceDayMinutes > rules.lateGraceMonthMinutes) rules.lateGraceDayMinutes = rules.lateGraceMonthMinutes; // never an impossible pair
  return rules;
}

// The worked examples (09:00 to 17:00 shift) and a "Try your own" calculator for the rules given. `values` are the form's live values (or a saved
// rule's): everything is computed by the same engine the My attendance screen uses, so the sentences are exactly what an employee would get.
export function RuleExamples({ values }) {
  const rules = useMemo(() => safeRules(values), [values]);
  const examples = useMemo(() => buildExamples(rules), [rules]);
  const [own, setOwn] = useState({ startTime: "09:00", endTime: "17:00", inTime: "09:10", outTime: "17:05", graceUsedBefore: "60" });
  const outcome = useMemo(() => tryOwn({ ...own, graceUsedBefore: own.graceUsedBefore.trim() === "" ? Number.NaN : Number(own.graceUsedBefore) }, rules), [own, rules]);
  const change = (name) => (event) => setOwn((previous) => ({ ...previous, [name]: event.target.value }));

  return (
    <section aria-label="Worked examples" className="flex flex-col gap-4">
      <div>
        <h3 className="font-heading text-base font-semibold">Worked examples — 09:00 to 17:00 shift</h3>
        <p className="text-sm text-muted-foreground">They change as you change the numbers above.</p>
      </div>
      <div className="rounded-lg border">
        <Table className="min-w-[40rem]">
          <TableHeader>
            <TableRow>
              <TableHead>Case</TableHead>
              <TableHead>In</TableHead>
              <TableHead>Out</TableHead>
              <TableHead>What the employee gets</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {examples.map((example) => (
              <TableRow key={example.key} data-example={example.key}>
                <TableCell className="w-48 align-top text-sm font-medium">
                  {example.title}
                  {example.graceBefore > 0 && <span className="block text-xs font-normal text-muted-foreground">Grace used earlier this month: {example.graceBefore}</span>}
                </TableCell>
                <TableCell className="align-top tabular-nums">{example.inText}</TableCell>
                <TableCell className="align-top tabular-nums">{example.outText}</TableCell>
                <TableCell className="align-top">
                  <div className="flex flex-col items-start gap-1">
                    <Badge variant="outline" className={STATUS_TONE_CLASS[example.result.status]}>
                      {STATUS_LABEL[example.result.status]}
                    </Badge>
                    <span className="text-sm">{example.text}</span>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-col gap-3 rounded-lg border p-3">
        <h3 className="font-heading text-base font-semibold">Try your own</h3>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Field className="gap-1">
            <FieldLabel htmlFor="own-start" className="text-xs">Shift starts</FieldLabel>
            <Input id="own-start" type="time" value={own.startTime} onChange={change("startTime")} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="own-end" className="text-xs">Shift ends</FieldLabel>
            <Input id="own-end" type="time" value={own.endTime} onChange={change("endTime")} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="own-in" className="text-xs">In punch</FieldLabel>
            <Input id="own-in" type="time" value={own.inTime} onChange={change("inTime")} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="own-out" className="text-xs">Out punch</FieldLabel>
            <Input id="own-out" type="time" value={own.outTime} onChange={change("outTime")} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="own-grace" className="text-xs">Grace used earlier this month (min)</FieldLabel>
            <Input id="own-grace" inputMode="numeric" value={own.graceUsedBefore} onChange={change("graceUsedBefore")} />
          </Field>
        </div>
        <div role="status" aria-live="polite" className="text-sm">
          {outcome.error ? (
            <FieldError className="text-xs" errors={[{ message: outcome.error }]} />
          ) : (
            <div className="flex flex-col items-start gap-1">
              <Badge variant="outline" className={STATUS_TONE_CLASS[outcome.result.status]}>
                {STATUS_LABEL[outcome.result.status]}
              </Badge>
              <span>{outcome.text}</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// A row's examples in a dialog (the list's Examples button).
export function RuleExamplesDialog({ rule }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Examples of ${rule.name}`} title="Worked examples">
          <Eye />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{rule.name}</DialogTitle>
          <DialogDescription>What this rule set does to a day, worked out with its own numbers.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[70vh] overflow-y-auto pr-1">
          <RuleExamples values={rule} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
