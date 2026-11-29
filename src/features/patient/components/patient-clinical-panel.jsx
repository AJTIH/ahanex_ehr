"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm, Controller } from "react-hook-form";
import { Plus, RotateCcw, ShieldAlert, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { addAllergyAction, updateAllergyAction, updateMedicalHistoryAction } from "../actions/patient-actions";

const SEVERITY_LABEL = { MILD: "Mild", MODERATE: "Moderate", SEVERE: "Severe" };
const SEVERITY_TONE = {
  SEVERE: "border-transparent bg-chart-5/15 text-chart-5",
  MODERATE: "border-transparent bg-chart-3/15 text-chart-3",
  MILD: "border-transparent bg-muted text-muted-foreground",
};
const NOT_STATED = "none";

// Allergies and medical history. Everyone who may open the patient sees them; only a user with the clinical right can change
// them (`canEdit`), and the service checks that right again. An allergy is marked resolved, never deleted.
export function PatientClinicalPanel({ patientId, medicalHistory, allergies, resolved = [], canEdit }) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <AllergiesCard patientId={patientId} allergies={allergies} resolved={resolved} canEdit={canEdit} />
      <HistoryCard patientId={patientId} medicalHistory={medicalHistory} canEdit={canEdit} />
    </div>
  );
}

function AllergiesCard({ patientId, allergies, resolved, canEdit }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm({ defaultValues: { allergen: "", reaction: "", severity: NOT_STATED } });

  function add(data) {
    if (!data.allergen.trim()) {
      setFieldError("allergen", { message: "Enter what the patient is allergic to." });
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(
          addAllergyAction(patientId, { allergen: data.allergen, reaction: data.reaction || null, severity: data.severity === NOT_STATED ? null : data.severity }),
        );
        notifySaved({ entity: "allergy", name: data.allergen, isEdit: false });
        reset();
        setAdding(false);
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save allergy", message);
      }
    });
  }

  // Marks an allergy resolved (isActive false) or brings a resolved one back (true). The row is never deleted.
  function setActive(allergy, isActive) {
    startTransition(async () => {
      try {
        await unwrapAction(updateAllergyAction(patientId, allergy.id, { allergen: allergy.allergen, reaction: allergy.reaction, severity: allergy.severity, isActive }));
        router.refresh();
      } catch (e) {
        notifyError("Couldn't update allergy", e?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <ShieldAlert className="size-4 text-chart-5" />
          Allergies
        </CardTitle>
        {canEdit && !adding && (
          <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => setAdding(true)}>
            <Plus /> Add allergy
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {allergies.length === 0 ? (
          <p className="text-sm text-muted-foreground">No allergies recorded.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {allergies.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-2 rounded-md border px-3 py-2">
                <div className="flex flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.allergen}</span>
                    {a.severity && <Badge variant="outline" className={SEVERITY_TONE[a.severity]}>{SEVERITY_LABEL[a.severity]}</Badge>}
                  </div>
                  {a.reaction && <span className="text-xs text-muted-foreground">{a.reaction}</span>}
                </div>
                {canEdit && (
                  <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setActive(a, false)} aria-label={`Mark ${a.allergen} resolved`}>
                    <X /> Resolved
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        {canEdit && adding && (
          <form onSubmit={handleSubmit(add)} className="flex flex-col gap-3 rounded-md border bg-muted/30 p-3" noValidate>
            <Field className="gap-1" data-invalid={Boolean(errors.allergen)}>
              <FieldLabel htmlFor="allergen" className="text-xs">Allergic to</FieldLabel>
              <Input id="allergen" {...register("allergen")} maxLength={150} autoComplete="off" aria-invalid={Boolean(errors.allergen)} />
              <FieldError className="text-xs" errors={[errors.allergen]} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="reaction" className="text-xs">Reaction</FieldLabel>
              <Input id="reaction" {...register("reaction")} maxLength={250} autoComplete="off" />
            </Field>
            <Controller
              control={control}
              name="severity"
              render={({ field }) => (
                <Field className="gap-1">
                  <FieldLabel htmlFor="severity" className="text-xs">Severity</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="severity" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NOT_STATED}>Not stated</SelectItem>
                      <SelectItem value="MILD">Mild</SelectItem>
                      <SelectItem value="MODERATE">Moderate</SelectItem>
                      <SelectItem value="SEVERE">Severe</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving..." : "Save allergy"}</Button>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { reset(); setAdding(false); setError(null); }}>Cancel</Button>
            </div>
          </form>
        )}

        {resolved.length > 0 && (
          <div className="flex flex-col gap-2 border-t pt-3">
            <p className="text-xs font-medium text-muted-foreground">Resolved</p>
            <ul className="flex flex-col gap-1.5">
              {resolved.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 rounded-md border border-dashed px-3 py-1.5 text-sm text-muted-foreground">
                  <span>
                    {a.allergen}
                    {a.severity ? ` · ${SEVERITY_LABEL[a.severity]}` : ""}
                  </span>
                  {canEdit && (
                    <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setActive(a, true)} aria-label={`Reactivate ${a.allergen}`}>
                      <RotateCcw /> Reactivate
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function HistoryCard({ patientId, medicalHistory, canEdit }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(medicalHistory ?? "");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(null);

  function save(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(updateMedicalHistoryAction(patientId, { medicalHistory: text }));
        notifySaved({ entity: "medical history", isEdit: true });
        setEditing(false);
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save medical history", message);
      }
    });
  }

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>Medical history</CardTitle>
        {canEdit && !editing && (
          <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => { setText(medicalHistory ?? ""); setEditing(true); }}>
            Edit
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {editing ? (
          <form onSubmit={save} className="flex flex-col gap-3">
            <Field className="gap-1">
              <FieldLabel htmlFor="medicalHistory" className="text-xs">Medical history</FieldLabel>
              <Textarea id="medicalHistory" value={text} onChange={(e) => setText(e.target.value)} rows={8} maxLength={4000} />
            </Field>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving..." : "Save"}</Button>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setEditing(false)}>Cancel</Button>
            </div>
          </form>
        ) : medicalHistory ? (
          <p className="text-sm whitespace-pre-wrap">{medicalHistory}</p>
        ) : (
          <p className="text-sm text-muted-foreground">No medical history recorded.</p>
        )}
      </CardContent>
    </Card>
  );
}
