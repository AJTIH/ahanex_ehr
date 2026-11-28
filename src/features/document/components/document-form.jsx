"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, Circle } from "lucide-react";
import { createDocumentSchema, updateDocumentSchema } from "@/features/document/validations/document-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { cn } from "@/lib/utils";
import { createDocumentAction, updateDocumentAction } from "../actions/document-actions";
import { DocumentFilesUploader } from "./document-files-uploader";
import { EmployeePicker } from "./employee-picker";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const text = (value) => (value == null ? "" : String(value));

// "QMT" + 3 -> "QMT-03".
const codeOf = (prefix, categoryNo) => (categoryNo == null ? prefix : `${prefix}-${String(categoryNo).padStart(2, "0")}`);

// A numbered part of the form.
function Step({ number, title, hint, children }) {
  return (
    <Card>
      <CardHeader className="border-b">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
            {number}
          </span>
          <div className="flex min-w-0 flex-col">
            <CardTitle>{title}</CardTitle>
            <CardDescription>{hint}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

// One shadcn Select over { id, name } items. `value` is a string; "" shows the placeholder.
function Pick({ id, label, value, onChange, items, placeholder, disabled = false, required = false, error, description, className }) {
  return (
    <Field className={cn("gap-1", className)} data-invalid={Boolean(error)}>
      {label && <FieldLabel htmlFor={id} className={cn("text-xs", required && REQUIRED)}>{label}</FieldLabel>}
      <Select key={value ? "set" : "empty"} value={value || undefined} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full" aria-invalid={Boolean(error)} aria-label={label ? undefined : placeholder}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.id} value={String(item.id)}>{item.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {description && <FieldDescription className="text-xs">{description}</FieldDescription>}
      {error && <FieldError className="text-xs" errors={[error]} />}
    </Field>
  );
}

// document: the existing one when editing (documentService.get). options: documentService.formOptions().
// now: { date, time } at the campus, to pre-fill the document date and time of a new document.
export function DocumentForm({ document, options, now }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(document);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [uploading, setUploading] = useState(false);

  // The category and the room are each picked by walking down a short chain; only the last choice is stored.
  const [masterId, setMasterId] = useState(text(document?.master_id));
  const [subId, setSubId] = useState(text(document?.sub_id));
  const [buildingId, setBuildingId] = useState(text(document?.room?.buildingId));
  const [floorId, setFloorId] = useState(text(document?.room?.floorId));
  const [people, setPeople] = useState({
    OWNER: document?.custodians?.OWNER ?? null,
    SAFE_CUSTODIAN: document?.custodians?.SAFE_CUSTODIAN ?? null,
    EXECUTION_CUSTODIAN: document?.custodians?.EXECUTION_CUSTODIAN ?? null,
  });

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateDocumentSchema : createDocumentSchema),
    defaultValues: {
      legalEntityId: text(document?.legal_entity_id),
      streamId: text(document?.stream_id),
      organizationId: text(document?.organization_id),
      categoryId: text(document?.category_id),
      groupId: text(document?.group_id),
      title: document?.title ?? "",
      description: document?.description ?? "",
      documentDate: document?.document_date ?? now.date,
      documentTime: document?.document_time ?? now.time,
      validFrom: document?.valid_from ?? "",
      validTo: document?.valid_to ?? "",
      isSecure: document ? Boolean(Number(document.is_secure)) : false,
      ownerEmployeeId: text(document?.custodians?.OWNER?.id),
      safeEmployeeId: text(document?.custodians?.SAFE_CUSTODIAN?.id),
      executionEmployeeId: text(document?.custodians?.EXECUTION_CUSTODIAN?.id),
      roomId: text(document?.room?.id),
      fileIds: [],
    },
  });

  const watched = useWatch({ control });
  const entity = options.entities.find((e) => String(e.id) === watched.legalEntityId) ?? null;
  const stream = options.streams.find((s) => String(s.id) === watched.streamId) ?? null;
  const group = options.groups.find((g) => String(g.id) === watched.groupId) ?? null;
  const needsValidity = Boolean(group?.needsValidity);

  const childrenOf = (parentId) => options.categories.filter((c) => String(c.parentId ?? "") === String(parentId));
  const masters = options.categories.filter((c) => c.levelNo === 1);
  const master = masters.find((c) => String(c.id) === masterId) ?? null;
  const subs = masterId ? childrenOf(masterId) : [];
  const sub = subs.find((c) => String(c.id) === subId) ?? null;
  const nested = subId ? childrenOf(subId) : [];
  const nestedChoice = nested.find((c) => String(c.id) === watched.categoryId) ?? null;
  const prefix = entity?.code ?? "";

  const floors = options.floors.filter((f) => String(f.buildingId) === buildingId);
  const rooms = options.rooms.filter((r) => String(r.floorId) === floorId);

  function pickPerson(type, field, employee) {
    setPeople((before) => ({ ...before, [type]: employee }));
    setValue(field, employee ? String(employee.id) : "", { shouldValidate: Boolean(errors[field]) });
  }

  // What still stops a save, shown in the summary so nobody has to hunt for a red field.
  const checklist = [
    { label: "Trust or company, stream and group", done: Boolean(entity && stream && group) && (!stream?.needsInstitution || Boolean(watched.organizationId)) },
    { label: "Category", done: Boolean(watched.categoryId) },
    { label: needsValidity ? "Title, document date and validity dates" : "Title and document date", done: Boolean(watched.title?.trim() && watched.documentDate && watched.documentTime) && (!needsValidity || Boolean(watched.validFrom && watched.validTo)) },
    { label: "Document owner", done: Boolean(watched.ownerEmployeeId) },
    ...(needsValidity ? [{ label: "Execution custodian", done: Boolean(watched.executionEmployeeId) }] : []),
    ...(isEdit ? [] : [{ label: "At least one file", done: (watched.fileIds?.length ?? 0) > 0 && !uploading }]),
  ];

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) {
          await unwrapAction(updateDocumentAction(document.id, data));
          notifySaved({ entity: "document", name: data.title, isEdit: true });
          router.push(`/doc/documents/${document.id}`);
        } else {
          const created = await unwrapAction(createDocumentAction(data));
          notifySaved({ entity: "document", name: `${created.documentNo} ${data.title}`, isEdit: false });
          router.push(`/doc/documents/${created.id}`);
        }
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the document", message);
      }
    });
  }

  const custodian = (type, field, label, hint, required) => (
    <div className="flex flex-col gap-1.5 rounded-md border p-3">
      <FieldLabel htmlFor={field} className={cn("text-sm font-medium", required && REQUIRED)}>{label}</FieldLabel>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <EmployeePicker id={field} value={people[type]} onChange={(employee) => pickPerson(type, field, employee)} invalid={Boolean(errors[field])} />
      {errors[field] && <FieldError className="text-xs" errors={[errors[field]]} />}
    </div>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <SavingOverlay show={pending} />

      <div className="flex min-w-0 flex-col gap-4">
        <Step number={1} title="Where does it belong?" hint="Owner and stream first, then walk the category down.">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <Controller
              control={control}
              name="legalEntityId"
              render={({ field }) => (
                <Pick id="legalEntityId" label="Trust or company" required value={field.value} onChange={field.onChange} error={errors.legalEntityId}
                  items={options.entities.map((e) => ({ id: e.id, name: `${e.code} · ${e.name}` }))} placeholder="Choose the owner" />
              )}
            />
            <Controller
              control={control}
              name="streamId"
              render={({ field }) => (
                <Pick id="streamId" label="Stream" required value={field.value} error={errors.streamId} items={options.streams} placeholder="Choose a stream"
                  onChange={(value) => {
                    field.onChange(value);
                    if (!options.streams.find((s) => String(s.id) === value)?.needsInstitution) setValue("organizationId", "");
                  }} />
              )}
            />
            {stream?.needsInstitution && (
              <Controller
                control={control}
                name="organizationId"
                render={({ field }) => (
                  <Pick id="organizationId" label="Institution" required value={field.value} onChange={field.onChange} error={errors.organizationId}
                    items={options.organizations} placeholder="Choose the institution" description="Asked because this stream belongs to one institution." />
                )}
              />
            )}
          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className={cn("mb-1.5 text-xs font-medium", REQUIRED)}>Category</legend>
            <div className="flex flex-wrap items-start gap-2">
              <Pick id="masterCategory" className="min-w-48 flex-1" value={masterId} placeholder="Master category"
                items={masters.map((c) => ({ id: c.id, name: `${codeOf(prefix, c.categoryNo)} ${c.name}`.trim() }))}
                onChange={(value) => {
                  setMasterId(value);
                  setSubId("");
                  setValue("categoryId", "");
                }} />
              <ChevronRight className="mt-2.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Pick id="subCategory" className="min-w-48 flex-1" value={subId} placeholder={masterId ? "Sub category" : "Choose a master category first"} disabled={!masterId} items={subs}
                onChange={(value) => {
                  setSubId(value);
                  // Filed under the sub category itself, unless it has nested categories to choose from.
                  setValue("categoryId", childrenOf(value).length > 0 ? "" : value, { shouldValidate: Boolean(errors.categoryId) });
                }} />
              {nested.length > 0 && (
                <>
                  <ChevronRight className="mt-2.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <Pick id="nestedCategory" className="min-w-48 flex-1" value={nestedChoice ? String(nestedChoice.id) : ""} placeholder="Nested category" items={nested}
                    onChange={(value) => setValue("categoryId", value, { shouldValidate: Boolean(errors.categoryId) })} />
                </>
              )}
            </div>
            {errors.categoryId && <FieldError className="text-xs" errors={[errors.categoryId]} />}
          </fieldset>

          <Controller
            control={control}
            name="groupId"
            render={({ field }) => (
              <fieldset className="flex flex-col gap-1.5">
                <legend className={cn("mb-1.5 text-xs font-medium", REQUIRED)}>Group</legend>
                <RadioGroup
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value);
                    if (!options.groups.find((g) => String(g.id) === value)?.needsValidity) {
                      setValue("validFrom", "");
                      setValue("validTo", "");
                    }
                  }}
                  className="grid gap-2 sm:grid-cols-3"
                >
                  {options.groups.map((g) => (
                    <label key={g.id} htmlFor={`group-${g.id}`} className={cn("flex cursor-pointer items-start gap-2.5 rounded-md border p-3", String(g.id) === field.value && "border-primary bg-primary/5")}>
                      <RadioGroupItem id={`group-${g.id}`} value={String(g.id)} className="mt-0.5" />
                      <span className="flex flex-col">
                        <span className="text-sm font-medium">{g.name}</span>
                        <span className="text-xs text-muted-foreground">{g.needsValidity ? "Needs validity dates and someone to renew it" : "No validity dates"}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
                {errors.groupId && <FieldError className="text-xs" errors={[errors.groupId]} />}
              </fieldset>
            )}
          />
        </Step>

        <Step number={2} title="What is it?" hint="Title, dates and whether it is secure.">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field className="gap-1 sm:col-span-2 lg:col-span-4" data-invalid={Boolean(errors.title)}>
              <FieldLabel htmlFor="title" className={`text-xs ${REQUIRED}`}>Title</FieldLabel>
              <Input id="title" {...register("title")} aria-invalid={Boolean(errors.title)} />
              <FieldError className="text-xs" errors={[errors.title]} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(errors.documentDate)}>
              <FieldLabel htmlFor="documentDate" className={`text-xs ${REQUIRED}`}>Document date</FieldLabel>
              <Input id="documentDate" type="date" {...register("documentDate")} aria-invalid={Boolean(errors.documentDate)} />
              <FieldError className="text-xs" errors={[errors.documentDate]} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(errors.documentTime)}>
              <FieldLabel htmlFor="documentTime" className={`text-xs ${REQUIRED}`}>Document time</FieldLabel>
              <Input id="documentTime" type="time" {...register("documentTime")} aria-invalid={Boolean(errors.documentTime)} />
              <FieldError className="text-xs" errors={[errors.documentTime]} />
            </Field>
            {needsValidity && (
              <>
                <Field className="gap-1" data-invalid={Boolean(errors.validFrom)}>
                  <FieldLabel htmlFor="validFrom" className={`text-xs ${REQUIRED}`}>Valid from</FieldLabel>
                  <Input id="validFrom" type="date" {...register("validFrom")} aria-invalid={Boolean(errors.validFrom)} />
                  <FieldError className="text-xs" errors={[errors.validFrom]} />
                </Field>
                <Field className="gap-1" data-invalid={Boolean(errors.validTo)}>
                  <FieldLabel htmlFor="validTo" className={`text-xs ${REQUIRED}`}>Valid to</FieldLabel>
                  <Input id="validTo" type="date" {...register("validTo")} aria-invalid={Boolean(errors.validTo)} />
                  <FieldError className="text-xs" errors={[errors.validTo]} />
                </Field>
              </>
            )}
            <Field className="gap-1 sm:col-span-2 lg:col-span-4" data-invalid={Boolean(errors.description)}>
              <FieldLabel htmlFor="description" className="text-xs">Description</FieldLabel>
              <Textarea id="description" rows={2} {...register("description")} placeholder="Optional" aria-invalid={Boolean(errors.description)} />
              <FieldError className="text-xs" errors={[errors.description]} />
            </Field>
          </div>
          <Controller
            control={control}
            name="isSecure"
            render={({ field }) => (
              <Field orientation="horizontal" className="items-start gap-2.5 rounded-md border p-3">
                <Checkbox id="isSecure" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} className="mt-0.5" />
                <div className="flex flex-col gap-0.5">
                  <FieldLabel htmlFor="isSecure" className="text-sm font-medium">Secure document</FieldLabel>
                  <FieldDescription className="text-xs">Only people with the secure right can open it, and its files can be viewed but not downloaded.</FieldDescription>
                </div>
              </Field>
            )}
          />
        </Step>

        <Step number={3} title="Who is responsible, and where is the original?" hint="People come from HRM → Employees. Type a name or employee number.">
          <div className="grid gap-3 md:grid-cols-3">
            {custodian("OWNER", "ownerEmployeeId", "Document owner", "Whose document it is, or who answers for it.", true)}
            {custodian("SAFE_CUSTODIAN", "safeEmployeeId", "Safe custodian", "Who keeps the paper original. Optional.", false)}
            {custodian("EXECUTION_CUSTODIAN", "executionEmployeeId", "Execution custodian", needsValidity ? "Who renews it when it expires." : "Who renews it. Optional for this group.", needsValidity)}
          </div>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-xs font-medium">Where the paper original is kept (optional)</legend>
            <div className="flex flex-wrap items-start gap-2">
              <Pick id="building" className="min-w-40 flex-1" value={buildingId} placeholder="Building" items={options.buildings}
                onChange={(value) => {
                  setBuildingId(value);
                  setFloorId("");
                  setValue("roomId", "");
                }} />
              <ChevronRight className="mt-2.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Pick id="floor" className="min-w-40 flex-1" value={floorId} placeholder="Floor" disabled={!buildingId} items={floors}
                onChange={(value) => {
                  setFloorId(value);
                  setValue("roomId", "");
                }} />
              <ChevronRight className="mt-2.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Controller
                control={control}
                name="roomId"
                render={({ field }) => <Pick id="roomId" className="min-w-40 flex-1" value={field.value} onChange={field.onChange} placeholder="Room" disabled={!floorId} items={rooms} error={errors.roomId} />}
              />
            </div>
            {(buildingId || watched.roomId) && (
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setBuildingId("");
                    setFloorId("");
                    setValue("roomId", "");
                  }}
                >
                  Clear location
                </Button>
              </div>
            )}
          </fieldset>
        </Step>

        {!isEdit && (
          <Step number={4} title="The files" hint="One or more files. Together they are version 1.">
            <DocumentFilesUploader invalid={Boolean(errors.fileIds)} onBusy={setUploading} onChange={(ids) => setValue("fileIds", ids, { shouldValidate: Boolean(errors.fileIds) })} />
            {errors.fileIds && <FieldError className="text-xs" errors={[errors.fileIds]} />}
          </Step>
        )}
      </div>

      <Card className="lg:sticky lg:top-4">
        <CardHeader>
          <CardTitle>Summary</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5 rounded-md bg-muted/40 p-3">
            {master ? (
              <>
                <span className="self-start rounded bg-primary/15 px-1.5 py-0.5 font-mono text-xs text-primary">{codeOf(prefix, master.categoryNo) || "—"}</span>
                <span className="text-sm font-medium">{[master.name, sub?.name, nestedChoice?.name].filter(Boolean).join(" › ")}</span>
              </>
            ) : (
              <span className="text-sm text-muted-foreground">No category chosen yet.</span>
            )}
            <span className="text-xs text-muted-foreground">{[entity?.name, stream?.name, group?.name].filter(Boolean).join(" · ") || "Choose the owner, stream and group."}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">Document number</span>
            <span className="text-sm">{isEdit ? <span className="font-mono">{document.document_no}</span> : "Issued when you save"}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">Needed before you can save</span>
            <ul className="flex flex-col gap-1.5">
              {checklist.map((item) => (
                <li key={item.label} className="flex items-center gap-2 text-sm">
                  {item.done ? <Check className="size-4 shrink-0 text-chart-2" aria-label="Done" /> : <Circle className="size-4 shrink-0 text-chart-3" aria-label="Missing" />}
                  <span className={item.done ? "text-muted-foreground" : undefined}>{item.label}</span>
                </li>
              ))}
            </ul>
          </div>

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
          <div className="flex flex-col gap-2">
            <Button type="submit" disabled={pending || uploading || !online}>
              {pending ? "Saving..." : uploading ? "Waiting for the files..." : isEdit ? "Save changes" : "Save as draft"}
            </Button>
            <Button type="button" variant="outline" onClick={() => router.back()}>
              Cancel
            </Button>
            {!isEdit && <p className="text-xs text-muted-foreground">A draft can be edited until it is approved.</p>}
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
