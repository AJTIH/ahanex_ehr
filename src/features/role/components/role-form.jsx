"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { createRoleSchema, updateRoleSchema } from "@/features/role/validations/role-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createRoleAction, updateRoleAction } from "../actions/role-actions";
import { PermissionMatrix } from "./permission-matrix";
import { RoleInfoDialog } from "./role-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// role: existing role (with permissionIds) when editing. permissions: the full catalogue.
// readOnly: viewer without ROLE.EDIT. locked: SUPER_ADMIN — only the description is editable.
export function RoleForm({ role, permissions, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(role);
  const locked = isEdit && role.code === "SUPER_ADMIN";
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateRoleSchema : createRoleSchema),
    defaultValues: {
      code: role?.code ?? "",
      name: role?.name ?? "",
      description: role?.description ?? "",
      isActive: role ? Boolean(Number(role.is_active)) : true,
      permissionIds: role?.permissionIds ?? [],
    },
  });

  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) {
          await unwrapAction(
            updateRoleAction(role.id, {
              name: data.name,
              description: data.description ?? "",
              isActive: data.isActive,
              permissionIds: data.permissionIds,
            }),
          );
        } else {
          await unwrapAction(
            createRoleAction({
              code: data.code,
              name: data.name,
              description: data.description ?? "",
              permissionIds: data.permissionIds,
            }),
          );
        }
        notifySaved({ entity: "role", name: data.name, isEdit });
        router.push("/roles");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save role", message);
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
                <ShieldCheck className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? role.name : "New role")}</CardTitle>
              <CardDescription>{isEdit ? `Role code ${role.code}` : "Name and describe the role."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <RoleInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
          <Field className="gap-1.5" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className={isEdit ? "" : REQUIRED}>Code</FieldLabel>
            <Input id="code" {...register("code")} disabled={isEdit} placeholder="PRODUCTION_SUPERVISOR" aria-invalid={Boolean(errors.code)} />
            <FieldError className="text-xs" errors={[errors.code]} />
          </Field>
          <Field className="gap-1.5" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={REQUIRED}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Production Supervisor" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2" data-disabled={readOnly || locked}>
                  <Checkbox
                    id="isActive"
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                    disabled={readOnly || locked}
                  />
                  <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active</FieldLabel>
                </Field>
              )}
            />
          )}
          <Field className="gap-1.5 sm:col-span-2" data-invalid={Boolean(errors.description)}>
            <FieldLabel htmlFor="description">Description</FieldLabel>
            <Input id="description" {...register("description")} disabled={readOnly} placeholder="Optional" aria-invalid={Boolean(errors.description)} />
            <FieldError className="text-xs" errors={[errors.description]} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Permissions</CardTitle>
          <CardDescription>
            Expand a module to set Access, View, Add, Edit and Run rights for each of its menus.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {locked && (
            <p className="text-sm text-muted-foreground">
              The Super Administrator role always holds every permission and cannot be changed.
            </p>
          )}
          <Controller
            control={control}
            name="permissionIds"
            render={({ field }) => (
              <PermissionMatrix
                permissions={permissions}
                value={field.value}
                onChange={field.onChange}
                disabled={readOnly || locked}
              />
            )}
          />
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create role"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
