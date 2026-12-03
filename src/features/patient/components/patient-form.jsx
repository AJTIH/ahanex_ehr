"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronRight, UserRound, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { VisitReceiptDialog } from "@/features/visit/components/visit-receipt-dialog";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { isValidMobile } from "../rules/patient-normalize";
import { addressLocalitiesAction, addressPincodeAction, checkPatientDuplicatesAction, registerPatientAction, revealPatientIdAction, updatePatientAction, uploadPatientPhotoAction } from "../actions/patient-actions";
import { OTHER_ID_TYPES } from "../constants/patient-constants";
import { PatientDocumentsPanel } from "./patient-documents-panel";
import { PatientPhotoField } from "./patient-photo-field";
import { consultationFromAppointment, emptyConsultation } from "@/features/visit/components/consultation-payload";
import { CheckInBanner } from "@/features/visit/components/check-in-dialog";
import { useDesk } from "@/features/visit/components/desk-panel";
import { ConsultationFields, PaymentSection } from "@/features/visit/components/consultation-fields";
import { toPaise } from "@/features/visit/rules/visit-rules";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { useConsultationData } from "@/features/visit/components/use-consultation-data";
import { EMPTY_VALUES, patientEditResolver, patientFormResolver, toDuplicatePayload, toRegisterPayload } from "./patient-form-payload";
import { CityTypeahead } from "./city-typeahead";
import { PatientDuplicatePanel } from "./patient-duplicate-panel";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const LABEL = "text-xs";
const CHECK_DELAY_MS = 500;
const formatVisitDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

// The three tabs of the "Patient details" card, and which tab each field belongs to (an error on a hidden tab opens that tab).
const DETAIL_KEYS = ["fullName", "gender", "dateOfBirth", "ageYears", "categoryId", "mobileNo", "altMobileNo", "email", "address"];
const tabOfErrors = (errors) => {
  const keys = Object.keys(errors ?? {});
  if (keys.some((k) => DETAIL_KEYS.includes(k))) return "details";
  if (keys.some((k) => k === "permanentAddress" || k === "ids")) return "address";
  return keys.includes("documents") ? "documents" : null;
};
const ID_PLACEHOLDER = { aadhaar: "12 digits", abha: "14 digits", otherId: "ID number" };
// The selected tab is filled with the theme colour (the shared tab only lifts it).
const TAB_TRIGGER = "flex-none data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-sm dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-primary";
const TAB_GRID = "grid gap-x-2 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 data-[state=inactive]:hidden";

// One section of the form: the title, and an "Optional" tag when it may be left empty.
function FormSection({ title, optional = false, children }) {
  return (
    <Card size="sm">
      <CardHeader className="border-b [.border-b]:pb-2">
        <div className="flex items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col">
            <CardTitle>{title}</CardTitle>
          </div>
          {optional && <Badge variant="outline" className="shrink-0 text-muted-foreground">Optional</Badge>}
        </div>
      </CardHeader>
      <CardContent className="grid gap-x-2 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">{children}</CardContent>
    </Card>
  );
}

