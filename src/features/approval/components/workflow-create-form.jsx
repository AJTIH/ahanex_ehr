"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Building2, Layers, Lock, Rocket } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { createWorkflowAction } from "@/features/approval/actions/workflow-actions";
import { createWorkflowSchema } from "@/features/approval/validation/workflow-validation";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { GuideCard } from "@/components/common/guide-card";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { DepartmentChecklist, takenDepartments } from "./department-checklist";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

export function WorkflowInfoDialog() {
  return (
    <MasterInfoDialog
      title="Approval workflows"
      whatIsIt="The recipe for approving one kind of document: which stages it goes through, in what order, and who approves each one."
      whatItsFor="When a document is sent for approval, the system picks the workflow for it: the workflow of its department if there is one, otherwise the whole-organization workflow. It follows the stages and runs the document's own action once the last stage approves. A change is made as a new version, so requests already running are never disturbed."
      example={
        <pre className="font-mono text-xs">
          {`Probation confirmation
 Whole organization (Medical College)
   Stage 1  Head of department
   Stage 2  HR manager
 Departments: Nursing + ICU + Ward
   Stage 1  Nursing superintendent
   Stage 2  HR manager`}
        </pre>
      }
    />
  );
}

export function WorkflowGuide() {
  return (
    <GuideCard
      label="About adding a workflow"
      description="What to know before you add a workflow."
      topics={[
        { icon: Building2, title: "Whole organization or departments", text: "A whole-organization workflow covers every employee of one organization. A department workflow covers the departments you tick; it wins over the organization one." },
        { icon: Layers, title: "One active workflow per department", text: "For one document, a department can be in only one active workflow, and an organization can have only one active whole-organization workflow. Departments already taken are greyed out." },
        { icon: Rocket, title: "Nothing is live until published", text: "A new workflow starts with an empty draft. Add the stages on the next screen, then publish it." },
        { icon: Lock, title: "Code, document, organization and type are permanent", text: "Requests and reports point at them, so they cannot be changed later. The name, note and the department list can." },
      ]}
    />
  );
}

