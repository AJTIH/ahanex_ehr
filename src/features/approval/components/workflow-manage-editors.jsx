"use client";

import { ArrowDown, ArrowUp, Layers, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/common/searchable-select";
import { APPROVER_SOURCES } from "@/features/approval/constants/approver-sources";
import { COMPLETION_RULES } from "@/features/approval/constants/completion-rules";
import { STAGE_TYPES } from "@/features/approval/constants/stage-types";

// The step / stage editors of the manage screen. UI only for now: they edit local state; saving is wired up with the backend rebuild.

let counter = 0;
export const newKey = () => `m${(counter += 1)}`;

export const COMPLETION_HELP = {
  ANY: "The first approval completes the step; the others are released.",
  ALL: "Everyone chosen must approve.",
  COUNT: "That many approvals complete the step.",
};
const CONDITION_FIELDS = [
  { value: "ORGANIZATION", label: "Employee's organization" },
  { value: "DEPARTMENT", label: "Employee's department" },
  { value: "EMPLOYMENT_CATEGORY", label: "Employment category" },
];
const OPERATORS = [
  { value: "equals", label: "is" },
  { value: "not_equals", label: "is not" },
  { value: "in", label: "is one of" },
];
const ESCALATIONS = [
  { value: "REMIND", label: "Remind the approver" },
  { value: "ESCALATE_TO_MANAGER", label: "Also ask the approver's manager" },
  { value: "ESCALATE_TO_ROLE", label: "Also ask everyone with a role" },
];
const FALLBACKS = [
  { value: "none", label: "No fallback" },
  { value: "block", label: "Stop the request" },
  { value: "ROLE", label: "Try everyone with a role" },
];

export const emptyCondition = () => ({ mode: "all", rows: [] });
export const emptyRule = () => ({ key: newKey(), source: "DEPT_HEAD", targetId: "", required: true, fallback: "none" });
export const emptyStep = (code) => ({
  key: newKey(), code, name: "", type: "APPROVAL", mode: "ANY", quorum: "", timeoutHours: "", event: "", mandatory: true, self: false,
  rules: [emptyRule()], condition: emptyCondition(), escalations: [],
});
export const emptyStage = (code) => ({ key: newKey(), steps: [emptyStep(code)] });
export const nextCode = (stages) => `S${stages.reduce((n, s) => n + s.steps.length, 0) + 1}`;

// A stored version (workflowService.get().version) -> editing state: each stored stage becomes a stage with one step.
export function stagesFromVersion(version) {
  return version.stages.map((s, i) => ({
    key: newKey(),
    steps: [{
      ...emptyStep(`S${i + 1}`),
      name: s.name,
      type: s.stageType,
      mode: s.completionRule,
      mandatory: !s.skipIfNoApprover,
      quorum: s.requiredCount == null ? "" : String(s.requiredCount),
      timeoutHours: s.dueDays == null ? "" : String(s.dueDays * 24),
      rules: s.approvers.map((a) => ({ ...emptyRule(), source: a.source, targetId: String(a.departmentId ?? a.roleId ?? a.userId ?? "") })),
    }],
  }));
}

// Editing state -> what saveWorkflowDraftAction takes. Only what the engine runs is sent: one step per stage, its name, kind, completion rule,
// time limit and approvers. Everything else on the screen is design only. Returns { stages } or { error }.
export function stagesToPayload(stages) {
  const asId = (v) => (v === "" || v == null ? null : Number(v));
  for (const [i, stage] of stages.entries()) {
    if (stage.steps.length > 1) return { error: `Stage ${i + 1} has steps that run at the same time. That is not active yet: use one step per stage.` };
  }
  return {
    stages: stages.map((stage, i) => {
      const step = stage.steps[0];
      const hours = String(step.timeoutHours).trim();
      return {
        name: step.name,
        stageType: step.type,
        completionRule: step.mode,
        requiredCount: step.mode === "COUNT" ? asId(step.quorum) : null,
        dueDays: hours === "" ? null : Math.max(1, Math.ceil(Number(hours) / 24)),
        skipIfNoApprover: step.mandatory === false && i < stages.length - 1, // an unticked "Mandatory step" skips the step when nobody can act; the last stage is always mandatory
        approvers: step.rules.map((r) => ({
          source: r.source,
          departmentId: r.source === "NAMED_DEPT" ? asId(r.targetId) : null,
          roleId: r.source === "ROLE" ? asId(r.targetId) : null,
          userId: r.source === "PERSON" ? asId(r.targetId) : null,
        })),
      };
    }),
  };
}

export const NotActive = ({ children = "Not active yet: this is the planned design and is not saved or enforced." }) => (
  <p className="rounded-md bg-muted/60 px-2 py-1 text-xs text-muted-foreground">{children}</p>
);

function F({ id, label, help, children }) {
  return (
    <Field className="gap-1">
      <FieldLabel htmlFor={id} className="text-xs">{label}</FieldLabel>
      {children}
      {help && <FieldDescription className="text-xs">{help}</FieldDescription>}
    </Field>
  );
}

function Pick({ id, value, onChange, items, disabled, label, size, className = "w-full" }) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label} size={size} className={className}><SelectValue /></SelectTrigger>
      <SelectContent>
        {items.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// A part of a step that is usually left alone, folded away until opened.
function Section({ title, summary, children, open = false }) {
  return (
    <details open={open} className="group rounded-lg border">
      <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-medium">
        <span>{title}</span>
        <span className="text-xs font-normal text-muted-foreground">{summary}</span>
      </summary>
      <div className="border-t p-3">{children}</div>
    </details>
  );
}

export function ConditionEditor({ value, onChange, disabled, idPrefix, emptyText }) {
  const setRows = (rows) => onChange({ ...value, rows });
  const update = (key, patch) => setRows(value.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-2">
      {value.rows.length === 0 && <p className="text-xs text-muted-foreground">{emptyText}</p>}
      {value.rows.length > 1 && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Applies when</span>
          <Pick value={value.mode} onChange={(mode) => onChange({ ...value, mode })} disabled={disabled} label="How the tests combine" size="sm" className="w-40"
            items={[{ value: "all", label: "all of these hold" }, { value: "any", label: "any of these holds" }]} />
        </div>
      )}
      {value.rows.map((row, i) => (
        <div key={row.key} className="grid items-start gap-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto]">
          <Pick id={`${idPrefix}-f-${i}`} value={row.field} onChange={(field) => update(row.key, { field })} disabled={disabled} label={`Test ${i + 1}: what to look at`} items={CONDITION_FIELDS} />
          <Pick value={row.operator} onChange={(operator) => update(row.key, { operator })} disabled={disabled} label={`Test ${i + 1}: comparison`} items={OPERATORS} />
          <Input aria-label={`Test ${i + 1}: value`} value={row.value} placeholder={row.operator === "in" ? "A, B, ..." : "Value"} maxLength={200} autoComplete="off" disabled={disabled} onChange={(e) => update(row.key, { value: e.target.value })} />
          {!disabled && (
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove test ${i + 1}`} onClick={() => setRows(value.rows.filter((r) => r.key !== row.key))}><Trash2 /></Button>
          )}
        </div>
      ))}
      {!disabled && (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => setRows([...value.rows, { key: newKey(), field: "DEPARTMENT", operator: "equals", value: "" }])}>
            <Plus />Add a test
          </Button>
        </div>
      )}
    </div>
  );
}

const TARGET_OF = { NAMED_DEPT: "departments", ROLE: "roles", PERSON: "people" };
const PLACEHOLDER = { NAMED_DEPT: "Choose a department", ROLE: "Choose a role", PERSON: "Choose a person" };
const asOptions = (list = []) => list.map((o) => ({ value: String(o.id), label: o.name }));

function ApproversEditor({ rules, onChange, options, disabled, idPrefix }) {
  const update = (key, patch) => onChange(rules.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {rules.map((rule, i) => (
          <li key={rule.key} className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-2">
            <div className="grid items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
              <Pick value={rule.source} onChange={(source) => update(rule.key, { source, targetId: "" })} disabled={disabled} label={`Approver ${i + 1}: where they come from`}
                items={Object.values(APPROVER_SOURCES).map((s) => ({ value: s.code, label: s.label }))} />
              {TARGET_OF[rule.source] ? (
                <SearchableSelect id={`${idPrefix}-t-${i}`} aria-label={`Approver ${i + 1}: who`} value={rule.targetId} onValueChange={(targetId) => update(rule.key, { targetId })} options={asOptions(options[TARGET_OF[rule.source]])} placeholder={PLACEHOLDER[rule.source]} disabled={disabled} />
              ) : <span aria-hidden="true" />}
              {!disabled && <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove approver ${i + 1}`} onClick={() => onChange(rules.filter((r) => r.key !== rule.key))}><Trash2 /></Button>}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <div className="flex items-center gap-2">
                <Checkbox id={`${idPrefix}-req-${i}`} checked={rule.required} onCheckedChange={(c) => update(rule.key, { required: c === true })} disabled={disabled} />
                <FieldLabel htmlFor={`${idPrefix}-req-${i}`} className="text-xs font-normal">Required (not active yet)</FieldLabel>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">If nobody is found (not active yet):</span>
                <Pick value={rule.fallback} onChange={(fallback) => update(rule.key, { fallback })} disabled={disabled} label={`Approver ${i + 1}: if nobody is found`} size="sm" className="w-56" items={FALLBACKS} />
              </div>
            </div>
          </li>
        ))}
      </ul>
      {rules.length === 0 && <p className="text-xs text-destructive">Add at least one approver before this version can be published.</p>}
      {!disabled && (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => onChange([...rules, emptyRule()])}><Plus />Add an approver</Button>
        </div>
      )}
    </div>
  );
}

