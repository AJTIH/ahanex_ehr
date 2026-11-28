"use client";

import { useState, useTransition } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp } from "lucide-react";
import { docCategoryFormSchema } from "@/features/doc-category/validations/doc-category-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createDocCategoryAction, moveDocCategoryAction, updateDocCategoryAction } from "../actions/doc-category-actions";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// One dialog for adding and editing a category at any level.
// target: { mode: "add", levelName, parentId, parentName } or { mode: "edit", levelName, category }.
// The parent renders it with a `key`, so each opening starts with a fresh form.
export function DocCategoryDialog({ target, onClose }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = target.mode === "edit";
  const category = isEdit ? target.category : null;
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(docCategoryFormSchema),
    defaultValues: { name: category?.name ?? "", isActive: category ? category.isActive : true },
  });

  function fail(error) {
    const message = error?.message ?? "Something went wrong. Try again.";
    setSubmitError(message);
    notifyError(`Couldn't save ${target.levelName}`, message);
  }

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateDocCategoryAction(category.id, { name: data.name, isActive: data.isActive }));
        else await unwrapAction(createDocCategoryAction({ parentId: target.parentId ?? null, name: data.name }));
        notifySaved({ entity: target.levelName, name: data.name, isEdit });
        router.refresh();
        onClose();
      } catch (error) {
        fail(error);
      }
    });
  }

  function move(direction) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(moveDocCategoryAction(category.id, { direction }));
        router.refresh();
      } catch (error) {
        fail(error);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <SavingOverlay show={pending} />
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{isEdit ? `Edit ${target.levelName}` : `Add ${target.levelName}`}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? "Change the name, its place in the list, or deactivate it. A category is never deleted."
                : target.parentName
                  ? `It will be added under "${target.parentName}".`
                  : "It gets the next category number when you save."}
            </DialogDescription>
          </DialogHeader>

          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="category-name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="category-name" {...register("name")} autoFocus aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>

          {isEdit && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Controller
                control={control}
                name="isActive"
                render={({ field }) => (
                  <Field orientation="horizontal" className="w-auto">
                    <Checkbox id="category-active" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} />
                    <FieldLabel htmlFor="category-active" className="text-xs font-normal">Active</FieldLabel>
                  </Field>
                )}
              />
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" size="sm" onClick={() => move("up")} disabled={pending || !online}>
                  <ArrowUp />
                  Move up
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => move("down")} disabled={pending || !online}>
                  <ArrowDown />
                  Move down
                </Button>
              </div>
            </div>
          )}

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

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !online}>
              {pending ? "Saving..." : isEdit ? "Save changes" : `Add ${target.levelName}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
