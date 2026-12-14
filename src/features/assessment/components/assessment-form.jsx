"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCheck, HeartPulse, History, MessageSquareText, NotebookPen, Pencil, PersonStanding, Plus, Save, ShieldAlert, Stethoscope, Trash2, X, Zap } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { formatDateTime } from "@/lib/format-date-time";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { issuesToErrors } from "@/features/visit/components/consultation-payload";
import { completeAssessmentAction, saveAssessmentAction } from "../actions/assessment-actions";
import {
  CLINICAL_SIGNS,
  CONSCIOUSNESS,
  FALL_FACTORS,
  FALL_RISK,
  HISTORY_CONDITIONS,
  MOBILITY,
  NUTRITION,
  ORIENTATION,
  PAIN_CHARACTER,
  PAIN_PRESENT,
  PAIN_TYPE,
  PATIENT_CONDITION,
  SEVERITY,
  VITALS,
  YES_NO_UNKNOWN,
  YES_NO_UNKNOWN_LABELS,
  paths,
} from "../constants/assessment-constants";
import { abnormalVitals, allergyBrief, allergySummary, bmi, fallRiskFrom, vitalFlag } from "../rules/assessment-rules";
import { completeAssessmentSchema, assessmentSchema } from "../validations/assessment-validation";
import { PregnancySection } from "./pregnancy-section";
import { usePublishAssessmentLive } from "./assessment-live";
import { liveFromAssessment } from "../rules/assessment-live";
import { PainScale } from "./pain-scale";
import { VitalGauge } from "./vital-gauge";
import { VitalTrends } from "./vital-trends";
import { DurationDaysField } from "./duration-days-field";
import { AllergyReactionField } from "./allergy-reaction-field";
import { MedicineAllergyField } from "./medicine-allergy-field";
import { AnswerRadio, AreaField, CheckGroup, ChipRadio, ChoiceField, LABEL, RadioColumn, TextField } from "./assessment-fields";

// The onset and severity of a complaint as radio choices.
const ONSET_OPTIONS = [
  { value: "Sudden", label: "Sudden", tone: "warn" },
  { value: "Gradual", label: "Gradual", tone: "ok" },
];
const SEVERITY_TONES = SEVERITY.map((o) => ({ ...o, tone: o.value === "MILD" ? "ok" : o.value === "MODERATE" ? "warn" : "danger" }));

// The "Low" / "High" tag inside an abnormal vital-sign box (the box is red with white text): white text on a darker red.
function FlagTag({ flag }) {
  if (!flag) return null;
  return <span className="pointer-events-none absolute inset-y-1 right-1 flex items-center rounded-md bg-black/25 px-1.5 text-xs font-semibold text-white">{FLAG_LABEL[flag]}</span>;
}

const blank = (v) => (v === null || v === undefined ? "" : String(v));
const FLAG_LABEL = { LOW: "Low", HIGH: "High" };
const NUMERIC = new Set(["pulse", "respRate", "bpSystolic", "bpDiastolic", "spo2", "painScore", "rbsMgDl"]);
const emptyComplaint = () => ({ complaint: "", duration: "", onset: "", severity: "", location: "", associatedSymptoms: "", previousTreatment: "" });

// The three allergy questions: the answer field, the field that names the allergen, and the wording.
const ALLERGY_TYPES = [
  { answer: "allergyDrug", details: "allergyDrugDetails", title: "Medicine (drug) allergy", what: "medicine", prompt: "Medicine name(s)", placeholder: "Penicillin, sulfa drugs" },
  { answer: "allergyFood", details: "allergyFoodDetails", title: "Food allergy", what: "food", prompt: "Food name(s)", placeholder: "Peanuts, shellfish, eggs" },
  { answer: "allergyOther", details: "allergyOtherDetails", title: "Any other substance", what: "substance", prompt: "Substance name(s)", placeholder: "Latex, dust, pollen, insect sting" },
];