function EscalationsEditor({ escalations, onChange, options, disabled, idPrefix }) {
  const update = (key, patch) => onChange(escalations.map((e) => (e.key === key ? { ...e, ...patch } : e)));
  return (
    <div className="flex flex-col gap-2">
      {escalations.length === 0 && <p className="text-xs text-muted-foreground">No reminders. The step waits until someone decides.</p>}
      {escalations.map((e, i) => (
        <div key={e.key} className="grid items-center gap-2 sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <div className="flex items-center gap-1">
            <Input aria-label={`Reminder ${i + 1}: hours after the step starts`} value={e.afterHours} inputMode="decimal" maxLength={7} autoComplete="off" disabled={disabled} onChange={(ev) => update(e.key, { afterHours: ev.target.value })} />
            <span className="text-xs text-muted-foreground">hours</span>
          </div>
          <Pick id={`${idPrefix}-esc-${i}`} value={e.action} onChange={(action) => update(e.key, { action, targetId: "" })} disabled={disabled} label={`Reminder ${i + 1}: what happens`} items={ESCALATIONS} />
          {e.action === "ESCALATE_TO_ROLE" ? (
            <SearchableSelect id={`${idPrefix}-esc-role-${i}`} aria-label={`Reminder ${i + 1}: role`} value={e.targetId} onValueChange={(targetId) => update(e.key, { targetId })} options={asOptions(options.roles)} placeholder="Choose a role" disabled={disabled} />
          ) : <span aria-hidden="true" />}
          {!disabled && <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove reminder ${i + 1}`} onClick={() => onChange(escalations.filter((o) => o.key !== e.key))}><Trash2 /></Button>}
        </div>
      ))}
      {!disabled && (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => onChange([...escalations, { key: newKey(), afterHours: "24", action: "REMIND", targetId: "" }])}><Plus />Add a reminder</Button>
        </div>
      )}
    </div>
  );
}

function StepEditor({ step, label, idPrefix, options, disabled, isLast = false, onChange, onRemove }) {
  const p = idPrefix;
  const conditioned = step.condition.rows.length > 0;
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-3" role="group" aria-label={label}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium">{step.name.trim() || label}</p>
        {!disabled && <Button type="button" size="sm" variant="ghost" onClick={onRemove}><Trash2 />Remove step</Button>}
      </div>
      <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <F id={`${p}-name`} label="Step name" help="Shown to approvers and in the history.">
            <Input id={`${p}-name`} value={step.name} maxLength={100} autoComplete="off" placeholder="Head of department" disabled={disabled} onChange={(e) => onChange({ name: e.target.value })} />
          </F>
        </div>
        <F id={`${p}-code`} label="Step code" help="Letters and digits. Unique in the workflow.">
          <Input id={`${p}-code`} value={step.code} maxLength={40} autoComplete="off" spellCheck={false} className="font-mono uppercase" disabled={disabled} onChange={(e) => onChange({ code: e.target.value.toUpperCase() })} />
        </F>
        <F id={`${p}-type`} label="Kind of step">
          <Pick id={`${p}-type`} value={step.type} onChange={(type) => onChange({ type })} disabled={disabled} items={Object.values(STAGE_TYPES).map((t) => ({ value: t.code, label: t.label }))} />
        </F>
        <F id={`${p}-mode`} label="How many must approve" help={COMPLETION_HELP[step.mode]}>
          <Pick id={`${p}-mode`} value={step.mode} onChange={(mode) => onChange({ mode })} disabled={disabled} items={Object.values(COMPLETION_RULES).map((r) => ({ value: r.code, label: r.label }))} />
        </F>
        {step.mode === "COUNT" && (
          <F id={`${p}-quorum`} label="Approvals needed" help="1 to 50.">
            <Input id={`${p}-quorum`} value={step.quorum} inputMode="numeric" maxLength={2} autoComplete="off" disabled={disabled} onChange={(e) => onChange({ quorum: e.target.value })} />
          </F>
        )}
        <F id={`${p}-timeout`} label="Time limit (hours)" help="Optional. Saved in whole days (rounded up).">
          <Input id={`${p}-timeout`} value={step.timeoutHours} inputMode="decimal" maxLength={7} autoComplete="off" placeholder="No limit" disabled={disabled} onChange={(e) => onChange({ timeoutHours: e.target.value })} />
        </F>
        <F id={`${p}-event`} label="Event on approval" help="Not active yet. Optional. A name the document's own code acts on, such as SEND_TO_PAYROLL.">
          <Input id={`${p}-event`} value={step.event} maxLength={40} autoComplete="off" spellCheck={false} className="font-mono uppercase" disabled={disabled} onChange={(e) => onChange({ event: e.target.value.toUpperCase() })} />
        </F>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <div className="flex items-center gap-2">
          <Checkbox id={`${p}-mandatory`} checked={step.mandatory || isLast} onCheckedChange={(c) => onChange({ mandatory: c === true })} disabled={disabled || isLast} />
          <FieldLabel htmlFor={`${p}-mandatory`} className="text-xs font-normal">
            Mandatory step. Untick to skip this step when nobody can act on it (for example the person applying is the head of the department). The last step is always mandatory.
          </FieldLabel>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox id={`${p}-self`} checked={step.self} onCheckedChange={(c) => onChange({ self: c === true })} disabled={disabled} />
          <FieldLabel htmlFor={`${p}-self`} className="text-xs font-normal">The person who sent the document may approve this step (not active yet)</FieldLabel>
        </div>
      </div>
      <Section title="Who approves" summary={step.rules.length === 0 ? "nobody yet" : `${step.rules.length} approver${step.rules.length === 1 ? "" : "s"}`} open>
        <ApproversEditor rules={step.rules} onChange={(rules) => onChange({ rules })} options={options} disabled={disabled} idPrefix={p} />
      </Section>
      <Section title="Applies only when" summary={conditioned ? "has conditions" : "always"} open={conditioned}>
        <NotActive />
        <ConditionEditor value={step.condition} onChange={(condition) => onChange({ condition })} disabled={disabled} idPrefix={`${p}-cond`} emptyText="The step always applies. Add a test to skip it for some employees, for example one department." />
      </Section>
      <Section title="Reminders and escalation" summary={step.escalations.length === 0 ? "none" : `${step.escalations.length} set`} open={step.escalations.length > 0}>
        <NotActive />
        <EscalationsEditor escalations={step.escalations} onChange={(escalations) => onChange({ escalations })} options={options} disabled={disabled} idPrefix={p} />
      </Section>
    </div>
  );
}

// One stage: the steps inside it run side by side; the stage is done when all of them are. Stages run in order.
export function StageEditor({ stages, index, options, disabled, onChange }) {
  const stage = stages[index];
  const setStage = (patch) => onChange(stages.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const move = (by) => {
    const next = [...stages];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange(next);
  };
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-muted/20 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden="true" className="flex size-6 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary tabular-nums">{index + 1}</span>
          Stage {index + 1}
          {stage.steps.length > 1 && (
            <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground"><Layers aria-hidden="true" className="size-3.5" />{stage.steps.length} steps at the same time</span>
          )}
        </h3>
        {!disabled && (
          <div className="flex items-center gap-1">
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move stage ${index + 1} up`} disabled={index === 0} onClick={() => move(-1)}><ArrowUp /></Button>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move stage ${index + 1} down`} disabled={index === stages.length - 1} onClick={() => move(1)}><ArrowDown /></Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange(stages.filter((_, i) => i !== index))}><Trash2 />Remove stage</Button>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-3">
        {stage.steps.map((step, j) => (
          <StepEditor
            key={step.key}
            step={step}
            label={`Stage ${index + 1}, step ${j + 1}`}
            idPrefix={`s${index}-${j}`}
            options={options}
            disabled={disabled}
            isLast={index === stages.length - 1}
            onChange={(patch) => setStage({ steps: stage.steps.map((s) => (s.key === step.key ? { ...s, ...patch } : s)) })}
            onRemove={() => {
              const steps = stage.steps.filter((s) => s.key !== step.key);
              if (steps.length === 0) onChange(stages.filter((_, i) => i !== index));
              else setStage({ steps });
            }}
          />
        ))}
      </div>
      {!disabled && (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => setStage({ steps: [...stage.steps, emptyStep(nextCode(stages))] })}><Plus />Add a step that runs at the same time (not active yet)</Button>
        </div>
      )}
    </li>
  );
}
