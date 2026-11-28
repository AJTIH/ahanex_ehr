"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { DoorOpen } from "lucide-react";
import { createRoomSchema, updateRoomSchema } from "@/features/room/validations/room-validation";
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
import { createRoomAction, updateRoomAction } from "../actions/room-actions";
import { RoomInfoDialog } from "./room-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// room: the existing one when editing.options: { floors } from roomService.formOptions().
// readOnly: the user may see but not change it.
export function RoomForm({ room, options, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(room);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateRoomSchema : createRoomSchema),
    defaultValues: {
      floorId: room ? String(room.floor_id) : (options.floors.length === 1 ? String(options.floors[0].id) : ""),
      name: room?.name ?? "",
      isActive: room ? Boolean(Number(room.is_active)) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateRoomAction(room.id, { name: data.name,  isActive: data.isActive }));
        else await unwrapAction(createRoomAction({ name: data.name, floorId: Number(data.floorId),  }));
        notifySaved({ entity: "room", name: data.name, isEdit });
        router.push("/rooms");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save room", message);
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
                <DoorOpen className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? room.name : "New room")}</CardTitle>
              <CardDescription>
                {isEdit ? `${room.parent_name} · ${room.code}` : "Choose the floor it is on, then name it."}
              </CardDescription>
            </div>
          </div>
          <CardAction>
            <RoomInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Controller
            control={control}
            name="floorId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.floorId)}>
                <FieldLabel htmlFor="floorId" className={isEdit ? "text-xs" : `text-xs ${REQUIRED}`}>Floor</FieldLabel>
                {isEdit ? (
                  <Input id="floorId" value={room.parent_name} disabled readOnly />
                ) : (
                  <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                    <SelectTrigger id="floorId" className="w-full" aria-invalid={Boolean(errors.floorId)}>
                      <SelectValue placeholder="Choose floor" />
                    </SelectTrigger>
                    <SelectContent>
                      {options.floors.map((p) => (
                        <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <FieldError className="text-xs" errors={[errors.floorId]} />
              </Field>
            )}
          />
          <Field className="gap-1">
            <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
            <Input id="code" value={room?.code ?? ""} placeholder="Generated when saved" disabled readOnly />
            {!isEdit && <FieldDescription className="text-xs">Generated automatically (RM0001, RM0002 ...). It cannot be changed.</FieldDescription>}
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Room 204" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create room"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
