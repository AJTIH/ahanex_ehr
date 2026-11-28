"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Archive, ArchiveRestore, Ban, CheckCircle2, Eye, FilePen, GitBranch, History, ListChecks, Play, Plus, Rocket, Save, Trash2, Users } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import {
  checkWorkflowDraftAction, discardWorkflowDraftAction, newWorkflowDraftAction, publishWorkflowVersionAction,
  saveWorkflowDraftAction, setWorkflowActiveAction, updateWorkflowDetailsAction,
} from "@/features/approval/actions/workflow-actions";
import { APPROVER_SOURCES } from "@/features/approval/constants/approver-sources";
import { COMPLETION_RULES } from "@/features/approval/constants/completion-rules";
import { saveDraftSchema, updateDetailsSchema } from "@/features/approval/validation/workflow-validation";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { cn } from "cn";
import { DepartmentChecklist, takenDepartments } from "./department-checklist";
import { WorkflowInfoDialog } from "./workflow-create-form";
import { ConditionEditor, NotActive, StageEditor, emptyStage, nextCode, stagesFromVersion, stagesToPayload } from "./workflow-manage-editors";

const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "");
const STATUS_TEXT = { DRAFT: "Draft", PUBLISHED: "Published", RETIRED: "Retired" };
const firstIssue = (error) => error.issues[0]?.message ?? "Check the fields.";

function ReadOnlyField({ label, value, help }) {
  return (
    <Field className="gap-1">
      <FieldLabel className="text-xs">{label}</FieldLabel>
      <Input value={value} disabled readOnly />
      <FieldDescription className="text-xs">{help}</FieldDescription>
    </Field>
  );
}