// The add form. options = workflowService.formOptions(); kinds = [{ code, label }].
export function WorkflowCreateForm({ options, kinds }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [documentType, setDocumentType] = useState("");
  const [scope, setScope] = useState("ORGANIZATION");
  const [organizationId, setOrganizationId] = useState("");
  const [departmentIds, setDepartmentIds] = useState([]);
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState({});

  const taken = useMemo(() => takenDepartments(options.coverage, documentType), [options.coverage, documentType]);
  const orgDepartments = options.departments.filter((d) => String(d.organizationId) === organizationId);
  const orgHolder = options.coverage.find((c) => c.documentType === documentType && c.scope === "ORGANIZATION" && String(c.organizationId) === organizationId);

  function submit(event) {
    event.preventDefault();
    const parsed = createWorkflowSchema.safeParse({
      code, name, documentType, scope, description,
      organizationId: organizationId ? Number(organizationId) : undefined,
      departmentIds: scope === "DEPARTMENT" ? departmentIds : [],
    });
    if (!parsed.success) {
      const next = {};
      for (const issue of parsed.error.issues) next[issue.path[0]] = next[issue.path[0]] ?? issue.message;
      setErrors(next);
      return;
    }
    if (scope === "ORGANIZATION" && orgHolder) {
      setErrors({ organizationId: `This organization already has an active whole-organization workflow for this document: "${orgHolder.workflowName}".` });
      return;
    }
    setErrors({});
    startTransition(async () => {
      try {
        const result = await unwrapAction(createWorkflowAction(parsed.data));
        notifySaved({ entity: "approval workflow", name: parsed.data.name, isEdit: false });
        router.push(`/approval-workflows/${result.id}`);
      } catch (error) {
        notifyError("Couldn't create the workflow", error?.message ?? "Try again.");
      }
    });
  }

  const err = (key) => (errors[key] ? [{ message: errors[key] }] : []);

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader>
          <CardTitle>Workflow details</CardTitle>
          <CardDescription>What it approves, and where. The stages come next.</CardDescription>
          <CardAction>
            <WorkflowInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="wf-code" className={`text-xs ${REQUIRED}`}>Code</FieldLabel>
            <Input id="wf-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoComplete="off" spellCheck={false} placeholder="PROBATION-NURSING" maxLength={40} className="font-mono uppercase" aria-invalid={Boolean(errors.code)} />
            <FieldDescription className="text-xs">Capital letters and digits, up to 40. Cannot be changed later.</FieldDescription>
            <FieldError className="text-xs" errors={err("code")} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="wf-name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="wf-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={150} placeholder="Probation confirmation - nursing" aria-invalid={Boolean(errors.name)} />
            <FieldDescription className="text-xs">Shown in lists and in the approval history.</FieldDescription>
            <FieldError className="text-xs" errors={err("name")} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.documentType)}>
            <FieldLabel htmlFor="wf-kind" className={`text-xs ${REQUIRED}`}>Document</FieldLabel>
            <Select value={documentType} onValueChange={(v) => { setDocumentType(v); setDepartmentIds([]); }}>
              <SelectTrigger id="wf-kind" className="w-full" aria-invalid={Boolean(errors.documentType)}>
                <SelectValue placeholder="Choose a document" />
              </SelectTrigger>
              <SelectContent>
                {kinds.map((k) => <SelectItem key={k.code} value={k.code}>{k.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <FieldDescription className="text-xs">The kind of document this approves. Cannot be changed later.</FieldDescription>
            <FieldError className="text-xs" errors={err("documentType")} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.organizationId)}>
            <FieldLabel htmlFor="wf-org" className={`text-xs ${REQUIRED}`}>Organization</FieldLabel>
            <Select value={organizationId} onValueChange={(v) => { setOrganizationId(v); setDepartmentIds([]); }}>
              <SelectTrigger id="wf-org" className="w-full" aria-invalid={Boolean(errors.organizationId)}>
                <SelectValue placeholder="Choose an organization" />
              </SelectTrigger>
              <SelectContent>
                {options.organizations.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <FieldDescription className="text-xs">The organization it belongs to. Cannot be changed later.</FieldDescription>
            <FieldError className="text-xs" errors={err("organizationId")} />
          </Field>
          <Field className="gap-2 sm:col-span-2" data-invalid={Boolean(errors.scope)}>
            <FieldLabel className={`text-xs ${REQUIRED}`}>Applies to</FieldLabel>
            <RadioGroup value={scope} onValueChange={(v) => { setScope(v); setDepartmentIds([]); }} className="grid gap-2 sm:grid-cols-2">
              <label htmlFor="wf-scope-org" className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5">
                <RadioGroupItem id="wf-scope-org" value="ORGANIZATION" className="mt-0.5" />
                <span className="flex flex-col"><span className="font-medium">Whole organization</span><span className="text-xs text-muted-foreground">Every employee of the organization, unless their department has its own workflow.</span></span>
              </label>
              <label htmlFor="wf-scope-dept" className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5">
                <RadioGroupItem id="wf-scope-dept" value="DEPARTMENT" className="mt-0.5" />
                <span className="flex flex-col"><span className="font-medium">Departments</span><span className="text-xs text-muted-foreground">Only the departments you tick. It wins over the whole-organization workflow.</span></span>
              </label>
            </RadioGroup>
            <FieldDescription className="text-xs">Cannot be changed later.</FieldDescription>
          </Field>
          {scope === "DEPARTMENT" && (
            <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.departmentIds)}>
              <FieldLabel className={`text-xs ${REQUIRED}`}>Departments</FieldLabel>
              {organizationId && documentType ? (
                <DepartmentChecklist idPrefix="wf-dept" departments={orgDepartments} value={departmentIds} onChange={setDepartmentIds} taken={taken} />
              ) : (
                <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">Choose the document and the organization first.</p>
              )}
              <FieldDescription className="text-xs">A department already in another active workflow for this document cannot be chosen again.</FieldDescription>
              <FieldError className="text-xs" errors={err("departmentIds")} />
            </Field>
          )}
          <Field className="gap-1 sm:col-span-2">
            <FieldLabel htmlFor="wf-note" className="text-xs">Note</FieldLabel>
            <Textarea id="wf-note" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} />
            <FieldDescription className="text-xs">Optional. Why the workflow exists, or when it applies.</FieldDescription>
          </Field>
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Create workflow"}</Button>
        <Button type="button" variant="outline" onClick={() => router.push("/approval-workflows")}>Cancel</Button>
      </div>
    </form>
  );
}