const TEXT_FIELDS = [
  "temperatureC", "pulse", "respRate", "bpSystolic", "bpDiastolic", "spo2", "heightCm", "weightKg", "rbsMgDl", "painScore",
  "hxOtherConditions", "hxSurgeries", "hxMedications", "hxFamily", "hxHospitalization", "allergyDrugDetails", "allergyFoodDetails", "allergyOtherDetails", "allergyReaction", "allergySeverity",
  "pregApplicable", "pregStatus", "pregLmp", "pregEdd", "pregGravida", "pregPara", "pregLivingChildren", "pregAbortions", "pregComplications", "pregComplicationsDetails", "pregHighRisk", "pregTest", "pregTestDate", "pregRemarks",
  "gcAppearance", "gcConsciousness", "gcOrientation", "gcMobility", "gcNutrition", "painPresent", "painLocation", "painDuration", "painType", "painCharacter",
  "fallRisk", "fallPrecautions", "nursingObservations", "nursingInstructions", "patientCondition", "escalationRemarks",
];
// A card title with its icon and, once the section has something in it, a small "Filled" mark.
function SectionTitle({ icon: Icon, children }) {
  return (
    <CardTitle className="flex items-center gap-2">
      <Icon className="size-4 text-muted-foreground" aria-hidden="true" /> {children}
    </CardTitle>
  );
}

const AUTOSAVE_MS = 60_000;
const VITAL_BORDER = ""; // the vital boxes use the same outline as the rest of the form
const ALLERGY_TEXT =["allergyDrugDetails", "allergyFoodDetails", "allergyOtherDetails", "allergyReaction", "allergySeverity"];
const FLAG_FIELDS = [
  ...HISTORY_CONDITIONS.map(([n]) => n), ...CLINICAL_SIGNS.map(([n]) => n), ...FALL_FACTORS.map(([n]) => n), "needsAttention",
];

// The medical-history fields (same list as HISTORY_FIELDS in assessmentRepository, which a client component can't import).
const HISTORY_NAMES = ["hxDiabetes", "hxHypertension", "hxCardiac", "hxAsthma", "hxThyroid", "hxOtherConditions", "hxSurgeries", "hxMedications", "hxFamily", "hxHospitalization"];

// The values of the form as text, from the saved assessment (or empty). Allergy answers start as UNKNOWN, never as NO.
// `prefill`: the allergy answers recorded at an earlier visit; they stand in until this visit's own answers are verified.
export function toFormValues(a, prefill = null, historyPrefill = null) {
  const useHistory = Boolean(historyPrefill) && !HISTORY_NAMES.some((name) => Boolean(a?.[name]));
  const useEarlier = Boolean(prefill) && !a?.allergyVerifiedBy && !a?.allergyDrug && !a?.allergyFood && !a?.allergyOther;
  const al = useEarlier ? prefill : a;
  const values = {
    complaints: (a?.complaints?.length ? a.complaints : [emptyComplaint()]).map((c) => Object.fromEntries(Object.keys(emptyComplaint()).map((k) => [k, blank(c[k])]))),
    allergyDrug: al?.allergyDrug ?? "UNKNOWN",
    allergyFood: al?.allergyFood ?? "UNKNOWN",
    allergyOther: al?.allergyOther ?? "UNKNOWN",
    allergyVerified: Boolean(a?.allergyVerifiedBy),
  };
  for (const name of TEXT_FIELDS) values[name] = blank(a?.[name]);
  if (useEarlier) for (const name of ALLERGY_TEXT) values[name] = blank(prefill[name]);
  if (useHistory) for (const name of HISTORY_NAMES) values[name] = typeof historyPrefill[name] === "boolean" ? historyPrefill[name] : blank(historyPrefill[name]);
  for (const name of FLAG_FIELDS) values[name] = Boolean(a?.[name]);
  return values;
}