function DetailsCard({ workflow, options, canEdit }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const startDepartments = workflow.departments.map((d) => d.id);
  const [name, setName] = useState(workflow.name);
  const [description, setDescription] = useState(workflow.description ?? "");
  const [departmentIds, setDepartmentIds] = useState(startDepartments);
  const taken = useMemo(() => takenDepartments(options.coverage, workflow.documentType, workflow.id), [options.coverage, workflow.documentType, workflow.id]);
  const orgDepartments = options.departments.filter((d) => d.organizationId === workflow.organizationId);
  const isDept = workflow.scope === "DEPARTMENT";
  const dirty = name !== workflow.name || description !== (workflow.description ?? "") || (isDept && [...departmentIds].sort().join() !== [...startDepartments].sort().join());

  function save() {
    const parsed = updateDetailsSchema.safeParse({ name, description, departmentIds: isDept ? departmentIds : [] });
    if (!parsed.success) return notifyError("Couldn't save", firstIssue(parsed.error));
    if (isDept && parsed.data.departmentIds.length === 0) return notifyError("Couldn't save", "Choose at least one department.");
    startTransition(async () => {
      try {
        await unwrapAction(updateWorkflowDetailsAction(workflow.id, parsed.data));
        notifySaved({ entity: "approval workflow", name: parsed.data.name, isEdit: true });
        router.refresh();
      } catch (error) {
        notifyError("Couldn't save the workflow", error?.message ?? "Try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader>
          <CardTitle>Workflow details</CardTitle>
          <CardDescription>The name, note and departments. The stages are edited below.</CardDescription>
          <CardAction><WorkflowInfoDialog /></CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <fieldset disabled={!canEdit} className="contents">
            <ReadOnlyField label="Code" value={workflow.code} help="The code cannot be changed." />
            <Field className="gap-1">
              <FieldLabel htmlFor="wf-name" className="text-xs after:ml-0.5 after:text-destructive after:content-['*']">Name</FieldLabel>
              <Input id="wf-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={150} autoComplete="off" />
              <FieldDescription className="text-xs">Shown in lists and in the approval history.</FieldDescription>
            </Field>
            <ReadOnlyField label="Document" value={workflow.kind.label} help="The document cannot be changed." />
            <ReadOnlyField label="Organization" value={workflow.organizationName} help="The organization cannot be changed." />
            <ReadOnlyField label="Applies to" value={isDept ? "Departments" : "Whole organization"} help="The type cannot be changed." />
            {isDept && (
              <Field className="gap-1 sm:col-span-2">
                <FieldLabel className="text-xs">Departments</FieldLabel>
                <DepartmentChecklist idPrefix="wf-dept" departments={orgDepartments} value={departmentIds} onChange={setDepartmentIds} taken={taken} disabled={!canEdit} />
                <FieldDescription className="text-xs">A department already in another active workflow for this document cannot be added.</FieldDescription>
              </Field>
            )}
            <div className="sm:col-span-2">
              <Field className="gap-1">
                <FieldLabel htmlFor="wf-note" className="text-xs">Note</FieldLabel>
                <Textarea id="wf-note" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} />
                <FieldDescription className="text-xs">Optional. Why the workflow exists, or when it applies.</FieldDescription>
              </Field>
            </div>
          </fieldset>
        </CardContent>
      </Card>
      {canEdit && (
        <div className="flex items-center gap-2">
          <Button type="button" onClick={save} disabled={pending || !dirty}>Save details</Button>
          <Button type="button" variant="outline" disabled={pending || !dirty} onClick={() => { setName(workflow.name); setDescription(workflow.description ?? ""); setDepartmentIds(startDepartments); }}>Cancel</Button>
        </div>
      )}
    </div>
  );
}

function BuilderCard({ workflow, options, canEdit, canPublish }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const initial = useMemo(() => stagesFromVersion(workflow.version), [workflow.version]);
  const [stages, setStages] = useState(initial);
  const [condition, setCondition] = useState({ mode: "all", rows: [] });
  const [dirty, setDirty] = useState(false);
  const [issues, setIssues] = useState(null);
  const [confirm, setConfirm] = useState(null); // "publish" | "discard"
  const status = workflow.version.status;
  const editable = canEdit && status === "DRAFT";
  const steps = stages.reduce((n, s) => n + s.steps.length, 0);
  const change = (next) => { setStages(next); setDirty(true); setIssues(null); };

  // Saves what is on screen. Returns true when the server accepted it.
  async function save() {
    const payload = stagesToPayload(stages);
    if (payload.error) { notifyError("Couldn't save the draft", payload.error); return false; }
    const parsed = saveDraftSchema.safeParse({ note: null, stages: payload.stages });
    if (!parsed.success) { notifyError("Couldn't save the draft", firstIssue(parsed.error)); return false; }
    try {
      await unwrapAction(saveWorkflowDraftAction(workflow.id, parsed.data));
      setDirty(false);
      return true;
    } catch (error) {
      notifyError("Couldn't save the draft", error?.message ?? "Try again.");
      return false;
    }
  }

  const onSave = () => startTransition(async () => { if (await save()) { notifySaved({ entity: "draft", name: `version ${workflow.version.versionNo}`, isEdit: true }); router.refresh(); } });

  const onCheck = () => startTransition(async () => {
    if (dirty && !(await save())) return;
    try {
      const result = await unwrapAction(checkWorkflowDraftAction(workflow.id));
      setIssues(result.issues);
    } catch (error) {
      notifyError("Couldn't check the draft", error?.message ?? "Try again.");
    }
  });

  const onPublish = () => startTransition(async () => {
    if (dirty && !(await save())) { setConfirm(null); return; }
    try {
      const result = await unwrapAction(publishWorkflowVersionAction(workflow.id));
      setConfirm(null);
      notifySaved({ entity: "version", name: `${result.versionNo} is now in force`, isEdit: true });
      router.push(`/approval-workflows/${workflow.id}`);
      router.refresh();
    } catch (error) {
      setConfirm(null);
      notifyError("Couldn't publish", error?.message ?? "Try again.");
    }
  });

  const onDiscard = () => startTransition(async () => {
    try {
      await unwrapAction(discardWorkflowDraftAction(workflow.id));
      setConfirm(null);
      notifyDeleted({ entity: "draft", name: `version ${workflow.version.versionNo}`, verb: "discarded" });
      router.push(`/approval-workflows/${workflow.id}`);
      router.refresh();
    } catch (error) {
      setConfirm(null);
      notifyError("Couldn't discard the draft", error?.message ?? "Try again.");
    }
  });

  return (
    <Card>
      <SavingOverlay show={pending} />
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Version {workflow.version.versionNo}
          <span className="text-sm font-normal text-muted-foreground">
            {STATUS_TEXT[status]} · {steps} step{steps === 1 ? "" : "s"} in {stages.length} stage{stages.length === 1 ? "" : "s"}
          </span>
        </CardTitle>
        <CardDescription>
          {editable ? "Stages run one after the other. Nothing is used by a request until the version is published." : "This version cannot be changed. To change the workflow, make a new draft from the versions list."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!editable && (
          <p role="status" className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
            <Eye aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            {status === "DRAFT" ? "You can view this draft but not change it." : "Read-only: a published or retired version never changes."}
          </p>
        )}
        <section aria-labelledby="version-condition" className="flex flex-col gap-2">
          <h3 id="version-condition" className="text-sm font-medium">When this version is used</h3>
          <NotActive />
          <ConditionEditor value={condition} onChange={setCondition} disabled={!editable} idPrefix="version-cond" emptyText="Used for every document this workflow covers. Add a test to use it only for some." />
        </section>
        <section aria-labelledby="version-stages" className="flex flex-col gap-3">
          <h3 id="version-stages" className="text-sm font-medium">Stages</h3>
          {stages.length === 0 && <p className="text-sm text-muted-foreground">No stages yet. Add the first stage.</p>}
          <ol className="flex flex-col gap-3">
            {stages.map((stage, i) => <StageEditor key={stage.key} stages={stages} index={i} options={options} disabled={!editable} onChange={change} />)}
          </ol>
          {editable && (
            <div>
              <Button type="button" variant="outline" onClick={() => change([...stages, emptyStage(nextCode(stages))])}><Plus />Add a stage</Button>
            </div>
          )}
        </section>
        {issues && issues.length === 0 && (
          <p role="status" className="flex items-center gap-2 rounded-lg border border-chart-2/40 bg-chart-2/10 px-3 py-2 text-sm">
            <CheckCircle2 aria-hidden="true" className="size-4 text-chart-2" />
            Nothing is wrong. This version can be published.
          </p>
        )}
        {issues && issues.length > 0 && (
          <ul className="flex flex-col gap-1.5" aria-label="Problems found">
            {issues.map((issue, i) => (
              <li key={i} className="flex items-start gap-2 rounded-lg border px-3 py-2 text-sm">
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-chart-5" />
                <span><span className="font-medium">Must fix</span>: {issue.message}</span>
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-2 border-t bg-card px-1 py-3">
            <Button type="button" onClick={onSave} disabled={pending || !dirty}><Save />Save draft</Button>
            <Button type="button" variant="outline" onClick={onCheck} disabled={pending}><ListChecks />Check</Button>
            {canPublish && <Button type="button" variant="secondary" onClick={() => setConfirm("publish")} disabled={pending || steps === 0}><Rocket />Publish…</Button>}
            <Button type="button" variant="ghost" onClick={() => setConfirm("discard")} disabled={pending || (workflow.versions.length < 2 && !workflow.publishedVersionNo)}><Trash2 />Discard draft</Button>
            <span role="status" className="text-xs text-muted-foreground">{dirty ? "Unsaved changes" : "Saved"}</span>
          </div>
        )}
      </CardContent>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && !pending && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "publish" ? `Publish version ${workflow.version.versionNo}?` : `Discard version ${workflow.version.versionNo}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "publish"
                ? "It becomes the version in force. Every new request uses it from now on, and it can never be edited again. Requests already running keep the version they started with."
                : "The draft and everything in it is thrown away. The version in force is not touched."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant={confirm === "publish" ? "default" : "destructive"} disabled={pending} onClick={(e) => { e.preventDefault(); if (confirm === "publish") onPublish(); else onDiscard(); }}>
              {pending ? "Working..." : confirm === "publish" ? "Publish" : "Discard"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

const SOURCE_TEXT = (r, options) => {
  const find = (list) => list?.find((o) => String(o.id) === String(r.targetId))?.name;
  if (r.source === "NAMED_DEPT") return find(options.departments) ?? "a department";
  if (r.source === "ROLE") return find(options.roles) ?? "a role";
  if (r.source === "PERSON") return find(options.people) ?? "a person";
  return APPROVER_SOURCES[r.source]?.label ?? r.source;
};

// "What would happen to a document like this?" A dry run on this page only; nothing is saved or sent.
function TryItPanel({ workflow, options }) {
  const stages = useMemo(() => stagesFromVersion(workflow.version), [workflow.version]);
  const [department, setDepartment] = useState("none");
  const [shown, setShown] = useState(false);
  const dept = options.departments.find((d) => String(d.id) === department);
  let applies = null;
  if (dept) {
    if (workflow.scope === "DEPARTMENT") applies = workflow.departments.some((d) => d.id === dept.id) ? "yes" : "no";
    else applies = dept.organizationId === workflow.organizationId ? "org" : "no";
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Try it</CardTitle>
        <CardDescription>See which stages a document would go through and who would be asked. Nothing is saved or sent.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <form onSubmit={(e) => { e.preventDefault(); setShown(true); }} className="grid items-end gap-3 sm:grid-cols-2" noValidate>
          <Field className="gap-1">
            <FieldLabel htmlFor="try-dept" className="text-xs">Employee&apos;s department</FieldLabel>
            <SearchableSelect id="try-dept" value={department} onValueChange={(v) => { setDepartment(v); setShown(false); }} options={options.departments.map((d) => ({ value: String(d.id), label: `${d.name} · ${d.organizationName}` }))} noneLabel="Not given" placeholder="Choose a department" />
            <FieldDescription className="text-xs">Needed to find the department head and to see if this workflow applies.</FieldDescription>
          </Field>
          <div><Button type="submit"><Play />Try it</Button></div>
        </form>
        {shown && (
          <div className="flex flex-col gap-3" aria-live="polite">
            {applies === "yes" && <p className="text-xs text-muted-foreground">This workflow covers that department.</p>}
            {applies === "org" && <p className="text-xs text-muted-foreground">This workflow covers that organization. If the department has its own department workflow for this document, that one is used instead.</p>}
            {applies === "no" && <p role="status" className="rounded-lg border border-chart-3/40 bg-chart-3/10 px-3 py-2 text-xs">This workflow would not be used for that department.</p>}
            {stages.length === 0 && <p className="text-sm text-muted-foreground">This version has no stages yet.</p>}
            <ol className="flex flex-col gap-3">
              {stages.map((stage, i) => (
                <li key={stage.key} className="flex flex-col gap-2">
                  <h4 className="text-xs font-semibold text-muted-foreground uppercase">Stage {i + 1}</h4>
                  {stage.steps.map((step) => (
                    <div key={step.key} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
                      <p className="text-sm font-medium">{step.name || `Stage ${i + 1}`}</p>
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Users aria-hidden="true" className="size-3.5" />{COMPLETION_RULES[step.mode]?.label}</p>
                      <ul className="flex flex-wrap gap-1.5">
                        {step.rules.map((r) => <li key={r.key} className="rounded-full border bg-muted/40 px-2 py-0.5 text-xs">{SOURCE_TEXT(r, options)}</li>)}
                      </ul>
                    </div>
                  ))}
                </li>
              ))}
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const ToolRow = ({ icon: Icon, title, text, children }) => (
  <div className="flex items-center gap-3 py-1">
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"><Icon aria-hidden="true" className="size-4" /></span>
    <div className="flex min-w-0 flex-1 flex-col"><span className="text-sm font-medium">{title}</span><span className="text-xs text-muted-foreground">{text}</span></div>
    {children}
  </div>
);

function ToolsPanel({ workflow, canEdit }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  const willActivate = !workflow.isActive;

  function run() {
    startTransition(async () => {
      try {
        await unwrapAction(setWorkflowActiveAction(workflow.id, willActivate));
        setOpen(false);
        setError(null);
        notifyDeleted({ entity: "workflow", name: workflow.name, verb: willActivate ? "activated" : "deactivated" });
        router.refresh();
      } catch (e) {
        setError(e?.message ?? "Try again.");
        notifyError(`Couldn't ${willActivate ? "activate" : "deactivate"} workflow`, e?.message ?? "Try again.");
      }
    });
  }

  return (
    <aside aria-label="workflow tools">
      <Card>
        <CardHeader>
          <CardTitle>Tools</CardTitle>
          <CardDescription>Status and usage of this workflow.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ToolRow icon={GitBranch} title={workflow.publishedVersionNo ? `Version ${workflow.publishedVersionNo} is in force` : "No version is in force yet"} text={workflow.publishedVersionNo ? "New requests use it. Requests already running keep their own version." : "Until one is published, documents are not sent to this workflow."} />
          <ToolRow icon={Users} title={`${workflow.versionCount} version${workflow.versionCount === 1 ? "" : "s"}`} text={workflow.draftVersionNo ? `Version ${workflow.draftVersionNo} is a draft.` : "No draft is open."} />
          <ToolRow icon={willActivate ? ArchiveRestore : Archive} title={willActivate ? "This workflow is inactive" : "This workflow is active"} text={willActivate ? "It cannot be chosen for new records." : "Deactivate to stop it being chosen for new records. Nothing is deleted."}>
            {canEdit && <Button type="button" size="sm" variant={willActivate ? "outline" : "destructive"} onClick={() => setOpen(true)} disabled={pending}>{willActivate ? "Activate" : "Deactivate"}</Button>}
          </ToolRow>
        </CardContent>
      </Card>
      <AlertDialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setError(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{willActivate ? "Activate" : "Deactivate"} {workflow.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {willActivate ? "The workflow can be used by new documents again. It is refused if another active workflow already holds the same organization or department for this document." : "New documents can no longer use this workflow. Requests already running keep going on the version they started with. You can activate it again later."}
            </AlertDialogDescription>
            {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant={willActivate ? "default" : "destructive"} disabled={pending} onClick={(e) => { e.preventDefault(); run(); }}>
              {pending ? "Working..." : willActivate ? "Activate" : "Deactivate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}

const VERSION_ICON = { DRAFT: FilePen, PUBLISHED: CheckCircle2, RETIRED: Ban };
const VERSION_TONE = { DRAFT: "text-chart-3", PUBLISHED: "text-chart-2", RETIRED: "text-muted-foreground" };

function VersionsPanel({ workflow, canEdit }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const hasDraft = workflow.draftVersionNo != null;

  function newDraft() {
    startTransition(async () => {
      try {
        const result = await unwrapAction(newWorkflowDraftAction(workflow.id));
        notifySaved({ entity: "draft", name: `version ${result.versionNo}`, isEdit: false });
        router.push(`/approval-workflows/${workflow.id}?version=${result.versionNo}`);
        router.refresh();
      } catch (error) {
        notifyError("Couldn't make a draft", error?.message ?? "Try again.");
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><History aria-hidden="true" className="size-4 text-muted-foreground" />Versions</CardTitle>
        <CardDescription>A request keeps the version it started under. A change is a new draft that is published to replace the old one.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="flex flex-col gap-1.5">
          {workflow.versions.map((v) => {
            const Icon = VERSION_ICON[v.status];
            const selected = v.versionNo === workflow.version.versionNo;
            return (
              <li key={v.versionNo}>
                <Link href={`/approval-workflows/${workflow.id}?version=${v.versionNo}`} aria-current={selected ? "true" : undefined}
                  className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm transition-colors motion-reduce:transition-none hover:bg-muted/50", selected && "border-primary bg-primary/5")}>
                  <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", VERSION_TONE[v.status])} />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">Version {v.versionNo} <span className="font-normal text-muted-foreground">· {STATUS_TEXT[v.status]}</span></span>
                    <span className="text-xs text-muted-foreground">
                      {v.stageCount} stage{v.stageCount === 1 ? "" : "s"}
                      {v.publishedAt ? ` · published ${when(v.publishedAt)}${v.publishedByName ? ` by ${v.publishedByName}` : ""}` : ` · created ${when(v.createdAt)}${v.createdByName ? ` by ${v.createdByName}` : ""}`}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
        {canEdit && (
          <div className="flex flex-col gap-1">
            <Button type="button" variant="outline" onClick={newDraft} disabled={pending || hasDraft}><Plus />{pending ? "Working..." : "New draft version"}</Button>
            {hasDraft && <p className="text-xs text-muted-foreground">There is already a draft. Publish it or discard it first.</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// The manage screen: details, the version builder, Try it, and (beside) Tools and Versions.
export function WorkflowManageScreen({ workflow, options, canEdit, canPublish }) {
  return (
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <DetailsCard key={`${workflow.name}-${workflow.departments.length}-${workflow.description}`} workflow={workflow} options={options} canEdit={canEdit} />
        <BuilderCard key={`${workflow.version.id}-${workflow.version.status}`} workflow={workflow} options={options} canEdit={canEdit} canPublish={canPublish} />
        <TryItPanel key={`try-${workflow.version.id}`} workflow={workflow} options={options} />
      </div>
      <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
        <ToolsPanel workflow={workflow} canEdit={canEdit} />
        <VersionsPanel workflow={workflow} canEdit={canEdit} />
      </div>
    </div>
  );
}
