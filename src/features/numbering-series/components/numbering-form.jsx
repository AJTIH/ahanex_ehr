"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Hash } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { updatePrefixSchema } from "../validations/numbering-validation";
import { updateNumberingPrefixAction } from "../actions/numbering-actions";
import { numberingPath } from "../constants/numbering-series";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// series: what numberingService.get returned (title, prefix, lastIssued, nextNumber ...). width: the zero padding, for the preview.
export function NumberingForm({ series, width = 7 }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({ resolver: zodResolver(updatePrefixSchema), defaultValues: { prefix: series.prefix } });

  const typed = (useWatch({ control, name: "prefix" }) ?? "").trim().toUpperCase();
  const preview = /^[A-Z]{1,2}$/.test(typed) ? `${typed}${String(series.lastNumber + 1).padStart(width, "0")}` : "—";

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(updateNumberingPrefixAction(series.documentType, data));
        notifySaved({ entity: "prefix", name: series.title, isEdit: true });
        router.push(numberingPath);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save prefix", message);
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
                <Hash className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{series.title}</CardTitle>
              <CardDescription>{series.description}</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="Number prefix"
              whatIsIt="The letters in front of every number of this series, for example UH in UH0000042."
              whatItsFor="The prefix is 1 or 2 letters. When you change it, only the numbers issued from then on use the new letters; the counter keeps going, so no number is ever repeated, and numbers already issued are not changed."
              example={<pre className="font-mono text-xs leading-relaxed">{"UH0000041   issued before the change\nAB0000042   next number after changing UH to AB"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.prefix)}>
            <FieldLabel htmlFor="prefix" className={`text-xs ${REQUIRED}`}>Prefix</FieldLabel>
            <Input id="prefix" {...register("prefix")} maxLength={2} autoComplete="off" className="uppercase" aria-invalid={Boolean(errors.prefix)} />
            <FieldDescription className="text-xs">1 or 2 letters.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.prefix]} />
          </Field>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium">Next number</span>
            <span className="font-mono text-sm">{preview}</span>
            <span className="text-xs text-muted-foreground">{series.lastIssued ? `Last issued: ${series.lastIssued}` : "No number issued yet."}</span>
          </div>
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
        <Button type="submit" disabled={pending || !online}>
          {pending ? "Saving..." : "Save prefix"}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