// The OP initial assessment, sections B to I (the patient information, section A, is shown above it by the page). "Save draft" keeps it open;
// "Complete assessment" says the nursing assessment is done. A read-only user (or a visit already consulted) sees the same form, disabled.
//   assessment: the saved record or null    visit: { id, visitNo }    ageYears / band: for the age-appropriate vital alerts
//   showPregnancy: show the pregnancy section    canEdit / readOnlyReason: from assessmentService.get()    medicines: [{ id, name }] the medicine master, for the drug allergy    history: earlier vital signs for the trend chart
export function AssessmentForm({ assessment, visit, band, canEdit, readOnlyReason, medicines = [], history = [], showPregnancy = false, prefill = null, historyPrefill = null }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const mode = useRef("draft");
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  // Opens by itself only when the screen is opened to fill the assessment and no allergy answer has been recorded yet (not even "no known allergies").
  const [allergyOpen, setAllergyOpen] = useState(canEdit && !assessment?.allergyVerifiedBy && (allergySummary(assessment ?? {}) === "NOT_VERIFIED" || Boolean(prefill)));
  const [allergyError, setAllergyError] = useState(null);
  const [autoSaved, setAutoSaved] = useState(false);
  const [autoFailed, setAutoFailed] = useState(false);
  const publish = usePublishAssessmentLive();
  const [fallTouched, setFallTouched] = useState(Boolean(assessment?.fallRisk)); // the classification is filled once the nurse has answered the fall questions

  const {
    register,
    control,
    handleSubmit,
    getValues,
    setValue,
    formState: { errors },
  } = useForm({
    defaultValues: toFormValues(assessment, prefill, historyPrefill),
    resolver: async (values) => {
      const schema = mode.current === "complete" ? completeAssessmentSchema : assessmentSchema;
      const result = schema.safeParse(values);
      if (result.success) return { values, errors: {} };
      return { values: {}, errors: issuesToErrors(result.error.issues) };
    },
  });
  const complaints = useFieldArray({ control, name: "complaints" });
  const values = useWatch({ control });
  const flags = abnormalVitals(values, band);
  const liveJson = JSON.stringify(liveFromAssessment(values, { band, showPregnancy }));
  useEffect(() => {
    publish(JSON.parse(liveJson));
  }, [liveJson, publish]);

  // What is stored, as text, to tell whether anything changed since the last save (a manual one or the automatic one).
  const lastSaved = useRef(JSON.stringify(toFormValues(assessment, prefill, historyPrefill)));
  const busy = useRef(false);
  const flagFor = (key) => vitalFlag(key, values[key], band);
  const bmiValue = bmi(values.weightKg, values.heightCm);
  const bmiFlag = vitalFlag("bmi", bmiValue, band);
  const fallCount = FALL_FACTORS.filter(([name]) => values[name]).length;
  const fallRiskValue = fallTouched || fallCount > 0 ? fallRiskFrom(fallCount) : "";
  // Keeps the saved classification equal to the calculated one.
  useEffect(() => {
    if ((getValues("fallRisk") ?? "") !== fallRiskValue) setValue("fallRisk", fallRiskValue);
  }, [fallRiskValue, getValues, setValue]);
  const allergyState = allergySummary({ allergyDrug: values.allergyDrug, allergyFood: values.allergyFood, allergyOther: values.allergyOther });

  // The window cannot be dismissed until the allergies are recorded: either answered and saved, or "No known allergies". Once recorded, it
  // can be reopened and closed freely.
  const allergyLocked = canEdit && !values.allergyVerified && (allergyState === "NOT_VERIFIED" || Boolean(prefill));

  // Saving the allergies saves the assessment right away (the draft, with the allergy answers), so they are still there after a reload.
  function persistAllergies() {
    setAllergyError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(saveAssessmentAction(visit.id, getValues()));
        setSavedAt(new Date(result.savedAt));
        setAllergyOpen(false);
        router.refresh();
      } catch (error) {
        setAllergyError(error?.message ?? "The allergies could not be saved. Try again.");
      }
    });
  }

  function recordNoKnownAllergies() {
    const opts = { shouldDirty: true };
    for (const name of ["allergyDrug", "allergyFood", "allergyOther"]) setValue(name, "NO", opts);
    for (const name of ["allergyDrugDetails", "allergyFoodDetails", "allergyOtherDetails", "allergyReaction", "allergySeverity"]) setValue(name, "", opts);
    setValue("allergyVerified", true, opts);
    persistAllergies();
  }

  function saveAllergies() {
    const v = getValues();
    const yes = ALLERGY_TYPES.filter((t) => v[t.answer] === "YES");
    if (yes.length === 0) {
      setAllergyError("Answer Yes for each allergy the patient has, or choose No known allergies.");
      return;
    }
    const missing = yes.find((t) => !String(v[t.details] ?? "").trim());
    if (missing) {
      setAllergyError(`Name the ${missing.what} the patient is allergic to.`);
      return;
    }
    setValue("allergyVerified", true, { shouldDirty: true });
    persistAllergies();
  }

  function run(task) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await task();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the assessment", message);
      }
    });
  }

  const saveDraft = () => handleSubmit((v) =>
    run(async () => {
      const result = await unwrapAction(saveAssessmentAction(visit.id, v));
      lastSaved.current = JSON.stringify(v);
      setAutoSaved(false);
      setAutoFailed(false);
      setSavedAt(new Date(result.savedAt));
      router.refresh();
    }),
  )();

  useEffect(() => {
    busy.current = pending || confirmOpen || allergyOpen;
  }, [pending, confirmOpen, allergyOpen]);

  // A minute after the last change the draft is saved by itself (a draft only, never a completed assessment; the screen is not refreshed, so typing is not lost).
  useEffect(() => {
    if (!canEdit || assessment?.status === "COMPLETED") return undefined;
    const id = setInterval(async () => {
      if (busy.current || (typeof navigator !== "undefined" && !navigator.onLine)) return;
      const v = getValues();
      const json = JSON.stringify(v);
      if (json === lastSaved.current || !assessmentSchema.safeParse(v).success) return;
      busy.current = true;
      try {
        const result = await unwrapAction(saveAssessmentAction(visit.id, v));
        lastSaved.current = json;
        setSavedAt(new Date(result.savedAt));
        setAutoSaved(true);
        setAutoFailed(false);
      } catch {
        setAutoFailed(true);
      } finally {
        busy.current = false;
      }
    }, AUTOSAVE_MS);
    return () => clearInterval(id);
  }, [canEdit, assessment?.status, visit.id, getValues]);

  // Ctrl+S (or Cmd+S) saves the draft.
  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!canEdit || busy.current) return;
        mode.current = "draft";
        saveDraft();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function startComplete() {
    mode.current = "complete";
    handleSubmit(() => setConfirmOpen(true))();
  }

  function confirmComplete() {
    run(async () => {
      await unwrapAction(completeAssessmentAction(visit.id, getValues()));
      setConfirmOpen(false);
      notifySaved({ entity: "initial assessment", name: visit.visitNo, isEdit: Boolean(assessment) });
      router.push(paths.queue);
    });
  }

  const vitalInput = (key, label, unit) => {
    const flag = key === "bmi" ? bmiFlag : flagFor(key);
    return (
      <Field key={key} className="gap-1 dark:data-[invalid=true]:text-stone-100" data-invalid={Boolean(errors[key])}>
        <FieldLabel htmlFor={key} className={`${LABEL} flex-wrap`}>
          {label} <span className="text-muted-foreground">({unit})</span>
        </FieldLabel>
        <div className="relative">
          <Input
            id={key}
            inputMode={NUMERIC.has(key) ? "numeric" : "decimal"}
            autoComplete="off"
            {...register(key)}
            aria-invalid={Boolean(errors[key]) || Boolean(flag)}
            className={flag ? "border-destructive bg-destructive pr-14 font-semibold text-white dark:bg-destructive" : VITAL_BORDER}
          />
          <FlagTag flag={flag} />
        </div>
        <VitalGauge name={key} value={values[key]} band={band} />
        <FieldError className="text-xs dark:text-stone-100" errors={[errors[key]]} />
      </Field>
    );
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        mode.current = "draft";
        saveDraft();
      }}
      className="flex flex-col gap-3"
      noValidate
    >
      <SavingOverlay show={pending} />
      {!canEdit && readOnlyReason && (
        <Alert>
          <AlertTitle>Read only</AlertTitle>
          <AlertDescription>{readOnlyReason}</AlertDescription>
        </Alert>
      )}

      {/* The recorded allergies, above everything else, so they are seen before the complaints. */}
      {allergyState !== "NOT_VERIFIED" && (
        <div
          role="status"
          className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm ${allergyState === "PRESENT" ? "border-destructive/50 dark:border-stone-100/50 bg-destructive/10 text-destructive dark:text-stone-100" : "border-chart-2/50 bg-chart-2/10 text-chart-2"}`}
        >
          <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
          <span className="font-semibold">{allergyState === "PRESENT" ? "Allergies" : "No known allergies"}</span>
          {allergyState === "PRESENT" && <span className="min-w-0 flex-1">{[...allergyBrief(values).lines, allergyBrief(values).reaction].filter(Boolean).join(" · ")}</span>}
          <Button type="button" variant="ghost" size="sm" className="ml-auto h-7 text-current hover:text-current" onClick={() => setAllergyOpen(true)}>
            <Pencil /> {canEdit ? "Change" : "View"}
          </Button>
        </div>
      )}

      <fieldset disabled={!canEdit || pending} className="flex min-w-0 flex-col gap-3">
        {/* B. Chief complaints */}
        <Card size="sm" id="assess-complaints" className="scroll-mt-4">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b">
            <SectionTitle icon={MessageSquareText}>Chief complaints</SectionTitle>
            <div className="flex flex-wrap items-center gap-2">
              {/* Only the red dot blinks while an allergy is recorded, so it is not missed; the label stays still. */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAllergyOpen(true)}
                className={allergyState === "PRESENT" ? "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground dark:border-transparent dark:bg-destructive dark:hover:bg-destructive/90" : undefined}
              >
                <ShieldAlert /> Allergies
                {allergyState === "PRESENT" && <span className="size-2.5 animate-pulse rounded-full bg-destructive-foreground motion-reduce:animate-none" aria-label="Allergy present" />}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => complaints.append(emptyComplaint())} disabled={complaints.fields.length >= 10}>
                <Plus /> Add complaint
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {complaints.fields.map((row, index) => (
              <div key={row.id} className="grid gap-x-3 gap-y-3 rounded-md border bg-muted/20 p-3 sm:grid-cols-2 lg:grid-cols-6">
                <AreaField register={register} errors={errors} name={`complaints.${index}.complaint`} label={`Complaint ${index + 1}`} rows={3} maxLength={200} className="sm:col-span-2 lg:col-span-6" />
                <Controller
                  control={control}
                  name={`complaints.${index}.duration`}
                  render={({ field }) => <DurationDaysField id={`complaints.${index}.duration`} value={field.value} onChange={field.onChange} />}
                />
                <Controller
                  control={control}
                  name={`complaints.${index}.onset`}
                  render={({ field }) => (
                    <div className="flex flex-col gap-1 lg:col-span-2">
                      <span className={`${LABEL} font-medium`}>Onset</span>
                      <ChipRadio value={field.value} onChange={field.onChange} options={ONSET_OPTIONS} label="Onset" />
                    </div>
                  )}
                />
                <Controller
                  control={control}
                  name={`complaints.${index}.severity`}
                  render={({ field }) => (
                    <div className="flex flex-col gap-1 lg:col-span-3">
                      <span className={`${LABEL} font-medium`}>Severity</span>
                      <ChipRadio value={field.value} onChange={field.onChange} options={SEVERITY_TONES} label="Severity" />
                    </div>
                  )}
                />
                <TextField register={register} errors={errors} name={`complaints.${index}.location`} label="Location" maxLength={150} className="lg:col-span-2" />
                <TextField register={register} errors={errors} name={`complaints.${index}.associatedSymptoms`} label="Associated symptoms" maxLength={250} className="lg:col-span-2" />
                <TextField register={register} errors={errors} name={`complaints.${index}.previousTreatment`} label="Previous treatment taken" maxLength={250} className="lg:col-span-2" />
                {complaints.fields.length > 1 && (
                  <div className="flex justify-end sm:col-span-2 lg:col-span-6">
                    <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive dark:text-stone-100 dark:hover:text-stone-100" onClick={() => complaints.remove(index)}>
                      <Trash2 /> Remove
                    </Button>
                  </div>
                )}
              </div>
            ))}
            {errors.complaints?.message && <p role="alert" className="text-xs text-destructive dark:text-stone-100">{errors.complaints.message}</p>}
          </CardContent>
        </Card>

        {/* C. Vital signs */}
        <Card size="sm" id="assess-vitals" className="scroll-mt-4">
          <CardHeader className="border-b">
            <SectionTitle icon={HeartPulse}>Vital signs</SectionTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {flags.length > 0 && (
              <div role="status" className="flex items-start gap-2 rounded-md border border-destructive/40 dark:border-stone-100/50 bg-destructive/10 p-2 text-sm text-destructive dark:text-stone-100">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  Abnormal: {flags.map(({ key, flag }) => `${key === "bmi" ? "BMI" : VITALS.find(([k]) => k === key)?.[1]} ${FLAG_LABEL[flag].toLowerCase()}`).join(", ")}.
                </span>
              </div>
            )}
            <div className="@container">
              <div className="grid grid-cols-2 gap-x-3 gap-y-3 @md:grid-cols-3 @2xl:grid-cols-4 @4xl:grid-cols-6">
                {VITALS.filter(([key]) => key !== "painScore").map(([key, label, unit]) => vitalInput(key, label, unit))}
                <Field className="gap-1">
                  <FieldLabel htmlFor="bmi" className={`${LABEL} flex-wrap`}>
                    BMI <span className="text-muted-foreground">(kg/m²)</span>
                  </FieldLabel>
                  <div className="relative">
                    <Input id="bmi" readOnly tabIndex={-1} value={bmiValue ?? ""} placeholder="Auto" className={bmiFlag ? "border-destructive bg-destructive pr-14 font-semibold text-white dark:bg-destructive" : VITAL_BORDER} />
                    <FlagTag flag={bmiFlag} />
                  </div>
                  <VitalGauge name="bmi" value={bmiValue} band={band} />
                </Field>
              </div>
            </div>
            <VitalTrends history={history} current={values} band={band} />
          </CardContent>
        </Card>

        {/* D. Medical history */}
        <Card size="sm" id="assess-history" className="scroll-mt-4">
          <CardHeader className="border-b">
            <SectionTitle icon={History}>Medical history</SectionTitle>
            {historyPrefill && !HISTORY_NAMES.some((name) => Boolean(assessment?.[name])) && (
              <CardDescription>Filled from the earlier visit ({formatDateTime(historyPrefill.recordedAt)}). Confirm or correct it with the patient.</CardDescription>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <CheckGroup control={control} items={HISTORY_CONDITIONS} legend="Existing conditions" />
            <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
              <AreaField register={register} errors={errors} name="hxOtherConditions" label="Other existing medical conditions" maxLength={500} />
              <AreaField register={register} errors={errors} name="hxSurgeries" label="Previous surgeries" maxLength={500} />
              <AreaField register={register} errors={errors} name="hxMedications" label="Current medications" maxLength={1000} />
              <AreaField register={register} errors={errors} name="hxFamily" label="Family history" maxLength={500} />
              <AreaField register={register} errors={errors} name="hxHospitalization" label="Past hospitalization" maxLength={500} />
            </div>
          </CardContent>
        </Card>

        {/* E. Allergy assessment */}
        <Card size="sm" id="assess-allergy" className="scroll-mt-4">
          <CardHeader className="border-b">
            <SectionTitle icon={ShieldAlert}>Allergy assessment</SectionTitle>
            <CardDescription className={allergyState === "PRESENT" ? "font-medium text-destructive dark:text-stone-100" : undefined}>
              {allergyState === "PRESENT"
                ? [...allergyBrief(values).lines, allergyBrief(values).reaction].filter(Boolean).join(" · ")
                : allergyState === "NONE"
                  ? "No known allergies, as answered with the patient."
                  : "Not answered yet: “Unknown” is not “No known allergies”."}
            </CardDescription>
            <div className="ml-auto">
              {allergyState === "PRESENT" && <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive dark:text-stone-100">Allergy present</Badge>}
              {allergyState === "NONE" && <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">No known allergies</Badge>}
              {allergyState === "NOT_VERIFIED" && <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Status unknown</Badge>}
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ul className="grid gap-2 sm:grid-cols-3">
              {ALLERGY_TYPES.map((t) => (
                <li key={t.answer} className="flex flex-col gap-0.5 rounded-md border px-3 py-2 text-sm">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">{t.title}</span>
                    <span className={values[t.answer] === "YES" ? "font-semibold text-destructive dark:text-stone-100" : "font-medium"}>{YES_NO_UNKNOWN_LABELS[values[t.answer]] ?? "Unknown"}</span>
                  </span>
                  {values[t.answer] === "YES" && values[t.details] && <span className="text-xs">{values[t.details]}</span>}
                </li>
              ))}
            </ul>
            {(values.allergyReaction || values.allergySeverity) && (
              <p className="text-sm">
                {values.allergyReaction ? `Reaction: ${values.allergyReaction}` : ""}
                {values.allergyReaction && values.allergySeverity ? " · " : ""}
                {values.allergySeverity ? `${SEVERITY.find((o) => o.value === values.allergySeverity)?.label} severity` : ""}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {assessment?.allergyVerifiedByName
                ? `Verified by ${assessment.allergyVerifiedByName}${assessment.allergyVerifiedAt ? ` on ${formatDateTime(assessment.allergyVerifiedAt)}` : ""}.`
                : values.allergyVerified
                  ? "Marked as verified with the patient (saved with the assessment)."
                  : "Not verified with the patient yet."}
            </p>
            <FieldError className="text-xs dark:text-stone-100" errors={[errors.allergyVerified, errors.allergyDrugDetails, errors.allergyFoodDetails, errors.allergyOtherDetails]} />
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => setAllergyOpen(true)}>
                <Pencil /> {canEdit ? "Enter or change allergies" : "View details"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* F. General clinical assessment */}
        <Card size="sm" id="assess-general" className="scroll-mt-4">
          <CardHeader className="border-b">
            <SectionTitle icon={Stethoscope}>General clinical assessment</SectionTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <TextField register={register} errors={errors} name="gcAppearance" label="General appearance" maxLength={250} />
            <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
              <RadioColumn control={control} name="gcConsciousness" label="Consciousness level" options={CONSCIOUSNESS} />
              <RadioColumn control={control} name="gcOrientation" label="Orientation" options={ORIENTATION} />
              <RadioColumn control={control} name="gcMobility" label="Mobility status" options={MOBILITY} />
              <RadioColumn control={control} name="gcNutrition" label="Nutritional status" options={NUTRITION} />
            </div>
            <CheckGroup control={control} items={CLINICAL_SIGNS} legend="Signs present" />
          </CardContent>
        </Card>

        {/* Pregnancy assessment (conditional) */}
        {showPregnancy && (
          <PregnancySection control={control} register={register} errors={errors} values={values} setValue={setValue} getValues={getValues} visitDate={visit.visitDate} />
        )}

        {/* G. Pain assessment */}
        <Card size="sm" id="assess-pain" className="scroll-mt-4">
          <CardHeader className="border-b">
            <SectionTitle icon={Zap}>Pain assessment</SectionTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <PainScale control={control} />
            <div className="grid gap-x-4 gap-y-4 sm:grid-cols-3">
              <RadioColumn control={control} name="painPresent" label="Pain present" options={PAIN_PRESENT} />
              <RadioColumn control={control} name="painType" label="Pain type" options={PAIN_TYPE} />
              <RadioColumn control={control} name="painCharacter" label="Pain character" options={PAIN_CHARACTER} />
            </div>
            <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
              <TextField register={register} errors={errors} name="painLocation" label="Pain location" maxLength={150} />
              <TextField register={register} errors={errors} name="painDuration" label="Pain duration" maxLength={100} />
            </div>
          </CardContent>
        </Card>

        {/* H. Fall risk assessment */}
        <Card size="sm" id="assess-fall" className="scroll-mt-4">
          <CardHeader className="border-b">
            <SectionTitle icon={PersonStanding}>Fall risk assessment</SectionTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <CheckGroup control={control} items={FALL_FACTORS} onToggle={() => setFallTouched(true)} />
            <div className="grid gap-x-3 gap-y-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
              <div className="flex flex-col gap-1">
                <span className={`${LABEL} font-medium`}>Fall risk classification (calculated)</span>
                {fallRiskValue ? (
                  <Badge variant="outline" className={`w-fit border-transparent px-3 py-1 text-sm ${fallRiskValue === "HIGH" ? "bg-destructive/15 text-destructive dark:text-stone-100" : fallRiskValue === "MODERATE" ? "bg-chart-3/20 text-chart-3" : "bg-chart-2/15 text-chart-2"}`}>
                    {FALL_RISK.find((o) => o.value === fallRiskValue)?.label} · {fallCount} of {FALL_FACTORS.length}
                  </Badge>
                ) : (
                  <span className="text-sm text-muted-foreground">Answer the questions above.</span>
                )}
                <span className="text-xs text-muted-foreground">0 factors low · 1–2 moderate · 3–4 high</span>
              </div>
              <TextField register={register} errors={errors} name="fallPrecautions" label="Precautions required" maxLength={500} />
            </div>
          </CardContent>
        </Card>

        {/* I. Nursing notes */}
        <Card size="sm" id="assess-notes" className="scroll-mt-4">
          <CardHeader className="border-b">
            <SectionTitle icon={NotebookPen}>Nursing notes</SectionTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
              <AreaField register={register} errors={errors} name="nursingObservations" label="General nursing observations" rows={3} maxLength={2000} />
              <AreaField register={register} errors={errors} name="nursingInstructions" label="Special instructions" rows={3} maxLength={1000} />
            </div>
            <div className="grid gap-x-3 gap-y-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
              <RadioColumn control={control} name="patientCondition" label="Patient condition" options={PATIENT_CONDITION} />
              <AreaField register={register} errors={errors} name="escalationRemarks" label="Referral / escalation remarks" maxLength={1000} />
            </div>
            <CheckGroup control={control} items={[["needsAttention", "Immediate attention required"]]} />
          </CardContent>
        </Card>
      </fieldset>

      {submitError && <p role="alert" className="text-sm text-destructive dark:text-stone-100">{submitError}</p>}
      {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-col-reverse gap-2 rounded-lg border bg-background/95 p-3 shadow-sm backdrop-blur sm:flex-row sm:items-center [&>button]:max-sm:w-full">
        {canEdit && (
          <>
            <Button type="submit" variant="outline" disabled={pending || !online}>
              <Save /> Save draft
            </Button>
            <Button type="button" disabled={pending || !online} onClick={startComplete}>
              <CheckCheck /> {assessment?.status === "COMPLETED" ? "Save changes" : "Complete assessment"}
            </Button>
          </>
        )}
        <Button type="button" variant="ghost" disabled={pending} onClick={() => router.push(paths.queue)}>
          <X /> Close
        </Button>
        {canEdit && autoFailed && <span className="text-xs text-destructive sm:ml-auto">Autosave failed. Press Ctrl+S.</span>}
        {canEdit && savedAt && <span className="text-xs text-muted-foreground sm:ml-auto">{autoSaved ? "Autosaved at" : "Draft saved at"} {savedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}</span>}
      </div>

      <Dialog open={allergyOpen} onOpenChange={(open) => { if (open || !allergyLocked) setAllergyOpen(open); }}>
        <DialogContent
          className="max-h-[90svh] overflow-y-auto no-scrollbar sm:max-w-4xl ring-1 ring-(--sidebar-border)"
          showCloseButton={!allergyLocked}
          onInteractOutside={(e) => allergyLocked && e.preventDefault()}
          onEscapeKeyDown={(e) => allergyLocked && e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Allergies</DialogTitle>
            <DialogDescription>
              Ask the patient about medicine (drug) allergies, food allergies and allergies to any other substance. Enter them and save, or record that the patient has no known allergies.
              {prefill && !assessment?.allergyVerifiedBy && " The answers below were filled from an earlier visit: confirm or correct them with the patient before saving."}
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={!canEdit} className="flex min-w-0 flex-col gap-3">
            {ALLERGY_TYPES.map((t) => (
              <section key={t.answer} className="flex flex-col gap-2 rounded-lg border p-3" aria-label={t.title}>
                <h3 className="text-sm font-semibold">{t.title}</h3>
                <AnswerRadio control={control} name={t.answer} label={t.title} options={YES_NO_UNKNOWN} />
                {values[t.answer] === "YES" && t.answer === "allergyDrug" && (
                  <Controller
                    control={control}
                    name="allergyDrugDetails"
                    render={({ field }) => <MedicineAllergyField value={field.value} onChange={field.onChange} medicines={medicines} error={errors.allergyDrugDetails} />}
                  />
                )}
                {values[t.answer] === "YES" && t.answer !== "allergyDrug" && (
                  <TextField register={register} errors={errors} name={t.details} label={t.prompt} maxLength={500} placeholder={t.placeholder} autoFocus />
                )}
              </section>
            ))}
            {ALLERGY_TYPES.some((t) => values[t.answer] === "YES") && (
              <section className="rounded-lg border p-3" aria-label="Reaction and severity">
                <Controller
                  control={control}
                  name="allergyReaction"
                  render={({ field: reaction }) => (
                    <Controller
                      control={control}
                      name="allergySeverity"
                      render={({ field: severity }) => (
                        <AllergyReactionField reaction={reaction.value} onReaction={reaction.onChange} severity={severity.value} onSeverity={severity.onChange} />
                      )}
                    />
                  )}
                />
              </section>
            )}
            {allergyError && <p role="alert" className="text-sm text-destructive dark:text-stone-100">{allergyError}</p>}
          </fieldset>
          <DialogFooter>
            {canEdit ? (
              <>
                <Button type="button" variant="outline" disabled={pending} onClick={recordNoKnownAllergies}>No known allergies</Button>
                <Button type="button" disabled={pending} onClick={saveAllergies}>{pending ? "Saving..." : "Save allergies"}</Button>
              </>
            ) : (
              <Button type="button" onClick={() => setAllergyOpen(false)}>Close</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{assessment?.status === "COMPLETED" ? "Save the changes?" : "Complete this assessment?"}</AlertDialogTitle>
            <AlertDialogDescription>
              The nursing assessment of visit {visit.visitNo} is marked done and the doctor sees it. It can still be corrected until the doctor completes the consultation.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep editing</AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={(e) => { e.preventDefault(); confirmComplete(); }}>
              {pending ? "Saving..." : "Yes, complete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