// Register a patient (plan section 5.3). Everything is typed text; the payload and the validation come from patient-form-payload.js
// (the server's own zod schema), so the messages match. After the name, mobile number and birth date or age are filled in, the
// form asks the server for possible duplicates; a strong match must be confirmed before it will save.
// options: { categories: [{id, name}], relationships: [{id, name}], places?: { states: [name], districts: [{name, state}] } }. The cities / towns of a district are fetched when the district is chosen.
// With `places` the address asks State, then District, then City / town (the pincode fills in); without them, or for a place that is not in the
// lists, the boxes stay free text.
// initial: { id, uhid, values } to edit an existing patient (values from toFormValues); the duplicate panel is then off, because the
// patient already has a UHID and editing never creates a second record.
// booking: { doctors, today, lastDate, canTakePayments } to register (the Consultation card and the doctor card); null when editing.
// canOpenRecord: the user may open the patient record page; without it saving returns to the list instead.
// checkIn: a held appointment (of a person not registered yet) being checked in: the name, mobile number, doctor, session and token or time start filled in,
// and the new visit keeps that token or time.
// rights: { canPhoto, canAddDocuments, canRevealIds } what the user may do on tab 3 and with the stored identifiers (the server checks again).
// savedDocuments: the patient's documents on file (patientDocumentService.list), edit form only. savedPhotoUrl: the photo on the record, if any.
// initial.ids: { aadhaar, abha, otherId } each { present, last4 } (otherId also has type): which identifiers are already stored (never the number).
export function PatientForm({ options, initial = null, booking = null, canOpenRecord = true, checkIn = null, rights = {}, savedDocuments = null, savedPhotoUrl = null, viewerName = "" }) {
  const [receipt, setReceipt] = useState(null); // the saved visit whose receipt PDF is shown
  const desk = useDesk(); // inside the registration desk, Cancel returns to today's list
  const isEdit = Boolean(initial);
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [found, setFound] = useState({ key: null, list: [] });
  const [confirmed, setConfirmed] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [payError, setPayError] = useState(null);
  const [tab, setTab] = useState("details");
  const [photo, setPhoto] = useState(null); // the cropped photo File, uploaded right after the patient is saved
  const [revealed, setRevealed] = useState({}); // identifier -> the number shown in clear (after an audited "Show")

  const {
    register,
    handleSubmit,
    control,
    setValue,
    getValues,
    setError,
    formState: { errors },
  } = useForm({
    resolver: isEdit ? patientEditResolver : patientFormResolver,
    defaultValues:
      initial?.values ??
      (checkIn
        ? { ...EMPTY_VALUES, fullName: checkIn.name, mobileNo: checkIn.mobileNo, consultation: consultationFromAppointment(checkIn, booking?.today ?? "") }
        : { ...EMPTY_VALUES, consultation: emptyConsultation(booking?.today ?? "") }),
  });

  const values = useWatch({ control });
  const dobMode = values.dobMode ?? "dob";
  const today = new Date().toISOString().slice(0, 10);
  const consultation = values.consultation ?? emptyConsultation();
  const consult = useConsultationData({ doctorId: consultation.doctorId, visitDate: consultation.visitDate, categoryId: values.categoryId, withRegistration: true });
  const hasSavedContact = isEdit && Boolean(initial.values.emergencyContact.contactName);
  const removeContact = hasSavedContact && Boolean(values.removeEmergencyContact);

  // The live duplicate check: waits until the three facts are complete, then asks the server. The answer is kept with the
  // values it was asked about, so an old answer is never shown for different values (and a stale reply is simply ignored).
  const checkKey = JSON.stringify([values.fullName, values.mobileNo, dobMode, values.dateOfBirth, values.ageYears]);
  const ready =
    (values.fullName ?? "").trim().length >= 2 &&
    isValidMobile(values.mobileNo ?? "") &&
    (dobMode === "dob" ? Boolean(values.dateOfBirth) : String(values.ageYears ?? "").trim() !== "");
  // Editing: ask only once the name, mobile number or birth date differ from what was saved (the saved values are not a duplicate of themselves).
  const initialKey = initial ? JSON.stringify([initial.values.fullName, initial.values.mobileNo, initial.values.dobMode, initial.values.dateOfBirth, initial.values.ageYears]) : null;
  const worthChecking = ready && (!isEdit || checkKey !== initialKey);
  useEffect(() => {
    if (!worthChecking) return undefined;
    const timer = setTimeout(async () => {
      try {
        const list = await unwrapAction(checkPatientDuplicatesAction({ ...toDuplicatePayload(values), ...(isEdit ? { excludePatientId: initial.id } : {}) }));
        setFound({ key: checkKey, list });
      } catch {
        setFound({ key: checkKey, list: [] }); // the panel is a help; saving still checks on the server
      }
    }, CHECK_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `checkKey` carries exactly the values the check reads
  }, [checkKey, worthChecking]);
  const duplicates = worthChecking && found.key === checkKey ? found.list : [];

  const strong = duplicates.some((d) => d.level === "STRONG");

  const quoteTotal = consult.quote?.totalAmount ?? null;
  const needsPayment = Boolean(booking?.canTakePayments && quoteTotal && toPaise(quoteTotal) > 0);

  // A field that is wrong on a tab the user is not looking at: open that tab so the message is seen.
  function onInvalid(formErrors) {
    const target = tabOfErrors(formErrors);
    if (target) setTab(target);
  }

  function onSubmit(data) {
    setSubmitError(null);
    if (!isEdit && strong && !confirmed) {
      setSubmitError("A patient with this mobile number and name may already be registered. Tick the box above to register anyway.");
      return;
    }
    if (!isEdit) {
      // A session that works by time needs a time chosen before anything is sent.
      const session = consult.availability?.sessions.find((s) => String(s.sessionId) === String(consultation.sessionId));
      if (session?.mode === "SLOT" && !consultation.slotStart) {
        setError("consultation.slotStart", { type: "validation", message: "Choose a time." });
        return;
      }
    }
    // Registering takes the payment first: a dialog asks for it, and the patient is saved only once a payment is entered.
    if (!isEdit && needsPayment) {
      setPayError(null);
      setPayOpen(true);
      return;
    }
    save(data);
  }

  // The dialog's button: the form is checked again (the payment rows included), then saved.
  const confirmPayment = handleSubmit((data) => {
    const paid = (data.consultation?.payments ?? []).some((p) => Number(String(p.amount ?? "").trim()) > 0);
    if (!paid) {
      setPayError("Enter the payment received. The patient cannot be registered without a payment.");
      return;
    }
    setPayError(null);
    save(data);
  }, onInvalid);

  // The photo is uploaded once the patient exists. A failure here never undoes the saved patient: say so and carry on.
  async function uploadPhoto(patientId) {
    if (!photo) return;
    try {
      const body = new FormData();
      body.set("photo", photo);
      await unwrapAction(uploadPatientPhotoAction(patientId, body));
    } catch (error) {
      notifyError("The patient was saved, but the photo was not", error?.message ?? "Add the photo again from the patient record.");
    }
  }

  async function showId(key) {
    try {
      const result = await unwrapAction(revealPatientIdAction(initial.id, key));
      setRevealed((current) => ({ ...current, [key]: result.value }));
    } catch (error) {
      notifyError("Couldn't show the number", error?.message ?? "Try again.");
    }
  }

  // Closing the receipt modal ends the registration: inside the desk back to today's list (refreshed by the save), otherwise to the registration page.
  function closeReceipt() {
    setReceipt(null);
    if (desk) desk.close();
    else router.push("/clinic/registration");
  }

  function save(data) {
    startTransition(async () => {
      try {
        if (isEdit) {
          await unwrapAction(updatePatientAction(initial.id, toRegisterPayload(data)));
          await uploadPhoto(initial.id);
          notifySaved({ entity: "patient", name: initial.uhid, isEdit: true });
          router.push(canOpenRecord ? `/clinic/patients/${initial.id}` : `/clinic/patients?q=${encodeURIComponent(initial.uhid)}`);
          return;
        }
        const result = await unwrapAction(registerPatientAction(toRegisterPayload(data, { confirmDuplicate: strong && confirmed })));
        await uploadPhoto(result.id);
        notifySaved({ entity: "patient", name: `${result.uhid} · ${result.visit.tokenNo ? `token ${result.visit.tokenNo}` : `${result.visit.slotStart}`}`, isEdit: false });
        // The receipt PDF opens in a modal; closing it returns to the registration page (see closeReceipt).
        setReceipt({ visitId: result.visit.visitId, visitNo: result.visit.visitNo });
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError(isEdit ? "Couldn't save patient" : "Couldn't register patient", message);
      }
    });
  }

  const field = (name, label, props = {}, { required = false, hint } = {}) => {
    const error = name.split(".").reduce((node, key) => node?.[key], errors);
    return (
      <Field className="gap-1" data-invalid={Boolean(error)}>
        <FieldLabel htmlFor={name} className={`${LABEL} ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
        <Input id={name} {...register(name)} aria-invalid={Boolean(error)} {...props} />
        {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
        <FieldError className="text-xs" errors={[error]} />
      </Field>
    );
  };

  const select = (name, label, items, placeholder, { required = false } = {}) => {
    const error = name.split(".").reduce((node, key) => node?.[key], errors);
    return (
      <Controller
        control={control}
        name={name}
        render={({ field: f }) => (
          <Field className="gap-1" data-invalid={Boolean(error)}>
            <FieldLabel htmlFor={name} className={`${LABEL} ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
            <Select value={f.value ? String(f.value) : ""} onValueChange={f.onChange}>
              <SelectTrigger id={name} className="w-full" aria-invalid={Boolean(error)}>
                <SelectValue placeholder={placeholder} />
              </SelectTrigger>
              <SelectContent>
                {items.map((item) => (
                  <SelectItem key={item.value} value={String(item.value)}>{item.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError className="text-xs" errors={[error]} />
          </Field>
        )}
      />
    );
  };

  // The address pickers (only when the lists were given). A saved value that is not in the lists (an older free-text address) stays
  // selectable, so editing a patient never blanks it.
  const places = options.places?.states?.length ? options.places : null;
  const addrState = values.address?.state ?? "";
  const addrDistrict = values.address?.district ?? "";
  const addrCity = values.address?.city ?? "";
  const addrPin = values.address?.pincode ?? "";
  const withSaved = (items, saved) => (saved && !items.some((i) => i.value === saved) ? [{ value: saved, label: saved }, ...items] : items);
  const states = withSaved((places?.states ?? []).map((n) => ({ value: n, label: n })), addrState);
  const districts = withSaved(
    (places?.districts ?? []).filter((d) => d.state === addrState).map((d) => ({ value: d.name, label: d.name })),
    addrDistrict && (places?.districts ?? []).some((d) => d.state === addrState) ? addrDistrict : "",
  );
  // The cities / towns of the chosen district, fetched when it is chosen (a state holds thousands). The answer is kept with the district it was
  // asked for, so an old answer is never shown for another district. A failed fetch leaves the box as free text.
  const townKey = `${addrState}|${addrDistrict}`;
  const [townsFor, setTownsFor] = useState({ key: null, list: [] });
  const wantTowns = Boolean(places && addrState && addrDistrict);
  useEffect(() => {
    if (!wantTowns) return undefined;
    let current = true;
    (async () => {
      try {
        const list = await unwrapAction(addressLocalitiesAction({ state: addrState, district: addrDistrict }));
        if (current) setTownsFor({ key: townKey, list });
      } catch {
        if (current) setTownsFor({ key: townKey, list: [] });
      }
    })();
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `townKey` carries exactly the values the fetch reads
  }, [townKey, wantTowns]);
  const districtTowns = wantTowns && townsFor.key === townKey ? townsFor.list : [];

  // Typing a whole pincode fills the rest of the address from the lists: the district and the state, and the city / town when only one place has
  // that pincode (when several share it the City / town box offers just those). It runs only when the pincode is typed or changed, never for the
  // pincode a patient was saved with, so opening an edit form never rewrites a saved address. An unknown pincode leaves the boxes as they are.
  const lastPin = useRef(initial?.values?.address?.pincode ?? "");
  const [pinPlaces, setPinPlaces] = useState({ pin: null, list: [] });
  const pinValid = /^[1-9]\d{5}$/.test(addrPin);
  useEffect(() => {
    if (!places || !pinValid || addrPin === lastPin.current) return undefined;
    lastPin.current = addrPin;
    let current = true;
    (async () => {
      let list = [];
      try {
        list = await unwrapAction(addressPincodeAction({ pincode: addrPin }));
      } catch {
        list = []; // the boxes stay as they are; saving still checks on the server
      }
      if (!current) return;
      setPinPlaces({ pin: addrPin, list });
      if (list.length === 0) return;
      setValue("address.state", list[0].state, { shouldDirty: true });
      setValue("address.district", list[0].district, { shouldDirty: true });
      // One place has this pincode: fill it. Several share it: keep the city already chosen if it is one of them, else leave it to be chosen.
      if (list.length === 1) setValue("address.city", list[0].name, { shouldDirty: true });
      else if (!list.some((p) => p.name === getValues("address.city"))) setValue("address.city", "", { shouldDirty: true });
    })();
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the pincode is the only input of the lookup
  }, [addrPin, pinValid, Boolean(places)]);
  // The places of the typed pincode that sit in the district now chosen, else the whole district.
  const pinTowns = pinValid && pinPlaces.pin === addrPin ? pinPlaces.list.filter((p) => p.state === addrState && p.district === addrDistrict) : [];
  const towns = pinTowns.length > 0 ? pinTowns : districtTowns;
  const pinKnown = pinValid && pinPlaces.pin === addrPin && pinPlaces.list.length > 0;
  const pinUnknown = pinValid && pinPlaces.pin === addrPin && pinPlaces.list.length === 0;
  const townValue = towns.some((t) => t.name === addrCity && t.pincode === addrPin) ? `${addrPin}|${addrCity}` : addrCity ? `|${addrCity}` : "";

  // Like `select`, for the State and District boxes: its items are { value, label } and a pick calls `onPick(value)` instead of writing the field itself.
  const placeSelect = (name, label, items, placeholder, onPick) => {
    const error = name.split(".").reduce((node, key) => node?.[key], errors);
    const current = name === "address.state" ? addrState : addrDistrict;
    return (
      <Field className="gap-1" data-invalid={Boolean(error)}>
        <FieldLabel htmlFor={name} className={LABEL}>{label}</FieldLabel>
        <Select value={current} onValueChange={onPick}>
          <SelectTrigger id={name} className="w-full" aria-invalid={Boolean(error)}>
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            {withSaved(items, current).map((item) => (
              <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldError className="text-xs" errors={[error]} />
      </Field>
    );
  };

  // The permanent address (tab 2). While "Same as the present address" is ticked it shows the present address (read only); unticked it starts from
  // the present address and can be changed. State and District are chosen from the lists when they are given, like the present address.
  const permSame = values.permanentSame !== false;
  const perm = permSame ? (values.address ?? {}) : (values.permanentAddress ?? {});
  const permState = perm.state ?? "";
  const permDistricts = (places?.districts ?? []).filter((d) => d.state === permState).map((d) => ({ value: d.name, label: d.name }));
  const permFieldError = (key) => errors.permanentAddress?.[key];
  const permField = (key, label, props = {}) => (
    <Field className="gap-1" data-invalid={Boolean(permFieldError(key))}>
      <FieldLabel htmlFor={`permanentAddress.${key}`} className={LABEL}>{label}</FieldLabel>
      <Input
        id={`permanentAddress.${key}`}
        {...(permSame ? { value: perm[key] ?? "", readOnly: true } : register(`permanentAddress.${key}`))}
        autoComplete="off"
        disabled={permSame}
        aria-invalid={Boolean(permFieldError(key))}
        {...props}
      />
      <FieldError className="text-xs" errors={[permFieldError(key)]} />
    </Field>
  );
  const permPlace = (key, label, items) => {
    if (!places) return permField(key, label);
    const current = perm[key] ?? "";
    return (
      <Field className="gap-1" data-invalid={Boolean(permFieldError(key))}>
        <FieldLabel htmlFor={`permanentAddress.${key}`} className={LABEL}>{label}</FieldLabel>
        <Select
          value={current}
          disabled={permSame}
          onValueChange={(v) => {
            setValue(`permanentAddress.${key}`, v, { shouldDirty: true });
            if (key === "state") setValue("permanentAddress.district", "", { shouldDirty: true });
          }}
        >
          <SelectTrigger id={`permanentAddress.${key}`} className="w-full" aria-invalid={Boolean(permFieldError(key))}>
            <SelectValue placeholder={`Choose the ${label.toLowerCase()}`} />
          </SelectTrigger>
          <SelectContent>
            {withSaved(items, current).map((item) => (
              <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldError className="text-xs" errors={[permFieldError(key)]} />
      </Field>
    );
  };

  // A statutory identifier box. Stored numbers are never sent to the browser: a saved one shows as "••••1234" in the placeholder, a blank box keeps
  // it, a typed number replaces it, and "Remove" takes it off the record. Users with PATIENT.ID.VIEW can show the full number (audited).
  const idField = (key, label, name, props = {}) => {
    const stored = initial?.ids?.[key];
    const has = Boolean(isEdit && stored?.present);
    const clearing = (values.clearIds ?? []).includes(key);
    const clear = (on) => setValue("clearIds", on ? [...(getValues("clearIds") ?? []), key] : (getValues("clearIds") ?? []).filter((k) => k !== key), { shouldDirty: true });
    const error = name.split(".").reduce((node, k) => node?.[k], errors);
    return (
      <Field className="gap-1" data-invalid={Boolean(error)}>
        <FieldLabel htmlFor={name} className={LABEL}>{label}</FieldLabel>
        <Input
          id={name}
          {...register(name)}
          inputMode={key === "otherId" ? "text" : "numeric"}
          autoComplete="off"
          disabled={clearing}
          aria-invalid={Boolean(error)}
          placeholder={has ? `Saved ${stored.last4 ? `••••${stored.last4}` : "(on file)"}. Leave blank to keep.` : ID_PLACEHOLDER[key]}
          {...props}
        />
        {has && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {revealed[key] ? (
              <>
                <span className="font-mono text-xs" aria-live="polite">{revealed[key]}</span>
                <Button type="button" variant="link" size="xs" className="h-auto p-0 text-xs" onClick={() => setRevealed((c) => ({ ...c, [key]: undefined }))}>Hide</Button>
              </>
            ) : (
              rights.canRevealIds && <Button type="button" variant="link" size="xs" className="h-auto p-0 text-xs" onClick={() => showId(key)}>Show number</Button>
            )}
            <label className="flex items-center gap-1.5 text-xs font-normal">
              <Checkbox checked={clearing} onCheckedChange={(checked) => clear(checked === true)} aria-label={`Remove the saved ${label}`} />
              Remove from the record
            </label>
          </div>
        )}
        <FieldError className="text-xs" errors={[error]} />
      </Field>
    );
  };

  return (
    <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />

      <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
        <Avatar className="size-11">
          <AvatarFallback className="bg-primary/10 text-primary">
            <UserRound className="size-5" />
          </AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-heading text-base font-semibold">{values.fullName?.trim() || (isEdit ? "Patient" : "New patient")}</span>
          <span className="text-xs text-muted-foreground">{isEdit ? `UHID ${initial.uhid}` : "The UHID is issued when you save."}</span>
        </div>
        {!isEdit && consultation.visitDate && (
          <div className="flex shrink-0 items-center gap-1.5 text-xs">
            <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground">Visit date</span>
            <time dateTime={consultation.visitDate} className="font-medium">{formatVisitDate(consultation.visitDate)}</time>
          </div>
        )}
        {!isEdit && (
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={() => (desk ? desk.close() : router.back())}>
            <X />
          </Button>
        )}
      </div>

      <Card size="sm">
        <Tabs value={tab} onValueChange={setTab} className="gap-0">
          <CardHeader className="border-b [.border-b]:pb-2">
            <TabsList className="h-auto w-full flex-wrap justify-start sm:w-fit" aria-label="Patient details sections">
              <TabsTrigger value="details" className={TAB_TRIGGER}><ChevronRight aria-hidden="true" /> Patient details</TabsTrigger>
              <TabsTrigger value="address" className={TAB_TRIGGER}><ChevronRight aria-hidden="true" /> Address and statutory information</TabsTrigger>
              <TabsTrigger value="documents" className={TAB_TRIGGER}><ChevronRight aria-hidden="true" /> Document and photo</TabsTrigger>
            </TabsList>
          </CardHeader>
          <CardContent>
        <TabsContent value="details" forceMount className={TAB_GRID}>
          <div className="sm:col-span-2">{field("fullName", "Full name", { autoComplete: "off", maxLength: 120 }, { required: true })}</div>
          {select("gender", "Gender", [{ value: "MALE", label: "Male" }, { value: "FEMALE", label: "Female" }, { value: "OTHER", label: "Other" }], "Choose", { required: true })}

          <Field className="gap-1 sm:col-span-2 lg:col-span-1">
            <FieldLabel className={LABEL}>Age is known as</FieldLabel>
            <Controller
              control={control}
              name="dobMode"
              render={({ field: f }) => (
                <RadioGroup value={f.value} onValueChange={f.onChange} className="flex gap-4" aria-label="How the age is known">
                  <Field orientation="horizontal" className="w-auto">
                    <RadioGroupItem value="dob" id="dobMode-dob" />
                    <FieldLabel htmlFor="dobMode-dob" className="text-xs font-normal">I know the date of birth</FieldLabel>
                  </Field>
                  <Field orientation="horizontal" className="w-auto">
                    <RadioGroupItem value="age" id="dobMode-age" />
                    <FieldLabel htmlFor="dobMode-age" className="text-xs font-normal">Only the age</FieldLabel>
                  </Field>
                </RadioGroup>
              )}
            />
          </Field>
          {dobMode === "dob"
            ? field("dateOfBirth", "Date of birth", { type: "date", max: today }, { required: true })
            : field("ageYears", "Age in years", { type: "number", min: 0, max: 120, inputMode: "numeric" }, { required: true })}
          {select("categoryId", "Patient category", options.categories.map((c) => ({ value: c.id, label: c.name })), "Choose", { required: true })}
          {field("mobileNo", "Mobile number", { type: "tel", inputMode: "numeric", autoComplete: "off", placeholder: "10 digits" }, { required: true })}
          {field("altMobileNo", "Alternate mobile", { type: "tel", inputMode: "numeric", autoComplete: "off" })}
          {field("email", "Email", { type: "email", autoComplete: "off" })}
          <div className="sm:col-span-2 lg:col-span-3">{field("address.line1", "Present address", { autoComplete: "off" }, { required: true })}</div>
          {places ? (
            <>
              {field("address.pincode", "Pincode", { inputMode: "numeric", maxLength: 6, autoComplete: "off" }, { hint: pinUnknown ? "This pincode is not in the lists. Choose the place below, or type it." : undefined })}
              {towns.length > 0 ? (
                <Field className="gap-1" data-invalid={Boolean(errors.address?.city)}>
                  <FieldLabel htmlFor="address.city" className={LABEL}>City / town</FieldLabel>
                  <SearchableSelect
                    id="address.city"
                    value={townValue}
                    onValueChange={(v) => {
                      const town = towns.find((t) => `${t.pincode}|${t.name}` === v);
                      if (!town) return; // the saved value that is not in the list stays as it is
                      lastPin.current = town.pincode; // a pincode that comes from this pick needs no lookup
                      setValue("address.city", town.name, { shouldDirty: true });
                      setValue("address.pincode", town.pincode, { shouldDirty: true });
                    }}
                    options={[
                      ...(addrCity && !towns.some((t) => t.name === addrCity && t.pincode === addrPin) ? [{ value: `|${addrCity}`, label: addrCity }] : []),
                      ...towns.map((t) => ({ value: `${t.pincode}|${t.name}`, label: t.pincode ? `${t.name} — ${t.pincode}` : t.name })),
                    ]}
                    placeholder="Search the city / town"
                    aria-invalid={Boolean(errors.address?.city)}
                  />
                  <FieldError className="text-xs" errors={[errors.address?.city]} />
                </Field>
              ) : (
                <Field className="gap-1" data-invalid={Boolean(errors.address?.city)}>
                  <FieldLabel htmlFor="address.city" className={LABEL}>City / town</FieldLabel>
                  <CityTypeahead
                    id="address.city"
                    value={addrCity}
                    onChange={(v) => setValue("address.city", v, { shouldDirty: true, shouldValidate: Boolean(errors.address?.city) })}
                    onPick={(p) => {
                      lastPin.current = p.pincode; // the pincode that comes from this pick needs no second lookup
                      setValue("address.state", p.state, { shouldDirty: true });
                      setValue("address.district", p.district, { shouldDirty: true });
                      setValue("address.city", p.name, { shouldDirty: true });
                      setValue("address.pincode", p.pincode, { shouldDirty: true });
                    }}
                    aria-invalid={Boolean(errors.address?.city)}
                  />
                  <FieldError className="text-xs" errors={[errors.address?.city]} />
                </Field>
              )}
              {districts.length > 0 || !addrState
                ? placeSelect("address.district", "District", districts, "Choose the district", (v) => {
                    setValue("address.district", v, { shouldDirty: true });
                    setValue("address.city", "", { shouldDirty: true });
                    setValue("address.pincode", "", { shouldDirty: true });
                  })
                : field("address.district", "District")}
              {placeSelect("address.state", "State", states, "Choose the state", (v) => {
                setValue("address.state", v, { shouldDirty: true });
                setValue("address.district", "", { shouldDirty: true });
                setValue("address.city", "", { shouldDirty: true });
                setValue("address.pincode", "", { shouldDirty: true });
              })}
              {field("address.line2", "Landmark", { autoComplete: "off", maxLength: 150, placeholder: "Near ..." })}
            </>
          ) : (
            <>
              {field("address.pincode", "Pincode", { inputMode: "numeric", maxLength: 6 })}
              {field("address.city", "City / town")}
              {field("address.district", "District")}
              {field("address.state", "State")}
              {field("address.line2", "Landmark", { autoComplete: "off", maxLength: 150, placeholder: "Near ..." })}
            </>
          )}

        </TabsContent>

        <TabsContent value="address" forceMount className={TAB_GRID}>
          <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-3">
            <h3 className="text-sm font-medium">Permanent address</h3>
          </div>
          <Controller
            control={control}
            name="permanentSame"
            render={({ field: f }) => (
              <Field orientation="horizontal" className="sm:col-span-2 lg:col-span-3">
                <Checkbox
                  id="permanentSame"
                  checked={f.value !== false}
                  onCheckedChange={(checked) => {
                    // Unticked: the permanent address starts as a copy of the present one, ready to be changed.
                    if (checked !== true) setValue("permanentAddress", { ...EMPTY_VALUES.address, ...(getValues("address") ?? {}) }, { shouldDirty: true });
                    f.onChange(checked === true);
                  }}
                />
                <FieldLabel htmlFor="permanentSame" className="text-xs font-normal">Same as the present address</FieldLabel>
              </Field>
            )}
          />
          <div className="sm:col-span-2 lg:col-span-3">{permField("line1", "Permanent address")}</div>
          {permField("pincode", "Permanent pincode", { inputMode: "numeric", maxLength: 6 })}
          {permField("city", "Permanent city / town")}
          {permPlace("district", "Permanent district", permDistricts)}
          {permPlace("state", "Permanent state", states)}
          {permField("line2", "Permanent landmark", { placeholder: "Near ..." })}

          <div className="mt-2 flex items-center gap-3 sm:col-span-2 lg:col-span-3">
            <h3 className="text-sm font-medium">Statutory information</h3>
            <Badge variant="outline" className="shrink-0 text-muted-foreground">Optional</Badge>
          </div>
          {idField("aadhaar", "Aadhaar number", "ids.aadhaar", { maxLength: 14 })}
          {idField("abha", "ABHA number", "ids.abha", { maxLength: 17 })}
          <div className="hidden lg:block" aria-hidden="true" />
          {select("ids.otherIdType", "Other ID type", OTHER_ID_TYPES, "Choose")}
          {idField("otherId", "Other ID number", "ids.otherIdNo", { maxLength: 30, autoCapitalize: "characters" })}
        </TabsContent>

        <TabsContent value="documents" forceMount className={TAB_GRID}>
          <div className="sm:col-span-2 lg:col-span-3">
            <PatientPhotoField file={photo} onFile={setPhoto} savedUrl={savedPhotoUrl} canPhoto={Boolean(rights.canPhoto)} />
          </div>
          <PatientDocumentsPanel
            patientId={isEdit ? initial.id : null}
            saved={savedDocuments}
            documents={values.documents ?? []}
            onChange={(next) => setValue("documents", next, { shouldDirty: true, shouldValidate: false })}
            referenceDocuments={values.referenceDocuments ?? []}
            onReferenceChange={(next) => setValue("referenceDocuments", next, { shouldDirty: true, shouldValidate: false })}
            allowReference={!isEdit}
            viewerName={viewerName}
            canAdd={Boolean(rights.canAddDocuments)}
          />
        </TabsContent>
          </CardContent>
        </Tabs>
      </Card>

      <PatientDuplicatePanel duplicates={duplicates} confirmed={confirmed} onConfirmedChange={setConfirmed} warnOnly={isEdit} />

      {!isEdit && checkIn && consultation.appointmentId && (
        <CheckInBanner
          appointment={checkIn}
          onDetach={() => {
            setValue("consultation.appointmentId", "");
            setValue("consultation.tokenNo", "");
          }}
        />
      )}

      {!isEdit && booking && <ConsultationFields control={control} errors={errors} setValue={setValue} values={consultation} options={booking} data={consult} compact showDoctorInfo todayOnly paymentInDialog />}

      <FormSection title="Emergency contact" optional>
          {field("emergencyContact.contactName", "Contact name", { autoComplete: "off", disabled: removeContact })}
          {select("emergencyContact.relationshipId", "Relationship", options.relationships.map((r) => ({ value: r.id, label: r.name })), "Choose")}
          {field("emergencyContact.mobileNo", "Contact mobile", { type: "tel", inputMode: "numeric", autoComplete: "off", placeholder: "10 digits", disabled: removeContact })}
          {hasSavedContact && (
            <Controller
              control={control}
              name="removeEmergencyContact"
              render={({ field: f }) => (
                <Field orientation="horizontal" className="sm:col-span-2 lg:col-span-3">
                  <Checkbox id="removeEmergencyContact" checked={Boolean(f.value)} onCheckedChange={(checked) => f.onChange(checked === true)} />
                  <FieldLabel htmlFor="removeEmergencyContact" className="text-xs font-normal">Remove this emergency contact from the record</FieldLabel>
                </Field>
              )}
            />
          )}
      </FormSection>
      </div>

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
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
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end [&>button]:max-sm:w-full">
          <Button type="button" variant="outline" onClick={() => (desk ? desk.close() : router.back())}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || !online}>
            {pending ? "Saving..." : isEdit ? "Save changes" : "Register patient"}
          </Button>
        </div>
      </div>

      <Dialog open={payOpen} onOpenChange={(open) => !pending && setPayOpen(open)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Payment</DialogTitle>
            <DialogDescription>Enter the payment received to register the patient{quoteTotal ? ` · bill ${formatRupees(quoteTotal)}` : ""}.</DialogDescription>
          </DialogHeader>
          <PaymentSection control={control} errors={errors} setValue={setValue} values={consultation} total={quoteTotal} required />
          {(payError || submitError) && (
            <p role="alert" className="text-sm text-destructive">
              {payError ?? submitError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setPayOpen(false)}>
              Back
            </Button>
            <Button type="button" disabled={pending || !online} onClick={confirmPayment}>
              {pending ? "Saving..." : "Save and register"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <VisitReceiptDialog visitId={receipt?.visitId ?? null} visitNo={receipt?.visitNo} onClose={closeReceipt} />
    </form>
  );
}
