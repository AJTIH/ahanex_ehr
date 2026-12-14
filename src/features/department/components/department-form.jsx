"use client";

import { useMemo, useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Network } from "lucide-react";
import { createDepartmentSchema, updateDepartmentSchema } from "@/features/department/validations/department-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createDepartmentAction, updateDepartmentAction } from "../actions/department-actions";
import { DepartmentInfoDialog } from "./department-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const NONE = "none";

// Every department below `id`, so the parent list never offers a loop (the server checks it too).
function descendantsOf(id, departments) {
  const found = new Set();
  const queue = [Number(id)];
  while (queue.length) {
    const current = queue.pop();
    for (const d of departments) {
      if (d.parentId === current && !found.has(d.id)) {
        found.add(d.id);
        queue.push(d.id);
      }
    }
  }
  return found;
}

// department: the existing one when editing. options: { organizations, departments, headCandidates } from
// departmentService.formOptions(). readOnly: the user may see but not change it.
export function DepartmentForm({ department, options, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(department);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    setValue,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateDepartmentSchema : createDepartmentSchema),
    defaultValues: {
      organizationId: department ? String(department.organization_id) : (options.organizations.length === 1 ? String(options.organizations[0].id) : ""),
      name: department?.name ?? "",
      description: department?.description ?? "",
      costCentre: department?.cost_centre ?? "",
      isStore: department ? Boolean(Number(department.is_store)) : false,
      isPharmacy: department ? Boolean(Number(department.is_pharmacy)) : false,
      parentDepartmentId: department?.parent_department_id == null ? null : Number(department.parent_department_id),
      headUserId: department?.head_user_id == null ? null : Number(department.head_user_id),
      isActive: department ? Boolean(Number(department.is_active)) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });
  const organizationId = useWatch({ control, name: "organizationId" });
  const isPharmacy = useWatch({ control, name: "isPharmacy" });

  const excluded = useMemo(
    () => (isEdit ? new Set([Number(department.id), ...descendantsOf(department.id, options.departments)]) : new Set()),
    [isEdit, department, options.departments],
  );
  const parentChoices = options.departments.filter((d) => d.organizationId === Number(organizationId) && !excluded.has(d.id));
  const headChoices = options.headCandidates;
  const canChooseHead = !readOnly && headChoices.length > 0;

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const shared = {
          name: data.name,
          description: data.description ?? "",
          costCentre: data.costCentre ?? "",
          isStore: Boolean(data.isStore) || Boolean(data.isPharmacy),
          isPharmacy: Boolean(data.isPharmacy),
          parentDepartmentId: data.parentDepartmentId ?? null,
          headUserId: data.headUserId ?? null,
        };
        if (isEdit) await unwrapAction(updateDepartmentAction(department.id, { ...shared, isActive: data.isActive }));
        else await unwrapAction(createDepartmentAction({ ...shared, organizationId: Number(data.organizationId) }));
        notifySaved({ entity: "department", name: data.name, isEdit });
        router.push("/departments");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save department", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <Network className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? department.name : "New department")}</CardTitle>
              <CardDescription>
                {isEdit ? `${department.organization_name} · ${department.code}` : "Choose the organization it belongs to, then name it."}
              </CardDescription>
            </div>
          </div>
          <CardAction>
            <DepartmentInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Controller
            control={control}
            name="organizationId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.organizationId)}>
                <FieldLabel htmlFor="organizationId" className={isEdit ? "text-xs" : `text-xs ${REQUIRED}`}>Organization</FieldLabel>
                {isEdit ? (
                  <Input id="organizationId" value={department.organization_name} disabled readOnly />
                ) : (
                  <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                    <SelectTrigger id="organizationId" className="w-full" aria-invalid={Boolean(errors.organizationId)}>
                      <SelectValue placeholder="Choose organization" />
                    </SelectTrigger>
                    <SelectContent>
                      {options.organizations.map((o) => (
                        <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <FieldError className="text-xs" errors={[errors.organizationId]} />
              </Field>
            )}
          />
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
            <Input id="code" value={department?.code ?? ""} placeholder="Generated when saved" disabled readOnly />
            {!isEdit && <FieldDescription className="text-xs">Generated automatically (DEP0001, DEP0002 ...). It cannot be changed.</FieldDescription>}
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Human Resources" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="parentDepartmentId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.parentDepartmentId)}>
                <FieldLabel htmlFor="parentDepartmentId" className="text-xs">Parent department</FieldLabel>
                <Select
                  value={field.value == null ? NONE : String(field.value)}
                  onValueChange={(v) => field.onChange(v === NONE ? null : Number(v))}
                  disabled={readOnly || (!isEdit && !organizationId)}
                >
                  <SelectTrigger id="parentDepartmentId" className="w-full">
                    <SelectValue placeholder="None (top level)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>None (top level)</SelectItem>
                    {parentChoices.map((d) => (
                      <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.parentDepartmentId]} />
              </Field>
            )}
          />
          <Controller
            control={control}
            name="headUserId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.headUserId)}>
                <FieldLabel htmlFor="headUserId" className="text-xs">Head of department</FieldLabel>
                <Select
                  value={field.value == null ? NONE : String(field.value)}
                  onValueChange={(v) => field.onChange(v === NONE ? null : Number(v))}
                  disabled={!canChooseHead}
                >
                  <SelectTrigger id="headUserId" className="w-full">
                    <SelectValue placeholder="Not set" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not set</SelectItem>
                    {headChoices.map((u) => (
                      <SelectItem key={u.id} value={String(u.id)}>{u.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!readOnly && headChoices.length === 0 && (
                  <FieldDescription className="text-xs">Choosing a head needs the right to view users.</FieldDescription>
                )}
                <FieldError className="text-xs" errors={[errors.headUserId]} />
              </Field>
            )}
          />
          <Field className="gap-1" data-invalid={Boolean(errors.costCentre)}>
            <FieldLabel htmlFor="costCentre" className="text-xs">Cost centre</FieldLabel>
            <Input id="costCentre" {...register("costCentre")} disabled={readOnly} placeholder="Optional" aria-invalid={Boolean(errors.costCentre)} />
            <FieldError className="text-xs" errors={[errors.costCentre]} />
          </Field>
          <Controller
            control={control}
            name="isStore"
            render={({ field }) => (
              <Field className="gap-1 self-end" data-disabled={readOnly}>
                <Field orientation="horizontal" data-disabled={readOnly || isPharmacy}>
                  <Checkbox id="isStore" checked={Boolean(field.value) || Boolean(isPharmacy)} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly || Boolean(isPharmacy)} />
                  <FieldLabel htmlFor="isStore" className="text-xs font-normal">Store</FieldLabel>
                </Field>
                <FieldDescription className="text-xs">Holds its own stock. A pharmacy is always a store.</FieldDescription>
              </Field>
            )}
          />
          <Controller
            control={control}
            name="isPharmacy"
            render={({ field }) => (
              <Field className="gap-1 self-end" data-disabled={readOnly}>
                <Field orientation="horizontal" data-disabled={readOnly}>
                  <Checkbox
                    id="isPharmacy"
                    checked={Boolean(field.value)}
                    onCheckedChange={(checked) => {
                      field.onChange(checked === true);
                      if (checked === true) setValue("isStore", true, { shouldDirty: true });
                    }}
                    disabled={readOnly}
                  />
                  <FieldLabel htmlFor="isPharmacy" className="text-xs font-normal">Pharmacy</FieldLabel>
                </Field>
                <FieldDescription className="text-xs">Dispenses medicines. Ticking it also makes the department a store.</FieldDescription>
                <FieldError className="text-xs" errors={[errors.isPharmacy]} />
              </Field>
            )}
          />
          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2" data-disabled={readOnly}>
                  <Checkbox
                    id="isActive"
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                    disabled={readOnly}
                  />
                  <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active</FieldLabel>
                </Field>
              )}
            />
          )}
          <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.description)}>
            <FieldLabel htmlFor="description" className="text-xs">Description</FieldLabel>
            <Input id="description" {...register("description")} disabled={readOnly} placeholder="What this department does (optional)" aria-invalid={Boolean(errors.description)} />
            <FieldError className="text-xs" errors={[errors.description]} />
          </Field>
        </CardContent>
      </Card>

      {submitError && (
        <p role="alert" className="text-sm text-destructive">
          {submitError}
        </p>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
        {!readOnly && (
          <Button type="submit" disabled={pending || !online}>
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create department"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
